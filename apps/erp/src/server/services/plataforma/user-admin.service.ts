import 'server-only';
import { prismaBase } from '@/server/db/client';
import { registarAuditoriaEmTx } from '@/server/db/auditoria-em-tx';
import {
  garantirUtilizador,
  dispararEmailAccoes,
  obterIdentidade,
  definirActivo,
  definirPalavraPasse,
  dispararRecuperacaoPalavraPasse,
  eliminarUtilizador,
} from '@/server/auth/keycloak';
import { logger } from '@/server/observability/logger';
import { gerarPalavraPasseInicial } from '@/server/auth/palavra-passe';
import { NotFoundError, BusinessRuleError } from '@/lib/errors';
import { inviteLimiter } from '@/server/security/rate-limiter';
import { paginate } from '@/server/db/paginate';
import { carregarAuth } from '@/lib/auth-tardio';
import { CONTAR_ACTIVOS, exigirLugarNoPlano, exigirLugarNoPlanoEmTx } from '@/server/billing/limites-plano';
import type { Ctx } from '@/server/services/types';
import type {
  CreateUserInput,
  UpdateUserInput,
  FilterUserInput,
  AssignRoleInput,
  CreateRoleInput,
  UpdateRoleInput,
} from '@/lib/validations/plataforma';
import type { IUserAdminService, UserRow, RoleRow, PermissionRow } from './user-admin.interface';

// ---------------------------------------------------------------------------
// Tipos auxiliares (evitar importar tipos gerados complexos)
// ---------------------------------------------------------------------------

type PrismaPermission = { id: string; code: string; descricao: string | null };

type PrismaRoleWithPerms = {
  id: string;
  tenantId: string;
  nome: string;
  descricao: string | null;
  isSystem: boolean;
  createdAt: Date;
  updatedAt: Date;
  permissions: Array<{ permission: PrismaPermission }>;
};

type PrismaUserWithRoles = {
  id: string;
  tenantId: string;
  keycloakSub: string;
  nome: string;
  email: string;
  ativo: boolean;
  primeiroAcessoEm: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  roles: Array<{ role: PrismaRoleWithPerms }>;
};

// ---------------------------------------------------------------------------
// Mapeamento
// ---------------------------------------------------------------------------

function mapPerm(p: PrismaPermission): PermissionRow {
  return { id: p.id, code: p.code, descricao: p.descricao };
}

function mapRole(r: PrismaRoleWithPerms): RoleRow {
  return {
    id: r.id,
    tenantId: r.tenantId,
    nome: r.nome,
    descricao: r.descricao,
    isSystem: r.isSystem,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    permissions: r.permissions.map((rp) => mapPerm(rp.permission)),
  };
}

function mapUser(u: PrismaUserWithRoles): UserRow {
  return {
    id: u.id,
    tenantId: u.tenantId,
    nome: u.nome,
    email: u.email,
    ativo: u.ativo,
    primeiroAcessoEm: u.primeiroAcessoEm,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
    deletedAt: u.deletedAt,
    roles: u.roles.map((ur) => mapRole(ur.role)),
    permissoes: [
      ...new Set(u.roles.flatMap((ur) => ur.role.permissions.map((rp) => rp.permission.code))),
    ],
  };
}

// Inclusão de roles+permissões padrão para queries de utilizadores
const USER_INCLUDE = {
  roles: {
    include: {
      role: {
        include: { permissions: { include: { permission: true } } },
      },
    },
  },
} as const;

// Inclusão de permissões para queries de roles
const ROLE_INCLUDE = {
  permissions: { include: { permission: true } },
} as const;

// ---------------------------------------------------------------------------
// Trilho de auditoria (#737, SEC-03)
// ---------------------------------------------------------------------------

/**
 * #737 — este serviço escreve tudo pelo `prismaBase`, que a `audit-extension` não vê: o trilho
 * de `User`/`Role`/`UserRole`/`RolePermission` é escrito aqui, à mão, por `registarAuditoriaEmTx`,
 * na MESMA tx da escrita (`AUDITORIA_EXPLICITA`). Só depois de todas as verificações passarem.
 *
 * Os retratos são listas de campos ESCOLHIDOS (allow-list), nunca o objecto inteiro: a
 * palavra-passe temporária vive numa variável local e não há caminho para ela entrar aqui —
 * nem por acidente, através de um objecto que a carregue.
 */
function retratoUtilizador(u: PrismaUserWithRoles) {
  return {
    id: u.id,
    nome: u.nome,
    email: u.email,
    ativo: u.ativo,
    papeis: u.roles.map((ur) => ({ id: ur.role.id, nome: ur.role.nome })),
  };
}

function retratoPapel(r: PrismaRoleWithPerms) {
  return {
    id: r.id,
    nome: r.nome,
    descricao: r.descricao,
    isSystem: r.isSystem,
    permissoes: r.permissions.map((rp) => rp.permission.code).sort(),
  };
}

// ---------------------------------------------------------------------------
// Helpers internos
// ---------------------------------------------------------------------------

/**
 * Limite do plano (ADR-0027 §2–§3, #98): criar ou reactivar um `User` conta os
 * activos do tenant e recusa no limite. Corre ANTES do Keycloak — recusado,
 * nada é escrito em lado nenhum.
 *
 * É só a pré-verificação (#560): sem tranca, N pedidos simultâneos passam-na todos. A decisão
 * que vale repete-se com `exigirLugarNoPlanoEmTx` dentro da `$transaction` que escreve o
 * `User`, depois do Keycloak; recusada aí, o lado Keycloak é compensado.
 */
function exigirLugarDeUtilizador(tenantId: string): Promise<void> {
  return exigirLugarNoPlano(prismaBase, tenantId, 'utilizadores', () =>
    CONTAR_ACTIVOS.utilizadores(tenantId),
  );
}

/**
 * Conta utilizadores activos com o papel ADMIN no tenant.
 * excludeUserId: excluir um utilizador da contagem (para o guard de desactivação).
 */
async function contarAdminsAtivos(
  tenantId: string,
  opts?: { excludeUserId?: string; excludeRoleId?: string },
): Promise<number> {
  return prismaBase.user.count({
    where: {
      tenantId,
      ativo: true,
      deletedAt: null,
      ...(opts?.excludeUserId ? { id: { not: opts.excludeUserId } } : {}),
      roles: {
        some: {
          role: {
            nome: 'ADMIN',
            tenantId,
            ...(opts?.excludeRoleId ? { id: { not: opts.excludeRoleId } } : {}),
          },
        },
      },
    },
  });
}

// ---------------------------------------------------------------------------
// Travão de gestão de utilizadores sem e-mail confirmado (ADR-0031, «O que a
// verificação pendente trava»)
// ---------------------------------------------------------------------------

/**
 * Recusa criar ou reactivar um `User` enquanto o endereço de e-mail da conta
 * não estiver confirmado.
 *
 * Convidar terceiros a partir de uma conta por confirmar é o vector de abuso
 * que a verificação existe para fechar: quem se registou com o e-mail de outra
 * pessoa passaria a mandar convites em nome dela, com o cabeçalho e o domínio
 * do GestPro por trás. **Reactivar conta tanto como criar** — uma identidade
 * desligada que volta a ligar-se é uma entrada nova no produto, e o caminho
 * `desactivar → reactivar` seria a maneira óbvia de contornar um travão que só
 * olhasse para a criação.
 *
 * Vive neste serviço, com a sua própria leitura, e não numa abstracção
 * partilhada com o travão da emissão fiscal: são dois sítios, e dois sítios não
 * justificam um mecanismo (ADR-0027 §3, ADR-0031 §Decisão). Vive no serviço, e
 * não no formulário, porque a Server Action aceita o que lhe mandarem — um
 * botão desactivado não é defesa.
 *
 * Esta função vai conviver, mais tarde, com um segundo travão independente na
 * mesma operação (o limite de Utilizadores do plano, #37 do ADR-0027). Os dois
 * ficam lado a lado, sem abstracção comum — é decisão tomada.
 *
 * A leitura é a sessão (ADR-0031 §6): o claim `email_verified` do *access
 * token* já viaja para o JWT e para a sessão na emissão e na re-resolução de 15
 * minutos do ADR-0011. Sem coluna local e sem chamada ao Keycloak por operação.
 * **Fail-closed**: sessão, utilizador ou campo ausentes contam como não
 * confirmado.
 *
 * A mensagem trata a janela dos 15 minutos sem chamar o Keycloak — ver o
 * comentário gémeo em `financas/faturacao.service.ts`.
 *
 * `acto` entra na mensagem para que quem leva com a recusa ao reactivar não
 * receba um texto que só fala de criar.
 *
 * **Se estás aqui a construir um provisionamento automático, uma importação em
 * lote de colaboradores ou qualquer chamador SEM sessão: pára.** Este travão é
 * fail-closed e essa chamada será recusada. A correcção não é abrir excepção ao
 * travão — é decidir o que significa «e-mail confirmado» para um processo sem
 * pessoa. Hoje ninguém está nessa situação: o provisionamento do tenant cria o
 * primeiro `User` directamente em Postgres, não por este serviço.
 */
async function exigirEmailConfirmadoParaGerirUtilizadores(
  acto: 'criar' | 'reactivar' | 'reenviar',
): Promise<void> {
  // Import tardio (`carregarAuth`) e não estático — ver o comentário gémeo em
  // `financas/faturacao.service.ts`: `@/lib/auth` arrasta o next-auth inteiro e
  // este serviço é importado por todas as páginas de core-tenancy, incluindo as
  // de leitura. Um só `import()` partilhado: ver `lib/auth-tardio.ts` (#933).
  const { auth } = await carregarAuth();
  const sessao = await auth();
  if (sessao?.user?.emailVerificado === true) return;

  const verbo =
    acto === 'criar'
      ? 'criar utilizadores'
      : acto === 'reactivar'
        ? 'reactivar utilizadores'
        : 'reenviar convites';
  throw new BusinessRuleError(
    'EMAIL_POR_CONFIRMAR_UTILIZADORES',
    `Para ${verbo} é preciso confirmar o endereço de e-mail da conta — é o que impede ` +
      'que se convidem terceiros a partir de uma conta por confirmar. Abra a ligação de ' +
      'confirmação que lhe enviámos; o aviso no painel reenvia-a se precisar de outra. ' +
      'Se já confirmou há pouco, a sessão só o reflecte na actualização seguinte (até 15 ' +
      'minutos) — terminar e iniciar sessão outra vez aplica a confirmação de imediato.',
  );
}

/**
 * #181 — quem gere papéis só delega o que tem. Recusa quando `pedidas` contém
 * alguma permissão que o actor (`ctx.userId`) não tem; o ADMIN (todas as
 * permissões do catálogo) passa sempre. A fonte é a BD, não a sessão: é a
 * mesma leitura que concede o acesso, sem a janela de 15 minutos do JWT.
 * Corre ANTES de qualquer escrita (Keycloak incluído).
 */
async function exigirPermissoesDelegaveis(
  pedidas: Iterable<string>,
  ctx: Ctx,
  mensagem = 'Não pode conceder permissões que não tem',
): Promise<void> {
  const actor = await prismaBase.user.findFirst({
    // #706: um actor desactivado não domina ninguém, nem na janela de 15 min do JWT.
    where: { id: ctx.userId, tenantId: ctx.tenantId, deletedAt: null, ativo: true },
    include: USER_INCLUDE,
  });
  const doActor = new Set(actor ? mapUser(actor as unknown as PrismaUserWithRoles).permissoes : []);
  const alheias = [...new Set(pedidas)].filter((code) => !doActor.has(code));
  if (alheias.length > 0) {
    throw new BusinessRuleError(
      'PERMISSAO_NAO_DELEGAVEL',
      `${mensagem}: ${alheias.sort().join(', ')}.`,
    );
  }
}

/**
 * #706 — o alvo tem de estar DOMINADO pelo actor: quem repõe a palavra-passe,
 * edita, desactiva, reactiva ou troca os papéis de um utilizador tem de ter
 * todas as permissões dele. Sem isto um GESTOR repunha a palavra-passe de um
 * ADMIN e entrava como ADMIN. O ADMIN domina todos. Corre antes do Keycloak.
 */
async function exigirAlvoDominado(alvo: PrismaUserWithRoles, ctx: Ctx): Promise<void> {
  await exigirPermissoesDelegaveis(
    mapUser(alvo).permissoes,
    ctx,
    'Não pode gerir um utilizador com permissões que não tem',
  );
}

/** #706 — o mesmo para papéis: não se edita nem remove um papel com mais do que o actor tem. */
async function exigirPapelDominado(papel: PrismaRoleWithPerms, ctx: Ctx): Promise<void> {
  await exigirPermissoesDelegaveis(
    papel.permissions.map((rp) => rp.permission.code),
    ctx,
    'Não pode alterar um papel com permissões que não tem',
  );
}

/**
 * #800 — mudar as permissões de um papel (ou removê-lo) muda as de quem o tem: o actor tem de
 * dominar cada titular, senão um GESTOR rebaixava, através de um papel que domina, alguém que não
 * domina. Conta com as permissões ACTUAIS dos titulares (todas, não só as deste papel).
 */
async function exigirTitularesDominados(roleId: string, ctx: Ctx): Promise<void> {
  // As permissões de um utilizador são a união das dos seus papéis (`mapUser`): basta ler os
  // pares papel→permissão de todos os papéis que algum titular tem.
  const dosTitulares = await prismaBase.rolePermission.findMany({
    where: {
      role: {
        tenantId: ctx.tenantId,
        users: { some: { user: { tenantId: ctx.tenantId, deletedAt: null, roles: { some: { roleId } } } } },
      },
    },
    select: { permission: { select: { code: true } } },
  });
  await exigirPermissoesDelegaveis(
    dosTitulares.map((rp) => rp.permission.code),
    ctx,
    'Não pode alterar um papel de que dependem utilizadores com permissões que não tem',
  );
}

/** Permissões que os papéis `roleIds` (do tenant) conferem, em conjunto. */
async function permissoesDosPapeis(roleIds: string[], ctx: Ctx): Promise<string[]> {
  if (roleIds.length === 0) return [];
  const rps = await prismaBase.rolePermission.findMany({
    where: { roleId: { in: roleIds }, role: { tenantId: ctx.tenantId } },
    include: { permission: true },
  });
  return rps.map((rp) => rp.permission.code);
}

/**
 * Convite por cumprir (#583): a identidade ainda tem `VERIFY_EMAIL` ou
 * `UPDATE_PASSWORD` pendente. Sem identidade no realm não há convite a reenviar.
 */
function conviteEstaPendente(identidade: { requiredActions?: string[] } | null): boolean {
  const accoes = identidade?.requiredActions ?? [];
  return accoes.includes('VERIFY_EMAIL') || accoes.includes('UPDATE_PASSWORD');
}

async function findUser(userId: string, ctx: Ctx): Promise<PrismaUserWithRoles> {
  const user = await prismaBase.user.findFirst({
    where: { id: userId, tenantId: ctx.tenantId, deletedAt: null },
    include: USER_INCLUDE,
  });
  if (!user) throw new NotFoundError('Utilizador não encontrado');
  return user as unknown as PrismaUserWithRoles;
}

/** Voltas máximas da reconciliação: só se repete se outro pedido mexeu no `ativo` ou no realm. */
const VOLTAS_ALINHAR_IDENTIDADE = 3;

/**
 * #974 — põe a identidade do Keycloak no estado que a base COMMITOU, sem tranca nenhuma
 * durante as chamadas HTTP.
 *
 * As chamadas ao Keycloak antes da tx não chegam sozinhas: com uma reactivação e uma
 * desactivação do mesmo utilizador em simultâneo, a ordem das chamadas ao realm e a ordem dos
 * commits cruzam-se, e o realm podia ficar ligado com a base `ativo: false`. Aqui, em cada
 * volta: lê o `ativo` commitado, lê o `enabled` do realm; se batem, acabou; senão escreve o da
 * base e volta a verificar. Converge: a última escrita no realm é de quem, a seguir, releu a
 * base e o realm e os viu iguais; e quem commitou por último lê a base depois do seu commit —
 * se o realm discordasse, escrevia ele, mais tarde. Logo, terminadas as operações, realm =
 * `ativo` final. Ler antes de escrever poupa a escrita (e o logout das sessões) no caso normal.
 *
 * Nunca lança: corre depois de a base ter commitado, ou no `catch` de quem já vai lançar.
 * Se o Keycloak falhar aqui, uma desactivação continua fechada — `resolverUtilizadorLocal`
 * (`lib/auth.ts`) recusa `ativo: false` no login e na re-resolução (ADR-0011), com o realm
 * ligado ou não; uma reactivação fica sem entrar até alguém a repetir. Fica `logger.error`.
 */
async function alinharIdentidadeComBase(
  userId: string,
  tenantId: string,
  keycloakSub: string,
  /** No `catch` de uma escrita falhada o realm já mudou de certeza: escreve sem ler antes. */
  { escreverJa = false }: { escreverJa?: boolean } = {},
) {
  let escrever = escreverJa;
  try {
    for (let volta = 0; volta < VOLTAS_ALINHAR_IDENTIDADE; volta++) {
      const u = await prismaBase.user.findFirst({
        where: { id: userId, tenantId },
        select: { ativo: true, deletedAt: true },
      });
      // Sem linha ou eliminado: a identidade fica desligada.
      const ativo = u ? u.ativo && !u.deletedAt : false;
      if (!escrever) {
        const identidade = await obterIdentidade(keycloakSub);
        if (!identidade) return; // o realm não a conhece: nada a alinhar
        if (identidade.enabled === ativo) return;
      }
      await definirActivo(keycloakSub, ativo);
      escrever = false;
    }
    logger.error(
      { userId, keycloakSub },
      '[utilizadores] identidade não alinhada com a base: o estado mudou em todas as voltas',
    );
  } catch (e) {
    logger.error(
      { err: (e as Error)?.message, userId, keycloakSub },
      '[utilizadores] identidade não alinhada com a base: Keycloak falhou',
    );
  }
}

async function findRole(roleId: string, ctx: Ctx): Promise<PrismaRoleWithPerms> {
  const role = await prismaBase.role.findFirst({
    where: { id: roleId, tenantId: ctx.tenantId },
    include: ROLE_INCLUDE,
  });
  if (!role) throw new NotFoundError('Papel não encontrado');
  return role as unknown as PrismaRoleWithPerms;
}

// ---------------------------------------------------------------------------
// Implementação
// ---------------------------------------------------------------------------

export const userAdminService: IUserAdminService = {
  // ---- Utilizadores ----

  /** KPI (#104): utilizadores não apagados do tenant, activos e inactivos — o universo de `listarUtilizadores`. */
  async contarUtilizadores(_filter: Record<string, never>, ctx: Ctx) {
    return prismaBase.user.count({ where: { tenantId: ctx.tenantId, deletedAt: null } });
  },

  async listarUtilizadores(filter: FilterUserInput, ctx: Ctx) {
    return paginate(
      async (args) => {
        const users = await prismaBase.user.findMany({
          ...args,
          where: {
            tenantId: ctx.tenantId,
            deletedAt: null,
            ...(filter.ativo !== undefined ? { ativo: filter.ativo } : {}),
            ...(filter.roleId ? { roles: { some: { roleId: filter.roleId } } } : {}),
            ...(filter.search
              ? {
                  OR: [
                    { nome: { contains: filter.search, mode: 'insensitive' } },
                    { email: { contains: filter.search, mode: 'insensitive' } },
                  ],
                }
              : {}),
          },
          include: USER_INCLUDE,
        });
        return users.map((u) => mapUser(u as unknown as PrismaUserWithRoles));
      },
      { cursor: filter.cursor, take: filter.take, orderBy: { createdAt: 'desc' } },
    );
  },

  async obterUtilizador(userId: string, ctx: Ctx) {
    return mapUser(await findUser(userId, ctx));
  },

  /**
   * Convidar um colaborador — o mesmo mecanismo do registo público (ADR-0013
   * §5-bis): Keycloak PRIMEIRO (identidade sem palavra-passe, com
   * VERIFY_EMAIL + UPDATE_PASSWORD pendentes), Postgres depois, e por fim o
   * e-mail de acções. Só se convida quem o realm ainda não conhece (#549): uma
   * identidade preexistente sem `User` local (a do administrador de plataforma,
   * p.ex.) é recusada; se algo falhar depois de a criarmos, apaga-se, para que
   * o segundo clique não bata nessa recusa.
   * O papel é atribuído à partida — nada viaja dentro de um convite.
   */
  async criarUtilizador(input: CreateUserInput, ctx: Ctx) {
    // ADR-0031: antes de tudo o resto — não se gasta quota do limitador de
    // convites num pedido que nunca vai passar.
    await exigirEmailConfirmadoParaGerirUtilizadores('criar');

    // Limite do plano (#98): antes do limitador (não gasta quota num pedido que
    // não passa) e antes do Keycloak. Um convite criado inactivo não ocupa lugar.
    if (input.ativo ?? true) await exigirLugarDeUtilizador(ctx.tenantId);

    // #181: convidar com papéis é atribuí-los — o actor só delega o que tem.
    // Antes do limitador e do Keycloak: recusado, nada é escrito.
    await exigirPermissoesDelegaveis(await permissoesDosPapeis(input.roleIds, ctx), ctx);

    // Limitação de tráfego por tenant (ADR-0014). Vive aqui, e não na action,
    // por duas razões: o `createSafeAction` não tem gancho de limitação, e é
    // este o caminho que dispara efectivamente o e-mail de acções do Keycloak.
    //
    // Ficou órfã no merge da Fase 2: o `w8-cache` pôs o limitador na rota
    // `/api/auth/invite`, que o `w8-identidade` apagou ao mover os convites
    // para o Keycloak. Nenhum dos dois agentes podia ter visto — o cache não
    // sabia que a rota ia morrer, o identidade não sabia do limitador — e a
    // superfície de convites, que é uma das três que o ADR-0014 cobre, ficou
    // sem protecção nenhuma.
    const rl = await inviteLimiter.consume(`${ctx.tenantId}::convite`);
    if (rl.limited) {
      throw new BusinessRuleError(
        'DEMASIADOS_CONVITES',
        `Demasiados convites enviados. Tente novamente dentro de ${Math.ceil(rl.retryAfterSec / 60)} minutos.`,
      );
    }

    const email = input.email.toLowerCase().trim();

    // O e-mail é único em TODO o sistema (CONTEXT.md): uma Identidade pertence
    // a exactamente um Tenant. A verificação é global de propósito — e a
    // mensagem diz porquê, com as palavras certas.
    const existing = await prismaBase.user.findFirst({
      where: { email },
      select: { id: true },
    });
    if (existing) {
      throw new BusinessRuleError(
        'EMAIL_JA_REGISTADO',
        'Este endereço de e-mail já está associado a uma conta GestPro. Cada pessoa tem uma única identidade, numa única empresa — quem gere duas empresas precisa de dois endereços de e-mail distintos.',
      );
    }

    // Verificar que os roles existem e pertencem ao tenant
    const roles = await prismaBase.role.findMany({
      where: { id: { in: input.roleIds }, tenantId: ctx.tenantId },
    });
    if (roles.length !== input.roleIds.length) {
      throw new NotFoundError('Um ou mais papéis não existem');
    }

    // Dois modos de entrada (ADR-0030 §1). Por palavra-passe, a conta nasce com
    // o e-mail já dado por bom e só `UPDATE_PASSWORD` pendente: com
    // `VERIFY_EMAIL` também pendente o direct grant recusaria à mesma e a
    // pessoa ficava trancada do lado de fora.
    const porPalavraPasse = input.metodoAcesso === 'palavra-passe';

    // 1. Keycloak primeiro — o lado sem transacção (ADR-0013 §2). Se falhar,
    //    nada foi escrito em Postgres e o pedido é simplesmente repetível.
    // As acções são escolha explícita de quem chama (sem omissão em
    // `garantirUtilizador`), e aqui os dois modos querem coisas diferentes:
    // o convite por e-mail quer a verificação pendente, porque é o clique no
    // e-mail que prova o endereço; a palavra-passe atribuída não a pode
    // querer, porque com `VERIFY_EMAIL` pendente o direct grant recusa e quem
    // recebeu a palavra-passe não entrava com ela.
    const { sub: keycloakSub, criado } = await garantirUtilizador({
      email,
      nome: input.nome,
      accoes: porPalavraPasse ? ['UPDATE_PASSWORD'] : ['VERIFY_EMAIL', 'UPDATE_PASSWORD'],
      // Quem atribui a palavra-passe responde pelo endereço (ADR-0030 §3); no
      // convite é o clique no e-mail que o prova.
      emailVerificado: porPalavraPasse,
    });
    // #549: identidade que já existia não é deste tenant — sem palavra-passe,
    // sem `User`, sem e-mail de acções. Nada é escrito.
    if (!criado) {
      throw new BusinessRuleError(
        'EMAIL_JA_REGISTADO',
        'Este endereço de e-mail já está associado a uma conta GestPro. Cada pessoa tem uma única identidade, numa única empresa — quem gere duas empresas precisa de dois endereços de e-mail distintos.',
      );
    }

    // Temporária: o Keycloak acrescenta `UPDATE_PASSWORD` e obriga a mudar ao
    // primeiro acesso. Fica em memória até ser mostrada — nunca em Postgres,
    // nunca num log.
    const palavraPasseInicial = porPalavraPasse ? gerarPalavraPasseInicial() : null;
    let userId: string;
    try {
      if (palavraPasseInicial) {
        await definirPalavraPasse(keycloakSub, palavraPasseInicial, { temporaria: true });
      }

      // 2. Postgres numa transacção.
      userId = await prismaBase.$transaction(async (tx) => {
        // #560: tranca e recontagem na tx que cria — a pré-verificação lá em cima não chega
        // contra pedidos simultâneos. Recusado aqui, o `catch` abaixo apaga a identidade.
        if (input.ativo ?? true) await exigirLugarNoPlanoEmTx(tx, ctx.tenantId, 'utilizadores');
        const u = await tx.user.create({
          data: {
            tenantId: ctx.tenantId,
            keycloakSub,
            nome: input.nome,
            email,
            ativo: input.ativo ?? true,
          },
        });
        await tx.userRole.createMany({
          data: input.roleIds.map((roleId) => ({ userId: u.id, roleId })),
        });
        // #737: o modo de acesso, nunca a palavra-passe (que nem passa por esta função).
        await registarAuditoriaEmTx(
          tx,
          {
            entidade: 'User',
            entidadeId: u.id,
            accao: 'CREATE',
            operacao: 'CRIAR',
            depois: {
              id: u.id,
              nome: u.nome,
              email: u.email,
              ativo: u.ativo,
              papeis: roles.map((r) => ({ id: r.id, nome: r.nome })),
              metodoAcesso: porPalavraPasse ? 'palavra-passe' : 'convite',
            },
          },
          ctx,
        );
        return u.id;
      });
    } catch (erro) {
      // A identidade foi criada por esta chamada: sem ela apagada, a repetição
      // bateria para sempre na recusa acima. Se um `User` já a referencia
      // (corrida), tem dono — não se toca.
      try {
        const dono = await prismaBase.user.findFirst({ where: { keycloakSub }, select: { id: true } });
        if (dono) logger.warn({ keycloakSub }, '[utilizadores] identidade já tem User local — não se apaga');
        else await eliminarUtilizador(keycloakSub);
      } catch (e) {
        logger.error(
          { err: (e as Error)?.message, status: (e as { status?: number })?.status, keycloakSub },
          '[utilizadores] identidade órfã por apagar no Keycloak',
        );
      }
      throw erro;
    }

    // 3. No modo convite, o e-mail de acções é o que dá entrada no produto.
    //    Falha não é fatal, mas voltar a submeter já é recusado (#549): o
    //    utilizador existe — reenvia-se pelo `reenviarConvite` (#583), no
    //    detalhe do utilizador. No modo palavra-passe não há e-mail nenhum a depender.
    if (!porPalavraPasse) await dispararEmailAccoes(keycloakSub);

    // A palavra-passe sai daqui UMA vez, ao lado do utilizador e fora dele:
    // não faz parte do modelo, não volta em nenhuma leitura (ADR-0030 §2).
    return {
      utilizador: mapUser(await findUser(userId, ctx)),
      palavraPasseInicial,
    };
  },

  /**
   * Repõe a palavra-passe de um utilizador (ADR-0030 §6, emendado pelo #800).
   *
   * Pede ao Keycloak o e-mail de acções com `UPDATE_PASSWORD` para o PRÓPRIO
   * utilizador — o mesmo da recuperação self-service (#178). O actor nunca vê
   * palavra-passe nenhuma: com a temporária devolvida, um GESTOR repunha a de
   * outro GESTOR (que domina, #706) e entrava como ele, falsificando a autoria
   * no trilho. A palavra-passe actual continua válida até o titular a mudar.
   */
  async reporPalavraPasse(userId: string, ctx: Ctx): Promise<void> {
    const user = await findUser(userId, ctx); // garante que existe e é do tenant
    await exigirAlvoDominado(user, ctx); // #706

    const rl = await inviteLimiter.consume(`${ctx.tenantId}::reposicao`);
    if (rl.limited) {
      throw new BusinessRuleError(
        'DEMASIADAS_REPOSICOES',
        `Demasiadas reposições seguidas. Tente novamente dentro de ${Math.ceil(rl.retryAfterSec / 60)} minutos.`,
      );
    }

    if (!(await dispararRecuperacaoPalavraPasse(user.keycloakSub))) {
      throw new BusinessRuleError(
        'ENVIO_REPOSICAO_FALHOU',
        'Não foi possível enviar o e-mail de reposição. Tente novamente dentro de alguns minutos.',
      );
    }

    // #737: só o Keycloak mudou — o trilho vai numa tx própria, depois de o pedido passar.
    const retrato = retratoUtilizador(user);
    await prismaBase.$transaction((tx) =>
      registarAuditoriaEmTx(
        tx,
        {
          entidade: 'User',
          entidadeId: user.id,
          accao: 'UPDATE',
          operacao: 'REPOR_PALAVRA_PASSE',
          antes: retrato,
          depois: { ...retrato, ligacaoDeReposicaoEnviada: true },
        },
        ctx,
      ),
    );
  },

  /**
   * O convite ainda está por cumprir? (#583) — lê as acções obrigatórias da
   * identidade no Keycloak, que é quem as guarda. Só serve a apresentação (o
   * botão «Reenviar convite»): `null` quando o realm não responde, e quem
   * decide continua a ser `reenviarConvite`, que volta a ler.
   */
  async convitePendente(userId: string, ctx: Ctx): Promise<boolean | null> {
    const user = await findUser(userId, ctx);
    try {
      return conviteEstaPendente(await obterIdentidade(user.keycloakSub));
    } catch (e) {
      logger.warn({ err: (e as Error)?.message, userId }, '[utilizadores] estado do convite ilegível');
      return null;
    }
  },

  /**
   * Reenvia o convite (#583): o mesmo e-mail de acções do passo 3 de
   * `criarUtilizador`, para quando esse envio falhou (não é fatal) e o
   * convidado ficou sem forma de entrar — submeter de novo dá
   * `EMAIL_JA_REGISTADO` e o reenvio da verificação exige a sessão dele.
   *
   * Só enquanto o convite estiver pendente (`VERIFY_EMAIL` ou `UPDATE_PASSWORD`
   * por cumprir na identidade) e contando para o limite de convites — o MESMO
   * balde do convite novo (ADR-0014): reenviar não é uma porta lateral para
   * mandar mais e-mails do que convidar deixaria.
   */
  async reenviarConvite(userId: string, ctx: Ctx): Promise<void> {
    const user = await findUser(userId, ctx); // 404 fora do tenant
    await exigirAlvoDominado(user, ctx); // #706
    await exigirEmailConfirmadoParaGerirUtilizadores('reenviar'); // ADR-0031, como convidar

    if (!user.ativo) {
      throw new BusinessRuleError(
        'UTILIZADOR_INACTIVO',
        'O utilizador está inactivo. Reactive-o antes de lhe reenviar o convite.',
      );
    }
    if (!conviteEstaPendente(await obterIdentidade(user.keycloakSub))) {
      throw new BusinessRuleError(
        'CONVITE_NAO_PENDENTE',
        'Este utilizador já aceitou o convite. Se não consegue entrar, reponha a palavra-passe.',
      );
    }

    // Depois das recusas (não se gasta quota num pedido que não passa), antes do envio.
    const rl = await inviteLimiter.consume(`${ctx.tenantId}::convite`);
    if (rl.limited) {
      throw new BusinessRuleError(
        'DEMASIADOS_CONVITES',
        `Demasiados convites enviados. Tente novamente dentro de ${Math.ceil(rl.retryAfterSec / 60)} minutos.`,
      );
    }

    if (!(await dispararEmailAccoes(user.keycloakSub))) {
      throw new BusinessRuleError(
        'ENVIO_CONVITE_FALHOU',
        'Não foi possível enviar o convite. Tente novamente dentro de alguns minutos.',
      );
    }

    // Só o Keycloak agiu — o trilho vai numa tx própria, depois de o envio passar (como #737/#800).
    const retrato = retratoUtilizador(user);
    await prismaBase.$transaction((tx) =>
      registarAuditoriaEmTx(
        tx,
        {
          entidade: 'User',
          entidadeId: user.id,
          accao: 'UPDATE',
          operacao: 'REENVIAR_CONVITE',
          antes: retrato,
          depois: { ...retrato, conviteReenviado: true },
        },
        ctx,
      ),
    );
  },

  async actualizarUtilizador(userId: string, input: UpdateUserInput, ctx: Ctx) {
    const actual = await findUser(userId, ctx); // garante que existe e pertence ao tenant
    await exigirAlvoDominado(actual, ctx); // #706 (reactivar passa por aqui)

    // Reactivação/desactivação escreve NOS DOIS lados (ADR-0013): Keycloak
    // primeiro. Na desactivação qualquer ordem é segura (falhe o lado que
    // falhar, o acesso fica fechado); na reactivação a ordem Keycloak-primeiro
    // evita um User local activo cuja identidade continua desligada.
    const tocaKeycloak = input.ativo !== undefined && input.ativo !== actual.ativo;
    if (tocaKeycloak) {
      // Reactivar é dar entrada nova no produto e conta como criar (ADR-0031).
      // Desactivar NÃO é travado: um estado de onde o cliente não pode sair é
      // uma armadilha, e fechar uma conta nunca pode depender de um e-mail.
      if (input.ativo) {
        await exigirEmailConfirmadoParaGerirUtilizadores('reactivar');
        await exigirLugarDeUtilizador(ctx.tenantId); // #98: reactivar ocupa um lugar
      }
      try {
        await definirActivo(actual.keycloakSub, input.ativo === true);
      } catch (erro) {
        // A escrita pode ter chegado ao realm antes de falhar: volta ao que a base tem (#974).
        await alinharIdentidadeComBase(userId, ctx.tenantId, actual.keycloakSub, { escreverJa: true });
        throw erro;
      }
    }

    const data: Record<string, unknown> = {};
    if (input.nome !== undefined) data.nome = input.nome;
    if (input.ativo !== undefined) data.ativo = input.ativo;

    if (Object.keys(data).length > 0) {
      try {
        await prismaBase.$transaction(async (tx) => {
          // #961 (gémeo do #957): a decisão «ocupa um lugar» lê-se com a linha TRANCADA e
          // relida aqui dentro — com a leitura de fora, duas reactivações do mesmo utilizador
          // liam as duas `ativo: false` e a segunda contava o lugar que a primeira acabara de
          // ocupar (`LIMITE_PLANO_UTILIZADORES`, e o catch desligava a identidade de um
          // utilizador activo). Ordem de trancas: `User` → advisory do limite. `FOR NO KEY
          // UPDATE`, não `FOR UPDATE`: há FKs para `User` (`UserRole`…), cujos INSERT tomam
          // `FOR KEY SHARE`; `NO KEY UPDATE` não colide com eles e é a tranca que o UPDATE já
          // toma. Só a tranca local fica dentro da tx — o Keycloak foi chamado antes.
          await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
          const relido = await tx.user.findFirst({
            where: { id: userId, tenantId: ctx.tenantId, deletedAt: null },
            select: { ativo: true },
          });
          if (!relido) throw new NotFoundError('Utilizador não encontrado');
          const antes = { ...retratoUtilizador(actual), ativo: relido.ativo };
          // #737: a operação diz a intenção — (des)activar pesa mais do que mudar o nome.
          const operacao =
            input.ativo !== undefined && input.ativo !== relido.ativo
              ? input.ativo
                ? 'REACTIVAR'
                : 'DESACTIVAR'
              : 'ACTUALIZAR';
          // #560: a pré-verificação acima não chega contra reactivações/convites simultâneos.
          if (input.ativo === true && !relido.ativo) {
            await exigirLugarNoPlanoEmTx(tx, ctx.tenantId, 'utilizadores');
          }
          // update por id: o findUser acima já validou o tenant (regra CLAUDE.md).
          const u = await tx.user.update({ where: { id: userId }, data });
          await registarAuditoriaEmTx(
            tx,
            {
              entidade: 'User',
              entidadeId: userId,
              accao: 'UPDATE',
              operacao,
              antes,
              depois: { ...antes, nome: u.nome, ativo: u.ativo },
            },
            ctx,
          );
        });
      } catch (erro) {
        // #560/#961/#974: a identidade já mudou no Keycloak e a tx não commitou — o realm
        // volta ao `ativo` que a base TEM (não a um «desligado» cego: se outra reactivação
        // simultânea ganhou, a linha está activa e a identidade fica ligada).
        if (tocaKeycloak) {
          await alinharIdentidadeComBase(userId, ctx.tenantId, actual.keycloakSub, { escreverJa: true });
        }
        throw erro;
      }
      // #974: com uma (des)activação simultânea, a ordem das chamadas ao realm e a dos commits
      // podem cruzar-se — depois do commit, o realm fica com o `ativo` final da base.
      if (input.ativo !== undefined) {
        await alinharIdentidadeComBase(userId, ctx.tenantId, actual.keycloakSub);
      }
    }
    return mapUser(await findUser(userId, ctx));
  },

  async desactivarUtilizador(userId: string, ctx: Ctx) {
    const user = await findUser(userId, ctx);

    // Não permitir desactivar o próprio utilizador
    if (userId === ctx.userId) {
      throw new BusinessRuleError('AUTO_DESACTIVACAO', 'Não pode desactivar o próprio utilizador');
    }
    await exigirAlvoDominado(user, ctx); // #706

    // Guarda ULTIMO_ADMIN (Wave 3): impede desactivar o último admin activo do tenant
    const temRoleAdmin = user.roles.some((ur) => ur.role.nome === 'ADMIN');
    if (temRoleAdmin) {
      const adminsRestantes = await contarAdminsAtivos(ctx.tenantId, { excludeUserId: userId });
      if (adminsRestantes === 0) {
        throw new BusinessRuleError(
          'ULTIMO_ADMIN',
          'Não é possível desactivar o último administrador da empresa',
        );
      }
    }

    // Desactiva nos DOIS lados (ADR-0013): no Keycloak desliga a identidade e
    // encerra as sessões SSO; localmente fecha a autorização. A re-resolução
    // dos 15 minutos (ADR-0011) apanha quem tinha sessão aberta.
    // Reversível (#179): só `ativo = false` — `deletedAt` é eliminação, e as
    // leituras que o filtram tornariam o utilizador inalcançável para sempre.
    try {
      await definirActivo(user.keycloakSub, false);
      await prismaBase.$transaction(async (tx) => {
        const u = await tx.user.update({
          where: { id: userId },
          data: { ativo: false },
        });
        await registarAuditoriaEmTx(
          tx,
          {
            entidade: 'User',
            entidadeId: userId,
            accao: 'UPDATE',
            operacao: 'DESACTIVAR',
            antes: retratoUtilizador(user),
            depois: { ...retratoUtilizador(user), ativo: u.ativo },
          },
          ctx,
        );
      });
    } catch (erro) {
      // #974: nada commitou (o realm pode ter desligado antes de a tx falhar) — o realm volta
      // ao `ativo` que a base tem.
      await alinharIdentidadeComBase(userId, ctx.tenantId, user.keycloakSub, { escreverJa: true });
      throw erro;
    }
    // #974: uma reactivação simultânea pode ter religado o realm depois do nosso
    // `definirActivo(false)` e commitado antes de nós — o realm fica com o `ativo` final.
    await alinharIdentidadeComBase(userId, ctx.tenantId, user.keycloakSub);
  },

  /**
   * #179 — o caminho de volta de `desactivarUtilizador`. É o mesmo de
   * `actualizarUtilizador({ ativo: true })`: travão do e-mail (ADR-0031) e
   * limite do plano (#98) antes do Keycloak, Keycloak primeiro, Postgres depois.
   */
  async reactivarUtilizador(userId: string, ctx: Ctx) {
    return userAdminService.actualizarUtilizador(userId, { ativo: true }, ctx);
  },

  async atribuirRoles(input: AssignRoleInput, ctx: Ctx) {
    const user = await findUser(input.userId, ctx);
    await exigirPermissoesDelegaveis(await permissoesDosPapeis(input.roleIds, ctx), ctx); // #181: o «depois»

    const roles = await prismaBase.role.findMany({
      where: { id: { in: input.roleIds }, tenantId: ctx.tenantId },
    });
    if (roles.length !== input.roleIds.length) {
      throw new NotFoundError('Um ou mais papéis não existem');
    }

    // Guarda ULTIMO_ADMIN (#176): a lista nova não pode tirar o ADMIN ao último
    // administrador activo do tenant — nem ao próprio actor.
    const perdeAdmin =
      user.ativo &&
      user.deletedAt === null &&
      user.roles.some((ur) => ur.role.nome === 'ADMIN') &&
      !roles.some((r) => r.nome === 'ADMIN');
    if (perdeAdmin && (await contarAdminsAtivos(ctx.tenantId, { excludeUserId: user.id })) === 0) {
      throw new BusinessRuleError(
        'ULTIMO_ADMIN',
        'Não é possível retirar o papel ADMIN ao último administrador da empresa',
      );
    }
    // #706: o «antes» — não se rebaixa quem tem mais. Depois do ULTIMO_ADMIN, que é a
    // mensagem mais útil quando as duas recusam (contrato do #176).
    await exigirAlvoDominado(user, ctx);

    await prismaBase.$transaction(async (tx) => {
      await tx.userRole.deleteMany({ where: { userId: input.userId } });
      await tx.userRole.createMany({
        data: input.roleIds.map((roleId) => ({ userId: input.userId, roleId })),
      });
      await registarAuditoriaEmTx(
        tx,
        {
          entidade: 'User',
          entidadeId: input.userId,
          accao: 'UPDATE',
          operacao: 'ATRIBUIR_PAPEIS',
          antes: retratoUtilizador(user),
          depois: {
            ...retratoUtilizador(user),
            papeis: roles.map((r) => ({ id: r.id, nome: r.nome })),
          },
        },
        ctx,
      );
    });

    return mapUser(await findUser(input.userId, ctx));
  },

  // ---- Roles ----

  async listarRoles(ctx: Ctx) {
    const roles = await prismaBase.role.findMany({
      where: { tenantId: ctx.tenantId },
      include: ROLE_INCLUDE,
      orderBy: { nome: 'asc' },
    });
    return roles.map((r) => mapRole(r as unknown as PrismaRoleWithPerms));
  },

  async obterRole(roleId: string, ctx: Ctx) {
    return mapRole(await findRole(roleId, ctx));
  },

  async criarRole(input: CreateRoleInput, ctx: Ctx) {
    const existing = await prismaBase.role.findFirst({
      where: { tenantId: ctx.tenantId, nome: input.nome },
    });
    if (existing) throw new BusinessRuleError('ROLE_DUPLICADO', 'Papel com este nome já existe');
    await exigirPermissoesDelegaveis(input.permissionCodes, ctx); // #181

    const allPerms = input.permissionCodes.length > 0
      ? await prismaBase.permission.findMany({ where: { code: { in: input.permissionCodes } } })
      : [];
    const permByCode = Object.fromEntries(allPerms.map((p) => [p.code, p]));

    const role = await prismaBase.$transaction(async (tx) => {
      const r = await tx.role.create({
        data: { tenantId: ctx.tenantId, nome: input.nome, descricao: input.descricao },
      });
      if (allPerms.length > 0) {
        await tx.rolePermission.createMany({
          data: input.permissionCodes
            .filter((code) => permByCode[code])
            .map((code) => ({ roleId: r.id, permissionId: permByCode[code].id })),
          skipDuplicates: true,
        });
      }
      await registarAuditoriaEmTx(
        tx,
        {
          entidade: 'Role',
          entidadeId: r.id,
          accao: 'CREATE',
          operacao: 'CRIAR',
          depois: {
            id: r.id,
            nome: r.nome,
            descricao: r.descricao,
            isSystem: r.isSystem,
            permissoes: allPerms.map((p) => p.code).sort(),
          },
        },
        ctx,
      );
      return r;
    });

    return mapRole(await findRole(role.id, ctx));
  },

  async actualizarRole(roleId: string, input: UpdateRoleInput, ctx: Ctx) {
    const antes = await findRole(roleId, ctx);
    await exigirPapelDominado(antes, ctx); // #706: o ADMIN só o edita o ADMIN
    if (input.permissionCodes !== undefined) {
      await exigirPermissoesDelegaveis(input.permissionCodes, ctx); // #181
      await exigirTitularesDominados(roleId, ctx); // #800
    }

    await prismaBase.$transaction(async (tx) => {
      const data: Record<string, unknown> = {};
      if (input.nome !== undefined) data.nome = input.nome;
      if (input.descricao !== undefined) data.descricao = input.descricao;
      if (Object.keys(data).length > 0) {
        await tx.role.update({ where: { id: roleId }, data });
      }

      if (input.permissionCodes !== undefined) {
        const allPerms = input.permissionCodes.length > 0
          ? await prismaBase.permission.findMany({ where: { code: { in: input.permissionCodes } } })
          : [];
        const permByCode = Object.fromEntries(allPerms.map((p) => [p.code, p]));

        await tx.rolePermission.deleteMany({ where: { roleId } });
        if (allPerms.length > 0) {
          await tx.rolePermission.createMany({
            data: input.permissionCodes
              .filter((code) => permByCode[code])
              .map((code) => ({ roleId, permissionId: permByCode[code].id })),
            skipDuplicates: true,
          });
        }
      }

      // #737: o «depois» lido na própria tx — é o que fica gravado no commit.
      const depois = await tx.role.findFirst({
        where: { id: roleId, tenantId: ctx.tenantId },
        include: ROLE_INCLUDE,
      });
      await registarAuditoriaEmTx(
        tx,
        {
          entidade: 'Role',
          entidadeId: roleId,
          accao: 'UPDATE',
          operacao: 'ACTUALIZAR',
          antes: retratoPapel(antes),
          depois: depois ? retratoPapel(depois as unknown as PrismaRoleWithPerms) : null,
        },
        ctx,
      );
    });

    return mapRole(await findRole(roleId, ctx));
  },

  async removerRole(roleId: string, ctx: Ctx) {
    const role = await findRole(roleId, ctx);
    if (role.isSystem) {
      throw new BusinessRuleError('ROLE_SISTEMA', 'Papéis de sistema não podem ser removidos');
    }
    await exigirPapelDominado(role, ctx); // #706
    await exigirTitularesDominados(roleId, ctx); // #800

    // Guarda ULTIMO_ADMIN (Wave 3): se este role for o único a conferir estado ADMIN no tenant,
    // e a sua remoção deixaria o tenant sem admins activos, bloqueia.
    // Verifica: há admins activos cuja única relação com ADMIN seria via este roleId?
    // Implementação: após excluir este role da contagem, quantos admins ficam?
    const adminsRestantes = await contarAdminsAtivos(ctx.tenantId, { excludeRoleId: roleId });
    const totalAdmins = await contarAdminsAtivos(ctx.tenantId);
    if (totalAdmins > 0 && adminsRestantes === 0) {
      throw new BusinessRuleError(
        'ULTIMO_ADMIN',
        'Não é possível remover o papel que confere acesso de administrador ao último administrador',
      );
    }

    // Cascade: RolePermission + UserRole eliminados pelo onDelete: Cascade do schema
    await prismaBase.$transaction(async (tx) => {
      // #737: quem perde o papel com a cascata fica no trilho — a cascata não deixa outro rasto.
      const afectados = await tx.userRole.findMany({ where: { roleId }, select: { userId: true } });
      await tx.role.delete({ where: { id: roleId } });
      await registarAuditoriaEmTx(
        tx,
        {
          entidade: 'Role',
          entidadeId: roleId,
          accao: 'DELETE',
          operacao: 'REMOVER',
          antes: { ...retratoPapel(role), utilizadores: afectados.map((a) => a.userId).sort() },
          depois: null,
        },
        ctx,
      );
    });
  },

  // ---- Catálogo de Permissões ----

  async listarPermissoes() {
    const perms = await prismaBase.permission.findMany({ orderBy: { code: 'asc' } });
    return perms.map(mapPerm);
  },
};
