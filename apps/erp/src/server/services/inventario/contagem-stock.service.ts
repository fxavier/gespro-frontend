// Serviço de Contagem e Reconciliação de Stock (WS A — Spec 05)
// Distinto do inventário físico de ativos (inventario-fisico.service.ts).
// Consome os contratos: entradaStock/baixarStock (WS A), proximoNumeroSerie (WS D).
// TODO(debt): lançamento contabilístico de regularização (classe 3) requer valorização
// ao custo por produto — não implementado nesta iteração.
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma, prismaBase } from '@/server/db/client';
import { paginate } from '@/server/db/paginate';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import type {
  AbrirContagemInput,
  FilterContagem,
  JustificarItemInput,
  RegistarItemInput,
} from '@/lib/validations/inventario-contagem';
import type { Ctx, PaginatedResult, TxClient } from '@/server/services/types';
import { entradaStock, baixarStock, trancarSaldosStock } from './stock.service';
import { proximoNumeroSerie } from '@/server/services/financas';
import {
  TRANSICOES_CONTAGEM,
  type ContagemDetalhe,
  type ContagemStockDto,
  type IContagemStockService,
  type ItemContagemStockDto,
  type ReconciliacaoResultado,
} from './contagem-stock.interface';
import { transitar } from './state-machine';
import { exigirReferenciasDoTenant } from './referencias-tenant';

// ─── Mapeadores ───────────────────────────────────────────────────────────────

const CONTAGEM_SEL = {
  id: true, tenantId: true, numero: true, localizacaoId: true, categoriaId: true,
  cega: true, status: true, responsavelId: true, aprovadoPorId: true,
  dataAbertura: true, dataConclusao: true, observacoes: true,
  createdAt: true, updatedAt: true,
} as const;

const ITEM_SEL = {
  id: true, tenantId: true, contagemId: true, produtoId: true, localizacaoId: true,
  saldoSistema: true, quantidadeContada: true, diferenca: true, status: true,
  justificativa: true, movimentoStockId: true, createdAt: true, updatedAt: true,
} as const;

type ContagemRow = {
  id: string; tenantId: string; numero: string; localizacaoId: string | null;
  categoriaId: string | null; cega: boolean; status: string; responsavelId: string;
  aprovadoPorId: string | null; dataAbertura: Date; dataConclusao: Date | null;
  observacoes: string | null; createdAt: Date; updatedAt: Date;
};

type ItemRow = {
  id: string; tenantId: string; contagemId: string; produtoId: string;
  localizacaoId: string; saldoSistema: { toString(): string };
  quantidadeContada: { toString(): string } | null;
  diferenca: { toString(): string } | null;
  status: string; justificativa: string | null; movimentoStockId: string | null;
  createdAt: Date; updatedAt: Date;
};

function mapContagem(c: ContagemRow): ContagemStockDto {
  return {
    id: c.id, tenantId: c.tenantId, numero: c.numero,
    localizacaoId: c.localizacaoId, categoriaId: c.categoriaId,
    cega: c.cega, status: c.status, responsavelId: c.responsavelId,
    aprovadoPorId: c.aprovadoPorId, dataAbertura: c.dataAbertura,
    dataConclusao: c.dataConclusao, observacoes: c.observacoes,
    createdAt: c.createdAt, updatedAt: c.updatedAt,
  };
}

function mapItem(i: ItemRow): ItemContagemStockDto {
  return {
    id: i.id, tenantId: i.tenantId, contagemId: i.contagemId,
    produtoId: i.produtoId, localizacaoId: i.localizacaoId,
    saldoSistema: i.saldoSistema.toString(),
    quantidadeContada: i.quantidadeContada?.toString() ?? null,
    diferenca: i.diferenca?.toString() ?? null,
    status: i.status, justificativa: i.justificativa,
    movimentoStockId: i.movimentoStockId,
    createdAt: i.createdAt, updatedAt: i.updatedAt,
  };
}

// ─── Funções auxiliares ───────────────────────────────────────────────────────

async function _obterContagem(id: string, tenantId: string) {
  const c = await prisma.contagemStock.findFirst({
    where: { id, tenantId },
    select: CONTAGEM_SEL,
  });
  if (!c) throw new NotFoundError('Contagem de stock não encontrada');
  return c;
}

// ─── abrirContagem ────────────────────────────────────────────────────────────

export async function abrirContagem(
  input: AbrirContagemInput,
  ctx: Ctx,
): Promise<{ id: string; numero: string }> {
  // #659: local, categoria e responsável vêm do cliente — têm de ser do tenant.
  await exigirReferenciasDoTenant([
    { modelo: 'localizacao', ids: input.localizacaoId, mensagem: 'Localização não encontrada' },
    { modelo: 'categoriaProduto', ids: input.categoriaId, mensagem: 'Categoria de produto não encontrada' },
    { modelo: 'user', ids: input.responsavelId, mensagem: 'Responsável não encontrado' },
  ], ctx);
  // Verifica se já existe contagem EM_CONTAGEM na mesma localização
  if (input.localizacaoId) {
    const existente = await prisma.contagemStock.findFirst({
      where: {
        tenantId: ctx.tenantId,
        localizacaoId: input.localizacaoId,
        status: 'EM_CONTAGEM',
      },
      select: { id: true, numero: true },
    });
    if (existente) {
      throw new BusinessRuleError(
        'CONTAGEM_EM_ABERTO',
        `Já existe uma contagem em aberto (${existente.numero}) para esta localização.`,
        { contagemId: existente.id },
      );
    }
  }

  // Obtém snapshot dos saldos no âmbito
  const saldosWhere: Record<string, unknown> = { tenantId: ctx.tenantId };
  if (input.localizacaoId) {
    saldosWhere.localizacaoId = input.localizacaoId;
  }

  // Obtém saldos da localização, filtrando por categoria se especificada
  let saldos: Array<{ produtoId: string; localizacaoId: string; saldo: { toString(): string }; produto: { categoriaId: string } }>;

  if (input.categoriaId) {
    saldos = await prisma.saldoStock.findMany({
      where: {
        ...saldosWhere,
        produto: { categoriaId: input.categoriaId },
      },
      select: {
        produtoId: true,
        localizacaoId: true,
        saldo: true,
        produto: { select: { categoriaId: true } },
      },
    });
  } else {
    const rawSaldos = await prisma.saldoStock.findMany({
      where: saldosWhere,
      select: {
        produtoId: true,
        localizacaoId: true,
        saldo: true,
        produto: { select: { categoriaId: true } },
      },
    });
    saldos = rawSaldos;
  }

  // Cria a contagem + itens dentro de $transaction (prismaBase = raw client)
  const resultado = await prismaBase.$transaction(async (tx) => {
    const numero = await proximoNumeroSerie(tx, 'CONTAGEM_STOCK', ctx, new Date());

    const contagem = await tx.contagemStock.create({
      data: {
        tenantId: ctx.tenantId,
        numero,
        localizacaoId: input.localizacaoId ?? null,
        categoriaId: input.categoriaId ?? null,
        cega: input.cega,
        status: 'EM_CONTAGEM',
        responsavelId: input.responsavelId,
        observacoes: input.observacoes ?? null,
      },
      select: { id: true, numero: true },
    });

    // Cria ItemContagemStock para cada saldo no âmbito com snapshot
    if (saldos.length > 0) {
      await tx.itemContagemStock.createMany({
        data: saldos.map((s) => ({
          tenantId: ctx.tenantId,
          contagemId: contagem.id,
          produtoId: s.produtoId,
          localizacaoId: s.localizacaoId,
          saldoSistema: new Prisma.Decimal(s.saldo.toString()),
          status: 'PENDENTE',
        })),
        skipDuplicates: true,
      });
    }

    return { id: contagem.id, numero: contagem.numero };
  });

  return resultado;
}

// ─── registarContagemItem ─────────────────────────────────────────────────────

export async function registarContagemItem(
  input: RegistarItemInput,
  ctx: Ctx,
): Promise<void> {
  const contagem = await _obterContagem(input.contagemId, ctx.tenantId);

  if (contagem.status !== 'EM_CONTAGEM') {
    throw new BusinessRuleError(
      'CONTAGEM_NAO_ABERTA',
      `Contagem "${contagem.numero}" não está em estado EM_CONTAGEM.`,
    );
  }

  const item = await prisma.itemContagemStock.findFirst({
    where: { id: input.itemId, contagemId: input.contagemId, tenantId: ctx.tenantId },
    select: { id: true, saldoSistema: true, status: true },
  });
  if (!item) throw new NotFoundError('Item de contagem não encontrado');

  if (item.status === 'AJUSTADO') {
    throw new BusinessRuleError(
      'ITEM_JA_AJUSTADO',
      'Este item já foi ajustado na reconciliação.',
    );
  }

  const qtdContada = new Prisma.Decimal(input.quantidadeContada);
  const saldoSist = new Prisma.Decimal(item.saldoSistema.toString());
  const diferenca = qtdContada.minus(saldoSist);

  await prisma.itemContagemStock.update({
    where: { id: input.itemId, tenantId: ctx.tenantId },
    data: {
      quantidadeContada: qtdContada,
      diferenca,
      status: 'CONTADO',
    },
  });
}

// ─── justificar ───────────────────────────────────────────────────────────────

export async function justificar(
  input: JustificarItemInput,
  ctx: Ctx,
): Promise<void> {
  const contagem = await _obterContagem(input.contagemId, ctx.tenantId);

  if (contagem.status !== 'EM_CONTAGEM') {
    throw new BusinessRuleError(
      'CONTAGEM_NAO_ABERTA',
      `Contagem "${contagem.numero}" não está em estado EM_CONTAGEM.`,
    );
  }

  const item = await prisma.itemContagemStock.findFirst({
    where: { id: input.itemId, contagemId: input.contagemId, tenantId: ctx.tenantId },
    select: { id: true, status: true },
  });
  if (!item) throw new NotFoundError('Item de contagem não encontrado');

  if (item.status === 'AJUSTADO') {
    throw new BusinessRuleError(
      'ITEM_JA_AJUSTADO',
      'Este item já foi ajustado e não pode ser justificado.',
    );
  }

  await prisma.itemContagemStock.update({
    where: { id: input.itemId, tenantId: ctx.tenantId },
    data: {
      justificativa: input.justificativa,
      status: 'JUSTIFICADO',
    },
  });
}

// ─── reconciliar ─────────────────────────────────────────────────────────────

/**
 * Limiar de discrepância (%) acima do qual a reconciliação exige aprovação (#81).
 * Constante do servidor — nunca parâmetro do cliente.
 */
export const LIMIAR_DISCREPANCIA_PCT = 5;

/**
 * #616: a baixa directa não toca no reservado (#556), logo um ajuste negativo que deixaria o
 * saldo abaixo do reservado falharia com «Stock insuficiente» sem explicar porquê. Antes de
 * qualquer escrita (e depois de trancar os saldos), recolhe TODOS os itens nessa situação e
 * recusa com `CONTAGEM_ABAIXO_DO_RESERVADO`, a dizer que reservas têm de ser libertadas.
 */
async function recusarContagemAbaixoDoReservado(
  tx: TxClient,
  itens: Array<{ produtoId: string; localizacaoId: string; diferenca: { toString(): string } | null }>,
  ctx: Ctx,
): Promise<void> {
  const negativos = itens.filter((i) => new Prisma.Decimal(i.diferenca!.toString()).isNegative());
  if (negativos.length === 0) return;

  const saldos = await tx.saldoStock.findMany({
    where: {
      tenantId: ctx.tenantId,
      varianteProdutoId: '',
      OR: negativos.map((i) => ({ produtoId: i.produtoId, localizacaoId: i.localizacaoId })),
    },
    select: { produtoId: true, localizacaoId: true, saldo: true, saldoReservado: true },
  });
  const chave = (p: string, l: string) => `${p}|${l}`;
  const porChave = new Map(saldos.map((s) => [chave(s.produtoId, s.localizacaoId), s]));

  const emFalta = negativos.flatMap((i) => {
    const s = porChave.get(chave(i.produtoId, i.localizacaoId));
    if (!s) return [];
    const saldo = new Prisma.Decimal(s.saldo.toString());
    const reservado = new Prisma.Decimal(s.saldoReservado.toString());
    const contado = saldo.plus(new Prisma.Decimal(i.diferenca!.toString()));
    return contado.lessThan(reservado) ? [{ ...i, contado, reservado }] : [];
  });
  if (emFalta.length === 0) return;

  const [produtos, localizacoes, reservas] = await Promise.all([
    tx.produto.findMany({
      where: { tenantId: ctx.tenantId, id: { in: emFalta.map((i) => i.produtoId) } },
      select: { id: true, nome: true },
    }),
    tx.localizacao.findMany({
      where: { tenantId: ctx.tenantId, id: { in: emFalta.map((i) => i.localizacaoId) } },
      select: { id: true, nome: true },
    }),
    tx.reservaStock.findMany({
      where: {
        tenantId: ctx.tenantId,
        status: 'ATIVA',
        varianteProdutoId: null,
        OR: emFalta.map((i) => ({ produtoId: i.produtoId, localizacaoId: i.localizacaoId })),
      },
      select: {
        id: true, produtoId: true, localizacaoId: true, quantidade: true,
        documentoReferenciaTipo: true, documentoReferenciaId: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  const nomeProduto = new Map(produtos.map((p) => [p.id, p.nome]));
  const nomeLocalizacao = new Map(localizacoes.map((l) => [l.id, l.nome]));

  const detalhe = emFalta.map((i) => ({
    produtoId: i.produtoId,
    localizacaoId: i.localizacaoId,
    contado: i.contado.toString(),
    reservado: i.reservado.toString(),
    reservas: reservas
      .filter((r) => r.produtoId === i.produtoId && r.localizacaoId === i.localizacaoId)
      .map((r) => ({
        id: r.id,
        quantidade: r.quantidade.toString(),
        documentoReferenciaTipo: r.documentoReferenciaTipo,
        documentoReferenciaId: r.documentoReferenciaId,
      })),
  }));
  const linhas = emFalta
    .map(
      (i) =>
        `${nomeProduto.get(i.produtoId) ?? i.produtoId} em ${nomeLocalizacao.get(i.localizacaoId) ?? i.localizacaoId}: contado ${i.contado}, reservado ${i.reservado}`,
    )
    .join('; ');
  throw new BusinessRuleError(
    'CONTAGEM_ABAIXO_DO_RESERVADO',
    `Não é possível reconciliar: a quantidade contada fica abaixo do stock reservado (${linhas}). ` +
      'Liberte as reservas em excesso — cancele ou ajuste as encomendas e ordens de produção que as detêm — e volte a reconciliar.',
    { itens: detalhe },
  );
}

export async function reconciliar(
  contagemId: string,
  opcoes: {
    /** O utilizador da sessão tem `inventario:contagens:aprovar-discrepancia`. */
    podeAprovarDiscrepancia: boolean;
  },
  ctx: Ctx,
): Promise<ReconciliacaoResultado> {
  const limiar = LIMIAR_DISCREPANCIA_PCT;

  // Contadores actualizados dentro da tx e devolvidos fora.
  // Se a tx falhar estes valores ficam incorrectos mas a throw propaga-se antes do return.
  let ajustesGerados = 0;
  let itensIgnorados = 0;
  let totalEntradas = new Prisma.Decimal(0);
  let totalSaidas = new Prisma.Decimal(0);

  // B1: toda a lógica de reconciliação é atómica.
  // A primeira operação dentro da tx é um updateMany condicional que age como lock
  // optimista: apenas uma transacção concorrente pode alterar o status de EM_CONTAGEM
  // para RECONCILIADA; qualquer outra obterá count=0 e lança imediatamente.
  await prismaBase.$transaction(async (tx: TxClient) => {
    // ── 1. Claim atómico de estado ────────────────────────────────────────────
    const claimed = await tx.contagemStock.updateMany({
      where: { id: contagemId, tenantId: ctx.tenantId, status: 'EM_CONTAGEM' },
      data: { status: 'RECONCILIADA' },
    });
    if (claimed.count === 0) {
      throw new BusinessRuleError(
        'TRANSICAO_INVALIDA',
        'Contagem não está em estado EM_CONTAGEM ou já foi reconciliada por outra operação concorrente.',
      );
    }

    // Obtém o numero (imutável após criação) para usar no motivo dos movimentos.
    const contagemRow = await tx.contagemStock.findFirst({
      where: { id: contagemId, tenantId: ctx.tenantId },
      select: { numero: true },
    });
    const numero = contagemRow!.numero;

    // ── 2. Leitura de itens dentro da tx (snapshot consistente) ──────────────
    const itens = await tx.itemContagemStock.findMany({
      where: { contagemId, tenantId: ctx.tenantId },
      select: ITEM_SEL,
    });

    // ── 3. Validações ─────────────────────────────────────────────────────────
    const itensPendentesSemJustif = itens.filter(
      (i) => i.status === 'PENDENTE' && !i.justificativa,
    );
    if (itensPendentesSemJustif.length > 0) {
      throw new BusinessRuleError(
        'ITENS_PENDENTES',
        `Existem ${itensPendentesSemJustif.length} item(s) PENDENTE(s) sem justificativa. Registe contagem ou justifique antes de reconciliar.`,
        { count: itensPendentesSemJustif.length },
      );
    }

    const itensParaAjuste = itens.filter(
      (i) =>
        i.diferenca !== null &&
        !new Prisma.Decimal(i.diferenca.toString()).isZero() &&
        i.status !== 'AJUSTADO' &&
        // #81: a diferença justificada é aceite como está — não gera ajuste.
        i.status !== 'JUSTIFICADO',
    );

    itensIgnorados = itens.filter((i) => i.status === 'AJUSTADO').length;

    // #81: acima do limiar só passa quem tem a permissão de aprovar; o aprovador é a sessão.
    // saldoSistema 0 com diferença ≠ 0 é discrepância infinita — sempre acima do limiar.
    let exigeAprovacao = false;
    for (const item of itensParaAjuste) {
      const saldo = new Prisma.Decimal(item.saldoSistema.toString());
      const dif = new Prisma.Decimal(item.diferenca!.toString());
      const pct = saldo.isZero() ? null : dif.abs().div(saldo.abs()).times(100);
      if (pct !== null && !pct.greaterThan(limiar)) continue;
      exigeAprovacao = true;
      if (!opcoes.podeAprovarDiscrepancia) {
        const desc = pct === null
          ? `diferença de ${dif.toString()} sobre saldo em sistema 0`
          : `discrepância de ${pct.toFixed(2)}%`;
        throw new BusinessRuleError(
          'DISCREPANCIA_SEM_APROVACAO',
          `Item ${item.produtoId}: ${desc} acima do limiar de ${limiar}%. A reconciliação requer aprovação de um utilizador com permissão para aprovar discrepâncias.`,
          { produtoId: item.produtoId, pct: pct?.toFixed(2) ?? null, limiar },
        );
      }
    }
    if (exigeAprovacao) {
      await tx.contagemStock.updateMany({
        where: { id: contagemId, tenantId: ctx.tenantId },
        data: { aprovadoPorId: ctx.userId },
      });
    }

    // ── 4. Ajustes de stock por item ──────────────────────────────────────────
    await trancarSaldosStock(tx, itensParaAjuste, ctx);
    await recusarContagemAbaixoDoReservado(tx, itensParaAjuste, ctx);
    for (const item of itensParaAjuste) {
      const dif = new Prisma.Decimal(item.diferenca!.toString());
      const qtdAbs = dif.abs().toNumber();

      let movId: string;
      if (dif.greaterThan(0)) {
        const mov = await entradaStock(
          tx,
          {
            produtoId: item.produtoId,
            localizacaoDestinoId: item.localizacaoId,
            quantidade: qtdAbs,
            documentoReferenciaTipo: 'AjusteInventario',
            documentoReferenciaId: contagemId,
            motivo: `Ajuste de contagem ${numero}`,
          },
          ctx,
        );
        movId = mov.id;
        totalEntradas = totalEntradas.plus(dif);
      } else {
        const mov = await baixarStock(
          tx,
          {
            produtoId: item.produtoId,
            localizacaoOrigemId: item.localizacaoId,
            quantidade: qtdAbs,
            documentoReferenciaTipo: 'AjusteInventario',
            documentoReferenciaId: contagemId,
            motivo: `Ajuste de contagem ${numero}`,
          },
          ctx,
        );
        movId = mov.id;
        totalSaidas = totalSaidas.plus(dif.abs());
      }

      // B1/B3: updateMany com tenantId garante scope correcto e idempotência por item.
      const itemUpdated = await tx.itemContagemStock.updateMany({
        where: { id: item.id, tenantId: ctx.tenantId, status: { not: 'AJUSTADO' } },
        data: { movimentoStockId: movId, status: 'AJUSTADO' },
      });
      if (itemUpdated.count === 0) {
        // Item já foi ajustado por transacção concorrente (não deveria acontecer,
        // pois o claim da contagem é exclusivo, mas defensivamente contamos como ignorado).
        itensIgnorados++;
      } else {
        ajustesGerados++;
      }
    }
  });

  return {
    contagemId,
    ajustesGerados,
    itensIgnorados,
    totalEntradas: totalEntradas.toString(),
    totalSaidas: totalSaidas.toString(),
  };
}

// ─── concluir ─────────────────────────────────────────────────────────────────

export async function concluir(
  contagemId: string,
  observacoes: string | undefined,
  ctx: Ctx,
): Promise<void> {
  const contagem = await _obterContagem(contagemId, ctx.tenantId);
  transitar(TRANSICOES_CONTAGEM as never, contagem.status as never, 'CONCLUIDA' as never, 'contagem de stock');

  await prisma.contagemStock.update({
    where: { id: contagemId, tenantId: ctx.tenantId },
    data: {
      status: 'CONCLUIDA',
      dataConclusao: new Date(),
      ...(observacoes ? { observacoes } : {}),
    },
  });
}

// ─── cancelar ─────────────────────────────────────────────────────────────────

export async function cancelar(
  contagemId: string,
  motivo: string,
  ctx: Ctx,
): Promise<void> {
  const contagem = await _obterContagem(contagemId, ctx.tenantId);
  transitar(TRANSICOES_CONTAGEM as never, contagem.status as never, 'CANCELADA' as never, 'contagem de stock');

  await prisma.contagemStock.update({
    where: { id: contagemId, tenantId: ctx.tenantId },
    data: {
      status: 'CANCELADA',
      observacoes: motivo,
    },
  });
}

// ─── listar ───────────────────────────────────────────────────────────────────

export async function listar(
  filter: FilterContagem,
  ctx: Ctx,
): Promise<PaginatedResult<ContagemStockDto>> {
  const page = await paginate(
    (args) =>
      prisma.contagemStock.findMany({
        ...args,
        where: {
          ...(filter.search
            ? { numero: { contains: filter.search, mode: 'insensitive' } }
            : {}),
          ...(filter.status ? { status: filter.status as never } : {}),
          ...(filter.localizacaoId ? { localizacaoId: filter.localizacaoId } : {}),
          ...(filter.responsavelId ? { responsavelId: filter.responsavelId } : {}),
          ...(filter.dataInicio || filter.dataFim
            ? {
                dataAbertura: {
                  ...(filter.dataInicio ? { gte: filter.dataInicio } : {}),
                  ...(filter.dataFim ? { lte: filter.dataFim } : {}),
                },
              }
            : {}),
        },
        select: CONTAGEM_SEL,
      }),
    { cursor: filter.cursor, take: filter.take, orderBy: { dataAbertura: 'desc' } },
  );
  return { items: page.items.map(mapContagem), nextCursor: page.nextCursor };
}

/** KPI (#104): número de contagens do tenant, opcionalmente por estado. */
export async function contar(filter: { status?: FilterContagem['status'] }, ctx: Ctx): Promise<number> {
  return prisma.contagemStock.count({
    where: {
      tenantId: ctx.tenantId,
      ...(filter.status ? { status: filter.status as never } : {}),
    },
  });
}

// ─── obter ────────────────────────────────────────────────────────────────────

export async function obter(id: string, ctx: Ctx): Promise<ContagemDetalhe> {
  const contagem = await prisma.contagemStock.findFirst({
    where: { id, tenantId: ctx.tenantId },
    select: {
      ...CONTAGEM_SEL,
      itens: { select: ITEM_SEL, orderBy: { createdAt: 'asc' } },
    },
  });
  if (!contagem) throw new NotFoundError('Contagem de stock não encontrada');

  const itens = contagem.itens.map(mapItem);
  const totalItens = itens.length;
  const itensPendentes = itens.filter((i) => i.status === 'PENDENTE').length;
  const itensContados = itens.filter((i) => ['CONTADO', 'JUSTIFICADO', 'AJUSTADO'].includes(i.status)).length;
  const itensComDiferenca = itens.filter(
    (i) => i.diferenca !== null && i.diferenca !== '0' && new Prisma.Decimal(i.diferenca).abs().greaterThan(0),
  ).length;

  return {
    ...mapContagem(contagem),
    itens,
    totalItens,
    itensPendentes,
    itensContados,
    itensComDiferenca,
  };
}

// ─── Objecto de serviço (IContagemStockService) ───────────────────────────────

export const contagemStockService: IContagemStockService = {
  abrirContagem,
  registarContagemItem,
  justificar,
  reconciliar,
  concluir,
  cancelar,
  listar,
  contar,
  obter,
};
