/**
 * Oráculo #751 — a comissão acompanha a venda (spec 10 R4.2; issue #751).
 *
 * Expectativas derivadas da issue e contas feitas à mão: 1 unidade a 1000,00 + 16% = 1160,00; a 10%,
 * comissão de 116,00. Tudo pelos serviços reais (venda POS, devolução, troca, nota de crédito, comissão):
 *
 *   - a comissão nasce na tx da venda: se falhar, não fica venda, stock, caixa, documento nem número;
 *   - anular cancela o que está por pagar e gera acerto negativo no que já foi pago;
 *   - devolução, nota de crédito e troca reduzem a comissão na proporção creditada, pelo acumulado;
 *   - cancelar a nota de crédito repõe;
 *   - recusas, trilho de auditoria, relatórios, meta mensal e isolamento por tenant.
 *
 * A folha está em `comissao-folha-751.test.ts`, as corridas em `comissao-corridas-751.test.ts`.
 * Escrito pelo VERIFICADOR distinto do autor. Requer Docker; SKIP_INTEGRATION=true → saltado.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { carregar, criarMundo, recusa, type Modulos, type Mundo } from './helpers/mundo-comissoes';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => ({ user: { emailVerificado: true } })) }));

describe.skipIf(skip)('#751 — a comissão acompanha a venda (DB efémera, Testcontainers)', () => {
  let m: Modulos;
  beforeAll(async () => {
    m = await carregar();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Tudo o que uma venda POS mexe: se a venda falha, nada disto pode mudar. */
  async function rasto(w: Mundo) {
    const tenantId = w.T;
    const contar = async (modelo: string) => [modelo, await m.db[modelo].count({ where: { tenantId } })];
    return {
      contagens: Object.fromEntries(
        await Promise.all(
          ['venda', 'itemVenda', 'pagamentoVenda', 'historicoEstadoVenda', 'fatura', 'linhaFatura', 'lancamento', 'partidaLancamento',
            'movimentoStock', 'movimentoCaixa', 'historicoTransacao', 'comissao', 'auditLog'].map(contar),
        ),
      ),
      stock: (await m.db.saldoStock.findMany({ where: { tenantId }, orderBy: { produtoId: 'asc' } })).map((s: any) => s.saldo.toFixed(4)),
      series: (await m.db.serieDocumento.findMany({ where: { tenantId }, orderBy: { id: 'asc' } })).map((s: any) => `${s.tipo}:${s.proximoNumero}`),
    };
  }

  describe('nascimento', () => {
    it('a venda POS cria a comissão PENDENTE do vendedor, sobre o total, e fica no trilho', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(2);
      expect(await w.foto(v.id)).toEqual(['232.00/PENDENTE']);
      const c = await w.original(v.id);
      expect([c.vendedorId, c.valorBase.toFixed(2), c.percentualAplicado.toFixed(2), c.payrollId, c.transitaFolha]).toEqual([w.U, '2320.00', '10.00', null, false]);
      const trilho = await m.db.auditLog.findMany({ where: { tenantId: w.T, entity: 'Comissao' } });
      expect(trilho.map((a: any) => [a.entityId, a.action, a.data.operacao])).toEqual([[c.id, 'CREATE', 'REGISTAR']]);
    });

    it('critério 3: falha no registo da comissão → a venda falha e não fica rasto nenhum; a seguinte leva o número', async () => {
      const w = await criarMundo(m);
      await w.vender(1); // aquece exercício, períodos e séries
      const antes = await rasto(w);
      const registar = vi.spyOn(m.comissaoService.constructor.prototype, 'registarComissao').mockRejectedValueOnce(new Error('INJECTADA_751'));

      expect(await recusa(() => w.vender(1))).toBe('INJECTADA_751');
      expect(registar).toHaveBeenCalledTimes(1);
      expect(await rasto(w)).toEqual(antes);

      registar.mockRestore();
      const v = await w.vender(1);
      expect(Number(v.numero.split('/').pop())).toBe(2);
      expect(await w.foto(v.id)).toEqual(['116.00/PENDENTE']);
    });

    it('falha no cálculo da comissão → a venda falha, sem rasto', async () => {
      const w = await criarMundo(m);
      await w.vender(1);
      const antes = await rasto(w);
      vi.spyOn(m.comissaoService.constructor.prototype, 'calcularComissao').mockRejectedValueOnce(new Error('CALCULO_751'));
      expect(await recusa(() => w.vender(1))).toBe('CALCULO_751');
      expect(await rasto(w)).toEqual(antes);
    });

    it('retry com a mesma chave de idempotência não duplica a comissão', async () => {
      const w = await criarMundo(m);
      const chave = { chaveIdempotencia: 'tentativa-751' };
      const a = await w.vender(1, 1000, chave);
      const b = await w.vender(1, 1000, chave);
      expect(b.id).toBe(a.id);
      expect(await w.foto(a.id)).toEqual(['116.00/PENDENTE']);
    });
  });

  describe('anulação', () => {
    it.each(['PENDENTE', 'APROVADA'])('comissão %s por pagar → CANCELADA, sem acerto', async (estado) => {
      const w = await criarMundo(m);
      const v = await w.vender(1);
      if (estado === 'APROVADA') await w.aprovar(v.id);
      await w.anular(v.id);
      expect(await w.foto(v.id)).toEqual(['116.00/CANCELADA']);
    });

    it('comissão já PAGA → fica PAGA e nasce um acerto APROVADA de −116,00', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(1);
      await w.aprovar(v.id);
      await w.marcarPaga(v.id);
      await w.anular(v.id);
      expect(await w.foto(v.id)).toEqual(['116.00/PAGA', '*-116.00/APROVADA']);
      const [acerto] = await w.acertos(v.id);
      expect([acerto.valorBase.toFixed(2), acerto.vendedorId, acerto.pagoEm, acerto.payrollId]).toEqual(['-1160.00', w.U, null, null]);
    });

    it('anulação recusada (já há nota de crédito) não mexe nas comissões: devolução total e depois anular', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(2);
      await w.aprovar(v.id);
      await w.devolver(v, 2);
      const antes = await w.foto(v.id);
      expect(antes).toEqual(['232.00/APROVADA', '*-232.00/APROVADA']);
      expect(await recusa(() => w.anular(v.id))).toBe('VENDA_COM_NOTA_CREDITO');
      expect(await w.foto(v.id)).toEqual(antes);
    });

    it('venda sem documento: cancelar (transitar) cancela a comissão aprovada', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(1, 1000, { origem: 'MANUAL' });
      expect(v.faturaId).toBeNull();
      await w.aprovar(v.id);
      await w.run(() => m.comercial.vendaService.transitar({ vendaId: v.id, paraStatus: 'CANCELADA' } as any, w.ctx));
      expect(await w.foto(v.id)).toEqual(['116.00/CANCELADA']);
    });
  });

  describe('devolução', () => {
    it('critério 2: devolver 50% reduz a comissão efectiva a metade', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(2);
      await w.aprovar(v.id);
      await w.devolver(v, 1);
      expect(await w.foto(v.id)).toEqual(['232.00/APROVADA', '*-116.00/APROVADA']);
      expect(await w.efectiva(v.id)).toBe('116.00');
      const d = await w.run(async () => m.comissaoService.obter((await w.original(v.id)).id, w.ctx));
      expect([d.valorComissao, d.valorEfectivo, d.acertos.length, d.cancelavel]).toEqual(['232', '116', 1, true]);
    });

    it('parciais repetidas com cêntimos partidos: nunca excedem a comissão e fecham a zero', async () => {
      // 7 × 33,33 = 233,31 + IVA 37,33 = 270,64. A 3,33%: 9,012312 → 9,01.
      const w = await criarMundo(m, { percentual: 3.33 });
      const v = await w.vender(7, 33.33);
      await w.aprovar(v.id);
      expect((await w.original(v.id)).valorComissao.toFixed(2)).toBe('9.01');
      let anterior = 901;
      for (let i = 1; i <= 7; i++) {
        await w.devolver(v, 1, 33.33);
        const { _sum } = await m.db.notaCredito.aggregate({ where: { tenantId: w.T, faturaOriginalId: v.faturaId }, _sum: { total: true } });
        // Devido, em cêntimos inteiros: comissão × (facturado − creditado) / facturado, meio para cima.
        const resta = 27064 - Math.round(Number(_sum.total) * 100);
        const esperado = Math.floor((2 * 901 * resta + 27064) / (2 * 27064));
        const efectivo = Math.round(Number(await w.efectiva(v.id)) * 100);
        expect(efectivo, `depois da devolução ${i}`).toBe(esperado);
        expect(efectivo).toBeLessThanOrEqual(anterior);
        expect(efectivo).toBeGreaterThanOrEqual(0);
        anterior = efectivo;
      }
      expect(await w.efectiva(v.id)).toBe('0.00');
    });

    it('processar falha depois da NC → nem NC nem acerto', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(2);
      await w.aprovar(v.id);
      const d = await w.devolucaoAprovada(v, 1);
      const e = await recusa(() => w.run(() => m.comercial.devolucaoService.processar(d, w.ctx, { localizacaoId: 'cinexistente751' })));
      expect(e).not.toBe('SEM_ERRO');
      expect(await w.foto(v.id)).toEqual(['232.00/APROVADA']);
      expect(await m.db.notaCredito.count({ where: { tenantId: w.T } })).toBe(0);
    });

    it('sem factura: a proporção é sobre o total da venda, e o resto cai quando a venda fica DEVOLVIDA', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(4, 1000, { origem: 'MANUAL' });
      await w.aprovar(v.id);
      await w.devolver(v, 1);
      expect(await w.foto(v.id)).toEqual(['464.00/APROVADA', '*-116.00/APROVADA']);
      await w.marcarPaga(v.id);
      await w.devolver(v, 1);
      expect(await w.foto(v.id)).toEqual(['464.00/PAGA', '*-116.00/PAGA', '*-116.00/APROVADA']);
      for (const paraStatus of ['CONFIRMADA', 'FATURADA', 'DEVOLVIDA']) {
        await w.run(() => m.comercial.vendaService.transitar({ vendaId: v.id, paraStatus } as any, w.ctx));
      }
      expect(await w.foto(v.id)).toEqual(['464.00/PAGA', '*-116.00/PAGA', '*-116.00/APROVADA', '*-232.00/APROVADA']);
      expect(await w.efectiva(v.id)).toBe('0.00');
    });

    it('comissão cancelada à mão não ressuscita nem ganha acertos', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(2);
      await w.cancelarComissao(v.id);
      await w.devolver(v, 1);
      expect(await w.foto(v.id)).toEqual(['232.00/CANCELADA']);
    });
  });

  describe('nota de crédito manual', () => {
    it('acerta na proporção, e cancelá-la repõe; a total leva a zero sem cancelar a comissão', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(2);
      const meia = await w.notaCredito(v, 1);
      expect(await w.efectiva(v.id)).toBe('116.00');
      const outra = await w.notaCredito(v, 1);
      expect(await w.foto(v.id)).toEqual(['232.00/PENDENTE', '*-116.00/PENDENTE', '*-116.00/PENDENTE']);
      await w.cancelarNotaCredito(outra.id);
      expect(await w.efectiva(v.id)).toBe('116.00');
      await w.cancelarNotaCredito(meia.id);
      expect(await w.efectiva(v.id)).toBe('232.00');
      // Já sem notas vivas, a venda anula-se: cai a comissão com os quatro acertos.
      await w.anular(v.id);
      expect((await w.comissoes(v.id)).map((c: any) => c.status)).toEqual(Array(5).fill('CANCELADA'));
    });

    it('depois de PAGA: acerto APROVADA de −116,00 e, cancelada a nota, +116,00', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(2);
      await w.aprovar(v.id);
      await w.marcarPaga(v.id);
      const nc = await w.notaCredito(v, 1);
      expect(await w.foto(v.id)).toEqual(['232.00/PAGA', '*-116.00/APROVADA']);
      await w.cancelarNotaCredito(nc.id);
      expect(await w.foto(v.id)).toEqual(['232.00/PAGA', '*-116.00/APROVADA', '*116.00/APROVADA']);
      expect(await w.efectiva(v.id)).toBe('232.00');
    });

    it('nota recusada (excede a factura) não deixa acerto', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(1);
      expect(await recusa(() => w.notaCredito(v, 2))).toBe('NC_EXCEDE_FATURA');
      expect(await w.foto(v.id)).toEqual(['116.00/PENDENTE']);
    });
  });

  describe('troca e meta mensal', () => {
    it('acerta a original e cria a comissão da substituição para o MESMO vendedor, faça quem fizer a troca', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(2);
      await w.aprovar(v.id);
      const d = await w.devolucaoAprovada(v, 1);
      const outro = `${w.U}b`;
      await m.db.user.create({ data: { id: outro, tenantId: w.T, email: `outro-${outro}@t751.mz`, nome: 'Outro', keycloakSub: `kc-${outro}` } });
      const ctx = { tenantId: w.T, userId: outro };
      const troca = await m.run(ctx, () =>
        m.comercial.trocaService.criar(
          m.validacoes.CreateTrocaSchema.parse({
            devolucaoId: d, localizacaoId: w.loc, pagamentos: [{ tipo: 'TRANSFERENCIA', valor: 580 }],
            novoItem: { produtoId: w.artigoB, nomeProduto: 'Artigo B', quantidade: 1, precoUnitario: 1500, desconto: 0, taxaIva: 0.16 },
          }),
          ctx,
        ),
      );
      // 1500 + 240 = 1740 − crédito 1160 = 580 a pagar. Comissão da substituição: 174,00.
      expect(await w.foto(v.id)).toEqual(['232.00/APROVADA', '*-116.00/APROVADA']);
      expect(await w.foto(troca.vendaSubstituicaoId!)).toEqual(['174.00/PENDENTE']);
      expect((await w.original(troca.vendaSubstituicaoId!)).vendedorId).toBe(w.U);
      // A venda de substituição também acompanha as suas notas de crédito.
      const sub = await m.db.venda.findFirst({ where: { id: troca.vendaSubstituicaoId } });
      await w.notaCredito(sub, 1); // 1160 de 1740: resta 1/3 → 58,00
      expect(await w.efectiva(sub.id)).toBe('58.00');
    });

    it('venda original sem comissão viva → a troca não cria nenhuma', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(1);
      await w.cancelarComissao(v.id);
      const t = await w.trocar(await w.devolucaoAprovada(v, 1), 1000);
      expect(await w.foto(t.vendaSubstituicaoId!)).toEqual([]);
    });

    it('a falha na comissão da substituição desfaz a troca inteira', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(1);
      const d = await w.devolucaoAprovada(v, 1);
      const antes = await rasto(w);
      vi.spyOn(m.comissaoService.constructor.prototype, 'registarComissao').mockRejectedValueOnce(new Error('INJECTADA_751'));
      expect(await recusa(() => w.trocar(d, 1000))).toBe('INJECTADA_751');
      expect(await rasto(w)).toEqual(antes);
      expect((await m.db.devolucao.findFirst({ where: { id: d } })).status).toBe('APROVADA');
    });

    it('meta mensal: uma troca por igual valor não conta duas vezes, nem dá o bónus à substituição', async () => {
      // Meta 100 000. Vende 60 × 1160 = 69 600 (69,6%) e troca tudo por um artigo do mesmo valor.
      const w = await criarMundo(m);
      await m.db.regraComissao.create({
        data: { tenantId: w.T, nome: 'Bónus de meta', tipo: 'POR_META', percentualBase: 0, percentualBonus: 5, metaPercentual: 50, descricao: 'meta', prioridade: 2, ativa: true },
      });
      const v = await w.vender(60);
      expect(await w.foto(v.id)).toEqual(['6960.00/PENDENTE']); // 10%: antes dela, a meta estava a zero
      const t = await w.trocar(await w.devolucaoAprovada(v, 60), 60_000);
      // No momento do cálculo, a devolução já descontou: meta a 0% → sem bónus.
      expect(await w.foto(t.vendaSubstituicaoId!)).toEqual(['6960.00/PENDENTE']);
      const e = await w.run(() => m.comissaoService.estatisticasVendedor(w.U, undefined, w.ctx));
      expect([e.totalVendas, e.totalComissoes, e.metaAtingida]).toEqual(['69600', '6960', 69.6]);
      // Com 69,6% ≥ 50%, a venda seguinte já leva 10% + 5%.
      const s = await w.vender(1);
      expect(await w.foto(s.id)).toEqual(['174.00/PENDENTE']);
    });
  });

  describe('transições e recusas', () => {
    it('o acerto por liquidar avança com a original e recusa andar sozinho (ACERTO_SEGUE_COMISSAO)', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(2);
      await w.devolver(v, 1);
      const [acerto] = await w.acertos(v.id);
      const svc = m.comissaoService;
      expect(await recusa(() => w.run(() => svc.aprovar(acerto.id, w.ctx)))).toBe('ACERTO_SEGUE_COMISSAO');
      expect(await recusa(() => w.run(() => svc.cancelar(acerto.id, 'x', w.ctx)))).toBe('ACERTO_SEGUE_COMISSAO');
      await w.aprovar(v.id);
      expect(await w.foto(v.id)).toEqual(['232.00/APROVADA', '*-116.00/APROVADA']);
      expect(await recusa(() => w.run(() => svc.marcarPaga(acerto.id, w.ctx)))).toBe('ACERTO_SEGUE_COMISSAO');
      expect((await w.run(() => svc.obter(acerto.id, w.ctx))).segueOriginal).toBe(true);
      await w.marcarPaga(v.id);
      expect(await w.foto(v.id)).toEqual(['232.00/PAGA', '*-116.00/PAGA']);
    });

    it('cancelar a comissão leva os acertos por liquidar', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(2);
      await w.devolver(v, 1);
      await w.cancelarComissao(v.id);
      expect(await w.foto(v.id)).toEqual(['232.00/CANCELADA', '*-116.00/CANCELADA']);
    });

    it('acerto de comissão paga: não se cancela (ACERTO_NAO_CANCELAVEL), mas regulariza-se por fora', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(2);
      await w.aprovar(v.id);
      await w.marcarPaga(v.id);
      await w.devolver(v, 1);
      const [acerto] = await w.acertos(v.id);
      expect(await recusa(() => w.run(() => m.comissaoService.cancelar(acerto.id, 'x', w.ctx)))).toBe('ACERTO_NAO_CANCELAVEL');
      await w.run(() => m.comissaoService.marcarPaga(acerto.id, w.ctx));
      expect(await w.foto(v.id)).toEqual(['232.00/PAGA', '*-116.00/PAGA']);
      // Com o acerto já regularizado, a devolução do resto só acerta o que falta.
      await w.devolver(v, 1);
      expect(await w.foto(v.id)).toEqual(['232.00/PAGA', '*-116.00/PAGA', '*-116.00/APROVADA']);
    });
  });

  describe('relatórios, trilho e tenant', () => {
    it('dashboard, estatísticas e relatório: somas com acertos, contagens só de vendas', async () => {
      const w = await criarMundo(m);
      const [a, b, c] = [await w.vender(2), await w.vender(4), await w.vender(1)];
      await w.aprovar(a.id);
      await w.marcarPaga(a.id);
      await w.devolver(a, 1); //  232 PAGA, −116 APROVADA
      await w.devolver(b, 1); //  464 PENDENTE, −116 PENDENTE
      await w.anular(c.id); //    116 CANCELADA
      const dash = await w.run(() => m.comissaoService.dashboard(w.U, w.ctx));
      // À mão: 232 − 116 + 464 − 116 = 464; vendas 2320 − 1160 + 4640 − 1160 = 4640 → 4,64% da meta.
      expect(dash).toMatchObject({ totalMes: '464', totalPendente: '348', totalAprovado: '-116', totalPago: '232', numeroVendas: 2, percentualMeta: 4.64 });
      const e = await w.run(() => m.comissaoService.estatisticasVendedor(w.U, undefined, w.ctx));
      expect(e).toMatchObject({ totalVendas: '4640', totalComissoes: '464', numeroVendas: 2, ticketMedio: '2320' });
      const periodo = { inicio: new Date(Date.now() - 86_400_000), fim: new Date(Date.now() + 86_400_000) };
      const r = await w.run(() => m.comissaoService.relatorioPeriodo(periodo, undefined, w.ctx));
      expect(r).toMatchObject({ totalComissoes: '464', totalPago: '232', totalPendente: '348' });
      expect(r.porVendedor).toEqual([{ vendedorId: w.U, totalComissoes: '464', totalPago: '232', totalPendente: '232', numeroVendas: 2 }]);
    });

    it('cada mudança deixa uma linha no AuditLog, com antes e depois', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(2);
      await w.aprovar(v.id);
      const nc = await w.notaCredito(v, 1);
      await w.cancelarNotaCredito(nc.id);
      await w.anular(v.id);
      const trilho = await m.db.auditLog.findMany({ where: { tenantId: w.T, entity: 'Comissao' }, orderBy: { createdAt: 'asc' } });
      const { id } = await w.original(v.id);
      const [menos, mais] = await w.acertos(v.id);
      const linha = (a: any) => [a.entityId, a.data.operacao, a.data.before?.status ?? null, a.data.after?.status, a.userId];
      expect(trilho.slice(0, 4).map(linha)).toEqual([
        [id, 'REGISTAR', null, 'PENDENTE', w.U],
        [id, 'APROVAR', 'PENDENTE', 'APROVADA', w.U],
        [menos.id, 'ACERTAR', null, 'APROVADA', w.U],
        [mais.id, 'ACERTAR', null, 'APROVADA', w.U],
      ]);
      expect(trilho.slice(4).map(linha).sort()).toEqual([id, menos.id, mais.id].map((x) => [x, 'CANCELAR', 'APROVADA', 'CANCELADA', w.U]).sort());
    });

    it('outro tenant não vê, não transita, não tranca nem acerta comissões alheias', async () => {
      const [a, b] = [await criarMundo(m), await criarMundo(m)];
      const v = await a.vender(2);
      await a.aprovar(v.id);
      const { id } = await a.original(v.id);
      const svc = m.comissaoService;
      for (const f of [() => svc.obter(id, b.ctx), () => svc.aprovar(id, b.ctx), () => svc.marcarPaga(id, b.ctx), () => svc.cancelar(id, 'x', b.ctx)]) {
        expect(await recusa(() => b.run<unknown>(f))).toBe('NAO_ENCONTRADO');
      }
      const ciclo = await import('@/server/services/comercial/comissao-ciclo');
      const folha = await import('@/server/services/comercial/comissao-folha.interface');
      await a.notaCredito(v, 1);
      // Desalinha de propósito a original do que a venda perdeu: só o próprio tenant a pode acertar.
      await m.db.notaCredito.updateMany({ where: { tenantId: a.T }, data: { status: 'CANCELADA' } });
      const antes = await a.foto(v.id);
      await m.db.$transaction(async (tx: any) => {
        expect(await ciclo.trancarComissoesDaFaturaEmTx(tx, v.faturaId, b.ctx)).toBeNull();
        await ciclo.acertarComissoesDaVendaEmTx(tx, v.id, 'alheio', b.ctx);
        const periodo = { inicio: new Date(0), fim: new Date(Date.now() + 86_400_000) };
        expect((await folha.comissoesDaFolhaEmTx(tx, [a.U], periodo, b.ctx)).size).toBe(0);
      });
      expect(await a.foto(v.id)).toEqual(antes);
      expect(await m.db.auditLog.count({ where: { tenantId: b.T, entity: 'Comissao' } })).toBe(0);
      await m.db.$transaction((tx: any) => ciclo.acertarComissoesDaVendaEmTx(tx, v.id, 'próprio', a.ctx));
      expect(await a.efectiva(v.id)).toBe('232.00');
    });
  });
});
