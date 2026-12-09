/**
 * Oráculo — issue #749: o `AuditLog` é append-only NA BASE (migração `*_auditlog_append_only`).
 *
 *   B1 UPDATE, DELETE e TRUNCATE recusados — por SQL, pelo Prisma e em cascata.
 *   B2 a passagem vale só para DELETE, só para aquele tenant e só naquela transacção; não sobra na
 *      ligação devolvida ao pool.
 *   B3 o expurgo de um tenant com trilho apaga tudo o que é dele e nada do vizinho.
 *   B4 um `User` com trilho não se apaga.
 *
 * Uma ligação `pg` própria (e um pool de UMA ligação no B2) para saber em que sessão se está.
 * Requer Docker. Com `SKIP_INTEGRATION=true` tudo salta.
 * Escrito pelo VERIFICADOR; um agente de implementação que o altere é BLOCKER.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

const PASSAGEM = `SELECT set_config('gespro.apagar_trilho_do_tenant', $1, true)`;
const RECUSA = /AuditLog é append-only/;

describe.skipIf(skip)('AuditLog append-only na base (#749) — DB efémera', () => {
  let db: any;
  let umaLigacao: PrismaClient;
  let c: Client;
  let apagarTenantEmTx: (typeof import('@/server/provisioning/apagar-tenant'))['apagarTenantEmTx'];
  let seq = 0;
  let A = '';
  let B = '';
  let userA = '';
  const criados: string[] = [];

  async function tenantComTrilho(): Promise<{ id: string; user: string }> {
    seq += 1;
    const id = `tenant-ao-749-${Date.now()}-${seq}`;
    const user = `user-${id}`;
    await db.tenant.create({ data: { id, nome: id, slug: id, nuit: await nuitUnico(db) } });
    await db.user.create({ data: { id: user, tenantId: id, nome: id, email: `${id}@test.mz`, keycloakSub: `kc-${id}` } });
    await db.auditLog.createMany({
      data: [1, 2, 3].map((n) => ({ tenantId: id, userId: user, action: 'CREATE', entity: 'Teste', entityId: `${id}-${n}`, data: { n } })),
    });
    criados.push(id);
    return { id, user };
  }
  const trilho = (tenantId: string) => db.auditLog.findMany({ where: { tenantId }, orderBy: { entityId: 'asc' } });
  /** Corre na ligação `c`, dentro de uma tx, e devolve o erro (ou o número de linhas). Desfaz sempre. */
  async function tentar(passos: Array<[string, unknown[]?]>): Promise<string | number> {
    await c.query('BEGIN');
    try {
      let n = 0;
      for (const [sql, v] of passos) n = (await c.query(sql, v)).rowCount ?? 0;
      return n;
    } catch (e) {
      return (e as Error).message;
    } finally {
      await c.query('ROLLBACK');
    }
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ apagarTenantEmTx } = await import('@/server/provisioning/apagar-tenant'));
    umaLigacao = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.INTEGRATION_DB_URL!, max: 1 }) });
    c = new Client({ connectionString: process.env.INTEGRATION_DB_URL! });
    await c.connect();
  });

  beforeEach(async () => {
    ({ id: A, user: userA } = await tenantComTrilho());
    ({ id: B } = await tenantComTrilho());
  });

  afterAll(async () => {
    if (!db) return;
    for (const id of criados) await db.$transaction((tx: any) => apagarTenantEmTx(tx, id), { timeout: 30_000 });
    await umaLigacao.$disconnect();
    await c.end();
  });

  it('B1 sem passagem: UPDATE, DELETE e TRUNCATE recusados, e o trilho fica igual', async () => {
    const antes = await trilho(A);
    for (const [sql, v] of [
      [`UPDATE "AuditLog" SET ip = '1.1.1.1' WHERE "tenantId" = $1`, [A]],
      [`DELETE FROM "AuditLog" WHERE "tenantId" = $1`, [A]],
      ['TRUNCATE "AuditLog"'],
      ['TRUNCATE "User" CASCADE'],
    ] as Array<[string, unknown[]?]>) {
      expect(await tentar([[sql, v]]), sql).toMatch(RECUSA);
    }
    await expect(db.auditLog.update({ where: { id: antes[0].id }, data: { action: 'X' } })).rejects.toThrow(RECUSA);
    await expect(db.auditLog.updateMany({ where: { tenantId: A }, data: { action: 'X' } })).rejects.toThrow(RECUSA);
    await expect(db.auditLog.delete({ where: { id: antes[0].id } })).rejects.toThrow(RECUSA);
    await expect(db.auditLog.deleteMany({ where: { tenantId: A } })).rejects.toThrow(RECUSA);
    expect(await trilho(A)).toEqual(antes);
  });

  it('B2 com passagem: só DELETE, só do tenant dela', async () => {
    const doA = `DELETE FROM "AuditLog" WHERE "tenantId" = $1`;
    expect(await tentar([[PASSAGEM, [A]], [doA, [A]]]), 'o controlo: a passagem abre').toBe(3);
    expect(await tentar([[PASSAGEM, [A]], [doA, [B]]]), 'o vizinho').toMatch(RECUSA);
    expect(await tentar([[PASSAGEM, [A]], [`DELETE FROM "AuditLog" WHERE "tenantId" = ANY($1)`, [[A, B]]]]), 'os dois').toMatch(RECUSA);
    expect(await tentar([[PASSAGEM, [A]], [`UPDATE "AuditLog" SET ip = 'x' WHERE "tenantId" = $1`, [A]]]), 'UPDATE').toMatch(RECUSA);
    expect(await tentar([[PASSAGEM, [A]], ['TRUNCATE "AuditLog"']]), 'TRUNCATE').toMatch(RECUSA);
    for (const vazio of ['', '%', A.slice(0, -1)]) {
      expect(await tentar([[PASSAGEM, [vazio]], [doA, [A]]]), `passagem «${vazio}»`).toMatch(RECUSA);
    }
    expect(await trilho(A)).toHaveLength(3);
    expect(await trilho(B)).toHaveLength(3);
  });

  it.each(['COMMIT', 'ROLLBACK'])('B2 a passagem acaba com a transacção (%s): a mesma ligação volta a recusar', async (fim) => {
    await c.query('BEGIN');
    await c.query(PASSAGEM, [A]);
    await c.query(fim);
    expect(await tentar([[`DELETE FROM "AuditLog" WHERE "tenantId" = $1`, [A]]])).toMatch(RECUSA);
  });

  it('B2 depois do expurgo, a MESMA ligação do pool volta a recusar; e a passagem fecha ainda dentro da tx', async () => {
    const pid = async (x: any) => (await x.$queryRaw`SELECT pg_backend_pid() AS pid`)[0].pid;
    const aberta = (x: any) => x.$queryRaw`SELECT current_setting('gespro.apagar_trilho_do_tenant', true) AS v`;
    let pidTx: unknown;
    await umaLigacao.$transaction(
      async (tx) => {
        pidTx = await pid(tx);
        await apagarTenantEmTx(tx, A);
        expect((await aberta(tx))[0].v, 'fechada antes do commit').toBe('');
      },
      { timeout: 30_000 },
    );
    expect(await pid(umaLigacao)).toBe(pidTx);
    expect((await aberta(umaLigacao))[0].v || null).toBeNull();
    await expect(umaLigacao.auditLog.deleteMany({ where: { tenantId: B } })).rejects.toThrow(RECUSA);

    // Um expurgo que falha a meio também não a deixa aberta.
    await expect(
      umaLigacao.$transaction(
        async (tx) => {
          await apagarTenantEmTx(tx, B);
          throw new Error('falha depois de apagar');
        },
        { timeout: 30_000 },
      ),
    ).rejects.toThrow('falha depois de apagar');
    await expect(umaLigacao.auditLog.deleteMany({ where: { tenantId: B } })).rejects.toThrow(RECUSA);
    expect(await trilho(B)).toHaveLength(3);
  });

  it('B3 expurgo de um tenant com trilho: sai tudo o que é dele, conta o trilho, e o vizinho fica igual', async () => {
    const vizinho = await trilho(B);
    const apagadas = await db.$transaction((tx: any) => apagarTenantEmTx(tx, A), { timeout: 30_000 });
    expect(apagadas).toEqual({ AuditLog: 3, User: 1, Tenant: 1 });
    expect(await trilho(A)).toEqual([]);
    expect(await db.tenant.findUnique({ where: { id: A } })).toBeNull();
    expect(await trilho(B)).toEqual(vizinho);
  });

  it('B4 apagar um User com trilho falha e nada muda; sem trilho, apaga-se', async () => {
    const antes = await trilho(A);
    await expect(db.user.delete({ where: { id: userA } })).rejects.toThrow(RECUSA);
    expect(await tentar([[PASSAGEM, [A]], [`DELETE FROM "User" WHERE id = $1`, [userA]]]), 'nem com a passagem').toMatch(RECUSA);
    expect(await db.user.findUnique({ where: { id: userA } })).not.toBeNull();
    expect(await trilho(A)).toEqual(antes);

    const livre = await db.user.create({ data: { tenantId: A, nome: 'L', email: `livre-${A}@test.mz`, keycloakSub: `kc-livre-${A}` } });
    await expect(db.user.delete({ where: { id: livre.id } })).resolves.toMatchObject({ id: livre.id });
  });
});
