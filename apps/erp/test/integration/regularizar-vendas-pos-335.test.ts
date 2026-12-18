/**
 * Oráculo #335 / #753 — regularização das vendas POS anteriores ao ADR-0041.
 *
 * Estado antigo (montado à mão, como o POS de então o deixava): venda `origem POS`, `CONCLUIDA`
 * (ou `FATURADA` com parte a crédito), sem `faturaId`, SEM lançamento nenhum. A caixa e o stock
 * já tinham sido movimentados pela venda — a regularização não lhes toca.
 *
 * Contrato da regularização:
 *   a. Paga a pronto, sem cliente → Factura-Recibo PAGA contra o Consumidor Final, com a data da
 *      venda; lançamento D meio / C 711 / C 44331 na mesma data; venda ligada; caixa intacta.
 *      O dry-run (omissão) não escreve nada.
 *   b. Com parte a crédito → Factura (série FATURA), EMITIDA, D 411.
 *   c. Idempotente: a segunda corrida não encontra nada e não escreve.
 *   d. Período com IVA apurado → BLOQUEADA `PERIODO_IVA_APURADO`, nada escrito.
 *   e. Período fechado → BLOQUEADA `PERIODO_FECHADO`, nada escrito; as outras seguem.
 *   g. Já com lançamento de origem na venda → BLOQUEADA `VENDA_COM_LANCAMENTO` (decisão manual).
 *   h. Factura viva já apontada à venda → BLOQUEADA `VENDA_JA_COM_DOCUMENTO`.
 *   j. #731: venda com data anterior à do último documento da série → BLOQUEADA
 *      `DATA_ANTERIOR_AO_ULTIMO_DOCUMENTO_DA_SERIE`; nunca re-datada.
 *   f. No fim, a consulta da issue (POS CONCLUIDA/FATURADA sem `faturaId`) só devolve as
 *      bloqueadas; venda CANCELADA não entra (não houve receita).
 *
 * Requer: Docker em execução + @testcontainers/postgresql
 * Degrada graciosamente: SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { Prisma } from '@prisma/client';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

describe.skipIf(skip)('regularizar vendas POS anteriores ao ADR-0041 (#335, #753)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let regularizar: (typeof import('@/server/services/comercial/regularizacao-venda-pos.service'))['regularizarVendasPOS'];
  let porRegularizar: (typeof import('@/server/services/comercial/regularizacao-venda-pos.service'))['vendasPOSPorRegularizar'];
  let registarLancamento: (typeof import('@/server/services/financas/contabilidade.service'))['registarLancamentoContabilistico'];
  let proximoNumeroSerie: (typeof import('@/server/services/financas/faturacao.service'))['proximoNumeroSerie'];
  let emitirDocumentoEmTx: (typeof import('@/server/services/financas/faturacao.service'))['emitirDocumentoEmTx'];

  const sufixo = Date.now();
  const TENANT = `tenant-reg-pos-335-${sufixo}`;
  const USER = `curegpos335${sufixo}`;
  const ctx = { tenantId: TENANT, userId: USER };
  const ANO = Number(new Intl.DateTimeFormat('en', { timeZone: 'Africa/Maputo', year: 'numeric' }).format(new Date()));
  /** 10:00 de Maputo do dia indicado (mês 1-12) do ano corrente. */
  const dia = (mes: number, d: number) => new Date(Date.UTC(ANO, mes - 1, d, 8, 0, 0));

  let produtoId: string;
  let clienteId: string;
  let consumidorFinalId: string;

  const fx = (v: unknown) => Number(String(v)).toFixed(2);

  /** A venda que o POS anterior ao ADR-0041 deixava: 2 × 1000 + 16 % = 2320,00, sem documento nem lançamento. */
  async function vendaAntiga(
    data: Date,
    pagamentos: Array<{ tipo: string; valor: number }>,
    opcoes: { status?: string; clienteId?: string | null } = {},
  ): Promise<string> {
    return runCtx(ctx, () =>
      db.$transaction(async (tx: any) => {
        const numero = await proximoNumeroSerie(tx, 'VENDA', ctx, data);
        const venda = await tx.venda.create({
          data: {
            tenantId: TENANT,
            numero,
            origem: 'POS',
            status: opcoes.status ?? 'CONCLUIDA',
            clienteId: opcoes.clienteId ?? null,
            vendedorId: USER,
            subtotal: 2000,
            descontoTotal: 0,
            ivaTotal: 320,
            total: 2320,
            dataVenda: data,
            createdAt: data,
            itens: {
              create: [
                {
                  tenantId: TENANT,
                  produtoId,
                  nomeProduto: 'Artigo 335',
                  quantidade: 2,
                  precoUnitario: 1000,
                  desconto: 0,
                  taxaIva: 0.16,
                  subtotal: 2000,
                  ivaItem: 320,
                  total: 2320,
                },
              ],
            },
            pagamentos: { create: pagamentos.map((p) => ({ tenantId: TENANT, tipo: p.tipo, valor: p.valor })) },
          },
        });
        return venda.id as string;
      }),
    );
  }

  async function contagens() {
    const series = await db.serieDocumento.findMany({
      where: { tenantId: TENANT, tipo: { in: ['FATURA', 'FATURA_RECIBO'] } },
      select: { id: true, proximoNumero: true },
      orderBy: { id: 'asc' },
    });
    return {
      faturas: await db.fatura.count({ where: { tenantId: TENANT } }),
      lancamentos: await db.lancamento.count({ where: { tenantId: TENANT } }),
      partidas: await db.partidaLancamento.count({ where: { tenantId: TENANT } }),
      movimentosCaixa: await db.movimentoCaixa.count({ where: { tenantId: TENANT } }),
      movimentosStock: await db.movimentoStock.count({ where: { tenantId: TENANT } }),
      vendasSemFatura: await db.venda.count({ where: { tenantId: TENANT, faturaId: null } }),
      series: series.map((x: any) => `${x.id}:${x.proximoNumero}`),
    };
  }

  /** Partidas de um lançamento como `TIPO|conta|valor`, ordenadas. */
  async function resumoPartidas(lancamentoId: string) {
    const partidas = await db.partidaLancamento.findMany({ where: { lancamentoId } });
    const contas = await db.contaPGC.findMany({
      where: { tenantId: TENANT, id: { in: partidas.map((p: any) => p.contaId) } },
      select: { id: true, codigo: true },
    });
    const codigoDe = new Map(contas.map((c: any) => [c.id, c.codigo]));
    return partidas.map((p: any) => `${p.tipo}|${codigoDe.get(p.contaId)}|${fx(p.valor)}`).sort();
  }

  const linhaDoc = () => ({
    produtoId,
    descricao: 'Artigo 335',
    quantidade: 2,
    precoUnitario: 1000,
    desconto: 0,
    taxaIva: 0.16,
    subtotal: 2000,
    ivaItem: 320,
    total: 2320,
    ordemLinha: 0,
  });

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ regularizarVendasPOS: regularizar, vendasPOSPorRegularizar: porRegularizar } = await import(
      '@/server/services/comercial/regularizacao-venda-pos.service'
    ));
    ({ registarLancamentoContabilistico: registarLancamento } = await import(
      '@/server/services/financas/contabilidade.service'
    ));
    ({ proximoNumeroSerie, emitirDocumentoEmTx } = await import('@/server/services/financas/faturacao.service'));
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({
      data: { id: TENANT, nome: 'Tenant regularizar #335', slug: `reg-pos-335-${sufixo}`, nuit: await nuitUnico(db) },
    });
    await db.user.create({
      data: {
        id: USER,
        tenantId: TENANT,
        email: `reg-pos-335-${sufixo}@test.mz`,
        nome: 'Vendedor 335',
        keycloakSub: `kc-reg-pos-335-${sufixo}`,
      },
    });
    await db.$transaction((tx: any) => (bootstrapContabilidade as any)(tx, TENANT), { timeout: 60_000 });

    const cat = await db.categoriaProduto.create({ data: { tenantId: TENANT, nome: 'Mercadorias' } });
    const produto = await db.produto.create({
      data: {
        tenantId: TENANT,
        sku: `SKU-REG-335-${sufixo}`,
        nome: 'Artigo 335',
        categoriaId: cat.id,
        unidadeMedida: 'UN',
        precoVenda: 1000,
        precoCompra: 500,
        margemLucro: 0.3,
        taxaIva: 0.16,
      },
    });
    const cliente = await db.cliente.create({
      data: {
        tenantId: TENANT,
        nome: 'Cliente 335',
        tipo: 'JURIDICA',
        nuit: '400003351',
        email: `cli-reg-335-${sufixo}@test.mz`,
        telefone: '840003351',
        codigo: `CLI-REG-335-${sufixo}`,
        diasPagamento: 30,
        limiteCreditoMT: 1_000_000,
      },
    });
    const cf = await db.cliente.findFirst({ where: { tenantId: TENANT, codigo: 'CF-000000' } });
    expect(cf, 'fixture: Consumidor Final do bootstrap').toBeTruthy();
    produtoId = produto.id;
    clienteId = cliente.id;
    consumidorFinalId = cf.id;
  }, 120_000);

  it('a: paga, sem cliente → dry-run não escreve; aplicar emite FR PAGA ao Consumidor Final com a data da venda', async () => {
    const data = dia(3, 10);
    const vendaId = await vendaAntiga(data, [{ tipo: 'DINHEIRO', valor: 2320 }]);

    const antes = await contagens();
    const simulado = await regularizar(TENANT, { aplicar: false });
    expect(simulado).toHaveLength(1);
    expect(simulado[0]).toMatchObject({ vendaId, estado: 'SIMULADA', documento: 'FATURA_RECIBO', total: '2320.00' });
    expect(simulado[0].data.toISOString()).toBe(data.toISOString());
    expect(await contagens(), 'dry-run não escreve').toEqual(antes);

    const r = await regularizar(TENANT, { aplicar: true });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ vendaId, estado: 'REGULARIZADA', documento: 'FATURA_RECIBO' });
    expect(r[0].faturaNumero, 'o dry-run previu o número emitido').toBe(simulado[0].faturaNumero);

    const venda = await db.venda.findFirst({ where: { id: vendaId, tenantId: TENANT } });
    const fatura = await db.fatura.findFirst({
      where: { tenantId: TENANT, vendaId },
      include: { serieDocumento: { select: { tipo: true } } },
    });
    expect(fatura, 'documento emitido pela venda').toBeTruthy();
    expect(venda.faturaId, 'Venda.faturaId ↔ Fatura.vendaId').toBe(fatura.id);
    expect(venda.status, 'o estado da venda não muda').toBe('CONCLUIDA');
    expect(fatura.serieDocumento.tipo).toBe('FATURA_RECIBO');
    expect(fatura.status).toBe('PAGA');
    expect(fatura.clienteId, 'sem cliente → Consumidor Final').toBe(consumidorFinalId);
    expect(fx(fatura.total)).toBe('2320.00');
    expect(fatura.dataEmissao.toISOString(), 'documento com a data da venda').toBe(data.toISOString());
    expect(fatura.emitidoPorId).toBe(USER);
    expect(fatura.numero).toContain(String(ANO));

    const lancamento = await db.lancamento.findFirst({ where: { id: fatura.lancamentoId, tenantId: TENANT } });
    expect(lancamento.data.toISOString(), 'lançamento com a data da venda').toBe(data.toISOString());
    expect(lancamento.status).toBe('LANCADO');
    expect(await resumoPartidas(fatura.lancamentoId), 'D 111 (dinheiro) / C 711 / C 44331').toEqual([
      'CREDITO|44331|320.00',
      'CREDITO|711|2000.00',
      'DEBITO|111|2320.00',
    ]);

    const depois = await contagens();
    expect(depois.movimentosCaixa, 'a caixa não se toca').toBe(antes.movimentosCaixa);
    expect(depois.movimentosStock, 'o stock não se toca').toBe(antes.movimentosStock);
  });

  it('b: com parte a crédito → Factura EMITIDA ao cliente, D 411', async () => {
    const data = dia(4, 10);
    const vendaId = await vendaAntiga(data, [{ tipo: 'CREDITO', valor: 2320 }], { status: 'FATURADA', clienteId });

    const r = await regularizar(TENANT, { aplicar: true });
    expect(r.find((x: any) => x.vendaId === vendaId)).toMatchObject({ estado: 'REGULARIZADA', documento: 'FATURA' });

    const fatura = await db.fatura.findFirst({
      where: { tenantId: TENANT, vendaId },
      include: { serieDocumento: { select: { tipo: true } } },
    });
    expect(fatura.serieDocumento.tipo).toBe('FATURA');
    expect(fatura.status).toBe('EMITIDA');
    expect(fatura.clienteId).toBe(clienteId);
    expect(fatura.dataEmissao.toISOString()).toBe(data.toISOString());
    expect(fatura.dataVencimento.toISOString(), 'vencimento pelo prazo do cliente').toBe(
      new Date(data.getTime() + 30 * 86_400_000).toISOString(),
    );
    expect(await resumoPartidas(fatura.lancamentoId)).toEqual([
      'CREDITO|44331|320.00',
      'CREDITO|711|2000.00',
      'DEBITO|411|2320.00',
    ]);
  });

  it('c: idempotente — a segunda corrida não encontra nada e não escreve', async () => {
    const antes = await contagens();
    expect(await regularizar(TENANT, { aplicar: true })).toEqual([]);
    expect(await contagens()).toEqual(antes);
  });

  it('d: período com IVA apurado → BLOQUEADA PERIODO_IVA_APURADO, nada escrito', async () => {
    const vendaId = await vendaAntiga(dia(1, 15), [{ tipo: 'CARTAO', valor: 2320 }]);
    const periodo = await db.periodoContabil.findFirst({ where: { tenantId: TENANT, codigo: `${ANO}-01` } });
    expect(periodo, 'fixture: período de Janeiro').toBeTruthy();
    await db.apuramentoIva.create({
      data: {
        tenantId: TENANT,
        periodoId: periodo.id,
        versao: 1,
        estado: 'APURADO',
        totalIvaLiquidado: 0,
        totalIvaDedutivel: 0,
        totalRegularizacoes: 0,
        saldoApuramento: 0,
        apuradoPorId: USER,
        keycloakSub: `kc-reg-pos-335-${sufixo}`,
      },
    });

    const antes = await contagens();
    const simulado = await regularizar(TENANT, { aplicar: false });
    expect(simulado.find((x: any) => x.vendaId === vendaId)).toMatchObject({
      estado: 'BLOQUEADA',
      motivo: { codigo: 'PERIODO_IVA_APURADO' },
    });
    const r = await regularizar(TENANT, { aplicar: true });
    expect(r.find((x: any) => x.vendaId === vendaId)).toMatchObject({
      estado: 'BLOQUEADA',
      motivo: { codigo: 'PERIODO_IVA_APURADO' },
    });
    expect(await contagens(), 'nada escrito').toEqual(antes);
  });

  it('e: período fechado → BLOQUEADA PERIODO_FECHADO, nada escrito; a venda seguinte regulariza', async () => {
    const fechada = await vendaAntiga(dia(2, 15), [{ tipo: 'DINHEIRO', valor: 2320 }]);
    await db.periodoContabil.updateMany({ where: { tenantId: TENANT, codigo: `${ANO}-02` }, data: { estado: 'FECHADO' } });
    const aberta = await vendaAntiga(dia(5, 15), [{ tipo: 'MPESA', valor: 2320 }]);

    const r = await regularizar(TENANT, { aplicar: true });
    expect(r.find((x: any) => x.vendaId === fechada)).toMatchObject({
      estado: 'BLOQUEADA',
      motivo: { codigo: 'PERIODO_FECHADO' },
    });
    expect(r.find((x: any) => x.vendaId === aberta)).toMatchObject({ estado: 'REGULARIZADA' });
    expect((await db.venda.findFirst({ where: { id: fechada } })).faturaId).toBeNull();
    expect(await db.fatura.count({ where: { tenantId: TENANT, vendaId: fechada } })).toBe(0);
  });

  it('g: venda já com lançamento de origem nela → BLOQUEADA VENDA_COM_LANCAMENTO, nada escrito', async () => {
    const data = dia(6, 10);
    const vendaId = await vendaAntiga(data, [{ tipo: 'DINHEIRO', valor: 2320 }]);
    await runCtx(ctx, () =>
      db.$transaction((tx: any) =>
        registarLancamento(
          tx,
          {
            data,
            diarioTipo: 'VENDAS',
            origem: 'VENDA',
            documentoOrigemId: vendaId,
            documentoOrigemTipo: 'Venda',
            historico: 'Lançamento manual da venda',
            partidas: [
              { contaCodigo: '111', tipo: 'DEBITO', valor: '2320.00', historico: 'caixa' },
              { contaCodigo: '711', tipo: 'CREDITO', valor: '2000.00', historico: 'receita' },
              { contaCodigo: '44331', tipo: 'CREDITO', valor: '320.00', historico: 'IVA' },
            ],
          },
          ctx,
        ),
      ),
    );

    const antes = await contagens();
    const r = await regularizar(TENANT, { aplicar: true });
    expect(r.find((x: any) => x.vendaId === vendaId)).toMatchObject({
      estado: 'BLOQUEADA',
      motivo: { codigo: 'VENDA_COM_LANCAMENTO' },
    });
    expect(await contagens()).toEqual(antes);
  });

  it('h: factura viva já apontada à venda → BLOQUEADA VENDA_JA_COM_DOCUMENTO, nada escrito', async () => {
    const data = dia(6, 12);
    const vendaId = await vendaAntiga(data, [{ tipo: 'CREDITO', valor: 2320 }], { status: 'FATURADA', clienteId });
    await runCtx(ctx, () =>
      db.$transaction((tx: any) =>
        emitirDocumentoEmTx(
          tx,
          { clienteId, vendaId, moeda: 'MZN', dataEmissao: data, dataVencimento: data, linhas: [linhaDoc()] } as any,
          ctx,
        ),
      ),
    );

    const antes = await contagens();
    const r = await regularizar(TENANT, { aplicar: true });
    expect(r.find((x: any) => x.vendaId === vendaId)).toMatchObject({
      estado: 'BLOQUEADA',
      motivo: { codigo: 'VENDA_JA_COM_DOCUMENTO' },
    });
    expect(await contagens()).toEqual(antes);
  });

  it('j: #731 — data anterior ao último documento da série → BLOQUEADA, nunca re-datada', async () => {
    const posterior = dia(8, 10);
    // Um documento já emitido na série FATURA_RECIBO com data posterior à venda antiga.
    await runCtx(ctx, () =>
      db.$transaction((tx: any) =>
        emitirDocumentoEmTx(
          tx,
          {
            clienteId: consumidorFinalId,
            moeda: 'MZN',
            dataEmissao: posterior,
            dataVencimento: posterior,
            linhas: [linhaDoc()],
          } as any,
          ctx,
          { tipoSerie: 'FATURA_RECIBO', pagamentos: [{ tipo: 'DINHEIRO', valor: new Prisma.Decimal(2320) }] } as any,
        ),
      ),
    );
    const vendaId = await vendaAntiga(dia(7, 10), [{ tipo: 'DINHEIRO', valor: 2320 }]);

    const antes = await contagens();
    const r = await regularizar(TENANT, { aplicar: true });
    expect(r.find((x: any) => x.vendaId === vendaId)).toMatchObject({
      estado: 'BLOQUEADA',
      motivo: { codigo: 'DATA_ANTERIOR_AO_ULTIMO_DOCUMENTO_DA_SERIE' },
    });
    expect(await contagens(), 'nada escrito, nada re-datado').toEqual(antes);
  });

  it('f: no fim, a consulta da issue só devolve as bloqueadas; a venda CANCELADA não entra', async () => {
    await vendaAntiga(dia(9, 10), [], { status: 'CANCELADA' });

    const r = await regularizar(TENANT, { aplicar: true });
    const bloqueadas = r.filter((x: any) => x.estado === 'BLOQUEADA').map((x: any) => x.vendaId).sort();
    // d (IVA apurado), e (fechado), g (com lançamento), h (com documento), j (#731).
    expect(bloqueadas).toHaveLength(5);
    expect(r.every((x: any) => x.estado === 'BLOQUEADA')).toBe(true);

    // A consulta da #753, à letra: vendas POS CONCLUIDA/FATURADA sem `faturaId`.
    const linhas = await db.$queryRaw`
      SELECT v.id FROM "Venda" v
      WHERE v."tenantId" = ${TENANT} AND v.origem = 'POS' AND v."faturaId" IS NULL
        AND v.status IN ('CONCLUIDA', 'FATURADA')
    `;
    expect((linhas as Array<{ id: string }>).map((l) => l.id).sort()).toEqual(bloqueadas);
    expect((await porRegularizar(TENANT)).map((v: any) => v.vendaId).sort()).toEqual(bloqueadas);
  });
});
