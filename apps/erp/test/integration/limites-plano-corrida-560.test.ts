/**
 * Oráculo da issue #560 — os limites do plano (ADR-0027, #98) não se contornam com pedidos
 * em paralelo.
 *
 * O defeito: `exigirLugarNoPlano` contava fora de qualquer transacção e o `create` vinha
 * depois, sem tranca. N pedidos simultâneos liam a mesma contagem e criavam todos.
 *
 * Contrato:
 *   A  N `criarLocalizacao(ARMAZEM)` (ou reactivações) concorrentes com 1 lugar livre →
 *      exactamente 1 passa; as outras recusam `LIMITE_PLANO_ARMAZENS`.
 *   U  N convites (ou reactivações, ou uma mistura) concorrentes com 1 lugar livre →
 *      exactamente 1 `User` activo a mais; os outros recusam `LIMITE_PLANO_UTILIZADORES`,
 *      e o lado Keycloak de cada recusa é compensado (identidade criada apagada;
 *      identidade reactivada volta a ficar desligada).
 *
 * Keycloak e sessão dobrados como em `limites-plano-98.test.ts`; o Keycloak dobrado demora
 * um pouco a responder, como o real. Para a corrida não depender da sorte, um gatilho de teste
 * atrasa cada escrita em `Localizacao`/`User` DOS TENANTS DESTE FICHEIRO: sem tranca, todas as
 * contagens acontecem antes do primeiro commit; com tranca, a contagem seguinte espera por ele.
 *
 * Requer: Docker em execução + @testcontainers/postgresql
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
  const pausa = () => new Promise((r) => setTimeout(r, 30));
  return {
    garantirUtilizador: vi.fn(async (input: { email: string }) => {
      n += 1;
      await pausa();
      return { sub: `kc-lp560-${n}-${Date.now()}-${input.email}`, criado: true };
    }),
    dispararEmailAccoes: vi.fn(async () => true),
    definirActivo: vi.fn(async () => {
      await pausa();
    }),
    definirPalavraPasse: vi.fn(async () => undefined),
    procurarPorEmail: vi.fn(async () => null),
    eliminarUtilizador: vi.fn(async () => undefined),
  };
});

vi.mock('@/server/auth/keycloak', () => ({
  ErroKeycloak: class ErroKeycloak extends Error {},
  ...kc,
}));

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({
    user: { id: 'caller', tenantId: 'x', permissions: [], emailVerificado: true },
  })),
}));

type T = { tenantId: string; userId: string; roleId: string; ctx: { tenantId: string; userId: string } };

const N = 5;

describe.skipIf(skip)('#560 — limites do plano sob concorrência — DB efémera', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let users: any;
  let stock: any;

  const sufixo = Date.now();
  let seq = 0;

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ userAdminService: users } = await import('@/server/services/plataforma/user-admin.service'));
    ({ stockService: stock } = await import('@/server/services/inventario/stock.service'));
    await db.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION lp560_escrita_lenta() RETURNS trigger AS $$
      BEGIN
        IF NEW."tenantId" LIKE 'tenant-lp560-%' THEN PERFORM pg_sleep(0.2); END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    for (const tabela of ['Localizacao', 'User']) {
      await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS lp560_lenta ON "${tabela}"`);
      await db.$executeRawUnsafe(
        `CREATE TRIGGER lp560_lenta BEFORE INSERT OR UPDATE ON "${tabela}" FOR EACH ROW EXECUTE FUNCTION lp560_escrita_lenta()`,
      );
    }
  });

  afterAll(async () => {
    if (!db) return;
    for (const tabela of ['Localizacao', 'User']) {
      await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS lp560_lenta ON "${tabela}"`);
    }
    await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS lp560_escrita_lenta()');
    await db.$disconnect();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  /** Tenant Básico (3 utilizadores, 1 armazém) com um ADMIN activo. */
  async function novoTenant(rotulo: string): Promise<T> {
    seq += 1;
    const tenantId = `tenant-lp560-${rotulo}-${sufixo}-${seq}`;
    const userId = `user-lp560-${rotulo}-${sufixo}-${seq}`;
    const slug = `lp560-${rotulo}-${sufixo}-${seq}`;
    await db.tenant.create({
      data: { id: tenantId, nome: `Tenant ${slug}`, slug, nuit: await nuitUnico(db) },
    });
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
        email: `${userId}@lp560.mz`,
        nome: 'Administrador',
        keycloakSub: `kc-${userId}`,
        roles: { create: [{ roleId: role.id }] },
      },
    });
    return { tenantId, userId, roleId: role.id, ctx: { tenantId, userId } };
  }

  async function maisUtilizadores(t: T, n: number, ativo = true): Promise<string[]> {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      seq += 1;
      const id = `u-lp560-${sufixo}-${seq}`;
      await db.user.create({
        data: {
          id,
          tenantId: t.tenantId,
          email: `${id}@lp560.mz`,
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

  function convite(t: T) {
    seq += 1;
    return {
      nome: `Novo ${seq}`,
      email: `novo-${sufixo}-${seq}@lp560.mz`,
      roleIds: [t.roleId],
      metodoAcesso: 'convite',
      ativo: true,
    };
  }

  function novaLoc(tipo = 'ARMAZEM') {
    seq += 1;
    return { codigo: `N${seq}`, nome: `Nova ${seq}`, tipo, ativa: true };
  }

  async function armazem(t: T, ativa: boolean) {
    seq += 1;
    return db.localizacao.create({
      data: { tenantId: t.tenantId, codigo: `L${seq}`, nome: `Local ${seq}`, tipo: 'ARMAZEM', ativa },
    });
  }

  const ativos = (t: T) => db.user.count({ where: { tenantId: t.tenantId, ativo: true } });
  const armazensActivos = (t: T) =>
    db.localizacao.count({ where: { tenantId: t.tenantId, tipo: 'ARMAZEM', ativa: true, deletedAt: null } });

  /** Corre as chamadas em paralelo e separa os desfechos. */
  async function emParalelo(chamadas: Array<() => Promise<unknown>>) {
    // Arranques espaçados de 5 ms: o `criarUtilizador` abre com `await import('@/lib/auth')`
    // (dobrado), e cinco desses imports no MESMO tick fazem o Vitest deixar quatro passar ao
    // next-auth real (ERR_MODULE_NOT_FOUND em `next/server`). 5 ms não tira a corrida: o Keycloak
    // dobrado demora 30 ms e cada escrita 200 ms, logo todas as contagens sem tranca continuam a
    // acontecer antes do primeiro commit.
    const r = await Promise.allSettled(
      chamadas.map((f, i) => new Promise((ok) => setTimeout(ok, i * 5)).then(f)),
    );
    const ok = r.filter((x) => x.status === 'fulfilled').length;
    const recusas = r.filter((x): x is PromiseRejectedResult => x.status === 'rejected').map((x) => x.reason);
    // Uma recusa que não é a do limite é um defeito do teste ou do ambiente: mostra-a inteira.
    for (const e of recusas) {
      if (!String((e as { code?: string })?.code).startsWith('LIMITE_PLANO_')) console.error('[#560] recusa inesperada', e);
    }
    const codigos = recusas.map((e) => (e as { code?: string })?.code ?? String(e));
    return { ok, codigos };
  }

  // ─── Armazéns ──────────────────────────────────────────────────────────────

  it(`A — ${N} criarLocalizacao(ARMAZEM) concorrentes com 1 lugar livre → exactamente 1`, async () => {
    const t = await novoTenant('a-criar');

    const { ok, codigos } = await emParalelo(
      Array.from({ length: N }, () => () => runCtx(t.ctx, () => stock.criarLocalizacao(novaLoc(), t.ctx))),
    );

    expect(ok).toBe(1);
    expect(codigos).toEqual(Array(N - 1).fill('LIMITE_PLANO_ARMAZENS'));
    expect(await armazensActivos(t)).toBe(1);
  });

  it(`A — ${N} reactivações de ARMAZEM concorrentes com 1 lugar livre → exactamente 1`, async () => {
    const t = await novoTenant('a-react');
    const inactivos = [];
    for (let i = 0; i < N; i++) inactivos.push(await armazem(t, false));

    const { ok, codigos } = await emParalelo(
      inactivos.map(
        (l) => () => runCtx(t.ctx, () => stock.actualizarLocalizacao(l.id, { ativa: true }, t.ctx)),
      ),
    );

    expect(ok).toBe(1);
    expect(codigos).toEqual(Array(N - 1).fill('LIMITE_PLANO_ARMAZENS'));
    expect(await armazensActivos(t)).toBe(1);
  });

  // ─── Utilizadores ──────────────────────────────────────────────────────────

  it(`U — ${N} convites concorrentes com 1 lugar livre → exactamente 1, e as identidades recusadas apagadas`, async () => {
    const t = await novoTenant('u-criar');
    await maisUtilizadores(t, 1); // 2 activos; o Básico permite 3

    const { ok, codigos } = await emParalelo(
      Array.from({ length: N }, () => () => users.criarUtilizador(convite(t), t.ctx)),
    );

    expect(ok).toBe(1);
    expect(codigos).toEqual(Array(N - 1).fill('LIMITE_PLANO_UTILIZADORES'));
    expect(await ativos(t)).toBe(3);
    expect(await db.user.count({ where: { tenantId: t.tenantId } })).toBe(3);
    // Cada recusa que já tinha criado a identidade apagou-a; a que passou ficou.
    const criadas = kc.garantirUtilizador.mock.calls.length;
    expect(kc.eliminarUtilizador).toHaveBeenCalledTimes(criadas - 1);
  });

  it(`U — ${N} reactivações concorrentes com 1 lugar livre → exactamente 1, e o Keycloak das recusadas volta a desligado`, async () => {
    const t = await novoTenant('u-react');
    await maisUtilizadores(t, 1); // 2 activos
    const inactivos = await maisUtilizadores(t, N, false);

    const { ok, codigos } = await emParalelo(
      inactivos.map((id) => () => users.actualizarUtilizador(id, { ativo: true }, t.ctx)),
    );

    expect(ok).toBe(1);
    expect(codigos).toEqual(Array(N - 1).fill('LIMITE_PLANO_UTILIZADORES'));
    expect(await ativos(t)).toBe(3);

    // Quem ficou inactivo localmente não pode ter ficado ligado no Keycloak.
    const ultimoPorSub = new Map<string, boolean>();
    for (const [sub, activo] of kc.definirActivo.mock.calls as unknown as Array<[string, boolean]>) {
      ultimoPorSub.set(sub, activo);
    }
    const finais = await db.user.findMany({ where: { id: { in: inactivos } }, select: { keycloakSub: true, ativo: true } });
    for (const u of finais) {
      if (!u.ativo && ultimoPorSub.has(u.keycloakSub)) expect(ultimoPorSub.get(u.keycloakSub)).toBe(false);
    }
  });

  it('U — convite e reactivação em simultâneo com 1 lugar livre → exactamente 1', async () => {
    const t = await novoTenant('u-misto');
    await maisUtilizadores(t, 1); // 2 activos
    const [inactivo] = await maisUtilizadores(t, 1, false);

    const { ok, codigos } = await emParalelo([
      () => users.criarUtilizador(convite(t), t.ctx),
      () => users.actualizarUtilizador(inactivo, { ativo: true }, t.ctx),
      () => users.criarUtilizador(convite(t), t.ctx),
    ]);

    expect(ok).toBe(1);
    expect(codigos).toEqual(Array(2).fill('LIMITE_PLANO_UTILIZADORES'));
    expect(await ativos(t)).toBe(3);
  });
});
