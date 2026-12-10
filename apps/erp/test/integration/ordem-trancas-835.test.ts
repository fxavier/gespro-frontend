/**
 * Ordem global de trancas (#835, #754) — corridas DETERMINISTAS contra Postgres real.
 *
 * Deadlock da issue: a venda POS trancava o saldo e depois a série e o diário; a anulação, a devolução
 * e a troca do mesmo artigo numeravam e lançavam a nota de crédito (diário) e só depois mexiam no
 * saldo. Cada caso põe as duas transacções, por ordem conhecida, à espera de uma linha que o árbitro
 * segura, e liberta. Com a ordem antiga o Postgres mata uma delas (40P01); com a ordem única as duas
 * cumprem. `Promise.all` sozinho seria sorte.
 *
 * Escrito pelo VERIFICADOR; um agente de implementação que o altere é BLOCKER.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { codigo, comLinhaSeguraEmFila, comTrancaSegura, criarArbitro, esperarPorTranca } from './helpers/corrida';
import { carregar, criarMundo, type Modulos, type Mundo } from './helpers/mundo-comissoes';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => ({ user: { emailVerificado: true } })) }));

describe.skipIf(skip)('#835 — ordem global de trancas', () => {
  let m: Modulos;
  let w: Mundo;
  let arbitro: any;
  let stock: any;
  let encomendas: any;
  let compras: any;
  let contagens: any;
  let producao: any;
  /** Três artigos por ordem crescente de id, para que os cruzamentos não dependam da sorte do cuid. */
  let P: string[];
  let L2: string;
  let clienteId: string;
  let fornecedorId: string;

  /** Como `codigo`, mas diz 40P01 quando foi o Postgres a matar a transacção. */
  const desfecho = (r: PromiseSettledResult<unknown>): string | undefined =>
    r.status === 'rejected' && /40P01|deadlock detected/.test(`${r.reason} ${JSON.stringify(r.reason)}`) ? '40P01' : codigo(r);

  const serie = async (tipo: string): Promise<any> => {
    const ano = new Date(Date.now() + 2 * 3_600_000).getUTCFullYear();
    return m.db.serieDocumento.findFirstOrThrow({ where: { tenantId: w.T, tipo, ano, ativo: true } });
  };
  const saldo = async (produtoId: string, localizacaoId = w.loc): Promise<number> =>
    Number((await m.db.saldoStock.findFirst({ where: { tenantId: w.T, produtoId, localizacaoId } }))?.saldo ?? 0);
  const saldoId = async (produtoId: string, localizacaoId = w.loc): Promise<string> =>
    (await m.db.saldoStock.findFirstOrThrow({ where: { tenantId: w.T, produtoId, localizacaoId } })).id;

  const item = (produtoId: string, quantidade = 1) => ({ produtoId, nomeProduto: 'Artigo', quantidade, precoUnitario: 1000, desconto: 0, taxaIva: 0.16 });
  const venderArtigos = (ids: string[]) =>
    w.vender(1, 1000, { itens: ids.map((p) => item(p)), pagamentos: [{ tipo: 'DINHEIRO', valor: 1160 * ids.length }] });

  /** As duas correm em fila atrás da linha que o árbitro segura; nenhuma pode ser recusada. */
  async function cruzar(tabela: string, id: string, a: () => Promise<any>, b: () => Promise<any>) {
    const r = await comLinhaSeguraEmFila<any>(arbitro, tabela, id, [a, b]);
    expect(r.bloqueados, 'as duas transacções têm de estar à espera quando o árbitro liberta').toBe(2);
    expect(r.resultados.map(desfecho), 'as duas têm de cumprir').toEqual([undefined, undefined]);
    return r.resultados.map((x) => (x as PromiseFulfilledResult<any>).value);
  }

  beforeAll(async () => {
    m = await carregar();
    arbitro = criarArbitro();
    stock = await import('@/server/services/inventario/stock.service');
    encomendas = (await import('@/server/services/comercial') as any).encomendaService;
    compras = ((await import('@/server/services/compras/compras.service')) as any).comprasService;
    contagens = await import('@/server/services/inventario/contagem-stock.service');
    producao = ((await import('@/server/services/pessoas-projetos/producao.service')) as any).OrdemProducaoService;

    w = await criarMundo(m);
    const base = await m.db.produto.findFirstOrThrow({ where: { id: w.artigoA } });
    P = ['1', '2', '3'].map((n) => `c835art${n}${Date.now()}`);
    // Saldos criados ao contrário: quem os percorrer pela ordem em que a base os devolve cruza-se com quem ordena.
    for (const id of [...P].reverse()) {
      await m.db.produto.create({
        data: { id, tenantId: w.T, sku: id, nome: id, categoriaId: base.categoriaId, unidadeMedida: 'UN', precoVenda: 1000, precoCompra: 700, margemLucro: 0.3, taxaIva: 0.16 },
      });
      await m.db.saldoStock.create({ data: { tenantId: w.T, produtoId: id, varianteProdutoId: '', localizacaoId: w.loc, saldo: 1000, saldoReservado: 0 } });
    }
    L2 = (await m.db.localizacao.create({ data: { tenantId: w.T, codigo: 'Z2', nome: 'Loja', tipo: 'ARMAZEM', ativa: true } })).id;
    await m.db.saldoStock.create({ data: { tenantId: w.T, produtoId: P[0], varianteProdutoId: '', localizacaoId: L2, saldo: 100, saldoReservado: 0 } });
    clienteId = (
      await m.db.cliente.create({
        data: { tenantId: w.T, nome: 'Cliente 835', tipo: 'JURIDICA', nuit: '400008351', email: `c835-${w.T}@t.mz`, telefone: '840008351', codigo: 'CLI-835', diasPagamento: 30, limiteCreditoMT: 1_000_000 },
      })
    ).id;
    fornecedorId = (
      await m.db.fornecedor.create({
        data: { tenantId: w.T, codigo: 'FOR-835', nome: 'Fornecedor 835', tipo: 'PESSOA_JURIDICA', nuit: `4${String(Date.now()).slice(-8)}`, email: `f835-${w.T}@t.mz` },
      })
    ).id;
  }, 180_000);

  afterAll(async () => {
    await arbitro?.$disconnect();
  });

  // ── venda × o que desfaz uma venda do mesmo artigo ───────────────────────────

  const desfazer: Array<[string, (v: any) => Promise<() => Promise<any>>]> = [
    ['anulação', async (v) => () => w.anular(v.id)],
    ['devolução', async (v) => { const d = await w.devolucaoAprovada(v, 1); return () => w.processarDevolucao(d); }],
    ['troca', async (v) => { const d = await w.devolucaoAprovada(v, 1); return () => w.trocar(d, 1000); }],
  ];

  it.each(desfazer)('venda POS primeiro, %s do mesmo artigo a seguir: as duas cumprem', async (_n, preparar) => {
    const outra = await preparar(await w.vender(1));
    const s = await serie('FATURA_RECIBO');
    const antes = await saldo(w.artigoA);
    // A venda pára a pedir o número do documento, com o saldo na mão.
    const [venda] = await cruzar('SerieDocumento', s.id, () => w.vender(3), outra);
    expect(await saldo(w.artigoA), '−3 da venda, +1 do que se desfez').toBe(antes - 2);
    expect(venda.numero).toMatch(/\d{6}$/);
  });

  it.each(desfazer)('%s primeiro, venda POS do mesmo artigo a seguir: as duas cumprem', async (_n, preparar) => {
    const outra = await preparar(await w.vender(1));
    const antes = await saldo(w.artigoA);
    // A partida da NC refere a 711: segura essa conta, quem desfaz pára já com o diário de vendas na mão.
    const conta = await m.db.contaPGC.findFirstOrThrow({ where: { tenantId: w.T, codigo: '711' } });
    await cruzar('ContaPGC', conta.id, outra, () => w.vender(3));
    expect(await saldo(w.artigoA)).toBe(antes - 2);
  });

  // ── séries ───────────────────────────────────────────────────────────────────

  it.each([['venda primeiro'], ['troca primeiro']])('troca × venda de artigos DIFERENTES, só as séries em disputa (%s)', async (ordem) => {
    const d = await w.devolucaoAprovada(await w.vender(1), 1);
    const s = await serie('FATURA_RECIBO');
    const troca = () => w.trocar(d, 1000);
    const venda = () => venderArtigos([P[0]]);
    await (ordem === 'venda primeiro' ? cruzar('SerieDocumento', s.id, venda, troca) : cruzar('SerieDocumento', s.id, troca, venda));
  });

  // ── artigos em ordem AB e BA ─────────────────────────────────────────────────

  const ab = () => [P[0], P[1], P[2]];
  const ba = () => [P[2], P[1], P[0]];

  it('duas vendas com os artigos em ordem AB e BA', async () => {
    const antes = await Promise.all(P.map((p) => saldo(p)));
    await cruzar('SaldoStock', await saldoId(P[1]), () => venderArtigos(ab()), () => venderArtigos(ba()));
    expect(await Promise.all(P.map((p) => saldo(p)))).toEqual(antes.map((x) => x - 2));
  });

  const encomenda = async (ids: string[]): Promise<string> => {
    const input = m.validacoes.CreateEncomendaSchema.parse({ clienteId, itens: ids.map((p) => item(p)) });
    return (await w.run(() => encomendas.criar(input, w.ctx)) as any).id;
  };
  const confirmar = (id: string) => w.run(() => encomendas.transitar({ encomendaId: id, paraStatus: 'CONFIRMADA', localizacaoId: w.loc }, w.ctx));

  it('confirmar duas encomendas AB e BA; depois converter uma e cancelar a outra', async () => {
    const [e1, e2] = [await encomenda(ab()), await encomenda(ba())];
    const antes = await Promise.all(P.map((p) => saldo(p)));
    const x = await saldoId(P[1]);
    await cruzar('SaldoStock', x, () => confirmar(e1), () => confirmar(e2));
    await cruzar(
      'SaldoStock', x,
      () => w.run(() => encomendas.converterEmVenda(e1, [{ tipo: 'CREDITO', valor: 3480 }], w.ctx, {})),
      () => w.run(() => encomendas.transitar({ encomendaId: e2, paraStatus: 'CANCELADA', motivo: 'Engano' }, w.ctx)),
    );
    expect(await Promise.all(P.map((p) => saldo(p)))).toEqual(antes.map((v) => v - 1));
    const reservado = await m.db.saldoStock.aggregate({ where: { tenantId: w.T, produtoId: { in: P } }, _sum: { saldoReservado: true } });
    expect(Number(reservado._sum.saldoReservado)).toBe(0);
  });

  const pedido = async (ids: string[]) => {
    const p: any = await w.run(() =>
      compras.criarPedido(
        {
          fornecedorId, data: new Date(), condicoesPagamento: '30 dias', prazoEntregaDias: 10,
          dataEntregaPrevista: new Date(Date.now() + 864e6), enderecoEntrega: 'Maputo',
          itens: ids.map((produtoId) => ({ produtoId, descricao: produtoId, quantidade: 5, unidadeMedida: 'UN', precoUnitario: 300, desconto: 0, taxaIva: 0.16 })),
        },
        w.ctx,
      ),
    );
    await m.db.pedidoCompra.update({ where: { id: p.id }, data: { status: 'EM_TRANSITO' } });
    const itens = await m.db.itemPedidoCompra.findMany({ where: { pedidoCompraId: p.id } });
    return () =>
      w.run(() =>
        compras.registarRecebimento(
          {
            pedidoCompraId: p.id, data: new Date(), numeroDocumento: `GR-${p.id}`,
            itens: ids.map((produtoId) => ({
              itemPedidoCompraId: itens.find((i: any) => i.produtoId === produtoId).id,
              localizacaoDestinoId: w.loc, quantidadeRecebida: 5, quantidadeAceita: 5, quantidadeRejeitada: 0,
            })),
          },
          w.ctx,
        ),
      );
  };

  it('duas recepções AB e BA, e uma recepção contra uma venda', async () => {
    const antes = await Promise.all(P.map((p) => saldo(p)));
    const x = await saldoId(P[1]);
    await cruzar('SaldoStock', x, await pedido(ab()), await pedido(ba()));
    await cruzar('SaldoStock', x, await pedido(ab()), () => venderArtigos(ba()));
    expect(await Promise.all(P.map((p) => saldo(p)))).toEqual(antes.map((v) => v + 14));
  });

  it('reconciliar uma contagem contra uma venda BA', async () => {
    const c: any = await w.run(() => contagens.abrirContagem({ localizacaoId: w.loc, cega: false, responsavelId: w.U }, w.ctx));
    for (const i of await m.db.itemContagemStock.findMany({ where: { contagemId: c.id } })) {
      const contado = Number(i.saldoSistema) + (P.includes(i.produtoId) ? 1 : 0);
      await w.run(() => contagens.registarContagemItem({ contagemId: c.id, itemId: i.id, quantidadeContada: String(contado) }, w.ctx));
    }
    const antes = await Promise.all(P.map((p) => saldo(p)));
    await cruzar(
      'SaldoStock', await saldoId(P[1]),
      () => w.run(() => contagens.reconciliar(c.id, { podeAprovarDiscrepancia: true } as any, w.ctx)),
      () => venderArtigos(ba()),
    );
    expect(await Promise.all(P.map((p) => saldo(p)))).toEqual(antes);
  });

  it('libertar duas ordens de produção com materiais AB e BA; depois cancelar as duas', async () => {
    const mp = (await m.db.localizacao.create({ data: { tenantId: w.T, codigo: 'MP', nome: 'Matérias-primas', tipo: 'ARMAZEM' } })).id;
    const { categoriaId } = await m.db.produto.findFirstOrThrow({ where: { id: P[0] } });
    for (const p of P) await m.db.saldoStock.create({ data: { tenantId: w.T, produtoId: p, varianteProdutoId: '', localizacaoId: mp, saldo: 100, saldoReservado: 0 } });
    const ordem = async (sku: string, materiais: string[]): Promise<string> => {
      const acabado = await m.db.produto.create({
        data: { tenantId: w.T, sku, nome: sku, categoriaId, unidadeMedida: 'UN', precoVenda: 1000, precoCompra: 0, margemLucro: 0, taxaIva: 0.16 },
      });
      await m.db.estruturaProduto.create({
        data: {
          tenantId: w.T, produtoId: acabado.id, codigo: `BOM-${sku}`, nome: sku, versao: '1', status: 'ATIVO', unidadeProducao: 'UN',
          componentes: {
            create: materiais.map((p) => ({
              tenantId: w.T, componenteProdutoId: p, codigoComponente: p, nomeComponente: p, categoria: 'MATERIA_PRIMA', quantidade: '2', unidadeMedida: 'UN', custoUnitario: '40.00',
            })),
          },
        },
      });
      const o: any = await w.run(() =>
        producao.criarEmTransaccao(
          { produtoId: acabado.id, codigoProduto: sku, nomeProduto: sku, quantidade: 5, unidadeMedida: 'UN', prioridade: 'MEDIA', dataPrevisaoInicio: new Date(), dataPrevisaoFim: new Date(Date.now() + 864e6) },
          w.ctx,
        ),
      );
      return o.id;
    };
    const [o1, o2] = [await ordem('OP-AB', ab()), await ordem('OP-BA', ba())];
    const passar = (id: string, estado: string) => () => w.run(() => producao.transitarStatusEmTransaccao(id, estado, stock.stockService, w.ctx));
    const reservado = async () =>
      (await m.db.saldoStock.findMany({ where: { tenantId: w.T, localizacaoId: mp }, orderBy: { produtoId: 'asc' } })).map((x: any) => Number(x.saldoReservado));
    const x = await saldoId(P[1], mp);
    await cruzar('SaldoStock', x, passar(o1, 'LIBERADA'), passar(o2, 'LIBERADA'));
    expect(await reservado()).toEqual([20, 20, 20]);
    await cruzar('SaldoStock', x, passar(o1, 'CANCELADA'), passar(o2, 'CANCELADA'));
    expect(await reservado()).toEqual([0, 0, 0]);
  });

  // ── transferências cruzadas ──────────────────────────────────────────────────

  it('transferências cruzadas L1→L2 e L2→L1 do mesmo artigo', async () => {
    const transferir = (de: string, para: string, quantidade: number) =>
      w.run(() => stock.registarTransferencia({ produtoId: P[0], localizacaoOrigemId: de, localizacaoDestinoId: para, quantidade, motivo: '835' }, w.ctx));
    const [a1, a2] = [await saldo(P[0]), await saldo(P[0], L2)];
    const r = await comTrancaSegura<any>(
      arbitro,
      // A chave estrangeira do movimento pára cada transferência depois de ela baixar a origem.
      (tx) => tx.$queryRaw`SELECT id FROM "Localizacao" WHERE id IN (${w.loc}, ${L2}) ORDER BY id FOR UPDATE`,
      2,
      () => [transferir(w.loc, L2, 5), transferir(L2, w.loc, 3)],
    );
    expect(r.bloqueados).toBe(2);
    expect(r.resultados.map(desfecho)).toEqual([undefined, undefined]);
    expect([await saldo(P[0]), await saldo(P[0], L2)]).toEqual([a1 - 2, a2 + 2]);
  });

  // ── módulos (ADR-0051): a advisory vem ANTES dos saldos ──────────────────────

  it('com ligar/desligar módulos em curso, reservar espera SEM segurar saldos — e uma venda passa', async () => {
    const e = await encomenda(ab());
    let confirmacao!: Promise<unknown>;
    await arbitro.$transaction(
      async (tx: any) => {
        await tx.$queryRaw`SELECT 1 AS ok FROM (SELECT pg_advisory_xact_lock(hashtext(${`modulos:${w.T}`}))) t`;
        confirmacao = confirmar(e);
        expect(await esperarPorTranca(arbitro, 1), 'a reserva tem de esperar pela tranca dos módulos').toBe(1);
        await venderArtigos(ba());
        const reservas = await m.db.reservaStock.count({ where: { tenantId: w.T, documentoReferenciaId: e } });
        expect(reservas).toBe(0);
      },
      { timeout: 30_000 },
    );
    await confirmacao;
    expect((await m.db.encomenda.findFirst({ where: { id: e } })).status).toBe('CONFIRMADA');
  });
});
