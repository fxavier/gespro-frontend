/**
 * Spec 26 / ADR-0051 §4–§6 — o estado dos módulos aplicado nos três pontos de decisão
 * (`createSafeAction`, `withApi`, `exigirPermissaoPagina`), a tranca partilhada que fecha a janela
 * da pré-condição de desligar, e as acções de encerramento. ORÁCULO do nó 1.5-v, escrito pelo
 * verificador; quem implementa o nó 1.5 não pode alterar este ficheiro — alterá-lo é BLOCKER.
 *
 * Contrato aprovado pelo humano (checkpoint 3) — nada disto existia quando o oráculo foi escrito:
 *   - `SafeActionOptions` ganha `modulo?: CodigoModulo` (actions sem `permission`) e `encerramento?: true`.
 *   - `ModuloNaoActivoError` (AppError, 403, code ∈ {MODULO_DESLIGADO, MODULO_INDISPONIVEL,
 *     MODULO_EM_LEITURA}, details `{ modulo }`), exportado de `@/lib/errors`.
 *   - createSafeAction, por ordem: sessão → sem tenant 403 → papel (`permission` ∉ sessão → SEM_PERMISSAO,
 *     mesmo com o módulo desligado) → módulo da action (`moduloDaPermissao(permission)` ou `modulo`):
 *     DESLIGADO → MODULO_DESLIGADO; INDISPONIVEL → MODULO_INDISPONIVEL; LEITURA sem `permiteEmLeitura` e
 *     sem `encerramento` → MODULO_EM_LEITURA → Leitura do TENANT (ADR-0032) inalterada: recusa com
 *     ACESSO_LEITURA quem não declara `permiteEmLeitura` (encerramento incluído) → handler com
 *     `ctx.permissions = permissoesEfectivas(sessão, estados)` (+ a própria `permission` quando
 *     `encerramento` e módulo em LEITURA). Com `revalidate`, módulo ACTIVO e ainda não usado:
 *     `marcarModuloUsado(tenantId, modulo)` ANTES do handler e esperado (#732, substitui o fire-and-forget
 *     depois do sucesso): um erro dessa marcação falha a action sem o handler correr; um handler que
 *     lança depois deixa o módulo marcado (falso positivo seguro, ADR-0051 §3). Oráculo do #732:
 *     `modulos-marcacao-732.test.ts`.
 *     O estado lê-se por pedido (não da sessão): desligar tem efeito na chamada seguinte com a MESMA sessão.
 *   - withApi: igual; em LEITURA do módulo um GET passa sempre; outros métodos precisam de
 *     `permiteEmLeitura`; recusa 403 com code MODULO_*; `ctx.permissions` efectivo.
 *   - exigirPermissaoPagina(rota): efectivas abrem → null; senão, se o papel abre → elemento com o
 *     componente `ModuloNaoActivo` (`@/components/patterns/modulo-nao-activo`) e props `{ modulo, estado }`;
 *     senão → `SemPermissao`. Módulo em LEITURA: a página abre.
 *   - `PERMISSAO_POR_ROTA` ganha '/contabilidade/reconciliacao' → 'financas:tesouraria:leitura' (iteração 3:
 *     a consulta, não a escrita — o OPERADOR tem de continuar a ver as regras, e2e/22) e '/inventario/{ativos,amortizacao,abate,manutencao}' → 'ativos:read', cada uma com `layout.tsx`
 *     que chama `exigirPermissaoPagina('<rota>')`.
 *   - Tranca partilhada: `caixaService.abrirSessao`, o contrato `reservarStock` e o `abrirPeriodo` da
 *     reconciliação tomam `pg_advisory_xact_lock_shared(hashtext('modulos:' || tenantId))` na sua tx.
 *   - As 7 acções de encerramento declaram `encerramento: true`.
 *
 * Estado-com-escritor: a ligação muda só pelo serviço real (`desligarModulo`/`ligarModulo`), o uso
 * só por `marcarModuloUsado` ou pelo pipeline (é o que aqui se prova). As únicas escritas directas são
 * preparação com escritor fora deste nó: `Plano`/`PlanoModulo` (administrador de plataforma — retirar
 * um módulo do plano simula a perda de direito, ADR-0051 §6), `Assinatura` (registo/checkout), dados
 * mestre (produto, localização, conta bancária) e um trigger de falha, para provar que a marcação
 * falhada falha a action antes da escrita (#732).
 *
 * Duplos: só a fábrica do Auth.js (`next-auth`, como no #525 — o `auth()` devolve a sessão mutável
 * `h.sessao`; o resto de `@/lib/auth`, `exigirPermissaoPagina` incluída, é real) e `next/cache`.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { Prisma } from '@prisma/client';
import { nuitUnico } from './helpers/nuit';

vi.hoisted(() => {
  process.env.RATE_LIMIT_DRIVER = 'memory';
  process.env.KEYCLOAK_ISSUER = 'http://kc-26.exemplo.mz/realms/gespro';
  delete process.env.KEYCLOAK_ISSUER_INTERNO;
  process.env.KEYCLOAK_CLIENT_ID = 'gespro-erp';
  process.env.KEYCLOAK_CLIENT_SECRET = 'segredo-de-teste-26';
});

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

type Acesso = 'aberto' | 'leitura' | 'pagamento' | 'fechado';
const h = vi.hoisted(() => ({
  sessao: null as null | {
    user: {
      id: string;
      tenantId?: string;
      permissions: string[];
      acesso: Acesso;
      plataformaAdmin?: boolean;
      emailVerificado?: boolean;
    };
  },
}));

vi.mock('next-auth', () => {
  class CredentialsSignin extends Error {
    code = 'credentials';
  }
  return {
    default: () => ({
      handlers: {},
      auth: async () => h.sessao,
      signIn: async () => {},
      signOut: async () => {},
    }),
    CredentialsSignin,
  };
});
vi.mock('next-auth/providers/credentials', () => ({ default: (c: unknown) => c }));
vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
  unstable_cache: (fn: unknown) => fn,
}));

type Ctx = { tenantId: string; userId: string };
type Codigo = import('@/lib/modulos').CodigoModulo;
type Estado = import('@/lib/modulos').EstadoModulo;
type Resultado = { ok: boolean; data?: any; error?: { code: string; message: string; details?: any } };
type Accao = (input?: unknown) => Promise<Resultado>;

const NAO_NUCLEO: Codigo[] = [
  'FATURACAO', 'INVENTARIO', 'ATIVOS', 'CAIXA', 'VENDAS_POS', 'COMPRAS', 'SERVICOS',
  'TESOURARIA', 'RH', 'PROJETOS', 'PRODUCAO', 'TRANSPORTE', 'TICKETS', 'ANALYTICS',
];

const ERP = path.resolve(__dirname, '../..'); // apps/erp
const DASHBOARD = path.join(ERP, 'src', 'app', '(dashboard)');
const ACCOES = path.join(ERP, 'src', 'server', 'actions');

/** As 7 acções de encerramento do ADR-0051 §5 e o ficheiro onde vivem. */
const ENCERRAMENTO: Record<string, string> = {
  fecharSessaoCaixa: 'caixa.actions.ts',
  cancelarSessaoCaixa: 'caixa.actions.ts',
  fecharPeriodoAction: 'reconciliacao.actions.ts',
  cancelarPeriodoAction: 'reconciliacao.actions.ts',
  cancelarEncomenda: 'vendas.actions.ts',
  cancelarVenda: 'vendas.actions.ts',
  cancelarOrdemProducao: 'producao.actions.ts',
};

const ROTAS_NOVAS: Record<string, string> = {
  '/contabilidade/reconciliacao': 'financas:tesouraria:leitura',
  '/inventario/ativos': 'ativos:read',
  '/inventario/amortizacao': 'ativos:read',
  '/inventario/abate': 'ativos:read',
  '/inventario/manutencao': 'ativos:read',
};

describe.skipIf(skip)('Spec 26 — módulos nos pipelines, páginas e trancas (DB efémera, Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let MODULOS: (typeof import('@/lib/modulos'))['MODULOS'];
  let est: typeof import('@/server/modulos/estado');
  let svc: typeof import('@/server/services/plataforma/modulos.service');
  let caixa: typeof import('@/server/services/financas/caixa.service');
  let recon: typeof import('@/server/services/reconciliacao/reconciliacao.service');
  let stock: typeof import('@/server/services/inventario/stock.service');
  let createSafeAction: (opts: any) => Accao;
  let withApi: (handler: any, opts?: any) => (req: any, seg?: any) => Promise<Response>;
  let NextRequest: typeof import('next/server').NextRequest;
  let exigirPermissaoPagina: (rota: string) => Promise<any>;
  let SemPermissao: unknown;
  let accoesCaixa: Record<string, Accao>;
  let bootstrapContabilidade: (tx: any, tenantId: string) => Promise<unknown>;

  const sufixo = Date.now();
  const s6 = String(sufixo).slice(-6);
  let seq = 0;
  let PLENO: string;

  // ─── preparação ────────────────────────────────────────────────────────────────────────────

  async function novoPlano(rotulo: string, modulos: readonly string[]): Promise<string> {
    seq += 1;
    const codigo = `P26_${rotulo}_${s6}${seq}`;
    await db.plano.create({
      data: {
        codigo,
        nome: `Plano ${rotulo} ${s6}${seq}`,
        descricao: `Plano de teste 1.5-v ${rotulo}`,
        precoMensalUsd: '10.00',
        precoAnualUsd: '100.00',
        limiteUtilizadores: -1,
        limiteArmazens: -1,
        suporte: 'Email',
        funcionalidades: [],
        ordem: 91,
      },
    });
    if (modulos.length) {
      await db.planoModulo.createMany({ data: modulos.map((modulo) => ({ planoCodigo: codigo, modulo })) });
    }
    return codigo;
  }

  async function novoTenant(rotulo: string, opcoes: { plano?: string; bootstrap?: boolean } = {}): Promise<Ctx> {
    seq += 1;
    const tenantId = `tenant-p26-${rotulo}-${sufixo}-${seq}`;
    const userId = `user-p26-${rotulo}-${sufixo}-${seq}`;
    await db.tenant.create({
      data: {
        id: tenantId,
        nome: `P26 ${rotulo} ${seq}`,
        slug: `p26-${rotulo}-${sufixo}-${seq}`.toLowerCase(),
        nuit: await nuitUnico(db),
      },
    });
    await db.user.create({
      data: {
        id: userId,
        tenantId,
        email: `p26-${rotulo}-${sufixo}-${seq}@test.mz`.toLowerCase(),
        nome: `Utilizador P26 ${rotulo}`,
        keycloakSub: `kc-p26-${rotulo}-${sufixo}-${seq}`,
      },
    });
    await db.assinatura.create({
      data: {
        tenantId,
        planoAssinatura: opcoes.plano ?? PLENO,
        estado: 'ATIVA',
        trialFim: new Date(Date.now() + 14 * 86_400_000),
      },
    });
    if (opcoes.bootstrap) {
      await db.$transaction((tx: any) => bootstrapContabilidade(tx, tenantId), { timeout: 60_000 });
    }
    return { tenantId, userId };
  }

  const estados = (ctx: Ctx): Promise<Record<Codigo, Estado>> => est.estadoDoTenant(ctx.tenantId);
  const desligar = (ctx: Ctx, c: Codigo) => runCtx(ctx, () => svc.desligarModulo(ctx, c));
  const ligar = (ctx: Ctx, c: Codigo) => runCtx(ctx, () => svc.ligarModulo(ctx, c));

  /**
   * Tenant com os módulos pedidos nos estados pedidos (o resto ACTIVO, salvo dependentes):
   *   DESLIGADO    → `desligarModulo` real (pela ordem dada — dependentes primeiro);
   *   LEITURA      → fora do plano + `marcarModuloUsado` (perda de direito de um módulo usado, §6);
   *   INDISPONIVEL → fora do plano e nunca usado.
   * Confirma a preparação pelo `estadoDoTenant` antes de devolver.
   */
  async function tenantCom(
    rotulo: string,
    pedido: [Codigo, Exclude<Estado, 'ACTIVO'>][],
    opcoes: { bootstrap?: boolean } = {},
  ): Promise<Ctx> {
    const semDireito = pedido.filter(([, e]) => e !== 'DESLIGADO').map(([c]) => c);
    const plano = semDireito.length
      ? await novoPlano(rotulo.toUpperCase().replace(/-/g, '_'), NAO_NUCLEO.filter((m) => !semDireito.includes(m)))
      : PLENO;
    const ctx = await novoTenant(rotulo, { plano, bootstrap: opcoes.bootstrap });
    for (const [c, e] of pedido) {
      if (e === 'LEITURA') await svc.marcarModuloUsado(ctx.tenantId, c);
      if (e === 'DESLIGADO') await desligar(ctx, c);
    }
    const s = await estados(ctx);
    for (const [c, e] of pedido) expect(s[c], `preparação: ${c}`).toBe(e);
    return ctx;
  }

  function sessao(ctx: Ctx, permissions: string[], acesso: Acesso = 'aberto') {
    h.sessao = {
      user: { id: ctx.userId, tenantId: ctx.tenantId, permissions, acesso, plataformaAdmin: false, emailVerificado: true },
    };
  }

  /** Action de teste: conta as chamadas ao handler e devolve o `ctx.permissions` ordenado. */
  function accao(opts: Record<string, unknown>, lancar?: Error) {
    const espiao = { chamadas: 0 };
    const fn = createSafeAction({
      ...opts,
      handler: async (_input: unknown, c: { permissions: Set<string> }) => {
        espiao.chamadas += 1;
        if (lancar) throw lancar;
        return [...c.permissions].sort();
      },
    });
    return Object.defineProperty(fn, 'n', { get: () => espiao.chamadas }) as Accao & { readonly n: number };
  }

  function rotaApi(opts: Record<string, unknown> = {}) {
    const espiao = { chamadas: 0 };
    const fn = withApi(async (_req: unknown, c: { permissions: Set<string> }) => {
      espiao.chamadas += 1;
      return Response.json({ permissoes: [...c.permissions].sort() });
    }, opts);
    return { fn, espiao };
  }

  async function pedir(fn: (req: any) => Promise<Response>, method: string) {
    const res = await fn(new NextRequest(`http://localhost/api/teste-26`, { method }));
    return { status: res.status, corpo: (await res.json()) as any };
  }

  const linha = (ctx: Ctx, modulo: string) =>
    db.moduloTenant.findFirst({ where: { tenantId: ctx.tenantId, modulo } });

  /**
   * `primeiraActivacaoEm` do módulo, esperando até `ms` que apareça. Desde o #732 a marcação acaba antes
   * da resposta (a espera é folga do oráculo original; a leitura imediata prova-se no oráculo do #732).
   */
  async function usadoEm(ctx: Ctx, modulo: string, ms = 2_000): Promise<Date | null> {
    for (let t = 0; t <= ms; t += 50) {
      const l = await linha(ctx, modulo);
      if (l?.primeiraActivacaoEm) return l.primeiraActivacaoEm as Date;
      await new Promise((r) => setTimeout(r, 50));
    }
    return null;
  }

  /** Procura na árvore de elementos React o primeiro cujo `type` satisfaz `pred`. */
  function procurar(el: any, pred: (e: any) => boolean): any {
    if (!el || typeof el !== 'object') return null;
    if (Array.isArray(el)) {
      for (const x of el) {
        const r = procurar(x, pred);
        if (r) return r;
      }
      return null;
    }
    if (pred(el)) return el;
    return procurar(el.props?.children, pred);
  }

  async function componenteModuloNaoActivo(): Promise<unknown> {
    const m = (await import('@/components/patterns/modulo-nao-activo')) as Record<string, unknown>;
    expect(typeof m.ModuloNaoActivo, 'ModuloNaoActivo exportado de patterns/modulo-nao-activo').toBe('function');
    return m.ModuloNaoActivo;
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ MODULOS } = await import('@/lib/modulos'));
    ({ bootstrapContabilidade } = (await import('@/server/provisioning/tenant-bootstrap')) as any);
    est = await import('@/server/modulos/estado');
    svc = await import('@/server/services/plataforma/modulos.service');
    caixa = await import('@/server/services/financas/caixa.service');
    recon = await import('@/server/services/reconciliacao/reconciliacao.service');
    stock = await import('@/server/services/inventario/stock.service');
    ({ createSafeAction } = (await import('@/server/safe-action')) as any);
    ({ withApi } = (await import('@/lib/api/with-api')) as any);
    ({ NextRequest } = await import('next/server'));
    ({ exigirPermissaoPagina } = await import('@/lib/auth'));
    ({ SemPermissao } = await import('@/components/patterns/sem-permissao'));
    accoesCaixa = (await import('@/server/actions/caixa.actions')) as unknown as Record<string, Accao>;

    PLENO = await novoPlano('PLENO', NAO_NUCLEO);
  }, 120_000);

  afterAll(async () => {
    h.sessao = null;
    if (db) await db.$disconnect();
  });

  // ═══ ModuloNaoActivoError ════════════════════════════════════════════════════════════════

  it('ModuloNaoActivoError é exportado de @/lib/errors e é um AppError', async () => {
    const erros = (await import('@/lib/errors')) as Record<string, any>;
    expect(typeof erros.ModuloNaoActivoError, 'ModuloNaoActivoError em @/lib/errors').toBe('function');
    expect(erros.ModuloNaoActivoError.prototype).toBeInstanceOf(erros.AppError);
  });

  // ═══ createSafeAction — recusas e ordem ═══════════════════════════════════════════════════

  describe('createSafeAction — recusas e a sua ordem', () => {
    it('sem tenant na sessão → SEM_PERMISSAO antes de qualquer verificação de módulo', async () => {
      const ctx = await tenantCom('sem-tenant', [['TICKETS', 'DESLIGADO']]);
      const a = accao({ permission: 'tickets:criar' });
      h.sessao = { user: { id: ctx.userId, permissions: ['tickets:criar'], acesso: 'aberto', plataformaAdmin: true } };
      const r = await a();
      expect(r.ok).toBe(false);
      expect(r.error?.code).toBe('SEM_PERMISSAO');
      expect(a.n).toBe(0);
    });

    it('papel antes do módulo: permissão fora da sessão → SEM_PERMISSAO mesmo com o módulo DESLIGADO', async () => {
      const ctx = await tenantCom('papel-antes', [['TICKETS', 'DESLIGADO']]);
      sessao(ctx, ['tickets:ver']);
      const a = accao({ permission: 'tickets:criar', revalidate: { tags: ['t'] } });
      const r = await a();
      expect(r.error?.code).toBe('SEM_PERMISSAO');
      expect(a.n).toBe(0);
    });

    it('papel antes do módulo também em INDISPONIVEL e em LEITURA', async () => {
      const ctx = await tenantCom('papel-antes-2', [['TICKETS', 'INDISPONIVEL'], ['RH', 'LEITURA']]);
      sessao(ctx, []);
      expect((await accao({ permission: 'tickets:criar' })()).error?.code).toBe('SEM_PERMISSAO');
      expect((await accao({ permission: 'rh:ver', permiteEmLeitura: true })()).error?.code).toBe('SEM_PERMISSAO');
    });

    it('DESLIGADO → MODULO_DESLIGADO com details { modulo }; o handler não corre', async () => {
      const ctx = await tenantCom('desligado', [['TICKETS', 'DESLIGADO']]);
      sessao(ctx, ['tickets:criar', 'tickets:ver']);
      const a = accao({ permission: 'tickets:criar', revalidate: { tags: ['t'] } });
      const r = await a();
      expect(r.ok).toBe(false);
      expect(r.error?.code).toBe('MODULO_DESLIGADO');
      expect(r.error?.details).toMatchObject({ modulo: 'TICKETS' });
      expect(a.n).toBe(0);
      // Uma leitura declarada não muda nada: DESLIGADO não é Leitura.
      const l = accao({ permission: 'tickets:ver', permiteEmLeitura: true });
      expect((await l()).error?.code).toBe('MODULO_DESLIGADO');
      expect(l.n).toBe(0);
    });

    it('INDISPONIVEL → MODULO_INDISPONIVEL com details { modulo }', async () => {
      const ctx = await tenantCom('indisponivel', [['TICKETS', 'INDISPONIVEL']]);
      sessao(ctx, ['tickets:criar', 'tickets:ver']);
      const a = accao({ permission: 'tickets:criar' });
      const r = await a();
      expect(r.error?.code).toBe('MODULO_INDISPONIVEL');
      expect(r.error?.details).toMatchObject({ modulo: 'TICKETS' });
      expect(a.n).toBe(0);
      expect((await accao({ permission: 'tickets:ver', permiteEmLeitura: true })()).error?.code).toBe('MODULO_INDISPONIVEL');
    });

    it('módulo pela permissão mais comprida: financas:banca:reconciliacao é TESOURARIA, não NÚCLEO', async () => {
      const ctx = await tenantCom('prefixo-longo', [['TESOURARIA', 'DESLIGADO']]);
      sessao(ctx, ['financas:banca:reconciliacao', 'financas:ver']);
      const r = await accao({ permission: 'financas:banca:reconciliacao' })();
      expect(r.error?.code).toBe('MODULO_DESLIGADO');
      expect(r.error?.details).toMatchObject({ modulo: 'TESOURARIA' });
      // O NÚCLEO continua a passar.
      expect((await accao({ permission: 'financas:ver' })()).ok).toBe(true);
    });

    it('dependente de um módulo desligado: VENDAS_POS fica fora quando o INVENTARIO não está activo', async () => {
      const plano = await novoPlano('SEM_INV', NAO_NUCLEO.filter((m) => m !== 'INVENTARIO'));
      const ctx = await novoTenant('dep-inactiva', { plano });
      const s = await estados(ctx);
      expect(s.VENDAS_POS).toBe('INDISPONIVEL');
      sessao(ctx, ['vendas:criar']);
      expect((await accao({ permission: 'vendas:criar' })()).error?.code).toBe('MODULO_INDISPONIVEL');
    });
  });

  // ═══ LEITURA do módulo ════════════════════════════════════════════════════════════════════

  describe('createSafeAction — LEITURA do módulo', () => {
    it('sem permiteEmLeitura → MODULO_EM_LEITURA; com permiteEmLeitura → corre', async () => {
      const ctx = await tenantCom('leitura', [['TICKETS', 'LEITURA']]);
      sessao(ctx, ['tickets:criar', 'tickets:ver']);
      const escrita = accao({ permission: 'tickets:criar', revalidate: { tags: ['t'] } });
      const r = await escrita();
      expect(r.error?.code).toBe('MODULO_EM_LEITURA');
      expect(r.error?.details).toMatchObject({ modulo: 'TICKETS' });
      expect(escrita.n).toBe(0);

      const leitura = accao({ permission: 'tickets:ver', permiteEmLeitura: true });
      const r2 = await leitura();
      expect(r2.ok).toBe(true);
      expect(leitura.n).toBe(1);
    });

    it('MODULO_EM_LEITURA vem antes da Leitura do Tenant (ACESSO_LEITURA)', async () => {
      const ctx = await tenantCom('leitura-dupla', [['TICKETS', 'LEITURA']]);
      sessao(ctx, ['tickets:criar'], 'leitura');
      expect((await accao({ permission: 'tickets:criar' })()).error?.code).toBe('MODULO_EM_LEITURA');
      // E o DESLIGADO antes da Leitura do Tenant, mesmo numa leitura declarada.
      const ctx2 = await tenantCom('desligado-tenant-leitura', [['TICKETS', 'DESLIGADO']]);
      sessao(ctx2, ['tickets:ver'], 'leitura');
      expect((await accao({ permission: 'tickets:ver', permiteEmLeitura: true })()).error?.code).toBe('MODULO_DESLIGADO');
    });

    it('a Leitura do Tenant continua: módulo ACTIVO, escrita sem permiteEmLeitura → ACESSO_LEITURA', async () => {
      const ctx = await tenantCom('tenant-leitura', []);
      for (const acesso of ['leitura', 'pagamento'] as const) {
        sessao(ctx, ['tickets:criar', 'tickets:ver'], acesso);
        expect((await accao({ permission: 'tickets:criar' })()).error?.code, acesso).toBe('ACESSO_LEITURA');
        expect((await accao({ permission: 'tickets:ver', permiteEmLeitura: true })()).ok, acesso).toBe(true);
      }
    });
  });

  // ═══ encerramento ═════════════════════════════════════════════════════════════════════════

  describe('createSafeAction — acções de encerramento', () => {
    it('encerramento passa em LEITURA do módulo e recebe a própria permissão em ctx.permissions', async () => {
      const ctx = await tenantCom('encerra-leitura', [['CAIXA', 'LEITURA']]);
      sessao(ctx, ['caixa:fecho', 'caixa:ver', 'caixa:operar']);
      const a = accao({ permission: 'caixa:fecho', encerramento: true, revalidate: { tags: ['caixa'] } });
      const r = await a();
      expect(r.ok, JSON.stringify(r.error)).toBe(true);
      expect(a.n).toBe(1);
      expect(r.data).toEqual(['caixa:fecho', 'caixa:ver']);
    });

    it('encerramento é recusado na Leitura do Tenant (ACESSO_LEITURA), com o módulo em LEITURA ou ACTIVO', async () => {
      const ctx = await tenantCom('encerra-tenant-leitura', [['CAIXA', 'LEITURA']]);
      sessao(ctx, ['caixa:fecho'], 'leitura');
      const a = accao({ permission: 'caixa:fecho', encerramento: true });
      expect((await a()).error?.code).toBe('ACESSO_LEITURA');
      expect(a.n).toBe(0);

      const activo = await tenantCom('encerra-tenant-leitura-activo', []);
      sessao(activo, ['caixa:fecho'], 'pagamento');
      expect((await accao({ permission: 'caixa:fecho', encerramento: true })()).error?.code).toBe('ACESSO_LEITURA');
    });

    it('encerramento não abre um módulo DESLIGADO nem INDISPONIVEL', async () => {
      const ctx = await tenantCom('encerra-desligado', [['VENDAS_POS', 'DESLIGADO'], ['CAIXA', 'DESLIGADO']]);
      sessao(ctx, ['caixa:fecho']);
      expect((await accao({ permission: 'caixa:fecho', encerramento: true })()).error?.code).toBe('MODULO_DESLIGADO');
      const ctx2 = await tenantCom('encerra-indisp', [['CAIXA', 'INDISPONIVEL']]);
      sessao(ctx2, ['caixa:fecho']);
      expect((await accao({ permission: 'caixa:fecho', encerramento: true })()).error?.code).toBe('MODULO_INDISPONIVEL');
    });

    it('accões reais: com a CAIXA em LEITURA, cancelarSessaoCaixa fecha a sessão aberta; abrirSessaoCaixa recusa', async () => {
      const plano = await novoPlano('CAIXA_PERDE', NAO_NUCLEO);
      const ctx = await novoTenant('caixa-real', { plano, bootstrap: true });
      const s: any = await runCtx(ctx, () => caixa.abrirSessao({ fundoInicial: 250 } as any, ctx));
      expect(s.status).toBe('ABERTA');
      // Perda de direito com a sessão aberta (ADR-0051 §6): CAIXA já usada → LEITURA.
      await svc.marcarModuloUsado(ctx.tenantId, 'CAIXA');
      await db.planoModulo.deleteMany({ where: { planoCodigo: plano, modulo: 'CAIXA' } });
      expect((await estados(ctx)).CAIXA).toBe('LEITURA');

      sessao(ctx, ['caixa:abertura', 'caixa:cancelar', 'caixa:ver']);
      const ab = await accoesCaixa.abrirSessaoCaixa({ fundoInicial: 100 });
      expect(ab.error?.code).toBe('MODULO_EM_LEITURA');

      // Leitura do Tenant: nem o encerramento passa, e a sessão continua aberta.
      sessao(ctx, ['caixa:cancelar'], 'leitura');
      const rl = await accoesCaixa.cancelarSessaoCaixa({ sessaoCaixaId: s.id, motivo: 'encerramento 1.5-v' });
      expect(rl.error?.code).toBe('ACESSO_LEITURA');
      expect((await db.sessaoCaixa.findFirst({ where: { id: s.id } })).status).toBe('ABERTA');

      sessao(ctx, ['caixa:cancelar']);
      const r = await accoesCaixa.cancelarSessaoCaixa({ sessaoCaixaId: s.id, motivo: 'encerramento 1.5-v' });
      expect(r.ok, JSON.stringify(r.error)).toBe(true);
      expect((await db.sessaoCaixa.findFirst({ where: { id: s.id } })).status).toBe('CANCELADA');
    });

    it('as 7 acções de encerramento declaram encerramento: true (e são as do catálogo)', () => {
      const doCatalogo = (Object.keys(MODULOS) as Codigo[])
        .flatMap((c) => [...(MODULOS[c].accoesDeEncerramento ?? [])])
        .sort();
      expect(doCatalogo).toEqual(Object.keys(ENCERRAMENTO).sort());

      const faltas: string[] = [];
      for (const [nome, ficheiro] of Object.entries(ENCERRAMENTO)) {
        const fonte = readFileSync(path.join(ACCOES, ficheiro), 'utf8');
        const inicio = fonte.search(new RegExp(`export const ${nome}\\s*=\\s*createSafeAction\\(\\{`));
        expect(inicio, `${nome} em ${ficheiro}`).toBeGreaterThanOrEqual(0);
        const resto = fonte.slice(inicio + 1);
        const fim = resto.search(/\nexport /);
        const bloco = fim === -1 ? resto : resto.slice(0, fim);
        if (!/\bencerramento\s*:\s*true\b/.test(bloco)) faltas.push(nome);
      }
      expect(faltas).toEqual([]);
    });

    it('nenhuma outra action declara encerramento: true', () => {
      const ficheiros = [...new Set(Object.values(ENCERRAMENTO))];
      let total = 0;
      for (const f of ficheiros) {
        total += (readFileSync(path.join(ACCOES, f), 'utf8').match(/\bencerramento\s*:\s*true\b/g) ?? []).length;
      }
      expect(total).toBe(7);
    });
  });

  // ═══ `modulo:` em action sem permission ══════════════════════════════════════════════════

  describe('createSafeAction — opção modulo (action sem permission)', () => {
    it('DESLIGADO → MODULO_DESLIGADO; LEITURA → MODULO_EM_LEITURA; ACTIVO → corre', async () => {
      const ctx = await tenantCom('opcao-modulo', [['TICKETS', 'DESLIGADO'], ['RH', 'LEITURA']]);
      sessao(ctx, []);
      const t = accao({ modulo: 'TICKETS' });
      expect((await t()).error?.code).toBe('MODULO_DESLIGADO');
      expect(t.n).toBe(0);
      expect((await accao({ modulo: 'RH' })()).error?.code).toBe('MODULO_EM_LEITURA');
      expect((await accao({ modulo: 'RH', permiteEmLeitura: true })()).ok).toBe(true);
      expect((await accao({ modulo: 'TRANSPORTE' })()).ok).toBe(true);
    });

    it('ACTIVO com revalidate → marca o módulo como usado', async () => {
      const ctx = await tenantCom('opcao-modulo-marca', []);
      sessao(ctx, []);
      expect((await accao({ modulo: 'TRANSPORTE', revalidate: { tags: ['x'] } })()).ok).toBe(true);
      expect(await usadoEm(ctx, 'TRANSPORTE')).toBeInstanceOf(Date);
    });
  });

  // ═══ ctx.permissions efectivo ═════════════════════════════════════════════════════════════

  describe('createSafeAction — ctx.permissions é o conjunto efectivo', () => {
    const PAPEL = ['financas:ver', 'caixa:operar', 'caixa:ver', 'tickets:ver', 'tickets:criar'];

    it('tudo ACTIVO → as permissões do papel', async () => {
      const ctx = await tenantCom('perms-activo', []);
      sessao(ctx, PAPEL);
      const r = await accao({ permission: 'financas:ver' })();
      expect(r.data).toEqual([...PAPEL].sort());
    });

    it('CAIXA em LEITURA → caixa:ver dentro, caixa:operar fora', async () => {
      const ctx = await tenantCom('perms-leitura', [['CAIXA', 'LEITURA']]);
      sessao(ctx, PAPEL);
      const r = await accao({ permission: 'financas:ver' })();
      expect(r.data).toEqual(['caixa:ver', 'financas:ver', 'tickets:criar', 'tickets:ver']);
    });

    it('CAIXA DESLIGADA → nem caixa:ver nem caixa:operar', async () => {
      const ctx = await tenantCom('perms-desligado', [['VENDAS_POS', 'DESLIGADO'], ['CAIXA', 'DESLIGADO']]);
      sessao(ctx, PAPEL);
      const r = await accao({ permission: 'financas:ver' })();
      expect(r.data).toEqual(['financas:ver', 'tickets:criar', 'tickets:ver']);
    });

    it('permissão sem módulo no catálogo não chega ao handler', async () => {
      const ctx = await tenantCom('perms-orfa', []);
      sessao(ctx, ['financas:ver', 'inexistente-26:fazer']);
      expect((await accao({ permission: 'financas:ver' })()).data).toEqual(['financas:ver']);
    });
  });

  // ═══ efeito imediato ══════════════════════════════════════════════════════════════════════

  it('efeito imediato com a MESMA sessão: desligar recusa a chamada seguinte; religar volta a abrir', async () => {
    const ctx = await tenantCom('imediato', []);
    sessao(ctx, ['tickets:criar', 'tickets:ver']);
    const a = accao({ permission: 'tickets:criar' });
    const l = accao({ permission: 'tickets:ver', permiteEmLeitura: true });
    expect((await a()).ok).toBe(true);

    await desligar(ctx, 'TICKETS');
    expect((await a()).error?.code).toBe('MODULO_DESLIGADO');
    expect((await l()).error?.code).toBe('MODULO_DESLIGADO');

    await ligar(ctx, 'TICKETS');
    expect((await a()).ok).toBe(true);
    expect(a.n).toBe(2);
  });

  // ═══ marcação de primeiraActivacaoEm ══════════════════════════════════════════════════════

  describe('createSafeAction — marcação do primeiro uso', () => {
    it('escrita com revalidate num módulo ACTIVO marca o módulo e o fecho das dependências', async () => {
      const ctx = await tenantCom('marca', []);
      sessao(ctx, ['producao:criar']);
      expect(await linha(ctx, 'PRODUCAO')).toBeNull();
      const r = await accao({ permission: 'producao:criar', revalidate: { tags: ['producao'] } })();
      expect(r.ok).toBe(true);
      expect(await usadoEm(ctx, 'PRODUCAO')).toBeInstanceOf(Date);
      expect(await usadoEm(ctx, 'INVENTARIO'), 'fecho das dependências (I9)').toBeInstanceOf(Date);
      expect(await linha(ctx, 'NUCLEO'), 'o NÚCLEO nunca se marca').toBeNull();
      expect((await linha(ctx, 'PRODUCAO')).ligado).toBe(true);
    });

    it('sem revalidate não marca', async () => {
      const ctx = await tenantCom('nao-marca', []);
      sessao(ctx, ['producao:ver']);
      expect((await accao({ permission: 'producao:ver' })()).ok).toBe(true);
      expect(await usadoEm(ctx, 'PRODUCAO', 400)).toBeNull();
    });

    // #732: a marcação passou para ANTES do handler. Um handler que lança deixa o módulo marcado sem
    // dados — falso positivo (LEITURA de um módulo vazio na descida de plano), o lado que o ADR-0051 §3
    // escolhe; o inverso (dados sem marca → INDISPONIVEL) é o defeito do #732. Antes afirmava «não marca».
    it('handler que lança deixa o módulo (e o fecho) marcado — a marcação é anterior ao handler (#732)', async () => {
      const ctx = await tenantCom('lanca-marca', []);
      sessao(ctx, ['producao:criar']);
      const { BusinessRuleError } = await import('@/lib/errors');
      const r = await accao(
        { permission: 'producao:criar', revalidate: { tags: ['producao'] } },
        new BusinessRuleError('REGRA_26', 'falha de propósito'),
      )();
      expect(r.error?.code).toBe('REGRA_26');
      expect((await linha(ctx, 'PRODUCAO'))?.primeiraActivacaoEm).toBeInstanceOf(Date);
      expect((await linha(ctx, 'INVENTARIO'))?.primeiraActivacaoEm, 'fecho (I9)').toBeInstanceOf(Date);
    });

    it('acção do NÚCLEO com revalidate não cria linha nenhuma', async () => {
      const ctx = await tenantCom('nucleo-nao-marca', []);
      sessao(ctx, ['financas:ver']);
      expect((await accao({ permission: 'financas:ver', revalidate: { tags: ['x'] } })()).ok).toBe(true);
      await new Promise((r) => setTimeout(r, 300));
      expect(await db.moduloTenant.count({ where: { tenantId: ctx.tenantId } })).toBe(0);
    });

    it('módulo já usado: a data não é reescrita', async () => {
      const ctx = await tenantCom('ja-usado', []);
      await svc.marcarModuloUsado(ctx.tenantId, 'TICKETS');
      const d0 = (await linha(ctx, 'TICKETS')).primeiraActivacaoEm as Date;
      const u0 = (await linha(ctx, 'TICKETS')).updatedAt as Date;
      await new Promise((r) => setTimeout(r, 20));
      sessao(ctx, ['tickets:criar']);
      expect((await accao({ permission: 'tickets:criar', revalidate: { tags: ['t'] } })()).ok).toBe(true);
      await new Promise((r) => setTimeout(r, 300));
      const l = await linha(ctx, 'TICKETS');
      expect((l.primeiraActivacaoEm as Date).getTime()).toBe(d0.getTime());
      expect((l.updatedAt as Date).getTime()).toBe(u0.getTime());
    });

    // #732: antes afirmava «erro na marcação é logado e NÃO falha a action» (fire-and-forget) — era
    // exactamente o caminho pelo qual uma escrita bem-sucedida ficava sem marca (spec 26 R2.5/R6.1).
    it('erro na marcação falha a action e o handler NÃO corre (#732)', async () => {
      const ctx = await tenantCom('marca-falha', []);
      const fn = `p26_falha_${s6}`;
      await db.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION ${fn}() RETURNS trigger AS $$
        BEGIN
          IF NEW."tenantId" = '${ctx.tenantId}' THEN RAISE EXCEPTION 'marcacao recusada 1.5-v'; END IF;
          RETURN NEW;
        END $$ LANGUAGE plpgsql`);
      await db.$executeRawUnsafe(
        `CREATE TRIGGER ${fn} BEFORE INSERT OR UPDATE ON "ModuloTenant" FOR EACH ROW EXECUTE FUNCTION ${fn}()`,
      );
      try {
        sessao(ctx, ['tickets:criar']);
        const a = accao({ permission: 'tickets:criar', revalidate: { tags: ['t'] } });
        const r = await a();
        expect(r.ok).toBe(false);
        expect(r.error?.code).toBe('ERRO_INTERNO');
        expect(a.n, 'o handler não pode correr sem a marca').toBe(0);
        expect(await linha(ctx, 'TICKETS')).toBeNull();
      } finally {
        await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${fn} ON "ModuloTenant"`);
        await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${fn}()`);
      }
    });
  });

  // ═══ withApi ═════════════════════════════════════════════════════════════════════════════

  describe('withApi — módulo da rota', () => {
    it('LEITURA: GET passa sempre; POST sem permiteEmLeitura → 403 MODULO_EM_LEITURA; com → passa', async () => {
      const ctx = await tenantCom('api-leitura', [['TICKETS', 'LEITURA']]);
      sessao(ctx, ['tickets:ver', 'tickets:criar']);

      const get = rotaApi({ permission: 'tickets:ver' });
      expect((await pedir(get.fn, 'GET')).status).toBe(200);
      // GET passa mesmo com uma permissão de escrita (exportação, PDF).
      expect((await pedir(rotaApi({ permission: 'tickets:criar' }).fn, 'GET')).status).toBe(200);

      const post = rotaApi({ permission: 'tickets:criar' });
      const r = await pedir(post.fn, 'POST');
      expect(r.status).toBe(403);
      expect(r.corpo.error.code).toBe('MODULO_EM_LEITURA');
      expect(r.corpo.error.details).toMatchObject({ modulo: 'TICKETS' });
      expect(post.espiao.chamadas).toBe(0);

      expect((await pedir(rotaApi({ permission: 'tickets:criar', permiteEmLeitura: true }).fn, 'POST')).status).toBe(200);
    });

    it('DESLIGADO: GET e POST → 403 MODULO_DESLIGADO; INDISPONIVEL → 403 MODULO_INDISPONIVEL', async () => {
      const ctx = await tenantCom('api-desligado', [['TICKETS', 'DESLIGADO'], ['RH', 'INDISPONIVEL']]);
      sessao(ctx, ['tickets:ver', 'tickets:criar', 'rh:ver']);
      for (const metodo of ['GET', 'POST']) {
        const rota = rotaApi({ permission: 'tickets:ver', permiteEmLeitura: true });
        const r = await pedir(rota.fn, metodo);
        expect(r.status, metodo).toBe(403);
        expect(r.corpo.error.code, metodo).toBe('MODULO_DESLIGADO');
        expect(r.corpo.error.details, metodo).toMatchObject({ modulo: 'TICKETS' });
        expect(rota.espiao.chamadas).toBe(0);
      }
      const rh = await pedir(rotaApi({ permission: 'rh:ver' }).fn, 'GET');
      expect(rh.status).toBe(403);
      expect(rh.corpo.error.code).toBe('MODULO_INDISPONIVEL');
    });

    it('papel antes do módulo: sem a permissão → 403 SEM_PERMISSAO mesmo com o módulo DESLIGADO', async () => {
      const ctx = await tenantCom('api-papel', [['TICKETS', 'DESLIGADO']]);
      sessao(ctx, []);
      const r = await pedir(rotaApi({ permission: 'tickets:ver' }).fn, 'GET');
      expect(r.status).toBe(403);
      expect(r.corpo.error.code).toBe('SEM_PERMISSAO');
    });

    it('ctx.permissions efectivo: CAIXA em LEITURA → caixa:ver sim, caixa:operar não', async () => {
      const ctx = await tenantCom('api-perms', [['CAIXA', 'LEITURA']]);
      sessao(ctx, ['financas:ver', 'caixa:ver', 'caixa:operar']);
      const r = await pedir(rotaApi({ permission: 'financas:ver' }).fn, 'GET');
      expect(r.status).toBe(200);
      expect(r.corpo.permissoes).toEqual(['caixa:ver', 'financas:ver']);
    });

    it('efeito imediato com a mesma sessão', async () => {
      const ctx = await tenantCom('api-imediato', []);
      sessao(ctx, ['tickets:ver']);
      const rota = rotaApi({ permission: 'tickets:ver' });
      expect((await pedir(rota.fn, 'GET')).status).toBe(200);
      await desligar(ctx, 'TICKETS');
      const r = await pedir(rota.fn, 'GET');
      expect(r.status).toBe(403);
      expect(r.corpo.error.code).toBe('MODULO_DESLIGADO');
    });
  });

  // ═══ exigirPermissaoPagina ════════════════════════════════════════════════════════════════

  describe('exigirPermissaoPagina', () => {
    it('módulo ACTIVO e papel com a permissão → null', async () => {
      const ctx = await tenantCom('pag-activo', []);
      sessao(ctx, ['tickets:ver']);
      expect(await exigirPermissaoPagina('/tickets')).toBeNull();
    });

    it('módulo em LEITURA → a página abre (null)', async () => {
      const ctx = await tenantCom('pag-leitura', [['TICKETS', 'LEITURA']]);
      sessao(ctx, ['tickets:ver']);
      expect(await exigirPermissaoPagina('/tickets')).toBeNull();
    });

    it('módulo DESLIGADO com o papel → ModuloNaoActivo { modulo, estado: DESLIGADO }', async () => {
      const ModuloNaoActivo = await componenteModuloNaoActivo();
      const ctx = await tenantCom('pag-desligado', [['TICKETS', 'DESLIGADO']]);
      sessao(ctx, ['tickets:ver']);
      const el = await exigirPermissaoPagina('/tickets');
      expect(el).not.toBeNull();
      const alvo = procurar(el, (e) => e.type === ModuloNaoActivo);
      expect(alvo, 'o elemento devolvido contém ModuloNaoActivo').toBeTruthy();
      expect(alvo.props).toMatchObject({ modulo: 'TICKETS', estado: 'DESLIGADO' });
      expect(procurar(el, (e) => e.type === SemPermissao)).toBeNull();
    });

    it('módulo INDISPONIVEL com o papel → ModuloNaoActivo { modulo, estado: INDISPONIVEL }', async () => {
      const ModuloNaoActivo = await componenteModuloNaoActivo();
      const ctx = await tenantCom('pag-indisp', [['TICKETS', 'INDISPONIVEL']]);
      sessao(ctx, ['tickets:ver']);
      const alvo = procurar(await exigirPermissaoPagina('/tickets'), (e) => e.type === ModuloNaoActivo);
      expect(alvo?.props).toMatchObject({ modulo: 'TICKETS', estado: 'INDISPONIVEL' });
    });

    it('sem o papel → SemPermissao, mesmo com o módulo DESLIGADO (e sem ModuloNaoActivo)', async () => {
      const ctx = await tenantCom('pag-sem-papel', [['TICKETS', 'DESLIGADO']]);
      sessao(ctx, ['caixa:ver']);
      const el = await exigirPermissaoPagina('/tickets');
      expect(procurar(el, (e) => e.type === SemPermissao)).toBeTruthy();
      const m = (await import('@/components/patterns/modulo-nao-activo').catch(() => ({}))) as Record<string, unknown>;
      if (m.ModuloNaoActivo) expect(procurar(el, (e) => e.type === m.ModuloNaoActivo)).toBeNull();
    });

    it('sub-rota de ATIVOS: o módulo é ATIVOS (não INVENTARIO) e a permissão é ativos:read', async () => {
      const ModuloNaoActivo = await componenteModuloNaoActivo();
      const ctx = await tenantCom('pag-ativos', [['ATIVOS', 'DESLIGADO']]);
      sessao(ctx, ['inventario:ver', 'ativos:read']);
      expect(await exigirPermissaoPagina('/inventario'), 'o INVENTARIO continua a abrir').toBeNull();
      const alvo = procurar(await exigirPermissaoPagina('/inventario/ativos/novo'), (e) => e.type === ModuloNaoActivo);
      expect(alvo?.props).toMatchObject({ modulo: 'ATIVOS', estado: 'DESLIGADO' });

      // Só com inventario:ver, as rotas de activos são «Sem permissão» (a permissão delas é ativos:read).
      const ctx2 = await tenantCom('pag-ativos-papel', []);
      sessao(ctx2, ['inventario:ver']);
      for (const rota of ['/inventario/ativos', '/inventario/amortizacao', '/inventario/abate', '/inventario/manutencao']) {
        expect(procurar(await exigirPermissaoPagina(rota), (e) => e.type === SemPermissao), rota).toBeTruthy();
      }
      sessao(ctx2, ['ativos:read']);
      for (const rota of ['/inventario/ativos', '/inventario/amortizacao', '/inventario/abate', '/inventario/manutencao']) {
        expect(await exigirPermissaoPagina(rota), rota).toBeNull();
      }
    });

    it('reconciliação: TESOURARIA DESLIGADA → ModuloNaoActivo; o resto da contabilidade abre', async () => {
      const ModuloNaoActivo = await componenteModuloNaoActivo();
      const ctx = await tenantCom('pag-recon', [['TESOURARIA', 'DESLIGADO']]);
      sessao(ctx, ['financas:ver', 'financas:tesouraria:leitura']);
      expect(await exigirPermissaoPagina('/contabilidade')).toBeNull();
      const alvo = procurar(await exigirPermissaoPagina('/contabilidade/reconciliacao'), (e) => e.type === ModuloNaoActivo);
      expect(alvo?.props).toMatchObject({ modulo: 'TESOURARIA', estado: 'DESLIGADO' });
    });

    it('reconciliação abre a quem só tem financas:tesouraria:leitura (OPERADOR); fecha com TESOURARIA DESLIGADA', async () => {
      const ModuloNaoActivo = await componenteModuloNaoActivo();
      const activo = await tenantCom('pag-recon-leitura', []);
      sessao(activo, ['financas:tesouraria:leitura']);
      expect(await exigirPermissaoPagina('/contabilidade/reconciliacao')).toBeNull();
      expect(await exigirPermissaoPagina('/contabilidade/reconciliacao/regras')).toBeNull();

      const desligado = await tenantCom('pag-recon-leitura-desl', [['TESOURARIA', 'DESLIGADO']]);
      sessao(desligado, ['financas:tesouraria:leitura']);
      for (const rota of ['/contabilidade/reconciliacao', '/contabilidade/reconciliacao/regras']) {
        const el = await exigirPermissaoPagina(rota);
        const alvo = procurar(el, (e) => e.type === ModuloNaoActivo);
        expect(alvo?.props, rota).toMatchObject({ modulo: 'TESOURARIA', estado: 'DESLIGADO' });
        expect(procurar(el, (e) => e.type === SemPermissao), rota).toBeNull();
      }
    });

    it('efeito imediato com a mesma sessão', async () => {
      const ModuloNaoActivo = await componenteModuloNaoActivo();
      const ctx = await tenantCom('pag-imediato', []);
      sessao(ctx, ['tickets:ver']);
      expect(await exigirPermissaoPagina('/tickets')).toBeNull();
      await desligar(ctx, 'TICKETS');
      expect(procurar(await exigirPermissaoPagina('/tickets'), (e) => e.type === ModuloNaoActivo)).toBeTruthy();
      await ligar(ctx, 'TICKETS');
      expect(await exigirPermissaoPagina('/tickets')).toBeNull();
    });
  });

  // ═══ rotas novas no mapa e os seus layouts ════════════════════════════════════════════════

  describe('PERMISSAO_POR_ROTA — rotas dos módulos ATIVOS e TESOURARIA', () => {
    it('o mapa tem as 5 rotas novas com a permissão certa', async () => {
      const { PERMISSAO_POR_ROTA, permissaoDaRota } = await import('@/lib/permissoes-rotas');
      for (const [rota, perm] of Object.entries(ROTAS_NOVAS)) {
        expect(PERMISSAO_POR_ROTA[rota], rota).toBe(perm);
        expect(permissaoDaRota(`${rota}/x`), `${rota}/x`).toBe(perm);
      }
    });

    it('cada rota nova tem layout.tsx próprio que chama exigirPermissaoPagina com essa rota', () => {
      const faltas: string[] = [];
      for (const rota of Object.keys(ROTAS_NOVAS)) {
        const layout = path.join(DASHBOARD, ...rota.split('/').filter(Boolean), 'layout.tsx');
        const fonte = existsSync(layout) ? readFileSync(layout, 'utf8') : '';
        const re = new RegExp(`exigirPermissaoPagina\\(\\s*['"\`]${rota.replace(/\//g, '\\/')}['"\`]\\s*\\)`);
        if (!re.test(fonte)) faltas.push(rota);
      }
      expect(faltas).toEqual([]);
    });
  });

  // ═══ tranca partilhada ════════════════════════════════════════════════════════════════════

  describe('tranca partilhada modulos:<tenant> — abrirSessao, reservarStock, abrirPeriodo', () => {
    let ctx: Ctx;
    let localizacaoId: string;
    let produtoId: string;
    let contaBancariaId: string;
    let mes = 0;

    /** Ligações à espera de uma advisory lock (ou até `parar()`). */
    async function esperarPorAdvisory(n: number, parar: () => boolean): Promise<number> {
      let visto = 0;
      for (let i = 0; i < 100 && !parar(); i++) {
        const [{ c }] = await db.$queryRaw<{ c: number }[]>`
          SELECT count(*)::int AS c FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND wait_event = 'advisory' AND datname = current_database()`;
        visto = c;
        if (c >= n) break;
        await new Promise((res) => setTimeout(res, 50));
      }
      return visto;
    }

    /**
     * Segura `modulos:<tenant>` (exclusiva ou partilhada) numa tx do teste, lança `chamada` e observa.
     * Exclusiva: a chamada tem de ficar à espera da advisory lock e só terminar depois de libertada.
     */
    async function sobTranca<T>(modo: 'exclusiva' | 'partilhada', chamada: () => Promise<T>) {
      let terminou = false;
      let p!: Promise<T>;
      let aEspera = 0;
      let terminouComTranca = false;
      const chave = `modulos:${ctx.tenantId}`;
      await db.$transaction(
        async (tx: any) => {
          if (modo === 'exclusiva') await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${chave}::text))`;
          else await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${chave}::text))`;
          p = chamada();
          p.then(
            () => { terminou = true; },
            () => { terminou = true; },
          );
          if (modo === 'exclusiva') {
            aEspera = await esperarPorAdvisory(1, () => terminou);
            await new Promise((res) => setTimeout(res, 150));
          } else {
            for (let i = 0; i < 200 && !terminou; i++) await new Promise((res) => setTimeout(res, 25));
          }
          terminouComTranca = terminou;
        },
        { timeout: 30_000 },
      );
      const resultado = await p;
      return { aEspera, terminouComTranca, resultado };
    }

    const chamadas: Record<string, () => Promise<any>> = {
      abrirSessao: () => runCtx(ctx, () => caixa.abrirSessao({ fundoInicial: 100 } as any, ctx)),
      reservarStock: () =>
        runCtx(ctx, () =>
          db.$transaction((tx: any) =>
            stock.reservarStock(
              tx,
              { produtoId, localizacaoId, quantidade: 1, documentoReferenciaId: `venda-p26-${seq++}`, documentoReferenciaTipo: 'Venda' } as any,
              ctx,
            ),
          ),
        ),
      abrirPeriodo: () => {
        mes += 1;
        return runCtx(ctx, () =>
          recon.abrirPeriodo(
            {
              contaBancariaId,
              dataInicio: new Date(2026, mes - 1, 1, 12),
              dataFim: new Date(2026, mes - 1, 2, 12),
              saldoInicialBanco: new Prisma.Decimal('0'),
              saldoFinalBanco: new Prisma.Decimal('0'),
            },
            ctx,
          ),
        );
      },
    };

    /** Desfaz o que cada chamada deixou aberto, para a seguinte poder repetir. */
    async function desfazer(nome: string, r: any) {
      if (nome === 'abrirSessao') await runCtx(ctx, () => caixa.cancelarSessao(r.id, 'limpeza 1.5-v', ctx));
      if (nome === 'reservarStock') await runCtx(ctx, () => db.$transaction((tx: any) => stock.libertarStock(tx, r.reservaId, ctx)));
      if (nome === 'abrirPeriodo') await runCtx(ctx, () => recon.cancelarPeriodoReconciliacao(r.id, ctx));
    }

    beforeAll(async () => {
      ctx = await novoTenant('tranca', { bootstrap: true });
      const cat = await db.categoriaProduto.create({ data: { tenantId: ctx.tenantId, nome: `Cat P26 ${sufixo}` } });
      const loc = await db.localizacao.create({
        data: { tenantId: ctx.tenantId, codigo: 'MP', nome: 'Armazém P26', tipo: 'ARMAZEM' },
        select: { id: true },
      });
      localizacaoId = loc.id;
      const p = await db.produto.create({
        data: {
          tenantId: ctx.tenantId,
          sku: `P26-${sufixo}`,
          nome: 'Produto P26',
          categoriaId: cat.id,
          unidadeMedida: 'UN',
          precoVenda: '100.00',
          precoCompra: '40.00',
          margemLucro: '0.60',
          stockMinimo: '0',
        },
        select: { id: true },
      });
      produtoId = p.id;
      await runCtx(ctx, () =>
        db.$transaction((tx: any) =>
          stock.entradaStock(tx, { produtoId, localizacaoDestinoId: localizacaoId, quantidade: 50, documentoReferenciaTipo: 'SetupP26' } as any, ctx),
        ),
      );
      const conta = await db.contaPGC.create({
        data: {
          tenantId: ctx.tenantId,
          codigo: '12-P26',
          nome: 'Depósitos à ordem P26',
          nivel: 2,
          classe: 'CLASSE_1',
          natureza: 'DEVEDORA',
          tipo: 'ATIVO',
          aceitaLancamento: true,
          ativo: true,
        },
      });
      const cb = await db.contaBancaria.create({
        data: {
          tenantId: ctx.tenantId,
          banco: 'Banco P26',
          agencia: '0001',
          numeroConta: `P26-${sufixo}`,
          tipoConta: 'CORRENTE',
          contaContabilId: conta.id,
        },
      });
      contaBancariaId = cb.id;
    }, 120_000);

    for (const nome of ['abrirSessao', 'reservarStock', 'abrirPeriodo']) {
      it(`${nome}: com modulos:<tenant> EXCLUSIVA segura, fica à espera e termina depois de libertada`, async () => {
        const { aEspera, terminouComTranca, resultado } = await sobTranca('exclusiva', chamadas[nome]);
        try {
          expect(aEspera, `${nome} tem de esperar pela advisory lock modulos:<tenant>`).toBeGreaterThanOrEqual(1);
          expect(terminouComTranca, `${nome} não pode terminar com a tranca exclusiva segura`).toBe(false);
          expect(resultado).toBeTruthy();
        } finally {
          await desfazer(nome, resultado);
        }
      });
    }

    it('a tranca é PARTILHADA: com modulos:<tenant> partilhada segura, as três terminam sem esperar', async () => {
      for (const nome of ['abrirSessao', 'reservarStock', 'abrirPeriodo']) {
        const { terminouComTranca, resultado } = await sobTranca('partilhada', chamadas[nome]);
        await desfazer(nome, resultado);
        expect(terminouComTranca, nome).toBe(true);
      }
    });

    it('a tranca de outro tenant não prende este', async () => {
      const outro = `modulos:outro-${sufixo}`;
      let terminou = false;
      await db.$transaction(
        async (tx: any) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${outro}::text))`;
          const p = chamadas.abrirSessao();
          const r = await p;
          terminou = true;
          await desfazer('abrirSessao', r);
        },
        { timeout: 30_000 },
      );
      expect(terminou).toBe(true);
    });
  });
});
