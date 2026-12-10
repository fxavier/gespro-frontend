/**
 * Oráculo — issue #756 (PERF-09): pesquisa por substring no histórico de stock.
 *
 * A correcção troca o filtro por relação (`produto: { nome/sku contains }`, um ILIKE por JOIN sobre
 * cada movimento) por duas fases: os ids dos produtos do tenant cujo nome/SKU contém o termo
 * (índices trigram em `Produto.nome`/`sku`) e, no histórico, `produtoId IN (…)`; o `q` procura ainda
 * no `motivo` (índice trigram em `MovimentoStock.motivo`).
 *
 * Contrato (a semântica ANTIGA é a referência — este ficheiro passa contra o `stock.service` do
 * `main` anterior ao #756 em tudo o que não é forma do SQL nem índice):
 *   - `search`: nome OU SKU do produto, sem distinguir maiúsculas, por substring;
 *   - `q`: nome OU SKU do produto OU motivo do movimento; um `q` sem produto que case continua a
 *     devolver os movimentos cujo motivo casa;
 *   - um produto apagado (soft delete) continua a ter os seus movimentos encontrados — o filtro por
 *     relação antigo não olhava para `deletedAt`;
 *   - isolamento: um produto homónimo de outro tenant nunca traz movimentos, nem entra na lista `IN`;
 *   - combina (E) com localização (que ocupa o `OR` de topo), tipo (incl. o grupo `TRANSFERENCIA`),
 *     datas e paginação — a ordem global (createdAt DESC, id DESC) mantém-se.
 * O oráculo de equivalência é SQL escrito à mão (JOIN + ILIKE, sem `deletedAt`), não o serviço.
 *
 * Migração: os quatro índices GIN `gin_trgm_ops` existem e são válidos (`indisvalid`) depois do
 * `migrate deploy`, e o `migrate diff` contra a base migrada é vazio (schema e migração concordam).
 *
 * Plano (critério de aceitação do #756: EXPLAIN da pesquisa de movimentos < 100 ms em volume): num
 * tenant com 5 000 produtos e 200 000 movimentos gerados por SQL, as queries que o serviço REAL envia
 * (apanhadas pelo log do cliente Prisma) re-executam-se com EXPLAIN (ANALYZE). Afirma-se só a forma
 * do plano (índices trigram usados); os tempos ficam no log (`--reporter=default`), nunca asserção.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo verificador do #756; um agente de implementação que o altere é BLOCKER.
 */

import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

interface QueryLog {
  query: string;
  params: string;
}

const INDICES = [
  ['Produto', 'Produto_nome_trgm_idx', 'nome'],
  ['Produto', 'Produto_sku_trgm_idx', 'sku'],
  ['Produto', 'Produto_codigoBarras_trgm_idx', 'codigoBarras'],
  ['MovimentoStock', 'MovimentoStock_motivo_trgm_idx', 'motivo'],
] as const;

describe.skipIf(skip)('Pesquisa no histórico de stock (#756) — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let stock: any;
  let pool: Pool;
  const capturadas: QueryLog[] = [];

  const sufixo = Date.now();
  const TENANT = `tenant-pesq-756-${sufixo}`;
  const OUTRO = `tenant-pesq-756-b-${sufixo}`;
  const VOLUME = `tenant-pesq-756-v-${sufixo}`;
  const USER = `cuser756${sufixo}a`;
  const ctx = { tenantId: TENANT, userId: USER };

  let locA: string;
  let locB: string;
  const p = { par: '', cim: '', tin: '', buc: '' };
  const o = { par: '', tin: '' };
  const movOutro: string[] = [];
  const movTenant: string[] = [];
  let t0: number;

  beforeAll(async () => {
    // Cliente com log de queries instalado ANTES do `client.ts` (molde: paginacao-712).
    const { PrismaClient } = await import('@prisma/client');
    const { PrismaPg } = await import('@prisma/adapter-pg');
    const base = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
      log: [{ emit: 'event', level: 'query' }],
    });
    (base as any).$on('query', (e: QueryLog) => capturadas.push({ query: e.query, params: e.params }));
    (globalThis as any).prismaBase = base;

    ({ prismaBase: db } = await import('@/server/db/client'));
    expect(db).toBe(base);
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    stock = (await import('@/server/services/inventario/stock.service')).stockService;
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });

    for (const [id, tag] of [[TENANT, 'a'], [OUTRO, 'b'], [VOLUME, 'v']] as const) {
      await db.tenant.create({
        data: { id, nome: `Tenant pesq #756 ${tag}`, slug: `pesq-756-${tag}-${sufixo}`, nuit: await nuitUnico(db) },
      });
    }
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `pesq-756-${sufixo}@test.mz`, nome: 'Verificador', keycloakSub: `kc-pesq-756-${sufixo}` },
    });

    const loc = async (tenantId: string, tag: string) =>
      (await db.localizacao.create({
        data: { tenantId, codigo: `LOC-756-${tag}-${sufixo}`, nome: `Armazém ${tag}`, tipo: 'ARMAZEM', ativa: true },
      })).id as string;
    locA = await loc(TENANT, 'A');
    locB = await loc(TENANT, 'B');
    const locX = await loc(OUTRO, 'X');

    const produto = async (tenantId: string, sku: string, nome: string, deletedAt?: Date) => {
      const cat = await db.categoriaProduto.upsert({
        where: { tenantId_nome: { tenantId, nome: 'Mercadorias' } },
        update: {},
        create: { tenantId, nome: 'Mercadorias' },
      });
      return (await db.produto.create({
        data: {
          tenantId, sku, nome, categoriaId: cat.id, unidadeMedida: 'UN',
          precoVenda: '10.00', precoCompra: '5.00', margemLucro: '1', taxaIva: '0.16', deletedAt,
        },
      })).id as string;
    };
    p.par = await produto(TENANT, `PAR-${sufixo}`, 'Parafuso Sextavado');
    p.cim = await produto(TENANT, `CIM-${sufixo}`, 'Cimento 50kg');
    p.tin = await produto(TENANT, `TIN-${sufixo}`, 'Tinta Velha', new Date(Date.UTC(2026, 5, 1)));
    p.buc = await produto(TENANT, `BUC-XQ7-${sufixo}`, 'Bucha Plástica');
    o.par = await produto(OUTRO, `PAR-${sufixo}`, 'Parafuso Sextavado');
    o.tin = await produto(OUTRO, `TIN-${sufixo}`, 'Tinta Velha');

    // 60 movimentos com instantes únicos (1 h de intervalo): produtos, tipos, localizações e
    // motivos em ciclos de comprimentos diferentes — todas as combinações aparecem.
    t0 = Date.UTC(2026, 2, 1, 8, 0, 0);
    const produtos = [p.par, p.cim, p.tin, p.buc];
    const tipos = ['ENTRADA', 'SAIDA', 'AJUSTE', 'TRANSFERENCIA_ENTRADA', 'TRANSFERENCIA_SAIDA'];
    const motivos = [null, 'Quebra de PARAFUSOS no transporte', 'Inventário anual', 'tinta derramada', null, 'Devolução xq7', 'Acerto'];
    const linhas: Record<string, unknown>[] = [];
    for (let i = 0; i < 60; i++) {
      const id = randomUUID();
      movTenant.push(id);
      const loc = i % 3 === 0 ? locA : i % 3 === 1 ? locB : null;
      linhas.push({
        id, tenantId: TENANT, criadoPor: USER, quantidade: '1', createdAt: new Date(t0 + i * 3_600_000),
        produtoId: produtos[i % 4], tipo: tipos[i % 5], motivo: motivos[i % 7],
        ...(i % 2 === 0 ? { localizacaoOrigemId: loc } : { localizacaoDestinoId: loc }),
      });
    }
    linhas.sort(() => Math.random() - 0.5);
    await db.movimentoStock.createMany({ data: linhas });

    // Outro tenant: homónimos e motivos que casariam com tudo, nos mesmos instantes.
    const linhasOutro: Record<string, unknown>[] = [];
    for (let i = 0; i < 10; i++) {
      const id = randomUUID();
      movOutro.push(id);
      linhasOutro.push({
        id, tenantId: OUTRO, criadoPor: USER, quantidade: '1', createdAt: new Date(t0 + i * 3_600_000),
        produtoId: i % 2 ? o.par : o.tin, tipo: 'ENTRADA', localizacaoDestinoId: locX,
        motivo: 'Quebra de parafusos, tinta, xq7, inventário anual',
      });
    }
    await db.movimentoStock.createMany({ data: linhasOutro });
  });

  afterAll(async () => {
    // O volume pesa nas suites seguintes do mesmo container: sai daqui.
    await pool?.query('DELETE FROM "MovimentoStock" WHERE "tenantId" = $1', [VOLUME]);
    await pool?.query('DELETE FROM "Produto" WHERE "tenantId" = $1', [VOLUME]);
    await pool?.end();
  });

  // ─── utilitários ──────────────────────────────────────────────────────────────────────────────

  interface Filtro {
    search?: string;
    q?: string;
    produtoId?: string;
    localizacaoId?: string;
    tipo?: string;
    dataInicio?: Date;
    dataFim?: Date;
  }

  /** Percorre todas as páginas do serviço real; devolve os ids pela ordem da listagem. */
  async function listarTudo(filtro: Filtro, take = 100, tenant = TENANT) {
    const c = { tenantId: tenant, userId: USER };
    const ids: string[] = [];
    let cursor: string | undefined;
    let n = 0;
    do {
      const r = (await runCtx(c, () => stock.listarMovimentos({ take, cursor, ...filtro }, c))) as {
        items: { id: string }[];
        nextCursor: string | null;
      };
      ids.push(...r.items.map((m) => m.id));
      cursor = r.nextCursor ?? undefined;
      if (++n > 100) throw new Error('paginação não termina');
    } while (cursor);
    return ids;
  }

  /** `Date` → literal `timestamp` (a coluna é sem fuso e o Prisma grava UTC). */
  const ts = (d?: Date) => (d ? d.toISOString().replace('T', ' ').replace('Z', '') : null);
  /** Escapa `%`, `_` e `\` para o ILIKE (o `contains` do Prisma faz o mesmo). */
  const like = (s?: string) => (s ? `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null);

  /** Oráculo: a semântica antiga em SQL — JOIN ao produto (sem olhar `deletedAt`) e ILIKE. */
  async function esperado(f: Filtro, tenant = TENANT): Promise<string[]> {
    const r = await pool.query(
      `SELECT m.id FROM "MovimentoStock" m JOIN "Produto" p ON p.id = m."produtoId"
        WHERE m."tenantId" = $1
          AND ($2::text IS NULL OR m."produtoId" = $2)
          AND ($3::text IS NULL OR m."localizacaoOrigemId" = $3 OR m."localizacaoDestinoId" = $3)
          AND ($4::text IS NULL OR m.tipo::text = $4
               OR ($4 = 'TRANSFERENCIA' AND m.tipo::text IN ('TRANSFERENCIA_ENTRADA', 'TRANSFERENCIA_SAIDA')))
          AND ($5::text IS NULL OR p.nome ILIKE $5 OR p.sku ILIKE $5)
          AND ($6::text IS NULL OR p.nome ILIKE $6 OR p.sku ILIKE $6 OR m.motivo ILIKE $6)
          AND ($7::timestamp IS NULL OR m."createdAt" >= $7::timestamp)
          AND ($8::timestamp IS NULL OR m."createdAt" <= $8::timestamp)
        ORDER BY m."createdAt" DESC, m.id DESC`,
      [tenant, f.produtoId ?? null, f.localizacaoId ?? null, f.tipo ?? null, like(f.search), like(f.q), ts(f.dataInicio), ts(f.dataFim)],
    );
    return r.rows.map((x) => x.id as string);
  }

  const produtoDe = async (ids: string[]) => {
    const r = await pool.query('SELECT id, "produtoId", motivo FROM "MovimentoStock" WHERE id = ANY($1)', [ids]);
    return new Map(r.rows.map((x) => [x.id as string, { produtoId: x.produtoId as string, motivo: x.motivo as string | null }]));
  };

  // ─── 1. Equivalência com a semântica antiga ───────────────────────────────────────────────────

  it('search por nome: substring, sem distinguir maiúsculas — só os movimentos desse produto', async () => {
    const ids = await listarTudo({ search: 'sEXTAV' });
    expect(ids.length).toBe(15);
    expect(ids).toEqual(await esperado({ search: 'sEXTAV' }));
    for (const m of (await produtoDe(ids)).values()) expect(m.produtoId).toBe(p.par);
  });

  it('search por SKU: substring, sem distinguir maiúsculas (xq7 só existe no SKU da bucha)', async () => {
    const ids = await listarTudo({ search: 'xq7' });
    expect(ids.length).toBe(15);
    expect(ids).toEqual(await esperado({ search: 'xq7' }));
    for (const m of (await produtoDe(ids)).values()) expect(m.produtoId).toBe(p.buc);
  });

  it('q casa pelo produto E pelo motivo (união, não um ou o outro)', async () => {
    const ids = await listarTudo({ q: 'parafuso' });
    const info = await produtoDe(ids);
    const viaProduto = [...info.values()].filter((m) => m.produtoId === p.par).length;
    const soViaMotivo = [...info.values()].filter((m) => m.produtoId !== p.par).length;
    expect(viaProduto).toBe(15);
    expect(soViaMotivo, 'movimentos de outros produtos cujo motivo diz «PARAFUSOS»').toBeGreaterThan(0);
    for (const m of info.values()) if (m.produtoId !== p.par) expect(m.motivo).toMatch(/parafuso/i);
    expect(ids).toEqual(await esperado({ q: 'parafuso' }));
  });

  it('q sem produto que case continua a devolver os movimentos pelo motivo', async () => {
    const ids = await listarTudo({ q: 'INVENTÁRIO anual' });
    expect(ids.length).toBeGreaterThan(0);
    expect(ids).toEqual(await esperado({ q: 'INVENTÁRIO anual' }));
    for (const m of (await produtoDe(ids)).values()) expect(m.motivo).toBe('Inventário anual');
  });

  it('um termo que não casa com nada devolve vazio (search e q)', async () => {
    expect(await listarTudo({ search: 'zzz-nada-756' })).toEqual([]);
    expect(await listarTudo({ q: 'zzz-nada-756' })).toEqual([]);
    // Casa com o motivo mas não com produto: `search` não olha para o motivo.
    expect(await listarTudo({ search: 'Inventário anual' })).toEqual([]);
  });

  // ─── 2. Produto apagado ──────────────────────────────────────────────────────────────────────

  it('movimentos de um produto apagado (soft delete) continuam a ser encontrados', async () => {
    const porSearch = await listarTudo({ search: 'tinta velha' });
    expect(porSearch.length).toBe(15);
    for (const m of (await produtoDe(porSearch)).values()) expect(m.produtoId).toBe(p.tin);
    const porSku = await listarTudo({ search: `tin-${sufixo}` });
    expect(porSku).toEqual(porSearch);
    const porQ = await listarTudo({ q: 'Velha' });
    expect(porQ).toEqual(porSearch);
    expect(porSearch).toEqual(await esperado({ search: 'tinta velha' }));
  });

  // ─── 3. Isolamento ───────────────────────────────────────────────────────────────────────────

  it('produto homónimo de outro tenant nunca traz movimentos', async () => {
    for (const f of [{ search: 'parafuso' }, { q: 'parafuso' }, { q: 'tinta' }, { search: `PAR-${sufixo}` }, { q: 'xq7' }]) {
      const ids = await listarTudo(f);
      expect(ids.length, JSON.stringify(f)).toBeGreaterThan(0);
      expect(ids.filter((id) => movOutro.includes(id)), JSON.stringify(f)).toEqual([]);
    }
    // E o contrário: o outro tenant vê os seus.
    const doOutro = await listarTudo({ search: 'parafuso' }, 100, OUTRO);
    expect(doOutro.length).toBe(5);
    expect(doOutro.every((id) => movOutro.includes(id))).toBe(true);
  });

  it('a lista `produtoId IN` só tem produtos do tenant (o homónimo do outro tenant não entra)', async () => {
    for (const f of [{ search: 'parafuso' }, { q: 'tinta' }]) {
      const desde = capturadas.length;
      await listarTudo(f);
      const doHistorico = capturadas.slice(desde).filter((c) => c.query.includes('FROM "public"."MovimentoStock"') && /ORDER BY/.test(c.query));
      expect(doHistorico.length, JSON.stringify(f)).toBeGreaterThan(0);
      for (const c of doHistorico) {
        const params = JSON.parse(c.params) as unknown[];
        expect(params, `${JSON.stringify(f)}: o próprio produto vai na lista`).toContain(f.search ? p.par : p.tin);
        expect(params, `${JSON.stringify(f)}: produto de outro tenant na lista`).not.toContain(o.par);
        expect(params, `${JSON.stringify(f)}: produto de outro tenant na lista`).not.toContain(o.tin);
      }
    }
  });

  it('forma do SQL: o histórico filtra por produtoId IN — sem ILIKE ao produto por cada movimento', async () => {
    const forma = async (f: Filtro) => {
      const desde = capturadas.length;
      await listarTudo(f);
      return capturadas.slice(desde).filter((c) => c.query.includes('FROM "public"."MovimentoStock"') && /ORDER BY/.test(c.query));
    };
    for (const c of await forma({ search: 'parafuso' })) {
      expect(c.query, 'search: nenhum ILIKE na query do histórico').not.toMatch(/ILIKE/i);
      expect(c.query).toMatch(/"produtoId" IN/);
    }
    for (const c of await forma({ q: 'parafuso' })) {
      expect((c.query.match(/ILIKE/gi) ?? []).length, 'q: um só ILIKE, o do motivo').toBe(1);
      expect(c.query).toMatch(/"motivo"::text ILIKE|"motivo" ILIKE/);
    }
  });

  // ─── 4. Combinação com os outros filtros ─────────────────────────────────────────────────────

  it('matriz: search × q × localização × tipo × datas — igual ao oráculo SQL, na mesma ordem', async () => {
    const searches = [undefined, 'parafuso', 'XQ7', 'tinta', 'nada-756'];
    const qs = [undefined, 'parafuso', 'tinta', 'acerto'];
    const locs = [undefined, 'A', 'B'];
    const tiposF = [undefined, 'TRANSFERENCIA', 'ENTRADA', 'AJUSTE'];
    const datas: [Date | undefined, Date | undefined][] = [
      [undefined, undefined],
      [new Date(t0 + 10 * 3_600_000), new Date(t0 + 40 * 3_600_000)],
    ];
    let naoVazias = 0;
    let casos = 0;
    for (const search of searches) for (const q of qs) for (const l of locs) for (const tipo of tiposF) for (const [dataInicio, dataFim] of datas) {
      const f: Filtro = { search, q, tipo, dataInicio, dataFim, localizacaoId: l === 'A' ? locA : l === 'B' ? locB : undefined };
      const exp = await esperado(f);
      expect(await listarTudo(f), JSON.stringify({ ...f, l })).toEqual(exp);
      if (exp.length) naoVazias++;
      casos++;
    }
    expect(casos).toBe(5 * 4 * 3 * 4 * 2);
    // Matriz não oca: a maioria dos casos tem linhas.
    expect(naoVazias).toBeGreaterThan(casos / 4);
  });

  it('com produtoId explícito: o termo restringe (E), não alarga', async () => {
    const f = { produtoId: p.cim, q: 'parafuso' };
    const ids = await listarTudo(f);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids).toEqual(await esperado(f));
    expect(await listarTudo({ produtoId: p.cim, search: 'parafuso' })).toEqual([]);
  });

  it('paginação (take 4, por cursor): a sequência de páginas é a ordem do oráculo, sem repetidos', async () => {
    for (const f of [
      { q: 'parafuso' },
      { search: 'tinta', localizacaoId: locA },
      { q: 'a', tipo: 'TRANSFERENCIA' },
      { search: 'a', q: 'e', dataInicio: new Date(t0 + 5 * 3_600_000) },
    ] as Filtro[]) {
      const ids = await listarTudo(f, 4);
      expect(new Set(ids).size, 'repetidos').toBe(ids.length);
      expect(ids.length, JSON.stringify(f)).toBeGreaterThan(4);
      expect(ids, JSON.stringify(f)).toEqual(await esperado(f));
    }
  });

  // ─── 5. Migração ─────────────────────────────────────────────────────────────────────────────

  it('migração: pg_trgm instalado e os quatro índices GIN trigram existem e são válidos', async () => {
    const ext = await pool.query(`SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'`);
    expect(ext.rowCount).toBe(1);
    for (const [tabela, nome, coluna] of INDICES) {
      const r = await pool.query(
        `SELECT i.indisvalid, i.indisready, pg_get_indexdef(i.indexrelid) AS def
           FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
          WHERE c.relname = $1 AND i.indrelid = $2::regclass`,
        [nome, `"${tabela}"`],
      );
      expect(r.rowCount, nome).toBe(1);
      expect(r.rows[0].indisvalid, `${nome} válido`).toBe(true);
      expect(r.rows[0].indisready, `${nome} pronto`).toBe(true);
      expect(r.rows[0].def).toContain('USING gin');
      expect(r.rows[0].def).toMatch(new RegExp(`\\("?${coluna}"? gin_trgm_ops\\)`));
    }
  });

  it('migração: `migrate diff` da base migrada para o schema é vazio', () => {
    const out = execSync('npx prisma migrate diff --from-config-datasource --to-schema prisma/schema --script', {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: process.env.INTEGRATION_DB_URL },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(out).toMatch(/empty migration/i);
  }, 120_000);

  // ─── 6. Plano em volume ─────────────────────────────────────────────────────────────────────

  describe('volume: 5 000 produtos, 200 000 movimentos num tenant', () => {
    const N_PROD = 5_000;
    const N_MOV = 200_000;
    const cv = () => ({ tenantId: VOLUME, userId: USER });

    beforeAll(async () => {
      const cat = await db.categoriaProduto.create({ data: { tenantId: VOLUME, nome: 'Mercadorias' } });
      // Nomes e SKUs de texto variado (md5): o trigrama é selectivo, como num catálogo real.
      await pool.query(
        `INSERT INTO "Produto" (id, "tenantId", sku, nome, "categoriaId", "unidadeMedida", "precoVenda", "precoCompra", "margemLucro", "updatedAt")
         SELECT 'v756p-' || g, $1, 'SKU-' || g || '-' || upper(substr(md5('s' || g), 1, 6)),
                CASE WHEN g % 1000 = 0 THEN 'Parafuso raro ' || g ELSE 'Artigo ' || md5('n' || g) END,
                $2, 'UN', 10, 5, 1, now()
           FROM generate_series(1, $3::int) g`,
        [VOLUME, cat.id, N_PROD],
      );
      // Motivos: quase todos iguais e banais; 1 em 5 000 com uma palavra rara.
      await pool.query(
        `INSERT INTO "MovimentoStock" (id, "tenantId", "produtoId", tipo, quantidade, motivo, "criadoPor", "createdAt")
         SELECT 'v756m-' || g, $1, 'v756p-' || (1 + g % $2::int), 'ENTRADA'::"TipoMovimentoStock", 1,
                CASE WHEN g % 5000 = 0 THEN 'Quebra excepcional ' || g ELSE 'Reposição de rotina' END,
                $3, timestamp '2026-01-01' + (g || ' seconds')::interval
           FROM generate_series(1, $4::int) g`,
        [VOLUME, N_PROD, USER, N_MOV],
      );
      await pool.query('ANALYZE "Produto"; ANALYZE "MovimentoStock"');
    }, 600_000);

    /** Corre o serviço real e re-executa com EXPLAIN (ANALYZE) as queries que ele mandou. */
    async function planos(filtro: Filtro, desligarSeqscan = false) {
      const desde = capturadas.length;
      const r = await runCtx(cv(), () => stock.listarMovimentos({ take: 25, ...filtro }, cv()));
      const qs = capturadas.slice(desde).filter((c) => /FROM "public"\."(Produto|MovimentoStock)"/.test(c.query) && /WHERE/.test(c.query));
      const out: { tabela: string; ms: number; texto: string }[] = [];
      for (const c of qs) {
        const cli = await pool.connect();
        try {
          await cli.query('BEGIN');
          if (desligarSeqscan) await cli.query('SET LOCAL enable_seqscan = off');
          const e = await cli.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${c.query}`, JSON.parse(c.params));
          const plano = e.rows[0]['QUERY PLAN'][0];
          const txt = await cli.query(`EXPLAIN ${c.query}`, JSON.parse(c.params));
          await cli.query('ROLLBACK');
          out.push({
            // A pesquisa de produtos é a query ao Produto com ILIKE; a outra é a leitura da relação (por id).
            tabela: /FROM "public"\."MovimentoStock"/.test(c.query) ? 'MovimentoStock' : /ILIKE/.test(c.query) ? 'Produto' : 'Produto (relação)',
            ms: plano['Planning Time'] + plano['Execution Time'],
            texto: JSON.stringify(plano.Plan) + '\n' + txt.rows.map((x: any) => x['QUERY PLAN']).join('\n'),
          });
        } finally {
          cli.release();
        }
      }
      return { r, out };
    }

    it('o serviço devolve o esperado no volume (raro por produto, raro por motivo)', async () => {
      const ids = await listarTudo({ q: 'Parafuso raro' }, 100, VOLUME);
      expect(ids).toEqual(await esperado({ q: 'Parafuso raro' }, VOLUME));
      expect(ids.length).toBe(5 * (N_MOV / N_PROD));
      const motivo = await listarTudo({ q: 'excepcional' }, 100, VOLUME);
      expect(motivo.length).toBe(N_MOV / 5000);
    }, 120_000);

    // A pesquisa de produtos do serviço filtra também por `tenantId`: com 5 000 produtos por tenant o
    // planeador escolhe entre o Seq Scan / índice de tenant (≈7 ms, medido abaixo) e o GIN, que é
    // global (todas as linhas de todos os tenants). O que se tranca aqui é que o ILIKE que o Prisma
    // gera em `nome`/`sku` É servido pelos índices trigram (classe de operadores certa): sem o
    // índice, ou com outra classe, o plano não os pode nomear.
    it('plano: o ILIKE de nome/SKU é servível pelos índices trigram de Produto', async () => {
      const { out } = await planos({ search: 'raro 3000' }, true);
      const prod = out.filter((x) => x.tabela === 'Produto');
      expect(prod.length, 'uma pesquisa de produtos por chamada').toBe(1);
      const sql = 'SELECT id FROM "Produto" WHERE nome ILIKE $1 OR sku ILIKE $1';
      const cli = await pool.connect();
      try {
        await cli.query('BEGIN');
        await cli.query('SET LOCAL enable_seqscan = off');
        const e = await cli.query(`EXPLAIN ${sql}`, ['%raro 3000%']);
        await cli.query('ROLLBACK');
        const txt = e.rows.map((x: any) => x['QUERY PLAN']).join('\n');
        expect(txt).toMatch(/Bitmap Index Scan on "Produto_nome_trgm_idx"/);
        expect(txt).toMatch(/Bitmap Index Scan on "Produto_sku_trgm_idx"/);
      } finally {
        cli.release();
      }
      console.info(`[#756] Produto (search 'raro 3000', seqscan off): ${prod[0].ms.toFixed(1)} ms\n${prod[0].texto.split('\n').slice(1).join('\n')}`);
    }, 120_000);

    it('plano: o `q` raro no histórico usa o índice trigram do motivo', async () => {
      const { out } = await planos({ q: 'excepcional' });
      const mov = out.filter((x) => x.tabela === 'MovimentoStock');
      expect(mov.length).toBe(1);
      expect(mov[0].texto).toMatch(/MovimentoStock_motivo_trgm_idx/);
      console.info(`[#756] MovimentoStock (q 'excepcional'): ${mov[0].ms.toFixed(1)} ms`);
    }, 120_000);

    it('medição (sem asserção de tempo): EXPLAIN ANALYZE das formas da pesquisa', async () => {
      for (const f of [
        { search: 'raro 3000' },
        { q: 'raro 3000' },
        { q: 'excepcional' },
        { q: 'Parafuso raro' },
        { search: 'Parafuso raro' },
        { q: 'rotina' },
        { q: 'zzz-nada' },
        { search: 'artigo' },
      ] as Filtro[]) {
        const { out } = await planos(f);
        console.info(`[#756] ${JSON.stringify(f)}: ${out.map((x) => `${x.tabela} ${x.ms.toFixed(1)} ms`).join(' · ')}`);
        if (process.env.PLANOS_756) for (const x of out) console.info(x.texto.split('\n').slice(1).join('\n'));
      }
      // Referência: a forma ANTIGA (filtro por relação → semi-join ao produto com ILIKE), mesma página.
      for (const termo of ['raro 3000', 'excepcional', 'zzz-nada']) {
        const e = await pool.query(
          `EXPLAIN (ANALYZE, FORMAT JSON)
           SELECT m.* FROM "MovimentoStock" m
            WHERE m."tenantId" = $1
              AND (m."produtoId" IN (SELECT p.id FROM "Produto" p WHERE p.nome ILIKE $2 OR p.sku ILIKE $2) OR m.motivo ILIKE $2)
            ORDER BY m."createdAt" DESC, m.id DESC LIMIT 26`,
          [VOLUME, like(termo)],
        );
        const pl = e.rows[0]['QUERY PLAN'][0];
        console.info(`[#756] forma antiga q '${termo}': ${(pl['Planning Time'] + pl['Execution Time']).toFixed(1)} ms`);
      }
    }, 300_000);
  });
});
