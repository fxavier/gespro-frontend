/**
 * #754 — a venda só pede o seu número no fim da transacção. O que isso não pode estragar:
 *  1. uma venda parada no stock não pára as outras (a série é de todo o tenant);
 *  2. uma falha em QUALQUER fase não deixa nada gravado nem um número gasto;
 *  3. o id que ocupa o lugar do número enquanto não há um nunca se grava nem sai como texto;
 *  4. a chave de idempotência continua a devolver a MESMA venda, também sobre a última unidade.
 *
 * Escrito pelo VERIFICADOR; um agente de implementação que o altere é BLOCKER.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { codigo, comTrancaSegura, criarArbitro, esperarPorTranca } from './helpers/corrida';
import { carregar, criarMundo, recusa, type Modulos, type Mundo } from './helpers/mundo-comissoes';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

const h = vi.hoisted(() => ({ user: { emailVerificado: true } as Record<string, unknown> }));
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => ({ user: h.user })) }));
vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
  unstable_cache: (fn: unknown) => fn,
}));

describe.skipIf(skip)('#754 — o número da venda é a última coisa a pedir', () => {
  let m: Modulos;
  let w: Mundo;
  let o: Mundo;
  let arbitro: any;
  let clienteId: string;
  let tabelas: string[];
  let chaves = 0;
  const novaChave = () => `chave-754-${Date.now()}-${++chaves}`;

  const item = (produtoId: string, quantidade = 1) => ({ produtoId, nomeProduto: 'Artigo', quantidade, precoUnitario: 1000, desconto: 0, taxaIva: 0.16 });
  const ordem = (numero: string) => Number(numero.match(/(\d+)$/)![1]);
  const proximo = async (tipo: string, x = w): Promise<number> => {
    const ano = new Date(Date.now() + 2 * 3_600_000).getUTCFullYear();
    return (await m.db.serieDocumento.findFirstOrThrow({ where: { tenantId: x.T, tipo, ano, ativo: true } })).proximoNumero;
  };

  beforeAll(async () => {
    m = await carregar();
    arbitro = criarArbitro();
    w = await criarMundo(m);
    o = await criarMundo(m);
    clienteId = (
      await m.db.cliente.create({
        data: { tenantId: w.T, nome: 'Cliente 754', tipo: 'JURIDICA', nuit: '400007541', email: `c754-${w.T}@t.mz`, telefone: '840007541', codigo: 'CLI-754', diasPagamento: 30, limiteCreditoMT: 100 },
      })
    ).id;
    tabelas = (
      await m.db.$queryRaw`
        SELECT c.table_name AS t FROM information_schema.columns c JOIN information_schema.tables b USING (table_schema, table_name)
        WHERE c.table_schema = current_schema() AND c.column_name = 'tenantId' AND b.table_type = 'BASE TABLE' ORDER BY 1`
    ).map((l: any) => l.t);
    expect(tabelas.length).toBeGreaterThan(100);
  }, 180_000);
  afterAll(async () => {
    await arbitro?.$disconnect();
  });

  /** Contagem e md5 de todas as linhas do tenant, tabela a tabela. */
  async function fotografia(T = w.T): Promise<Record<string, string>> {
    const sql = tabelas.map(
      (t) => `SELECT '${t}' AS t, count(*)::text || ':' || coalesce(md5(string_agg(x::text, '|' ORDER BY x::text)), '') AS f FROM "${t}" x WHERE "tenantId" = $1`,
    );
    const linhas: Array<{ t: string; f: string }> = await m.db.$queryRawUnsafe(sql.join(' UNION ALL '), T);
    return Object.fromEntries(linhas.map((l) => [l.t, l.f]));
  }

  // ── 1. a série não espera pelo stock ─────────────────────────────────────────

  it.each(['POS', 'ENCOMENDA'])('uma venda %s parada no stock não tranca série nenhuma: outra venda do tenant passa', async (origem) => {
    let parada!: Promise<any>;
    let passou: any;
    await arbitro.$transaction(
      async (tx: any) => {
        await tx.$queryRaw`SELECT id FROM "SaldoStock" WHERE "produtoId" = ${w.artigoA} AND "tenantId" = ${w.T} FOR UPDATE`;
        parada = w.vender(1, 1000, { origem });
        expect(await esperarPorTranca(arbitro, 1)).toBe(1);
        passou = await Promise.race([
          w.vender(1, 1000, { itens: [item(w.artigoB)] }),
          new Promise((r) => setTimeout(() => r('À ESPERA DA SÉRIE'), 4000)),
        ]);
      },
      { timeout: 30_000 },
    );
    const venda = await parada;
    expect(passou).not.toBe('À ESPERA DA SÉRIE');
    expect(ordem(venda.numero), 'os números saem pela ordem de quem acaba, sem lacunas').toBe(ordem(passou.numero) + 1);
  });

  // ── 2. falhas injectadas em cada fase ────────────────────────────────────────

  /** Gatilho que rebenta na base, só neste tenant; tirado no fim. */
  async function comFalha<R>(quando: string, tabela: string, condicao: string, f: () => Promise<R>): Promise<R> {
    await m.db.$executeRawUnsafe(
      `CREATE OR REPLACE FUNCTION falha_754() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'FALHA_754'; END $$`,
    );
    const adiado = quando.startsWith('COMMIT');
    await m.db.$executeRawUnsafe(
      `CREATE ${adiado ? 'CONSTRAINT ' : ''}TRIGGER falha_754 ${adiado ? 'AFTER INSERT' : `BEFORE ${quando}`} ON "${tabela}"
       ${adiado ? 'DEFERRABLE INITIALLY DEFERRED' : ''} FOR EACH ROW WHEN (NEW."tenantId" = '${w.T}' ${condicao}) EXECUTE FUNCTION falha_754()`,
    );
    try {
      return await f();
    } finally {
      await m.db.$executeRawUnsafe(`DROP TRIGGER falha_754 ON "${tabela}"`);
    }
  }

  const FASES: Array<[fase: string, quando: string, tabela: string, condicao?: string]> = [
    ['stock: saldo', 'UPDATE', 'SaldoStock'],
    ['stock: movimento', 'INSERT', 'MovimentoStock'],
    ['stock: movimento do segundo artigo', 'INSERT', 'MovimentoStock', `AND NEW."produtoId" = '%B%'`],
    ['venda', 'INSERT', 'Venda'],
    ['venda: itens', 'INSERT', 'ItemVenda'],
    ['venda: pagamentos', 'INSERT', 'PagamentoVenda'],
    ['venda: histórico', 'INSERT', 'HistoricoEstadoVenda'],
    ['comissão', 'INSERT', 'Comissao'],
    ['número da venda', 'UPDATE', 'SerieDocumento', `AND NEW.tipo = 'VENDA'`],
    ['número do documento', 'UPDATE', 'SerieDocumento', `AND NEW.tipo = 'FATURA_RECIBO'`],
    ['documento', 'INSERT', 'Fatura'],
    ['documento: linhas', 'INSERT', 'LinhaFatura'],
    ['lançamento', 'INSERT', 'Lancamento'],
    ['lançamento: partidas', 'INSERT', 'PartidaLancamento'],
    ['documento: ligação ao lançamento', 'UPDATE', 'Fatura'],
    ['trilho do documento', 'INSERT', 'AuditLog', `AND NEW.entity = 'Fatura'`],
    ['venda: número e documento', 'UPDATE', 'Venda'],
    ['caixa', 'INSERT', 'MovimentoCaixa'],
    ['commit', 'COMMIT', 'Venda'],
  ];

  it.each(FASES)('falha em «%s»: nada fica gravado e a venda seguinte leva o número seguinte', async (_f, quando, tabela, condicao = '') => {
    const pos = () => w.vender(1, 1000, { itens: [item(w.artigoA), item(w.artigoB)], pagamentos: [{ tipo: 'DINHEIRO', valor: 2320 }] });
    const antes = await fotografia();
    const [nv, nf] = [await proximo('VENDA'), await proximo('FATURA_RECIBO')];

    const erro = await comFalha(quando, tabela, condicao.replace('%B%', w.artigoB), () => pos().then(() => 'GRAVOU', (e) => `${e} ${JSON.stringify(e)}`));
    expect(erro, 'a falha injectada tem de ter sido atingida').toContain('FALHA_754');
    expect(await fotografia()).toEqual(antes);

    const v = await pos();
    const fr = await m.db.fatura.findFirstOrThrow({ where: { id: v.faturaId } });
    expect([ordem(v.numero), ordem(fr.numero)]).toEqual([nv, nf]);
  });

  it('um documento emitido sem pedir o número da venda é recusado, e nada fica', async () => {
    const { VendaService } = (await import('@/server/services/comercial/venda.service')) as any;
    const real: any = m.comercial.vendaService;
    const esquecido = new VendaService(
      real.stockService,
      real.caixaService,
      { ...real.faturacaoService, emitirDocumentoEmTx: (tx: any, i: any, c: any, op: any) => m.faturacao.emitirDocumentoEmTx(tx, i, c, { ...op, antesDeNumerar: undefined }) },
      real.comissaoService,
    );
    const input = m.validacoes.CreateVendaSchema.parse({
      origem: 'POS', vendedorId: w.U, sessaoPOSId: w.sessaoPOSId, sessaoCaixaId: w.sessaoCaixaId, localizacaoOrigemId: w.loc,
      itens: [item(w.artigoA)], pagamentos: [{ tipo: 'DINHEIRO', valor: 1160 }],
    });
    const antes = await fotografia();
    await expect(w.run(() => esquecido.criar(input, w.ctx))).rejects.toThrow(/sem receber o seu número/);
    expect(await fotografia()).toEqual(antes);
  });

  // ── 3. o número provisório ───────────────────────────────────────────────────

  /** Todos os sítios (coluna ou chave JSON) de `valor` cujo texto contém o id, com o texto encontrado. */
  function ocorrencias(valor: unknown, id: string, sitio = ''): Array<[string, string]> {
    if (typeof valor === 'string') return valor.includes(id) ? [[sitio, valor]] : [];
    if (valor === null || typeof valor !== 'object') return [];
    return Object.entries(valor).flatMap(([k, v]) => ocorrencias(v, id, Array.isArray(valor) ? sitio : k));
  }
  /** O id só pode aparecer inteiro e num campo de id: nunca num número, descrição, histórico ou mensagem. */
  const foraDoSitio = (valor: unknown, id: string) =>
    ocorrencias(valor, id).filter(([sitio, texto]) => texto !== id || !/(^id|Id)$/.test(sitio));

  it.each([
    ['POS pago em numerário', () => ({})],
    ['POS misto, transferência e numerário', () => ({ pagamentos: [{ tipo: 'TRANSFERENCIA', valor: 1000 }, { tipo: 'DINHEIRO', valor: 160 }] })],
    // O limite de crédito é 100: passa a 1160 e sai com aviso.
    ['POS a crédito, acima do limite', () => ({ clienteId, pagamentos: [{ tipo: 'CREDITO', valor: 1160 }] })],
    ['ENCOMENDA', () => ({ origem: 'ENCOMENDA', sessaoPOSId: undefined, sessaoCaixaId: undefined })],
    ['MANUAL', () => ({ origem: 'MANUAL', sessaoPOSId: undefined, sessaoCaixaId: undefined })],
  ])('%s: o id da venda nunca aparece no lugar do número — na base, no trilho ou no retorno da action', async (_n, extra) => {
    const { criarVenda } = await import('@/server/actions/vendas.actions');
    h.user = { id: w.U, tenantId: w.T, permissions: ['pos:operar'], acesso: 'aberto', emailVerificado: true };
    const n = await proximo('VENDA');
    const r: any = await criarVenda({
      origem: 'POS', vendedorId: w.U, sessaoPOSId: w.sessaoPOSId, sessaoCaixaId: w.sessaoCaixaId, localizacaoOrigemId: w.loc,
      itens: [item(w.artigoA)], pagamentos: [{ tipo: 'DINHEIRO', valor: 1160 }], ...extra(),
    } as any);
    h.user = { emailVerificado: true };
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const id: string = r.data.id;

    expect(ordem(r.data.numero)).toBe(n);
    expect(foraDoSitio(r, id)).toEqual([]);
    expect((await m.db.venda.findFirstOrThrow({ where: { id } })).numero).toBe(r.data.numero);

    const achados: string[] = [];
    let vistos = 0;
    for (const t of tabelas) {
      const linhas: Array<{ j: unknown }> = await m.db.$queryRawUnsafe(
        `SELECT to_jsonb(x) AS j FROM "${t}" x WHERE "tenantId" = $1 AND x::text LIKE '%' || $2 || '%'`, w.T, id,
      );
      vistos += linhas.length;
      for (const { j } of linhas) achados.push(...foraDoSitio(j, id).map(([sitio, texto]) => `${t}.${sitio}=${texto}`));
    }
    expect(vistos, 'a pesquisa tem de encontrar pelo menos a venda, o item, o pagamento e o histórico').toBeGreaterThan(3);
    expect(achados).toEqual([]);
  });

  // ── 4. idempotência sobre a última unidade ───────────────────────────────────

  describe('última unidade', () => {
    let seq = 0;
    /** Artigo novo com UMA unidade. */
    async function ultima(x = w): Promise<string> {
      const { categoriaId } = await m.db.produto.findFirstOrThrow({ where: { id: x.artigoA } });
      const sku = `ULT-${++seq}`;
      const p = await m.db.produto.create({
        data: { tenantId: x.T, sku, nome: sku, categoriaId, unidadeMedida: 'UN', precoVenda: 1000, precoCompra: 700, margemLucro: 0.3, taxaIva: 0.16 },
      });
      await m.db.saldoStock.create({ data: { tenantId: x.T, produtoId: p.id, varianteProdutoId: '', localizacaoId: x.loc, saldo: 1, saldoReservado: 0 } });
      return p.id;
    }
    /** As tentativas passam todas a leitura da chave e param no saldo; o árbitro liberta-as juntas. */
    async function emCorrida(p: string, tentativas: Array<() => Promise<any>>) {
      const r = await comTrancaSegura<any>(
        arbitro, (tx) => tx.$queryRaw`SELECT id FROM "SaldoStock" WHERE "produtoId" = ${p} FOR UPDATE`, tentativas.length,
        () => tentativas.map((f) => f()),
      );
      expect(r.bloqueados, 'todas as tentativas têm de estar à espera do saldo').toBe(tentativas.length);
      expect((await m.db.saldoStock.findMany({ where: { produtoId: p } })).map((s: any) => Number(s.saldo)), 'stock nunca negativo').toEqual([0]);
      expect(await m.db.movimentoStock.count({ where: { produtoId: p } }), 'a unidade saiu uma só vez').toBe(1);
      return r.resultados;
    }
    const vender = (p: string, chaveIdempotencia: string, x = w, extra = {}) => () =>
      x.vender(1, 1000, { itens: [item(p)], chaveIdempotencia, ...extra });

    it('mesma chave: todas recebem a MESMA venda, e há um só número gasto', async () => {
      const [p, k, n] = [await ultima(), novaChave(), await proximo('VENDA')];
      const r = await emCorrida(p, [vender(p, k), vender(p, k), vender(p, k)]);
      expect(r.map(codigo)).toEqual([undefined, undefined, undefined]);
      expect(new Set(r.map((x: any) => x.value.id)).size).toBe(1);
      expect(await proximo('VENDA')).toBe(n + 1);
    });

    it('chave DIFERENTE: a segunda recebe STOCK_INSUFICIENTE', async () => {
      const p = await ultima();
      const r = await emCorrida(p, [vender(p, novaChave()), vender(p, novaChave())]);
      expect(r.map(codigo).sort()).toEqual(['STOCK_INSUFICIENTE', undefined]);
    });

    it('mesma chave com OUTRO conteúdo: CHAVE_IDEMPOTENCIA_REUTILIZADA, nunca a venda do outro pedido', async () => {
      const [p, k] = [await ultima(), novaChave()];
      const outro = { itens: [{ ...item(p), precoUnitario: 500 }], pagamentos: [{ tipo: 'DINHEIRO', valor: 580 }] };
      const r = await emCorrida(p, [vender(p, k), vender(p, k, w, outro)]);
      expect(r.map(codigo).sort()).toEqual(['CHAVE_IDEMPOTENCIA_REUTILIZADA', undefined]);
    });

    it('a chave de OUTRO tenant não devolve nada alheio: sem stock, é recusa', async () => {
      const [p, po, k] = [await ultima(), await ultima(o), novaChave()];
      const minha = await vender(p, k)();
      await vender(po, novaChave(), o)();
      expect(await recusa(vender(po, k, o))).toBe('STOCK_INSUFICIENTE');
      const repetida = await vender(p, k)();
      expect(repetida.id).toBe(minha.id);
      expect(await m.db.venda.count({ where: { tenantId: o.T, chaveIdempotencia: k } })).toBe(0);
    });
  });
});
