/**
 * Serviço de apuramento periódico do IVA (ADR-0034).
 *
 * Responsabilidades:
 *  - Apurar o IVA de um período a partir do razão (GroupBy, não `findMany`)
 *  - Gerar o lançamento de apuramento via `registarLancamentoContabilistico`
 *  - Gravar `ApuramentoIva` + `LinhaApuramentoIva` (append-only)
 *  - Detectar e gravar divergências base×taxa vs imposto do razão
 *  - Recusar em vez de calcular incorrectamente (§4)
 *
 * NÃO escreve directamente em `Lancamento` ou `PartidaLancamento` —
 * usa `registarLancamentoContabilistico` (gate-periodo.mjs).
 */
import 'server-only';
import { Prisma } from '@prisma/client';
import { prismaBase } from '@/server/db/client';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import { getRequestContext } from '@/server/observability/context';
import {
  registarLancamentoContabilistico,
  estornarLancamentoEmTx,
  FILTRO_LANCAMENTO_MAPA,
  CONTAS_IVA_FILTRO,
} from './contabilidade.service';
import { SEM_ABERTURA_REAFIRMADA } from './fora-de-fecho-e-abertura';
import { faturasPOSPorIntegrarEmTx, sessoesPOSPorIntegrarEmTx } from './integracao-pos-pendentes';
import type {
  ApuramentoIvaComLinhas,
  ApuramentoIva,
  LinhaApuramentoIva,
  ApurarIvaInput,
  EstornarApuramentoInput,
  MarcarDeclaradoInput,
  IApuramentoIvaService,
  DocumentoSemLancamento,
  Ctx,
} from './apuramento-iva.interface';
import {
  transitarApuramento,
  IVA_PREFIXOS,
  CONTA_DEDUTIVEL,
} from './apuramento-iva.interface';

// ---------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------

const TOLERANCIA_ARREDONDAMENTO = new Prisma.Decimal('0.01');
const TAXA_NORMAL = new Prisma.Decimal('0.160000');

// Período a partir do qual regimeIva deixa de ser lido (ADR-0034 §5)
const PERIODO_LEI_10_2025 = '2026-01';

// ---------------------------------------------------------------------------
// Tipos auxiliares
// ---------------------------------------------------------------------------

interface SaldoConta {
  codigo: string;
  nome: string;
  /** Positivo = devedor; negativo = credor (natureza DEVEDORA convencional). */
  saldo: Prisma.Decimal;
}

export interface PartidaCalculada {
  contaCodigo: string;
  tipo: 'DEBITO' | 'CREDITO';
  valor: Prisma.Decimal;
  historico?: string;
}

export interface ResultadoCalculo {
  partidas: PartidaCalculada[];
  totalLiquidado: Prisma.Decimal;
  totalDedutivel: Prisma.Decimal;
  totalRegularizacoes: Prisma.Decimal;
  /** Positivo = a pagar; negativo = a recuperar. */
  saldoApuramento: Prisma.Decimal;
  creditoReportado: Prisma.Decimal;
}

// ---------------------------------------------------------------------------
// Lógica de cálculo pura (testável sem DB)
// ---------------------------------------------------------------------------

/**
 * Calcula o saldo de cada conta a partir de agregados de partidas.
 * Para contas de natureza DEVEDORA: saldo = débitos − créditos.
 * Saldo negativo indica posição credora (ex.: 44331 após faturação normal).
 */
export function calcularSaldos(
  agregados: Array<{ contaId: string; tipo: string; _sum: { valor: Prisma.Decimal | null } }>,
  contas: Map<string, { codigo: string; nome: string }>,
): Map<string, SaldoConta> {
  const intermediario = new Map<
    string,
    { codigo: string; nome: string; debitos: Prisma.Decimal; creditos: Prisma.Decimal }
  >();

  for (const a of agregados) {
    const conta = contas.get(a.contaId);
    if (!conta) continue;
    const e = intermediario.get(a.contaId) ?? {
      codigo: conta.codigo,
      nome: conta.nome,
      debitos: new Prisma.Decimal(0),
      creditos: new Prisma.Decimal(0),
    };
    const valor = a._sum.valor ?? new Prisma.Decimal(0);
    if (a.tipo === 'DEBITO') e.debitos = e.debitos.plus(valor);
    else e.creditos = e.creditos.plus(valor);
    intermediario.set(a.contaId, e);
  }

  const resultado = new Map<string, SaldoConta>();
  for (const [id, e] of intermediario) {
    resultado.set(id, {
      codigo: e.codigo,
      nome: e.nome,
      saldo: e.debitos.minus(e.creditos),
    });
  }
  return resultado;
}

/**
 * Monta as partidas do lançamento de apuramento e calcula os totais.
 * Função pura — testável sem base de dados.
 *
 * Lógica (ADR-0034 §2):
 *  1. D 4433x pelo saldo credor (IVA liquidado → zerando)
 *  2. C 4432x pelo saldo devedor (IVA dedutível → zerando)
 *  3. 44342 (a favor do Estado): D pelo saldo credor
 *     44341 (a favor do sujeito passivo): C pelo saldo devedor
 *  4. Crédito reportado do período anterior: D 4435 / C 4438 (ADR-0034 §3)
 *  5. Net → C 4435 (a pagar) ou D 4435 + D 4438 (a recuperar)
 *  6. Zerar 4435 → D 4435 / C 4437 (a pagar) ou D 4438 / C 4435 (a recuperar)
 */
export function montarPartidasApuramento(
  saldos: Map<string, SaldoConta>,
  creditoReportadoDe4438: Prisma.Decimal,
): ResultadoCalculo {
  const partidas: PartidaCalculada[] = [];
  let totalLiquidado = new Prisma.Decimal(0);
  let totalDedutivel = new Prisma.Decimal(0);
  let regularizacoesEstado = new Prisma.Decimal(0);
  let regularizacoesSP = new Prisma.Decimal(0);

  // Passo 1: D 4433x (saldo credor = sc.saldo < 0 → |sc.saldo|)
  for (const sc of saldos.values()) {
    if (!sc.codigo.startsWith(IVA_PREFIXOS.liquidado)) continue;
    const saldoCredor = sc.saldo.negated();
    if (saldoCredor.lessThanOrEqualTo(0)) continue;
    partidas.push({ contaCodigo: sc.codigo, tipo: 'DEBITO', valor: saldoCredor });
    totalLiquidado = totalLiquidado.plus(saldoCredor);
  }

  // Passo 2: C 4432x (saldo devedor = sc.saldo > 0)
  for (const sc of saldos.values()) {
    if (!sc.codigo.startsWith(IVA_PREFIXOS.dedutivel)) continue;
    if (sc.saldo.lessThanOrEqualTo(0)) continue;
    partidas.push({ contaCodigo: sc.codigo, tipo: 'CREDITO', valor: sc.saldo });
    totalDedutivel = totalDedutivel.plus(sc.saldo);
  }

  // Passo 3: regularizações
  for (const sc of saldos.values()) {
    if (!sc.codigo.startsWith(IVA_PREFIXOS.regularizacoes)) continue;
    if (sc.codigo === '44341') {
      // A favor do sujeito passivo — saldo devedor → C 44341 (ADR-0034 §2)
      if (sc.saldo.greaterThan(0)) {
        partidas.push({ contaCodigo: '44341', tipo: 'CREDITO', valor: sc.saldo });
        regularizacoesSP = regularizacoesSP.plus(sc.saldo);
      }
    } else if (sc.codigo === '44342') {
      // A favor do Estado — saldo credor → D 44342 (ADR-0034 §2)
      const saldoCredor = sc.saldo.negated();
      if (saldoCredor.greaterThan(0)) {
        partidas.push({ contaCodigo: '44342', tipo: 'DEBITO', valor: saldoCredor });
        regularizacoesEstado = regularizacoesEstado.plus(saldoCredor);
      }
    }
    // 44343 (pro rata): PRORATA_NAO_SUPORTADO recusou antes de chegar aqui — qualquer
    // saída isenta (0 %) ou a taxa não-standard no período é recusada no passo 5 (#208)
  }

  const totalRegularizacoes = regularizacoesEstado.minus(regularizacoesSP);

  // Passo 4a: contrapartida 4435 para os passos 1-3 (ADR-0034 §2, ponto 4)
  // netOperacional = liquidado + reg_estado - dedutivel - reg_sp
  const netOperacional = totalLiquidado.minus(totalDedutivel).plus(totalRegularizacoes);
  if (netOperacional.greaterThan(0)) {
    // Passos 1-3 têm mais débitos que créditos → 4435 fica credor
    partidas.push({ contaCodigo: IVA_PREFIXOS.apuramento, tipo: 'CREDITO', valor: netOperacional });
  } else if (netOperacional.lessThan(0)) {
    // Passos 1-3 têm mais créditos que débitos → 4435 fica devedor
    partidas.push({
      contaCodigo: IVA_PREFIXOS.apuramento,
      tipo: 'DEBITO',
      valor: netOperacional.negated(),
    });
  }

  // Passo 4b: crédito reportado do período anterior: D 4435 / C 4438 (ADR-0034 §3)
  if (creditoReportadoDe4438.greaterThan(0)) {
    partidas.push({ contaCodigo: IVA_PREFIXOS.apuramento, tipo: 'DEBITO', valor: creditoReportadoDe4438 });
    partidas.push({ contaCodigo: IVA_PREFIXOS.aRecuperar, tipo: 'CREDITO', valor: creditoReportadoDe4438 });
  }

  // Saldo de 4435 após passos 4a e 4b:
  //   D 4435 += creditoReportado + |netOp| (se netOp < 0)
  //   C 4435 += netOp (se netOp > 0)
  // Saldo devedor = creditoReportado - netOp  (sempre)
  const saldo4435Devedor = creditoReportadoDe4438.minus(netOperacional);

  // Passo 5: zerar 4435 para 4437 (a pagar) ou 4438 (a recuperar)
  if (saldo4435Devedor.greaterThan(0)) {
    // 4435 é devedor → IVA a recuperar: D 4438, C 4435
    partidas.push({ contaCodigo: IVA_PREFIXOS.aRecuperar, tipo: 'DEBITO', valor: saldo4435Devedor });
    partidas.push({ contaCodigo: IVA_PREFIXOS.apuramento, tipo: 'CREDITO', valor: saldo4435Devedor });
  } else if (saldo4435Devedor.lessThan(0)) {
    // 4435 é credor → IVA a pagar: D 4435, C 4437
    const saldo4435Credor = saldo4435Devedor.negated();
    partidas.push({ contaCodigo: IVA_PREFIXOS.apuramento, tipo: 'DEBITO', valor: saldo4435Credor });
    partidas.push({ contaCodigo: IVA_PREFIXOS.aPagar, tipo: 'CREDITO', valor: saldo4435Credor });
  }
  // Se saldo4435 = 0: 4435 já está a zero, sem entradas adicionais

  // saldoApuramento para o DB: positivo = a pagar; negativo = a recuperar
  // = negated(saldo4435Devedor) = netOperacional - creditoReportado
  const saldoApuramento = netOperacional.minus(creditoReportadoDe4438);

  return {
    partidas,
    totalLiquidado,
    totalDedutivel,
    totalRegularizacoes,
    saldoApuramento,
    creditoReportado: creditoReportadoDe4438,
  };
}

/**
 * Calcula a divergência entre base×taxa e imposto do razão.
 * Devolve o valor absoluto da divergência se > tolerância, ou null.
 */
export function calcularDivergencia(
  base: Prisma.Decimal | null,
  taxa: Prisma.Decimal | null,
  imposto: Prisma.Decimal,
): Prisma.Decimal | null {
  if (!base || !taxa) return null;
  const esperado = base.times(taxa).toDecimalPlaces(2);
  const diff = esperado.minus(imposto).abs();
  return diff.greaterThan(TOLERANCIA_ARREDONDAMENTO) ? diff.toDecimalPlaces(2) : null;
}

// ---------------------------------------------------------------------------
// apurarIva — operação principal
// ---------------------------------------------------------------------------

export async function apurarIva(
  input: ApurarIvaInput,
  ctx: Ctx,
): Promise<ApuramentoIvaComLinhas> {
  return prismaBase.$transaction(async (tx) => {
    // 1. Bloquear o período com FOR UPDATE (ADR-0033 §5)
    const periodos = await tx.$queryRaw<
      Array<{
        id: string;
        codigo: string;
        estado: string;
        dataInicio: Date;
        dataFim: Date;
        ordem: number;
      }>
    >`
      SELECT id, codigo, estado, "dataInicio", "dataFim", ordem
      FROM "PeriodoContabil"
      WHERE id = ${input.periodoId} AND "tenantId" = ${ctx.tenantId}
      FOR UPDATE
    `;
    if (!periodos.length) throw new NotFoundError('Período não encontrado');
    const periodo = periodos[0];
    // O período 13 só recebe o encerramento; o IVA apura-se nos doze mensais (ADR-0035 §2/§7, #138)
    if (periodo.ordem === 13) {
      throw new BusinessRuleError(
        'APURAMENTO_PERIODO_ENCERRAMENTO',
        `O período ${periodo.codigo} é o do encerramento do exercício e não tem IVA a apurar.`,
      );
    }
    if (periodo.estado !== 'ABERTO') {
      throw new BusinessRuleError('PERIODO_FECHADO', `Período ${periodo.codigo} está fechado`);
    }

    // 2. PERIODO_JA_APURADO
    const jaApurado = await tx.apuramentoIva.findFirst({
      where: {
        tenantId: ctx.tenantId,
        periodoId: input.periodoId,
        estado: { in: ['APURADO', 'DECLARADO'] },
      },
    });
    if (jaApurado) {
      throw new BusinessRuleError(
        'PERIODO_JA_APURADO',
        `O período ${periodo.codigo} já tem um apuramento activo (versão ${jaApurado.versao}). ` +
          'Para corrigir, estorne-o e execute de novo.',
      );
    }

    // 3. PERIODO_COM_RASCUNHOS (ADR-0034 §4)
    const rascunhos = await tx.lancamento.count({
      where: { tenantId: ctx.tenantId, periodoId: input.periodoId, status: 'RASCUNHO' },
    });
    if (rascunhos > 0) {
      throw new BusinessRuleError(
        'PERIODO_COM_RASCUNHOS',
        `O período ${periodo.codigo} tem ${rascunhos} lançamento(s) em rascunho. ` +
          'Confirme ou elimine antes de apurar.',
      );
    }

    // 4a. VENDAS_POS_POR_INTEGRAR (ADR-0057 §4): vendas POS à espera do fecho da sua sessão.
    //     A acção é fechar a sessão — por isso o detalhe lista as sessões, não os documentos.
    const janela = { gte: periodo.dataInicio, lte: periodo.dataFim };
    const porIntegrar = await faturasPOSPorIntegrarEmTx(tx, ctx.tenantId, janela);
    if (porIntegrar.length > 0) {
      const sessoes = await sessoesPOSPorIntegrarEmTx(tx, ctx.tenantId, janela);
      throw new BusinessRuleError(
        'VENDAS_POS_POR_INTEGRAR',
        `O período ${periodo.codigo} tem ${porIntegrar.length} venda(s) POS à espera da integração ` +
          `contabilística de ${sessoes.length} sessão(ões) POS ainda aberta(s). Feche as sessões POS ` +
          '(ou o caixa delas) e volte a apurar.',
        { sessoes: sessoes.map((x) => ({ ...x, abertoEm: x.abertoEm.toISOString() })) },
      );
    }

    // 4b. DOCUMENTO_SEM_LANCAMENTO (ADR-0034 §4)
    //    Devolve QUAIS são os documentos, não só quantos: «tem 3 documentos sem
    //    lançamento» obriga o utilizador a procurá-los à mão num período inteiro.
    const seleccao = { select: { id: true, numero: true, dataEmissao: true } } as const;
    const [faturasSL, ncSL, ndSL] = await Promise.all([
      tx.fatura.findMany({
        where: {
          tenantId: ctx.tenantId,
          status: { in: ['EMITIDA', 'PAGA', 'PARCIALMENTE_PAGA', 'VENCIDA'] },
          lancamentoId: null,
          dataEmissao: janela,
        },
        orderBy: { dataEmissao: 'asc' },
        ...seleccao,
      }),
      tx.notaCredito.findMany({
        where: {
          tenantId: ctx.tenantId,
          status: { in: ['EMITIDA', 'LIQUIDADA'] },
          lancamentoId: null,
          dataEmissao: janela,
        },
        orderBy: { dataEmissao: 'asc' },
        ...seleccao,
      }),
      tx.notaDebito.findMany({
        where: {
          tenantId: ctx.tenantId,
          status: { in: ['EMITIDA', 'LIQUIDADA'] },
          lancamentoId: null,
          dataEmissao: janela,
        },
        orderBy: { dataEmissao: 'asc' },
        ...seleccao,
      }),
    ]);
    const listar = (
      docs: { id: string; numero: string; dataEmissao: Date }[],
      tipo: DocumentoSemLancamento['tipo'],
    ): DocumentoSemLancamento[] =>
      docs.map((d) => ({ tipo, id: d.id, numero: d.numero, dataEmissao: d.dataEmissao.toISOString() }));
    const documentosSemLancamento = [
      ...listar(faturasSL, 'FATURA'),
      ...listar(ncSL, 'NOTA_CREDITO'),
      ...listar(ndSL, 'NOTA_DEBITO'),
    ];
    if (documentosSemLancamento.length > 0) {
      const numeros = documentosSemLancamento.map((d) => d.numero);
      throw new BusinessRuleError(
        'DOCUMENTO_SEM_LANCAMENTO',
        `O período ${periodo.codigo} tem ${numeros.length} documento(s) fiscal(is) sem ` +
          `lançamento: ${numeros.slice(0, 10).join(', ')}` +
          (numeros.length > 10 ? ` e mais ${numeros.length - 10}.` : '.') +
          ' O lançamento de um documento fiscal é criado e ligado ao documento na emissão;' +
          ' um lançamento manual não fica ligado e não levanta esta recusa.' +
          ' Contacte o suporte do GestPro com estes números.',
        { documentos: documentosSemLancamento },
      );
    }

    // 5. PRORATA_NAO_SUPORTADO (ADR-0034 §4, #208)
    //    A partir de 2026-01, só a taxa 16 % é suportada. Taxa 5 %, operações
    //    isentas (0 %) ou fora do campo implicam dedução limitada pelo pro rata,
    //    que não está implementado — recusa-se a calcular.
    //    Saídas: qualquer linha de factura, nota de débito ou nota de crédito
    //    emitida no período com taxa ≠ 16 % (apanha 0 % e taxas não-standard).
    //    A nota de crédito entra porque também altera o volume de negócios
    //    (isento ou tributado) que compõe o coeficiente de pro rata — e uma NC a
    //    0 % é a prova de que houve operação isenta a regularizar.
    //    Compras (ContaPagar) mantêm a regra antiga: aquisições sem IVA (0 %) não
    //    afectam o pro rata, que se calcula sobre as saídas.
    if (periodo.codigo >= PERIODO_LEI_10_2025) {
      const temTaxaNaoStandardFaturas = await tx.$queryRaw<[{ existe: boolean }]>`
        SELECT (
          EXISTS (
            SELECT 1 FROM "LinhaFatura" lf
            JOIN "Fatura" f ON f.id = lf."faturaId"
            WHERE f."tenantId" = ${ctx.tenantId}
              AND f."dataEmissao" >= ${periodo.dataInicio}
              AND f."dataEmissao" <= ${periodo.dataFim}
              AND f.status IN ('EMITIDA', 'PAGA', 'PARCIALMENTE_PAGA', 'VENCIDA')
              AND lf."taxaIva" <> 0.160000::numeric
          )
          OR EXISTS (
            SELECT 1 FROM "LinhaNotaDebito" lnd
            JOIN "NotaDebito" nd ON nd.id = lnd."notaDebitoId"
            WHERE nd."tenantId" = ${ctx.tenantId}
              AND nd."dataEmissao" >= ${periodo.dataInicio}
              AND nd."dataEmissao" <= ${periodo.dataFim}
              AND nd.status IN ('EMITIDA', 'LIQUIDADA')
              AND lnd."taxaIva" <> 0.160000::numeric
          )
          OR EXISTS (
            SELECT 1 FROM "LinhaNotaCredito" lnc
            JOIN "NotaCredito" nc ON nc.id = lnc."notaCreditoId"
            WHERE nc."tenantId" = ${ctx.tenantId}
              AND nc."dataEmissao" >= ${periodo.dataInicio}
              AND nc."dataEmissao" <= ${periodo.dataFim}
              AND nc.status IN ('EMITIDA', 'LIQUIDADA')
              AND lnc."taxaIva" <> 0.160000::numeric
          )
        ) AS existe
      `;
      const temTaxaNaoStandardCpagar = await tx.$queryRaw<[{ existe: boolean }]>`
        SELECT EXISTS (
          SELECT 1 FROM "ContaPagar"
          WHERE "tenantId" = ${ctx.tenantId}
            AND "dataDocumento" >= ${periodo.dataInicio}
            AND "dataDocumento" <= ${periodo.dataFim}
            AND "taxaIva" IS NOT NULL
            AND "taxaIva" NOT IN (0::numeric, 0.160000::numeric)
        ) AS existe
      `;
      if (
        temTaxaNaoStandardFaturas[0]?.existe ||
        temTaxaNaoStandardCpagar[0]?.existe
      ) {
        throw new BusinessRuleError(
          'PRORATA_NAO_SUPORTADO',
          `O período ${periodo.codigo} tem operações isentas (a 0 %) ou a taxas ` +
            'não-standard (ex.: 5 %). Nesses casos a dedução do IVA depende do pro rata, ' +
            'cujo cálculo não está implementado. ' +
            'Consulte o seu contabilista para tratar este período manualmente.',
        );
      }
    }

    // 6. Agregar saldos das contas IVA via GroupBy (ADR-0018 §6 — não `findMany`)
    const agregados = await tx.partidaLancamento.groupBy({
      by: ['contaId', 'tipo'],
      where: {
        tenantId: ctx.tenantId,
        lancamento: {
          periodoId: input.periodoId,
          status: FILTRO_LANCAMENTO_MAPA,
          // #363: o AB re-afirma o 4438 do fecho do anterior — não é operação do período.
          ...SEM_ABERTURA_REAFIRMADA,
        },
        conta: { codigo: { in: CONTAS_IVA_FILTRO } },
      },
      _sum: { valor: true },
    });

    const contasIdsSet = [...new Set(agregados.map((a) => a.contaId))];
    const contasDb = await tx.contaPGC.findMany({
      where: { tenantId: ctx.tenantId, id: { in: contasIdsSet } },
      select: { id: true, codigo: true, nome: true },
    });
    const contasMap = new Map(contasDb.map((c) => [c.id, { codigo: c.codigo, nome: c.nome }]));

    const saldos = calcularSaldos(
      agregados as Array<{ contaId: string; tipo: string; _sum: { valor: Prisma.Decimal | null } }>,
      contasMap,
    );

    // 7. Crédito reportado de 4438 (períodos anteriores — ADR-0034 §3)
    //    O saldo devedor de 4438 (débitos - créditos > 0) é o crédito acumulado.
    //    Excluímos o período actual porque ainda não foi apurado.
    const saldo4438Aggs = await tx.partidaLancamento.groupBy({
      by: ['tipo'],
      where: {
        tenantId: ctx.tenantId,
        conta: { codigo: '4438' },
        lancamento: {
          periodoId: { not: input.periodoId },
          status: FILTRO_LANCAMENTO_MAPA,
          // #363: sem o AB re-afirmado, senão o crédito do anterior conta duas vezes.
          ...SEM_ABERTURA_REAFIRMADA,
        },
      },
      _sum: { valor: true },
    });
    const d4438 = saldo4438Aggs.find((a) => a.tipo === 'DEBITO')?._sum.valor ?? new Prisma.Decimal(0);
    const c4438 = saldo4438Aggs.find((a) => a.tipo === 'CREDITO')?._sum.valor ?? new Prisma.Decimal(0);
    const creditoReportado = Prisma.Decimal.max(new Prisma.Decimal(0), d4438.minus(c4438));

    // 8. Montar partidas (lógica pura)
    const resultado = montarPartidasApuramento(saldos, creditoReportado);

    // Se não há partidas (apuramento trivialmente zero), geramos um lançamento vazio
    // com as contas de 4435 D e C = 0, para registar que o apuramento foi feito.
    // Se todas as partidas têm valor 0, o lançamento seria desequilibrado — não criar.
    // Nomes das contas de destino (4435/4437/4438), que não aparecem nos
    // agregados do razão por não terem movimento prévio no período.
    const codigosPartidas = [...new Set(resultado.partidas.map((x) => x.contaCodigo))];
    const nomesDestino = new Map(
      (await tx.contaPGC.findMany({
        where: { tenantId: ctx.tenantId, codigo: { in: codigosPartidas } },
        select: { codigo: true, nome: true },
      })).map((c) => [c.codigo, c.nome] as const),
    );
    const totalDebitos = resultado.partidas
      .filter((p) => p.tipo === 'DEBITO')
      .reduce((acc, p) => acc.plus(p.valor), new Prisma.Decimal(0));

    if (totalDebitos.equals(0)) {
      // Apuramento trivialmente zero: sem partidas. Guardamos o apuramento mas sem lançamento.
      const ultimaVersao = await tx.apuramentoIva.findFirst({
        where: { tenantId: ctx.tenantId, periodoId: input.periodoId },
        orderBy: { versao: 'desc' },
        select: { versao: true },
      });
      const novaVersao = (ultimaVersao?.versao ?? 0) + 1;
      const utilizador = await tx.user.findFirst({
        where: { id: ctx.userId, tenantId: ctx.tenantId },
        select: { keycloakSub: true },
      });
      const apuramento = await tx.apuramentoIva.create({
        data: {
          tenantId: ctx.tenantId,
          periodoId: input.periodoId,
          versao: novaVersao,
          estado: 'APURADO',
          lancamentoId: null,
          totalIvaLiquidado: resultado.totalLiquidado,
          totalIvaDedutivel: resultado.totalDedutivel,
          totalRegularizacoes: resultado.totalRegularizacoes,
          saldoApuramento: resultado.saldoApuramento,
          creditoReportado: resultado.creditoReportado,
          apuradoPorId: ctx.userId,
          keycloakSub: utilizador?.keycloakSub ?? ctx.userId,
          requestId: getRequestContext()?.requestId ?? null,
        },
        include: { linhas: true },
      });
      return apuramento as unknown as ApuramentoIvaComLinhas;
    }

    // 9. Calcular bases a partir dos documentos (ADR-0034 §8)
    const basesPorConta = await calcularBasesDosDocumentos(
      tx,
      ctx.tenantId,
      periodo.dataInicio,
      periodo.dataFim,
    );

    // 10. Gerar lançamento via registarLancamentoContabilistico
    //     (NÃO escreve directamente em Lancamento — gate-periodo.mjs)
    const lancamento = await registarLancamentoContabilistico(
      tx,
      {
        data: periodo.dataFim,
        diarioTipo: 'OPERACOES',
        origem: 'AJUSTE',
        documentoOrigemId: periodo.id,
        documentoOrigemTipo: 'PeriodoContabil',
        historico: `Apuramento IVA ${periodo.codigo}`,
        partidas: resultado.partidas.map((p) => ({
          contaCodigo: p.contaCodigo,
          tipo: p.tipo,
          valor: p.valor.toString(),
          historico: p.historico,
        })),
      },
      ctx,
    );

    // 11. Versão do apuramento
    const ultimaVersao = await tx.apuramentoIva.findFirst({
      where: { tenantId: ctx.tenantId, periodoId: input.periodoId },
      orderBy: { versao: 'desc' },
      select: { versao: true },
    });
    const novaVersao = (ultimaVersao?.versao ?? 0) + 1;

    // 12. Trilho de auditoria
    const utilizador = await tx.user.findFirst({
      where: { id: ctx.userId, tenantId: ctx.tenantId },
      select: { keycloakSub: true },
    });
    const keycloakSub = utilizador?.keycloakSub ?? ctx.userId;
    const requestId = getRequestContext()?.requestId ?? null;

    // 13. Criar ApuramentoIva
    const apuramento = await tx.apuramentoIva.create({
      data: {
        tenantId: ctx.tenantId,
        periodoId: input.periodoId,
        versao: novaVersao,
        estado: 'APURADO',
        lancamentoId: lancamento.id,
        totalIvaLiquidado: resultado.totalLiquidado,
        totalIvaDedutivel: resultado.totalDedutivel,
        totalRegularizacoes: resultado.totalRegularizacoes,
        saldoApuramento: resultado.saldoApuramento,
        creditoReportado: resultado.creditoReportado,
        apuradoPorId: ctx.userId,
        keycloakSub,
        requestId,
      },
    });

    // 14. Criar LinhasApuramentoIva (sem as entradas internas de 4435 D/C que se cancelam)
    const linhasData = resultado.partidas
      .filter(
        (p) =>
          !(
            p.contaCodigo === IVA_PREFIXOS.apuramento &&
            resultado.partidas.filter(
              (x) => x.contaCodigo === IVA_PREFIXOS.apuramento,
            ).length >= 2
          ),
      )
      .map((p) => {
        const base = basesPorConta.get(p.contaCodigo) ?? null;
        const taxa = base !== null ? TAXA_NORMAL : null;
        const divergencia = calcularDivergencia(base, taxa, p.valor);
        // `contasDb` só traz as contas COM movimento no razão. As de destino do
        // apuramento — 4435, 4437, 4438 — não têm movimento prévio no período,
        // e ficavam sem nome: a linha gravava o código onde devia estar «IVA a
        // pagar». Precisamente na coluna que existe para preservar o nome à data.
        const nomeContaNaLinha =
          contasDb.find((c) => c.codigo === p.contaCodigo)?.nome ??
          nomesDestino.get(p.contaCodigo) ??
          p.contaCodigo;
        return {
          tenantId: ctx.tenantId,
          apuramentoId: apuramento.id,
          contaCodigo: p.contaCodigo,
          contaNome: nomeContaNaLinha,
          tipoMovimento: p.tipo as 'DEBITO' | 'CREDITO',
          baseImponivel: base,
          taxaAplicada: taxa,
          valorImposto: p.valor,
          divergenciaBase: divergencia,
        };
      });

    if (linhasData.length > 0) {
      await tx.linhaApuramentoIva.createMany({ data: linhasData });
    }

    const linhas = await tx.linhaApuramentoIva.findMany({
      where: { apuramentoId: apuramento.id },
    });

    return {
      ...(apuramento as unknown as ApuramentoIva),
      linhas: linhas as unknown as LinhaApuramentoIva[],
    };
  });
}

// ---------------------------------------------------------------------------
// Calcular bases a partir dos documentos (ADR-0034 §8)
// ---------------------------------------------------------------------------

async function calcularBasesDosDocumentos(
  tx: Prisma.TransactionClient,
  tenantId: string,
  dataInicio: Date,
  dataFim: Date,
): Promise<Map<string, Prisma.Decimal>> {
  const resultado = new Map<string, Prisma.Decimal>();

  // 44331 — operações gerais: Faturas − NC + ND (taxa 16 %)
  const [fatBases] = await tx.$queryRaw<[{ base: string | null }]>`
    SELECT COALESCE(SUM(lf.subtotal), 0)::text as base
    FROM "LinhaFatura" lf
    JOIN "Fatura" f ON f.id = lf."faturaId"
    WHERE f."tenantId" = ${tenantId}
      AND f."dataEmissao" >= ${dataInicio}
      AND f."dataEmissao" <= ${dataFim}
      AND f.status IN ('EMITIDA', 'PAGA', 'PARCIALMENTE_PAGA', 'VENCIDA')
      AND lf."taxaIva" = 0.160000
  `;
  const [ncBases] = await tx.$queryRaw<[{ base: string | null }]>`
    SELECT COALESCE(SUM(lnc.subtotal), 0)::text as base
    FROM "LinhaNotaCredito" lnc
    JOIN "NotaCredito" nc ON nc.id = lnc."notaCreditoId"
    WHERE nc."tenantId" = ${tenantId}
      AND nc."dataEmissao" >= ${dataInicio}
      AND nc."dataEmissao" <= ${dataFim}
      AND nc.status IN ('EMITIDA', 'LIQUIDADA')
      AND lnc."taxaIva" = 0.160000
  `;
  const [ndBases] = await tx.$queryRaw<[{ base: string | null }]>`
    SELECT COALESCE(SUM(lnd.subtotal), 0)::text as base
    FROM "LinhaNotaDebito" lnd
    JOIN "NotaDebito" nd ON nd.id = lnd."notaDebitoId"
    WHERE nd."tenantId" = ${tenantId}
      AND nd."dataEmissao" >= ${dataInicio}
      AND nd."dataEmissao" <= ${dataFim}
      AND nd.status IN ('EMITIDA', 'LIQUIDADA')
      AND lnd."taxaIva" = 0.160000
  `;

  const base44331 = new Prisma.Decimal(fatBases?.base ?? '0')
    .minus(new Prisma.Decimal(ncBases?.base ?? '0'))
    .plus(new Prisma.Decimal(ndBases?.base ?? '0'));

  if (base44331.greaterThan(0)) resultado.set('44331', base44331);

  // 4432x — dedutível: ContaPagar por tipoAquisicao
  const basesCpagar = await tx.$queryRaw<
    Array<{ tipoAquisicao: string; base: string }>
  >`
    SELECT "tipoAquisicao", COALESCE(SUM("baseIva"), 0)::text as base
    FROM "ContaPagar"
    WHERE "tenantId" = ${tenantId}
      AND "dataDocumento" >= ${dataInicio}
      AND "dataDocumento" <= ${dataFim}
      AND "baseIva" IS NOT NULL
      AND "taxaIva" = 0.160000
      AND "tipoAquisicao" IS NOT NULL
    GROUP BY "tipoAquisicao"
  `;
  for (const row of basesCpagar) {
    const conta = CONTA_DEDUTIVEL[row.tipoAquisicao];
    const base = new Prisma.Decimal(row.base);
    if (conta && base.greaterThan(0)) resultado.set(conta, base);
  }

  return resultado;
}

// ---------------------------------------------------------------------------
// estornarApuramentoIva
// ---------------------------------------------------------------------------

export async function estornarApuramentoIva(
  input: EstornarApuramentoInput,
  ctx: Ctx,
): Promise<ApuramentoIva> {
  // Verificar o apuramento, estornar o lançamento e marcar como ESTORNADO numa só
  // transacção (#89): se o estorno falhar (período fechado, lançamento já estornado),
  // o apuramento continua APURADO — nunca ESTORNADO com o lançamento activo.
  // O estorno leva a data do fim do período do apuramento: tem de ficar no mesmo
  // período que o lançamento de apuramento (§7), não no período de hoje. Se ficasse
  // hoje, o razão do mês corrigido não seria revertido, e a segunda corrida
  // encontraria as contas a zero (testado e confirmado pelo orquestrador).
  const apuramento = await prismaBase.$transaction(async (tx) => {
    const ap = await tx.apuramentoIva.findFirst({
      where: { id: input.apuramentoId, tenantId: ctx.tenantId },
      select: { id: true, estado: true, lancamentoId: true, periodoId: true },
    });
    if (!ap) throw new NotFoundError('Apuramento não encontrado');
    transitarApuramento(ap.estado as 'APURADO' | 'ESTORNADO' | 'DECLARADO', 'ESTORNADO');

    if (ap.lancamentoId) {
      const periodo = await tx.periodoContabil.findFirst({
        where: { id: ap.periodoId, tenantId: ctx.tenantId },
        select: { dataFim: true },
      });
      await estornarLancamentoEmTx(
        tx,
        { lancamentoId: ap.lancamentoId, motivo: input.motivo, data: periodo?.dataFim ?? undefined },
        ctx,
      );
    }

    // O estado volta a ser exigido na própria escrita (#354): dois estornos simultâneos
    // passam ambos o `transitarApuramento` acima. O segundo espera (no Diário, ao numerar
    // o estorno; sem lançamento, na própria linha) e o WHERE já vê o commit do primeiro —
    // count 0 → recusa e rollback do estorno duplicado. Sem lock extra de propósito: a
    // ordem de locks com apurarIva/fecharPeriodo começa no período.
    const { count } = await tx.apuramentoIva.updateMany({
      where: { id: input.apuramentoId, tenantId: ctx.tenantId, estado: 'APURADO' },
      data: { estado: 'ESTORNADO' },
    });
    if (count !== 1) {
      throw new BusinessRuleError(
        'TRANSICAO_INVALIDA',
        'Transição inválida de apuramento: o apuramento já não está APURADO.',
      );
    }
    return tx.apuramentoIva.findFirstOrThrow({
      where: { id: input.apuramentoId, tenantId: ctx.tenantId },
    });
  });

  return apuramento as unknown as ApuramentoIva;
}

// ---------------------------------------------------------------------------
// marcarDeclarado
// ---------------------------------------------------------------------------

export async function marcarDeclarado(
  input: MarcarDeclaradoInput,
  ctx: Ctx,
): Promise<ApuramentoIva> {
  return prismaBase.$transaction(async (tx) => {
    const ap = await tx.apuramentoIva.findFirst({
      where: { id: input.apuramentoId, tenantId: ctx.tenantId },
    });
    if (!ap) throw new NotFoundError('Apuramento não encontrado');
    transitarApuramento(ap.estado as 'APURADO' | 'ESTORNADO' | 'DECLARADO', 'DECLARADO');

    // #356: condicional ao estado APURADO — um estorno concorrente que faça commit primeiro
    // deixa count 0 e a declaração é recusada, em vez de sobrescrever o ESTORNADO.
    const { count } = await tx.apuramentoIva.updateMany({
      where: { id: input.apuramentoId, tenantId: ctx.tenantId, estado: 'APURADO' },
      data: {
        estado: 'DECLARADO',
        declaradoPorId: ctx.userId,
        declaradoEm: input.declaradoEm,
        referenciaEntrega: input.referenciaEntrega,
      },
    });
    if (count !== 1) {
      throw new BusinessRuleError(
        'TRANSICAO_INVALIDA',
        'O apuramento já não está apurado (foi estornado ou declarado entretanto).',
      );
    }
    return tx.apuramentoIva.findFirstOrThrow({
      where: { id: input.apuramentoId, tenantId: ctx.tenantId },
    }) as unknown as ApuramentoIva;
  });
}

// ---------------------------------------------------------------------------
// obterApuramento
// ---------------------------------------------------------------------------

export async function obterApuramento(
  periodoId: string,
  ctx: Ctx,
): Promise<ApuramentoIvaComLinhas | null> {
  const ap = await prismaBase.apuramentoIva.findFirst({
    where: {
      tenantId: ctx.tenantId,
      periodoId,
      estado: { in: ['APURADO', 'DECLARADO'] },
    },
    orderBy: { versao: 'desc' },
    include: { linhas: true },
  });
  if (!ap) return null;
  return ap as unknown as ApuramentoIvaComLinhas;
}

// ---------------------------------------------------------------------------
// NIT
// ---------------------------------------------------------------------------

export const apuramentoIvaService = {
  apurarIva,
  estornarApuramento: estornarApuramentoIva,
  marcarDeclarado,
  obterApuramento,
} satisfies IApuramentoIvaService;
