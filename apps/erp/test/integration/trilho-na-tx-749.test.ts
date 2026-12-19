/**
 * Oráculo — issue #749 (CMP-03): o `AuditLog` da `audit-extension` vai na transacção da escrita.
 *
 *   T1 por cada modelo que a extensão audita: rollback ⇒ 0 linhas; commit ⇒ exactamente 1 por escrita,
 *      com o `before` lido DENTRO da tx; escrita solta ⇒ 1 linha.
 *   T2 `requestId` e `keycloakSub` com sessão, nulos sem ela; `Colaborador` sem dados pessoais em claro.
 *   T3 uma falha do trilho desfaz a escrita, solta e em tx.
 *   T4 cada registo vai para a SUA tx: concorrentes no mesmo contexto, savepoint, escrita por fora.
 *   T5 o que o desvio pelo cliente cru não pode mudar: tenant, códigos de erro, pool.
 *
 * O `before`/`after` esperado é o valor que o teste escreveu, nunca o que o código calcula.
 * Requer Docker. Com `SKIP_INTEGRATION=true` tudo salta.
 * Escrito pelo VERIFICADOR; um agente de implementação que o altere é BLOCKER.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AUDIT_MODELS, AUDITORIA_EXPLICITA } from '@/server/db/audit-extension';
import { colunas, dadosMinimos, valorPara, type Coluna, type Linha } from './helpers/linha-minima';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

const h = vi.hoisted(() => ({ sessao: null as unknown }));
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => h.sessao) }));
vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
  unstable_cache: (fn: unknown) => fn,
}));

/**
 * Append-only na base (#838): o ciclo genérico abaixo (update livre repetido, delete) é recusado pelo
 * trigger por desenho. O trilho na tx da sua escrita legítima (create; preencher uma coluna NULL uma vez)
 * prova-se em `evidencia-fecho-838.test.ts`.
 */
const APPEND_ONLY_NA_BASE = new Set(['EncerramentoExercicio']);
/** Os outros de `AUDIT_MODELS` são os de auditoria explícita: a extensão ignora-os (#708, #737). */
const MODELOS = [...AUDIT_MODELS].filter((m) => !AUDITORIA_EXPLICITA.has(m) && !APPEND_ONLY_NA_BASE.has(m)).sort();

const FALHA = new Error('rollback pedido pelo teste');

describe.skipIf(skip)('Trilho na transacção da escrita (#749) — DB efémera', () => {
  let db: any;
  let prisma: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let runReq: (typeof import('@/server/observability/context'))['runWithRequestContext'];

  const TS = Date.now();
  const TENANT = `tenant-trilho-749-${TS}`;
  const OUTRO = `tenant-trilho-749-b-${TS}`;
  const USER = `user-trilho-749-${TS}`;
  const USER_2 = `user2-trilho-749-${TS}`;
  const SUB = `kc-${USER}`;

  /** Um contexto NOVO por chamada, como um pedido: a cache do autor vive nele. */
  const noTenant = <T,>(fn: () => Promise<T>, userId: string | undefined = USER): Promise<T> =>
    runCtx({ tenantId: TENANT, userId }, fn);
  const trilho = (entityId: string): Promise<any[]> =>
    db.auditLog.findMany({ where: { entityId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const del = (cliente: any, modelo: string) => cliente[modelo.charAt(0).toLowerCase() + modelo.slice(1)];
  const diario = (tenantId = TENANT): Promise<any> =>
    dadosMinimos(db, 'Diario', tenantId).then((data) => db.diario.create({ data }));

  beforeAll(async () => {
    ({ prismaBase: db, prisma } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ runWithRequestContext: runReq } = await import('@/server/observability/context'));
    for (const id of [TENANT, OUTRO]) {
      await db.tenant.create({ data: { id, nome: id, slug: id, nuit: await nuitUnico(db) } });
    }
    for (const id of [USER, USER_2]) {
      await db.user.create({ data: { id, tenantId: TENANT, nome: id, email: `${id}@test.mz`, keycloakSub: `kc-${id}` } });
    }
    // T3: o trilho destas entidades falha à escrita.
    await db.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION falha_trilho_749() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'falha injectada no trilho (#749)'; END $$`);
    await db.$executeRawUnsafe(`
      CREATE TRIGGER falha_trilho_749 BEFORE INSERT ON "AuditLog"
      FOR EACH ROW WHEN (NEW."entityId" LIKE 'falha-749-%') EXECUTE FUNCTION falha_trilho_749()`);
  });

  afterAll(async () => {
    if (!db) return;
    await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS falha_trilho_749 ON "AuditLog"');
    await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS falha_trilho_749()');
    const { apagarTenantEmTx } = await import('@/server/provisioning/apagar-tenant');
    for (const id of [TENANT, OUTRO]) await db.$transaction((tx: any) => apagarTenantEmTx(tx, id), { timeout: 30_000 });
  });

  // ── T1 ─────────────────────────────────────────────────────────────────────

  it('T1 a lista de modelos não está vazia e inclui stock, contabilidade e RH', () => {
    expect(MODELOS.length).toBeGreaterThan(25);
    expect(MODELOS).toEqual(expect.arrayContaining(['SaldoStock', 'MovimentoStock', 'Lancamento', 'Colaborador', 'Tenant']));
    // #838: só sai do ciclo genérico o que a base guarda como append-only, e continua auditado.
    for (const m of APPEND_ONLY_NA_BASE) expect(AUDIT_MODELS.has(m), m).toBe(true);
  });

  describe.each(MODELOS)('T1 %s', (modelo) => {
    let dados: Linha;
    let id: string;
    /** Coluna livre (sem FK, nem chave, nem dado redigido) para ver o antes e o depois. */
    let col: Coluna;
    const v: unknown[] = [];
    const jsonDe = (x: unknown) => (x instanceof Date ? x.toISOString() : x);
    const campo = (x: any) => (x === null ? null : x[col.nome]);

    beforeAll(async () => {
      dados = await dadosMinimos(db, modelo, TENANT);
      if (modelo === 'Tenant') dados.nuit = await nuitUnico(db);
      id = dados.id as string;
      const livres = (await colunas(db, modelo)).filter(
        (c) =>
          !c.mae &&
          !c.enumerado &&
          !/^(id|tenantId|createdAt|updatedAt|deletedAt)$|Id$|nuit|nib|iban|numeroConta|salario|subsidio|email|telefone|documento|saldoReservado/i.test(c.nome) &&
          ['text', 'numeric', 'int4', 'timestamp', 'bool'].includes(c.udt),
      );
      // As configurações conta↔chave só têm chaves e datas: para essas serve o `createdAt`.
      col =
        ['text', 'int4', 'numeric', 'timestamp', 'bool'].flatMap((t) => livres.filter((c) => c.udt === t))[0] ??
        (await colunas(db, modelo)).find((c) => c.nome === 'createdAt');
      expect(col, `${modelo}: sem coluna livre para alterar`).toBeDefined();
      const novo = (i: number) => (col.udt === 'numeric' ? String(i + 1) : col.udt === 'bool' ? i % 2 === 0 : valorPara(col));
      v.push(...[0, 1, 2, 3].map(novo));
      dados[col.nome] = v[0];
    });

    const existe = () => del(db, modelo).findUnique({ where: { id } });

    it('rollback: create, update e delete não deixam trilho nem escrita; commit e escrita solta deixam 1 cada', async () => {
      // create + rollback
      await expect(
        noTenant(() =>
          prisma.$transaction(async (tx: any) => {
            await del(tx, modelo).create({ data: dados });
            expect(await tx.auditLog.count({ where: { entityId: id } }), 'o trilho está na tx').toBe(1);
            throw FALHA;
          }),
        ),
      ).rejects.toBe(FALHA);
      expect(await existe()).toBeNull();
      expect(await trilho(id)).toEqual([]);

      // create + update na MESMA tx, com commit: o `before` do update é o que a tx escreveu
      await noTenant(() =>
        prisma.$transaction(async (tx: any) => {
          await del(tx, modelo).create({ data: dados });
          await del(tx, modelo).update({ where: { id }, data: { [col.nome]: v[1] } });
        }),
      );
      let t = await trilho(id);
      expect(t.map((r) => r.action).sort()).toEqual(['CREATE', 'UPDATE']);
      for (const r of t) expect(r).toMatchObject({ tenantId: TENANT, userId: USER, keycloakSub: SUB, entity: modelo });
      const criar = t.find((r) => r.action === 'CREATE');
      const editar = t.find((r) => r.action === 'UPDATE');
      expect([criar.data.before, campo(criar.data.after)]).toEqual([null, jsonDe(v[0])]);
      expect([campo(editar.data.before), campo(editar.data.after)]).toEqual([jsonDe(v[0]), jsonDe(v[1])]);

      // update e delete + rollback
      for (const op of ['update', 'delete'] as const) {
        await expect(
          noTenant(() =>
            prisma.$transaction(async (tx: any) => {
              await del(tx, modelo)[op]({ where: { id }, ...(op === 'update' ? { data: { [col.nome]: v[2] } } : {}) });
              expect(await tx.auditLog.count({ where: { entityId: id } }), `${op}: o trilho está na tx`).toBe(3);
              throw FALHA;
            }),
          ),
        ).rejects.toBe(FALHA);
        expect(jsonDe(campo(JSON.parse(JSON.stringify(await existe()))))).toEqual(jsonDe(v[1]));
        expect(await trilho(id), `${op} revertido`).toHaveLength(2);
      }

      // escritas soltas: 1 linha cada, já gravada quando a promessa resolve
      const antes = new Set(t.map((r) => r.id));
      await noTenant(() => del(prisma, modelo).update({ where: { id }, data: { [col.nome]: v[2] } }));
      t = (await trilho(id)).filter((r) => !antes.has(r.id));
      expect(t.map((r) => [r.action, campo(r.data.before), campo(r.data.after)])).toEqual([
        ['UPDATE', jsonDe(v[1]), jsonDe(v[2])],
      ]);
      antes.add(t[0].id);

      await noTenant(() => del(prisma, modelo).delete({ where: { id } }));
      t = (await trilho(id)).filter((r) => !antes.has(r.id));
      expect(t.map((r) => [r.action, campo(r.data.before), r.data.after])).toEqual([['DELETE', jsonDe(v[2]), null]]);
      antes.add(t[0].id);
      expect(await existe()).toBeNull();

      await noTenant(() => del(prisma, modelo).create({ data: dados }));
      t = (await trilho(id)).filter((r) => !antes.has(r.id));
      expect(t.map((r) => [r.action, r.data.before, campo(r.data.after)])).toEqual([['CREATE', null, jsonDe(v[0])]]);

      // `Permission` é global: não a deixar no catálogo dos outros ficheiros.
      if (!('tenantId' in dados)) await del(db, modelo).delete({ where: { id } });
    });
  });

  // ── T2 ─────────────────────────────────────────────────────────────────────

  describe('T2 correlação e redacção', () => {
    it('por uma Server Action com sessão: requestId do pedido, userId e keycloakSub — solta e em tx', async () => {
      const { createSafeAction } = await import('@/server/safe-action');
      const { getRequestContext } = await import('@/server/observability/context');
      const a = await diario();
      const b = await diario();
      let pedido: string | undefined;
      const accao = createSafeAction({
        permission: 'contabilidade:escrita',
        handler: async () => {
          pedido = getRequestContext()?.requestId;
          await prisma.diario.update({ where: { id: a.id }, data: { nome: 'solta' } });
          await prisma.$transaction((tx: any) => tx.diario.update({ where: { id: b.id }, data: { nome: 'em tx' } }));
        },
      });
      h.sessao = { user: { id: USER, tenantId: TENANT, permissions: ['contabilidade:escrita'], acesso: 'aberto' } };
      const r = await accao(undefined as never);
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(pedido).toMatch(/^[0-9a-f-]{36}$/);
      for (const { id } of [a, b]) {
        const t = await trilho(id);
        expect(t).toHaveLength(1);
        expect(t[0]).toMatchObject({ requestId: pedido, userId: USER, keycloakSub: SUB, tenantId: TENANT });
      }
    });

    it.each([
      ['sem utilizador', undefined],
      ['com um userId técnico que não é User', 'cron'],
    ])('%s e sem pedido: os três nulos, e o registo existe', async (_n, userId) => {
      const { id } = await diario();
      await runCtx({ tenantId: TENANT, userId }, () => prisma.diario.update({ where: { id }, data: { nome: 'x' } }));
      const t = await trilho(id);
      expect(t).toHaveLength(1);
      expect(t[0]).toMatchObject({ requestId: null, userId: null, keycloakSub: null, tenantId: TENANT });
    });

    it('um utilizador de OUTRO tenant não fica como autor', async () => {
      const { id } = await diario(OUTRO);
      await runCtx({ tenantId: OUTRO, userId: USER }, () => prisma.diario.update({ where: { id }, data: { nome: 'x' } }));
      expect(await trilho(id)).toMatchObject([{ tenantId: OUTRO, userId: null, keycloakSub: null }]);
    });

    it('um utilizador arquivado continua a ser o autor do acto', async () => {
      const u = await db.user.create({
        data: { tenantId: TENANT, nome: 'Arq', email: `arq-${TS}@test.mz`, keycloakSub: `kc-arq-${TS}`, deletedAt: new Date() },
      });
      const [solta, emTx] = [await diario(), await diario()];
      await noTenant(() => prisma.diario.update({ where: { id: solta.id }, data: { nome: 'x' } }), u.id);
      await noTenant(() => prisma.$transaction((tx: any) => tx.diario.update({ where: { id: emTx.id }, data: { nome: 'x' } })), u.id);
      for (const { id } of [solta, emTx]) {
        expect(await trilho(id)).toMatchObject([{ userId: u.id, keycloakSub: `kc-arq-${TS}` }]);
      }
    });

    it('dois pedidos com autores diferentes não trocam de autor, mesmo em paralelo', async () => {
      const ds = await Promise.all(Array.from({ length: 10 }, () => diario()));
      await Promise.all(
        ds.map(({ id }, i) =>
          runReq({ requestId: `req-${i}` }, () =>
            noTenant(() => prisma.diario.update({ where: { id }, data: { nome: `n${i}` } }), i % 2 ? USER : USER_2),
          ),
        ),
      );
      for (const [i, { id }] of ds.entries()) {
        const u = i % 2 ? USER : USER_2;
        expect(await trilho(id)).toMatchObject([{ userId: u, keycloakSub: `kc-${u}`, requestId: `req-${i}` }]);
      }
    });

    it('Colaborador: NIB, BI, NUIT, NISS e salário nunca em claro — create, update e delete, solta e em tx', async () => {
      const segredos = {
        bancoNib: '000812345678901234567',
        bancoTitular: `Titular 749 ${TS}`,
        bi: `110100749${String(TS).slice(-3)}B`,
        nuit: '123749123',
        niss: `NISS-749-${TS}`,
        salarioBase: '61749.57',
      };
      const base: Linha = { ...(await dadosMinimos(db, 'Colaborador', TENANT)), ...segredos };
      const id = base.id as string;

      await noTenant(() => prisma.colaborador.create({ data: base }));
      await noTenant(() => prisma.$transaction((tx: any) => tx.colaborador.update({ where: { id }, data: { bancoNib: '000899999999901234567' } })));
      await noTenant(() => prisma.colaborador.update({ where: { id }, data: { bancoNib: segredos.bancoNib } }));
      await noTenant(() => prisma.$transaction((tx: any) => tx.colaborador.delete({ where: { id } })));

      const t = await trilho(id);
      expect(t).toHaveLength(4);
      const texto = JSON.stringify(t);
      for (const s of [...Object.values(segredos), '000899999999901234567']) expect(texto).not.toContain(s);
    });
  });

  // ── T3 ─────────────────────────────────────────────────────────────────────

  describe('T3 o trilho falha ⇒ a escrita não fica', () => {
    const correr = {
      solta: (fn: (c: any) => Promise<unknown>) => noTenant(() => fn(prisma)),
      'em tx': (fn: (c: any) => Promise<unknown>) => noTenant(() => prisma.$transaction((tx: any) => fn(tx))),
    };
    it.each(['solta', 'em tx'] as const)('%s: create, update e delete', async (modo) => {
      const dados = { ...(await dadosMinimos(db, 'Diario', TENANT)), id: `falha-749-${randomUUID()}`, nome: 'original' };
      const where = { id: dados.id };
      const ler = () => db.diario.findUnique({ where });

      await expect(correr[modo]((c) => c.diario.create({ data: dados }))).rejects.toThrow(/falha injectada no trilho/);
      expect(await ler()).toBeNull();

      await db.diario.create({ data: dados });
      await expect(correr[modo]((c) => c.diario.update({ where, data: { nome: 'novo' } }))).rejects.toThrow(/falha injectada/);
      expect((await ler()).nome).toBe('original');
      await expect(correr[modo]((c) => c.diario.delete({ where }))).rejects.toThrow(/falha injectada/);
      expect((await ler()).nome).toBe('original');
      expect(await trilho(dados.id)).toEqual([]);
    });
  });

  // ── T4 ─────────────────────────────────────────────────────────────────────

  describe('T4 cada registo vai para a sua transacção', () => {
    it('8 transacções abertas ao mesmo tempo no MESMO contexto, metade revertida: só as outras deixam trilho', async () => {
      const ds = await Promise.all(Array.from({ length: 8 }, () => diario()));
      let abertas = 0;
      let todas!: () => void;
      const barreira = new Promise<void>((r) => (todas = r));
      const rs = await noTenant(() =>
        Promise.allSettled(
          ds.map(({ id }, i) =>
            prisma.$transaction(async (tx: any) => {
              if (++abertas === ds.length) todas();
              await barreira;
              await tx.diario.update({ where: { id }, data: { nome: `a${i}` } });
              await tx.diario.update({ where: { id }, data: { nome: `b${i}` } });
              if (i % 2) throw FALHA;
            }),
          ),
        ),
      );
      expect(rs.map((r) => r.status)).toEqual(ds.map((_, i) => (i % 2 ? 'rejected' : 'fulfilled')));
      for (const [i, { id }] of ds.entries()) {
        const t = await trilho(id);
        expect(t.map((r) => r.data.after.nome).sort()).toEqual(i % 2 ? [] : [`a${i}`, `b${i}`]);
      }
    });

    it('SAVEPOINT revertido leva o seu trilho; o resto da tx fica', async () => {
      const [a, b] = [await diario(), await diario()];
      await noTenant(() =>
        prisma.$transaction(async (tx: any) => {
          await tx.diario.update({ where: { id: a.id }, data: { nome: 'fica' } });
          await tx.$executeRawUnsafe('SAVEPOINT s749');
          await tx.diario.update({ where: { id: b.id }, data: { nome: 'sai' } });
          await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT s749');
        }),
      );
      expect(await trilho(a.id)).toHaveLength(1);
      expect(await trilho(b.id)).toHaveLength(0);
      expect((await db.diario.findUnique({ where: { id: b.id } })).nome).toBe(b.nome);
    });

    it('transacção aberta dentro de outra: a interior commita e a exterior reverte, cada trilho com a sua escrita', async () => {
      const [fora, dentro] = [await diario(), await diario()];
      await expect(
        noTenant(() =>
          prisma.$transaction(async (tx: any) => {
            await tx.diario.update({ where: { id: fora.id }, data: { nome: 'fora' } });
            await prisma.$transaction((tx2: any) => tx2.diario.update({ where: { id: dentro.id }, data: { nome: 'dentro' } }));
            await tx.diario.update({ where: { id: fora.id }, data: { nome: 'fora 2' } });
            throw FALHA;
          }),
        ),
      ).rejects.toBe(FALHA);
      expect(await trilho(fora.id)).toHaveLength(0);
      expect(await trilho(dentro.id)).toHaveLength(1);
      expect((await db.diario.findUnique({ where: { id: dentro.id } })).nome).toBe('dentro');
    });

    it('`tx.$transaction` (savepoint do Prisma): o interior revertido não deixa trilho, o exterior sim', async () => {
      const [fora, dentro] = [await diario(), await diario()];
      await noTenant(() =>
        prisma.$transaction(async (tx: any) => {
          await tx.diario.update({ where: { id: fora.id }, data: { nome: 'fora' } });
          await expect(
            tx.$transaction(async (tx2: any) => {
              await tx2.diario.update({ where: { id: dentro.id }, data: { nome: 'dentro' } });
              throw FALHA;
            }),
          ).rejects.toBe(FALHA);
        }),
      );
      expect(await trilho(fora.id)).toHaveLength(1);
      expect(await trilho(dentro.id)).toHaveLength(0);
      expect((await db.diario.findUnique({ where: { id: dentro.id } })).nome).toBe(dentro.nome);
    });

    it('escrita com `prisma` (não `tx`) dentro do callback: escrita e trilho ficam juntos, fora da tx revertida', async () => {
      const { id } = await diario();
      await expect(
        noTenant(() =>
          prisma.$transaction(async () => {
            await prisma.diario.update({ where: { id }, data: { nome: 'por fora' } });
            throw FALHA;
          }),
        ),
      ).rejects.toBe(FALHA);
      expect((await db.diario.findUnique({ where: { id } })).nome).toBe('por fora');
      expect(await trilho(id)).toHaveLength(1);
    });

    it('a forma de lista é recusada e nada é escrito', async () => {
      const { id, nome } = await diario();
      await expect(
        noTenant(async () => prisma.$transaction([prisma.diario.update({ where: { id }, data: { nome: 'lista' } })])),
      ).rejects.toThrow(/forma de callback/);
      expect((await db.diario.findUnique({ where: { id } })).nome).toBe(nome);
      expect(await trilho(id)).toEqual([]);
    });

    it('as opções chegam à transacção: isolamento e timeout', async () => {
      const nivel = await noTenant(() =>
        prisma.$transaction((tx: any) => tx.$queryRawUnsafe('SHOW transaction_isolation'), { isolationLevel: 'Serializable' }),
      );
      expect(nivel).toEqual([{ transaction_isolation: 'serializable' }]);
      await expect(
        noTenant(() => prisma.$transaction((tx: any) => tx.$executeRawUnsafe('SELECT pg_sleep(1)').then(() => tx.diario.count()), { timeout: 200 })),
      ).rejects.toMatchObject({ code: 'P2028' });
    });
  });

  // ── T5 ─────────────────────────────────────────────────────────────────────

  describe('T5 a escrita solta pelo cliente cru não muda o contrato', () => {
    it('create com o tenantId de outro tenant nos dados: grava no do contexto', async () => {
      const dados: Linha = { ...(await dadosMinimos(db, 'Diario', TENANT)), tenantId: OUTRO };
      await noTenant(() => prisma.diario.create({ data: dados }));
      expect((await db.diario.findUnique({ where: { id: dados.id } })).tenantId).toBe(TENANT);
    });

    it('sem contexto de tenant: recusada, como antes', async () => {
      const { id } = await diario();
      await expect(prisma.diario.update({ where: { id }, data: { nome: 'x' } })).rejects.toMatchObject({ code: 'SEM_CONTEXTO_TENANT' });
    });

    it.each(['update', 'delete'] as const)('%s com { id, tenantId } de outro tenant: P2025, nada muda, sem trilho', async (op) => {
      const alheio = await diario(OUTRO);
      const args = { where: { id: alheio.id, tenantId: TENANT }, ...(op === 'update' ? { data: { nome: 'roubo' } } : {}) };
      await expect(noTenant(() => prisma.diario[op](args))).rejects.toMatchObject({ code: 'P2025' });
      await expect(noTenant(() => prisma.$transaction((tx: any) => tx.diario[op](args)))).rejects.toMatchObject({ code: 'P2025' });
      expect(await db.diario.findUnique({ where: { id: alheio.id } })).toEqual(alheio);
      expect(await trilho(alheio.id)).toEqual([]);
    });

    it('soft delete: um Colaborador arquivado não aparece no findFirst, e o update por id passa e deixa trilho', async () => {
      // #834 / ADR-0056: `nome` do Colaborador é redigido no trilho; usa-se `localizacao` (não pessoal).
      const dados = { ...(await dadosMinimos(db, 'Colaborador', TENANT)), deletedAt: new Date(), localizacao: 'arquivado' };
      const { id } = await db.colaborador.create({ data: dados });
      expect(await noTenant(() => prisma.colaborador.findFirst({ where: { id } }))).toBeNull();
      await noTenant(() => prisma.colaborador.update({ where: { id }, data: { localizacao: 'solta' } }));
      await noTenant(() => prisma.$transaction((tx: any) => tx.colaborador.update({ where: { id }, data: { localizacao: 'em tx' } })));
      expect((await trilho(id)).map((r) => [r.data.before.localizacao, r.data.after.localizacao])).toEqual([
        ['arquivado', 'solta'],
        ['solta', 'em tx'],
      ]);
    });

    it('P2002, P2003 e P2025 chegam iguais aos do cliente cru (classe, código e meta)', async () => {
      const { Prisma } = await import('@prisma/client');
      const a = await diario();
      const lancamento = { ...(await dadosMinimos(db, 'Lancamento', TENANT)), diarioId: 'nao-existe' };
      const casos: Array<[string, (c: any) => Promise<unknown>]> = [
        ['P2002', (c) => c.diario.create({ data: { ...a } })],
        // gate-periodo: excepção — escrita que TEM de falhar na FK (P2003): prova o mapeamento do erro, nada fica gravado.
        ['P2003', (c) => c.lancamento.create({ data: { ...lancamento } })],
        ['P2025', (c) => c.diario.update({ where: { id: 'nao-existe' }, data: { nome: 'x' } })],
        ['P2025', (c) => c.diario.delete({ where: { id: 'nao-existe' } })],
      ];
      const erro = (p: Promise<unknown>): Promise<any> => p.then(() => null, (e) => e);
      for (const [codigo, fn] of casos) {
        const cru = await erro(fn(db));
        expect(cru.code).toBe(codigo);
        for (const e of [await erro(noTenant(() => fn(prisma))), await erro(noTenant(() => prisma.$transaction((tx: any) => fn(tx))))]) {
          expect(e).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
          expect([e.code, JSON.stringify(e.meta)]).toEqual([codigo, JSON.stringify(cru.meta)]);
        }
      }
    });

    it('100 escritas soltas em paralelo com 10 ligações: todas gravadas, 1 trilho cada', async () => {
      const ds = await Promise.all(Array.from({ length: 100 }, () => dadosMinimos(db, 'Diario', TENANT)));
      const rs = await noTenant(() => Promise.allSettled(ds.map((data) => prisma.diario.create({ data }))));
      expect(rs.filter((r) => r.status === 'rejected')).toEqual([]);
      expect(await db.auditLog.count({ where: { entityId: { in: ds.map((d) => d.id) } } })).toBe(100);
    });
  });
});
