/**
 * Oráculo — issue #712 (D4): paginação por cursor com ordem não-única.
 *
 * Contrato:
 *   - percorrer TODAS as páginas de uma listagem ordenada por uma coluna com empates devolve
 *     exactamente o conjunto do tenant — sem repetidos, sem omitidos, sem linhas de outro tenant;
 *   - a ordem global é (coluna DESC, id DESC): o `id` desempata na direcção da última chave;
 *   - critério de aceitação do #712: «a página N devolve no máximo take+1 linhas, medido pelo log de
 *     queries».
 *
 * Como se mede (a forma escolhida, e porquê):
 *   O `prismaBase` que os serviços usam é substituído, ANTES de importar `@/server/db/client`, por um
 *   `PrismaClient` igual (mesmo adaptador `PrismaPg`) com `log: [{ emit: 'event', level: 'query' }]`
 *   — o `client.ts` só cria o seu se `globalThis.prismaBase` estiver vazio. Assim apanha-se o SQL e os
 *   parâmetros que o SERVIÇO REAL envia ao Postgres, sem tocar no código de produção.
 *   Para cada página capturada, a query da listagem (a que tem `ORDER BY` sobre a tabela) é re-executada
 *   pelo `pg` com `EXPLAIN (ANALYZE, FORMAT JSON)` e os mesmos parâmetros, e lê-se:
 *     (a) o SQL tem `LIMIT` e o valor ligado é take+1 (com `OFFSET` 1 quando há cursor);
 *     (b) o nó raiz devolve ≤ take+1 linhas («o Postgres devolve ≤ take+1»);
 *     (c) as linhas LIDAS pelas folhas do plano (linhas devolvidas + removidas por filtro, × loops).
 *   (c) é a medida que a mutação «sem tecto createdAt <= X» devia mexer. Com 500 linhas o planeador
 *   prefere um Seq Scan + Sort (lê a tabela toda em qualquer versão), o que tornaria (c) cego. Por isso
 *   a re-execução corre com `enable_seqscan = off` e `enable_sort = off` — o plano que o Postgres
 *   escolhe com o volume de produção (q05–q07 em `perf/explain/`), em que o índice I1 dá a ordem.
 *   Os parâmetros entram com o tipo inferido pelo Postgres a partir do SQL do Prisma.
 *
 * Tudo real: Postgres efémero, extensão de tenant, serviços. Linhas escritas pelo client cru
 * (movimentos e fornecedores não são documentos; as facturas usam números da série, que fica avançada).
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo verificador do #712; um agente de implementação que o altere é BLOCKER.
 */

import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

interface QueryLog {
  query: string;
  params: string;
}

describe.skipIf(skip)('Paginação com desempate pelo id (#712) — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let stock: any;
  let faturacao: any;
  let fornecedores: any;
  let pool: Pool;
  const capturadas: QueryLog[] = [];

  const sufixo = Date.now();
  const TENANT = `tenant-pag-712-${sufixo}`;
  const OUTRO = `tenant-pag-712-b-${sufixo}`;
  const USER = `cuser712${sufixo}a`;
  const ctx = { tenantId: TENANT, userId: USER };
  const TAKE = 20;

  /** Movimentos do TENANT: id → createdAt (ms). */
  const movimentos = new Map<string, number>();
  const movimentosOutro = new Set<string>();
  const faturas = new Map<string, number>();
  const fornecedoresIds = new Map<string, number>();

  /** Tamanhos de grupo irregulares: as fronteiras de página caem a meio de grupos de empate. */
  const GRUPOS = [1, 37, 3, 20, 21, 19, 2, 60, 7, 41, 1, 1, 13, 80, 5, 22, 9, 33, 6, 40, 11, 29, 39];

  beforeAll(async () => {
    // ── Cliente com log de queries, instalado ANTES do `client.ts` ──────────────────────────────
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
    faturacao = await import('@/server/services/financas/faturacao.service');
    fornecedores = (await import('@/server/services/compras/fornecedor.service')).fornecedorService;
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });

    for (const [id, tag] of [[TENANT, 'a'], [OUTRO, 'b']] as const) {
      await db.tenant.create({
        data: { id, nome: `Tenant pag #712 ${tag}`, slug: `pag-712-${tag}-${sufixo}`, nuit: await nuitUnico(db) },
      });
    }
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `pag-712-${sufixo}@test.mz`, nome: 'Verificador', keycloakSub: `kc-pag-712-${sufixo}` },
    });

    const produto = async (tenantId: string) => {
      const cat = await db.categoriaProduto.create({ data: { tenantId, nome: `Mercadorias ${randomUUID()}` } });
      return (await db.produto.create({
        data: {
          tenantId, sku: `P712-${randomUUID()}`, nome: 'Produto 712', categoriaId: cat.id, unidadeMedida: 'UN',
          precoVenda: '10.00', precoCompra: '5.00', margemLucro: '1', taxaIva: '0.16',
        },
      })).id as string;
    };
    const pA = await produto(TENANT);
    const pB = await produto(OUTRO);

    // ── ~500 movimentos com empates no createdAt; o outro tenant nos MESMOS instantes ──────────
    const t0 = Date.UTC(2026, 2, 1, 8, 0, 0);
    const linhas: Record<string, unknown>[] = [];
    const linhasOutro: Record<string, unknown>[] = [];
    GRUPOS.forEach((n, g) => {
      const createdAt = new Date(t0 + g * 60_000);
      for (let i = 0; i < n; i++) {
        const id = randomUUID();
        movimentos.set(id, createdAt.getTime());
        linhas.push({ id, tenantId: TENANT, produtoId: pA, tipo: 'ENTRADA', quantidade: '1', criadoPor: USER, createdAt });
      }
      for (let i = 0; i < 2; i++) {
        const id = randomUUID();
        movimentosOutro.add(id);
        linhasOutro.push({ id, tenantId: OUTRO, produtoId: pB, tipo: 'ENTRADA', quantidade: '1', criadoPor: USER, createdAt });
      }
    });
    // Inserção baralhada: a ordem física não ajuda.
    linhas.sort(() => Math.random() - 0.5);
    await db.movimentoStock.createMany({ data: linhas });
    await db.movimentoStock.createMany({ data: linhasOutro });

    // ── Facturas: dataEmissao com empates (5 dias, grupos desiguais) ────────────────────────────
    const serie = async (tenantId: string, n: number) =>
      db.serieDocumento.create({
        data: { tenantId, tipo: 'FATURA', prefixo: 'FAT', ano: 2026, proximoNumero: n + 1 },
      });
    const gruposFat = [17, 3, 45, 1, 24];
    const totalFat = gruposFat.reduce((a, b) => a + b, 0);
    const sA = await serie(TENANT, totalFat);
    const sB = await serie(OUTRO, gruposFat.length);
    const fat: Record<string, unknown>[] = [];
    const fatOutro: Record<string, unknown>[] = [];
    let numero = 0;
    gruposFat.forEach((n, g) => {
      const dataEmissao = new Date(Date.UTC(2026, 3, 1 + g, 10, 0, 0));
      for (let i = 0; i < n; i++) {
        const id = randomUUID();
        faturas.set(id, dataEmissao.getTime());
        fat.push({
          id, tenantId: TENANT, serieDocumentoId: sA.id, numero: `FAT/2026/${String(++numero).padStart(6, '0')}`,
          clienteId: 'cliente-712', subtotal: '100', baseIva: '100', ivaTotal: '16', total: '116', status: 'EMITIDA',
          dataEmissao, dataVencimento: dataEmissao, emitidoPorId: USER,
        });
      }
      fatOutro.push({
        id: randomUUID(), tenantId: OUTRO, serieDocumentoId: sB.id, numero: `FAT/2026/${String(g + 1).padStart(6, '0')}`,
        clienteId: 'cliente-712', subtotal: '100', baseIva: '100', ivaTotal: '16', total: '116', status: 'EMITIDA',
        dataEmissao, dataVencimento: dataEmissao, emitidoPorId: USER,
      });
    });
    fat.sort(() => Math.random() - 0.5);
    await db.fatura.createMany({ data: fat });
    await db.fatura.createMany({ data: fatOutro });

    // ── Fornecedores: createdAt com empates (a ordem da listagem) ───────────────────────────────
    const gruposForn = [30, 1, 22, 40, 8];
    const forn: Record<string, unknown>[] = [];
    let k = 0;
    gruposForn.forEach((n, g) => {
      const createdAt = new Date(Date.UTC(2026, 4, 1, 9, g, 0));
      for (let i = 0; i < n; i++) {
        const id = randomUUID();
        k++;
        fornecedoresIds.set(id, createdAt.getTime());
        forn.push({
          id, tenantId: TENANT, codigo: `F712-${k}`, nome: 'Fornecedor Repetido', tipo: 'PESSOA_JURIDICA',
          nuit: String(200_000_000 + k), email: `f${k}@712.mz`, createdAt,
        });
      }
      forn.push({
        id: randomUUID(), tenantId: OUTRO, codigo: `F712-B-${g}`, nome: 'Fornecedor Repetido', tipo: 'PESSOA_JURIDICA',
        nuit: String(300_000_000 + g), email: `b${g}@712.mz`, createdAt,
      });
    });
    forn.sort(() => Math.random() - 0.5);
    await db.fornecedor.createMany({ data: forn });

    await pool.query('ANALYZE "MovimentoStock"; ANALYZE "Fatura"; ANALYZE "Fornecedor"');
  });

  afterAll(async () => {
    await pool?.end();
  });

  // ─── utilitários ──────────────────────────────────────────────────────────────────────────────

  type Pagina = { items: { id: string }[]; nextCursor: string | null };

  /** Percorre todas as páginas; devolve os ids por ordem e as queries de listagem de cada página. */
  async function percorrer(listar: (cursor?: string) => Promise<Pagina>, tabela: string) {
    const ids: string[] = [];
    const queries: QueryLog[] = [];
    let cursor: string | undefined;
    let paginas = 0;
    do {
      const desde = capturadas.length;
      const p = await runCtx(ctx, () => listar(cursor));
      const daPagina = capturadas
        .slice(desde)
        .filter((q) => q.query.includes(`FROM "public"."${tabela}"`) && /ORDER BY/.test(q.query));
      expect(daPagina, `uma query de listagem por página (${tabela})`).toHaveLength(1);
      queries.push(daPagina[0]);
      expect(p.items.length).toBeLessThanOrEqual(TAKE);
      ids.push(...p.items.map((i) => i.id));
      cursor = p.nextCursor ?? undefined;
      if (++paginas > 200) throw new Error('paginação não termina');
    } while (cursor);
    return { ids, queries, paginas };
  }

  /** Ordem esperada: (chave DESC, id DESC). O id compara-se como o Postgres o compara (texto, collation C não garantida). */
  async function ordemEsperada(tabela: string, coluna: string, tenantId: string, extra = '') {
    const r = await pool.query(
      `SELECT id FROM "${tabela}" WHERE "tenantId" = $1 ${extra} ORDER BY "${coluna}" DESC, id DESC`,
      [tenantId],
    );
    return r.rows.map((x) => x.id as string);
  }

  interface Medida {
    limite: number | null;
    offset: number | null;
    devolvidas: number;
    lidas: number;
  }

  /** Re-executa a query capturada com EXPLAIN ANALYZE (planos de volume: sem seq scan nem sort). */
  async function medir(q: QueryLog): Promise<Medida> {
    const params = JSON.parse(q.params) as unknown[];
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      await cliente.query('SET LOCAL enable_seqscan = off');
      await cliente.query('SET LOCAL enable_sort = off');
      const r = await cliente.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${q.query}`, params);
      await cliente.query('ROLLBACK');
      const plano = r.rows[0]['QUERY PLAN'][0].Plan;
      let lidas = 0;
      const visitar = (n: any) => {
        const filhos = n.Plans ?? [];
        // Folhas que leem a tabela da listagem; as InitPlan do cursor (`WHERE id = $n`, 1 linha cada) não contam.
        if (filhos.length === 0 && !/^\(id = /.test(n['Index Cond'] ?? '')) {
          lidas += ((n['Actual Rows'] ?? 0) + (n['Rows Removed by Filter'] ?? 0)) * (n['Actual Loops'] ?? 1);
        }
        filhos.forEach(visitar);
      };
      visitar(plano);
      const lim = /LIMIT \$(\d+)/.exec(q.query);
      const off = /OFFSET \$(\d+)/.exec(q.query);
      return {
        limite: lim ? Number(params[Number(lim[1]) - 1]) : null,
        offset: off ? Number(params[Number(off[1]) - 1]) : null,
        devolvidas: plano['Actual Rows'],
        lidas,
      };
    } finally {
      cliente.release();
    }
  }

  // ─── MovimentoStock ─────────────────────────────────────────────────────────────────────────

  it('semeou o que o oráculo assume (≈500 movimentos, empates, dois tenants)', () => {
    expect(movimentos.size).toBe(GRUPOS.reduce((a, b) => a + b, 0));
    expect(movimentos.size).toBeGreaterThanOrEqual(500);
    expect(Math.max(...GRUPOS)).toBeGreaterThan(TAKE * 2);
  });

  let percursoMov: Awaited<ReturnType<typeof percorrer>>;

  it('stock.listarMovimentos: a união das páginas é exactamente o conjunto, sem repetidos nem omitidos', async () => {
    percursoMov = await percorrer((cursor) => stock.listarMovimentos({ take: TAKE, cursor }, ctx), 'MovimentoStock');
    const { ids } = percursoMov;
    expect(new Set(ids).size, 'repetidos').toBe(ids.length);
    expect(ids.filter((id) => movimentosOutro.has(id)), 'linhas de outro tenant').toEqual([]);
    expect([...ids].sort()).toEqual([...movimentos.keys()].sort());
    expect(percursoMov.paginas).toBe(Math.ceil(movimentos.size / TAKE));
  });

  it('stock.listarMovimentos: ordem global (createdAt DESC, id DESC)', async () => {
    expect(percursoMov.ids).toEqual(await ordemEsperada('MovimentoStock', 'createdAt', TENANT));
  });

  it('stock.listarMovimentos: cada página pede LIMIT take+1 e o Postgres devolve ≤ take+1 linhas', async () => {
    for (const [n, q] of percursoMov.queries.entries()) {
      const m = await medir(q);
      expect(m.limite, `página ${n + 1}: LIMIT`).toBe(TAKE + 1);
      expect(m.offset ?? 0, `página ${n + 1}: OFFSET`).toBe(n === 0 ? 0 : 1);
      expect(m.devolvidas, `página ${n + 1}: linhas devolvidas`).toBeLessThanOrEqual(TAKE + 1);
    }
  });

  /*
   * Linhas LIDAS. O Prisma traduz o cursor por `(createdAt = X AND id <= Y) OR createdAt < X`, que não
   * é condição de índice; o tecto `createdAt <= X` (d0292d4e) é. Com ele, o índice I1 começa em X e
   * só lê, além das take+1(+1 do OFFSET) linhas da página, as do GRUPO DE EMPATE de X que ficam acima
   * do cursor (o filtro descarta-as). O tecto exacto por página é, por isso,
   *   take + 2 + (n.º de linhas com createdAt = X que precedem o cursor na ordem).
   * Sem o tecto, o índice lê tudo o que está acima do cursor — cresce com a profundidade da página.
   */
  it('stock.listarMovimentos: a página N lê take+2 + o grupo de empate do cursor — nunca a tabela acima dele', async () => {
    expect(percursoMov.queries, 'uma query por página').toHaveLength(Math.ceil(movimentos.size / TAKE));
    const ordem = await ordemEsperada('MovimentoStock', 'createdAt', TENANT);
    const pos = new Map(ordem.map((id, i) => [id, i]));
    const lidas: number[] = [];
    const tectos: number[] = [];
    for (const [n, q] of percursoMov.queries.entries()) {
      let empatesAcima = 0;
      if (n > 0) {
        const i = n * TAKE - 1; // o cursor é o último item da página anterior
        const x = movimentos.get(ordem[i])!;
        for (let j = 0; j < i; j++) if (movimentos.get(ordem[j]) === x) empatesAcima++;
        expect(pos.get(ordem[i])).toBe(i);
      }
      tectos.push(TAKE + 2 + empatesAcima);
      lidas.push((await medir(q)).lidas);
    }
    console.info(`[#712] movimentos — lidas por página: ${lidas.join(',')}\n[#712] movimentos — tecto por página: ${tectos.join(',')}`);
    for (const [n, l] of lidas.entries()) {
      expect(l, `página ${n + 1}: linhas lidas (tecto ${tectos[n]})`).toBeLessThanOrEqual(tectos[n]);
    }
    // A última página está a ~500 linhas do topo: tem de ler muito menos do que isso.
    expect(lidas[lidas.length - 1]).toBeLessThan(movimentos.size / 4);
  });

  // ─── Fatura (dataEmissao) ───────────────────────────────────────────────────────────────────

  it('faturacao.listarFaturas: todas as páginas = o conjunto, ordem (dataEmissao DESC, id DESC), LIMIT take+1', async () => {
    const p = await percorrer((cursor) => faturacao.listarFaturas({ take: TAKE, cursor }, ctx), 'Fatura');
    expect(new Set(p.ids).size, 'repetidos').toBe(p.ids.length);
    expect([...p.ids].sort()).toEqual([...faturas.keys()].sort());
    expect(p.ids).toEqual(await ordemEsperada('Fatura', 'dataEmissao', TENANT));
    for (const [n, q] of p.queries.entries()) {
      const m = await medir(q);
      expect(m.limite, `página ${n + 1}: LIMIT`).toBe(TAKE + 1);
      expect(m.devolvidas).toBeLessThanOrEqual(TAKE + 1);
    }
  });

  // ─── Fornecedor (createdAt) ─────────────────────────────────────────────────────────────────

  it('fornecedor.listar: todas as páginas = o conjunto, ordem (createdAt DESC, id DESC), LIMIT take+1', async () => {
    const p = await percorrer((cursor) => fornecedores.listar({ take: TAKE, cursor }, ctx), 'Fornecedor');
    expect(new Set(p.ids).size, 'repetidos').toBe(p.ids.length);
    expect([...p.ids].sort()).toEqual([...fornecedoresIds.keys()].sort());
    expect(p.ids).toEqual(await ordemEsperada('Fornecedor', 'createdAt', TENANT, 'AND "deletedAt" IS NULL'));
    for (const [n, q] of p.queries.entries()) {
      const m = await medir(q);
      expect(m.limite, `página ${n + 1}: LIMIT`).toBe(TAKE + 1);
      expect(m.devolvidas).toBeLessThanOrEqual(TAKE + 1);
    }
  });
});
