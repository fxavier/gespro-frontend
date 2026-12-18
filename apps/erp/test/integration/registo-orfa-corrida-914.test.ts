/**
 * Teste de integração — corrida entre dois pedidos com a MESMA chave de
 * idempotência quando o segundo retoma a identidade órfã do primeiro (#914).
 *
 * Postgres real e efémero (Testcontainers); Keycloak dublado em memória com
 * estado, como em `registo-orfa-581.test.ts`. O provisionamento é o real, com
 * um interruptor que faz o pedido seguinte receber UMA recusa determinística
 * (`AppError`) — o ramo que apaga a identidade.
 *
 * O intercalamento da #914: o pedido A cria a identidade, grava o `sub` na
 * chave e fica parado (> 10 min, a chave passa a «abandonada»); o pedido B
 * reabre a chave, reclama a identidade, recebe a recusa e apaga-a; A segue e
 * fazia commit de um tenant cujo `User` aponta para uma identidade que já não
 * existe — um cliente sem forma de entrar.
 *
 *   1. A parado ANTES da sua transacção: B apaga, e A, ao entrar na transacção,
 *      vê que a chave já não lhe guarda o `sub` e não compromete nada.
 *   2. A DENTRO da sua transacção (tranca da chave tomada): o apagamento de B
 *      espera pela tranca, vê o `User` que A comprometeu e não apaga.
 *
 * Os dois são deterministas: portões nos dublês e espera por `pg_stat_activity`
 * (molde de `caixa-fecho-tranca-558.test.ts`), nunca `Promise.all` à sorte.
 *
 * Requer Docker. Com `SKIP_INTEGRATION=true` todos os testes saltam.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

const kc = vi.hoisted(() => {
  type PortaoT = {
    chegou: Promise<void>;
    avisar: () => void;
    solta: Promise<void>;
    soltar: () => void;
  };
  function portao(): PortaoT {
    let avisar!: () => void;
    let soltar!: () => void;
    const chegou = new Promise<void>((r) => (avisar = r));
    const solta = new Promise<void>((r) => (soltar = r));
    return { chegou, avisar, solta, soltar };
  }
  const identidades = new Map<string, { sub: string; senha?: string }>();
  /** Próxima escrita de credencial pára aqui (o pedido A, depois de gravar o `sub`). */
  const pararNaSenha = { valor: null as null | PortaoT };
  let seq = 0;
  return {
    identidades,
    portao,
    pararNaSenha,
    /** Próxima chamada ao provisionamento recusa (o pedido B), depois de passar o portão. */
    recusarProvisionamento: { valor: null as null | PortaoT },
    /** Próxima verificação da chave dentro da tx pára aqui, já com a tranca tomada. */
    pararNaTx: { valor: null as null | PortaoT },
    garantirUtilizador: vi.fn(async (input: { email: string }) => {
      const existente = identidades.get(input.email);
      if (existente) return { sub: existente.sub, criado: false };
      seq += 1;
      const sub = `kc-914-${seq}-${Date.now()}`;
      identidades.set(input.email, { sub });
      return { sub, criado: true };
    }),
    definirPalavraPasse: vi.fn(async (sub: string, senha: string) => {
      const p = pararNaSenha.valor;
      if (p) {
        pararNaSenha.valor = null;
        p.avisar();
        await p.solta;
      }
      for (const [, u] of identidades) if (u.sub === sub) u.senha = senha;
    }),
    eliminarUtilizador: vi.fn(async (sub: string) => {
      for (const [email, u] of identidades) if (u.sub === sub) identidades.delete(email);
    }),
  };
});

vi.mock('@/server/auth/keycloak', () => ({
  garantirUtilizador: kc.garantirUtilizador,
  definirPalavraPasse: kc.definirPalavraPasse,
  eliminarUtilizador: kc.eliminarUtilizador,
}));

vi.mock('@/server/services/plataforma/tenant-provisioning.service', async () => {
  const real = await vi.importActual<
    typeof import('@/server/services/plataforma/tenant-provisioning.service')
  >('@/server/services/plataforma/tenant-provisioning.service');
  const { BusinessRuleError } = await vi.importActual<typeof import('@/lib/errors')>(
    '@/lib/errors',
  );
  return {
    ...real,
    provisionarTenant: vi.fn(async (...args: Parameters<typeof real.provisionarTenant>) => {
      const p = kc.recusarProvisionamento.valor;
      if (p) {
        kc.recusarProvisionamento.valor = null;
        p.avisar();
        await p.solta;
        // Recusa determinística (`AppError`): o ramo que apaga a identidade.
        throw new BusinessRuleError('NUIT_JA_REGISTADO', 'Já existe uma conta com este NUIT.');
      }
      return real.provisionarTenant(...args);
    }),
  };
});

vi.mock('@/server/provisioning/idempotencia', async () => {
  const real = await vi.importActual<typeof import('@/server/provisioning/idempotencia')>(
    '@/server/provisioning/idempotencia',
  );
  return {
    ...real,
    exigirSubDaChaveNaTx: vi.fn(
      async (...args: Parameters<typeof real.exigirSubDaChaveNaTx>) => {
        await real.exigirSubDaChaveNaTx(...args);
        const p = kc.pararNaTx.valor;
        if (p) {
          kc.pararNaTx.valor = null;
          p.avisar();
          await p.solta;
        }
      },
    ),
  };
});

vi.mock('@/server/services/plataforma/assinatura.service', () => ({
  criarSubscricaoTrial: vi.fn(async () => ({ criada: false })),
}));

function corpo(nuit: string, email: string) {
  const senha = 'corrida-914-2026';
  return {
    empresa: { nome: `Padaria ${nuit}, Lda`, nuit },
    admin: { nome: 'Ana Sitoe', email },
    senha,
    confirmacao: senha,
    planoId: 'PROFISSIONAL',
    provincia: 'Maputo Cidade',
    captchaToken: 'dev',
    aceitaTermos: true,
  };
}

let contador = 0;
function ip() {
  contador += 1;
  return `41.59.1.${(contador % 200) + 1}`;
}

describe.skipIf(skip)('Registo público — corrida ao retomar a órfã da mesma chave (#914)', () => {
  let registarTenant: typeof import('@/server/provisioning/registo-publico').registarTenant;
  let db: typeof import('@/server/db/client').prismaBase;

  beforeAll(async () => {
    process.env.CAPTCHA_PROVIDER = 'none';
    ({ registarTenant } = await import('@/server/provisioning/registo-publico'));
    ({ prismaBase: db } = await import('@/server/db/client'));
  });

  afterAll(async () => {
    if (db) await db.$disconnect();
  });

  beforeEach(() => {
    kc.identidades.clear();
    kc.pararNaSenha.valor = null;
    kc.recusarProvisionamento.valor = null;
    kc.pararNaTx.valor = null;
    vi.clearAllMocks();
  });

  /** A chave fica «abandonada» (> 10 min sem mexer): a retoma reabre-a. */
  async function envelhecer(chave: string) {
    await db.$executeRaw`
      UPDATE "ChaveIdempotencia" SET "updatedAt" = now() - interval '11 minutes'
      WHERE chave = ${chave}`;
  }

  async function esperarPorTranca(): Promise<number> {
    let visto = 0;
    for (let i = 0; i < 200; i++) {
      const [{ c }] = await db.$queryRaw<{ c: number }[]>`
        SELECT count(*)::int AS c FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND datname = current_database()`;
      visto = c;
      if (c >= 1) break;
      await new Promise((res) => setTimeout(res, 50));
    }
    return visto;
  }

  /** Arranca A e devolve-o parado depois de gravar o `sub` na chave. */
  async function pedidoAParadoDepoisDoSub(nuit: string, email: string, chave: string) {
    const portaoA = kc.portao();
    kc.pararNaSenha.valor = portaoA;
    const pA = registarTenant(corpo(nuit, email), { ip: ip(), idempotencyKey: chave });
    await portaoA.chegou;
    const sub = kc.identidades.get(email)!.sub;
    const linha = await db.chaveIdempotencia.findUnique({ where: { chave } });
    expect(linha?.keycloakSubCriado).toBe(sub);
    expect(linha?.estado).toBe('EM_CURSO');
    await envelhecer(chave);
    return { pA, portaoA, sub };
  }

  it('A parado antes da tx: B reclama, é recusado e apaga — A já não compromete contra a identidade apagada', async () => {
    const nuit = await nuitUnico(db);
    const email = `ana+${nuit}@padaria.mz`;
    const chave = `chave-914-antes-tx-${nuit}`;
    const { pA, portaoA, sub } = await pedidoAParadoDepoisDoSub(nuit, email, chave);

    // B: mesma chave, mesmo corpo, > 10 min depois — reclama e é recusado.
    const portaoB = kc.portao();
    portaoB.soltar();
    kc.recusarProvisionamento.valor = portaoB;
    const rB = await registarTenant(corpo(nuit, email), { ip: ip(), idempotencyKey: chave });
    expect(rB).toMatchObject({ ok: false, code: 'NUIT_JA_REGISTADO' });
    expect(kc.eliminarUtilizador).toHaveBeenCalledWith(sub);
    expect(kc.identidades.has(email)).toBe(false);

    // A segue.
    portaoA.soltar();
    const rA = await pA;

    expect(rA.ok).toBe(false);
    expect(await db.tenant.count({ where: { nuit } })).toBe(0);
    expect(await db.user.count({ where: { keycloakSub: sub } })).toBe(0);
  });

  it('A dentro da tx: o apagamento de B espera pela tranca, vê o User de A e não apaga', async () => {
    const nuit = await nuitUnico(db);
    const email = `ana+${nuit}@padaria.mz`;
    const chave = `chave-914-dentro-tx-${nuit}`;
    const { pA, portaoA, sub } = await pedidoAParadoDepoisDoSub(nuit, email, chave);

    // B reclama e pára às portas da recusa.
    const portaoB = kc.portao();
    kc.recusarProvisionamento.valor = portaoB;
    const pB = registarTenant(corpo(nuit, email), { ip: ip(), idempotencyKey: chave });
    await portaoB.chegou;

    // A entra na tx e pára com a tranca da chave tomada.
    const portaoTx = kc.portao();
    kc.pararNaTx.valor = portaoTx;
    portaoA.soltar();
    await portaoTx.chegou;

    // B é recusado e tenta apagar: tem de ficar à espera da tranca de A.
    portaoB.soltar();
    expect(await esperarPorTranca()).toBeGreaterThanOrEqual(1);
    expect(kc.eliminarUtilizador).not.toHaveBeenCalled();

    // A compromete; B acorda, vê o User e deixa a identidade em paz.
    portaoTx.soltar();
    const [rA, rB] = await Promise.all([pA, pB]);

    expect(rA).toMatchObject({ ok: true, sub });
    expect(rB).toMatchObject({ ok: false, code: 'NUIT_JA_REGISTADO' });
    expect(kc.eliminarUtilizador).not.toHaveBeenCalled();
    expect(kc.identidades.get(email)?.sub).toBe(sub);
    expect(await db.user.count({ where: { keycloakSub: sub } })).toBe(1);
    expect(await db.tenant.count({ where: { nuit } })).toBe(1);
    // A reentrega seguinte serve a resposta de A — a falha de B não a apaga.
    expect((await db.chaveIdempotencia.findUnique({ where: { chave } }))?.estado).toBe(
      'CONCLUIDA',
    );
  });
});
