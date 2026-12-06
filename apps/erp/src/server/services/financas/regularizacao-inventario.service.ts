/**
 * Regularização de inventário — sistema periódico (ADR-0042 passo 1 + adenda 2026-12-06, #764).
 *
 * Lê o stock (quantidade no instante, reconstruída de `MovimentoStock`), as recepções de compra do
 * período e o razão de 211; a aritmética vive no núcleo puro (`regularizacao-inventario.nucleo`).
 * O lançamento passa por `registarLancamentoContabilistico` (gate-periodo). Append-only: corrige-se
 * por estorno e nova versão.
 *
 * Trancas: advisory por tenant (`regularizacao-inventario:<tenant>`) antes do período (`FOR UPDATE`)
 * — a regularização de N+1 e o estorno de N não correm ao mesmo tempo. O `fecharPeriodo` tranca só
 * o período e lê a regularização depois, por isso não há inversão de ordem.
 */
import 'server-only';
import { Prisma } from '@prisma/client';
import { prismaBase } from '@/server/db/client';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import { getRequestContext } from '@/server/observability/context';
import type { Ctx } from '@/server/services/types';
import {
  FILTRO_LANCAMENTO_MAPA,
  estornarLancamentoEmTx,
  registarLancamentoContabilistico,
} from './contabilidade.service';
import { SEM_ABERTURA_REAFIRMADA } from './fora-de-fecho-e-abertura';
import {
  PGC_INVENTARIO,
  montarRegularizacao,
  valorizarInventario,
  type LinhaValorizada,
  type PartidaRegularizacao,
  type ProdutoParaValorizar,
} from './regularizacao-inventario.nucleo';

type Tx = Prisma.TransactionClient;
type Decimal = Prisma.Decimal;
const ZERO = new Prisma.Decimal(0);

export type SistemaInventario = 'NAO_APLICAVEL' | 'PERIODICO' | 'PERMANENTE';

export interface CustosInput {
  /** Só na primeira regularização: custo unitário por produto com stock no início do período. */
  custosIniciais?: Record<string, string>;
  /** Produtos com stock final sem Ei nem compra no período. */
  custosDeclarados?: Record<string, string>;
}

export interface RegularizarInput extends CustosInput {
  periodoId: string;
}

export interface EstornarRegularizacaoInput {
  regularizacaoId: string;
  motivo: string;
}

export interface ProdutoEmFalta {
  produtoId: string;
  sku: string;
  nome: string;
  quantidade: string;
  /** `Produto.precoCompra` — sugestão para o formulário, nunca valor por omissão. */
  sugestao: string;
}

export interface LinhaPrevisao extends LinhaValorizada {
  sku: string;
  nome: string;
}

export interface PrevisaoRegularizacao {
  periodo: { id: string; codigo: string; dataInicio: Date; dataFim: Date };
  inicial: boolean;
  /** Recusas de ordem/estado (códigos de `TEXTOS_RECUSA_REGULARIZACAO`); vazio = pode regularizar. */
  impedimentos: string[];
  inicialEmFalta: ProdutoEmFalta[];
  semCusto: ProdutoEmFalta[];
  linhas: LinhaPrevisao[];
  valorEi: Decimal;
  valorEf: Decimal;
  compras: Decimal;
  cmv: Decimal;
  saldo211Anterior: Decimal;
  ajusteResultadosTransitados: Decimal;
  ajusteCusto: Decimal;
  /** O lançamento que a regularização vai gravar (pré-visualização). */
  partidas: PartidaRegularizacao[];
}

interface PeriodoLido {
  id: string;
  codigo: string;
  estado: string;
  ordem: number;
  dataInicio: Date;
  dataFim: Date;
}

const decimais = (m: Record<string, string> | undefined): Map<string, Decimal> =>
  new Map(Object.entries(m ?? {}).map(([k, v]) => [k, new Prisma.Decimal(v)]));

async function trancarTenant(tx: Tx, ctx: Ctx): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'regularizacao-inventario:' + ctx.tenantId}))`;
}

async function lerPeriodo(tx: Tx, periodoId: string, ctx: Ctx, trancar: boolean): Promise<PeriodoLido> {
  const linhas = trancar
    ? await tx.$queryRaw<PeriodoLido[]>`
        SELECT id, codigo, estado::text AS estado, ordem, "dataInicio", "dataFim"
        FROM "PeriodoContabil" WHERE id = ${periodoId} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`
    : await tx.$queryRaw<PeriodoLido[]>`
        SELECT id, codigo, estado::text AS estado, ordem, "dataInicio", "dataFim"
        FROM "PeriodoContabil" WHERE id = ${periodoId} AND "tenantId" = ${ctx.tenantId}`;
  if (!linhas.length) throw new NotFoundError('Período não encontrado');
  return linhas[0];
}

export async function obterSistemaInventario(ctx: Ctx, tx: Tx = prismaBase): Promise<SistemaInventario> {
  const cf = await tx.configuracaoFiscal.findFirst({
    where: { tenantId: ctx.tenantId },
    select: { sistemaInventario: true },
  });
  return (cf?.sistemaInventario ?? 'NAO_APLICAVEL') as SistemaInventario;
}

export async function definirSistemaInventario(
  input: { sistema: SistemaInventario },
  ctx: Ctx,
): Promise<{ sistema: SistemaInventario }> {
  if (input.sistema === 'PERMANENTE') {
    throw new BusinessRuleError(
      'SISTEMA_INVENTARIO_INDISPONIVEL',
      'O inventário permanente ainda não está disponível (ADR-0042, passo 2).',
    );
  }
  return prismaBase.$transaction(async (tx) => {
    await trancarTenant(tx, ctx);
    const cf = await tx.configuracaoFiscal.findFirst({ where: { tenantId: ctx.tenantId }, select: { id: true } });
    if (!cf) throw new NotFoundError('Configuração fiscal da empresa não encontrada');
    if (input.sistema === 'NAO_APLICAVEL') {
      const activas = await tx.regularizacaoInventario.count({
        where: { tenantId: ctx.tenantId, estado: 'REGULARIZADA' },
      });
      if (activas > 0) {
        throw new BusinessRuleError(
          'SISTEMA_COM_REGULARIZACOES',
          'Há regularizações de inventário activas. Estorne-as antes de deixar o sistema periódico.',
        );
      }
    }
    await tx.configuracaoFiscal.update({ where: { id: cf.id }, data: { sistemaInventario: input.sistema } });
    return { sistema: input.sistema };
  });
}

/** Quantidade por produto no instante, de todos os movimentos (as transferências anulam-se). */
async function quantidadesNoInstante(
  tx: Tx,
  ctx: Ctx,
  inicio: Date,
  fim: Date,
): Promise<Map<string, { inicio: Decimal; fim: Decimal }>> {
  const linhas = await tx.$queryRaw<Array<{ produtoId: string; inicio: Decimal; fim: Decimal }>>`
    SELECT "produtoId",
      COALESCE(SUM(CASE WHEN "createdAt" < ${inicio}
        THEN (CASE WHEN "localizacaoDestinoId" IS NOT NULL THEN quantidade ELSE 0 END)
           - (CASE WHEN "localizacaoOrigemId"  IS NOT NULL THEN quantidade ELSE 0 END) END), 0) AS inicio,
      COALESCE(SUM(CASE WHEN "createdAt" <= ${fim}
        THEN (CASE WHEN "localizacaoDestinoId" IS NOT NULL THEN quantidade ELSE 0 END)
           - (CASE WHEN "localizacaoOrigemId"  IS NOT NULL THEN quantidade ELSE 0 END) END), 0) AS fim
    FROM "MovimentoStock"
    WHERE "tenantId" = ${ctx.tenantId} AND "createdAt" <= ${fim}
    GROUP BY "produtoId"`;
  return new Map(
    linhas.map((l) => [l.produtoId, { inicio: new Prisma.Decimal(l.inicio), fim: new Prisma.Decimal(l.fim) }]),
  );
}

/**
 * Exposto para o teste do invariante: a quantidade reconstruída «até agora» = Σ SaldoStock.
 */
export async function quantidadesReconstruidas(ctx: Ctx, ate: Date): Promise<Map<string, Decimal>> {
  const q = await quantidadesNoInstante(prismaBase, ctx, ate, ate);
  return new Map([...q].map(([k, v]) => [k, v.fim]));
}

/** Recepções aceites no período, a valor líquido do desconto da linha e sem IVA (ADR-0042 §3). */
async function recepcoesDoPeriodo(
  tx: Tx,
  ctx: Ctx,
  periodo: PeriodoLido,
): Promise<Map<string, { quantidade: Decimal; valor: Decimal }>> {
  const linhas = await tx.$queryRaw<Array<{ produtoId: string; quantidade: Decimal; valor: Decimal }>>`
    SELECT ip."produtoId",
      SUM(ir."quantidadeAceita") AS quantidade,
      SUM(ir."quantidadeAceita" * (ip.quantidade * ip."precoUnitario" - ip.desconto) / NULLIF(ip.quantidade, 0)) AS valor
    FROM "ItemRecebimento" ir
    JOIN "RecebimentoCompra" rc ON rc.id = ir."recebimentoCompraId" AND rc."tenantId" = ${ctx.tenantId}
    JOIN "ItemPedidoCompra" ip ON ip.id = ir."itemPedidoCompraId" AND ip."tenantId" = ${ctx.tenantId}
    WHERE ir."tenantId" = ${ctx.tenantId}
      AND ip."produtoId" IS NOT NULL
      AND ir."quantidadeAceita" > 0
      AND rc.data >= ${periodo.dataInicio} AND rc.data <= ${periodo.dataFim}
    GROUP BY ip."produtoId"`;
  return new Map(
    linhas.map((l) => [
      l.produtoId,
      {
        quantidade: new Prisma.Decimal(l.quantidade),
        valor: new Prisma.Decimal(l.valor ?? 0).toDecimalPlaces(2),
      },
    ]),
  );
}

/** Saldo devedor de 211 nos lançamentos de períodos que começam até `limite` (sem a abertura reafirmada). */
async function saldo211(
  tx: Tx,
  ctx: Ctx,
  periodo: Prisma.PeriodoContabilWhereInput,
): Promise<Decimal> {
  const ag = await tx.partidaLancamento.groupBy({
    by: ['tipo'],
    where: {
      tenantId: ctx.tenantId,
      conta: { codigo: PGC_INVENTARIO.compras },
      lancamento: { status: FILTRO_LANCAMENTO_MAPA, ...SEM_ABERTURA_REAFIRMADA, periodo },
    },
    _sum: { valor: true },
  });
  const d = ag.find((a) => a.tipo === 'DEBITO')?._sum.valor ?? ZERO;
  const c = ag.find((a) => a.tipo === 'CREDITO')?._sum.valor ?? ZERO;
  return new Prisma.Decimal(d).minus(c);
}

/** Recusas de ordem e de estado; devolve a regularização anterior (o Ei) quando existe. */
async function verificarOrdem(
  tx: Tx,
  ctx: Ctx,
  periodo: PeriodoLido,
): Promise<{ impedimentos: string[]; anteriorId: string | null }> {
  const impedimentos: string[] = [];
  if (periodo.ordem === 13) return { impedimentos: ['REGULARIZACAO_PERIODO_ENCERRAMENTO'], anteriorId: null };
  if (periodo.estado !== 'ABERTO') impedimentos.push('PERIODO_FECHADO');
  if ((await obterSistemaInventario(ctx, tx)) !== 'PERIODICO') impedimentos.push('SISTEMA_INVENTARIO_NAO_PERIODICO');

  const activas = await tx.regularizacaoInventario.findMany({
    where: { tenantId: ctx.tenantId, estado: 'REGULARIZADA' },
    select: { id: true, periodoId: true, periodo: { select: { dataInicio: true } } },
  });
  if (activas.some((r) => r.periodoId === periodo.id)) impedimentos.push('PERIODO_JA_REGULARIZADO');
  if (activas.some((r) => r.periodo.dataInicio > periodo.dataInicio)) impedimentos.push('REGULARIZACAO_POSTERIOR_ACTIVA');

  const anteriores = activas
    .filter((r) => r.periodo.dataInicio < periodo.dataInicio)
    .sort((a, b) => b.periodo.dataInicio.getTime() - a.periodo.dataInicio.getTime());
  if (anteriores.length) {
    const mensalAnterior = await tx.periodoContabil.findFirst({
      where: { tenantId: ctx.tenantId, ordem: { not: 13 }, dataInicio: { lt: periodo.dataInicio } },
      orderBy: { dataInicio: 'desc' },
      select: { id: true },
    });
    if (mensalAnterior?.id !== anteriores[0].periodoId) impedimentos.push('REGULARIZACAO_ANTERIOR_EM_FALTA');
    return { impedimentos, anteriorId: anteriores[0].id };
  }
  const primeiroAberto = await tx.periodoContabil.findFirst({
    where: { tenantId: ctx.tenantId, ordem: { not: 13 }, estado: 'ABERTO' },
    orderBy: { dataInicio: 'asc' },
    select: { id: true },
  });
  if (primeiroAberto?.id !== periodo.id) impedimentos.push('PRIMEIRA_REGULARIZACAO_FORA_DO_PRIMEIRO_PERIODO_ABERTO');
  return { impedimentos, anteriorId: null };
}

async function calcular(
  tx: Tx,
  ctx: Ctx,
  periodo: PeriodoLido,
  custos: CustosInput,
): Promise<PrevisaoRegularizacao> {
  const { impedimentos, anteriorId } = await verificarOrdem(tx, ctx, periodo);
  const inicial = anteriorId === null;
  const [quantidades, recepcoes, linhasAnteriores] = await Promise.all([
    quantidadesNoInstante(tx, ctx, periodo.dataInicio, periodo.dataFim),
    recepcoesDoPeriodo(tx, ctx, periodo),
    anteriorId
      ? tx.linhaRegularizacaoInventario.findMany({
          where: { tenantId: ctx.tenantId, regularizacaoId: anteriorId },
          select: { produtoId: true, quantidadeEf: true, valorEf: true },
        })
      : Promise.resolve([]),
  ]);
  const eiAnterior = new Map(linhasAnteriores.map((l) => [l.produtoId, l]));
  const ids = [...new Set([...quantidades.keys(), ...recepcoes.keys(), ...eiAnterior.keys()])];
  const produtos = await tx.produto.findMany({
    where: { tenantId: ctx.tenantId, id: { in: ids } },
    select: { id: true, sku: true, nome: true, precoCompra: true },
  });
  const porId = new Map(produtos.map((p) => [p.id, p]));

  const custosIniciais = decimais(custos.custosIniciais);
  const inicialEmFalta: ProdutoEmFalta[] = [];
  const emFalta = (id: string, q: Decimal): ProdutoEmFalta => {
    const p = porId.get(id);
    return {
      produtoId: id,
      sku: p?.sku ?? id,
      nome: p?.nome ?? '(produto removido)',
      quantidade: q.toString(),
      sugestao: (p?.precoCompra ?? ZERO).toString(),
    };
  };

  const entradas: ProdutoParaValorizar[] = ids.map((id) => {
    const q = quantidades.get(id) ?? { inicio: ZERO, fim: ZERO };
    const r = recepcoes.get(id) ?? { quantidade: ZERO, valor: ZERO };
    let quantidadeEi = ZERO;
    let valorEi = ZERO;
    if (inicial) {
      quantidadeEi = Prisma.Decimal.max(q.inicio, ZERO);
      if (quantidadeEi.gt(0)) {
        const custo = custosIniciais.get(id);
        if (custo) valorEi = quantidadeEi.times(custo).toDecimalPlaces(2);
        else inicialEmFalta.push(emFalta(id, quantidadeEi));
      }
    } else {
      const a = eiAnterior.get(id);
      if (a) {
        quantidadeEi = new Prisma.Decimal(a.quantidadeEf);
        valorEi = new Prisma.Decimal(a.valorEf);
      }
    }
    return {
      produtoId: id,
      quantidadeEi,
      valorEi,
      quantidadeRecebida: r.quantidade,
      valorRecebido: r.valor,
      quantidadeEf: q.fim,
    };
  });

  const v = valorizarInventario(entradas, decimais(custos.custosDeclarados));
  const semCusto = v.semCusto
    // Quem já está em falta no Ei recebe o custo por aí; não o pedir duas vezes.
    .filter((id) => !inicialEmFalta.some((f) => f.produtoId === id))
    .map((id) => emFalta(id, quantidades.get(id)?.fim ?? ZERO));

  const total211 = await saldo211(tx, ctx, { dataInicio: { lte: periodo.dataInicio } });
  let dadosIniciais: { saldo211Anterior: Decimal; saldo211ExerciciosEncerrados: Decimal } | undefined;
  if (inicial) {
    dadosIniciais = {
      saldo211Anterior: await saldo211(tx, ctx, { dataInicio: { lt: periodo.dataInicio } }),
      saldo211ExerciciosEncerrados: await saldo211(tx, ctx, {
        dataInicio: { lt: periodo.dataInicio },
        exercicio: { estado: { in: ['ENCERRADO', 'ENCERRADO_PROVISORIO'] } },
      }),
    };
  }
  const r = montarRegularizacao({ valorEi: v.valorEi, valorEf: v.valorEf, saldo211: total211, inicial: dadosIniciais });

  return {
    periodo: { id: periodo.id, codigo: periodo.codigo, dataInicio: periodo.dataInicio, dataFim: periodo.dataFim },
    inicial,
    impedimentos,
    inicialEmFalta,
    semCusto,
    linhas: v.linhas.map((l) => ({ ...l, sku: porId.get(l.produtoId)?.sku ?? l.produtoId, nome: porId.get(l.produtoId)?.nome ?? '' })),
    valorEi: v.valorEi,
    valorEf: v.valorEf,
    compras: r.compras,
    cmv: r.cmv,
    saldo211Anterior: dadosIniciais?.saldo211Anterior ?? ZERO,
    ajusteResultadosTransitados: r.ajusteResultadosTransitados,
    ajusteCusto: r.ajusteCusto,
    partidas: r.partidas,
  };
}

/** Pré-visualização para o ecrã: os mesmos números da regularização, sem escrever nada. */
export async function preverRegularizacao(input: RegularizarInput, ctx: Ctx): Promise<PrevisaoRegularizacao> {
  return prismaBase.$transaction(async (tx) => calcular(tx, ctx, await lerPeriodo(tx, input.periodoId, ctx, false), input));
}

export async function regularizarInventario(input: RegularizarInput, ctx: Ctx) {
  return prismaBase.$transaction(async (tx) => {
    await trancarTenant(tx, ctx);
    const periodo = await lerPeriodo(tx, input.periodoId, ctx, true);
    const p = await calcular(tx, ctx, periodo, input);
    if (p.impedimentos.length) {
      throw new BusinessRuleError(p.impedimentos[0], `Regularização recusada: ${p.impedimentos.join(', ')}`, {
        impedimentos: p.impedimentos,
      });
    }
    if (p.inicialEmFalta.length || p.semCusto.length) {
      const codigo = p.inicialEmFalta.length ? 'INVENTARIO_INICIAL_EM_FALTA' : 'PRODUTO_SEM_CUSTO';
      const nomes = [...p.inicialEmFalta, ...p.semCusto].map((x) => x.sku);
      throw new BusinessRuleError(
        codigo,
        `Falta o custo unitário de ${nomes.length} produto(s): ${nomes.slice(0, 10).join(', ')}` +
          (nomes.length > 10 ? ` e mais ${nomes.length - 10}.` : '.'),
        { inicialEmFalta: p.inicialEmFalta, semCusto: p.semCusto },
      );
    }

    const { partidas } = p;
    const lancamento = partidas.length
      ? await registarLancamentoContabilistico(
          tx,
          {
            data: periodo.dataFim,
            diarioTipo: 'OPERACOES',
            origem: 'AJUSTE',
            documentoOrigemId: periodo.id,
            documentoOrigemTipo: 'RegularizacaoInventario',
            historico: `Regularização de inventário ${periodo.codigo}`,
            partidas: partidas.map((x) => ({ ...x, valor: x.valor.toString() })),
          },
          ctx,
        )
      : null;

    const ultima = await tx.regularizacaoInventario.findFirst({
      where: { tenantId: ctx.tenantId, periodoId: periodo.id },
      orderBy: { versao: 'desc' },
      select: { versao: true },
    });
    const utilizador = await tx.user.findFirst({
      where: { id: ctx.userId, tenantId: ctx.tenantId },
      select: { keycloakSub: true },
    });
    const reg = await tx.regularizacaoInventario.create({
      data: {
        tenantId: ctx.tenantId,
        periodoId: periodo.id,
        versao: (ultima?.versao ?? 0) + 1,
        inicial: p.inicial,
        lancamentoId: lancamento?.id ?? null,
        valorEi: p.valorEi,
        valorCompras: p.compras,
        valorEf: p.valorEf,
        cmv: p.cmv,
        saldo211Anterior: p.saldo211Anterior,
        ajusteResultadosTransitados: p.ajusteResultadosTransitados,
        ajusteCusto: p.ajusteCusto,
        regularizadoPorId: ctx.userId,
        keycloakSub: utilizador?.keycloakSub ?? ctx.userId,
        requestId: getRequestContext()?.requestId ?? null,
      },
    });
    const linhas = p.linhas.filter(
      (l) => !(l.quantidadeEi.isZero() && l.quantidadeRecebida.isZero() && l.quantidadeEf.isZero() && l.valorRecebido.isZero()),
    );
    if (linhas.length) {
      await tx.linhaRegularizacaoInventario.createMany({
        data: linhas.map((l) => ({
          tenantId: ctx.tenantId,
          regularizacaoId: reg.id,
          produtoId: l.produtoId,
          produtoSku: l.sku,
          produtoNome: l.nome,
          quantidadeEi: l.quantidadeEi,
          valorEi: l.valorEi,
          quantidadeRecebida: l.quantidadeRecebida,
          valorRecebido: l.valorRecebido,
          quantidadeEf: l.quantidadeEf,
          custoUnitario: l.custoUnitario,
          valorEf: l.valorEf,
          origemCusto: l.origemCusto,
        })),
      });
    }
    return reg;
  });
}

export async function estornarRegularizacaoInventario(input: EstornarRegularizacaoInput, ctx: Ctx) {
  return prismaBase.$transaction(async (tx) => {
    await trancarTenant(tx, ctx);
    const reg = await tx.regularizacaoInventario.findFirst({
      where: { id: input.regularizacaoId, tenantId: ctx.tenantId },
      select: { id: true, estado: true, lancamentoId: true, periodo: { select: { dataInicio: true, dataFim: true } } },
    });
    if (!reg) throw new NotFoundError('Regularização não encontrada');
    if (reg.estado !== 'REGULARIZADA') {
      throw new BusinessRuleError('TRANSICAO_INVALIDA', 'Transição inválida de regularização: já está estornada.');
    }
    const posterior = await tx.regularizacaoInventario.count({
      where: { tenantId: ctx.tenantId, estado: 'REGULARIZADA', periodo: { dataInicio: { gt: reg.periodo.dataInicio } } },
    });
    if (posterior > 0) {
      throw new BusinessRuleError(
        'REGULARIZACAO_POSTERIOR_ACTIVA',
        'Há um período posterior regularizado. Estorne primeiro as regularizações mais recentes.',
      );
    }
    if (reg.lancamentoId) {
      await estornarLancamentoEmTx(tx, { lancamentoId: reg.lancamentoId, motivo: input.motivo, data: reg.periodo.dataFim }, ctx);
    }
    const { count } = await tx.regularizacaoInventario.updateMany({
      where: { id: reg.id, tenantId: ctx.tenantId, estado: 'REGULARIZADA' },
      data: { estado: 'ESTORNADA', estornadoPorId: ctx.userId, estornadoEm: new Date(), motivoEstorno: input.motivo },
    });
    if (count !== 1) {
      throw new BusinessRuleError('TRANSICAO_INVALIDA', 'Transição inválida de regularização: já está estornada.');
    }
    return tx.regularizacaoInventario.findFirstOrThrow({ where: { id: reg.id, tenantId: ctx.tenantId } });
  });
}

/** Períodos do exercício com o estado da regularização activa (para a listagem). */
export async function listarRegularizacoes(ctx: Ctx) {
  const [periodos, activas] = await Promise.all([
    prismaBase.periodoContabil.findMany({
      where: { tenantId: ctx.tenantId, ordem: { not: 13 } },
      orderBy: { dataInicio: 'desc' },
      select: { id: true, codigo: true, estado: true, dataInicio: true, dataFim: true },
    }),
    prismaBase.regularizacaoInventario.findMany({
      where: { tenantId: ctx.tenantId, estado: 'REGULARIZADA' },
      select: { id: true, periodoId: true, valorEf: true, cmv: true, inicial: true, versao: true },
    }),
  ]);
  const porPeriodo = new Map(activas.map((r) => [r.periodoId, r]));
  return periodos.map((p) => ({ ...p, regularizacao: porPeriodo.get(p.id) ?? null }));
}

export async function obterRegularizacaoDoPeriodo(periodoId: string, ctx: Ctx) {
  return prismaBase.regularizacaoInventario.findFirst({
    where: { tenantId: ctx.tenantId, periodoId, estado: 'REGULARIZADA' },
    orderBy: { versao: 'desc' },
    include: { linhas: { orderBy: { produtoSku: 'asc' } } },
  });
}
