/**
 * Oráculo — issue #806 (seguimento do #712): páginas fundas de AuditLog, Fatura, Lancamento e Venda.
 *
 * Contrato:
 *   (1) Correcção — percorrer TODAS as páginas de cada listagem, com empates na chave de ordenação,
 *       devolve cada linha do tenant exactamente uma vez, na ordem (chave, id) calculada à parte em SQL
 *       (na direcção da chave). Nas vendas, para cada `orderBy` (dataVenda | total | createdAt) × asc/desc.
 *       Um cursor com o id de OUTRO tenant não traz linhas desse tenant.
 *   (2) Desempenho — com volume (20 000 linhas por tabela num tenant), a página com o cursor a 90 % de
 *       profundidade LÊ, no varrimento da tabela da listagem, take+2 + empates do cursor (+ um grupo de
 *       empate, folga do Incremental Sort, que os índices sem `id` pedem) — nunca a tabela acima dele.
 *       Medida em linhas lidas pelo plano, não em tempo: o tempo regista-se (perf/explain/q21–q26) mas
 *       não se afirma, porque depende da máquina.
 *
 * Como se mede (igual ao `paginacao-712.test.ts`):
 *   O `prismaBase` que os serviços usam é substituído, ANTES de importar `@/server/db/client`, por um
 *   `PrismaClient` igual com `log: [{ emit: 'event', level: 'query' }]`. Apanha-se assim o SQL e os
 *   parâmetros que o SERVIÇO REAL envia — o cliente estendido `prisma` assenta no mesmo `prismaBase`.
 *   A query da listagem (a única com `ORDER BY` sobre a tabela) é re-executada pelo `pg` com
 *   `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` e os mesmos parâmetros, com o planeador nas definições
 *   por omissão (o volume chega para o plano ser o de produção). Linhas lidas = Σ, nas folhas do plano
 *   que leem a tabela, (linhas devolvidas + removidas por filtro) × loops; as InitPlan do cursor
 *   (`WHERE id = $n`, uma linha cada) não contam.
 *
 * Registo dos planos: com `GRAVAR_EXPLAIN_806=antes|depois`, cada página funda escreve o
 * `EXPLAIN (ANALYZE, BUFFERS)` em texto em `perf/explain/q2N-…-<antes|depois>.txt`.
 *
 * Volume por SQL (generate_series): estas linhas medem planos, não contabilidade. Os lançamentos não
 * passam pelos escritores reais (seriam 20 000 transacções) — a marca de excepção do gate-periodo diz
 * porquê. As séries de factura ficam avançadas até ao último número usado.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo verificador do #806; um agente de implementação que o altere é BLOCKER.
 */

import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;
const GRAVAR = process.env.GRAVAR_EXPLAIN_806;

interface QueryLog {
  query: string;
  params: string;
}

type Dir = 'asc' | 'desc';
type Pagina = { items: { id: string }[]; nextCursor: string | null };

describe.skipIf(skip)('Páginas fundas com tecto na chave de ordenação (#806) — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let audit: any;
  let faturacao: any;
  let contab: any;
  let vendas: any;
  let pool: Pool;
  const capturadas: QueryLog[] = [];

  const sufixo = Date.now();
  const TENANT = `tenant-pag-806-${sufixo}`;
  const OUTRO = `tenant-pag-806-b-${sufixo}`;
  const VOL = `tenant-pag-806-v-${sufixo}`;
  const USER = `cuser806${sufixo}a`;
  const ctx = { tenantId: TENANT, userId: USER };
  const ctxVol = { tenantId: VOL, userId: USER };
  const TAKE = 20;
  const N_VOL = 20_000;
  /** No volume, cada valor da chave repete-se em grupos de 3 (empates também nas páginas fundas). */
  const GRUPO_VOL = 3;

  /** Tamanhos de grupo irregulares: as fronteiras de página caem a meio de grupos de empate. */
  const GRUPOS = [1, 37, 3, 20, 21, 19, 2, 60, 7, 41, 1, 1, 13, 5, 22, 9, 33];
  const N = GRUPOS.reduce((a, b) => a + b, 0);

  /** Ids do TENANT (pequeno) por tabela, e os do OUTRO tenant (todas as tabelas). */
  const ids: Record<string, string[]> = { AuditLog: [], Fatura: [], Lancamento: [], Venda: [] };
  const idsOutro = new Set<string>();

  const t0 = Date.UTC(2026, 2, 2, 8, 0, 0);

  /** Chaves com empates: o elemento i recebe o grupo do seu lugar numa permutação aleatória. */
  function chavesComEmpates(passo: (g: number) => unknown) {
    const porGrupo: unknown[] = [];
    GRUPOS.forEach((n, g) => {
      for (let i = 0; i < n; i++) porGrupo.push(passo(g));
    });
    return porGrupo.sort(() => Math.random() - 0.5);
  }
  const instante = (g: number) => new Date(t0 + g * 60_000);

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
    audit = (await import('@/server/services/plataforma/audit.service')).auditService;
    faturacao = await import('@/server/services/financas/faturacao.service');
    contab = await import('@/server/services/financas/contabilidade.service');
    vendas = (await import('@/server/services/comercial')).vendaService;
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });

    for (const [id, tag] of [[TENANT, 'a'], [OUTRO, 'b'], [VOL, 'v']] as const) {
      await db.tenant.create({
        data: { id, nome: `Tenant pag #806 ${tag}`, slug: `pag-806-${tag}-${sufixo}`, nuit: await nuitUnico(db) },
      });
    }
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `pag-806-${sufixo}@test.mz`, nome: 'Verificador', keycloakSub: `kc-pag-806-${sufixo}` },
    });

    // ── Estruturas de que as linhas dependem (por tenant) ───────────────────────────────────────
    const estrutura: Record<string, { serie: string; diario: string; periodo: string }> = {};
    const usados: Record<string, number> = { [TENANT]: N, [OUTRO]: GRUPOS.length, [VOL]: N_VOL };
    for (const t of [TENANT, OUTRO, VOL]) {
      const serie = await db.serieDocumento.create({
        data: { tenantId: t, tipo: 'FATURA', prefixo: 'FAT', ano: 2026, proximoNumero: usados[t] + 1 },
      });
      const diario = await db.diario.create({ data: { tenantId: t, codigo: 'DV', nome: 'Vendas', tipo: 'VENDAS' } });
      const ex = await db.exercicioContabil.create({
        data: { tenantId: t, codigo: '2026', dataInicio: new Date(Date.UTC(2025, 11, 31, 22)), dataFim: new Date(Date.UTC(2026, 11, 31, 21, 59, 59)) },
      });
      const periodo = await db.periodoContabil.create({
        data: {
          tenantId: t, exercicioId: ex.id, ordem: 3, codigo: '2026-03',
          dataInicio: new Date(Date.UTC(2026, 1, 28, 22)), dataFim: new Date(Date.UTC(2026, 2, 31, 21, 59, 59)),
        },
      });
      estrutura[t] = { serie: serie.id, diario: diario.id, periodo: periodo.id };
    }

    // ── Inserções por unnest (uma instrução por tabela e tenant) ────────────────────────────────
    const inserirAudit = (t: string, rid: string[], k: Date[]) =>
      pool.query(
        `INSERT INTO "AuditLog" (id, "tenantId", action, entity, "createdAt")
         SELECT u.id, $1, 'UPDATE', 'Teste806', u.k FROM unnest($2::text[], $3::timestamp[]) AS u(id, k)`,
        [t, rid, k.map(iso)],
      );
    const inserirFatura = (t: string, rid: string[], k: Date[], n0: number) =>
      pool.query(
        `INSERT INTO "Fatura" (id, "tenantId", "serieDocumentoId", numero, "clienteId", subtotal, "baseIva", "ivaTotal",
                               total, status, "dataEmissao", "dataVencimento", "emitidoPorId", "updatedAt")
         SELECT u.id, $1, $2, 'FAT/2026/' || lpad(($5 + u.ord)::text, 6, '0'), 'cliente-806', 100, 100, 16, 116,
                'EMITIDA', u.k, u.k, $6, now()
         FROM unnest($3::text[], $4::timestamp[]) WITH ORDINALITY AS u(id, k, ord)`,
        [t, estrutura[t].serie, rid, k.map(iso), n0, USER],
      );
    const inserirLancamento = (t: string, rid: string[], k: Date[], estados: string[]) =>
      // gate-periodo: excepção — volume sintético para medir o plano da listagem; não é razão nenhuma
      pool.query(
        `INSERT INTO "Lancamento" (id, "tenantId", numero, data, tipo, origem, "diarioId", "periodoId", historico,
                                   "valorTotal", status, "periodoFiscal", "criadoPorId", "updatedAt")
         SELECT u.id, $1, lpad(u.ord::text, 6, '0'), u.k, 'AUTOMATICO', 'VENDA', $2, $3, 'Teste #806', 1,
                u.st::"StatusLancamento", '2026-03', $4, now()
         FROM unnest($5::text[], $6::timestamp[], $7::text[]) WITH ORDINALITY AS u(id, k, st, ord)`,
        [t, estrutura[t].diario, estrutura[t].periodo, USER, rid, k.map(iso), estados],
      );
    const inserirVenda = (t: string, rid: string[], dv: Date[], tot: string[], ca: Date[]) =>
      pool.query(
        `INSERT INTO "Venda" (id, "tenantId", numero, "vendedorId", subtotal, total, "dataVenda", "createdAt", "updatedAt")
         SELECT u.id, $1, 'VD-806-' || u.ord, $2, u.tot, u.tot, u.dv, u.ca, now()
         FROM unnest($3::text[], $4::timestamp[], $5::numeric[], $6::timestamp[]) WITH ORDINALITY AS u(id, dv, tot, ca, ord)`,
        [t, USER, rid, dv.map(iso), tot, ca.map(iso)],
      );

    // ── TENANT pequeno: N linhas por tabela, com empates ────────────────────────────────────────
    for (const tabela of Object.keys(ids)) for (let i = 0; i < N; i++) ids[tabela].push(randomUUID());
    await inserirAudit(TENANT, ids.AuditLog, chavesComEmpates(instante) as Date[]);
    await inserirFatura(TENANT, ids.Fatura, chavesComEmpates((g) => new Date(Date.UTC(2026, 2, 1 + g, 10))) as Date[], 0);
    // Alguns ANULADO: a listagem esconde-os por omissão (D6) — o oráculo SQL também.
    const estados = ids.Lancamento.map((_, i) => (i % 17 === 0 ? 'ANULADO' : 'LANCADO'));
    await inserirLancamento(TENANT, ids.Lancamento, chavesComEmpates((g) => new Date(Date.UTC(2026, 2, 1 + g, 12))) as Date[], estados);
    // Três agrupamentos INDEPENDENTES: os empates de dataVenda não coincidem com os de total nem de createdAt.
    await inserirVenda(
      TENANT, ids.Venda,
      chavesComEmpates((g) => new Date(Date.UTC(2026, 2, 1 + g, 9))) as Date[],
      chavesComEmpates((g) => (100 + ((g * 37) % 23) * 10.5).toFixed(2)) as string[],
      chavesComEmpates(instante) as Date[],
    );

    // ── OUTRO tenant: nas MESMAS chaves (um por grupo) ──────────────────────────────────────────
    const outro = () => GRUPOS.map(() => { const id = randomUUID(); idsOutro.add(id); return id; });
    await inserirAudit(OUTRO, outro(), GRUPOS.map((_, g) => instante(g)));
    await inserirFatura(OUTRO, outro(), GRUPOS.map((_, g) => new Date(Date.UTC(2026, 2, 1 + g, 10))), 0);
    await inserirLancamento(OUTRO, outro(), GRUPOS.map((_, g) => new Date(Date.UTC(2026, 2, 1 + g, 12))), GRUPOS.map(() => 'LANCADO'));
    await inserirVenda(
      OUTRO, outro(),
      GRUPOS.map((_, g) => new Date(Date.UTC(2026, 2, 1 + g, 9))),
      GRUPOS.map((_, g) => (100 + ((g * 37) % 23) * 10.5).toFixed(2)),
      GRUPOS.map((_, g) => instante(g)),
    );

    // ── VOL: N_VOL linhas por tabela, chave em grupos de 3, inserção baralhada ─────────────────
    const serieVol = `SELECT md5($1 || i::text) AS id, i, timestamp '2026-03-02 08:00:00' + ((i - 1) / ${GRUPO_VOL}) * interval '1 second' AS k
                      FROM generate_series(1, ${N_VOL}) i ORDER BY random()`;
    await pool.query(
      `INSERT INTO "AuditLog" (id, "tenantId", action, entity, "createdAt")
       SELECT s.id, $1, 'UPDATE', 'Teste806', s.k FROM (${serieVol}) s`,
      [VOL],
    );
    await pool.query(
      `INSERT INTO "Fatura" (id, "tenantId", "serieDocumentoId", numero, "clienteId", subtotal, "baseIva", "ivaTotal",
                             total, status, "dataEmissao", "dataVencimento", "emitidoPorId", "updatedAt")
       SELECT s.id, $1, $2, 'FAT/2026/' || lpad(s.i::text, 6, '0'), 'cliente-806', 100, 100, 16, 116, 'EMITIDA', s.k, s.k, $3, now()
       FROM (${serieVol}) s`,
      [VOL, estrutura[VOL].serie, USER],
    );
    // gate-periodo: excepção — volume sintético (20 000 linhas) para medir o plano da página funda
    await pool.query(
      `INSERT INTO "Lancamento" (id, "tenantId", numero, data, tipo, origem, "diarioId", "periodoId", historico,
                                 "valorTotal", status, "periodoFiscal", "criadoPorId", "updatedAt")
       SELECT s.id, $1, lpad(s.i::text, 6, '0'), s.k, 'AUTOMATICO', 'VENDA', $2, $3, 'Teste #806', 1, 'LANCADO', '2026-03', $4, now()
       FROM (${serieVol}) s`,
      [VOL, estrutura[VOL].diario, estrutura[VOL].periodo, USER],
    );
    await pool.query(
      `INSERT INTO "Venda" (id, "tenantId", numero, "vendedorId", subtotal, total, "dataVenda", "createdAt", "updatedAt")
       SELECT s.id, $1, 'VD-806-' || s.i, $2, t.tot, t.tot, s.k, s.k, now()
       FROM (${serieVol}) s, LATERAL (SELECT ((s.i * 7919) % ${N_VOL}) / 100.0 AS tot) t`,
      [VOL, USER],
    );

    await pool.query('ANALYZE "AuditLog"; ANALYZE "Fatura"; ANALYZE "Lancamento"; ANALYZE "Venda"');
  }, 180_000);

  afterAll(async () => {
    await pool?.end();
  });

  // ─── utilitários ──────────────────────────────────────────────────────────────────────────────

  function iso(d: Date) {
    return d.toISOString().replace('T', ' ').replace('Z', '');
  }

  /** A query de listagem de uma chamada: a única com ORDER BY e LIMIT sobre a tabela. */
  async function capturar<T>(tabela: string, chamada: () => Promise<T>): Promise<{ r: T; q: QueryLog }> {
    const desde = capturadas.length;
    const r = await chamada();
    const daChamada = capturadas
      .slice(desde)
      .filter((q) => q.query.includes(`FROM "public"."${tabela}"`) && /ORDER BY/.test(q.query) && /LIMIT/.test(q.query));
    expect(daChamada, `uma query de listagem por chamada (${tabela})`).toHaveLength(1);
    return { r, q: daChamada[0] };
  }

  /** Percorre todas as páginas; devolve os ids pela ordem em que vieram. */
  async function percorrer(tabela: string, c: typeof ctx, listar: (cursor?: string) => Promise<Pagina>) {
    const vistos: string[] = [];
    let cursor: string | undefined;
    let paginas = 0;
    do {
      const { r: p } = await capturar(tabela, () => runCtx(c, () => listar(cursor)));
      expect(p.items.length).toBeLessThanOrEqual(TAKE);
      vistos.push(...p.items.map((i) => i.id));
      cursor = p.nextCursor ?? undefined;
      if (++paginas > 2_000) throw new Error('paginação não termina');
    } while (cursor);
    return { ids: vistos, paginas };
  }

  /** Ordem esperada, calculada à parte em SQL: (chave, id) na direcção pedida. A chave vem como texto. */
  async function ordemEsperada(tabela: string, coluna: string, tenantId: string, dir: Dir = 'desc', extra = '') {
    const r = await pool.query(
      `SELECT id, "${coluna}"::text AS k FROM "${tabela}" WHERE "tenantId" = $1 ${extra} ORDER BY "${coluna}" ${dir}, id ${dir}`,
      [tenantId],
    );
    return r.rows as { id: string; k: string }[];
  }

  interface Medida {
    lidas: number;
    devolvidas: number;
    execMs: number;
    texto: string;
  }

  /** Re-executa a query capturada com EXPLAIN ANALYZE (planeador por omissão). */
  async function medir(q: QueryLog): Promise<Medida> {
    const params = JSON.parse(q.params) as unknown[];
    await pool.query(q.query, params); // aquecer a cache: mede-se o plano, não o disco
    const r = await pool.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${q.query}`, params);
    const raiz = r.rows[0]['QUERY PLAN'][0];
    let lidas = 0;
    const visitar = (n: any) => {
      const filhos = n.Plans ?? [];
      if (filhos.length === 0 && !/^\(id = /.test(n['Index Cond'] ?? '')) {
        lidas += ((n['Actual Rows'] ?? 0) + (n['Rows Removed by Filter'] ?? 0)) * (n['Actual Loops'] ?? 1);
      }
      filhos.forEach(visitar);
    };
    visitar(raiz.Plan);
    const t = await pool.query(`EXPLAIN (ANALYZE, BUFFERS) ${q.query}`, params);
    return {
      lidas,
      devolvidas: raiz.Plan['Actual Rows'],
      execMs: raiz['Execution Time'],
      texto: t.rows.map((x) => x['QUERY PLAN']).join('\n'),
    };
  }

  function gravar(ficheiro: string, titulo: string, q: QueryLog, m: Medida, profundidade: number) {
    if (GRAVAR !== 'antes' && GRAVAR !== 'depois') return;
    const destino = path.resolve(process.cwd(), '../../perf/explain', `${ficheiro}-${GRAVAR}.txt`);
    const cabecalho = [
      `-- #806 — ${titulo} (${GRAVAR === 'antes' ? 'sem' : 'com'} o tecto na chave de ordenação)`,
      `-- Capturada do serviço real (evento \`query\` do Prisma) e re-executada pelo pg com os mesmos parâmetros;`,
      `-- test/integration/paginacao-funda-806.test.ts, Postgres 17 efémero (Testcontainers).`,
      `-- Volume: ${N_VOL} linhas do tenant (chave em grupos de ${GRUPO_VOL}); cursor na posição ${profundidade} (90 %); take ${TAKE}.`,
      `-- Linhas lidas pelo varrimento: ${m.lidas}; devolvidas: ${m.devolvidas}; Execution Time: ${m.execMs.toFixed(3)} ms.`,
      `-- SQL: ${q.query}`,
      `-- Parâmetros: ${q.params}`,
      '',
    ].join('\n');
    writeFileSync(destino, `${cabecalho}${m.texto}\n`);
  }

  // ─── (1) Correcção — TENANT pequeno, todas as páginas ───────────────────────────────────────

  it('semeou o que o oráculo assume (empates maiores do que uma página, três tenants)', async () => {
    expect(Math.max(...GRUPOS)).toBeGreaterThan(TAKE * 2);
    for (const t of Object.keys(ids)) {
      const r = await pool.query(`SELECT count(*)::int AS n FROM "${t}" WHERE "tenantId" = $1`, [VOL]);
      expect(r.rows[0].n, `${t} no tenant de volume`).toBe(N_VOL);
    }
  });

  interface Caso {
    tabela: string;
    coluna: string;
    dir: Dir;
    extra?: string;
    listar: (c: typeof ctx) => (cursor?: string) => Promise<Pagina>;
  }

  const CASOS: Caso[] = [
    { tabela: 'AuditLog', coluna: 'createdAt', dir: 'desc', listar: (c) => (cursor) => audit.listar({ take: TAKE, cursor }, c) },
    { tabela: 'Fatura', coluna: 'dataEmissao', dir: 'desc', listar: (c) => (cursor) => faturacao.listarFaturas({ take: TAKE, cursor }, c) },
    {
      tabela: 'Lancamento', coluna: 'data', dir: 'desc', extra: `AND status <> 'ANULADO'`,
      listar: (c) => (cursor) => contab.listarLancamentos({ take: TAKE, cursor }, c),
    },
    ...(['dataVenda', 'total', 'createdAt'] as const).flatMap((orderBy) =>
      (['desc', 'asc'] as const).map((order): Caso => ({
        tabela: 'Venda', coluna: orderBy, dir: order,
        listar: (c) => (cursor) => vendas.listar({ take: TAKE, cursor, orderBy, order }, c),
      })),
    ),
  ];

  const nomeCaso = (c: Caso) => `${c.tabela} (${c.coluna} ${c.dir})`;

  for (const caso of CASOS) {
    it(`${nomeCaso(caso)}: todas as páginas = o conjunto, uma vez cada, na ordem (chave, id) do SQL`, async () => {
      const esperada = (await ordemEsperada(caso.tabela, caso.coluna, TENANT, caso.dir, caso.extra ?? '')).map((x) => x.id);
      const p = await percorrer(caso.tabela, ctx, caso.listar(ctx));
      expect(new Set(p.ids).size, 'repetidos').toBe(p.ids.length);
      expect(p.ids.filter((id) => idsOutro.has(id)), 'linhas de outro tenant').toEqual([]);
      expect(p.ids).toEqual(esperada);
      expect(p.paginas).toBe(Math.max(1, Math.ceil(esperada.length / TAKE)));
      if (!caso.extra) expect([...p.ids].sort()).toEqual([...ids[caso.tabela]].sort());
    });
  }

  for (const caso of CASOS) {
    it(`${nomeCaso(caso)}: cursor com o id de OUTRO tenant não traz linhas desse tenant`, async () => {
      const r = await pool.query(`SELECT id FROM "${caso.tabela}" WHERE "tenantId" = $1 LIMIT 1 OFFSET 5`, [OUTRO]);
      const alheio = r.rows[0].id as string;
      const p = await runCtx(ctx, () => caso.listar(ctx)(alheio));
      const doTenant = new Set(ids[caso.tabela]);
      for (const linha of p.items) {
        expect(idsOutro.has(linha.id), `linha de outro tenant (${linha.id})`).toBe(false);
        expect(doTenant.has(linha.id), `linha fora do tenant (${linha.id})`).toBe(true);
      }
    });
  }

  // ─── (2) Desempenho — página funda com volume ───────────────────────────────────────────────

  interface CasoVol {
    ficheiro: string;
    titulo: string;
    tabela: string;
    coluna: string;
    dir: Dir;
    listar: (cursor: string) => Promise<Pagina>;
    /** Há índice (tenantId, chave)? Sem ele o tecto não tem por onde limitar o varrimento. */
    indexada: boolean;
  }

  const CASOS_VOL: CasoVol[] = [
    {
      ficheiro: 'q21-auditlog-pagina-funda', titulo: 'auditService.listar, página funda (createdAt DESC)',
      tabela: 'AuditLog', coluna: 'createdAt', dir: 'desc', indexada: true,
      listar: (cursor) => audit.listar({ take: TAKE, cursor }, ctxVol),
    },
    {
      ficheiro: 'q22-fatura-pagina-funda', titulo: 'listarFaturas, página funda (dataEmissao DESC)',
      tabela: 'Fatura', coluna: 'dataEmissao', dir: 'desc', indexada: true,
      listar: (cursor) => faturacao.listarFaturas({ take: TAKE, cursor }, ctxVol),
    },
    {
      ficheiro: 'q23-lancamento-pagina-funda', titulo: 'listarLancamentos, página funda (data DESC)',
      tabela: 'Lancamento', coluna: 'data', dir: 'desc', indexada: true,
      listar: (cursor) => contab.listarLancamentos({ take: TAKE, cursor }, ctxVol),
    },
    {
      ficheiro: 'q24-venda-datavenda-desc-pagina-funda', titulo: 'vendaService.listar, página funda (dataVenda DESC)',
      tabela: 'Venda', coluna: 'dataVenda', dir: 'desc', indexada: true,
      listar: (cursor) => vendas.listar({ take: TAKE, cursor, orderBy: 'dataVenda', order: 'desc' }, ctxVol),
    },
    {
      ficheiro: 'q25-venda-datavenda-asc-pagina-funda', titulo: 'vendaService.listar, página funda (dataVenda ASC)',
      tabela: 'Venda', coluna: 'dataVenda', dir: 'asc', indexada: true,
      listar: (cursor) => vendas.listar({ take: TAKE, cursor, orderBy: 'dataVenda', order: 'asc' }, ctxVol),
    },
    {
      ficheiro: 'q26-venda-total-desc-pagina-funda', titulo: 'vendaService.listar, página funda (total DESC, sem índice)',
      tabela: 'Venda', coluna: 'total', dir: 'desc', indexada: false,
      listar: (cursor) => vendas.listar({ take: TAKE, cursor, orderBy: 'total', order: 'desc' }, ctxVol),
    },
  ];

  /*
   * Tecto por página: o índice (tenantId, chave) começa no valor X do cursor e lê, além das take+1
   * (+1 do OFFSET) linhas, as do grupo de empate de X que ficam acima do cursor (o filtro do cursor
   * descarta-as). Os índices não têm `id`: a ordem (chave, id) sai de um Incremental Sort, que lê o
   * grupo da última linha por inteiro e mais uma — folga de um grupo. Sem o tecto, o varrimento lê
   * tudo o que está acima do cursor (~18 000 linhas) ou a tabela inteira (Seq Scan + Sort).
   */
  for (const caso of CASOS_VOL) {
    it(`${caso.titulo}: ${caso.indexada ? 'lê take+2 + empates do cursor, nunca as ~18 000 linhas acima dele' : 'regista o plano (sem índice na chave, o tecto não limita o varrimento)'}`, async () => {
      const ordem = await ordemEsperada(caso.tabela, caso.coluna, VOL, caso.dir);
      expect(ordem).toHaveLength(N_VOL);
      const i = Math.floor(N_VOL * 0.9);
      const cursor = ordem[i].id;
      let empatesAcima = 0;
      for (let j = i - 1; j >= 0 && ordem[j].k === ordem[i].k; j--) empatesAcima++;

      const { r: p, q } = await capturar(caso.tabela, () => runCtx(ctxVol, () => caso.listar(cursor)));
      // A página continua a ser a certa (a página funda é também um caso de correcção).
      expect(p.items.map((x) => x.id)).toEqual(ordem.slice(i + 1, i + 1 + TAKE).map((x) => x.id));

      const m = await medir(q);
      gravar(caso.ficheiro, caso.titulo, q, m, i);
      const tecto = TAKE + 2 + empatesAcima + GRUPO_VOL + 1;
      console.info(
        `[#806] ${caso.ficheiro}: lidas=${m.lidas} (tecto ${tecto}) devolvidas=${m.devolvidas} exec=${m.execMs.toFixed(3)} ms`,
      );
      expect(m.devolvidas).toBeLessThanOrEqual(TAKE + 1);
      if (caso.indexada) {
        expect(m.lidas, `${caso.tabela}: linhas lidas na página funda (tecto ${tecto}, profundidade ${i})`).toBeLessThanOrEqual(tecto);
      }
    });
  }
});
