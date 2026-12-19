/**
 * Oráculo da issue #961 — reactivar o MESMO utilizador duas vezes em simultâneo é idempotente.
 *
 * O defeito (gémeo do #957, do lado dos utilizadores): `actualizarUtilizador` decidia
 * «reactivar ocupa um lugar» com a leitura de FORA da tx. Duas reactivações do mesmo utilizador
 * liam as duas `ativo: false`; a primeira ocupava o último lugar do plano e a segunda, ao contar
 * dentro da tranca do #560, via o lugar ocupado — pelo próprio utilizador — e recusava com
 * `LIMITE_PLANO_UTILIZADORES`. Pior do que a mensagem: a compensação do #560 desligava então a
 * identidade no Keycloak, e o utilizador ficava activo localmente mas sem conseguir entrar.
 *
 * Contrato:
 *   a. Duas reactivações concorrentes do mesmo utilizador, no limite do plano → as duas passam;
 *      o utilizador fica activo (um só lugar ocupado) e a identidade fica LIGADA no Keycloak.
 *   b. (guarda do #560) duas reactivações concorrentes de utilizadores DIFERENTES com 1 lugar
 *      livre → continua a passar só uma; a outra recusa `LIMITE_PLANO_UTILIZADORES` e a sua
 *      identidade volta a ficar desligada.
 *
 * Corrida determinista (molde `caixa-fecho-tranca-558`): a tx do teste tranca a(s) linha(s)
 * `User` com `FOR UPDATE`, lança as duas chamadas, espera em `pg_stat_activity` até as ver à
 * espera de tranca — logo já leram o utilizador inactivo fora da tx e já ligaram o Keycloak — e
 * só então liberta.
 *
 * Keycloak e sessão dobrados como em `limites-plano-corrida-560.test.ts`.
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

const kc = vi.hoisted(() => ({
  garantirUtilizador: vi.fn(async () => ({ sub: `kc-lp961-${Date.now()}`, criado: true })),
  dispararEmailAccoes: vi.fn(async () => true),
  definirActivo: vi.fn(async () => undefined),
  definirPalavraPasse: vi.fn(async () => undefined),
  procurarPorEmail: vi.fn(async () => null),
  eliminarUtilizador: vi.fn(async () => undefined),
}));

vi.mock('@/server/auth/keycloak', () => ({
  ErroKeycloak: class ErroKeycloak extends Error {},
  ...kc,
}));

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({
    user: { id: 'caller', tenantId: 'x', permissions: [], emailVerificado: true },
  })),
}));

type T = { tenantId: string; roleId: string; ctx: { tenantId: string; userId: string } };

describe.skipIf(skip)('#961 — reactivar o mesmo utilizador em simultâneo — DB efémera', () => {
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
    vi.clearAllMocks();
  });

  /** Tenant Básico (3 utilizadores) com um ADMIN activo. */
  async function novoTenant(rotulo: string): Promise<T> {
    seq += 1;
    const tenantId = `tenant-lp961-${rotulo}-${sufixo}-${seq}`;
    const userId = `user-lp961-${rotulo}-${sufixo}-${seq}`;
    const slug = `lp961-${rotulo}-${sufixo}-${seq}`;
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
        id: userId,
        tenantId,
        email: `${userId}@lp961.mz`,
        nome: 'Administrador',
        keycloakSub: `kc-${userId}`,
        roles: { create: [{ roleId: role.id }] },
      },
    });
    return { tenantId, roleId: role.id, ctx: { tenantId, userId } };
  }

  async function maisUtilizadores(t: T, n: number, ativo: boolean): Promise<string[]> {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      seq += 1;
      const id = `u-lp961-${sufixo}-${seq}`;
      await db.user.create({
        data: {
          id,
          tenantId: t.tenantId,
          email: `${id}@lp961.mz`,
          nome: `Colaborador ${seq}`,
          keycloakSub: `kc-${id}`,
          ativo,
          roles: { create: [{ roleId: t.roleId }] },
        },
      });
      ids.push(id);
    }
    return ids;
  }

  const reactivar = (t: T, id: string) => users.reactivarUtilizador(id, t.ctx);

  const ativos = (t: T) => db.user.count({ where: { tenantId: t.tenantId, ativo: true } });

  /** Último estado pedido ao Keycloak para a identidade `sub`. */
  function ultimoKeycloak(sub: string): boolean | undefined {
    let ultimo: boolean | undefined;
    for (const [s, activo] of kc.definirActivo.mock.calls as unknown as Array<[string, boolean]>) {
      if (s === sub) ultimo = activo;
    }
    return ultimo;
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

  /** Segura as linhas (FOR UPDATE) enquanto as concorrentes arrancam e ficam à espera; depois liberta. */
  async function comLinhasSeguras<R>(ids: string[], esperados: number, concorrentes: () => Promise<R>[]) {
    let corridas!: Promise<PromiseSettledResult<R>[]>;
    let vistos = 0;
    await db.$transaction(
      async (tx: any) => {
        for (const id of ids) await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`;
        corridas = Promise.allSettled(concorrentes());
        vistos = await esperarPorTranca(esperados);
      },
      { timeout: 30_000 },
    );
    expect(vistos, 'as concorrentes têm de ter chegado à tranca antes de libertar').toBeGreaterThanOrEqual(esperados);
    return corridas;
  }

  const codigo = (r: PromiseSettledResult<unknown>) =>
    r.status === 'rejected' ? ((r.reason as { code?: string }).code ?? String(r.reason)) : undefined;

  it('a: duas reactivações concorrentes do mesmo utilizador no limite → as duas passam, Keycloak ligado', async () => {
    const t = await novoTenant('mesmo');
    await maisUtilizadores(t, 1, true); // 2 activos; o Básico permite 3
    const [alvo] = await maisUtilizadores(t, 1, false);

    const r = await comLinhasSeguras([alvo], 2, () => [reactivar(t, alvo), reactivar(t, alvo)]);

    expect(r.map(codigo)).toEqual([undefined, undefined]);
    expect(await ativos(t)).toBe(3);
    const final = await db.user.findFirst({ where: { id: alvo, tenantId: t.tenantId } });
    expect(final.ativo).toBe(true);
    // Nenhuma das duas desligou a identidade que a outra deixou activa localmente.
    expect(ultimoKeycloak(final.keycloakSub)).toBe(true);
  });

  it('b: duas reactivações concorrentes de utilizadores diferentes com 1 lugar → só uma passa (#560)', async () => {
    const t = await novoTenant('outros');
    await maisUtilizadores(t, 1, true); // 2 activos
    const [a, b] = await maisUtilizadores(t, 2, false);

    const r = await comLinhasSeguras([a, b], 2, () => [reactivar(t, a), reactivar(t, b)]);

    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(r.map(codigo).filter(Boolean)).toEqual(['LIMITE_PLANO_UTILIZADORES']);
    expect(await ativos(t)).toBe(3);
    // Cada lado Keycloak acaba como o local.
    const finais = await db.user.findMany({ where: { id: { in: [a, b] } }, select: { keycloakSub: true, ativo: true } });
    for (const u of finais) expect(ultimoKeycloak(u.keycloakSub)).toBe(u.ativo);
  });
});
