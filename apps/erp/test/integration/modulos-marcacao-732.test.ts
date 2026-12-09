/**
 * #732 (FUN-07) — «já usado» do módulo nunca se perde numa escrita bem-sucedida (spec 26 R2.5/R6.1,
 * ADR-0051 §3). ORÁCULO do verificador; quem implementa não altera este ficheiro.
 *
 * Contrato (desenho do autor, commit 6d8fc115, em vez da reconciliação proposta na issue): no
 * `createSafeAction`, com `revalidate`, módulo ACTIVO e ainda não usado, `marcarModuloUsado` corre ANTES
 * do handler e é esperado. Logo:
 *   (a) marcação a falhar → `ok:false` e o handler não correu: nenhuma escrita sem marca;
 *   (b) a primeira escrita bem-sucedida deixa `primeiraActivacaoEm` preenchido ANTES de a action devolver
 *       (leitura imediata, sem esperas); retirar o módulo do plano dá LEITURA, nunca INDISPONIVEL;
 *   (b') enquanto a marcação não acaba, o handler não correu e a action não devolveu (portão determinista,
 *       sem sleeps — é o que distingue este desenho do antigo `void marcarModuloUsado(...).catch()`).
 *
 * Pipeline real: a action é a de produção `criarCategoriaTicketAction` (módulo TICKETS) → serviço →
 * Postgres. Duplos: a fábrica do Auth.js (`next-auth`, sessão mutável), `next/cache`, e um invólucro
 * sobre o `marcarModuloUsado` REAL (`vi.mock` parcial) que só falha ou retém quando o teste o pede.
 * Escritas directas só de preparação: `Plano`/`PlanoModulo` (administrador de plataforma — retirar um
 * módulo do plano é a perda de direito do ADR-0051 §6), `Tenant`/`User`/`Assinatura` (registo).
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

vi.hoisted(() => {
  process.env.RATE_LIMIT_DRIVER = 'memory';
  process.env.KEYCLOAK_ISSUER = 'http://kc-732.exemplo.mz/realms/gespro';
  delete process.env.KEYCLOAK_ISSUER_INTERNO;
  process.env.KEYCLOAK_CLIENT_ID = 'gespro-erp';
  process.env.KEYCLOAK_CLIENT_SECRET = 'segredo-de-teste-732';
});

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

const h = vi.hoisted(() => ({
  sessao: null as null | {
    user: {
      id: string;
      tenantId?: string;
      permissions: string[];
      acesso: 'aberto';
      plataformaAdmin?: boolean;
      emailVerificado?: boolean;
    };
  },
  /** Faz a marcação lançar (simula a base a recusar a escrita da marca). */
  falhar: false,
  /** Se definido, a marcação avisa `entrou` e espera por `portao` antes de escrever. */
  reter: null as null | { entrou: () => void; portao: Promise<void> },
  chamadas: 0,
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

// Espião sobre o módulo real: o `marcarModuloUsado` que o `createSafeAction` importa é este invólucro,
// que delega no real salvo quando o teste pede falha ou retenção.
vi.mock('@/server/services/plataforma/modulos.service', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/server/services/plataforma/modulos.service')>();
  return {
    ...real,
    marcarModuloUsado: async (...args: Parameters<typeof real.marcarModuloUsado>) => {
      h.chamadas += 1;
      if (h.falhar) throw new Error('marcação recusada (#732)');
      if (h.reter) {
        h.reter.entrou();
        await h.reter.portao;
      }
      return real.marcarModuloUsado(...args);
    },
  };
});

type Ctx = { tenantId: string; userId: string };
type Codigo = import('@/lib/modulos').CodigoModulo;
type Resultado = { ok: boolean; data?: any; error?: { code: string; message: string; details?: any } };

const NAO_NUCLEO: Codigo[] = [
  'FATURACAO', 'INVENTARIO', 'ATIVOS', 'CAIXA', 'VENDAS_POS', 'COMPRAS', 'SERVICOS',
  'TESOURARIA', 'RH', 'PROJETOS', 'PRODUCAO', 'TRANSPORTE', 'TICKETS', 'ANALYTICS',
];

function adiado() {
  let resolver!: () => void;
  const promessa = new Promise<void>((r) => (resolver = r));
  return { promessa, resolver };
}

describe.skipIf(skip)('#732 — «já usado» marca-se antes da escrita e é esperado (DB efémera)', () => {
  let db: any;
  let est: typeof import('@/server/modulos/estado');
  let estadoModulos: (typeof import('@/lib/modulos'))['estadoModulos'];
  let criarCategoria: (input: unknown) => Promise<Resultado>;

  const sufixo = Date.now();
  const s6 = String(sufixo).slice(-6);
  let seq = 0;

  /** Tenant com plano próprio (todos os não-Núcleo) — para se poder retirar um módulo só a ele. */
  async function novoTenant(rotulo: string): Promise<Ctx & { plano: string }> {
    seq += 1;
    const plano = `P732_${rotulo.toUpperCase()}_${s6}${seq}`;
    await db.plano.create({
      data: {
        codigo: plano,
        nome: `Plano 732 ${rotulo} ${s6}${seq}`,
        descricao: 'Plano de teste #732',
        precoMensalUsd: '10.00',
        precoAnualUsd: '100.00',
        limiteUtilizadores: -1,
        limiteArmazens: -1,
        suporte: 'Email',
        funcionalidades: [],
        ordem: 92,
      },
    });
    await db.planoModulo.createMany({ data: NAO_NUCLEO.map((modulo) => ({ planoCodigo: plano, modulo })) });
    const tenantId = `tenant-732-${rotulo}-${sufixo}-${seq}`;
    const userId = `user-732-${rotulo}-${sufixo}-${seq}`;
    await db.tenant.create({
      data: { id: tenantId, nome: `T732 ${rotulo} ${seq}`, slug: `t732-${rotulo}-${sufixo}-${seq}`, nuit: await nuitUnico(db) },
    });
    await db.user.create({
      data: {
        id: userId,
        tenantId,
        email: `t732-${rotulo}-${sufixo}-${seq}@test.mz`,
        nome: `Utilizador 732 ${rotulo}`,
        keycloakSub: `kc-732-${rotulo}-${sufixo}-${seq}`,
      },
    });
    await db.assinatura.create({
      data: { tenantId, planoAssinatura: plano, estado: 'ATIVA', trialFim: new Date(Date.now() + 14 * 86_400_000) },
    });
    h.sessao = {
      user: {
        id: userId,
        tenantId,
        permissions: ['tickets:categoria:criar'],
        acesso: 'aberto',
        plataformaAdmin: false,
        emailVerificado: true,
      },
    };
    return { tenantId, userId, plano };
  }

  const linha = (ctx: Ctx, modulo: string) => db.moduloTenant.findFirst({ where: { tenantId: ctx.tenantId, modulo } });
  const categorias = (ctx: Ctx) => db.categoriaTicket.count({ where: { tenantId: ctx.tenantId } });
  const categoria = (nome: string) => ({ nome, slaTempoResposta: 60, slaTempoResolucao: 480 });

  /** Perda de direito: o plano do tenant deixa de incluir o módulo (ADR-0051 §6). */
  const retirarDoPlano = (plano: string, modulo: Codigo) =>
    db.planoModulo.deleteMany({ where: { planoCodigo: plano, modulo } });

  /** Estado por `estadoModulos` sobre as entradas lidas da base, e pelo caminho dos pipelines. */
  async function estadoDe(ctx: Ctx, modulo: Codigo) {
    const puro = estadoModulos(await est.lerEntradasEstado(ctx.tenantId))[modulo];
    const pipeline = (await est.estadoDoTenant(ctx.tenantId))[modulo];
    expect(pipeline, 'estadoDoTenant concorda com estadoModulos').toBe(puro);
    return puro;
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    est = await import('@/server/modulos/estado');
    ({ estadoModulos } = await import('@/lib/modulos'));
    ({ criarCategoriaTicketAction: criarCategoria } = (await import('@/server/actions/tickets.actions')) as any);
  }, 120_000);

  afterEach(() => {
    h.falhar = false;
    h.reter = null;
    h.chamadas = 0;
  });

  afterAll(async () => {
    h.sessao = null;
    if (db) await db.$disconnect();
  });

  // ═══ (a) marcação a falhar ════════════════════════════════════════════════════════════════

  it('(a) marcação a falhar → ok:false e o handler não correu: nenhuma linha de dados escrita', async () => {
    const ctx = await novoTenant('falha');
    h.falhar = true;

    const r = await criarCategoria(categoria('Rede'));

    expect(h.chamadas, 'a marcação foi tentada').toBe(1);
    expect(r.ok, 'uma escrita sem marca não pode devolver sucesso').toBe(false);
    expect(r.error?.code).toBe('ERRO_INTERNO');
    expect(await categorias(ctx), 'o handler não pode ter escrito').toBe(0);
    expect(await linha(ctx, 'TICKETS')).toBeNull();

    // Sem dados nem marca, a perda de direito dá INDISPONIVEL — coerente: não há nada a ver.
    await retirarDoPlano(ctx.plano, 'TICKETS');
    expect(await estadoDe(ctx, 'TICKETS')).toBe('INDISPONIVEL');
  });

  // ═══ (b) primeira escrita bem-sucedida ════════════════════════════════════════════════════

  it('(b) a primeira escrita bem-sucedida deixa a marca antes de devolver; descer o plano dá LEITURA', async () => {
    const ctx = await novoTenant('sucesso');
    expect(await linha(ctx, 'TICKETS')).toBeNull();

    const r = await criarCategoria(categoria('Hardware'));
    // Leitura imediata, sem esperas nem sondagem.
    const l = await linha(ctx, 'TICKETS');

    expect(r.ok, JSON.stringify(r.error)).toBe(true);
    expect(await categorias(ctx)).toBe(1);
    expect(l?.primeiraActivacaoEm, 'marca visível logo a seguir à resposta').toBeInstanceOf(Date);
    expect(l?.ligado).toBe(true);
    expect(await estadoDe(ctx, 'TICKETS')).toBe('ACTIVO');

    await retirarDoPlano(ctx.plano, 'TICKETS');
    expect(await estadoDe(ctx, 'TICKETS'), 'quem tem dados nunca fica INDISPONIVEL (R6.1)').toBe('LEITURA');
  });

  it('(b) controlo: o mesmo plano descido sem nunca ter escrito dá INDISPONIVEL', async () => {
    const ctx = await novoTenant('nunca');
    await retirarDoPlano(ctx.plano, 'TICKETS');
    expect(await estadoDe(ctx, 'TICKETS')).toBe('INDISPONIVEL');
  });

  // ═══ (b') ordem: marca → escrita → resposta ═══════════════════════════════════════════════

  it("(b') enquanto a marcação não acaba, o handler não correu e a action não devolveu", async () => {
    const ctx = await novoTenant('ordem');
    const entrou = adiado();
    const portao = adiado();
    h.reter = { entrou: entrou.resolver, portao: portao.promessa };

    let devolveu = false;
    const p = criarCategoria(categoria('Software')).then((r) => {
      devolveu = true;
      return r;
    });

    await entrou.promessa;
    // A marcação está retida: nada do handler pode existir ainda (ida e volta à base pelo meio).
    expect(await categorias(ctx), 'o handler correu antes de a marcação acabar').toBe(0);
    expect(devolveu, 'a action devolveu antes de a marcação acabar').toBe(false);

    portao.resolver();
    const r = await p;
    const l = await linha(ctx, 'TICKETS');
    expect(r.ok, JSON.stringify(r.error)).toBe(true);
    expect(await categorias(ctx)).toBe(1);
    expect(l?.primeiraActivacaoEm).toBeInstanceOf(Date);
  });

  it('módulo já usado: a segunda escrita não volta a marcar', async () => {
    const ctx = await novoTenant('segunda');
    expect((await criarCategoria(categoria('A'))).ok).toBe(true);
    expect(h.chamadas).toBe(1);
    expect((await criarCategoria(categoria('B'))).ok).toBe(true);
    expect(h.chamadas, 'jaUsados evita a segunda marcação').toBe(1);
    expect(await categorias(ctx)).toBe(2);
  });
});
