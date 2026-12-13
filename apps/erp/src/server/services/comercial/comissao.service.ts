/**
 * ComissaoService — Wave 2 (WS C)
 * Portado de src/services/comissao.service.ts (arquivo mockado com localStorage)
 * para implementação real com Prisma.
 *
 * Lógica de negócio:
 *  - Escalões: substituem o percentualBase quando valor ≥ valorMinimo
 *  - Meta: adicionam percentualBonus ao percentual final
 *  - Categoria: substituem o percentualBase quando categoriaId coincide
 *  - Período: substitui percentualBase se hoje está dentro do intervalo
 *  - Regras ordenadas por prioridade (menor = mais prioritário)
 *  - Se meta mensal atingida (vendas do mês ≥ meta do vendedor), bónus de 10%
 */
import 'server-only';

import { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { paginate } from '@/server/db/paginate';
import { diaCivilMaputo, inicioDoMesCivilMaputo } from '@/lib/periodo-fiscal';
import { registarAuditoriaEmTx } from '@/server/db/auditoria-em-tx';
import { calcularComissaoPura, precisaMetaMensal } from './comissao-calculo';
import { mudarComissoesEmTx } from './comissao-ciclo';
import { comissaoLiquidada } from './comissao-folha.interface';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import { obterCategoria } from '@/server/services/inventario';
import type { Ctx, TxClient } from '@/server/services/types';
import {
  TRANSICOES_COMISSAO,
  transitarComissao,
  type IComissaoService,
  type StatusComissao,
  type RegraComissaoRow,
  type ComissaoRow,
  type ComissaoDetalhe,
  type CalculoComissaoResult,
  type DashboardComissoes,
  type EstatisticasVendedor,
  type RelatorioComissoesPeriodo,
  type PaginatedComissoes,
  type PaginatedRegrasComissao,
} from './comissao.interface';
import type {
  CreateRegraComissaoInput,
  UpdateRegraComissaoInput,
  FilterRegraComissaoInput,
  FilterComissaoInput,
} from '@/lib/validations/vendas';

// ---------------------------------------------------------------------------
// Helpers (Decimal → string, ADR A9)
// ---------------------------------------------------------------------------

function dec(v: Prisma.Decimal | null | undefined): string {
  return v?.toString() ?? '0';
}

// ---------------------------------------------------------------------------
// Tipos Prisma locais
// ---------------------------------------------------------------------------

type PrismaRegra = Awaited<ReturnType<typeof prisma.regraComissao.findFirstOrThrow>>;
type PrismaComissao = Awaited<ReturnType<typeof prisma.comissao.findFirstOrThrow>>;

function mapRegraRow(r: PrismaRegra): RegraComissaoRow {
  return {
    id: r.id,
    tenantId: r.tenantId,
    nome: r.nome,
    tipo: r.tipo as RegraComissaoRow['tipo'],
    vendedorId: r.vendedorId,
    categoriaId: r.categoriaId,
    percentualBase: dec(r.percentualBase),
    percentualBonus: r.percentualBonus ? dec(r.percentualBonus) : null,
    valorMinimo: r.valorMinimo ? dec(r.valorMinimo) : null,
    valorMaximo: r.valorMaximo ? dec(r.valorMaximo) : null,
    quantidadeMinima: r.quantidadeMinima ? dec(r.quantidadeMinima) : null,
    metaPercentual: r.metaPercentual ? dec(r.metaPercentual) : null,
    dataInicio: r.dataInicio,
    dataFim: r.dataFim,
    prioridade: r.prioridade,
    descricao: r.descricao,
    ativa: r.ativa,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function mapComissaoRow(c: PrismaComissao): ComissaoRow {
  return {
    id: c.id,
    tenantId: c.tenantId,
    vendaId: c.vendaId,
    vendedorId: c.vendedorId,
    regraComissaoId: c.regraComissaoId,
    percentualAplicado: dec(c.percentualAplicado),
    valorBase: dec(c.valorBase),
    valorComissao: dec(c.valorComissao),
    regrasAplicadas: c.regrasAplicadas,
    detalhes: c.detalhes,
    status: c.status as StatusComissao,
    pagoEm: c.pagoEm,
    acertoDeId: c.acertoDeId,
    payrollId: c.payrollId,
    transitaFolha: c.transitaFolha,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Implementação
// ---------------------------------------------------------------------------

export class ComissaoService implements IComissaoService {
  // --- Regras ---

  async criarRegra(input: CreateRegraComissaoInput, ctx: Ctx): Promise<RegraComissaoRow> {
    // #869: a categoria vem do cliente — uma de outro tenant (ou inexistente) é 404.
    if (input.categoriaId) await obterCategoria(input.categoriaId, ctx);
    const criada = await prisma.regraComissao.create({
      data: {
        tenantId: ctx.tenantId,
        nome: input.nome,
        tipo: input.tipo,
        vendedorId: input.vendedorId ?? null,
        categoriaId: input.categoriaId ?? null,
        percentualBase: new Prisma.Decimal(input.percentualBase),
        percentualBonus: input.percentualBonus != null
          ? new Prisma.Decimal(input.percentualBonus)
          : null,
        valorMinimo: input.valorMinimo != null ? new Prisma.Decimal(input.valorMinimo) : null,
        valorMaximo: input.valorMaximo != null ? new Prisma.Decimal(input.valorMaximo) : null,
        quantidadeMinima: input.quantidadeMinima != null
          ? new Prisma.Decimal(input.quantidadeMinima)
          : null,
        metaPercentual: input.metaPercentual != null
          ? new Prisma.Decimal(input.metaPercentual)
          : null,
        dataInicio: input.dataInicio ?? null,
        dataFim: input.dataFim ?? null,
        prioridade: input.prioridade,
        descricao: input.descricao,
        ativa: input.ativa,
      },
    });
    return mapRegraRow(criada);
  }

  async atualizarRegra(
    id: string,
    input: UpdateRegraComissaoInput,
    ctx: Ctx,
  ): Promise<RegraComissaoRow> {
    const regra = await prisma.regraComissao.findUnique({ where: { id } });
    if (!regra || regra.tenantId !== ctx.tenantId) {
      throw new NotFoundError(`Regra de comissão ${id} não encontrada`);
    }

    // #861: o schema de edição não conhece o tipo — as regras valem para o estado que fica gravado.
    const minimo = input.valorMinimo !== undefined ? input.valorMinimo : regra.valorMinimo;
    const maximo = input.valorMaximo !== undefined ? input.valorMaximo : regra.valorMaximo;
    if (regra.tipo === 'ESCALONADA' && minimo == null) {
      throw new BusinessRuleError(
        'ESCALONADA_SEM_VALOR_MINIMO',
        'Indique a partir de que valor de venda a regra escalonada se aplica',
      );
    }
    if (minimo != null && maximo != null && new Prisma.Decimal(minimo).gt(new Prisma.Decimal(maximo))) {
      throw new BusinessRuleError('VALOR_MINIMO_ACIMA_DO_MAXIMO', 'Valor mínimo deve ser menor ou igual ao valor máximo');
    }
    // #869: a categoria corrige-se aqui; só tem sentido numa POR_CATEGORIA, e tem de ser do tenant.
    if (input.categoriaId !== undefined) {
      if (regra.tipo !== 'POR_CATEGORIA') {
        throw new BusinessRuleError('CATEGORIA_SO_POR_CATEGORIA', 'Só as regras por categoria têm categoria de produtos');
      }
      await obterCategoria(input.categoriaId, ctx);
    }

    const atualizada = await prisma.regraComissao.update({
      where: { id },
      data: {
        ...(input.nome !== undefined ? { nome: input.nome } : {}),
        ...(input.categoriaId !== undefined ? { categoriaId: input.categoriaId } : {}),
        ...(input.percentualBase !== undefined
          ? { percentualBase: new Prisma.Decimal(input.percentualBase) }
          : {}),
        ...(input.percentualBonus !== undefined
          ? { percentualBonus: input.percentualBonus != null ? new Prisma.Decimal(input.percentualBonus) : null }
          : {}),
        ...(input.valorMinimo !== undefined
          ? { valorMinimo: input.valorMinimo != null ? new Prisma.Decimal(input.valorMinimo) : null }
          : {}),
        ...(input.valorMaximo !== undefined
          ? { valorMaximo: input.valorMaximo != null ? new Prisma.Decimal(input.valorMaximo) : null }
          : {}),
        ...(input.quantidadeMinima !== undefined
          ? { quantidadeMinima: input.quantidadeMinima != null ? new Prisma.Decimal(input.quantidadeMinima) : null }
          : {}),
        ...(input.metaPercentual !== undefined
          ? { metaPercentual: input.metaPercentual != null ? new Prisma.Decimal(input.metaPercentual) : null }
          : {}),
        ...(input.dataInicio !== undefined ? { dataInicio: input.dataInicio } : {}),
        ...(input.dataFim !== undefined ? { dataFim: input.dataFim } : {}),
        ...(input.prioridade !== undefined ? { prioridade: input.prioridade } : {}),
        ...(input.descricao !== undefined ? { descricao: input.descricao } : {}),
        ...(input.ativa !== undefined ? { ativa: input.ativa } : {}),
      },
    });
    return mapRegraRow(atualizada);
  }

  async ativarDesativarRegra(id: string, ativa: boolean, ctx: Ctx): Promise<RegraComissaoRow> {
    const regra = await prisma.regraComissao.findUnique({ where: { id } });
    if (!regra || regra.tenantId !== ctx.tenantId) {
      throw new NotFoundError(`Regra de comissão ${id} não encontrada`);
    }
    // #861: activar uma ESCALONADA sem mínimo seria uma regra que nunca se aplica.
    if (ativa && regra.tipo === 'ESCALONADA' && regra.valorMinimo == null) {
      throw new BusinessRuleError(
        'ESCALONADA_SEM_VALOR_MINIMO',
        'Indique a partir de que valor de venda a regra escalonada se aplica antes de a activar',
      );
    }
    const atualizada = await prisma.regraComissao.update({ where: { id }, data: { ativa } });
    return mapRegraRow(atualizada);
  }

  async buscarRegra(id: string, ctx: Ctx): Promise<RegraComissaoRow> {
    const regra = await prisma.regraComissao.findUnique({ where: { id } });
    if (!regra || regra.tenantId !== ctx.tenantId) {
      throw new NotFoundError(`Regra de comissão ${id} não encontrada`);
    }
    return mapRegraRow(regra);
  }

  async listarRegras(
    filtro: FilterRegraComissaoInput,
    ctx: Ctx,
  ): Promise<PaginatedRegrasComissao> {
    const page = await paginate(
      (args) =>
        prisma.regraComissao.findMany({
          ...args,
          where: {
            ...(filtro.tipo ? { tipo: filtro.tipo } : {}),
            ...(filtro.vendedorId ? { vendedorId: filtro.vendedorId } : {}),
            ...(filtro.ativa !== undefined ? { ativa: filtro.ativa } : {}),
          },
        }) as Promise<{ id: string }[]>,
      { cursor: filtro.cursor, take: filtro.take, orderBy: { prioridade: 'asc' } },
    );

    return {
      items: (page.items as unknown as PrismaRegra[]).map(mapRegraRow),
      nextCursor: page.nextCursor,
    };
  }

  // --- Cálculo ---

  async calcularComissao(
    vendedorId: string,
    vendaId: string,
    valorVenda: string,
    itens?: Array<{ categoriaId: string; valor: string }>,
    ctx?: Ctx,
    tx: TxClient = prisma,
  ): Promise<CalculoComissaoResult> {
    const valor = new Prisma.Decimal(valorVenda);
    const tenantId = ctx?.tenantId;

    // Buscar regras ativas, ordenadas por prioridade
    const regras = await tx.regraComissao.findMany({
      where: {
        ...(tenantId ? { tenantId } : {}),
        ativa: true,
        OR: [{ vendedorId }, { vendedorId: null }],
      },
      orderBy: { prioridade: 'asc' },
    });

    // Meta mensal só se alguma regra POR_META a pode usar (antes era lida dentro do ciclo).
    const metaMensalAtingida = precisaMetaMensal(regras)
      ? await this._calcularMetaMensal(vendedorId, tenantId, tx)
      : 0;

    // Vigência por dia civil de Maputo (#352): cobre também as regras gravadas à
    // meia-noite UTC pelo schema antigo, sem migração.
    const hoje = diaCivilMaputo(new Date());

    const { percentualFinal, valorComissao, regrasAplicadas, detalhes } = calcularComissaoPura(
      vendedorId,
      valor,
      regras,
      itens,
      metaMensalAtingida,
      hoje,
    );

    return {
      vendedorId,
      vendaId,
      valorBase: valorVenda,
      percentualAplicado: percentualFinal.toString(),
      valorComissao: valorComissao.toString(),
      regrasAplicadas,
      detalhes: detalhes.join('\n'),
    };
  }

  async simularComissao(
    vendedorId: string,
    valorVenda: string,
    categoriaId?: string,
    ctx?: Ctx,
  ): Promise<Pick<CalculoComissaoResult, 'percentualAplicado' | 'valorComissao' | 'regrasAplicadas' | 'detalhes'>> {
    const calc = await this.calcularComissao(
      vendedorId,
      '__simulacao__',
      valorVenda,
      categoriaId ? [{ categoriaId, valor: valorVenda }] : undefined,
      ctx,
    );
    return {
      percentualAplicado: calc.percentualAplicado,
      valorComissao: calc.valorComissao,
      regrasAplicadas: calc.regrasAplicadas,
      detalhes: calc.detalhes,
    };
  }

  async registarComissao(
    tx: TxClient,
    calculo: CalculoComissaoResult,
    ctx: Ctx,
  ): Promise<ComissaoRow> {
    const criada = await tx.comissao.create({
      data: {
        tenantId: ctx.tenantId,
        vendaId: calculo.vendaId,
        vendedorId: calculo.vendedorId,
        regraComissaoId: null,
        percentualAplicado: new Prisma.Decimal(calculo.percentualAplicado),
        valorBase: new Prisma.Decimal(calculo.valorBase),
        valorComissao: new Prisma.Decimal(calculo.valorComissao),
        regrasAplicadas: calculo.regrasAplicadas,
        detalhes: calculo.detalhes,
        status: 'PENDENTE',
      },
    });
    await registarAuditoriaEmTx(
      tx,
      { entidade: 'Comissao', entidadeId: criada.id, accao: 'CREATE', operacao: 'REGISTAR', depois: criada },
      ctx,
    );

    return mapComissaoRow(criada);
  }

  // --- Gestão ---

  async listar(filtro: FilterComissaoInput, ctx: Ctx): Promise<PaginatedComissoes> {
    const page = await paginate(
      (args) =>
        prisma.comissao.findMany({
          ...args,
          where: {
            ...(filtro.vendedorId ? { vendedorId: filtro.vendedorId } : {}),
            ...(filtro.status ? { status: filtro.status } : {}),
            ...(filtro.dataInicio || filtro.dataFim
              ? {
                  createdAt: {
                    ...(filtro.dataInicio ? { gte: filtro.dataInicio } : {}),
                    ...(filtro.dataFim ? { lte: filtro.dataFim } : {}),
                  },
                }
              : {}),
          },
        }) as Promise<{ id: string }[]>,
      { cursor: filtro.cursor, take: filtro.take, orderBy: { [filtro.orderBy]: filtro.order } as Prisma.ComissaoOrderByWithRelationInput },
    );

    return {
      items: (page.items as unknown as PrismaComissao[]).map(mapComissaoRow),
      nextCursor: page.nextCursor,
    };
  }

  async obter(id: string, ctx: Ctx): Promise<ComissaoDetalhe> {
    const comissao = await prisma.comissao.findFirst({
      where: { id, tenantId: ctx.tenantId },
      include: {
        acertoDe: { select: { status: true, payrollId: true } },
        acertos: { where: { status: { not: 'CANCELADA' } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
    if (!comissao) throw new NotFoundError(`Comissão ${id} não encontrada`);
    return {
      ...mapComissaoRow(comissao),
      acertos: comissao.acertos.map(mapComissaoRow),
      valorEfectivo: dec(comissao.acertos.reduce((s, a) => s.plus(a.valorComissao), comissao.valorComissao)),
      segueOriginal: comissao.acertoDe !== null && !comissaoLiquidada(comissao.acertoDe),
      cancelavel:
        TRANSICOES_COMISSAO[comissao.status].includes('CANCELADA') &&
        !comissao.payrollId &&
        !comissao.acertoDeId &&
        !comissao.acertos.some(comissaoLiquidada),
    };
  }

  async aprovar(id: string, ctx: Ctx): Promise<ComissaoRow> {
    return this._transitar(id, 'APROVADA', { status: 'APROVADA' }, 'APROVAR', ctx);
  }

  async marcarPaga(id: string, ctx: Ctx): Promise<ComissaoRow> {
    return this._transitar(id, 'PAGA', { status: 'PAGA', pagoEm: new Date() }, 'PAGAR', ctx);
  }

  async cancelar(id: string, motivo: string, ctx: Ctx): Promise<ComissaoRow> {
    return this._transitar(id, 'CANCELADA', { status: 'CANCELADA', detalhes: motivo }, 'CANCELAR', ctx);
  }

  /**
   * Transição sob tranca (#131, #751). A tranca é a da comissão ORIGINAL, a mesma que a anulação, a
   * devolução e a folha tomam: serializa-a com os acertos. O estado que decide é o lido depois dela.
   * Os acertos por liquidar mudam com a original, senão aprovava-se a comissão sem o abate.
   */
  private async _transitar(
    id: string,
    alvo: StatusComissao,
    data: { status: StatusComissao; pagoEm?: Date; detalhes?: string },
    operacao: string,
    ctx: Ctx,
  ): Promise<ComissaoRow> {
    const { tenantId } = ctx;
    return prisma.$transaction(async (tx) => {
      const lida = await tx.comissao.findFirst({ where: { id, tenantId }, select: { acertoDeId: true } });
      if (!lida) throw new NotFoundError(`Comissão ${id} não encontrada`);
      const originalId = lida.acertoDeId ?? id;
      await tx.$queryRaw`SELECT id FROM "Comissao" WHERE id = ${originalId} AND "tenantId" = ${tenantId} FOR UPDATE`;
      const familia = await tx.comissao.findMany({
        where: { tenantId, OR: [{ id: originalId }, { acertoDeId: originalId }] },
      });
      const comissao = familia.find((c) => c.id === id);
      const original = familia.find((c) => c.id === originalId);
      if (!comissao || !original) throw new NotFoundError(`Comissão ${id} não encontrada`);

      transitarComissao(comissao.status, alvo);
      if (comissao.payrollId) {
        throw new BusinessRuleError(
          'COMISSAO_EM_FOLHA',
          'Esta comissão já está numa folha de salários processada: é paga com a folha. Para a retirar, cancele a folha.',
        );
      }
      const acertos = familia.filter((c) => c.acertoDeId);
      if (comissao.acertoDeId) {
        if (!comissaoLiquidada(original)) {
          throw new BusinessRuleError(
            'ACERTO_SEGUE_COMISSAO',
            'Este acerto avança com a comissão que corrige: aprove, pague ou cancele a comissão original.',
          );
        }
        if (alvo === 'CANCELADA') {
          throw new BusinessRuleError(
            'ACERTO_NAO_CANCELAVEL',
            'Um acerto resulta da anulação, devolução ou nota de crédito da venda e não se cancela.',
          );
        }
      } else if (alvo === 'CANCELADA' && acertos.some(comissaoLiquidada)) {
        throw new BusinessRuleError(
          'COMISSAO_COM_ACERTO_LIQUIDADO',
          'Esta comissão tem um acerto já descontado ao vendedor: cancelá-la tirava-lhe o valor duas vezes.',
        );
      }

      const aMudar = comissao.acertoDeId
        ? [comissao]
        : [comissao, ...acertos.filter((a) => a.status === comissao.status && !a.payrollId)];
      await mudarComissoesEmTx(tx, aMudar, data, operacao, ctx);
      return mapComissaoRow(await tx.comissao.findFirstOrThrow({ where: { id, tenantId } }));
    });
  }

  // --- Relatórios ---

  async dashboard(vendedorId: string | undefined, ctx: Ctx): Promise<DashboardComissoes> {
    // #815: o mês é o civil de Maputo — o servidor corre em UTC.
    const inicioMes = inicioDoMesCivilMaputo();

    const [totMes, totPendente, totAprovado, totPago, numVendas] = await Promise.all([
      prisma.comissao.aggregate({
        where: {
          ...(vendedorId ? { vendedorId } : {}),
          createdAt: { gte: inicioMes },
          status: { not: 'CANCELADA' },
        },
        _sum: { valorComissao: true },
      }),
      prisma.comissao.aggregate({
        where: {
          ...(vendedorId ? { vendedorId } : {}),
          status: 'PENDENTE',
        },
        _sum: { valorComissao: true },
      }),
      prisma.comissao.aggregate({
        where: {
          ...(vendedorId ? { vendedorId } : {}),
          status: 'APROVADA',
        },
        _sum: { valorComissao: true },
      }),
      prisma.comissao.aggregate({
        where: {
          ...(vendedorId ? { vendedorId } : {}),
          status: 'PAGA',
        },
        _sum: { valorComissao: true },
      }),
      prisma.comissao.count({
        where: {
          ...(vendedorId ? { vendedorId } : {}),
          createdAt: { gte: inicioMes },
          status: { not: 'CANCELADA' },
          acertoDeId: null, // um acerto não é uma venda
        },
      }),
    ]);

    const meta = vendedorId
      ? await this._calcularMetaMensal(vendedorId, ctx.tenantId)
      : 0;

    return {
      totalMes: dec(totMes._sum.valorComissao),
      totalPendente: dec(totPendente._sum.valorComissao),
      totalAprovado: dec(totAprovado._sum.valorComissao),
      totalPago: dec(totPago._sum.valorComissao),
      percentualMeta: meta,
      ranking: 1, // simplificado — implementação completa na Wave 3
      numeroVendas: numVendas,
    };
  }

  async estatisticasVendedor(
    vendedorId: string,
    periodo?: { inicio: Date; fim: Date },
    ctx?: Ctx,
  ): Promise<EstatisticasVendedor> {
    const where = {
      vendedorId,
      ...(ctx?.tenantId ? { tenantId: ctx.tenantId } : {}),
      ...(periodo
        ? { createdAt: { gte: periodo.inicio, lte: periodo.fim } }
        : {}),
      status: { not: 'CANCELADA' } as { not: StatusComissao },
    };

    const [totalAgg, count] = await Promise.all([
      prisma.comissao.aggregate({
        where,
        _sum: { valorBase: true, valorComissao: true },
      }),
      // Um acerto abate valor à venda, mas não é mais uma venda.
      prisma.comissao.count({ where: { ...where, acertoDeId: null } }),
    ]);

    const totalVendas = new Prisma.Decimal(dec(totalAgg._sum.valorBase));
    const totalComissoes = new Prisma.Decimal(dec(totalAgg._sum.valorComissao));
    const ticketMedio = count > 0 ? totalVendas.div(count) : new Prisma.Decimal(0);
    const meta = await this._calcularMetaMensal(vendedorId, ctx?.tenantId);

    return {
      vendedorId,
      totalVendas: totalVendas.toString(),
      totalComissoes: totalComissoes.toString(),
      numeroVendas: count,
      ticketMedio: ticketMedio.toString(),
      metaAtingida: meta,
      ranking: 1,
    };
  }

  async relatorioPeriodo(
    periodo: { inicio: Date; fim: Date },
    vendedorId?: string,
    ctx?: Ctx,
  ): Promise<RelatorioComissoesPeriodo> {
    const where = {
      ...(ctx?.tenantId ? { tenantId: ctx.tenantId } : {}),
      ...(vendedorId ? { vendedorId } : {}),
      createdAt: { gte: periodo.inicio, lte: periodo.fim },
      status: { not: 'CANCELADA' } as { not: StatusComissao },
    };

    const [total, pago, pendente, porVendedor] = await Promise.all([
      prisma.comissao.aggregate({ where, _sum: { valorComissao: true } }),
      prisma.comissao.aggregate({
        where: { ...where, status: 'PAGA' },
        _sum: { valorComissao: true },
      }),
      prisma.comissao.aggregate({
        where: { ...where, status: 'PENDENTE' },
        _sum: { valorComissao: true },
      }),
      prisma.comissao.groupBy({
        by: ['vendedorId'],
        where,
        _sum: { valorComissao: true },
      }),
    ]);

    const porVendedorPago = await prisma.comissao.groupBy({
      by: ['vendedorId'],
      where: { ...where, status: 'PAGA' },
      _sum: { valorComissao: true },
    });
    // Sem os acertos: abatem valor, não são vendas.
    const vendasPorVendedor = await prisma.comissao.groupBy({
      by: ['vendedorId'],
      where: { ...where, acertoDeId: null },
      _count: { vendaId: true },
    });
    const vendasMap = new Map(vendasPorVendedor.map((v) => [v.vendedorId, v._count.vendaId]));

    const pagoMap = new Map(porVendedorPago.map((p) => [p.vendedorId, dec(p._sum.valorComissao)]));

    return {
      dataInicio: periodo.inicio,
      dataFim: periodo.fim,
      vendedorId,
      totalComissoes: dec(total._sum.valorComissao),
      totalPago: dec(pago._sum.valorComissao),
      totalPendente: dec(pendente._sum.valorComissao),
      porVendedor: porVendedor.map((pv) => ({
        vendedorId: pv.vendedorId,
        totalComissoes: dec(pv._sum.valorComissao),
        totalPago: pagoMap.get(pv.vendedorId) ?? '0',
        totalPendente: new Prisma.Decimal(dec(pv._sum.valorComissao))
          .minus(new Prisma.Decimal(pagoMap.get(pv.vendedorId) ?? '0'))
          .toString(),
        numeroVendas: vendasMap.get(pv.vendedorId) ?? 0,
      })),
    };
  }

  // ---------------------------------------------------------------------------
  // Helpers privados
  // ---------------------------------------------------------------------------

  /** Vendas do mês líquidas: os acertos (#751) têm `valorBase` negativo, logo uma troca não conta duas vezes. */
  private async _calcularMetaMensal(
    vendedorId: string,
    tenantId?: string,
    tx: TxClient = prisma,
  ): Promise<number> {
    // #815: o mês é o civil de Maputo — o servidor corre em UTC.
    const inicioMes = inicioDoMesCivilMaputo();

    const totalMes = await tx.comissao.aggregate({
      where: {
        vendedorId,
        ...(tenantId ? { tenantId } : {}),
        createdAt: { gte: inicioMes },
        status: { not: 'CANCELADA' },
      },
      _sum: { valorBase: true },
    });

    const totalVendas = new Prisma.Decimal(dec(totalMes._sum.valorBase));

    // Meta padrão 100.000 MZN/mês — na Wave 3, buscar de config do tenant/user
    const META_PADRAO = new Prisma.Decimal(100000);
    if (META_PADRAO.isZero()) return 0;

    return totalVendas.div(META_PADRAO).mul(100).toNumber();
  }
}

export const comissaoService = new ComissaoService();

// Re-export state machine for tests
export { TRANSICOES_COMISSAO, transitarComissao };
