/**
 * Oráculo #618 — regularização das recepções parciais anteriores ao #567 (stock sem dívida).
 *
 * Estado antigo (montado à mão, como o código anterior ao #567 o deixava): `RecebimentoCompra` com
 * aceite > 0, `ItemPedidoCompra.quantidadeRecebida` incrementada, pedido `RECEBIDO_PARCIAL`, e
 * NENHUMA `ContaPagar` nem lançamento. Depois do #567, a recepção seguinte só reconhece o seu delta.
 *
 * Contrato da regularização:
 *   a. Dry-run (omissão) não escreve nada. Aplicar cria, por recepção, a CP da recepção (série
 *      CONTA_PAGAR, `recebimentoCompraId`, data da recepção) e o lançamento D 211 / D 44311 / C 421
 *      na data da recepção, pelo telescópio do pedido; Σ das CP do pedido = `valorTotal`.
 *   b. Idempotente: a segunda corrida não encontra nada e não escreve.
 *   c. Várias recepções antigas: telescópio pela ordem das recepções — Σ IVA = IVA do pedido ao cêntimo.
 *   d. Pedido do regime antigo (RECEBIDO_TOTAL com a CP do pedido, sem recepção) não é seleccionado.
 *   e. Pedido com CP sem recepção E recepções sem CP noutro regime → BLOQUEADA, nada escrito.
 *   f. Recepção a valor zero não é seleccionada (o #567 também não lhe cria dívida).
 *   g. Período com IVA apurado → BLOQUEADA `PERIODO_IVA_APURADO`; período fechado → `PERIODO_FECHADO`;
 *      nada escrito para essas, as outras seguem.
 *   h. No fim, a consulta da issue só devolve as recepções bloqueadas.
 *
 * Requer Docker (Testcontainers). SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({ auth: async () => null }));
vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
  unstable_cache: (fn: unknown) => fn,
}));

describe.skipIf(skip)('regularizar recepções parciais sem dívida (#618)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let compras: any;
  let proximoNumeroSerie: (typeof import('@/server/services/financas/faturacao.service'))['proximoNumeroSerie'];
  let regularizar: (typeof import('@/server/services/compras/regularizacao-recepcao.service'))['regularizarRecepcoesSemDivida'];
  let porRegularizar: (typeof import('@/server/services/compras/regularizacao-recepcao.service'))['recepcoesSemDividaPorRegularizar'];

  const sufixo = Date.now();
  const TENANT = `tenant-reg-rec-618-${sufixo}`;
  const USER = `user-reg-rec-618-${sufixo}`;
  const ctx = { tenantId: TENANT, userId: USER };
  const ANO = Number(new Intl.DateTimeFormat('en', { timeZone: 'Africa/Maputo', year: 'numeric' }).format(new Date()));
  /** 10:00 de Maputo do dia indicado (mês 1-12) do ano corrente. */
  const dia = (mes: number, d: number) => new Date(Date.UTC(ANO, mes - 1, d, 8, 0, 0));
  const diaMaputo = (d: Date) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Maputo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

  let fornecedorId = '';
  let loc = '';

  type ItemIn = { descricao: string; quantidade: number; preco: number; desconto?: number; taxa: number };

  /** Pedido em trânsito pelo serviço (número da série); itens sem produto — o stock não é o assunto. */
  async function pedidoEmTransito(itens: ItemIn[]): Promise<{ id: string; itens: string[] }> {
    const p = await runCtx(ctx, () =>
      compras.criarPedido(
        {
          fornecedorId,
          data: dia(1, 2),
          condicoesPagamento: '30 dias',
          prazoEntregaDias: 10,
          dataEntregaPrevista: dia(12, 31),
          enderecoEntrega: 'Av. Eduardo Mondlane, Maputo',
          itens: itens.map((i) => ({
            descricao: i.descricao,
            quantidade: i.quantidade,
            unidadeMedida: 'UN',
            precoUnitario: i.preco,
            desconto: i.desconto ?? 0,
            taxaIva: i.taxa,
          })),
        },
        ctx,
      ),
    );
    await db.pedidoCompra.update({ where: { id: p.id }, data: { status: 'EM_TRANSITO' } });
    const linhas = await db.itemPedidoCompra.findMany({ where: { pedidoCompraId: p.id }, orderBy: { descricao: 'asc' } });
    return { id: p.id, itens: linhas.map((l: any) => l.id) };
  }

  /** O que o `registarRecebimento` anterior ao #567 deixava numa recepção parcial: stock, sem dívida. */
  async function recepcaoAntiga(pedidoId: string, itemId: string, aceite: number, data: Date, status = 'RECEBIDO_PARCIAL') {
    const rec = await db.recebimentoCompra.create({
      data: {
        tenantId: TENANT,
        pedidoCompraId: pedidoId,
        data,
        responsavelId: USER,
        responsavelNome: 'Compras 618',
        status: 'COMPLETO',
        createdAt: data,
        itens: {
          create: [
            { tenantId: TENANT, itemPedidoCompraId: itemId, quantidadeRecebida: aceite, quantidadeAceita: aceite, quantidadeRejeitada: 0 },
          ],
        },
      },
    });
    await db.itemPedidoCompra.update({ where: { id: itemId }, data: { quantidadeRecebida: { increment: aceite } } });
    await db.pedidoCompra.update({ where: { id: pedidoId }, data: { status } });
    return rec.id as string;
  }

  /** Recepção pelo serviço actual (#567): cria a CP do seu delta. */
  async function recepcaoNova(pedidoId: string, itemId: string, aceite: number, data: Date) {
    return runCtx(ctx, () =>
      compras.registarRecebimento(
        {
          pedidoCompraId: pedidoId,
          data,
          itens: [
            { itemPedidoCompraId: itemId, localizacaoDestinoId: loc, quantidadeRecebida: aceite, quantidadeAceita: aceite, quantidadeRejeitada: 0 },
          ],
        },
        ctx,
      ),
    );
  }

  async function contagens() {
    const series = await db.serieDocumento.findMany({
      where: { tenantId: TENANT, tipo: 'CONTA_PAGAR' },
      select: { id: true, proximoNumero: true },
      orderBy: { id: 'asc' },
    });
    return {
      contasPagar: await db.contaPagar.count({ where: { tenantId: TENANT } }),
      lancamentos: await db.lancamento.count({ where: { tenantId: TENANT } }),
      partidas: await db.partidaLancamento.count({ where: { tenantId: TENANT } }),
      auditoria: await db.auditLog.count({ where: { tenantId: TENANT } }),
      series: series.map((x: any) => `${x.id}:${x.proximoNumero}`),
    };
  }

  async function partidasDe(lancamentoId: string) {
    const ps = await db.partidaLancamento.findMany({ where: { lancamentoId }, include: { conta: true } });
    return ps
      .map((p: any) => [p.conta.codigo, p.tipo, Number(p.valor).toFixed(2)])
      .sort((a: any, b: any) => (a[0] + a[1]).localeCompare(b[0] + b[1]));
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ comprasService: compras } = (await import('@/server/services/compras/compras.service')) as any);
    ({ proximoNumeroSerie } = await import('@/server/services/financas/faturacao.service'));
    ({ regularizarRecepcoesSemDivida: regularizar, recepcoesSemDividaPorRegularizar: porRegularizar } = await import(
      '@/server/services/compras/regularizacao-recepcao.service'
    ));
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({
      data: { id: TENANT, nome: 'Tenant regularizar #618', slug: `reg-rec-618-${sufixo}`, nuit: await nuitUnico(db) },
    });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `${USER}@test.mz`, nome: 'Compras 618', keycloakSub: `kc-${USER}` },
    });
    await db.$transaction((tx: any) => (bootstrapContabilidade as any)(tx, TENANT), { timeout: 60_000 });
    fornecedorId = (
      await db.fornecedor.create({
        data: {
          tenantId: TENANT,
          codigo: `FOR-618-${sufixo}`,
          nome: 'Fornecedor 618 Lda',
          tipo: 'PESSOA_JURIDICA',
          nuit: `4${String(sufixo).slice(-8)}`,
          email: `for-618-${sufixo}@test.mz`,
        },
      })
    ).id;
    loc = (await db.localizacao.create({ data: { tenantId: TENANT, codigo: `ARM-618-${sufixo}`, nome: 'Armazém 618', tipo: 'ARMAZEM' } })).id;
  }, 180_000);

  // 10 × 100, desconto 50 na linha, IVA 16 % ⇒ líquido 950, IVA 152, total 1 102.
  const PADRAO: ItemIn[] = [{ descricao: 'A — Parafusos', quantidade: 10, preco: 100, desconto: 50, taxa: 0.16 }];

  it('a: dry-run não escreve; aplicar cria a CP da recepção antiga e o lançamento na data dela; Σ CP = total do pedido', async () => {
    const p = await pedidoEmTransito(PADRAO);
    const dataAntiga = dia(3, 10);
    const recAntiga = await recepcaoAntiga(p.id, p.itens[0], 4, dataAntiga);
    // Depois do #567: a recepção que completa o pedido só reconhece os seus 6.
    await recepcaoNova(p.id, p.itens[0], 6, dia(4, 5));
    expect(await db.contaPagar.count({ where: { pedidoCompraId: p.id } }), 'fixture: só a CP da recepção nova').toBe(1);

    const antes = await contagens();
    const simulado = await regularizar(TENANT, { aplicar: false });
    expect(simulado.find((r) => r.recebimentoId === recAntiga)).toMatchObject({
      estado: 'SIMULADA',
      baseIva: '380.00',
      valorIva: '60.80',
      valorOriginal: '440.80',
    });
    expect(await contagens(), 'dry-run não escreve').toEqual(antes);

    const r = await regularizar(TENANT, { aplicar: true });
    const res = r.find((x) => x.recebimentoId === recAntiga);
    expect(res).toMatchObject({ estado: 'REGULARIZADA' });
    expect(res?.contaPagarNumero, 'o dry-run previu o número').toBe(simulado.find((x) => x.recebimentoId === recAntiga)?.contaPagarNumero);

    const cp = await db.contaPagar.findFirst({ where: { tenantId: TENANT, recebimentoCompraId: recAntiga } });
    expect(cp).toBeTruthy();
    expect(cp.numero).toBe(res?.contaPagarNumero);
    expect(cp).toMatchObject({ pedidoCompraId: p.id, fornecedorId, tipoDocumento: 'FACTURA', status: 'ABERTA' });
    expect(cp.baseIva.toFixed(2)).toBe('380.00');
    expect(cp.valorIva.toFixed(2)).toBe('60.80');
    expect(cp.valorOriginal.toFixed(2)).toBe('440.80');
    expect(cp.valorRestante.toFixed(2)).toBe('440.80');
    expect(cp.tipoAquisicao).toBeNull();
    expect(cp.numeroDocumento).toBeNull();
    expect(diaMaputo(cp.dataEmissao)).toBe(diaMaputo(dataAntiga));
    expect(cp.lancamentoId).toBeTruthy();
    expect(await partidasDe(cp.lancamentoId)).toEqual([
      ['211', 'DEBITO', '380.00'],
      ['421', 'CREDITO', '440.80'],
      ['44311', 'DEBITO', '60.80'],
    ]);
    const l = await db.lancamento.findUnique({ where: { id: cp.lancamentoId } });
    expect(l).toMatchObject({ origem: 'COMPRA', documentoOrigemTipo: 'ContaPagar', documentoOrigemId: cp.id, status: 'LANCADO' });
    expect(diaMaputo(l.data)).toBe(diaMaputo(dataAntiga));

    const pedido = await db.pedidoCompra.findUnique({ where: { id: p.id } });
    const cps = await db.contaPagar.findMany({ where: { pedidoCompraId: p.id } });
    const soma = cps.reduce((a: number, c: any) => a + Number(c.valorOriginal), 0);
    expect(soma.toFixed(2), 'Σ das CP do pedido = valorTotal').toBe(Number(pedido.valorTotal).toFixed(2));
  });

  it('b: idempotente — a segunda corrida não encontra nada e não escreve', async () => {
    const antes = await contagens();
    expect(await regularizar(TENANT, { aplicar: true })).toEqual([]);
    expect(await contagens()).toEqual(antes);
  });

  it('c: várias recepções antigas — telescópio pela ordem; Σ IVA bate com o pedido ao cêntimo', async () => {
    // 3 × 33,33 a 16 %: IVA 15,9984 → 16,00; acumulados 5,33 · 10,67 · 16,00.
    const p = await pedidoEmTransito([{ descricao: 'B — Tinta', quantidade: 3, preco: 33.33, taxa: 0.16 }]);
    const r1 = await recepcaoAntiga(p.id, p.itens[0], 1, dia(5, 3));
    const r2 = await recepcaoAntiga(p.id, p.itens[0], 1, dia(5, 20));
    await recepcaoNova(p.id, p.itens[0], 1, dia(6, 1));

    const lista = await porRegularizar(TENANT);
    expect(lista.map((x) => x.recebimentoId)).toEqual([r1, r2]);

    const r = await regularizar(TENANT, { aplicar: true });
    expect(r.filter((x) => x.estado === 'REGULARIZADA').map((x) => x.recebimentoId)).toEqual([r1, r2]);
    const cp1 = await db.contaPagar.findFirst({ where: { recebimentoCompraId: r1 } });
    const cp2 = await db.contaPagar.findFirst({ where: { recebimentoCompraId: r2 } });
    expect([cp1.baseIva.toFixed(2), cp1.valorIva.toFixed(2)]).toEqual(['33.33', '5.33']);
    expect([cp2.baseIva.toFixed(2), cp2.valorIva.toFixed(2)]).toEqual(['33.33', '5.34']);
    expect(diaMaputo(cp2.dataEmissao)).toBe(diaMaputo(dia(5, 20)));

    const pedido = await db.pedidoCompra.findUnique({ where: { id: p.id } });
    const cps = await db.contaPagar.findMany({ where: { pedidoCompraId: p.id } });
    expect(cps).toHaveLength(3);
    const iva = cps.reduce((a: number, c: any) => a + Number(c.valorIva), 0);
    const total = cps.reduce((a: number, c: any) => a + Number(c.valorOriginal), 0);
    expect(iva.toFixed(2)).toBe(Number(pedido.valorIva).toFixed(2));
    expect(total.toFixed(2)).toBe(Number(pedido.valorTotal).toFixed(2));
  });

  it('d+f: o regime antigo (CP do pedido no RECEBIDO_TOTAL) e as recepções a valor zero não são seleccionados', async () => {
    // Regime anterior ao #567 completo: duas recepções e UMA CP do pedido, sem recepção.
    const p = await pedidoEmTransito(PADRAO);
    const a1 = await recepcaoAntiga(p.id, p.itens[0], 5, dia(7, 1));
    const a2 = await recepcaoAntiga(p.id, p.itens[0], 5, dia(7, 2), 'RECEBIDO_TOTAL');
    await runCtx(ctx, () =>
      db.$transaction(async (tx: any) => {
        const numero = await proximoNumeroSerie(tx, 'CONTA_PAGAR', ctx, dia(7, 2));
        await tx.contaPagar.create({
          data: {
            tenantId: TENANT,
            numero,
            fornecedorId,
            pedidoCompraId: p.id,
            descricao: 'Pedido recebido (regime anterior ao #567)',
            valorOriginal: 1102,
            valorRestante: 1102,
            dataEmissao: dia(7, 2),
            dataVencimento: dia(8, 2),
          },
        });
      }),
    );
    // Recepção a valor zero (preço 0): o stock entra, dívida não há.
    const z = await pedidoEmTransito([{ descricao: 'C — Amostra', quantidade: 2, preco: 0, taxa: 0.16 }]);
    const zero = await recepcaoAntiga(z.id, z.itens[0], 1, dia(7, 3));

    const ids = (await porRegularizar(TENANT)).map((x) => x.recebimentoId);
    expect(ids).not.toContain(a1);
    expect(ids).not.toContain(a2);
    expect(ids).not.toContain(zero);
  });

  it('e: pedido com CP sem recepção e recepções sem CP → BLOQUEADA, nada escrito', async () => {
    const p = await pedidoEmTransito(PADRAO);
    const rec = await recepcaoAntiga(p.id, p.itens[0], 2, dia(8, 1));
    await runCtx(ctx, () =>
      db.$transaction(async (tx: any) => {
        const numero = await proximoNumeroSerie(tx, 'CONTA_PAGAR', ctx, dia(8, 2));
        await tx.contaPagar.create({
          data: {
            tenantId: TENANT,
            numero,
            fornecedorId,
            pedidoCompraId: p.id,
            descricao: 'CP manual ligada ao pedido',
            valorOriginal: 100,
            valorRestante: 100,
            dataEmissao: dia(8, 2),
            dataVencimento: dia(9, 2),
          },
        });
      }),
    );

    const antes = await contagens();
    const r = await regularizar(TENANT, { aplicar: true });
    expect(r.find((x) => x.recebimentoId === rec)).toMatchObject({
      estado: 'BLOQUEADA',
      motivo: { codigo: 'PEDIDO_COM_CONTA_PAGAR_SEM_RECEPCAO' },
    });
    expect(await contagens(), 'nada escrito').toEqual(antes);
  });

  it('g: IVA apurado → PERIODO_IVA_APURADO; período fechado → PERIODO_FECHADO; nada escrito nelas, as outras seguem', async () => {
    const p1 = await pedidoEmTransito(PADRAO);
    const emJaneiro = await recepcaoAntiga(p1.id, p1.itens[0], 1, dia(1, 15));
    const p2 = await pedidoEmTransito(PADRAO);
    const emFevereiro = await recepcaoAntiga(p2.id, p2.itens[0], 1, dia(2, 15));
    const p3 = await pedidoEmTransito(PADRAO);
    const emSetembro = await recepcaoAntiga(p3.id, p3.itens[0], 1, dia(9, 15));

    const janeiro = await db.periodoContabil.findFirst({ where: { tenantId: TENANT, codigo: `${ANO}-01` } });
    expect(janeiro, 'fixture: período de Janeiro').toBeTruthy();
    await db.apuramentoIva.create({
      data: {
        tenantId: TENANT,
        periodoId: janeiro.id,
        versao: 1,
        estado: 'APURADO',
        totalIvaLiquidado: 0,
        totalIvaDedutivel: 0,
        totalRegularizacoes: 0,
        saldoApuramento: 0,
        apuradoPorId: USER,
        keycloakSub: `kc-${USER}`,
      },
    });
    await db.periodoContabil.updateMany({ where: { tenantId: TENANT, codigo: `${ANO}-02` }, data: { estado: 'FECHADO' } });

    const simulado = await regularizar(TENANT, { aplicar: false });
    expect(simulado.find((x) => x.recebimentoId === emJaneiro)).toMatchObject({
      estado: 'BLOQUEADA',
      motivo: { codigo: 'PERIODO_IVA_APURADO' },
    });

    const r = await regularizar(TENANT, { aplicar: true });
    expect(r.find((x) => x.recebimentoId === emJaneiro)).toMatchObject({ estado: 'BLOQUEADA', motivo: { codigo: 'PERIODO_IVA_APURADO' } });
    expect(r.find((x) => x.recebimentoId === emFevereiro)).toMatchObject({ estado: 'BLOQUEADA', motivo: { codigo: 'PERIODO_FECHADO' } });
    expect(r.find((x) => x.recebimentoId === emSetembro)).toMatchObject({ estado: 'REGULARIZADA' });
    expect(await db.contaPagar.count({ where: { recebimentoCompraId: { in: [emJaneiro, emFevereiro] } } })).toBe(0);
    expect(await db.contaPagar.count({ where: { recebimentoCompraId: emSetembro } })).toBe(1);
  });

  it('h: no fim, a consulta da issue só devolve as recepções bloqueadas', async () => {
    const restantes = await porRegularizar(TENANT);
    const r = await regularizar(TENANT, { aplicar: false });
    expect(r.every((x) => x.estado === 'BLOQUEADA'), JSON.stringify(r)).toBe(true);
    expect(restantes).toHaveLength(3);
  });
});
