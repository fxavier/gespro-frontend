/**
 * Oráculo #751 — corridas sobre a comissão, deterministas (molde: `caixa-fecho-tranca-558.test.ts`).
 *
 * O árbitro segura a linha disputada, os concorrentes entram em fila (Postgres serve-os por ordem de
 * chegada) e só depois a larga. Cada par corre nas DUAS ordens: quem perde tem de ver o estado de quem
 * ganhou. Nenhuma ordem pode pagar uma comissão de venda anulada sem o acerto que a desconta.
 *
 * Trancas declaradas: Venda → Comissao → Fatura → diário → SessaoCaixa e
 * FolhaPagamento → Comissao → diário → SessaoCaixa.
 *
 * Escrito pelo VERIFICADOR distinto do autor. Requer Docker; SKIP_INTEGRATION=true → saltado.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { codigo, comLinhaSeguraEmFila, criarArbitro } from './helpers/corrida';
import { carregar, criarMundo, mesAtras, type Modulos, type Mundo } from './helpers/mundo-comissoes';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => ({ user: { emailVerificado: true } })) }));

const MES = mesAtras(1);

describe.skipIf(skip)('#751 — corridas sobre a comissão (DB efémera, Testcontainers)', () => {
  let m: Modulos;
  let arbitro: any;
  beforeAll(async () => {
    m = await carregar();
    arbitro = criarArbitro();
  });
  afterAll(() => arbitro?.$disconnect());

  /** Lança os dois em fila atrás da linha; exige que ambos tenham esperado. Devolve os códigos. */
  async function emFila(tabela: string, id: string, ...fs: Array<() => Promise<unknown>>) {
    const { resultados, bloqueados } = await comLinhaSeguraEmFila<unknown>(arbitro, tabela, id, fs);
    expect(bloqueados, 'os concorrentes têm de ficar à espera da linha').toBe(fs.length);
    return resultados.map((r) => codigo(r) ?? 'ok');
  }

  describe('anular × processar folha', () => {
    async function preparar() {
      const w = await criarMundo(m);
      const v = await w.venderEm(MES, 1);
      const f = await w.calcularFolha(MES);
      return { w, v, f, c: (await w.original(v.id)).id as string };
    }

    it('anula primeiro → comissão CANCELADA e a folha recusa', async () => {
      const { w, v, f, c } = await preparar();
      expect(await emFila('Comissao', c, () => w.anular(v.id), () => w.processarFolha(f))).toEqual(['ok', 'COMISSOES_ALTERADAS']);
      expect(await w.foto(v.id)).toEqual(['116.00/CANCELADA']);
      expect((await m.db.folhaPagamento.findFirst({ where: { id: f } })).status).toBe('PENDENTE');
    });

    it('processa primeiro → a comissão vai no recibo e a anulação deixa o acerto', async () => {
      const { w, v, f, c } = await preparar();
      expect(await emFila('Comissao', c, () => w.processarFolha(f), () => w.anular(v.id))).toEqual(['ok', 'ok']);
      expect(await w.foto(v.id)).toEqual(['116.00/APROVADA@', '*-116.00/APROVADA']);
      expect(await w.comissoesDoRecibo(f)).toBe('116.00');
    });
  });

  it.each([true, false])('anular × cancelar folha (anula primeiro: %s) → nada pago e nada por descontar', async (anulaPrimeiro) => {
    const w = await criarMundo(m);
    const v = await w.venderEm(MES, 1);
    const f = await w.fecharFolha(MES);
    const ops = [() => w.anular(v.id), () => w.cancelarFolha(f)];
    expect(await emFila('Comissao', (await w.original(v.id)).id, ...(anulaPrimeiro ? ops : ops.reverse()))).toEqual(['ok', 'ok']);
    expect(await w.foto(v.id)).toEqual(anulaPrimeiro ? ['116.00/APROVADA', '*-116.00/APROVADA'] : ['116.00/CANCELADA']);
    await w.fecharFolha(MES);
    expect(await w.comissoesDoRecibo(f)).toBe('0.00');
  });

  it.each([true, false])('anular × pagar folha em numerário na mesma caixa (anula primeiro: %s) → paga e com acerto', async (anulaPrimeiro) => {
    const w = await criarMundo(m);
    const v = await w.venderEm(MES, 1);
    const f = await w.fecharFolha(MES);
    const ops = [() => w.anular(v.id), () => w.pagarFolha(f)];
    expect(await emFila('Comissao', (await w.original(v.id)).id, ...(anulaPrimeiro ? ops : ops.reverse()))).toEqual(['ok', 'ok']);
    expect(await w.foto(v.id)).toEqual(['116.00/PAGA@', '*-116.00/APROVADA']);
  });

  it.each<[string, string[], string[]]>([
    ['aprovar', ['ok', 'ok'], ['116.00/CANCELADA']],
    ['anular', ['ok', 'TRANSICAO_INVALIDA'], ['116.00/CANCELADA']],
  ])('anular × aprovar, %s primeiro', async (primeiro, codigos, final) => {
    const w = await criarMundo(m);
    const v = await w.vender(1);
    const ops = [() => w.aprovar(v.id), () => w.anular(v.id)];
    expect(await emFila('Comissao', (await w.original(v.id)).id, ...(primeiro === 'aprovar' ? ops : ops.reverse()))).toEqual(codigos);
    expect(await w.foto(v.id)).toEqual(final);
  });

  it.each<[string, string[], string[]]>([
    ['marcar paga', ['ok', 'ok'], ['116.00/PAGA', '*-116.00/APROVADA']],
    ['anular', ['ok', 'TRANSICAO_INVALIDA'], ['116.00/CANCELADA']],
  ])('anular × marcar paga, %s primeiro', async (primeiro, codigos, final) => {
    const w = await criarMundo(m);
    const v = await w.vender(1);
    await w.aprovar(v.id);
    const ops = [() => w.marcarPaga(v.id), () => w.anular(v.id)];
    expect(await emFila('Comissao', (await w.original(v.id)).id, ...(primeiro === 'marcar paga' ? ops : ops.reverse()))).toEqual(codigos);
    expect(await w.foto(v.id)).toEqual(final);
  });

  it('marcar paga à mão × processar folha: só um a paga', async () => {
    const w = await criarMundo(m);
    const v = await w.venderEm(MES, 1);
    const f = await w.calcularFolha(MES);
    const { id } = await w.original(v.id);
    expect(await emFila('Comissao', id, () => w.processarFolha(f), () => w.marcarPaga(v.id))).toEqual(['ok', 'COMISSAO_EM_FOLHA']);
    await w.cancelarFolha(f);
    await w.calcularFolha(MES);
    expect(await emFila('Comissao', id, () => w.marcarPaga(v.id), () => w.processarFolha(f))).toEqual(['ok', 'COMISSOES_ALTERADAS']);
  });

  describe('nota de crédito', () => {
    it('NC × anular: a NC ganha → a anulação recusa; a anulação ganha → a NC recusa', async () => {
      const w = await criarMundo(m);
      const [a, b] = [await w.vender(2), await w.vender(2)];
      expect(await emFila('Venda', a.id, () => w.notaCredito(a, 1), () => w.anular(a.id))).toEqual(['ok', 'VENDA_COM_NOTA_CREDITO']);
      expect(await w.foto(a.id)).toEqual(['232.00/PENDENTE', '*-116.00/PENDENTE']);
      // A anulação credita a factura inteira: já não cabe mais nenhuma nota.
      expect(await emFila('Venda', b.id, () => w.anular(b.id), () => w.notaCredito(b, 1))).toEqual(['ok', 'NC_EXCEDE_FATURA']);
      expect(await w.foto(b.id)).toEqual(['232.00/CANCELADA']);
    });

    it('duas NC parciais ao mesmo tempo: dois acertos, soma exacta', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(3);
      expect(await emFila('Venda', v.id, () => w.notaCredito(v, 1), () => w.notaCredito(v, 1))).toEqual(['ok', 'ok']);
      expect(await w.foto(v.id)).toEqual(['348.00/PENDENTE', '*-116.00/PENDENTE', '*-116.00/PENDENTE']);
    });

    it('cancelar a mesma NC duas vezes: repõe uma só', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(2);
      const nc = await w.notaCredito(v, 1);
      expect(await emFila('Venda', v.id, () => w.cancelarNotaCredito(nc.id), () => w.cancelarNotaCredito(nc.id))).toEqual(['ok', 'TRANSICAO_INVALIDA']);
      expect(await w.efectiva(v.id)).toBe('232.00');
    });

    it('NC × processar devolução da mesma venda: somam-se', async () => {
      const w = await criarMundo(m);
      const v = await w.vender(3);
      const d = await w.devolucaoAprovada(v, 1);
      expect(await emFila('Venda', v.id, () => w.notaCredito(v, 1), () => w.processarDevolucao(d))).toEqual(['ok', 'ok']);
      expect(await w.efectiva(v.id)).toBe('116.00');
    });

    it('NC × processar folha (NC primeiro) → a folha recusa; recalculada, leva metade', async () => {
      const w = await criarMundo(m);
      const v = await w.venderEm(MES, 2);
      const f = await w.calcularFolha(MES);
      expect(await emFila('Comissao', (await w.original(v.id)).id, () => w.notaCredito(v, 1), () => w.processarFolha(f))).toEqual(['ok', 'COMISSOES_ALTERADAS']);
      await w.fecharFolha(MES);
      expect(await w.comissoesDoRecibo(f)).toBe('116.00');
    });
  });

  /** Recebimento de uma factura a crédito contra a anulação e a NC da mesma venda: Fatura e caixa disputadas. */
  describe('recebimento da factura', () => {
    const receber = (w: Mundo, faturaId: string) => {
      const ctx = { ...w.ctx, permissions: new Set(['faturacao:fatura:pagar', 'caixa:operar']) };
      return m.run(ctx, () => m.faturacao.registarPagamento({ faturaId, valor: 100, dataPagamento: new Date(), formaPagamento: 'NUMERARIO' } as any, ctx as any));
    };
    async function aCredito(w: Mundo) {
      const cli = await m.db.cliente.create({
        data: { tenantId: w.T, nome: 'Cliente 751', tipo: 'JURIDICA', nuit: '400000751', email: `c-${w.U}@t751.mz`, telefone: '840000753', codigo: `C-${w.U}`, limiteCreditoMT: 100_000 },
      });
      return w.vender(2, 1000, { clienteId: cli.id, pagamentos: [{ tipo: 'CREDITO', valor: 2320 }] });
    }

    // A NC não toca na caixa: com ela segura, só o recebimento espera, já dono da factura.
    it.each([['Fatura', true], ['Fatura', false], ['SessaoCaixa', true]] as const)(
      'receber × NC, com %s segura (recebe primeiro: %s): os dois passam, sem deadlock',
      async (tabela, recebePrimeiro) => {
        const w = await criarMundo(m);
        const v = await aCredito(w);
        const ops = [() => receber(w, v.faturaId), () => w.notaCredito(v, 1)];
        const alvo = tabela === 'Fatura' ? v.faturaId : w.sessaoCaixaId;
        const { resultados } = await comLinhaSeguraEmFila<unknown>(arbitro, tabela, alvo, recebePrimeiro ? ops : ops.reverse());
        expect(resultados.map((r) => codigo(r) ?? 'ok')).toEqual(['ok', 'ok']);
        expect(await w.efectiva(v.id)).toBe('116.00');
      },
    );
  });
});
