// Serviço de Stock — movimentos imutáveis + saldo + contratos inter-WS (WS A — Wave 2)
// Contratos: trancarSaldosStock, entradaStock, baixarStock, reservarStock, confirmarConsumoStock, libertarStock
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma, prismaBase } from '@/server/db/client';
import { trancarModulosPartilhado } from '@/server/modulos/trancar-partilhado';
import { paginate } from '@/server/db/paginate';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import { exigirLugarNoPlanoEmTx } from '@/server/billing/limites-plano';
import type {
  BaixaStockInput,
  EntradaStockInput,
  LocalizacaoCreate,
  LocalizacaoFilter,
  LocalizacaoUpdate,
  MovimentoStockFilter,
  ReservaStockInput,
  SaldoStockFilter,
  TransferenciaStockInput,
} from '@/lib/validations/stock';
import type { Ctx, PaginatedResult, TxClient } from '@/server/services/types';
import {
  TRANSICOES_RESERVA_STOCK,
  type IStockService,
  type LocalizacaoDto,
  type MovimentoStockDto,
  type ReservaStockDto,
  type ReservaStockResult,
  type SaldoStockComDetalheDto,
  type SaldoStockDto,
} from './stock.interface';
import { transitar } from './state-machine';
import { exigirReferenciasDoTenant, type Referencia } from './referencias-tenant';

// ─── Chave de unicidade SaldoStock ───────────────────────────────────────────

/** Sentinela: produtos sem variante usam "" como varianteProdutoId (ADR-0003 A4). */
const VARIANTE_SEM = '';

function saldoKey(produtoId: string, varianteProdutoId: string | undefined, localizacaoId: string) {
  return {
    tenantId_produtoId_varianteProdutoId_localizacaoId: {
      tenantId: '__placeholder__', // injectado pelo contexto, não aqui
      produtoId,
      varianteProdutoId: varianteProdutoId ?? VARIANTE_SEM,
      localizacaoId,
    },
  };
}

// ─── Localizações ─────────────────────────────────────────────────────────────

const LOC_SELECT = {
  id: true, tenantId: true, codigo: true, nome: true, tipo: true,
  endereco: true, descricao: true, capacidade: true, responsavelId: true,
  ativa: true, localizacaoPaiId: true, createdAt: true,
} as const;

function mapLoc(l: {
  id: string; tenantId: string; codigo: string; nome: string; tipo: string;
  endereco: string | null; descricao: string | null;
  capacidade: { toString(): string } | null; responsavelId: string | null;
  ativa: boolean; localizacaoPaiId: string | null; createdAt: Date;
}): LocalizacaoDto {
  return {
    id: l.id, tenantId: l.tenantId, codigo: l.codigo, nome: l.nome, tipo: l.tipo,
    endereco: l.endereco, descricao: l.descricao, capacidade: l.capacidade?.toString() ?? null,
    responsavelId: l.responsavelId, ativa: l.ativa, localizacaoPaiId: l.localizacaoPaiId,
    createdAt: l.createdAt,
  };
}

export async function listarLocalizacoes(
  filter: LocalizacaoFilter,
  ctx: Ctx,
): Promise<PaginatedResult<LocalizacaoDto>> {
  const page = await paginate(
    (args) =>
      prisma.localizacao.findMany({
        ...args,
        where: {
          ...(filter.search ? { OR: [{ nome: { contains: filter.search, mode: 'insensitive' } }, { codigo: { contains: filter.search, mode: 'insensitive' } }] } : {}),
          ...(filter.tipo ? { tipo: filter.tipo as never } : {}),
          ...(filter.ativa !== undefined ? { ativa: filter.ativa } : {}),
          ...(filter.localizacaoPaiId !== undefined ? { localizacaoPaiId: filter.localizacaoPaiId } : {}),
          deletedAt: null,
        },
        select: LOC_SELECT,
      }),
    { cursor: filter.cursor, take: filter.take, orderBy: { nome: 'asc' } },
  );
  return { items: page.items.map(mapLoc), nextCursor: page.nextCursor };
}

export async function obterLocalizacao(id: string, ctx: Ctx): Promise<LocalizacaoDto> {
  const l = await prisma.localizacao.findFirst({ where: { id, deletedAt: null }, select: LOC_SELECT });
  if (!l) throw new NotFoundError('Localização não encontrada');
  return mapLoc(l);
}

/** Local-mãe e responsável vêm do cliente: têm de ser do tenant (#659). */
function referenciasLocalizacao(d: LocalizacaoUpdate): Referencia[] {
  return [
    { modelo: 'localizacao', ids: d.localizacaoPaiId, mensagem: 'Localização-mãe não encontrada' },
    { modelo: 'user', ids: d.responsavelId, mensagem: 'Responsável não encontrado' },
  ];
}

/**
 * Limite do plano (ADR-0027 §2–§3, #98): passar a existir mais um ARMAZEM activo
 * conta os activos do tenant e recusa no limite. Desactivar nunca passa por aqui.
 * A contagem e a escrita vão na MESMA tx, depois da tranca do limite (#560): sem isso,
 * N pedidos simultâneos liam a mesma contagem e criavam todos.
 */
export async function criarLocalizacao(data: LocalizacaoCreate, ctx: Ctx): Promise<LocalizacaoDto> {
  await exigirReferenciasDoTenant(referenciasLocalizacao(data), ctx);
  const ocupaLugar = data.tipo === 'ARMAZEM' && (data.ativa ?? true);
  // Client cru: o `tenantId` vai explícito na escrita (Localizacao não é auditada pela extensão).
  return prismaBase.$transaction(async (tx) => {
    if (ocupaLugar) await exigirLugarNoPlanoEmTx(tx, ctx.tenantId, 'armazens');
    const l = await tx.localizacao.create({
      data: { ...data, tenantId: ctx.tenantId, tipo: data.tipo as never },
      select: LOC_SELECT,
    });
    return mapLoc(l);
  });
}

/**
 * «Passa a ocupar lugar» decide-se com a linha TRANCADA e relida dentro da tx (#957): com a
 * leitura de fora, duas reactivações do mesmo armazém liam as duas «inactivo» e a segunda
 * contava o lugar que a primeira acabara de ocupar — recusava `LIMITE_PLANO_ARMAZENS` em vez de
 * ser idempotente. Ordem de trancas: `Localizacao` → advisory do limite. `FOR NO KEY UPDATE`,
 * não `FOR UPDATE`: o `criarLocalizacao` segura a advisory e o INSERT com `localizacaoPaiId` toma
 * `FOR KEY SHARE` na mãe — com `FOR UPDATE` aqui, reactivar a mãe enquanto se cria uma filha
 * era um deadlock; `NO KEY UPDATE` não colide com `KEY SHARE` e é a tranca que o UPDATE já toma.
 */
export async function actualizarLocalizacao(id: string, data: LocalizacaoUpdate, ctx: Ctx): Promise<LocalizacaoDto> {
  await obterLocalizacao(id, ctx);
  await exigirReferenciasDoTenant(referenciasLocalizacao(data), ctx);
  return prismaBase.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Localizacao" WHERE id = ${id} AND "tenantId" = ${ctx.tenantId} FOR NO KEY UPDATE`;
    const actual = await tx.localizacao.findFirst({
      where: { id, tenantId: ctx.tenantId, deletedAt: null },
      select: { tipo: true, ativa: true },
    });
    if (!actual) throw new NotFoundError('Localização não encontrada');
    const eraArmazemActivo = actual.tipo === 'ARMAZEM' && actual.ativa;
    const seraArmazemActivo = (data.tipo ?? actual.tipo) === 'ARMAZEM' && (data.ativa ?? actual.ativa);
    if (seraArmazemActivo && !eraArmazemActivo) await exigirLugarNoPlanoEmTx(tx, ctx.tenantId, 'armazens');
    const l = await tx.localizacao.update({ where: { id, tenantId: ctx.tenantId }, data: { ...data, ...(data.tipo ? { tipo: data.tipo as never } : {}) }, select: LOC_SELECT });
    return mapLoc(l);
  });
}

export async function desactivarLocalizacao(id: string, ctx: Ctx): Promise<void> {
  await obterLocalizacao(id, ctx);
  await prisma.localizacao.update({ where: { id, tenantId: ctx.tenantId }, data: { ativa: false } });
}

// ─── Saldo ────────────────────────────────────────────────────────────────────

function mapSaldo(s: {
  id: string; tenantId: string; produtoId: string; varianteProdutoId: string;
  localizacaoId: string; saldo: { toString(): string }; saldoReservado: { toString(): string }; updatedAt: Date;
}): SaldoStockDto {
  const saldo = new Prisma.Decimal(s.saldo.toString());
  const res = new Prisma.Decimal(s.saldoReservado.toString());
  return {
    id: s.id, tenantId: s.tenantId, produtoId: s.produtoId,
    varianteProdutoId: s.varianteProdutoId,
    localizacaoId: s.localizacaoId,
    saldo: saldo.toString(),
    saldoReservado: res.toString(),
    saldoDisponivel: saldo.minus(res).toString(),
    updatedAt: s.updatedAt,
  };
}

const SALDO_SELECT = {
  id: true, tenantId: true, produtoId: true, varianteProdutoId: true,
  localizacaoId: true, saldo: true, saldoReservado: true, updatedAt: true,
} as const;

export async function listarSaldos(
  filter: SaldoStockFilter,
  ctx: Ctx,
): Promise<PaginatedResult<SaldoStockComDetalheDto>> {
  // `saldo < produto.stockMinimo` compara colunas de duas tabelas — o Prisma não o exprime
  // num `where`; resolve-se os ids por SQL (com o tenant explícito: raw não é scoped).
  let idsStockBaixo: string[] | undefined;
  if (filter.stockBaixo) {
    const linhas = await prisma.$queryRaw<{ id: string }[]>`
      SELECT s.id FROM "SaldoStock" s
        JOIN "Produto" p ON p.id = s."produtoId" AND p."tenantId" = s."tenantId"
       WHERE s."tenantId" = ${ctx.tenantId} AND s.saldo < p."stockMinimo"`;
    idsStockBaixo = linhas.map((l) => l.id);
  }
  const page = await paginate(
    (args) =>
      prisma.saldoStock.findMany({
        ...args,
        where: {
          tenantId: ctx.tenantId,
          ...(filter.produtoId ? { produtoId: filter.produtoId } : {}),
          ...(filter.localizacaoId ? { localizacaoId: filter.localizacaoId } : {}),
          ...(idsStockBaixo ? { id: { in: idsStockBaixo } } : {}),
        },
        select: {
          ...SALDO_SELECT,
          produto: { select: { sku: true, nome: true, unidadeMedida: true } },
          localizacao: { select: { nome: true } },
        },
      }),
    { cursor: filter.cursor, take: filter.take, orderBy: [{ localizacao: { nome: 'asc' } }, { id: 'asc' }] },
  );
  return {
    items: page.items.map((s) => ({
      ...mapSaldo(s),
      produto: { codigo: s.produto.sku, nome: s.produto.nome, unidade: s.produto.unidadeMedida },
      localizacao: { nome: s.localizacao.nome },
    })),
    nextCursor: page.nextCursor,
  };
}

export async function obterSaldo(
  produtoId: string,
  localizacaoId: string,
  ctx: Ctx,
  varianteProdutoId?: string,
): Promise<SaldoStockDto> {
  const s = await prisma.saldoStock.findUnique({
    where: {
      tenantId_produtoId_varianteProdutoId_localizacaoId: {
        tenantId: ctx.tenantId,
        produtoId,
        varianteProdutoId: varianteProdutoId ?? VARIANTE_SEM,
        localizacaoId,
      },
    },
    select: SALDO_SELECT,
  });
  if (!s) {
    // Retornar saldo zero sem erro — produto pode nunca ter tido movimento
    return {
      id: '', tenantId: ctx.tenantId, produtoId, varianteProdutoId: varianteProdutoId ?? VARIANTE_SEM,
      localizacaoId, saldo: '0', saldoReservado: '0', saldoDisponivel: '0', updatedAt: new Date(),
    };
  }
  return mapSaldo(s);
}

export async function obterSaldoTotal(
  produtoId: string,
  ctx: Ctx,
  varianteProdutoId?: string,
): Promise<SaldoStockDto> {
  const agg = await prisma.saldoStock.aggregate({
    where: { produtoId, varianteProdutoId: varianteProdutoId ?? VARIANTE_SEM, tenantId: ctx.tenantId },
    _sum: { saldo: true, saldoReservado: true },
  });
  const s = agg._sum.saldo ?? new Prisma.Decimal(0);
  const r = agg._sum.saldoReservado ?? new Prisma.Decimal(0);
  return {
    // Linha sintética: o total não é uma linha de `SaldoStock`, logo não tem id
    // próprio. Um `id: ''` fazia a `DataTable` — que usa `row.id` como chave —
    // dar a mesma chave a todas as linhas do alerta de reposição, e o React
    // reaproveita linhas erradas entre renderizações. A identidade é o par
    // (produto, variante), que é exactamente o que este total agrega.
    id: `${produtoId}:${varianteProdutoId ?? VARIANTE_SEM}:__total__`,
    tenantId: ctx.tenantId, produtoId,
    varianteProdutoId: varianteProdutoId ?? VARIANTE_SEM,
    localizacaoId: '__total__',
    saldo: s.toString(),
    saldoReservado: r.toString(),
    saldoDisponivel: s.minus(r).toString(),
    updatedAt: new Date(),
  };
}

export async function verificarDisponibilidade(
  produtoId: string,
  quantidade: number,
  localizacaoId: string,
  ctx: Ctx,
  varianteProdutoId?: string,
): Promise<{ disponivel: boolean; saldoDisponivel: string }> {
  const s = await obterSaldo(produtoId, localizacaoId, ctx, varianteProdutoId);
  const disp = new Prisma.Decimal(s.saldoDisponivel);
  return {
    disponivel: disp.greaterThanOrEqualTo(quantidade),
    saldoDisponivel: s.saldoDisponivel,
  };
}

export async function obterAlertasStockMinimo(ctx: Ctx): Promise<SaldoStockComDetalheDto[]> {
  // Um alerta por produto: saldo TOTAL (todas as localizações) < stockMinimo. O ecrã
  // mostra nomes (#126), por isso o produto e as localizações vêm no mesmo passo.
  const produtos = await prisma.produto.findMany({
    where: { tenantId: ctx.tenantId, deletedAt: null },
    select: { id: true, sku: true, nome: true, unidadeMedida: true, stockMinimo: true },
  });
  const saldos = await prisma.saldoStock.findMany({
    where: {
      tenantId: ctx.tenantId,
      varianteProdutoId: VARIANTE_SEM,
      produtoId: { in: produtos.map((p) => p.id) },
    },
    select: { produtoId: true, saldo: true, localizacao: { select: { nome: true } } },
  });
  const porProduto = new Map<string, typeof saldos>();
  for (const s of saldos) {
    const lista = porProduto.get(s.produtoId) ?? [];
    lista.push(s);
    porProduto.set(s.produtoId, lista);
  }
  const resultados: SaldoStockComDetalheDto[] = [];
  for (const p of produtos) {
    const total = await obterSaldoTotal(p.id, ctx);
    if (!new Prisma.Decimal(total.saldo).lessThan(p.stockMinimo)) continue;
    const comStock = (porProduto.get(p.id) ?? []).filter((s) => !s.saldo.isZero());
    const nomeLocalizacao =
      comStock.length === 1
        ? comStock[0].localizacao.nome
        : comStock.length === 0
          ? 'Sem stock'
          : 'Várias localizações';
    resultados.push({
      ...total,
      produto: { codigo: p.sku, nome: p.nome, unidade: p.unidadeMedida },
      localizacao: { nome: nomeLocalizacao },
    });
  }
  return resultados;
}

// ─── Movimentos ───────────────────────────────────────────────────────────────

const MOV_SELECT = {
  id: true, tenantId: true, produtoId: true, varianteProdutoId: true, tipo: true,
  quantidade: true, localizacaoOrigemId: true, localizacaoDestinoId: true,
  transferenciaRefId: true, documentoReferenciaId: true, documentoReferenciaTipo: true,
  motivo: true, observacoes: true, criadoPor: true, createdAt: true,
  // Nome e SKU do produto para a listagem — o produto é do mesmo domínio,
  // logo a relação pode ser lida directamente (sem contrato cross-WS).
  produto: { select: { nome: true, sku: true } },
} as const;

function mapMov(m: {
  id: string; tenantId: string; produtoId: string; varianteProdutoId: string | null;
  tipo: string; quantidade: { toString(): string }; localizacaoOrigemId: string | null;
  localizacaoDestinoId: string | null; transferenciaRefId: string | null;
  documentoReferenciaId: string | null; documentoReferenciaTipo: string | null;
  motivo: string | null; observacoes: string | null; criadoPor: string; createdAt: Date;
  produto?: { nome: string; sku: string } | null;
}): MovimentoStockDto {
  return {
    id: m.id, tenantId: m.tenantId, produtoId: m.produtoId,
    produtoNome: m.produto?.nome ?? null, produtoSku: m.produto?.sku ?? null,
    varianteProdutoId: m.varianteProdutoId, tipo: m.tipo,
    quantidade: m.quantidade.toString(),
    localizacaoOrigemId: m.localizacaoOrigemId, localizacaoDestinoId: m.localizacaoDestinoId,
    transferenciaRefId: m.transferenciaRefId,
    documentoReferenciaId: m.documentoReferenciaId, documentoReferenciaTipo: m.documentoReferenciaTipo,
    motivo: m.motivo, observacoes: m.observacoes, criadoPor: m.criadoPor, createdAt: m.createdAt,
  };
}

/** KPI (#104): todos os movimentos de stock do tenant — o universo de `listarMovimentos` sem filtros. */
export async function contarMovimentos(_filter: Record<string, never>, ctx: Ctx): Promise<number> {
  return prisma.movimentoStock.count({ where: { tenantId: ctx.tenantId } });
}

/**
 * #756: ids dos produtos do tenant cujo nome ou SKU contém o termo (sem distinguir maiúsculas) —
 * a mesma regra que o filtro por relação `produto: { OR: [nome, sku] }` aplicava ao histórico.
 * `prismaBase` com `tenantId` explícito: a extensão juntaria `deletedAt: null`, e um produto
 * apagado continua a ter movimentos que a pesquisa encontrava.
 * ponytail: sem tecto na lista — um termo que case com todos os produtos do tenant (≈5 000 no
 * volume do ADR-0018) vira um `IN` desse tamanho; acima de ~32 000 produtos por tenant (tecto de
 * parâmetros do Postgres) passa a subconsulta SQL.
 */
async function produtosComTermo(termo: string, ctx: Ctx): Promise<string[]> {
  const produtos = await prismaBase.produto.findMany({
    where: {
      tenantId: ctx.tenantId,
      OR: [
        { nome: { contains: termo, mode: 'insensitive' } },
        { sku: { contains: termo, mode: 'insensitive' } },
      ],
    },
    select: { id: true },
  });
  return produtos.map((p) => p.id);
}

export async function listarMovimentos(
  filter: MovimentoStockFilter,
  ctx: Ctx,
): Promise<PaginatedResult<MovimentoStockDto>> {
  // #712 (Q06/Q07): o cursor do Prisma vira `(createdAt = X AND id <= Y) OR createdAt < X`, que o
  // Postgres não usa como limite do índice I1 — percorria todas as linhas acima do cursor. O tecto
  // `createdAt <= X` é redundante (não muda o resultado) e põe a página funda a ler só 51 linhas.
  const ancora = filter.cursor
    ? await prisma.movimentoStock.findFirst({ where: { id: filter.cursor }, select: { createdAt: true } })
    : null;
  const ate = ancora && (!filter.dataFim || ancora.createdAt < filter.dataFim) ? ancora.createdAt : filter.dataFim;
  const filtrosTexto: Prisma.MovimentoStockWhereInput[] = [];
  if (filter.search) {
    filtrosTexto.push({ produtoId: { in: await produtosComTermo(filter.search, ctx) } });
  }
  if (filter.q) {
    filtrosTexto.push({
      OR: [
        { produtoId: { in: await produtosComTermo(filter.q, ctx) } },
        { motivo: { contains: filter.q, mode: 'insensitive' as const } },
      ],
    });
  }
  const page = await paginate(
    (args) =>
      prisma.movimentoStock.findMany({
        ...args,
        where: {
          ...(filter.produtoId ? { produtoId: filter.produtoId } : {}),
          ...(filter.localizacaoId ? { OR: [{ localizacaoOrigemId: filter.localizacaoId }, { localizacaoDestinoId: filter.localizacaoId }] } : {}),
          ...(filter.tipo === 'TRANSFERENCIA'
            ? { tipo: { in: ['TRANSFERENCIA_ENTRADA', 'TRANSFERENCIA_SAIDA'] as const } }
            : filter.tipo ? { tipo: filter.tipo } : {}),
          // #756: os termos resolvem-se primeiro em produtos (índices trigram em nome/sku) e o
          // histórico filtra por `produtoId IN` — nunca um ILIKE por JOIN sobre cada movimento.
          // Em AND: o filtro de localização já ocupa o `OR` do topo.
          ...(filtrosTexto.length ? { AND: filtrosTexto } : {}),
          ...(filter.dataInicio || ate ? {
            createdAt: {
              ...(filter.dataInicio ? { gte: filter.dataInicio } : {}),
              ...(ate ? { lte: ate } : {}),
            },
          } : {}),
        },
        select: MOV_SELECT,
      }),
    { cursor: filter.cursor, take: filter.take, orderBy: { createdAt: 'desc' } },
  );
  return { items: page.items.map(mapMov), nextCursor: page.nextCursor };
}

export async function registarTransferencia(
  data: TransferenciaStockInput,
  ctx: Ctx,
): Promise<{ movimentoSaida: MovimentoStockDto; movimentoEntrada: MovimentoStockDto }> {
  return prisma.$transaction(async (_tx) => {
    const tx = _tx as unknown as TxClient;
    const refId = `transf-${Date.now()}`;
    await trancarSaldosStock(
      tx,
      [data.localizacaoOrigemId, data.localizacaoDestinoId].map((localizacaoId) => ({
        produtoId: data.produtoId,
        varianteProdutoId: data.varianteProdutoId,
        localizacaoId,
      })),
      ctx,
    );
    const [saida, entrada] = await Promise.all([
      _baixarStockInternal(tx, {
        produtoId: data.produtoId,
        varianteProdutoId: data.varianteProdutoId,
        localizacaoOrigemId: data.localizacaoOrigemId,
        quantidade: data.quantidade,
        motivo: data.motivo,
        observacoes: data.observacoes,
        transferenciaRefId: refId,
        tipo: 'TRANSFERENCIA_SAIDA',
      }, ctx),
      _entradaStockInternal(tx, {
        produtoId: data.produtoId,
        varianteProdutoId: data.varianteProdutoId,
        localizacaoDestinoId: data.localizacaoDestinoId,
        quantidade: data.quantidade,
        motivo: data.motivo,
        observacoes: data.observacoes,
        transferenciaRefId: refId,
        tipo: 'TRANSFERENCIA_ENTRADA',
      }, ctx),
    ]);
    return { movimentoSaida: saida, movimentoEntrada: entrada };
  });
}

// ─── Helpers internos para movimentos ────────────────────────────────────────

async function _upsertSaldo(
  tx: TxClient,
  ctx: Ctx,
  produtoId: string,
  varianteProdutoId: string | undefined,
  localizacaoId: string,
  deltaSaldo: Prisma.Decimal,
  deltaReservado: Prisma.Decimal,
): Promise<void> {
  const vid = varianteProdutoId ?? VARIANTE_SEM;
  await tx.saldoStock.upsert({
    where: {
      tenantId_produtoId_varianteProdutoId_localizacaoId: {
        tenantId: ctx.tenantId, produtoId, varianteProdutoId: vid, localizacaoId,
      },
    },
    create: {
      tenantId: ctx.tenantId, produtoId, varianteProdutoId: vid, localizacaoId,
      saldo: deltaSaldo.isPositive() ? deltaSaldo : new Prisma.Decimal(0),
      saldoReservado: deltaReservado.isPositive() ? deltaReservado : new Prisma.Decimal(0),
    },
    update: {
      saldo: { increment: deltaSaldo },
      saldoReservado: { increment: deltaReservado },
    },
  });
}

// ─── Operações atómicas de saldo ─────────────────────────────────────────────
// Substituem o padrão check-then-act (findUnique → update) que sofre de
// race condition sob READ COMMITTED com transações concorrentes.
// PostgreSQL avalia a condição WHERE no momento do UPDATE (row-level lock),
// garantindo que apenas uma tx ganha quando o saldo é insuficiente.

/**
 * `STOCK_INSUFICIENTE` com o nome do produto (e da variante) na mensagem: quem vende vários
 * produtos de uma vez precisa de saber qual corrigir. `details` leva `produtoId` e `disponivel`
 * para a UI marcar a linha (POS).
 */
async function _erroStockInsuficiente(
  tx: TxClient,
  ctx: Ctx,
  produtoId: string,
  varianteProdutoId: string | undefined,
  localizacaoId: string,
  quantidade: Prisma.Decimal,
): Promise<BusinessRuleError> {
  const vid = varianteProdutoId ?? VARIANTE_SEM;
  const [row, produto, variante] = await Promise.all([
    tx.saldoStock.findUnique({
      where: {
        tenantId_produtoId_varianteProdutoId_localizacaoId: {
          tenantId: ctx.tenantId, produtoId, varianteProdutoId: vid, localizacaoId,
        },
      },
      select: { saldo: true, saldoReservado: true },
    }),
    tx.produto.findFirst({ where: { id: produtoId, tenantId: ctx.tenantId }, select: { nome: true } }),
    varianteProdutoId
      ? tx.varianteProduto.findFirst({ where: { id: varianteProdutoId, tenantId: ctx.tenantId }, select: { nome: true } })
      : null,
  ]);
  const saldo = new Prisma.Decimal(row?.saldo?.toString() ?? '0');
  const reservado = new Prisma.Decimal(row?.saldoReservado?.toString() ?? '0');
  const disponivel = Prisma.Decimal.max(saldo.minus(reservado), 0);
  const nome = [produto?.nome ?? 'produto', variante?.nome].filter(Boolean).join(' — ');
  return new BusinessRuleError(
    'STOCK_INSUFICIENTE',
    `Stock insuficiente de «${nome}»: disponível ${disponivel}, pedido ${quantidade}.`,
    {
      disponivel: disponivel.toString(),
      solicitado: quantidade.toString(),
      produtoId,
      varianteProdutoId: varianteProdutoId ?? null,
      produtoNome: nome,
      localizacaoId,
    },
  );
}

/**
 * Decrementa `saldo` de forma atómica apenas se `saldo - saldoReservado >= quantidade`:
 * o reservado não está disponível para baixas directas (#556). Garante o invariante
 * "saldo nunca negativo" mesmo com transações concorrentes (o CHECK
 * `saldo_stock_nao_negativo` tranca-o na base). Lança STOCK_INSUFICIENTE se falhar.
 */
async function _baixarSaldoAtomico(
  tx: TxClient,
  ctx: Ctx,
  produtoId: string,
  varianteProdutoId: string | undefined,
  localizacaoId: string,
  quantidade: Prisma.Decimal,
): Promise<void> {
  const vid = varianteProdutoId ?? VARIANTE_SEM;
  // O WHERE é reavaliado NO MOMENTO DO UPDATE (row lock). $executeRaw porque o Prisma
  // não compara duas colunas. Duas baixas concorrentes com disponível=10, qtd=10:
  //   TX A: WHERE 10>=10 → true, saldo→0 (count=1)
  //   TX B: WHERE 0>=10  → false (count=0) → lança STOCK_INSUFICIENTE ✓
  const count = await tx.$executeRaw`
    UPDATE "SaldoStock"
    SET "saldo" = "saldo" - ${quantidade}, "updatedAt" = now()
    WHERE "tenantId" = ${ctx.tenantId}
      AND "produtoId" = ${produtoId}
      AND "varianteProdutoId" = ${vid}
      AND "localizacaoId" = ${localizacaoId}
      AND "saldo" - "saldoReservado" >= ${quantidade}
  `;
  if (count === 0) throw await _erroStockInsuficiente(tx, ctx, produtoId, varianteProdutoId, localizacaoId, quantidade);
}

/**
 * Incrementa `saldoReservado` de forma atómica apenas se `saldo - saldoReservado >= quantidade`.
 * Usa $executeRaw porque Prisma WHERE não suporta comparação entre campos.
 * Mesmo princípio de row-lock: PostgreSQL avalia a condição no momento do UPDATE.
 */
async function _reservarSaldoAtomico(
  tx: TxClient,
  ctx: Ctx,
  produtoId: string,
  varianteProdutoId: string | undefined,
  localizacaoId: string,
  quantidade: Prisma.Decimal,
): Promise<void> {
  const vid = varianteProdutoId ?? VARIANTE_SEM;
  const count = await tx.$executeRaw`
    UPDATE "SaldoStock"
    SET "saldoReservado" = "saldoReservado" + ${quantidade}
    WHERE "tenantId" = ${ctx.tenantId}
      AND "produtoId" = ${produtoId}
      AND "varianteProdutoId" = ${vid}
      AND "localizacaoId" = ${localizacaoId}
      AND "saldo" - "saldoReservado" >= ${quantidade}
  `;
  if (count === 0) throw await _erroStockInsuficiente(tx, ctx, produtoId, varianteProdutoId, localizacaoId, quantidade);
}

/**
 * Decrementa `saldo` E `saldoReservado` num único UPDATE atómico.
 * Usado por confirmarConsumoStock — a reserva prévia garante que saldoReservado >= quantidade,
 * mas tornamos o UPDATE condicional para detectar inconsistências.
 */
async function _confirmarConsumoAtomico(
  tx: TxClient,
  ctx: Ctx,
  produtoId: string,
  varianteProdutoId: string | null,
  localizacaoId: string,
  quantidade: Prisma.Decimal,
): Promise<void> {
  const vid = varianteProdutoId ?? VARIANTE_SEM;
  const count = await tx.$executeRaw`
    UPDATE "SaldoStock"
    SET "saldo" = "saldo" - ${quantidade},
        "saldoReservado" = "saldoReservado" - ${quantidade}
    WHERE "tenantId" = ${ctx.tenantId}
      AND "produtoId" = ${produtoId}
      AND "varianteProdutoId" = ${vid}
      AND "localizacaoId" = ${localizacaoId}
      AND "saldoReservado" >= ${quantidade}
      AND "saldo" >= ${quantidade}
  `;
  if (count === 0) {
    throw new BusinessRuleError(
      'ESTADO_INCONSISTENTE',
      'Saldo ou reserva inconsistente ao confirmar consumo.',
      { produtoId, localizacaoId },
    );
  }
}

type EntradaInternal = {
  produtoId: string; varianteProdutoId?: string;
  localizacaoDestinoId: string; quantidade: number;
  documentoReferenciaId?: string; documentoReferenciaTipo?: string;
  motivo?: string; observacoes?: string; transferenciaRefId?: string;
  tipo?: string;
};

async function _entradaStockInternal(
  tx: TxClient,
  data: EntradaInternal,
  ctx: Ctx,
): Promise<MovimentoStockDto> {
  // #659: a saída falha sem saldo do tenant, mas a entrada criava-o — produto, variante e local
  // de outro tenant passavam a ter saldo e movimentos aqui.
  await exigirReferenciasDoTenant([
    { modelo: 'produto', ids: data.produtoId, mensagem: 'Produto não encontrado' },
    { modelo: 'varianteProduto', ids: data.varianteProdutoId, mensagem: 'Variante não encontrada' },
    { modelo: 'localizacao', ids: data.localizacaoDestinoId, mensagem: 'Localização não encontrada' },
  ], ctx, tx);
  const qtd = new Prisma.Decimal(data.quantidade);
  const mov = await tx.movimentoStock.create({
    data: {
      tenantId: ctx.tenantId,
      produtoId: data.produtoId,
      varianteProdutoId: data.varianteProdutoId ?? null,
      tipo: (data.tipo ?? 'ENTRADA') as never,
      quantidade: qtd,
      localizacaoDestinoId: data.localizacaoDestinoId,
      transferenciaRefId: data.transferenciaRefId ?? null,
      documentoReferenciaId: data.documentoReferenciaId ?? null,
      documentoReferenciaTipo: data.documentoReferenciaTipo ?? null,
      motivo: data.motivo ?? null,
      observacoes: data.observacoes ?? null,
      criadoPor: ctx.userId,
    },
    select: MOV_SELECT,
  });
  await _upsertSaldo(tx, ctx, data.produtoId, data.varianteProdutoId, data.localizacaoDestinoId, qtd, new Prisma.Decimal(0));
  return mapMov(mov);
}

type BaixaInternal = {
  produtoId: string; varianteProdutoId?: string;
  localizacaoOrigemId: string; quantidade: number;
  documentoReferenciaId?: string; documentoReferenciaTipo?: string;
  motivo?: string; observacoes?: string; transferenciaRefId?: string;
  tipo?: string;
};

async function _baixarStockInternal(
  tx: TxClient,
  data: BaixaInternal,
  ctx: Ctx,
): Promise<MovimentoStockDto> {
  const qtd = new Prisma.Decimal(data.quantidade);
  // Atómico: decrementa saldo OU falha com STOCK_INSUFICIENTE (sem race condition).
  await _baixarSaldoAtomico(tx, ctx, data.produtoId, data.varianteProdutoId, data.localizacaoOrigemId, qtd);
  const mov = await tx.movimentoStock.create({
    data: {
      tenantId: ctx.tenantId,
      produtoId: data.produtoId,
      varianteProdutoId: data.varianteProdutoId ?? null,
      tipo: (data.tipo ?? 'SAIDA') as never,
      quantidade: qtd,
      localizacaoOrigemId: data.localizacaoOrigemId,
      transferenciaRefId: data.transferenciaRefId ?? null,
      documentoReferenciaId: data.documentoReferenciaId ?? null,
      documentoReferenciaTipo: data.documentoReferenciaTipo ?? null,
      motivo: data.motivo ?? null,
      observacoes: data.observacoes ?? null,
      criadoPor: ctx.userId,
    },
    select: MOV_SELECT,
  });
  return mapMov(mov);
}

// ─── Contratos expostos a B, C, E ────────────────────────────────────────────

/**
 * Tranca à cabeça, numa ordem única (produto, variante, localização), todos os saldos que a
 * transacção vai mexer: os indicados e os das reservas dadas por id (#835). Depois disto os
 * movimentos podem correr por qualquer ordem, porque voltar a pedir uma tranca já detida é imediato.
 *
 * Chama-se com DOIS ou mais saldos, e sempre que a tx ainda vá numerar documentos ou lançar: o
 * stock tranca-se antes das séries e do diário («Trancas nas transições», CLAUDE.md).
 *
 * Um saldo que ainda não existe nasce a zero: sem linha não havia o que trancar, e duas entradas
 * a criar os mesmos saldos por ordens diferentes bloqueavam-se no índice único. Produto ou
 * localização inexistentes (ou de outro tenant) ficam de fora — quem os recusa é o movimento.
 * `COLLATE "C"`: a ordem não depende da collation da base.
 */
export async function trancarSaldosStock(
  tx: TxClient,
  saldos: ReadonlyArray<{ produtoId: string; varianteProdutoId?: string | null; localizacaoId: string }>,
  ctx: Ctx,
  reservaIds: readonly string[] = [],
): Promise<void> {
  if (saldos.length === 0 && reservaIds.length === 0) return;
  // `DO UPDATE … WHERE false` tranca a linha que já existe sem a reescrever.
  await tx.$queryRaw`
    INSERT INTO "SaldoStock" (id, "tenantId", "produtoId", "varianteProdutoId", "localizacaoId", "updatedAt")
    SELECT gen_random_uuid()::text, ${ctx.tenantId}, k.produto, k.variante, k.localizacao, now()
    FROM (
      SELECT * FROM unnest(
        ${saldos.map((s) => s.produtoId)}::text[],
        ${saldos.map((s) => s.varianteProdutoId ?? VARIANTE_SEM)}::text[],
        ${saldos.map((s) => s.localizacaoId)}::text[]
      ) AS s(produto, variante, localizacao)
      UNION
      SELECT "produtoId", COALESCE("varianteProdutoId", ${VARIANTE_SEM}), "localizacaoId"
      FROM "ReservaStock" WHERE "tenantId" = ${ctx.tenantId} AND id = ANY(${[...reservaIds]}::text[])
    ) k
    JOIN "Produto" p ON p.id = k.produto AND p."tenantId" = ${ctx.tenantId}
    JOIN "Localizacao" l ON l.id = k.localizacao AND l."tenantId" = ${ctx.tenantId}
    ORDER BY k.produto COLLATE "C", k.variante COLLATE "C", k.localizacao COLLATE "C"
    ON CONFLICT ("tenantId", "produtoId", "varianteProdutoId", "localizacaoId")
      DO UPDATE SET "updatedAt" = EXCLUDED."updatedAt" WHERE false`;
}

export async function entradaStock(
  tx: TxClient,
  data: EntradaStockInput,
  ctx: Ctx,
): Promise<MovimentoStockDto> {
  return _entradaStockInternal(tx, {
    produtoId: data.produtoId,
    varianteProdutoId: data.varianteProdutoId,
    localizacaoDestinoId: data.localizacaoDestinoId,
    quantidade: data.quantidade,
    documentoReferenciaId: data.documentoReferenciaId,
    documentoReferenciaTipo: data.documentoReferenciaTipo,
    motivo: data.motivo,
    observacoes: data.observacoes,
  }, ctx);
}

export async function baixarStock(
  tx: TxClient,
  data: BaixaStockInput,
  ctx: Ctx,
): Promise<MovimentoStockDto> {
  return _baixarStockInternal(tx, {
    produtoId: data.produtoId,
    varianteProdutoId: data.varianteProdutoId,
    localizacaoOrigemId: data.localizacaoOrigemId,
    quantidade: data.quantidade,
    documentoReferenciaId: data.documentoReferenciaId,
    documentoReferenciaTipo: data.documentoReferenciaTipo,
    motivo: data.motivo,
    observacoes: data.observacoes,
  }, ctx);
}

export async function reservarStock(
  tx: TxClient,
  data: ReservaStockInput,
  ctx: Ctx,
): Promise<ReservaStockResult> {
  // ADR-0051 §5: tranca partilhada — fecha a janela da pré-condição de desligarModulo.
  await trancarModulosPartilhado(tx, ctx.tenantId);

  const qtd = new Prisma.Decimal(data.quantidade);

  // Atómico: incrementa saldoReservado apenas se saldo - saldoReservado >= quantidade.
  // $executeRaw permite comparar dois campos no WHERE — impossível com API tipada do Prisma.
  await _reservarSaldoAtomico(tx, ctx, data.produtoId, data.varianteProdutoId, data.localizacaoId, qtd);

  const reserva = await tx.reservaStock.create({
    data: {
      tenantId: ctx.tenantId,
      produtoId: data.produtoId,
      varianteProdutoId: data.varianteProdutoId ?? null,
      localizacaoId: data.localizacaoId,
      quantidade: qtd,
      status: 'ATIVA',
      documentoReferenciaId: data.documentoReferenciaId ?? null,
      documentoReferenciaTipo: data.documentoReferenciaTipo ?? null,
      expiradoEm: data.expiradoEm ?? null,
    },
    select: { id: true },
  });

  return { reservaId: reserva.id };
}

export async function confirmarConsumoStock(
  tx: TxClient,
  reservaId: string,
  ctx: Ctx,
): Promise<MovimentoStockDto> {
  const reserva = await tx.reservaStock.findFirst({
    where: { id: reservaId, tenantId: ctx.tenantId },
    select: { id: true, status: true, produtoId: true, varianteProdutoId: true, localizacaoId: true, quantidade: true, documentoReferenciaId: true, documentoReferenciaTipo: true },
  });
  if (!reserva) throw new NotFoundError('Reserva de stock não encontrada');
  transitar(TRANSICOES_RESERVA_STOCK as never, reserva.status as never, 'CONSUMIDA' as never, 'reserva de stock');

  const qtd = new Prisma.Decimal(reserva.quantidade.toString());

  // 1. Muda status da reserva
  await tx.reservaStock.update({ where: { id: reservaId, tenantId: ctx.tenantId }, data: { status: 'CONSUMIDA' } });

  // 2. Cria movimento de saída
  const mov = await tx.movimentoStock.create({
    data: {
      tenantId: ctx.tenantId,
      produtoId: reserva.produtoId,
      varianteProdutoId: reserva.varianteProdutoId ?? null,
      tipo: 'SAIDA' as never,
      quantidade: qtd,
      localizacaoOrigemId: reserva.localizacaoId,
      documentoReferenciaId: reserva.documentoReferenciaId ?? null,
      documentoReferenciaTipo: reserva.documentoReferenciaTipo ?? null,
      motivo: `Consumo de reserva ${reservaId}`,
      criadoPor: ctx.userId,
    },
    select: MOV_SELECT,
  });

  // 3. Decrementa saldo E saldoReservado — atómico (condição: saldoReservado >= qtd e saldo >= qtd)
  await _confirmarConsumoAtomico(tx, ctx, reserva.produtoId, reserva.varianteProdutoId, reserva.localizacaoId, qtd);

  return mapMov(mov);
}

export async function libertarStock(
  tx: TxClient,
  reservaId: string,
  ctx: Ctx,
): Promise<void> {
  const reserva = await tx.reservaStock.findFirst({
    where: { id: reservaId, tenantId: ctx.tenantId },
    select: { id: true, status: true, produtoId: true, varianteProdutoId: true, localizacaoId: true, quantidade: true },
  });
  if (!reserva) throw new NotFoundError('Reserva de stock não encontrada');
  transitar(TRANSICOES_RESERVA_STOCK as never, reserva.status as never, 'LIBERADA' as never, 'reserva de stock');

  const qtd = new Prisma.Decimal(reserva.quantidade.toString());

  await tx.reservaStock.update({ where: { id: reservaId, tenantId: ctx.tenantId }, data: { status: 'LIBERADA' } });

  // Atómico: decrementa saldoReservado apenas se saldoReservado >= qtd.
  // A reserva anterior garante isso; condição serve para detectar inconsistências.
  const vid = reserva.varianteProdutoId ?? VARIANTE_SEM;
  const libResult = await tx.saldoStock.updateMany({
    where: {
      tenantId: ctx.tenantId,
      produtoId: reserva.produtoId,
      varianteProdutoId: vid,
      localizacaoId: reserva.localizacaoId,
      saldoReservado: { gte: qtd },
    },
    data: { saldoReservado: { decrement: qtd } },
  });
  if (libResult.count === 0) {
    throw new BusinessRuleError(
      'ESTADO_INCONSISTENTE',
      'Saldos inconsistentes ao libertar reserva.',
      { reservaId },
    );
  }
}

// ─── Entrada/baixa directa da UI (#746): a action chama estas, que abrem a tx ─
// Mesmo cliente (`prisma`, estendido) que a action usava.

export async function registarEntradaStockDirecta(data: EntradaStockInput, ctx: Ctx): Promise<MovimentoStockDto> {
  return prisma.$transaction((_tx) => entradaStock(_tx as never, data, ctx));
}

export async function registarBaixaStockDirecta(data: BaixaStockInput, ctx: Ctx): Promise<MovimentoStockDto> {
  return prisma.$transaction((_tx) => baixarStock(_tx as never, data, ctx));
}

// ─── Leituras de página (#746 — movidas tal e qual da page.tsx) ──────────────

/** `/inventario/movimentacoes/[id]` — o movimento com produto e localizações, ou `null`. */
export async function obterMovimentoDetalhe(id: string, ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.movimentoStock.findFirst({
    where: { id, tenantId },
    include: {
      produto: { select: { nome: true, sku: true } },
      localizacaoOrigem: { select: { nome: true, codigo: true } },
      localizacaoDestino: { select: { nome: true, codigo: true } },
    },
  });
}

// ─── Exportar como objecto de serviço ────────────────────────────────────────

export const stockService: IStockService = {
  listarLocalizacoes,
  obterLocalizacao,
  criarLocalizacao,
  actualizarLocalizacao,
  desactivarLocalizacao,
  listarSaldos,
  obterSaldo,
  obterSaldoTotal,
  verificarDisponibilidade,
  obterAlertasStockMinimo,
  listarMovimentos,
  contarMovimentos,
  registarTransferencia,
  entradaStock,
  baixarStock,
  reservarStock,
  confirmarConsumoStock,
  libertarStock,
};
