/**
 * `trancarSaldosStock` e `trancarSeriesEmTx` (#835) — o que trancam, o que criam e o que não tocam.
 *
 * A primeira cria a zero os saldos que faltam, para ter o que trancar: prova-se que só o faz dentro do
 * tenant, que nada sobra de uma transacção desfeita e que nenhum fluxo real deixa uma linha a zero sem
 * movimento (apareceria em listagens, contagens e alertas). A segunda tranca séries sem as avançar.
 *
 * Escrito pelo VERIFICADOR; um agente de implementação que o altere é BLOCKER.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { codigo, comTrancaSegura, criarArbitro, esperarPorTranca } from './helpers/corrida';
import { carregar, criarMundo, recusa, type Modulos, type Mundo } from './helpers/mundo-comissoes';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => ({ user: { emailVerificado: true } })) }));

const ROLLBACK = new Error('desfazer');

describe.skipIf(skip)('#835 — trancar saldos e séries à cabeça', () => {
  let m: Modulos;
  let w: Mundo;
  let o: Mundo;
  let arbitro: any;
  let stock: any;
  let trancarSeriesEmTx: any;
  let proximoNumeroSerie: any;
  let seq = 0;

  beforeAll(async () => {
    m = await carregar();
    arbitro = criarArbitro();
    stock = await import('@/server/services/inventario/stock.service');
    ({ trancarSeriesEmTx, proximoNumeroSerie } = (await import('@/server/services/financas/faturacao.service')) as any);
    w = await criarMundo(m);
    o = await criarMundo(m);
  }, 180_000);
  afterAll(async () => {
    await arbitro?.$disconnect();
  });

  /** Artigo novo, sem saldo nenhum. */
  async function artigo(x: Mundo = w): Promise<string> {
    const { categoriaId } = await m.db.produto.findFirstOrThrow({ where: { id: x.artigoA } });
    const sku = `T835-${++seq}`;
    return (
      await m.db.produto.create({
        data: { tenantId: x.T, sku, nome: sku, categoriaId, unidadeMedida: 'UN', precoVenda: 1000, precoCompra: 700, margemLucro: 0.3, taxaIva: 0.16, stockMinimo: 5 },
      })
    ).id;
  }
  const local = async (): Promise<string> =>
    (await m.db.localizacao.create({ data: { tenantId: w.T, codigo: `L835-${++seq}`, nome: `Local ${seq}`, tipo: 'ARMAZEM', ativa: true } })).id;
  const linhas = (produtoId: string) =>
    m.db.saldoStock.findMany({ where: { produtoId }, orderBy: [{ varianteProdutoId: 'asc' }, { localizacaoId: 'asc' }] });
  /** Fotografia de TODOS os saldos dos dois tenants, com `xmin`: uma reescrita sem mudança também se vê. */
  const foto = () =>
    m.db.$queryRaw`SELECT s.*, s.xmin::text AS versao FROM "SaldoStock" s WHERE "tenantId" IN (${w.T}, ${o.T}) ORDER BY id`;

  /** Corre `f` numa tx, vê dela e de fora o que ficou trancado, e termina como pedido. */
  async function emTx<R>(f: (tx: any) => Promise<R>, { desfazer = false } = {}): Promise<R> {
    let r!: R;
    const p = m.db.$transaction(async (tx: any) => {
      r = await f(tx);
      if (desfazer) throw ROLLBACK;
    }, { timeout: 30_000 });
    if (desfazer) await expect(p).rejects.toBe(ROLLBACK);
    else await p;
    return r;
  }
  /** Ids que OUTRA ligação não consegue trancar. */
  const trancadas = async (tabela: 'SaldoStock' | 'SerieDocumento', ids: string[]): Promise<string[]> => {
    const livres = await arbitro.$queryRawUnsafe(`SELECT id FROM "${tabela}" WHERE id = ANY($1::text[]) FOR UPDATE SKIP LOCKED`, ids);
    return ids.filter((id) => !livres.some((l: any) => l.id === id));
  };

  describe('trancarSaldosStock', () => {
    it('saldos que existem: trancados e não reescritos (nem `updatedAt`, nem versão da linha)', async () => {
      const antes = await foto();
      const ids = [(await linhas(w.artigoA))[0].id, (await linhas(w.artigoB))[0].id];
      const presos = await emTx(async (tx) => {
        await stock.trancarSaldosStock(tx, [w.artigoB, w.artigoA].map((produtoId) => ({ produtoId, localizacaoId: w.loc })), w.ctx);
        return trancadas('SaldoStock', ids);
      });
      expect(presos).toEqual(ids);
      const semVersao = (f: any[]) => f.map(({ versao: _v, ...l }) => l);
      expect(semVersao(await foto() as any[])).toEqual(semVersao(antes as any[]));
    });

    it('saldo inexistente: nasce a zero e trancado; desfeita a tx, não fica', async () => {
      const p = await artigo();
      const visto = await emTx(async (tx) => {
        await stock.trancarSaldosStock(tx, [{ produtoId: p, localizacaoId: w.loc }], w.ctx);
        return tx.saldoStock.findMany({ where: { produtoId: p } });
      }, { desfazer: true });
      expect(visto).toHaveLength(1);
      expect(visto[0]).toMatchObject({ tenantId: w.T, varianteProdutoId: '', localizacaoId: w.loc });
      expect([Number(visto[0].saldo), Number(visto[0].saldoReservado)]).toEqual([0, 0]);
      expect(await linhas(p), 'linha a zero deixada por uma tx desfeita').toEqual([]);
    });

    it('duplicados e variante nula, indefinida ou vazia são UMA linha; outra variante é outra', async () => {
      const p = await artigo();
      const k = { produtoId: p, localizacaoId: w.loc };
      await emTx(async (tx) => {
        await stock.trancarSaldosStock(
          tx,
          [k, k, { ...k, varianteProdutoId: null }, { ...k, varianteProdutoId: undefined }, { ...k, varianteProdutoId: '' }, { ...k, varianteProdutoId: 'v1' }],
          w.ctx,
        );
        expect((await tx.saldoStock.findMany({ where: { produtoId: p }, orderBy: { varianteProdutoId: 'asc' } })).map((l: any) => l.varianteProdutoId)).toEqual(['', 'v1']);
      }, { desfazer: true });
    });

    it('produto, localização ou reserva de OUTRO tenant: nada criado, nada trancado', async () => {
      const [meu, alheio] = [await artigo(), await artigo(o)];
      const reserva = await m.db.reservaStock.create({
        data: { tenantId: o.T, produtoId: o.artigoA, localizacaoId: o.loc, quantidade: 1, status: 'ATIVA' },
      });
      const idsAlheios = (await m.db.saldoStock.findMany({ where: { tenantId: o.T } })).map((l: any) => l.id);
      const antes = await foto();
      const presos = await emTx(async (tx) => {
        await stock.trancarSaldosStock(
          tx,
          [
            { produtoId: alheio, localizacaoId: o.loc },
            { produtoId: alheio, localizacaoId: w.loc },
            { produtoId: meu, localizacaoId: o.loc },
            { produtoId: o.artigoA, localizacaoId: o.loc },
            { produtoId: 'nao-existe', localizacaoId: w.loc },
          ],
          w.ctx,
          [reserva.id],
        );
        return trancadas('SaldoStock', idsAlheios);
      });
      expect(presos).toEqual([]);
      expect(await foto()).toEqual(antes);
    });

    it('ids de reservas: tranca o saldo que cada uma segura (variante nula incluída); lista vazia não faz nada', async () => {
      const ids = [(await linhas(w.artigoA))[0].id, (await linhas(w.artigoB))[0].id];
      const r = await m.db.reservaStock.create({
        data: { tenantId: w.T, produtoId: w.artigoB, varianteProdutoId: null, localizacaoId: w.loc, quantidade: 1, status: 'ATIVA' },
      });
      await emTx(async (tx) => {
        await stock.trancarSaldosStock(tx, [], w.ctx);
        expect(await trancadas('SaldoStock', ids)).toEqual([]);
        await stock.trancarSaldosStock(tx, [], w.ctx, [r.id, r.id]);
        expect(await trancadas('SaldoStock', ids)).toEqual([ids[1]]);
        await stock.trancarSaldosStock(tx, [{ produtoId: w.artigoA, localizacaoId: w.loc }], w.ctx, [r.id]);
        expect(await trancadas('SaldoStock', ids)).toEqual(ids);
      });
      await m.db.reservaStock.delete({ where: { id: r.id } });
    });

    it('ordem única, por bytes do id e não pela ordem do pedido: presa na quarta, tem as três primeiras e nenhuma das outras', async () => {
      const { categoriaId } = await m.db.produto.findFirstOrThrow({ where: { id: w.artigoA } });
      // Maiúsculas antes de minúsculas só na ordem "C".
      const ordenados = ['B', 'Z', 'a', 'c', 'x', 'z'].map((l) => `${l}835-${w.T}`);
      const ids: string[] = [];
      for (const id of ordenados) {
        await m.db.produto.create({ data: { id, tenantId: w.T, sku: id, nome: id, categoriaId, unidadeMedida: 'UN', precoVenda: 1, precoCompra: 1, margemLucro: 0, taxaIva: 0.16 } });
        ids.push((await m.db.saldoStock.create({ data: { tenantId: w.T, produtoId: id, varianteProdutoId: '', localizacaoId: w.loc, saldo: 1, saldoReservado: 0 } })).id);
      }
      for (const pedido of [[5, 0, 3, 1, 4, 2], [2, 4, 1, 3, 0, 5]]) {
        let corrida!: Promise<unknown>;
        let presos: string[] = [];
        await arbitro.$transaction(async (tx: any) => {
          await tx.$queryRaw`SELECT id FROM "SaldoStock" WHERE id = ${ids[3]} FOR UPDATE`;
          corrida = emTx((t) => stock.trancarSaldosStock(t, pedido.map((i) => ({ produtoId: ordenados[i], localizacaoId: w.loc })), w.ctx));
          expect(await esperarPorTranca(arbitro, 1)).toBe(1);
          presos = await trancadas('SaldoStock', ids);
        }, { timeout: 30_000 });
        await corrida;
        expect(presos).toEqual(ids.slice(0, 4));
      }
    });

    it('duas tx a CRIAR os mesmos saldos por ordens opostas não se matam no índice único', async () => {
      const [a, x, b] = [await artigo(), await artigo(), await artigo()];
      // O meio existe e está seguro: sem ordem única, cada tx chega lá já com a sua ponta criada.
      await m.db.saldoStock.create({ data: { tenantId: w.T, produtoId: x, varianteProdutoId: '', localizacaoId: w.loc, saldo: 1, saldoReservado: 0 } });
      const entradas = (ordem: string[]) =>
        emTx(async (tx) => {
          await stock.trancarSaldosStock(tx, ordem.map((produtoId) => ({ produtoId, localizacaoId: w.loc })), w.ctx);
          for (const produtoId of ordem) await stock.entradaStock(tx, { produtoId, localizacaoDestinoId: w.loc, quantidade: 2 }, w.ctx);
        });
      const r = await comTrancaSegura<any>(
        arbitro, (tx) => tx.$queryRaw`SELECT id FROM "SaldoStock" WHERE "produtoId" = ${x} FOR UPDATE`, 2,
        () => [w.run(() => entradas([a, x, b])), w.run(() => entradas([b, x, a]))],
      );
      expect(r.bloqueados).toBe(2);
      expect(r.resultados.map(codigo)).toEqual([undefined, undefined]);
      for (const [p, esperado] of [[a, 4], [x, 5], [b, 4]] as const) {
        expect((await linhas(p)).map((l: any) => Number(l.saldo))).toEqual([esperado]);
      }
    });
  });

  describe('as linhas a zero não poluem nada', () => {
    /** Saldos sem um único movimento que os explique (fora as fixtures, que têm 1000). */
    const orfas = () =>
      m.db.$queryRaw`
        SELECT s.id FROM "SaldoStock" s WHERE s."tenantId" = ${w.T} AND s.saldo = 0 AND s."saldoReservado" = 0 AND NOT EXISTS (
          SELECT 1 FROM "MovimentoStock" mv WHERE mv."tenantId" = s."tenantId" AND mv."produtoId" = s."produtoId"
            AND s."localizacaoId" IN (mv."localizacaoOrigemId", mv."localizacaoDestinoId"))`;

    /** Tudo o que um ecrã ou cálculo lê dos saldos. */
    async function leituras() {
      const pagina = { take: 100 } as any;
      return w.run(async () => {
        const c = { tenantId: w.T };
        return {
          saldos: (await stock.listarSaldos(pagina, w.ctx)).items.map((i: any) => `${i.produto.codigo}@${i.localizacao.nome}=${i.saldo}`).sort(),
          baixo: (await stock.listarSaldos({ ...pagina, stockBaixo: true }, w.ctx)).items.map((i: any) => `${i.produto.codigo}@${i.localizacao.nome}`).sort(),
          alertas: (await stock.obterAlertasStockMinimo(w.ctx)).map((i: any) => `${i.produto.codigo}@${i.localizacao.nome}=${i.saldo}`).sort(),
          linhas: await m.db.saldoStock.count({ where: c }),
          movimentos: await m.db.movimentoStock.count({ where: c }),
        };
      });
    }

    it('venda, encomenda e transferência RECUSADAS não deixam saldo novo em listagens, stock baixo, alertas ou contagens', async () => {
      const [p, l] = [await artigo(), await local()];
      const antes = await leituras();
      const it = (produtoId: string) => ({ produtoId, nomeProduto: 'x', quantidade: 1, precoUnitario: 1000, desconto: 0, taxaIva: 0.16 });

      expect(await recusa(() => w.vender(1, 1000, { itens: [it(p)] }))).toBe('STOCK_INSUFICIENTE');
      expect(await recusa(() => w.vender(1, 1000, { itens: [it(w.artigoA), it(p)], pagamentos: [{ tipo: 'DINHEIRO', valor: 2320 }] }))).toBe('STOCK_INSUFICIENTE');
      expect(await recusa(() => w.vender(1, 1000, { origem: 'ENCOMENDA', itens: [it(p)], sessaoPOSId: undefined, sessaoCaixaId: undefined }))).toBe('STOCK_INSUFICIENTE');
      expect(
        await recusa(() => w.run(() => stock.registarTransferencia({ produtoId: p, localizacaoOrigemId: w.loc, localizacaoDestinoId: l, quantidade: 1 }, w.ctx))),
      ).toBe('STOCK_INSUFICIENTE');

      expect(await leituras()).toEqual(antes);
      expect(await orfas()).toEqual([]);

      const contagens: any = await import('@/server/services/inventario/contagem-stock.service');
      const c = await w.run(() => contagens.abrirContagem({ cega: false, responsavelId: w.U }, w.ctx)) as any;
      const contados = await m.db.itemContagemStock.findMany({ where: { contagemId: c.id } });
      expect(contados.filter((i: any) => i.produtoId === p || i.localizacaoId === l)).toEqual([]);
    });

    it('transferência para uma localização sem saldo: nasce UM, com o que chegou, e nenhum a zero sem movimento', async () => {
      const l = await local();
      await w.run(() => stock.registarTransferencia({ produtoId: w.artigoB, localizacaoOrigemId: w.loc, localizacaoDestinoId: l, quantidade: 4 }, w.ctx));
      expect((await m.db.saldoStock.findMany({ where: { localizacaoId: l } })).map((s: any) => Number(s.saldo))).toEqual([4]);
      expect(await orfas()).toEqual([]);
    });

    it('anular, devolver e trocar: nenhum saldo a zero sem movimento', async () => {
      await w.anular((await w.vender(1)).id);
      await w.devolver(await w.vender(1), 1);
      await w.trocar(await w.devolucaoAprovada(await w.vender(1), 1), 1000);
      expect(await orfas()).toEqual([]);
    });
  });

  describe('trancarSeriesEmTx', () => {
    const agora = new Date();
    const TIPOS = ['VENDA', 'NOTA_CREDITO', 'FATURA_RECIBO', 'TROCA'];
    const series = (T: string) => m.db.serieDocumento.findMany({ where: { tenantId: T }, orderBy: { id: 'asc' } });
    const doAno = async (T: string, tipos: string[]) => {
      const ano = new Date(Date.now() + 2 * 3_600_000).getUTCFullYear();
      const todas = (await series(T)).filter((s: any) => s.ano === ano && s.ativo);
      return tipos.map((t) => todas.find((s: any) => s.tipo === t).id as string);
    };

    it('tranca as pedidas (e só elas, e só as do tenant) sem avançar número nenhum', async () => {
      const [antes, antesO] = [await series(w.T), await series(o.T)];
      const ids = await doAno(w.T, TIPOS);
      const presas = await emTx(async (tx) => {
        await trancarSeriesEmTx(tx, TIPOS, w.ctx, agora);
        return trancadas('SerieDocumento', [...antes, ...antesO].map((s: any) => s.id));
      });
      expect([...presas].sort()).toEqual([...ids].sort());
      expect(await series(w.T)).toEqual(antes);
      expect(await series(o.T)).toEqual(antesO);

      const proximo = antes.find((s: any) => s.id === ids[0]).proximoNumero;
      const numero: string = await emTx((tx) => proximoNumeroSerie(tx, 'VENDA', w.ctx, agora), { desfazer: true });
      expect(Number(numero.match(/(\d+)$/)![1]), 'o número seguinte é o que já era').toBe(proximo);
    });

    it('pela ordem DADA: presa na segunda, já tem a primeira e ainda não tem a terceira', async () => {
      const ids = await doAno(w.T, ['VENDA', 'NOTA_CREDITO', 'FATURA_RECIBO']);
      for (const ordem of [[0, 1, 2], [2, 1, 0]]) {
        const tipos = ['VENDA', 'NOTA_CREDITO', 'FATURA_RECIBO'];
        let corrida!: Promise<unknown>;
        let presas: string[] = [];
        await arbitro.$transaction(async (tx: any) => {
          await tx.$queryRaw`SELECT id FROM "SerieDocumento" WHERE id = ${ids[1]} FOR UPDATE`;
          corrida = emTx((t) => trancarSeriesEmTx(t, ordem.map((i) => tipos[i]), w.ctx, agora));
          expect(await esperarPorTranca(arbitro, 1)).toBe(1);
          presas = await trancadas('SerieDocumento', [ids[0], ids[2]]);
        }, { timeout: 30_000 });
        await corrida;
        expect(presas).toEqual([ids[ordem[0]]]);
      }
    });

    it('série em falta ou inactiva não falha aqui: quem recusa é a numeração', async () => {
      await emTx(async (tx) => {
        await tx.serieDocumento.updateMany({ where: { tenantId: w.T, tipo: 'TROCA' }, data: { ativo: false } });
        await trancarSeriesEmTx(tx, TIPOS, w.ctx, agora);
        await expect(proximoNumeroSerie(tx, 'TROCA', w.ctx, agora)).rejects.toThrow(/[Ss]érie/);
      }, { desfazer: true });
    });
  });
});
