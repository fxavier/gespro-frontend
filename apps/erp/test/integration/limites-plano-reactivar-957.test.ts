/**
 * Oráculo da issue #957 — reactivar o MESMO armazém duas vezes em simultâneo é idempotente.
 *
 * O defeito (achado do #933 / PR #951, sequela do #560): `actualizarLocalizacao` decidia
 * «passa a ocupar lugar» com a leitura de FORA da tx. Duas reactivações do mesmo armazém liam
 * as duas «inactivo»; a primeira ocupava o último lugar do plano e a segunda, ao contar dentro
 * da tranca do limite, via o lugar ocupado — pelo próprio armazém — e recusava com
 * `LIMITE_PLANO_ARMAZENS`. Nada ficava errado, mas a mensagem enganava.
 *
 * Contrato:
 *   a. Duas reactivações concorrentes do mesmo armazém, no limite do plano → as duas passam;
 *      o armazém fica activo e o tenant com exactamente 1 armazém activo.
 *   b. (guarda do #560) duas reactivações concorrentes de armazéns DIFERENTES com 1 lugar
 *      livre → continua a passar só uma; a outra recusa `LIMITE_PLANO_ARMAZENS`.
 *
 * Corrida determinista (molde `caixa-fecho-tranca-558`): a tx do teste tranca a(s) linha(s)
 * `Localizacao` com `FOR UPDATE`, lança as duas chamadas, espera em `pg_stat_activity` até
 * as ver à espera de tranca — logo já leram o armazém inactivo fora da tx — e só então liberta.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

type Ctx = { tenantId: string; userId: string };

describe.skipIf(skip)('#957 — reactivar o mesmo armazém em simultâneo — DB efémera', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let stock: any;

  const sufixo = Date.now();
  let seq = 0;

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ stockService: stock } = await import('@/server/services/inventario/stock.service'));
  });

  afterAll(async () => {
    if (db) await db.$disconnect();
  });

  /** Tenant Básico (1 armazém) — o limite é o que torna a recusa possível. */
  async function novoTenant(rotulo: string): Promise<Ctx> {
    seq += 1;
    const tenantId = `tenant-lp957-${rotulo}-${sufixo}-${seq}`;
    const slug = `lp957-${rotulo}-${sufixo}-${seq}`;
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
    return { tenantId, userId: `user-lp957-${sufixo}-${seq}` };
  }

  async function armazemInactivo(ctx: Ctx) {
    seq += 1;
    return db.localizacao.create({
      data: { tenantId: ctx.tenantId, codigo: `L957-${seq}`, nome: `Local ${seq}`, tipo: 'ARMAZEM', ativa: false },
    });
  }

  const reactivar = (ctx: Ctx, id: string) =>
    runCtx(ctx, () => stock.actualizarLocalizacao(id, { ativa: true }, ctx));

  const armazensActivos = (ctx: Ctx) =>
    db.localizacao.count({ where: { tenantId: ctx.tenantId, tipo: 'ARMAZEM', ativa: true, deletedAt: null } });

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
  async function comLinhasSeguras<T>(ids: string[], esperados: number, concorrentes: () => Promise<T>[]) {
    let corridas!: Promise<PromiseSettledResult<T>[]>;
    let vistos = 0;
    await db.$transaction(
      async (tx: any) => {
        for (const id of ids) await tx.$queryRaw`SELECT id FROM "Localizacao" WHERE id = ${id} FOR UPDATE`;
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

  it('a: duas reactivações concorrentes do mesmo armazém no limite → as duas passam, 1 activo', async () => {
    const ctx = await novoTenant('mesmo');
    const l = await armazemInactivo(ctx);

    const r = await comLinhasSeguras([l.id], 2, () => [reactivar(ctx, l.id), reactivar(ctx, l.id)]);

    expect(r.map(codigo)).toEqual([undefined, undefined]);
    expect(await armazensActivos(ctx)).toBe(1);
    const final = await db.localizacao.findFirst({ where: { id: l.id, tenantId: ctx.tenantId } });
    expect(final.ativa).toBe(true);
  });

  it('b: duas reactivações concorrentes de armazéns diferentes com 1 lugar → só uma passa (#560)', async () => {
    const ctx = await novoTenant('outros');
    const a = await armazemInactivo(ctx);
    const b = await armazemInactivo(ctx);

    const r = await comLinhasSeguras([a.id, b.id], 2, () => [reactivar(ctx, a.id), reactivar(ctx, b.id)]);

    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(r.map(codigo).filter(Boolean)).toEqual(['LIMITE_PLANO_ARMAZENS']);
    expect(await armazensActivos(ctx)).toBe(1);
  });
});
