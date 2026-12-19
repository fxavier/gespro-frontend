/**
 * Seed de finanças (WS D):
 *  - ContaPGC: 504 contas PGC-NIRF (plano-contas-pgc.json)
 *  - Diários contabilísticos por tipo
 *  - SerieDocumento para cada TipoSerieDocumento
 *  - ContaBancaria: as contas do tenant demo, ligadas ao PGC
 *  - RegraSugestaoLancamento: comissões e encargos bancários → 6981 (ADR-0038, RF §9)
 *
 * Exporta seedFinancas(prisma, tenantId) e seedFaturasDemo(prisma, tenantId) —
 * chamados por prisma/seed/index.ts (as facturas só depois do seed de comercial,
 * porque são de clientes reais).
 */
import type { PrismaClient } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { CONTA_VENDAS_OMISSAO } from '../../src/server/services/financas/conta-vendas.service';
import { reservarNumeros } from './demo-vendas';
import {
  bootstrapPlanoContas,
  bootstrapDiarios,
  bootstrapSeriesDocumento,
  bootstrapContasNaturezaNotaDebito,
  semearRubricasFluxo,
  bootstrapRegrasSugestao,
} from '../../src/server/provisioning/tenant-bootstrap';

const ANO = new Date().getFullYear();

// ---------------------------------------------------------------------------
// Seed principal
// ---------------------------------------------------------------------------

export async function seedFinancas(prisma: PrismaClient, tenantId: string): Promise<void> {
  console.log('[WS-D] Seed financas iniciado...');

  await seedPlanoContas(prisma, tenantId);
  await seedDiarios(prisma, tenantId);
  await seedSeriesDocumento(prisma, tenantId);
  await seedContasBancarias(prisma, tenantId);
  // Regra de sugestão por omissão (ADR-0038, RF §9): a mesma do registo
  // público, pelo bootstrap partilhado (issue #140). Idempotente por contagem.
  const regraCriada = await bootstrapRegrasSugestao(prisma, tenantId);
  // No seed um plano sem 6981 é defeito, não uma escolha do tenant: falha alto.
  if (!regraCriada && (await prisma.regraSugestaoLancamento.count({ where: { tenantId } })) === 0) {
    throw new Error('[WS-D] ContaPGC 6981 em falta — plano de contas não semeado.');
  }
  console.log(
    regraCriada
      ? '[WS-D] RegraSugestaoLancamento: regra por omissão criada.'
      : '[WS-D] RegraSugestaoLancamento: o tenant já tem regras (ou não tem 6981) — nada escrito.',
  );

  console.log('[WS-D] Seed financas concluído.');
}

// ---------------------------------------------------------------------------
// Contas PGC-NIRF, diários e séries: delegados ao bootstrap partilhado
// (src/server/provisioning/tenant-bootstrap.ts, spec 19) — uma única definição,
// chamável tanto por este script como pelo provisionamento self-service.
// ---------------------------------------------------------------------------

async function seedPlanoContas(prisma: PrismaClient, tenantId: string): Promise<void> {
  const criadas = await bootstrapPlanoContas(prisma, tenantId);
  console.log(`[WS-D] ContaPGC: ${criadas} criadas (restantes já existiam).`);
  const naturezas = await bootstrapContasNaturezaNotaDebito(prisma, tenantId);
  console.log(`[WS-D] ContaNaturezaNotaDebito: ${naturezas} criadas.`);
  // DFC (spec 22 WS-2, ADR-0037 §3): rubricas SISTEMA + mapeamento de todas as
  // folhas + versão 1. Tenant que já tem versão não é tocado: o mapeamento é
  // dele, e a 2.ª corrida do seed não escreve nada.
  const dfc = await semearRubricasFluxo(prisma, tenantId);
  console.log(
    dfc.versaoCriada
      ? `[WS-D] DFC: ${dfc.rubricas} rubricas e ${dfc.mapeamentos} mapeamentos criados; versão 1 do mapeamento criada.`
      : '[WS-D] DFC: o tenant já tem versão do mapeamento — nada escrito.',
  );
}

async function seedDiarios(prisma: PrismaClient, tenantId: string): Promise<void> {
  const criados = await bootstrapDiarios(prisma, tenantId);
  console.log(`[WS-D] Diários: ${criados} criados.`);
}

async function seedSeriesDocumento(prisma: PrismaClient, tenantId: string): Promise<void> {
  const criadas = await bootstrapSeriesDocumento(prisma, tenantId);
  console.log(`[WS-D] SerieDocumento: ${criadas} criadas.`);
}

// ---------------------------------------------------------------------------
// 4. Contas bancárias do tenant demo
//
// Ao contrário do plano de contas, dos diários e das séries, uma conta bancária
// NÃO é bootstrap de tenant — é dado do cliente. Por isso vive aqui e não em
// tenant-bootstrap.ts.
//
// `saldoAtual` fica a zero de propósito: é derivado dos movimentos (append-only)
// e o serviço recusa-se a aceitá-lo como entrada. Semear um saldo era inventar
// um número que o razão não confirma.
//
// A conta contabilística tem de ser folha da classe 1 (`validarContaContabilBancaria`).
// Idempotente pela chave natural @@unique([tenantId, banco, numeroConta]).
// ---------------------------------------------------------------------------

const CONTAS_BANCARIAS = [
  {
    banco: 'Millennium bim',
    agencia: 'Sede — Av. 25 de Setembro',
    numeroConta: '178903456',
    tipoConta: 'CORRENTE',
    moeda: 'MZN',
    contaPgc: '121',
  },
  {
    banco: 'BCI',
    agencia: 'Maputo Baixa',
    numeroConta: '48920174501',
    tipoConta: 'CORRENTE',
    moeda: 'MZN',
    contaPgc: '121',
  },
  {
    banco: 'Standard Bank',
    agencia: 'Matola',
    numeroConta: '0103331290004',
    tipoConta: 'DEPOSITO_PRAZO',
    moeda: 'MZN',
    contaPgc: '123',
  },
  {
    banco: 'M-Pesa',
    agencia: 'Vodacom',
    numeroConta: '841234567',
    tipoConta: 'CARTEIRA_MOVEL',
    moeda: 'MZN',
    contaPgc: '121',
  },
] as const;

async function seedContasBancarias(prisma: PrismaClient, tenantId: string): Promise<void> {
  let criadas = 0;

  for (const def of CONTAS_BANCARIAS) {
    const conta = await prisma.contaPGC.findFirst({
      where: { tenantId, codigo: def.contaPgc },
      select: { id: true },
    });
    if (!conta) throw new Error(`[WS-D] ContaPGC ${def.contaPgc} em falta — plano de contas não semeado.`);

    const existente = await prisma.contaBancaria.findFirst({
      where: { tenantId, banco: def.banco, numeroConta: def.numeroConta },
      select: { id: true },
    });
    if (existente) continue;

    await prisma.contaBancaria.create({
      data: {
        tenantId,
        banco: def.banco,
        agencia: def.agencia,
        numeroConta: def.numeroConta,
        tipoConta: def.tipoConta,
        moeda: def.moeda,
        contaContabilId: conta.id,
        saldoAtual: new Prisma.Decimal(0),
      },
    });
    criadas += 1;
  }

  console.log(`[WS-D] ContaBancaria: ${criadas} criadas (restantes já existiam).`);
}

// ---------------------------------------------------------------------------
// 5. Faturas demo
//
// #969 — o número sai da série (o mesmo `reservarNumeros` do funil) e o cliente é
// real (CLI-0001 e CLI-0002, do seed de comercial). Corre depois do seed de
// comercial e antes do funil: num tenant novo ficam FAT/<ano>/000001 e 000002.
// ---------------------------------------------------------------------------

/** Clientes do seed de comercial a quem as duas facturas são emitidas, por ordem. */
const CLIENTES_FATURAS_DEMO = ['CLI-0001', 'CLI-0002'] as const;

export async function seedFaturasDemo(prisma: PrismaClient, tenantId: string): Promise<void> {
  const contaExistente = await prisma.fatura.count({ where: { tenantId } });
  if (contaExistente > 0) {
    console.log('[WS-D] Faturas demo: já existem, ignorando.');
    return;
  }

  const clientes = await prisma.cliente.findMany({
    where: { tenantId, codigo: { in: [...CLIENTES_FATURAS_DEMO] } },
    select: { id: true, codigo: true },
  });
  const clienteId = (codigo: string): string => {
    const c = clientes.find((x) => x.codigo === codigo);
    if (!c) throw new Error(`[WS-D] Faturas demo: cliente ${codigo} em falta — corre depois do seed de comercial.`);
    return c.id;
  };

  const faturasDemo = [
    {
      clienteId: clienteId(CLIENTES_FATURAS_DEMO[0]),
      moeda: 'MZN',
      subtotal: new Prisma.Decimal('120000.00'),
      descontoTotal: new Prisma.Decimal('0.00'),
      baseIva: new Prisma.Decimal('120000.00'),
      ivaTotal: new Prisma.Decimal('19200.00'),
      total: new Prisma.Decimal('139200.00'),
      totalPago: new Prisma.Decimal('139200.00'),
      status: 'PAGA' as const,
      dataEmissao: new Date(`${ANO}-01-15`),
      dataVencimento: new Date(`${ANO}-01-30`),
      dataPagamento: new Date(`${ANO}-01-20`),
      observacoes: 'Computador Dell OptiPlex — pagamento via TPA',
      linhas: [
        {
          descricao: 'Computador Dell OptiPlex 3090',
          quantidade: new Prisma.Decimal('2'),
          precoUnitario: new Prisma.Decimal('60000.00'),
          desconto: new Prisma.Decimal('0.00'),
          taxaIva: new Prisma.Decimal('0.16'),
          subtotal: new Prisma.Decimal('120000.00'),
          ivaItem: new Prisma.Decimal('19200.00'),
          total: new Prisma.Decimal('139200.00'),
          ordemLinha: 0,
        },
      ],
    },
    {
      clienteId: clienteId(CLIENTES_FATURAS_DEMO[1]),
      moeda: 'MZN',
      subtotal: new Prisma.Decimal('33000.00'),
      descontoTotal: new Prisma.Decimal('2000.00'),
      baseIva: new Prisma.Decimal('33000.00'),
      ivaTotal: new Prisma.Decimal('5280.00'),
      total: new Prisma.Decimal('38280.00'),
      totalPago: new Prisma.Decimal('0.00'),
      status: 'EMITIDA' as const,
      dataEmissao: new Date(`${ANO}-02-01`),
      dataVencimento: new Date(`${ANO}-02-28`),
      dataPagamento: null,
      observacoes: 'Serviço de consultoria em TI',
      linhas: [
        {
          descricao: 'Serviço de consultoria (40h)',
          quantidade: new Prisma.Decimal('40'),
          precoUnitario: new Prisma.Decimal('875.00'),
          desconto: new Prisma.Decimal('2000.00'),
          taxaIva: new Prisma.Decimal('0.16'),
          subtotal: new Prisma.Decimal('33000.00'),
          ivaItem: new Prisma.Decimal('5280.00'),
          total: new Prisma.Decimal('38280.00'),
          ordemLinha: 0,
        },
      ],
    },
  ];

  // Conta demo para emissão (userId demo)
  const userDemo = await prisma.user.findFirst({ where: { tenantId } });
  if (!userDemo) {
    console.warn('[WS-D] Utilizador demo não encontrado; faturas demo ignoradas.');
    return;
  }

  const { serieId, numeros } = await reservarNumeros(prisma, tenantId, 'FATURA', faturasDemo.length, ANO);

  for (const [i, f] of faturasDemo.entries()) {
    const { linhas, ...dadosFatura } = f;

    const fatura = await prisma.fatura.create({
      data: {
        tenantId,
        serieDocumentoId: serieId,
        numero: numeros[i]!,
        ...dadosFatura,
        emitidoPorId: userDemo.id,
      },
    });

    for (const l of linhas) {
      await prisma.linhaFatura.create({
        // #949 — o `demo-contabilidade` lança a emissão destas facturas a 711 (sem receitas por
        // conta); a linha grava a mesma conta, que é a que uma NC estorna (#917).
        data: { tenantId, faturaId: fatura.id, ...l, contaVendasCodigo: CONTA_VENDAS_OMISSAO },
      });
    }
  }

  console.log(`[WS-D] Faturas demo: ${numeros.join(', ')}.`);
}
