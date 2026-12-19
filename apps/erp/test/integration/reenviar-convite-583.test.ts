/**
 * Oráculo do #583 — reenviar o convite quando o e-mail de acções falhou.
 *
 * O defeito: o convite (`criarUtilizador`, modo convite) dispara o e-mail de acções do Keycloak
 * como passo 3 e uma falha não é fatal (`dispararEmailAccoes` devolve `false`). Daí em diante não
 * havia caminho para o reenviar: submeter de novo dá `EMAIL_JA_REGISTADO`, o reenvio da verificação
 * exige a sessão do próprio convidado e a reposição de palavra-passe não limpa `VERIFY_EMAIL`.
 *
 * Contrato (`userAdminService.reenviarConvite`):
 *   R1 Um ADMIN reenvia o convite a um utilizador do seu tenant cuja identidade ainda tem
 *      `VERIFY_EMAIL` ou `UPDATE_PASSWORD` por cumprir: `dispararEmailAccoes(keycloakSub)` é
 *      chamado e fica UMA linha `User/UPDATE/REENVIAR_CONVITE` no trilho.
 *   R2 Um utilizador de outro tenant → `NotFoundError` (404), sem Keycloak e sem trilho.
 *   R3 O reenvio conta para o limite de convites (o MESMO balde `<tenant>::convite` do
 *      `criarUtilizador`): esgotado pelos reenvios, o convite novo também é recusado, e vice-versa.
 *   R4 Convite já cumprido (identidade sem acções pendentes) → `CONVITE_NAO_PENDENTE`, sem envio
 *      e sem gastar quota.
 *   R5 O Keycloak recusa o envio → `ENVIO_CONVITE_FALHOU`, sem trilho.
 *
 * Papéis e permissões REAIS do seed (`seedRbac`). Keycloak e sessão dobrados; Postgres real e efémero.
 * Requer: Docker em execução + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

const kc = vi.hoisted(() => {
  let n = 0;
  return {
    garantirUtilizador: vi.fn(async () => ({ sub: `kc-r583-novo-${Date.now()}-${++n}`, criado: true })),
    dispararEmailAccoes: vi.fn(async (_sub: string) => true),
    definirActivo: vi.fn(async (_sub: string, _ativo: boolean) => undefined),
    definirPalavraPasse: vi.fn(async (_sub: string, _pp: string, _o?: unknown) => undefined),
    dispararRecuperacaoPalavraPasse: vi.fn(async (_sub: string) => true),
    procurarPorEmail: vi.fn(async () => null),
    eliminarUtilizador: vi.fn(async (_sub: string) => undefined),
    obterIdentidade: vi.fn(async (sub: string) => ({
      id: sub,
      requiredActions: ['VERIFY_EMAIL', 'UPDATE_PASSWORD'] as string[],
    })),
  };
});
vi.mock('@/server/auth/keycloak', () => ({
  ErroKeycloak: class ErroKeycloak extends Error {},
  ...kc,
}));

const sessao = vi.hoisted(() => ({
  actual: { id: 'ninguem', tenantId: 'x', permissions: [] as string[], emailVerificado: true },
}));
vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { ...sessao.actual } })),
}));

describe.skipIf(skip)('#583 — reenviar o convite — DB efémera', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let svc: any; // userAdminService
  let rbac: typeof import('../../prisma/seed/rbac');
  const permsDe = (nome: string): string[] =>
    rbac.SYSTEM_ROLES.find((r) => r.nome === nome)!.permissionCodes;

  const sufixo = Date.now();
  const TENANT = `tenant-r583-${sufixo}`;
  const OUTRO = `tenant-r583-outro-${sufixo}`;
  /** Tenant só para esgotar o limitador, sem contaminar os outros casos. */
  const QUOTA = `tenant-r583-quota-${sufixo}`;

  const ids: Record<string, string> = {};
  const papeis: Record<string, Record<string, string>> = {};

  async function como(tenantId: string, adminId: string, fn: (s: any, ctx: any) => Promise<any>) {
    const perms = permsDe('ADMIN');
    sessao.actual = { id: adminId, tenantId, permissions: [...perms], emailVerificado: true };
    const ctx = { tenantId, userId: adminId, permissions: new Set(perms) };
    return runCtx({ tenantId, userId: adminId }, () => fn(svc, ctx));
  }

  async function capturarErro(fn: () => Promise<unknown>): Promise<any> {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    return undefined;
  }

  const trilho = (tenantId: string, entityId?: string) =>
    db.auditLog.findMany({ where: { tenantId, ...(entityId ? { entityId } : {}) } });

  async function novoTenant(id: string) {
    await db.tenant.create({
      data: { id, nome: `Tenant ${id}`, slug: id, nuit: await nuitUnico(db) },
    });
    const roles = await rbac.seedRbac(db, id);
    papeis[id] = Object.fromEntries(roles.map((r: any) => [r.nome, r.id]));
  }

  async function novoUser(tenantId: string, rotulo: string, papel: string) {
    const u = await db.user.create({
      data: {
        id: `user-r583-${rotulo}-${sufixo}`,
        tenantId,
        email: `r583-${rotulo}-${sufixo}@test.mz`,
        nome: rotulo,
        keycloakSub: `kc-r583-${rotulo}-${sufixo}`,
      },
    });
    await db.userRole.create({ data: { userId: u.id, roleId: papeis[tenantId][papel] } });
    return u.id as string;
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ userAdminService: svc } = await import('@/server/services/plataforma/user-admin.service'));
    rbac = await import('../../prisma/seed/rbac');

    for (const t of [TENANT, OUTRO, QUOTA]) await novoTenant(t);

    ids.admin = await novoUser(TENANT, 'admin', 'ADMIN');
    ids.convidado = await novoUser(TENANT, 'convidado', 'OPERADOR');
    ids.cumprido = await novoUser(TENANT, 'cumprido', 'OPERADOR');
    ids.falha = await novoUser(TENANT, 'falha', 'OPERADOR');
    ids.adminOutro = await novoUser(OUTRO, 'admin-outro', 'ADMIN');
    ids.convidadoOutro = await novoUser(OUTRO, 'convidado-outro', 'OPERADOR');
    ids.adminQuota = await novoUser(QUOTA, 'admin-quota', 'ADMIN');
    ids.convidadoQuota = await novoUser(QUOTA, 'convidado-quota', 'OPERADOR');
  });

  afterAll(async () => {
    if (db) await db.$disconnect();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    kc.dispararEmailAccoes.mockImplementation(async () => true);
    kc.obterIdentidade.mockImplementation(async (sub: string) => ({
      id: sub,
      requiredActions: ['VERIFY_EMAIL', 'UPDATE_PASSWORD'],
    }));
  });

  it('R1: o ADMIN reenvia o convite pendente — e-mail de acções disparado e trilho REENVIAR_CONVITE', async () => {
    const antes = (await trilho(TENANT, ids.convidado)).length;

    await como(TENANT, ids.admin, (s, ctx) => s.reenviarConvite(ids.convidado, ctx));

    expect(kc.dispararEmailAccoes).toHaveBeenCalledOnce();
    expect(kc.dispararEmailAccoes).toHaveBeenCalledWith(`kc-r583-convidado-${sufixo}`);
    const linhas = await trilho(TENANT, ids.convidado);
    expect(linhas).toHaveLength(antes + 1);
    const linha = linhas.at(-1);
    expect(linha).toMatchObject({ entity: 'User', action: 'UPDATE', userId: ids.admin });
    expect(linha.data.operacao).toBe('REENVIAR_CONVITE');
    expect(linha.data.after).toMatchObject({ conviteReenviado: true });
  });

  it('R1: só UPDATE_PASSWORD por cumprir também conta como convite pendente', async () => {
    kc.obterIdentidade.mockImplementation(async (sub: string) => ({ id: sub, requiredActions: ['UPDATE_PASSWORD'] }));
    await como(TENANT, ids.admin, (s, ctx) => s.reenviarConvite(ids.convidado, ctx));
    expect(kc.dispararEmailAccoes).toHaveBeenCalledOnce();
  });

  it('R2: um utilizador de outro tenant → NotFoundError (404), sem Keycloak e sem trilho', async () => {
    const antes = (await trilho(OUTRO)).length;
    const erro = await capturarErro(() =>
      como(TENANT, ids.admin, (s, ctx) => s.reenviarConvite(ids.convidadoOutro, ctx)),
    );
    expect(erro?.name).toBe('NotFoundError');
    expect(erro?.status).toBe(404);
    expect(kc.obterIdentidade).not.toHaveBeenCalled();
    expect(kc.dispararEmailAccoes).not.toHaveBeenCalled();
    expect((await trilho(OUTRO)).length).toBe(antes);
  });

  it('R4: convite já cumprido → CONVITE_NAO_PENDENTE, sem envio', async () => {
    kc.obterIdentidade.mockImplementation(async (sub: string) => ({ id: sub, requiredActions: [] }));
    const antes = (await trilho(TENANT, ids.cumprido)).length;
    const erro = await capturarErro(() =>
      como(TENANT, ids.admin, (s, ctx) => s.reenviarConvite(ids.cumprido, ctx)),
    );
    expect(erro?.name).toBe('BusinessRuleError');
    expect(erro?.code).toBe('CONVITE_NAO_PENDENTE');
    expect(kc.dispararEmailAccoes).not.toHaveBeenCalled();
    expect((await trilho(TENANT, ids.cumprido)).length).toBe(antes);
  });

  it('R5: o Keycloak recusa o envio → ENVIO_CONVITE_FALHOU, sem trilho', async () => {
    kc.dispararEmailAccoes.mockImplementation(async () => false);
    const antes = (await trilho(TENANT, ids.falha)).length;
    const erro = await capturarErro(() =>
      como(TENANT, ids.admin, (s, ctx) => s.reenviarConvite(ids.falha, ctx)),
    );
    expect(erro?.name).toBe('BusinessRuleError');
    expect(erro?.code).toBe('ENVIO_CONVITE_FALHOU');
    expect((await trilho(TENANT, ids.falha)).length).toBe(antes);
  });

  it('R3: o reenvio conta para o limite de convites — partilha o balde com o convite novo', async () => {
    // Um convite novo gasta uma unidade do balde do tenant…
    await como(QUOTA, ids.adminQuota, (s, ctx) =>
      s.criarUtilizador(
        { nome: 'Novo', email: `r583-novo-${sufixo}@test.mz`, roleIds: [papeis[QUOTA].OPERADOR] },
        ctx,
      ),
    );
    // …e os reenvios gastam o resto (20/h por tenant, ADR-0014).
    let recusa: any;
    let reenvios = 0;
    for (let i = 0; i < 25 && !recusa; i++) {
      recusa = await capturarErro(() =>
        como(QUOTA, ids.adminQuota, (s, ctx) => s.reenviarConvite(ids.convidadoQuota, ctx)),
      );
      if (!recusa) reenvios++;
    }
    expect(recusa?.code).toBe('DEMASIADOS_CONVITES');
    expect(reenvios).toBe(19);

    // Esgotado o balde, o convite novo também é recusado.
    const erroNovo = await capturarErro(() =>
      como(QUOTA, ids.adminQuota, (s, ctx) =>
        s.criarUtilizador(
          { nome: 'Outro', email: `r583-outro-${sufixo}@test.mz`, roleIds: [papeis[QUOTA].OPERADOR] },
          ctx,
        ),
      ),
    );
    expect(erroNovo?.code).toBe('DEMASIADOS_CONVITES');
  });
});
