/**
 * Implementação do serviço de Serviços — WS B (Wave 2)
 */
import 'server-only';

import { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import { paginate } from '@/server/db/paginate';
import { comCodigoUnico } from './codigo-unico';
import { arredondarLinha } from '@/lib/vendas-totais';
import type {
  IServicoService,
  CategoriaServicoDto,
  ServicoResumo,
  ServicoDetalhe,
  TecnicoServicoDto,
  AgendamentoResumo,
  AgendamentoDetalhe,
  AvaliacaoServicoDto,
  ContratoServicoDto,
  StatusAgendamento,
  KpisServicos,
  KpisContratos,
} from './servico.service.interface';
import type { ContagemPorStatus } from './compras.service.interface';
import { TRANSICOES_AGENDAMENTO } from './servico.service.interface';
import { inicioDoDiaCivilMaputo } from '@/lib/periodo-fiscal';
import type {
  CreateCategoriaServicoInput,
  CreateServicoInput,
  UpdateServicoInput,
  FilterServicoInput,
  CreateTecnicoServicoInput,
  CreateAgendamentoServicoInput,
  FilterAgendamentoServicoInput,
  CreateAvaliacaoServicoInput,
  CreateContratoServicoInput,
} from '@/lib/validations/servicos';
import type { Ctx } from '@/server/services/types';
import type { z } from 'zod';
import type {
  UpdateCategoriaServicoSchema,
  UpdateTecnicoServicoSchema,
  FilterTecnicoServicoSchema,
  UpdateAgendamentoServicoSchema,
  UpdateContratoServicoSchema,
  FilterContratoServicoSchema,
} from '@/lib/validations/servicos';

const db = prisma;

// ---------------------------------------------------------------------------
// Construtores de `where` — partilhados pelas listagens e pelos KPIs (#705).
// ---------------------------------------------------------------------------

type CriteriosServico = Partial<
  Pick<FilterServicoInput, 'ativo' | 'disponivel' | 'categoriaServicoId' | 'tipoServico' | 'termo'>
>;

function whereServicos(
  { ativo, disponivel, categoriaServicoId, tipoServico, termo }: CriteriosServico,
  ctx: Ctx,
): Prisma.ServicoWhereInput {
  return {
    tenantId: ctx.tenantId,
    ...(typeof ativo === 'boolean' ? { ativo } : {}),
    ...(typeof disponivel === 'boolean' ? { disponivel } : {}),
    ...(categoriaServicoId ? { categoriaServicoId } : {}),
    ...(tipoServico ? { tipoServico } : {}),
    ...(termo ? {
      OR: [
        { nome: { contains: termo, mode: 'insensitive' } },
        { codigo: { contains: termo, mode: 'insensitive' } },
        { descricao: { contains: termo, mode: 'insensitive' } },
      ],
    } : {}),
  };
}

type CriteriosAgendamento = Partial<Pick<FilterAgendamentoServicoInput, 'status' | 'servicoId' | 'termo'>>;

function whereAgendamentos(
  { status, servicoId, termo }: CriteriosAgendamento,
  ctx: Ctx,
): Prisma.AgendamentoServicoWhereInput {
  return {
    tenantId: ctx.tenantId,
    ...(status ? { status } : {}),
    ...(servicoId ? { servicoId } : {}),
    ...(termo
      ? {
          OR: [
            { codigo: { contains: termo, mode: 'insensitive' } },
            { clienteNome: { contains: termo, mode: 'insensitive' } },
            { servico: { nome: { contains: termo, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };
}

type CriteriosContrato = Partial<Pick<z.infer<typeof FilterContratoServicoSchema>, 'status' | 'expirandoEm'>>;

/**
 * `where` dos contratos. `expirandoEm` (dias) é o predicado de `contratosAExpirar`: contrato
 * ATIVO com `dataFim` até ao fim do dia civil de Maputo de hoje + N dias — inclui, de propósito,
 * os que já passaram a data e continuam ATIVO (o ecrã chama-lhes «a expirar ou expirados», #799).
 */
function whereContratos({ status, expirandoEm }: CriteriosContrato, ctx: Ctx): Prisma.ContratoServicoWhereInput {
  return {
    tenantId: ctx.tenantId,
    ...(status ? { status } : {}),
    ...(typeof expirandoEm === 'number'
      ? { status: 'ATIVO', dataFim: { lt: new Date(inicioDoDiaCivilMaputo().getTime() + (expirandoEm + 1) * 86_400_000) } }
      : {}),
  };
}

function transitarAgendamento(atual: StatusAgendamento, alvo: StatusAgendamento): void {
  const permitidos = TRANSICOES_AGENDAMENTO[atual] ?? [];
  if (!permitidos.includes(alvo)) {
    throw new BusinessRuleError(
      'TRANSICAO_INVALIDA',
      `Transição inválida de Agendamento: ${atual} → ${alvo}`,
    );
  }
}

async function gerarCodigoAgendamento(ctx: Ctx): Promise<string> {
  const count = await db.agendamentoServico.count({ where: { tenantId: ctx.tenantId } });
  return `AGD-${String(count + 1).padStart(5, '0')}`;
}

function toCategoriaDto(c: any): CategoriaServicoDto {
  return {
    id: c.id, nome: c.nome, descricao: c.descricao ?? null,
    cor: c.cor ?? '#6B7280', icone: c.icone ?? null, ativo: c.ativo,
    ordem: c.ordem ?? null, totalServicos: c._count?.servicos ?? 0,
  };
}

function toServicoResumo(s: any): ServicoResumo {
  const preco = Number(s.preco ?? 0);
  const taxaIva = Number(s.taxaIva ?? 0.16);
  return {
    id: s.id, codigo: s.codigo, nome: s.nome,
    categoriaServicoId: s.categoriaServicoId ?? null,
    categoriaNome: s.categoriaServico?.nome ?? null,
    tipoServico: s.tipoServico, preco, taxaIva,
    // #617: em Decimal, pela função de arredondamento da linha (uma unidade).
    precoComIva: arredondarLinha(preco, taxaIva).total.toNumber(),
    disponivel: s.disponivel, ativo: s.ativo,
    avaliacaoMedia: s.avaliacaoMedia ? Number(s.avaliacaoMedia) : null,
    totalVendas: s.totalVendas ?? 0,
  };
}

function toServicoDetalhe(s: any): ServicoDetalhe {
  return {
    ...toServicoResumo(s),
    descricao: s.descricao ?? null, subcategoria: s.subcategoria ?? null,
    precoMinimo: s.precoMinimo ? Number(s.precoMinimo) : null,
    precoMaximo: s.precoMaximo ? Number(s.precoMaximo) : null,
    duracaoEstimada: s.duracaoEstimada ?? 60,
    unidadeMedida: s.unidadeMedida ?? 'hora',
    incluiMaterial: s.incluiMaterial ?? false,
    materialIncluido: s.materialIncluido ?? null,
    requerAgendamento: s.requerAgendamento ?? true,
    requerTecnico: s.requerTecnico ?? false,
    nivelTecnicoRequerido: s.nivelTecnicoRequerido ?? null,
    diasDisponibilidade: s.diasDisponibilidade ?? [],
    horaInicio: s.horaInicio ?? null, horaFim: s.horaFim ?? null,
    imagem: s.imagem ?? null, observacoes: s.observacoes ?? null,
    faturamentoTotal: Number(s.faturamentoTotal ?? 0),
    ultimaVenda: s.ultimaVenda ?? null,
    numeroAvaliacoes: s.numeroAvaliacoes ?? 0,
  };
}

function toAgendamentoResumo(a: any): AgendamentoResumo {
  return {
    id: a.id, codigo: a.codigo,
    servicoId: a.servicoId, servicoNome: a.servico?.nome ?? a.servicoId,
    clienteId: a.clienteId, clienteNome: a.clienteNome,
    tecnicoId: a.tecnicoServicoId ?? null, tecnicoNome: a.tecnicoNome ?? null,
    dataAgendamento: a.dataAgendamento,
    horaInicio: a.horaInicio, horaFim: a.horaFim,
    status: a.status, total: Number(a.total ?? 0),
  };
}

function toAgendamentoDetalhe(a: any): AgendamentoDetalhe {
  return {
    ...toAgendamentoResumo(a),
    clienteEmail: a.clienteEmail ?? '', clienteTelefone: a.clienteTelefone ?? '',
    duracaoEstimada: a.duracaoEstimada ?? 60,
    local: a.local ?? '', endereco: a.endereco ?? '',
    cidade: a.cidade ?? '', provincia: a.provincia ?? '',
    precoServico: Number(a.precoServico ?? 0),
    desconto: a.desconto ? Number(a.desconto) : null,
    taxaIva: Number(a.taxaIva ?? 0.16),
    observacoes: a.observacoes ?? null, notasConclusao: a.notasConclusao ?? null,
  };
}

export const servicoService: IServicoService = {
  // ---- Categorias ----

  async criarCategoria(input: CreateCategoriaServicoInput, ctx: Ctx) {
    const cat = await db.categoriaServico.create({
      data: { ...input, tenantId: ctx.tenantId },
    });
    return toCategoriaDto(cat);
  },

  async listarCategorias(ctx: Ctx) {
    const cats = await db.categoriaServico.findMany({
      where: { tenantId: ctx.tenantId },
      include: { _count: { select: { servicos: true } } },
      orderBy: [{ ordem: 'asc' }, { nome: 'asc' }],
    });
    return cats.map(toCategoriaDto);
  },

  async obterCategoria(id: string, ctx: Ctx) {
    const cat = await db.categoriaServico.findUnique({
      where: { id },
      include: { _count: { select: { servicos: true } } },
    });
    if (!cat || cat.tenantId !== ctx.tenantId) throw new NotFoundError('Categoria não encontrada');
    return toCategoriaDto(cat);
  },

  async actualizarCategoria(id: string, input: z.infer<typeof UpdateCategoriaServicoSchema>, ctx: Ctx) {
    const cat = await db.categoriaServico.findUnique({ where: { id } });
    if (!cat || cat.tenantId !== ctx.tenantId) throw new NotFoundError('Categoria não encontrada');
    const updated = await db.categoriaServico.update({ where: { id }, data: input });
    return toCategoriaDto(updated);
  },

  // ---- Serviços ----

  async criarServico(input: CreateServicoInput, ctx: Ctx) {
    // #116: o código é o do formulário (o schema exige-o), nunca um SRV- automático.
    const s = await comCodigoUnico('um serviço', input.codigo, () =>
      db.servico.create({
        data: { tenantId: ctx.tenantId, ...input, totalVendas: 0, faturamentoTotal: 0, numeroAvaliacoes: 0 },
        include: { categoriaServico: { select: { nome: true } } },
      }),
    );
    return toServicoDetalhe(s);
  },

  async actualizarServico(id: string, input: UpdateServicoInput, ctx: Ctx) {
    const s = await db.servico.findUnique({ where: { id } });
    if (!s || s.tenantId !== ctx.tenantId) throw new NotFoundError('Serviço não encontrado');
    const updated = await db.servico.update({
      where: { id }, data: input,
      include: { categoriaServico: { select: { nome: true } } },
    });
    return toServicoDetalhe(updated);
  },

  async obterServico(id: string, ctx: Ctx) {
    const s = await db.servico.findUnique({
      where: { id },
      include: { categoriaServico: { select: { nome: true } } },
    });
    if (!s || s.tenantId !== ctx.tenantId) throw new NotFoundError('Serviço não encontrado');
    return toServicoDetalhe(s);
  },

  async listarServicos(filtros: FilterServicoInput, ctx: Ctx) {
    const {
      ativo, disponivel, categoriaServicoId, tipoServico, termo,
      orderBy = 'nome', orderDir = 'asc', cursor, take = 25,
    } = filtros as any;
    const where = whereServicos({ ativo, disponivel, categoriaServicoId, tipoServico, termo }, ctx);
    return paginate(
      (a) => db.servico.findMany({
        ...a, where,
        include: { categoriaServico: { select: { nome: true } } },
      }),
      // `id` desempata: o cursor precisa de uma ordem estável.
      { cursor, take, orderBy: [{ [orderBy]: orderDir }, { id: 'asc' }] },
    ).then((p: any) => ({ items: p.items.map(toServicoResumo), nextCursor: p.nextCursor }));
  },

  async kpisServicos(ctx: Ctx): Promise<KpisServicos> {
    const [agregado, ativos, disponiveis] = await Promise.all([
      db.servico.aggregate({
        where: whereServicos({}, ctx),
        _count: { _all: true },
        _sum: { totalVendas: true },
      }),
      db.servico.count({ where: whereServicos({ ativo: true }, ctx) }),
      db.servico.count({ where: whereServicos({ disponivel: true }, ctx) }),
    ]);
    return {
      total: agregado._count._all,
      ativos,
      disponiveis,
      totalVendas: agregado._sum.totalVendas ?? 0,
    };
  },

  async arquivarServico(id: string, ctx: Ctx) {
    const s = await db.servico.findUnique({ where: { id } });
    if (!s || s.tenantId !== ctx.tenantId) throw new NotFoundError('Serviço não encontrado');
    await db.servico.update({ where: { id }, data: { ativo: false, disponivel: false } });
  },

  // ---- Técnicos ----

  async criarTecnico(input: CreateTecnicoServicoInput, ctx: Ctx) {
    const t = await db.tecnicoServico.create({ data: { ...input, tenantId: ctx.tenantId, agendamentosAtivos: 0 } });
    return toTecnicoDto(t);
  },

  async actualizarTecnico(id: string, input: z.infer<typeof UpdateTecnicoServicoSchema>, ctx: Ctx) {
    const t = await db.tecnicoServico.findUnique({ where: { id } });
    if (!t || t.tenantId !== ctx.tenantId) throw new NotFoundError('Técnico não encontrado');
    const updated = await db.tecnicoServico.update({ where: { id }, data: input });
    return toTecnicoDto(updated);
  },

  async listarTecnicos(filtros: z.infer<typeof FilterTecnicoServicoSchema>, ctx: Ctx) {
    const { disponivel, cursor, take = 25 } = filtros as any;
    const where: any = {
      tenantId: ctx.tenantId,
      ...(typeof disponivel === 'boolean' ? { disponivel } : {}),
    };
    return paginate(
      (a) => db.tecnicoServico.findMany({ ...a, where }),
      { cursor, take, orderBy: { nome: 'asc' } },
    ).then((p: any) => ({ items: p.items.map(toTecnicoDto), nextCursor: p.nextCursor }));
  },

  async tecnicosDisponiveis(dataAgendamento: Date, horaInicio: string, horaFim: string, ctx: Ctx) {
    // Simplificado para Wave 2: retorna técnicos disponíveis sem verificar conflitos
    // Wave 3: verificar AgendamentoServico no mesmo horário
    const tecnicos = await db.tecnicoServico.findMany({
      where: { tenantId: ctx.tenantId, disponivel: true },
    });
    return tecnicos.map(toTecnicoDto);
  },

  // ---- Agendamentos ----

  async criarAgendamento(input: CreateAgendamentoServicoInput, ctx: Ctx) {
    const codigo = await gerarCodigoAgendamento(ctx);
    const servico = await db.servico.findUnique({ where: { id: input.servicoId }, select: { tenantId: true } });
    if (!servico || servico.tenantId !== ctx.tenantId) throw new NotFoundError('Serviço não encontrado');
    // #116: preço e IVA são os do formulário (que os pré-preenche a partir do catálogo e deixa
    // alterar), não os do catálogo relidos aqui.
    const total = new Prisma.Decimal(input.precoServico)
      .minus(input.desconto ?? 0)
      .times(new Prisma.Decimal(1).plus(input.taxaIva))
      .toDecimalPlaces(2);

    const a = await db.agendamentoServico.create({
      data: {
        ...input, codigo, total,
        tenantId: ctx.tenantId,
      },
      include: { servico: { select: { nome: true } } },
    });
    return toAgendamentoDetalhe(a);
  },

  async actualizarAgendamento(id: string, input: z.infer<typeof UpdateAgendamentoServicoSchema>, ctx: Ctx) {
    const a = await db.agendamentoServico.findUnique({ where: { id } });
    if (!a || a.tenantId !== ctx.tenantId) throw new NotFoundError('Agendamento não encontrado');
    const updated = await db.agendamentoServico.update({ where: { id }, data: input });
    return toAgendamentoDetalhe(updated);
  },

  async obterAgendamento(id: string, ctx: Ctx) {
    const a = await db.agendamentoServico.findUnique({
      where: { id },
      include: { servico: { select: { nome: true } } },
    });
    if (!a || a.tenantId !== ctx.tenantId) throw new NotFoundError('Agendamento não encontrado');
    return toAgendamentoDetalhe(a);
  },

  async listarAgendamentos(filtros: FilterAgendamentoServicoInput, ctx: Ctx) {
    const { status, servicoId, termo, cursor, take = 25 } = filtros as any;
    const where = whereAgendamentos({ status, servicoId, termo }, ctx);
    return paginate(
      (a) => db.agendamentoServico.findMany({
        ...a, where,
        include: { servico: { select: { nome: true } } },
      }),
      { cursor, take, orderBy: { dataAgendamento: 'asc' } },
    ).then((p: any) => ({ items: p.items.map(toAgendamentoResumo), nextCursor: p.nextCursor }));
  },

  async contarAgendamentosPorStatus(ctx: Ctx): Promise<ContagemPorStatus<StatusAgendamento>> {
    const grupos = await db.agendamentoServico.groupBy({
      by: ['status'],
      where: whereAgendamentos({}, ctx),
      _count: { _all: true },
    });
    const porStatus: Partial<Record<StatusAgendamento, number>> = {};
    let total = 0;
    for (const g of grupos) {
      porStatus[g.status as StatusAgendamento] = g._count._all;
      total += g._count._all;
    }
    return { total, porStatus };
  },

  async transitarAgendamento(id: string, novoStatus: StatusAgendamento, notasConclusao: string | undefined, ctx: Ctx) {
    const a = await db.agendamentoServico.findUnique({ where: { id } });
    if (!a || a.tenantId !== ctx.tenantId) throw new NotFoundError('Agendamento não encontrado');
    transitarAgendamento(a.status as StatusAgendamento, novoStatus);
    const updated = await db.agendamentoServico.update({
      where: { id },
      data: { status: novoStatus, ...(notasConclusao ? { notasConclusao } : {}) },
      include: { servico: { select: { nome: true } } },
    });
    return toAgendamentoDetalhe(updated);
  },

  // ---- Avaliações ----

  async registarAvaliacao(input: CreateAvaliacaoServicoInput, ctx: Ctx) {
    const ag = await db.agendamentoServico.findUnique({ where: { id: input.agendamentoServicoId } });
    if (!ag || ag.tenantId !== ctx.tenantId) throw new NotFoundError('Agendamento não encontrado');
    if (ag.status !== 'CONCLUIDO') throw new BusinessRuleError('ESTADO_INVALIDO', 'Só pode avaliar agendamentos concluídos');

    const av = await db.avaliacaoServico.create({
      data: {
        ...input,
        tenantId: ctx.tenantId,
        servicoId: ag.servicoId,
        clienteId: ag.clienteId,
        clienteNome: ag.clienteNome,
      },
    });

    // Actualizar média de avaliações do serviço
    const avaliacoes = await db.avaliacaoServico.findMany({
      where: { tenantId: ctx.tenantId, servicoId: ag.servicoId },
    });
    const media = avaliacoes.reduce((s: number, a: any) => s + a.nota, 0) / avaliacoes.length;
    await db.servico.update({
      where: { id: ag.servicoId },
      data: { avaliacaoMedia: Math.round(media * 10) / 10, numeroAvaliacoes: avaliacoes.length },
    });

    return toAvaliacaoDto(av);
  },

  async listarAvaliacoes(servicoId: string, ctx: Ctx) {
    const avs = await db.avaliacaoServico.findMany({
      where: { tenantId: ctx.tenantId, servicoId },
      orderBy: { createdAt: 'desc' },
    });
    return avs.map(toAvaliacaoDto);
  },

  // ---- Contratos ----

  async criarContrato(input: CreateContratoServicoInput, ctx: Ctx) {
    // #116: o código é o do formulário (o schema exige-o), nunca um CTRT- automático.
    const c = await comCodigoUnico('um contrato', input.codigo, () =>
      db.contratoServico.create({
        data: { ...input, tenantId: ctx.tenantId, status: 'ATIVO' },
      }),
    );
    return toContratoDto(c);
  },

  async actualizarContrato(id: string, input: z.infer<typeof UpdateContratoServicoSchema>, ctx: Ctx) {
    const c = await db.contratoServico.findUnique({ where: { id } });
    if (!c || c.tenantId !== ctx.tenantId) throw new NotFoundError('Contrato não encontrado');
    const updated = await db.contratoServico.update({ where: { id }, data: input });
    return toContratoDto(updated);
  },

  async listarContratos(filtros: z.infer<typeof FilterContratoServicoSchema>, ctx: Ctx) {
    const { status, expirandoEm, cursor, take = 25 } = filtros as any;
    const where = whereContratos({ status, expirandoEm }, ctx);
    return paginate(
      (a) => db.contratoServico.findMany({ ...a, where }),
      { cursor, take, orderBy: { dataFim: 'asc' } },
    ).then((p: any) => ({ items: p.items.map(toContratoDto), nextCursor: p.nextCursor }));
  },

  async kpisContratos(diasAntecedencia: number, ctx: Ctx): Promise<KpisContratos> {
    const [grupos, aExpirar] = await Promise.all([
      db.contratoServico.groupBy({
        by: ['status'],
        where: whereContratos({}, ctx),
        _count: { _all: true },
      }),
      db.contratoServico.count({ where: whereContratos({ expirandoEm: diasAntecedencia }, ctx) }),
    ]);
    const contar = (status: string) => grupos.find((g) => g.status === status)?._count._all ?? 0;
    return {
      total: grupos.reduce((soma, g) => soma + g._count._all, 0),
      ativos: contar('ATIVO'),
      pausados: contar('PAUSADO'),
      aExpirar,
    };
  },

  async obterContrato(id: string, ctx: Ctx) {
    const c = await db.contratoServico.findUnique({ where: { id } });
    if (!c || c.tenantId !== ctx.tenantId) throw new NotFoundError('Contrato não encontrado');
    return toContratoDto(c);
  },

  async renovarContrato(id: string, ctx: Ctx) {
    const c = await db.contratoServico.findUnique({ where: { id } });
    if (!c || c.tenantId !== ctx.tenantId) throw new NotFoundError('Contrato não encontrado');
    if (c.status !== 'ATIVO') throw new BusinessRuleError('ESTADO_INVALIDO', 'Apenas contratos activos podem ser renovados');

    const meses: Record<string, number> = { MENSAL: 1, TRIMESTRAL: 3, SEMESTRAL: 6, ANUAL: 12 };
    const n = meses[c.periodicidade] ?? 1;
    const novaFim = new Date(c.dataFim);
    novaFim.setMonth(novaFim.getMonth() + n);

    const updated = await db.contratoServico.update({ where: { id }, data: { dataFim: novaFim } });
    return toContratoDto(updated);
  },

  async contratosAExpirar(diasAntecedencia: number, ctx: Ctx) {
    const contratos = await db.contratoServico.findMany({
      where: whereContratos({ expirandoEm: diasAntecedencia }, ctx),
    });
    return contratos.map(toContratoDto);
  },
};

// =====================================================================
// Helpers DTO
// =====================================================================

function toTecnicoDto(t: any): TecnicoServicoDto {
  return {
    id: t.id, colaboradorId: t.colaboradorId,
    nome: t.nome, email: t.email, telefone: t.telefone,
    especialidades: t.especialidades ?? [],
    nivelTecnico: t.nivelTecnico, disponivel: t.disponivel,
    agendamentosAtivos: t.agendamentosAtivos ?? 0,
    avaliacaoMedia: t.avaliacaoMedia ? Number(t.avaliacaoMedia) : null,
    custoHora: Number(t.custoHora ?? 0),
  };
}

function toAvaliacaoDto(a: any): AvaliacaoServicoDto {
  return {
    id: a.id, agendamentoServicoId: a.agendamentoServicoId,
    servicoId: a.servicoId, clienteId: a.clienteId,
    clienteNome: a.clienteNome ?? '', nota: a.nota,
    comentario: a.comentario ?? null,
    aspectosPositivos: a.aspectosPositivos ?? [],
    aspectosNegativos: a.aspectosNegativos ?? [],
    recomendaria: a.recomendaria ?? true,
    createdAt: a.createdAt,
  };
}

function toContratoDto(c: any): ContratoServicoDto {
  const agora = new Date();
  const diasParaExpirar = Math.floor((new Date(c.dataFim).getTime() - agora.getTime()) / 86_400_000);
  return {
    id: c.id, codigo: c.codigo, clienteId: c.clienteId, clienteNome: c.clienteNome ?? '',
    servicosIds: c.servicosIds ?? [],
    dataInicio: c.dataInicio, dataFim: c.dataFim,
    renovacaoAutomatica: c.renovacaoAutomatica ?? false,
    periodicidade: c.periodicidade, valorMensal: Number(c.valorMensal ?? 0),
    status: c.status, diasParaExpirar,
  };
}
