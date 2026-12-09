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
  ORIGEM_REGULARIZACAO_INVENTARIO,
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
type RegularizacaoActiva = { id: string; periodoId: string; periodo: { dataInicio: Date } };

/** Impedimentos de estado do próprio período e do sistema de inventário. */
async function impedimentosDeEstado(tx: Tx, ctx: Ctx, periodo: PeriodoLido, activas: RegularizacaoActiva[]): Promise<string[]> {
  const impedimentos: string[] = [];
  if (periodo.estado !== 'ABERTO') impedimentos.push('PERIODO_FECHADO');
  // O Ef é o stock de agora: antes do fim do mês ficariam vendas e compras de fora (revisão G5, M1).
  if (new Date() <= periodo.dataFim) impedimentos.push('PERIODO_POR_TERMINAR');
  if ((await obterSistemaInventario(ctx, tx)) !== 'PERIODICO') impedimentos.push('SISTEMA_INVENTARIO_NAO_PERIODICO');
  if (activas.some((r) => r.periodoId === periodo.id)) impedimentos.push('PERIODO_JA_REGULARIZADO');
  if (activas.some((r) => r.periodo.dataInicio > periodo.dataInicio)) impedimentos.push('REGULARIZACAO_POSTERIOR_ACTIVA');
  return impedimentos;
}

/** A sequência: a anterior tem de ser a do mês imediatamente antes; a primeira, no primeiro período aberto. */
async function impedimentoDeSequencia(
  tx: Tx,
  ctx: Ctx,
  periodo: PeriodoLido,
  anterior: RegularizacaoActiva | undefined,
): Promise<string | null> {
  const where = anterior
    ? { tenantId: ctx.tenantId, ordem: { not: 13 }, dataInicio: { lt: periodo.dataInicio } }
    : { tenantId: ctx.tenantId, ordem: { not: 13 }, estado: 'ABERTO' as const };
  const vizinho = await tx.periodoContabil.findFirst({
    where,
    orderBy: { dataInicio: anterior ? 'desc' : 'asc' },
    select: { id: true },
  });
  if (anterior) return vizinho?.id === anterior.periodoId ? null : 'REGULARIZACAO_ANTERIOR_EM_FALTA';
  return vizinho?.id === periodo.id ? null : 'PRIMEIRA_REGULARIZACAO_FORA_DO_PRIMEIRO_PERIODO_ABERTO';
}

async function verificarOrdem(
  tx: Tx,
  ctx: Ctx,
  periodo: PeriodoLido,
): Promise<{ impedimentos: string[]; anteriorId: string | null }> {
  if (periodo.ordem === 13) return { impedimentos: ['REGULARIZACAO_PERIODO_ENCERRAMENTO'], anteriorId: null };
  const activas = await tx.regularizacaoInventario.findMany({
    where: { tenantId: ctx.tenantId, estado: 'REGULARIZADA' },
    select: { id: true, periodoId: true, periodo: { select: { dataInicio: true } } },
  });
  const impedimentos = await impedimentosDeEstado(tx, ctx, periodo, activas);
  const anterior = activas
    .filter((r) => r.periodo.dataInicio < periodo.dataInicio)
    .sort((a, b) => b.periodo.dataInicio.getTime() - a.periodo.dataInicio.getTime())[0];
  const sequencia = await impedimentoDeSequencia(tx, ctx, periodo, anterior);
  if (sequencia) impedimentos.push(sequencia);
  return { impedimentos, anteriorId: anterior?.id ?? null };
}

type ProdutoLido = { id: string; sku: string; nome: string; precoCompra: Decimal | null };

function produtoEmFalta(porId: Map<string, ProdutoLido>, id: string, q: Decimal): ProdutoEmFalta {
  const p = porId.get(id) ?? { sku: id, nome: '(produto removido)', precoCompra: null };
  return { produtoId: id, sku: p.sku, nome: p.nome, quantidade: q.toString(), sugestao: (p.precoCompra ?? ZERO).toString() };
}

/** Ef da regularização anterior, por produto (vazio na primeira). */
async function efAnterior(tx: Tx, ctx: Ctx, anteriorId: string | null) {
  if (!anteriorId) return new Map<string, { quantidadeEf: Decimal; valorEf: Decimal }>();
  const linhas = await tx.linhaRegularizacaoInventario.findMany({
    where: { tenantId: ctx.tenantId, regularizacaoId: anteriorId },
    select: { produtoId: true, quantidadeEf: true, valorEf: true },
  });
  return new Map(linhas.map((l) => [l.produtoId, { quantidadeEf: new Prisma.Decimal(l.quantidadeEf), valorEf: new Prisma.Decimal(l.valorEf) }]));
}

/**
 * Ei de um produto. Na primeira regularização é o stock no início do período ao custo declarado
 * (`null` = custo em falta); nas seguintes é o Ef da anterior.
 */
function eiDoProduto(
  inicial: boolean,
  inicio: Decimal,
  custoInicial: Decimal | undefined,
  anterior: { quantidadeEf: Decimal; valorEf: Decimal } | undefined,
): { quantidade: Decimal; valor: Decimal; emFalta: boolean } {
  if (!inicial) return { quantidade: anterior?.quantidadeEf ?? ZERO, valor: anterior?.valorEf ?? ZERO, emFalta: false };
  const quantidade = Prisma.Decimal.max(inicio, ZERO);
  if (!quantidade.gt(0)) return { quantidade, valor: ZERO, emFalta: false };
  if (!custoInicial) return { quantidade, valor: ZERO, emFalta: true };
  return { quantidade, valor: quantidade.times(custoInicial).toDecimalPlaces(2), emFalta: false };
}

function entradaDoProduto(
  produtoId: string,
  ei: { quantidade: Decimal; valor: Decimal },
  quantidadeEf: Decimal,
  recepcao: { quantidade: Decimal; valor: Decimal } | undefined,
): ProdutoParaValorizar {
  return {
    produtoId,
    quantidadeEi: ei.quantidade,
    valorEi: ei.valor,
    quantidadeRecebida: recepcao?.quantidade ?? ZERO,
    valorRecebido: recepcao?.valor ?? ZERO,
    quantidadeEf,
  };
}

function identificacao(porId: Map<string, ProdutoLido>, id: string): { sku: string; nome: string } {
  const p = porId.get(id);
  return p ? { sku: p.sku, nome: p.nome } : { sku: id, nome: '' };
}

/** Saldo de 211 anterior ao período e a parte que vem de exercícios encerrados — só na primeira. */
async function dadosIniciais(tx: Tx, ctx: Ctx, periodo: PeriodoLido) {
  return {
    saldo211Anterior: await saldo211(tx, ctx, { dataInicio: { lt: periodo.dataInicio } }),
    saldo211ExerciciosEncerrados: await saldo211(tx, ctx, {
      dataInicio: { lt: periodo.dataInicio },
      exercicio: { estado: { in: ['ENCERRADO', 'ENCERRADO_PROVISORIO'] } },
    }),
  };
}

async function calcular(
  tx: Tx,
  ctx: Ctx,
  periodo: PeriodoLido,
  custos: CustosInput,
): Promise<PrevisaoRegularizacao> {
  const { impedimentos, anteriorId } = await verificarOrdem(tx, ctx, periodo);
  const inicial = anteriorId === null;
  const [quantidades, recepcoes, eiAnterior] = await Promise.all([
    quantidadesNoInstante(tx, ctx, periodo.dataInicio, periodo.dataFim),
    recepcoesDoPeriodo(tx, ctx, periodo),
    efAnterior(tx, ctx, anteriorId),
  ]);
  const ids = [...new Set([...quantidades.keys(), ...recepcoes.keys(), ...eiAnterior.keys()])];
  const produtos = await tx.produto.findMany({
    where: { tenantId: ctx.tenantId, id: { in: ids } },
    select: { id: true, sku: true, nome: true, precoCompra: true },
  });
  const porId = new Map(produtos.map((p) => [p.id, p]));

  const custosIniciais = decimais(custos.custosIniciais);
  const inicialEmFalta: ProdutoEmFalta[] = [];
  const entradas: ProdutoParaValorizar[] = ids.map((id) => {
    const q = quantidades.get(id) ?? { inicio: ZERO, fim: ZERO };
    const ei = eiDoProduto(inicial, q.inicio, custosIniciais.get(id), eiAnterior.get(id));
    if (ei.emFalta) inicialEmFalta.push(produtoEmFalta(porId, id, ei.quantidade));
    return entradaDoProduto(id, ei, q.fim, recepcoes.get(id));
  });

  const v = valorizarInventario(entradas, decimais(custos.custosDeclarados));
  const semCusto = v.semCusto
    // Quem já está em falta no Ei recebe o custo por aí; não o pedir duas vezes.
    .filter((id) => !inicialEmFalta.some((f) => f.produtoId === id))
    .map((id) => produtoEmFalta(porId, id, quantidades.get(id)?.fim ?? ZERO));

  const total211 = await saldo211(tx, ctx, { dataInicio: { lte: periodo.dataInicio } });
  const iniciais = inicial ? await dadosIniciais(tx, ctx, periodo) : undefined;
  const r = montarRegularizacao({ valorEi: v.valorEi, valorEf: v.valorEf, saldo211: total211, inicial: iniciais });

  return {
    periodo: { id: periodo.id, codigo: periodo.codigo, dataInicio: periodo.dataInicio, dataFim: periodo.dataFim },
    inicial,
    impedimentos,
    inicialEmFalta,
    semCusto,
    linhas: v.linhas.map((l) => ({ ...l, ...identificacao(porId, l.produtoId) })),
    valorEi: v.valorEi,
    valorEf: v.valorEf,
    compras: r.compras,
    cmv: r.cmv,
    saldo211Anterior: iniciais?.saldo211Anterior ?? ZERO,
    ajusteResultadosTransitados: r.ajusteResultadosTransitados,
    ajusteCusto: r.ajusteCusto,
    partidas: r.partidas,
  };
}

/** Pré-visualização para o ecrã: os mesmos números da regularização, sem escrever nada. */
export async function preverRegularizacao(input: RegularizarInput, ctx: Ctx): Promise<PrevisaoRegularizacao> {
  return prismaBase.$transaction(async (tx) => calcular(tx, ctx, await lerPeriodo(tx, input.periodoId, ctx, false), input));
}

/** Recusa com o primeiro impedimento (todos nos detalhes) ou com os custos em falta. */
function exigirRegularizavel(p: PrevisaoRegularizacao): void {
  if (p.impedimentos.length) {
    throw new BusinessRuleError(p.impedimentos[0], `Regularização recusada: ${p.impedimentos.join(', ')}`, {
      impedimentos: p.impedimentos,
    });
  }
  const nomes = [...p.inicialEmFalta, ...p.semCusto].map((x) => x.sku);
  if (!nomes.length) return;
  throw new BusinessRuleError(
    p.inicialEmFalta.length ? 'INVENTARIO_INICIAL_EM_FALTA' : 'PRODUTO_SEM_CUSTO',
    `Falta o custo unitário de ${nomes.length} produto(s): ${nomes.slice(0, 10).join(', ')}` +
      (nomes.length > 10 ? ` e mais ${nomes.length - 10}.` : '.'),
    { inicialEmFalta: p.inicialEmFalta, semCusto: p.semCusto },
  );
}

async function lancarRegularizacao(tx: Tx, ctx: Ctx, periodo: PeriodoLido, partidas: PartidaRegularizacao[]) {
  if (!partidas.length) return null;
  return registarLancamentoContabilistico(
    tx,
    {
      data: periodo.dataFim,
      diarioTipo: 'OPERACOES',
      origem: 'AJUSTE',
      documentoOrigemId: periodo.id,
      documentoOrigemTipo: ORIGEM_REGULARIZACAO_INVENTARIO,
      historico: `Regularização de inventário ${periodo.codigo}`,
      partidas: partidas.map((x) => ({ ...x, valor: x.valor.toString() })),
    },
    ctx,
  );
}

/** Próxima versão do período e quem regulariza (sub do Keycloak para o trilho). */
async function versaoEAutor(tx: Tx, ctx: Ctx, periodoId: string) {
  const ultima = await tx.regularizacaoInventario.findFirst({
    where: { tenantId: ctx.tenantId, periodoId },
    orderBy: { versao: 'desc' },
    select: { versao: true },
  });
  const utilizador = await tx.user.findFirst({
    where: { id: ctx.userId, tenantId: ctx.tenantId },
    select: { keycloakSub: true },
  });
  return { versao: (ultima?.versao ?? 0) + 1, keycloakSub: utilizador?.keycloakSub ?? ctx.userId };
}

/** Grava as linhas com movimento (as que estão a zero em tudo não dizem nada). */
async function gravarLinhas(tx: Tx, ctx: Ctx, regularizacaoId: string, linhas: LinhaPrevisao[]) {
  const comMovimento = linhas.filter(
    (l) => !(l.quantidadeEi.isZero() && l.quantidadeRecebida.isZero() && l.quantidadeEf.isZero() && l.valorRecebido.isZero()),
  );
  if (!comMovimento.length) return;
  await tx.linhaRegularizacaoInventario.createMany({
    data: comMovimento.map((l) => ({
      tenantId: ctx.tenantId,
      regularizacaoId,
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

export async function regularizarInventario(input: RegularizarInput, ctx: Ctx) {
  return prismaBase.$transaction(async (tx) => {
    await trancarTenant(tx, ctx);
    const periodo = await lerPeriodo(tx, input.periodoId, ctx, true);
    const p = await calcular(tx, ctx, periodo, input);
    exigirRegularizavel(p);
    const lancamento = await lancarRegularizacao(tx, ctx, periodo, p.partidas);
    const { versao, keycloakSub } = await versaoEAutor(tx, ctx, periodo.id);
    const reg = await tx.regularizacaoInventario.create({
      data: {
        tenantId: ctx.tenantId,
        periodoId: periodo.id,
        versao,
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
        keycloakSub,
        requestId: getRequestContext()?.requestId ?? null,
      },
    });
    await gravarLinhas(tx, ctx, reg.id, p.linhas);
    return reg;
  });
}

export async function estornarRegularizacaoInventario(input: EstornarRegularizacaoInput, ctx: Ctx) {
  return prismaBase.$transaction(async (tx) => {
    await trancarTenant(tx, ctx);
    const reg = await tx.regularizacaoInventario.findFirst({
      where: { id: input.regularizacaoId, tenantId: ctx.tenantId },
      select: { id: true, estado: true, lancamentoId: true, periodoId: true, periodo: { select: { dataInicio: true, dataFim: true } } },
    });
    if (!reg) throw new NotFoundError('Regularização não encontrada');
    // Sem lançamento, nada mais travaria o estorno num período já fechado (revisão G5, m1).
    const periodo = await lerPeriodo(tx, reg.periodoId, ctx, true);
    if (periodo.estado !== 'ABERTO') {
      throw new BusinessRuleError('PERIODO_FECHADO', `O período ${periodo.codigo} está fechado; reabra-o para estornar a regularização.`);
    }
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
      await estornarLancamentoEmTx(
        tx,
        { lancamentoId: reg.lancamentoId, motivo: input.motivo, data: reg.periodo.dataFim },
        ctx,
        { regularizacaoInventario: true },
      );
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

// ── Leituras das páginas (#746 — movidas tal e qual das page.tsx) ─────────────

/** `/contabilidade/regularizacao-inventario/[periodoId]` — o período, ou `null`. */
export async function obterPeriodoDaRegularizacao(periodoId: string, ctx: Ctx) {
  return prismaBase.periodoContabil.findFirst({
    where: { id: periodoId, tenantId: ctx.tenantId },
    select: { id: true, codigo: true, estado: true, dataInicio: true, dataFim: true },
  });
}

/** `/contabilidade/regularizacao-inventario/[periodoId]/estornar` — o código do período, ou `null`. */
export async function obterCodigoPeriodoDaRegularizacao(periodoId: string, ctx: Ctx) {
  return prismaBase.periodoContabil.findFirst({
    where: { id: periodoId, tenantId: ctx.tenantId },
    select: { codigo: true },
  });
}
