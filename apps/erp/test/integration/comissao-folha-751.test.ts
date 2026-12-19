/**
 * Oráculo #751 — a folha paga cada comissão uma vez, e só a que é devida (spec 06 R2.3; issue #751).
 *
 * Contas à mão: comissão de 116,00 por unidade vendida (1160,00 a 10%). Vencimento base 10 000,00;
 * INSS 3% (entidade 4%) sobre o bruto; IRPS 10% sobre o bruto (#710).
 * Os meses são passados: as comissões nascem pela venda real e só a data é recuada.
 *
 * Escrito pelo VERIFICADOR distinto do autor. Requer Docker; SKIP_INTEGRATION=true → saltado.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { carregar, criarMundo, mesAtras, recusa, type Mes, type Modulos, type Mundo } from './helpers/mundo-comissoes';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => ({ user: { emailVerificado: true } })) }));

const [M1, M2, M3, M4] = [4, 3, 2, 1].map(mesAtras);

describe.skipIf(skip)('#751 — comissões na folha (DB efémera, Testcontainers)', () => {
  let m: Modulos;
  beforeAll(async () => {
    m = await carregar();
  });

  /** Vende em `mes`, paga a folha desse mês e anula: fica um acerto negativo, datado do mês seguinte. */
  async function pagaEAnulada(w: Mundo, mes: Mes, seguinte: Mes, q: number) {
    const v = await w.venderEm(mes, q);
    const folha = await w.fecharFolha(mes);
    await w.pagarFolha(folha);
    await w.anular(v.id);
    await w.datarAcertos(v.id, seguinte);
    return { v, folha };
  }

  it('critério 1: vender, aprovar e anular → a folha do mês não a inclui', async () => {
    const w = await criarMundo(m);
    const anulada = await w.venderEm(M1, 1);
    const viva = await w.venderEm(M1, 2);
    await w.anular(anulada.id);
    const f = await w.fecharFolha(M1);
    expect(await w.comissoesDoRecibo(f)).toBe('232.00');
    expect([await w.foto(anulada.id), await w.foto(viva.id)]).toEqual([['116.00/CANCELADA'], ['232.00/APROVADA@']]);
  });

  it('anular entre calcular e processar → COMISSOES_ALTERADAS, nada escrito; recalcular tira-a', async () => {
    const w = await criarMundo(m);
    const v = await w.venderEm(M1, 1);
    const outra = await w.venderEm(M1, 1);
    const f = await w.calcularFolha(M1);
    expect(await w.comissoesDoRecibo(f)).toBe('232.00');
    await w.anular(v.id);
    const lancamentos = await m.db.lancamento.count({ where: { tenantId: w.T } });
    expect(await recusa(() => w.processarFolha(f))).toBe('COMISSOES_ALTERADAS');
    expect((await m.db.folhaPagamento.findFirst({ where: { id: f } })).status).toBe('PENDENTE');
    expect(await m.db.lancamento.count({ where: { tenantId: w.T } })).toBe(lancamentos);
    expect(await w.foto(outra.id)).toEqual(['116.00/APROVADA']);
    expect(await w.fecharFolha(M1)).toBe(f);
    expect(await w.comissoesDoRecibo(f)).toBe('116.00');
  });

  it.each<[string, (w: Mundo, id: string) => Promise<unknown>]>([
    ['aprovada depois do cálculo', (w, id) => w.aprovar(id)],
    ['devolvida em parte depois do cálculo', async (w, id) => w.devolver(await m.db.venda.findFirst({ where: { id } }), 1)],
    ['paga à mão depois do cálculo', async (w, id) => { await w.aprovar(id); await w.marcarPaga(id); }],
  ])('comissão %s: processar nunca lança o valor velho', async (caso, mudar) => {
    const w = await criarMundo(m);
    const v = await w.vender(2);
    await w.datar(v.id, M1);
    const outra = await w.venderEm(M1, 1);
    if (caso.startsWith('devolvida')) await w.aprovar(v.id);
    const f = await w.calcularFolha(M1);
    await mudar(w, v.id);
    // Paga à mão: entrou e saiu, o total da folha (só a outra, 116,00) continua o devido.
    if (caso.startsWith('paga')) {
      await w.processarFolha(f);
      expect(await w.comissoesDoRecibo(f)).toBe('116.00');
      expect([await w.foto(v.id), await w.foto(outra.id)]).toEqual([['232.00/PAGA'], ['116.00/APROVADA@']]);
    } else {
      expect(await recusa(() => w.processarFolha(f))).toBe('COMISSOES_ALTERADAS');
      await w.fecharFolha(M1);
      expect(await w.comissoesDoRecibo(f)).toBe(caso.startsWith('aprovada') ? '348.00' : '232.00');
    }
  });

  it('processar liga ao recibo, recusa mexer à mão, pagar põe PAGA; recibo, partida dobrada e trilho', async () => {
    const w = await criarMundo(m);
    const v = await w.venderEm(M1, 1);
    const { id } = await w.original(v.id);
    const f = await w.fecharFolha(M1);

    // IRPS 10% × 10 116,00 = 1011,60; líquido 10 116,00 − 303,48 − 1011,60 = 8800,92; INSS entidade 404,64.
    const r = await w.recibo(f);
    expect([r.salarioBruto, r.proventoComissoes, r.descontoInss, r.descontoIrps, r.salarioLiquido].map((d: any) => d.toFixed(2)))
      .toEqual(['10116.00', '116.00', '303.48', '1011.60', '8800.92']);
    const folha = await m.db.folhaPagamento.findFirst({ where: { id: f } });
    const partidas = async (lancamentoId: string) => m.db.partidaLancamento.findMany({ where: { tenantId: w.T, lancamentoId } });
    const soma = (ps: any[], tipo: string) => ps.filter((p) => p.tipo === tipo).reduce((a, p) => a + Math.round(Number(p.valor) * 100), 0);
    const ps = await partidas(folha.lancamentoId);
    expect([soma(ps, 'DEBITO'), soma(ps, 'CREDITO')]).toEqual([10_520_64, 10_520_64]);

    expect((await w.original(v.id)).payrollId).toBe(r.id);
    expect(await recusa(() => w.marcarPaga(v.id))).toBe('COMISSAO_EM_FOLHA');
    expect(await recusa(() => w.cancelarComissao(v.id))).toBe('COMISSAO_EM_FOLHA');

    const pagoEm = new Date();
    await w.pagarFolha(f, pagoEm);
    const c = await w.original(v.id);
    expect([c.status, c.payrollId, c.pagoEm.getTime(), c.valorComissao.toFixed(2)]).toEqual(['PAGA', r.id, pagoEm.getTime(), '116.00']);
    const paga = await m.db.folhaPagamento.findFirst({ where: { id: f } });
    const pp = await partidas(paga.lancamentoPagamentoId);
    expect([soma(pp, 'DEBITO'), soma(pp, 'CREDITO')]).toEqual([8800_92, 8800_92]);

    const trilho = await m.db.auditLog.findMany({ where: { tenantId: w.T, entity: 'Comissao', entityId: id }, orderBy: { createdAt: 'asc' } });
    expect(trilho.map((a: any) => a.data.operacao)).toEqual(['REGISTAR', 'APROVAR', 'INCLUIR_FOLHA', 'PAGAR_FOLHA']);
  });

  it('cancelar a folha solta as comissões; reprocessar paga-as uma só vez', async () => {
    const w = await criarMundo(m);
    const v = await w.venderEm(M1, 1);
    const f = await w.fecharFolha(M1);
    await w.cancelarFolha(f);
    expect(await w.foto(v.id)).toEqual(['116.00/APROVADA']);
    await w.fecharFolha(M1);
    expect(await w.comissoesDoRecibo(f)).toBe('116.00');
    await w.pagarFolha(f);
    expect(await w.comissoesDoRecibo(await w.fecharFolha(M2))).toBe('0.00');
    expect(await w.foto(v.id)).toEqual(['116.00/PAGA@']);
  });

  it('anular com a folha processada por pagar → acerto na folha seguinte, e só nela', async () => {
    const w = await criarMundo(m);
    const v = await w.venderEm(M1, 1);
    const f1 = await w.fecharFolha(M1);
    await w.anular(v.id);
    expect(await w.foto(v.id)).toEqual(['116.00/APROVADA@', '*-116.00/APROVADA']);
    await w.datarAcertos(v.id, M2);
    await w.pagarFolha(f1);
    await w.venderEm(M2, 3);
    const f2 = await w.fecharFolha(M2);
    expect(await w.comissoesDoRecibo(f2)).toBe('232.00'); // 348 − 116
    await w.venderEm(M3, 1);
    expect(await w.comissoesDoRecibo(await w.fecharFolha(M3))).toBe('116.00');
    expect(await w.foto(v.id)).toEqual(['116.00/PAGA@', '*-116.00/APROVADA@']);
    await w.pagarFolha(f2);
    expect(await w.foto(v.id)).toEqual(['116.00/PAGA@', '*-116.00/PAGA@']);
  });

  it('folha processada, venda anulada, folha cancelada e reprocessada → comissão e acerto anulam-se no mesmo recibo', async () => {
    const w = await criarMundo(m);
    const v = await w.venderEm(M1, 1);
    const f = await w.fecharFolha(M1);
    await w.anular(v.id);
    await w.datarAcertos(v.id, M2);
    await w.cancelarFolha(f);
    await w.fecharFolha(M1);
    expect(await w.comissoesDoRecibo(f)).toBe('0.00');
    expect(await w.foto(v.id)).toEqual(['116.00/APROVADA@', '*-116.00/APROVADA@']);
    await w.venderEm(M2, 1);
    expect(await w.comissoesDoRecibo(await w.fecharFolha(M2))).toBe('116.00');
  });

  it('NC depois de paga na folha, e o seu cancelamento, dão zero na folha seguinte', async () => {
    const w = await criarMundo(m);
    const v = await w.venderEm(M1, 2);
    await w.pagarFolha(await w.fecharFolha(M1));
    const nc = await w.notaCredito(v, 1);
    await w.cancelarNotaCredito(nc.id);
    await w.datarAcertos(v.id, M2);
    expect(await w.comissoesDoRecibo(await w.fecharFolha(M2))).toBe('0.00');
    expect(await w.foto(v.id)).toEqual(['232.00/PAGA@', '*-116.00/APROVADA@', '*116.00/APROVADA@']);
  });

  it('saldo negativo transita por duas folhas até saldar; o vencimento base nunca é tocado', async () => {
    const w = await criarMundo(m);
    const { v } = await pagaEAnulada(w, M1, M2, 6); // pagou 696,00; deve 696,00
    const folhas: string[] = [];
    for (const [mes, q] of [[M2, 1], [M3, 2], [M4, 4]] as const) {
      const venda = await w.venderEm(mes, q);
      const f = await w.fecharFolha(mes);
      folhas.push(await w.comissoesDoRecibo(f));
      const r = await w.recibo(f);
      // 10 000 + comissões, nunca menos: o bruto do mês em dívida é o vencimento inteiro.
      expect(Number(r.salarioBruto)).toBe(10_000 + Number(r.proventoComissoes));
      if (mes !== M4) {
        expect(await w.foto(venda.id)).toEqual([`${116 * q}.00/APROVADA`]);
        expect((await w.original(venda.id)).transitaFolha).toBe(true);
      }
      await w.pagarFolha(f);
    }
    // −696 +116 = −580; +232 = −348; +464 = +116.
    expect(folhas).toEqual(['0.00', '0.00', '116.00']);
    expect(await w.foto(v.id)).toEqual(['696.00/PAGA@', '*-696.00/PAGA@']);
    const porPagar = await m.db.comissao.count({ where: { tenantId: w.T, payrollId: null } });
    expect(porPagar).toBe(0);
  });

  it('uma comissão que transitou e a seguir perde a venda sai da conta, sem deixar o saldo errado', async () => {
    const w = await criarMundo(m);
    await pagaEAnulada(w, M1, M2, 2); // deve 232
    const b = await w.venderEm(M2, 1);
    expect(await w.comissoesDoRecibo(await w.fecharFolha(M2))).toBe('0.00'); // 116 − 232
    await w.anular(b.id);
    expect(await w.foto(b.id)).toEqual(['116.00/CANCELADA']);
    await w.venderEm(M3, 3);
    expect(await w.comissoesDoRecibo(await w.fecharFolha(M3))).toBe('116.00'); // 348 − 232
  });

  it('dois meses calculados antes de processar: o acerto entra num só, o outro recusa até recalcular', async () => {
    const w = await criarMundo(m);
    await pagaEAnulada(w, M1, M2, 1);
    await w.venderEm(M2, 2);
    await w.venderEm(M3, 2);
    const [f2, f3] = [await w.calcularFolha(M2), await w.calcularFolha(M3)];
    expect([await w.comissoesDoRecibo(f2), await w.comissoesDoRecibo(f3)]).toEqual(['116.00', '116.00']);
    await w.processarFolha(f2);
    expect(await recusa(() => w.processarFolha(f3))).toBe('COMISSOES_ALTERADAS');
    await w.fecharFolha(M3);
    expect(await w.comissoesDoRecibo(f3)).toBe('232.00');
  });

  it('devolução parcial antes da folha, mas no mês seguinte: o acerto vai na folha da comissão', async () => {
    const w = await criarMundo(m);
    const v = await w.venderEm(M1, 2);
    await w.devolver(v, 1);
    await w.datarAcertos(v.id, M2);
    // Pela ordem errada de propósito: M2 paga só a sua venda, sem abater o acerto de M1.
    await w.venderEm(M2, 3);
    expect(await w.comissoesDoRecibo(await w.fecharFolha(M2))).toBe('348.00');
    expect(await w.foto(v.id)).toEqual(['232.00/APROVADA', '*-116.00/APROVADA']);
    expect(await w.comissoesDoRecibo(await w.fecharFolha(M1))).toBe('116.00');
  });

  it('COMISSAO_COM_ACERTO_LIQUIDADO: não se cancela a original cujo acerto já abateu noutra folha', async () => {
    const w = await criarMundo(m);
    const v = await w.venderEm(M1, 2);
    const f1 = await w.fecharFolha(M1);
    await w.devolver(v, 1);
    await w.datarAcertos(v.id, M2);
    await w.venderEm(M2, 2);
    await w.fecharFolha(M2);
    await w.cancelarFolha(f1);
    expect(await w.foto(v.id)).toEqual(['232.00/APROVADA', '*-116.00/APROVADA@']);
    expect(await recusa(() => w.cancelarComissao(v.id))).toBe('COMISSAO_COM_ACERTO_LIQUIDADO');
    await w.fecharFolha(M1);
    expect(await w.comissoesDoRecibo(f1)).toBe('232.00');
  });

  it('folha de outro tenant, com vendedor homónimo, não leva nem liga estas comissões', async () => {
    const [a, b] = [await criarMundo(m), await criarMundo(m)];
    await m.db.colaborador.update({ where: { id: b.colaboradorId }, data: { email: a.email } });
    const v = await a.venderEm(M1, 1);
    expect(await b.comissoesDoRecibo(await b.fecharFolha(M1))).toBe('0.00');
    expect(await a.foto(v.id)).toEqual(['116.00/APROVADA']);
  });

  /**
   * Modelo: sequências pseudo-aleatórias (semente fixa) de vender, creditar, anular, cancelar NC,
   * processar, pagar e cancelar folhas. No fim fecham-se todos os meses. O que as folhas pagaram, mais
   * o saldo que ainda transita, é a comissão efectiva das vendas — calculada aqui só pelas unidades.
   */
  it.each([1, 2, 3, 4, 5, 6])('modelo, semente %i: pago nas folhas + por liquidar = 116,00 × unidades que restam', async (semente) => {
    let x = semente * 7919;
    const sorte = (n: number) => { x = (x * 48271) % 2147483647; return x % n; };
    const w = await criarMundo(m);
    const meses = [M1, M2, M3, M4];
    const vendas: { v: any; q: number; creditado: number; ncs: { id: string; q: number }[]; anulada: boolean }[] = [];
    const estado: Record<number, { id: string; s: 'PROCESSADO' | 'PAGO' | 'CANCELADO' }> = {};
    const passos: string[] = [];
    for (let i = 0; i < 22; i++) {
      const k = sorte(4);
      const alvo = vendas.filter((y) => !y.anulada)[sorte(Math.max(1, vendas.filter((y) => !y.anulada).length))];
      const op = i < 3 ? 0 : sorte(8);
      const f = estado[k];
      if (op <= 1 && (!f || f.s === 'CANCELADO')) {
        const q = 1 + sorte(4);
        vendas.push({ v: await w.venderEm(meses[k], q), q, creditado: 0, ncs: [], anulada: false });
        passos.push(`vende ${q} em ${k}`);
      } else if (op === 2 && alvo && alvo.creditado < alvo.q) {
        const nc = await w.notaCredito(alvo.v, 1);
        alvo.creditado += 1;
        alvo.ncs.push({ id: nc.id, q: 1 });
        await m.db.comissao.updateMany({ where: { tenantId: w.T, acertoDeId: { not: null }, createdAt: { gte: new Date(Date.now() - 60_000) } }, data: { createdAt: new Date(Date.UTC(meses[k].ano, meses[k].mes - 1, 12)) } });
        passos.push(`NC em ${k}`);
      } else if (op === 3 && alvo?.ncs.length) {
        const nc = alvo.ncs.pop()!;
        await w.cancelarNotaCredito(nc.id);
        alvo.creditado -= nc.q;
        passos.push('cancela NC');
      } else if (op === 4 && alvo && alvo.creditado === 0) {
        await w.anular(alvo.v.id);
        alvo.anulada = true;
        passos.push('anula');
      } else if (op === 5 && (!f || f.s === 'CANCELADO')) {
        estado[k] = { id: await w.fecharFolha(meses[k]), s: 'PROCESSADO' };
        passos.push(`processa ${k}`);
      } else if (op === 6 && f?.s === 'PROCESSADO') {
        await w.pagarFolha(f.id);
        f.s = 'PAGO';
        passos.push(`paga ${k}`);
      } else if (op === 7 && f?.s === 'PROCESSADO') {
        await w.cancelarFolha(f.id);
        f.s = 'CANCELADO';
        passos.push(`cancela folha ${k}`);
      }
    }
    for (const k of [0, 1, 2, 3]) {
      if (!estado[k] || estado[k].s === 'CANCELADO') estado[k] = { id: await w.fecharFolha(meses[k]), s: 'PROCESSADO' };
    }
    // O mês corrente apanha os acertos de hoje e o saldo que transitou.
    await w.fecharFolha(mesAtras(0));

    const recibos = await m.db.payroll.findMany({ where: { tenantId: w.T, status: { in: ['PROCESSADO', 'PAGO'] } } });
    const centimos = (d: any) => Math.round(Number(d) * 100);
    const comissoes = await m.db.comissao.findMany({ where: { tenantId: w.T, status: { not: 'CANCELADA' } } });
    for (const r of recibos) {
      const ligadas = comissoes.filter((c: any) => c.payrollId === r.id).reduce((a: number, c: any) => a + centimos(c.valorComissao), 0);
      expect(centimos(r.proventoComissoes), `recibo ${r.mesReferencia}: ${passos.join('; ')}`).toBe(ligadas);
      expect(centimos(r.salarioBruto)).toBeGreaterThanOrEqual(10_000_00);
    }
    const pago = recibos.reduce((a: number, r: any) => a + centimos(r.proventoComissoes), 0);
    const porLiquidar = comissoes.filter((c: any) => !c.payrollId).reduce((a: number, c: any) => a + centimos(c.valorComissao), 0);
    const devido = vendas.filter((y) => !y.anulada).reduce((a, y) => a + (y.q - y.creditado) * 116_00, 0);
    expect(pago + porLiquidar, passos.join('; ')).toBe(devido);
    // Depois de fechados todos os meses, só pode sobrar dívida do vendedor, nunca dinheiro por lhe pagar.
    expect(porLiquidar, passos.join('; ')).toBeLessThanOrEqual(0);
  }, 120_000);

  /** Venda anulada antes do #751: o estado da venda mudou e a comissão ficou como estava, sem acerto. */
  describe('venda desfeita', () => {
    const desfeitaAntiga = (id: string, status: string) => m.db.venda.update({ where: { id }, data: { status } });

    it.each(['CANCELADA', 'DEVOLVIDA'])('%s sem acerto: a comissão aprovada não entra nesta folha nem na seguinte', async (status) => {
      const w = await criarMundo(m);
      const morta = await w.venderEm(M1, 1);
      const viva = await w.venderEm(M1, 2);
      await desfeitaAntiga(morta.id, status);
      expect(await w.comissoesDoRecibo(await w.fecharFolha(M1))).toBe('232.00');
      await w.venderEm(M2, 3);
      expect(await w.comissoesDoRecibo(await w.fecharFolha(M2))).toBe('348.00');
      expect([await w.foto(morta.id), await w.foto(viva.id)]).toEqual([['116.00/APROVADA'], ['232.00/APROVADA@']]);
    });

    it('a folha calculada com ela (antes da actualização) recusa, e recalculada já não a leva', async () => {
      const w = await criarMundo(m);
      const morta = await w.venderEm(M1, 1);
      await w.venderEm(M1, 2);
      const f = await w.calcularFolha(M1);
      expect(await w.comissoesDoRecibo(f)).toBe('348.00');
      await desfeitaAntiga(morta.id, 'CANCELADA');
      expect(await recusa(() => w.processarFolha(f))).toBe('COMISSOES_ALTERADAS');
      await w.fecharFolha(M1);
      expect(await w.comissoesDoRecibo(f)).toBe('232.00');
    });

    it('também não entra a que já transitava de uma folha anterior', async () => {
      const w = await criarMundo(m);
      await pagaEAnulada(w, M1, M2, 2); // deve 232
      const morta = await w.venderEm(M2, 1);
      expect(await w.comissoesDoRecibo(await w.fecharFolha(M2))).toBe('0.00');
      await desfeitaAntiga(morta.id, 'CANCELADA');
      await w.venderEm(M3, 3);
      expect(await w.comissoesDoRecibo(await w.fecharFolha(M3))).toBe('116.00'); // 348 − 232
    });

    it('com o acerto já abatido noutra folha, a original continua a entrar: sem ela o vendedor perdia 116,00', async () => {
      const w = await criarMundo(m);
      const v = await w.venderEm(M1, 1);
      const f1 = await w.fecharFolha(M1);
      await w.anular(v.id);
      await w.datarAcertos(v.id, M2);
      await w.venderEm(M2, 3);
      expect(await w.comissoesDoRecibo(await w.fecharFolha(M2))).toBe('232.00'); // 348 − 116
      await w.cancelarFolha(f1);
      await w.fecharFolha(M1);
      expect(await w.comissoesDoRecibo(f1)).toBe('116.00');
      expect(await w.foto(v.id)).toEqual(['116.00/APROVADA@', '*-116.00/APROVADA@']);
    });

    it('NC emitida e cancelada, venda anulada e folha cancelada: os quatro lançamentos da família somam zero', async () => {
      const w = await criarMundo(m);
      const v = await w.venderEm(M1, 2);
      const f = await w.fecharFolha(M1);
      await w.cancelarNotaCredito((await w.notaCredito(v, 1)).id);
      await w.anular(v.id);
      await w.cancelarFolha(f);
      await w.venderEm(M1, 1);
      await w.fecharFolha(M1);
      expect(await w.comissoesDoRecibo(f)).toBe('116.00');
      expect(await w.foto(v.id)).toEqual(['232.00/APROVADA@', '*-116.00/APROVADA@', '*116.00/APROVADA@', '*-232.00/APROVADA@']);
    });
  });

  describe('COMISSOES_ALTERADAS diz que recibos recalcular', () => {
    const erroDe = async (f: () => Promise<unknown>): Promise<any> => f().then(() => undefined, (e) => e);
    const codigosDe = (e: any): string[] => e.message.match(/COL-\d+/g) ?? [];
    const recalcular = (w: Mundo, id: string) => w.run(() => m.PayrollService.recalcularPayroll(id, w.ctx));

    /** Mais um vendedor-colaborador, com uma comissão de 116,00 aprovada em M1. */
    async function outroVendedor(w: Mundo, n: number) {
      const { id: _id, createdAt: _c, updatedAt: _u, ...ficha } = await m.db.colaborador.findFirst({ where: { id: w.colaboradorId } });
      const userId = `${w.U}v${n}`;
      const email = `v${n}-${w.email}`;
      await m.db.user.create({ data: { id: userId, tenantId: w.T, email, nome: `Vendedor ${n}`, keycloakSub: `kc-${userId}` } });
      const c = await m.db.colaborador.create({ data: { ...ficha, codigo: `COL-${n}`, bi: `BI${n}-${w.T}`, nuit: `N${n}-${w.T}`, email } });
      const v = await w.vender(1);
      await m.db.comissao.updateMany({ where: { tenantId: w.T, vendaId: v.id }, data: { vendedorId: userId } });
      await w.datar(v.id, M1);
      await w.aprovar(v.id);
      return { vendaId: v.id as string, colaboradorId: c.id as string };
    }
    const reciboDe = async (colaboradorId: string) => (await m.db.payroll.findFirst({ where: { colaboradorId } })).id as string;

    it('só os alterados; o colaborador que ficou inactivo desbloqueia-se pelo «Recalcular» do recibo', async () => {
      const w = await criarMundo(m);
      await w.venderEm(M1, 1);
      const b = await outroVendedor(w, 2);
      const f = await w.calcularFolha(M1);
      await m.db.colaborador.update({ where: { id: b.colaboradorId }, data: { status: 'INACTIVO' } });
      await w.anular(b.vendaId);

      const e = await erroDe(() => w.processarFolha(f));
      const recibo = await reciboDe(b.colaboradorId);
      expect([e?.code, codigosDe(e), e?.details]).toEqual(['COMISSOES_ALTERADAS', ['COL-2'], { payrollIds: [recibo] }]);
      expect(e.message).toContain('Recalcular');
      expect(e.message).not.toContain('e mais');

      await w.calcularFolha(M1); // processar o mês de novo salta o inactivo
      expect(await recusa(() => w.processarFolha(f))).toBe('COMISSOES_ALTERADAS');
      await recalcular(w, recibo);
      await w.processarFolha(f);
      expect(await w.comissoesDoRecibo(f)).toBe('116.00');
      expect((await m.db.payroll.findFirst({ where: { id: recibo } })).proventoComissoes.toFixed(2)).toBe('0.00');
    });

    it.each([[5, ''], [7, ' e mais 2']])('%i alterados: mostra 5 códigos%s, details traz todos e nada fica ligado', async (n, resto) => {
      const w = await criarMundo(m);
      const intacta = await w.venderEm(M1, 1);
      const outros = [];
      for (let i = 0; i < n; i++) outros.push(await outroVendedor(w, i + 2));
      const f = await w.calcularFolha(M1);
      for (const o of outros) await w.cancelarComissao(o.vendaId);

      const e = await erroDe(() => w.processarFolha(f));
      const codigos = codigosDe(e);
      expect(new Set(codigos).size).toBe(5);
      expect(codigos).not.toContain('COL-1');
      expect(e.message).toContain(`${codigos.join(', ')}${resto}. `);
      expect([...e.details.payrollIds].sort()).toEqual((await Promise.all(outros.map((o) => reciboDe(o.colaboradorId)))).sort());
      expect(await w.foto(intacta.id)).toEqual(['116.00/APROVADA']);

      for (const id of e.details.payrollIds) await recalcular(w, id);
      await w.processarFolha(f);
      expect(await w.foto(intacta.id)).toEqual(['116.00/APROVADA@']);
    });
  });

  /**
   * Antes da migração, a folha pagava a comissão APROVADA sem a marcar: folha PAGO com o valor no recibo,
   * comissão APROVADA e `payrollId` nulo. Reproduz-se esse estado repondo as colunas novas.
   */
  describe('comissões pagas por folhas anteriores à migração', () => {
    async function legado(q: number) {
      const w = await criarMundo(m);
      const v = await w.venderEm(M1, q);
      const f = await w.fecharFolha(M1);
      await w.pagarFolha(f);
      await m.db.comissao.updateMany({ where: { tenantId: w.T }, data: { status: 'APROVADA', payrollId: null, pagoEm: null } });
      expect(await w.comissoesDoRecibo(f)).toBe(`${116 * q}.00`);
      return { w, v, f };
    }

    it('uma folha nova não as paga outra vez', async () => {
      const { w, v } = await legado(2);
      expect(await recusa(() => w.calcularFolha(M1))).toBe('FOLHA_JA_PROCESSADA');
      for (const mes of [M2, M3]) expect(await w.comissoesDoRecibo(await w.fecharFolha(mes))).toBe('0.00');
      expect(await w.foto(v.id)).toEqual(['232.00/APROVADA']);
    });

    it('marcada PAGA à mão, a devolução seguinte abate na folha', async () => {
      const { w, v } = await legado(2);
      await w.marcarPaga(v.id);
      await w.devolver(v, 1);
      await w.datarAcertos(v.id, M2);
      await w.venderEm(M2, 2);
      expect(await w.comissoesDoRecibo(await w.fecharFolha(M2))).toBe('116.00');
    });

    it('devolver antes de a marcar paga: o acerto não abate em folha nenhuma, nem depois (limite documentado)', async () => {
      const { w, v } = await legado(2);
      await w.devolver(v, 1);
      await w.datarAcertos(v.id, M2);
      await w.venderEm(M2, 1);
      expect(await w.comissoesDoRecibo(await w.fecharFolha(M2))).toBe('116.00');
      await w.marcarPaga(v.id);
      expect(await w.foto(v.id)).toEqual(['232.00/PAGA', '*-116.00/PAGA']);
      expect(await w.comissoesDoRecibo(await w.fecharFolha(M3))).toBe('0.00');
    });

    /** Folha que estava PROCESSADO quando a migração correu: o lançamento existe, a ligação ao recibo não. */
    async function processadaNoDeploy() {
      const w = await criarMundo(m);
      const v = await w.venderEm(M1, 1);
      const f = await w.fecharFolha(M1);
      await m.db.comissao.updateMany({ where: { tenantId: w.T }, data: { payrollId: null } });
      return { w, v, f };
    }

    it('PROCESSADO no deploy, paga tal como está: não se repete; marcada paga, a anulação abate na seguinte', async () => {
      const { w, v, f } = await processadaNoDeploy();
      await w.pagarFolha(f);
      expect(await w.foto(v.id)).toEqual(['116.00/APROVADA']);
      expect(await w.comissoesDoRecibo(await w.fecharFolha(M2))).toBe('0.00');
      await w.marcarPaga(v.id);
      await w.anular(v.id);
      await w.datarAcertos(v.id, M3);
      await w.venderEm(M3, 2);
      expect(await w.comissoesDoRecibo(await w.fecharFolha(M3))).toBe('116.00');
    });

    it('PROCESSADO no deploy, cancelada e reprocessada: fica ligada e é paga uma só vez', async () => {
      const { w, v, f } = await processadaNoDeploy();
      await w.cancelarFolha(f);
      await w.fecharFolha(M1);
      expect(await w.comissoesDoRecibo(f)).toBe('116.00');
      expect(await w.foto(v.id)).toEqual(['116.00/APROVADA@']);
      await w.pagarFolha(f);
      expect(await w.foto(v.id)).toEqual(['116.00/PAGA@']);
      expect(await w.comissoesDoRecibo(await w.fecharFolha(M2))).toBe('0.00');
    });
  });
});
