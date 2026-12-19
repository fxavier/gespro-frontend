/**
 * Oráculo da issue #974 — reactivar e desactivar o MESMO utilizador em simultâneo deixa a
 * identidade do Keycloak no estado que a base acabou por gravar.
 *
 * O defeito: as duas operações chamam o Keycloak (`definirActivo`) ANTES da tx que grava
 * `User.ativo`. A ordem das chamadas ao Keycloak e a ordem dos commits são independentes, logo
 * podem cruzar-se — e o último a escrever num lado não é o último a escrever no outro:
 *
 *   a. KC(desactivar=false), KC(reactivar=true), commit(reactivar=true), commit(desactivar=false)
 *      → base `ativo: false`, Keycloak LIGADO — um desactivado com a identidade viva (o grave).
 *   b. KC(reactivar=true), KC(desactivar=false), commit(desactivar=false), commit(reactivar=true)
 *      → base `ativo: true`, Keycloak DESLIGADO — um activo que não consegue entrar.
 *
 * Contrato: qualquer que seja o cruzamento, quando as duas operações terminam o estado da
 * identidade no Keycloak é igual ao `ativo` gravado na base.
 *
 * Corrida determinista (molde `caixa-fecho-tranca-558` / `-961`): a tx do teste tranca a linha
 * `User`; o duplo do Keycloak é COM ESTADO (um `Map` sub → ligado) e pode reter o regresso de
 * uma chamada já aplicada, para fixar a ordem das chamadas; `pg_stat_activity` diz quando cada
 * operação já está à espera da tranca, o que fixa a ordem dos commits (fila da tranca da linha).
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

/** Duplo com estado: `ligado` é o que o realm tem; `reter` segura o regresso de UMA chamada. */
const kc = vi.hoisted(() => {
  const ligado = new Map<string, boolean>();
  const retencao: {
    sub?: string;
    ativo?: boolean;
    aplicada?: () => void;
    libertar?: Promise<void>;
  } = {};
  return {
    ligado,
    retencao,
    garantirUtilizador: async () => ({ sub: `kc-974-${Date.now()}`, criado: true }),
    dispararEmailAccoes: async () => true,
    obterIdentidade: async (sub: string) =>
      ligado.has(sub) ? { id: sub, enabled: ligado.get(sub), requiredActions: [] } : null,
    definirActivo: async (sub: string, ativo: boolean) => {
      ligado.set(sub, ativo);
      if (retencao.sub === sub && retencao.ativo === ativo && retencao.libertar) {
        const libertar = retencao.libertar;
        const aplicada = retencao.aplicada;
        // one-shot: só a primeira chamada que casa fica retida
        retencao.sub = undefined;
        retencao.libertar = undefined;
        aplicada?.();
        await libertar;
      }
    },
    definirPalavraPasse: async () => undefined,
    procurarPorEmail: async () => null,
    eliminarUtilizador: async () => undefined,
  };
});

vi.mock('@/server/auth/keycloak', () => ({
  ErroKeycloak: class ErroKeycloak extends Error {},
  garantirUtilizador: kc.garantirUtilizador,
  dispararEmailAccoes: kc.dispararEmailAccoes,
  obterIdentidade: kc.obterIdentidade,
  definirActivo: kc.definirActivo,
  definirPalavraPasse: kc.definirPalavraPasse,
  procurarPorEmail: kc.procurarPorEmail,
  eliminarUtilizador: kc.eliminarUtilizador,
}));

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({
    user: { id: 'caller', tenantId: 'x', permissions: [], emailVerificado: true },
  })),
}));

type T = { tenantId: string; roleId: string; ctx: { tenantId: string; userId: string } };

describe.skipIf(skip)('#974 — reactivar × desactivar em simultâneo — DB efémera', () => {
  let db: any;
  let users: any;

  const sufixo = Date.now();
  let seq = 0;

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ userAdminService: users } = await import('@/server/services/plataforma/user-admin.service'));
  });

  afterAll(async () => {
    if (db) await db.$disconnect();
  });

  beforeEach(() => {
    kc.ligado.clear();
    kc.retencao.sub = undefined;
    kc.retencao.libertar = undefined;
  });

  /** Tenant Básico (3 utilizadores) com um ADMIN activo e um alvo INACTIVO (Keycloak desligado). */
  async function cenario(rotulo: string): Promise<{ t: T; alvo: string; sub: string }> {
    seq += 1;
    const tenantId = `tenant-974-${rotulo}-${sufixo}-${seq}`;
    const adminId = `user-974-${rotulo}-${sufixo}-${seq}`;
    const slug = `t974-${rotulo}-${sufixo}-${seq}`;
    await db.tenant.create({ data: { id: tenantId, nome: `Tenant ${slug}`, slug, nuit: await nuitUnico(db) } });
    await db.configuracaoFiscal.create({ data: { tenantId } });
    await db.assinatura.create({
      data: {
        tenantId,
        planoAssinatura: 'BASICO',
        estado: 'ATIVA',
        trialFim: new Date(Date.now() + 14 * 86_400_000),
      },
    });
    const role = await db.role.create({ data: { tenantId, nome: 'ADMIN', isSystem: true } });
    await db.user.create({
      data: {
        id: adminId,
        tenantId,
        email: `${adminId}@t974.mz`,
        nome: 'Administrador',
        keycloakSub: `kc-${adminId}`,
        roles: { create: [{ roleId: role.id }] },
      },
    });
    const alvo = `u-974-${rotulo}-${sufixo}-${seq}`;
    const sub = `kc-${alvo}`;
    await db.user.create({
      data: {
        id: alvo,
        tenantId,
        email: `${alvo}@t974.mz`,
        nome: 'Colaborador',
        keycloakSub: sub,
        ativo: false,
        roles: { create: [{ roleId: role.id }] },
      },
    });
    kc.ligado.set(sub, false);
    return { t: { tenantId, roleId: role.id, ctx: { tenantId, userId: adminId } }, alvo, sub };
  }

  /** Retém o regresso da próxima `definirActivo(sub, ativo)`; resolve `aplicada` quando o realm já mudou. */
  function reter(sub: string, ativo: boolean) {
    let libertar!: () => void;
    let aplicada!: () => void;
    const foiAplicada = new Promise<void>((res) => (aplicada = res));
    kc.retencao.sub = sub;
    kc.retencao.ativo = ativo;
    kc.retencao.aplicada = aplicada;
    kc.retencao.libertar = new Promise<void>((res) => (libertar = res));
    return { foiAplicada, libertar };
  }

  /** Espera até haver `n` ligações à espera de tranca. */
  async function esperarPorTranca(n: number): Promise<number> {
    let visto = 0;
    for (let i = 0; i < 200; i++) {
      const [{ c }] = await db.$queryRaw`
        SELECT count(*)::int AS c FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND datname = current_database()`;
      visto = c;
      if (c >= n) break;
      await new Promise((res) => setTimeout(res, 50));
    }
    return visto;
  }

  async function estadoFinal(alvo: string, sub: string) {
    const u = await db.user.findFirst({ where: { id: alvo }, select: { ativo: true } });
    return { base: u.ativo as boolean, keycloak: kc.ligado.get(sub) };
  }

  it('a: KC desactivar → KC reactivar → commit reactivar → commit desactivar: Keycloak acaba desligado como a base', async () => {
    const { t, alvo, sub } = await cenario('a');
    let corridas!: Promise<PromiseSettledResult<unknown>[]>;
    let vistos = 0;

    await db.$transaction(
      async (tx: any) => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${alvo} FOR UPDATE`;
        // 1. desactivar desliga o Keycloak e fica retido antes da sua tx
        const r = reter(sub, false);
        const desactivar = users.desactivarUtilizador(alvo, t.ctx);
        await r.foiAplicada;
        // 2. reactivar liga o Keycloak e entra na fila da tranca PRIMEIRO
        const reactivar = users.reactivarUtilizador(alvo, t.ctx);
        expect(await esperarPorTranca(1)).toBeGreaterThanOrEqual(1);
        // 3. desactivar entra na fila DEPOIS → commita depois
        r.libertar();
        vistos = await esperarPorTranca(2);
        corridas = Promise.allSettled([desactivar, reactivar]);
      },
      { timeout: 30_000 },
    );
    expect(vistos, 'as duas operações têm de estar à espera da tranca antes de libertar').toBeGreaterThanOrEqual(2);

    const r = await corridas;
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled']);
    const final = await estadoFinal(alvo, sub);
    expect(final.base).toBe(false);
    // O caso grave: um desactivado na base NUNCA fica com a identidade ligada.
    expect(final.keycloak).toBe(final.base);
  });

  it('b: KC reactivar → KC desactivar → commit desactivar → commit reactivar: Keycloak acaba ligado como a base', async () => {
    const { t, alvo, sub } = await cenario('b');
    let corridas!: Promise<PromiseSettledResult<unknown>[]>;
    let vistos = 0;

    await db.$transaction(
      async (tx: any) => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${alvo} FOR UPDATE`;
        // 1. reactivar liga o Keycloak e fica retido antes da sua tx
        const r = reter(sub, true);
        const reactivar = users.reactivarUtilizador(alvo, t.ctx);
        await r.foiAplicada;
        // 2. desactivar desliga o Keycloak e entra na fila da tranca PRIMEIRO
        const desactivar = users.desactivarUtilizador(alvo, t.ctx);
        expect(await esperarPorTranca(1)).toBeGreaterThanOrEqual(1);
        // 3. reactivar entra na fila DEPOIS → commita depois
        r.libertar();
        vistos = await esperarPorTranca(2);
        corridas = Promise.allSettled([reactivar, desactivar]);
      },
      { timeout: 30_000 },
    );
    expect(vistos, 'as duas operações têm de estar à espera da tranca antes de libertar').toBeGreaterThanOrEqual(2);

    const r = await corridas;
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled']);
    const final = await estadoFinal(alvo, sub);
    expect(final.base).toBe(true);
    expect(final.keycloak).toBe(final.base);
  });
});
