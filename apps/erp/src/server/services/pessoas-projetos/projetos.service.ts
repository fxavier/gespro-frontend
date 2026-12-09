import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import { paginate } from '@/server/db/paginate';
import type { Ctx } from '@/server/services/types';
import {
  TRANSICOES_PROJETO,
  TRANSICOES_TAREFA,
  TRANSICOES_MARCO,
  TRANSICOES_ORCAMENTO,
} from './projetos.interface';
import { transitar } from './rh.service';
import type {
  CreateProjetoInput,
  UpdateProjetoInput,
  FilterProjetoInput,
  CreateTarefaInput,
  UpdateTarefaInput,
  FilterTarefaInput,
  ReordenarTarefaInput,
  CreateTimesheetInput,
  FilterTimesheetInput,
  CreateMarcoInput,
  CreateOrcamentoProjetoInput,
  CreateEquipaInput,
  UpdateEquipaInput,
  AddMembroEquipaInput,
  FilterEquipaInput,
} from '@/lib/validations/projetos';

// ─────────────────────────────────────────────────────────────────────────────
// Utilitário: chave fraccional para kanban (N4)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Calcula o ponto médio entre duas posições fraccionais (string decimal simples).
 * Invariante: se a < b, então a < midpoint(a,b) < b (ordem total preservada).
 * Exportado para testes.
 */
export function calcularMidpoint(a: string, b: string): string {
  const aNum = a === '' ? 0 : parseFloat(a);
  const bNum = b === '' ? 1 : parseFloat(b);
  if (isNaN(aNum) || isNaN(bNum)) throw new Error('Posição fraccional inválida');
  if (aNum >= bNum) throw new Error(`Posição A (${a}) deve ser menor que B (${b})`);
  const mid = (aNum + bNum) / 2;
  // 8 casas decimais → suficiente para ~10^8 inserções antes de colapsar
  return mid.toFixed(8).replace(/\.?0+$/, '') || '0.5';
}

/**
 * Calcula a posição de inserção num board kanban.
 * - Inserir no início: calcularPosicaoKanban(undefined, posicaoPrimeira)
 * - Inserir no fim:    calcularPosicaoKanban(posicaoUltima, undefined)
 * - Inserir entre A e B: calcularPosicaoKanban(A, B)
 */
export function calcularPosicaoKanban(antes?: string, depois?: string): string {
  const a = antes ?? '0';
  const b = depois ?? String(parseFloat(a || '0') + 1);
  return calcularMidpoint(a, b);
}

/**
 * O `projetoId` de uma escrita filha (tarefa, marco) vem do cliente: o `create` grava o
 * `tenantId` do contexto mas não verifica que o projecto é do mesmo tenant, e a tarefa ficava
 * pendurada no projecto alheio (#167). Cross-tenant → `NotFoundError` (404), nunca 403.
 */
async function exigirProjetoDoTenant(projetoId: string, ctx: Ctx): Promise<void> {
  const projeto = await prisma.projeto.findFirst({
    where: { id: projetoId, tenantId: ctx.tenantId },
    select: { id: true },
  });
  if (!projeto) throw new NotFoundError('Projecto não encontrado');
}

// ─────────────────────────────────────────────────────────────────────────────
// EquipaService
// ─────────────────────────────────────────────────────────────────────────────

export const EquipaService = {
  async listar(filter: FilterEquipaInput, ctx: Ctx) {
    return paginate(
      (args) =>
        prisma.equipa.findMany({
          ...args,
          where: {
            tenantId: ctx.tenantId,
            ...(filter.status ? { status: filter.status } : {}),
            ...(filter.search
              ? { nome: { contains: filter.search, mode: 'insensitive' as const } }
              : {}),
          },
          include: { _count: { select: { membros: true } } },
        }),
      { cursor: filter.cursor, take: filter.take, orderBy: { nome: 'asc' } }
    );
  },

  async criar(input: CreateEquipaInput, ctx: Ctx): Promise<{ id: string }> {
    const equipa = await prisma.equipa.create({
      data: {
        tenantId: ctx.tenantId,
        nome: input.nome,
        descricao: input.descricao,
        status: input.status ?? 'ATIVA',
      },
      select: { id: true },
    });
    return { id: equipa.id };
  },

  async actualizar(id: string, input: UpdateEquipaInput, ctx: Ctx): Promise<void> {
    const existente = await prisma.equipa.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { id: true },
    });
    if (!existente) throw new NotFoundError('Equipa não encontrada');
    await prisma.equipa.update({ where: { id }, data: { nome: input.nome, descricao: input.descricao, status: input.status } });
  },

  async adicionarMembro(input: AddMembroEquipaInput, ctx: Ctx): Promise<{ id: string }> {
    const membro = await prisma.membroEquipa.create({
      data: {
        tenantId: ctx.tenantId,
        equipaId: input.equipaId,
        colaboradorId: input.colaboradorId,
        papel: input.papel,
        custoHora: input.custoHora,
        horasSemanais: input.horasSemanais,
        dataEntrada: input.dataEntrada,
        status: 'ATIVO',
      },
      select: { id: true },
    });
    return { id: membro.id };
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// ProjetoService
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Código de projecto repetido no tenant (#172): regra de negócio com o erro no campo, nunca o
 * P2002 cru que o pipeline traduz em «Erro interno».
 */
function projectoCodigoDuplicado(codigo: string): BusinessRuleError {
  const mensagem = `Já existe um projecto com o código «${codigo}».`;
  return new BusinessRuleError('PROJECTO_CODIGO_DUPLICADO', mensagem, { fieldErrors: { codigo: [mensagem] } });
}

/** P2002 na unicidade do `codigo` (com o driver-adapter os campos vêm em `meta.driverAdapterError`). */
function violaCodigoProjecto(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') return false;
  return /\bcodigo\b/.test(JSON.stringify(e.meta ?? {}));
}

export const ProjetoService = {
  async criar(input: CreateProjetoInput, ctx: Ctx): Promise<{ id: string }> {
    const existente = await prisma.projeto.findFirst({
      where: { tenantId: ctx.tenantId, codigo: input.codigo },
      select: { id: true },
    });
    if (existente) throw projectoCodigoDuplicado(input.codigo);

    const projeto = await prisma.projeto.create({
      data: {
        tenantId: ctx.tenantId,
        codigo: input.codigo,
        nome: input.nome,
        descricao: input.descricao,
        clienteId: input.clienteId,
        tipo: input.tipo,
        status: 'PLANEAMENTO',
        prioridade: input.prioridade ?? 'MEDIA',
        dataInicio: input.dataInicio,
        dataFimPrevista: input.dataFimPrevista,
        orcamentoPlanejado: input.orcamentoPlanejado,
        horasEstimadas: input.horasEstimadas,
        gerenteId: input.gerenteId,
        tags: input.tags ?? [],
        cor: input.cor,
        observacoes: input.observacoes,
      },
      select: { id: true },
    }).catch((e: unknown) => {
      // Corrida: outra criação gravou o mesmo código entre a verificação e a escrita.
      if (violaCodigoProjecto(e)) throw projectoCodigoDuplicado(input.codigo);
      throw e;
    });
    return { id: projeto.id };
  },

  async actualizar(id: string, input: UpdateProjetoInput, ctx: Ctx): Promise<void> {
    const existente = await prisma.projeto.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { status: true },
    });
    if (!existente) throw new NotFoundError('Projecto não encontrado');
    if (existente.status === 'ARQUIVADO') {
      throw new BusinessRuleError('PROJETO_ARQUIVADO', 'Não é possível editar um projecto arquivado');
    }

    await prisma.projeto.update({
      where: { id },
      data: {
        nome: input.nome,
        descricao: input.descricao,
        prioridade: input.prioridade,
        dataFimPrevista: input.dataFimPrevista,
        orcamentoPlanejado: input.orcamentoPlanejado,
        horasEstimadas: input.horasEstimadas,
        gerenteId: input.gerenteId,
        tags: input.tags,
        cor: input.cor,
        observacoes: input.observacoes,
      },
    });
  },

  async transitarStatus(id: string, novoStatus: string, ctx: Ctx): Promise<void> {
    const projeto = await prisma.projeto.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { status: true },
    });
    if (!projeto) throw new NotFoundError('Projecto não encontrado');

    transitar(TRANSICOES_PROJETO, projeto.status, novoStatus);

    await prisma.projeto.update({
      where: { id },
      data: {
        status: novoStatus as never,
        ...(novoStatus === 'CONCLUIDO' ? { dataFimReal: new Date() } : {}),
      },
    });
  },

  async listar(filter: FilterProjetoInput, ctx: Ctx) {
    return paginate(
      (a) =>
        prisma.projeto.findMany({
          ...a,
          where: {
            tenantId: ctx.tenantId,
            ...(filter.status ? { status: filter.status } : {}),
            ...(filter.tipo ? { tipo: filter.tipo } : {}),
            ...(filter.prioridade ? { prioridade: filter.prioridade } : {}),
            ...(filter.clienteId ? { clienteId: filter.clienteId } : {}),
            ...(filter.gerenteId ? { gerenteId: filter.gerenteId } : {}),
            ...(filter.search
              ? { OR: [{ nome: { contains: filter.search, mode: 'insensitive' } }, { codigo: { contains: filter.search, mode: 'insensitive' } }] }
              : {}),
          },
          select: { id: true, codigo: true, nome: true, status: true, prioridade: true, dataFimPrevista: true, progresso: true },
        }),
      { cursor: filter.cursor, take: filter.take, orderBy: { createdAt: 'desc' } },
    );
  },

  async obter(id: string, ctx: Ctx) {
    const p = await prisma.projeto.findFirst({
      where: { id, tenantId: ctx.tenantId },
      include: {
        equipas: { include: { equipa: { select: { id: true, nome: true } } } },
        marcos: { select: { id: true, nome: true, status: true, dataPrevista: true } },
        _count: { select: { tarefas: true, timesheets: true } },
      },
    });
    if (!p) throw new NotFoundError('Projecto não encontrado');
    return p;
  },

  async resumo(id: string, ctx: Ctx) {
    const p = await prisma.projeto.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { id: true, nome: true, progresso: true, horasEstimadas: true },
    });
    if (!p) throw new NotFoundError('Projecto não encontrado');

    const horas = await prisma.timesheet.aggregate({
      where: { projetoId: id, tenantId: ctx.tenantId },
      _sum: { duracaoHoras: true },
    });

    return { ...p, horasRegistadas: Number(horas._sum.duracaoHoras ?? 0) };
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// TarefaService — kanban com posicao fraccional
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// Configuração do projecto (#168) — lida pelo comportamento que o nome promete
// ─────────────────────────────────────────────────────────────────────────────

/** Configuração gravada do projecto, ou `null` (omissão: aprovação MANUAL, todos os tipos activos). */
function lerConfiguracaoProjeto(projetoId: string, ctx: Ctx) {
  return prisma.configuracaoProjeto.findFirst({
    where: { projetoId, tenantId: ctx.tenantId },
    select: { politicaAprovacaoTimesheet: true, tiposTarefaAtivos: true },
  });
}

/** Soma as horas de um timesheet aprovado à tarefa associada (aprovação manual ou automática). */
async function somarHorasATarefa(
  db: Prisma.TransactionClient | typeof prisma,
  tarefaId: string,
  duracaoHoras: number,
  ctx: Ctx,
): Promise<void> {
  await db.tarefaProjeto.updateMany({
    where: { id: tarefaId, tenantId: ctx.tenantId },
    data: { horasTrabalhadas: { increment: Math.round(duracaoHoras) } },
  });
}

export const TarefaService = {
  async criar(input: CreateTarefaInput, ctx: Ctx): Promise<{ id: string }> {
    await exigirProjetoDoTenant(input.projetoId, ctx);

    // Tipos activos do projecto (#168). Sem configuração (ou lista vazia, legado) → todos activos.
    const tipo = input.tipo ?? 'TAREFA';
    const config = await lerConfiguracaoProjeto(input.projetoId, ctx);
    const activos = config?.tiposTarefaAtivos ?? [];
    if (activos.length > 0 && !activos.includes(tipo)) {
      throw new BusinessRuleError(
        'TIPO_TAREFA_INATIVO',
        'Este tipo de tarefa está desactivado nas configurações do projecto',
      );
    }

    // Posição inicial: última tarefa + delta (inserir no fim do kanban)
    const ultima = await prisma.tarefaProjeto.findFirst({
      where: { projetoId: input.projetoId, tenantId: ctx.tenantId, status: 'A_FAZER' },
      orderBy: { posicao: 'desc' },
      select: { posicao: true },
    });

    const posicao = ultima
      ? calcularMidpoint(ultima.posicao, String(parseFloat(ultima.posicao) + 1))
      : '0.5';

    const tarefa = await prisma.tarefaProjeto.create({
      data: {
        tenantId: ctx.tenantId,
        projetoId: input.projetoId,
        codigo: input.codigo,
        titulo: input.titulo,
        descricao: input.descricao,
        tipo,
        status: 'A_FAZER',
        prioridade: input.prioridade ?? 'MEDIA',
        posicao,
        dataFimPrevista: input.dataFimPrevista,
        horasEstimadas: input.horasEstimadas,
        responsavelId: input.responsavelId,
        criadoPorId: ctx.userId,
        tarefaPaiId: input.tarefaPaiId,
        dependencias: input.dependencias ?? [],
        tags: input.tags ?? [],
        observacoes: input.observacoes,
      },
      select: { id: true },
    });
    return { id: tarefa.id };
  },

  /** Detalhe e editar da tarefa (#167). Outro tenant → `NotFoundError`. */
  async obter(id: string, ctx: Ctx) {
    const tarefa = await prisma.tarefaProjeto.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: {
        id: true,
        codigo: true,
        titulo: true,
        descricao: true,
        tipo: true,
        status: true,
        prioridade: true,
        dataFimPrevista: true,
        dataFimReal: true,
        horasEstimadas: true,
        horasTrabalhadas: true,
        progresso: true,
        observacoes: true,
        projetoId: true,
        projeto: { select: { codigo: true, nome: true } },
      },
    });
    if (!tarefa) throw new NotFoundError('Tarefa não encontrada');
    return tarefa;
  },

  async actualizar(id: string, input: UpdateTarefaInput, ctx: Ctx): Promise<void> {
    const existente = await prisma.tarefaProjeto.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { status: true },
    });
    if (!existente) throw new NotFoundError('Tarefa não encontrada');

    await prisma.tarefaProjeto.update({
      where: { id },
      data: {
        titulo: input.titulo,
        descricao: input.descricao,
        prioridade: input.prioridade,
        dataFimPrevista: input.dataFimPrevista,
        horasEstimadas: input.horasEstimadas,
        responsavelId: input.responsavelId,
        tags: input.tags,
        observacoes: input.observacoes,
      },
    });
  },

  async transitarStatus(id: string, novoStatus: string, ctx: Ctx): Promise<void> {
    const tarefa = await prisma.tarefaProjeto.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { status: true },
    });
    if (!tarefa) throw new NotFoundError('Tarefa não encontrada');

    transitar(TRANSICOES_TAREFA, tarefa.status, novoStatus);

    await prisma.tarefaProjeto.update({
      where: { id },
      data: {
        status: novoStatus as never,
        ...(novoStatus === 'CONCLUIDA' ? { dataFimReal: new Date(), progresso: 100 } : {}),
      },
    });
  },

  /**
   * Reordenação kanban com chave fraccional.
   * O cliente calcula a nova posição via calcularMidpoint e envia via ReordenarTarefaInput.
   * O serviço aceita a posição calculada pelo cliente (confiança) e persiste.
   */
  async reordenar(input: ReordenarTarefaInput, ctx: Ctx): Promise<void> {
    const tarefa = await prisma.tarefaProjeto.findFirst({
      where: { id: input.tarefaId, tenantId: ctx.tenantId },
      select: { status: true },
    });
    if (!tarefa) throw new NotFoundError('Tarefa não encontrada');

    // Se muda de coluna, validar transição
    if (input.novoStatus && input.novoStatus !== tarefa.status) {
      transitar(TRANSICOES_TAREFA, tarefa.status, input.novoStatus);
    }

    await prisma.tarefaProjeto.update({
      where: { id: input.tarefaId },
      data: {
        posicao: input.novaPosicao,
        ...(input.novoStatus ? { status: input.novoStatus as never } : {}),
      },
    });
  },

  async listarKanban(projetoId: string, ctx: Ctx) {
    const tarefas = await prisma.tarefaProjeto.findMany({
      where: { projetoId, tenantId: ctx.tenantId },
      orderBy: { posicao: 'asc' },
      select: {
        id: true,
        codigo: true,
        titulo: true,
        status: true,
        prioridade: true,
        posicao: true,
        responsavelId: true,
        dataFimPrevista: true,
        tags: true,
      },
    });

    // Agrupar por status (colunas kanban)
    const colunas: Record<string, typeof tarefas> = {};
    for (const t of tarefas) {
      if (!colunas[t.status]) colunas[t.status] = [];
      colunas[t.status].push(t);
    }
    return colunas;
  },

  async listar(filter: FilterTarefaInput, ctx: Ctx) {
    return paginate(
      (a) =>
        prisma.tarefaProjeto.findMany({
          ...a,
          where: {
            tenantId: ctx.tenantId,
            ...(filter.projetoId ? { projetoId: filter.projetoId } : {}),
            ...(filter.status ? { status: filter.status } : {}),
            ...(filter.prioridade ? { prioridade: filter.prioridade } : {}),
            ...(filter.responsavelId ? { responsavelId: filter.responsavelId } : {}),
          },
        }),
      { cursor: filter.cursor, take: filter.take, orderBy: [{ status: 'asc' }, { posicao: 'asc' }] },
    );
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// TimesheetService
// ─────────────────────────────────────────────────────────────────────────────

export const TimesheetService = {
  async registar(input: CreateTimesheetInput, ctx: Ctx): Promise<{ id: string }> {
    const duracaoHoras =
      (input.horaFim.getTime() - input.horaInicio.getTime()) / (1000 * 60 * 60);

    if (duracaoHoras <= 0) {
      throw new BusinessRuleError('DURACAO_INVALIDA', 'Hora de fim deve ser posterior à hora de início');
    }

    // Política de aprovação do projecto (#168). AUTOMATICA: nasce aprovado, sem aprovador
    // humano (`aprovadoPorId` fica null), e as horas somam-se à tarefa como em `aprovar`.
    const config = await lerConfiguracaoProjeto(input.projetoId, ctx);
    const automatica = config?.politicaAprovacaoTimesheet === 'AUTOMATICA';

    return prisma.$transaction(async (rawTx) => {
      const tx = rawTx as unknown as Prisma.TransactionClient;
      const ts = await tx.timesheet.create({
        data: {
          tenantId: ctx.tenantId,
          projetoId: input.projetoId,
          tarefaId: input.tarefaId,
          colaboradorId: input.colaboradorId,
          data: input.data,
          horaInicio: input.horaInicio,
          horaFim: input.horaFim,
          duracaoHoras,
          descricao: input.descricao,
          tipo: input.tipo ?? 'DESENVOLVIMENTO',
          faturavel: input.faturavel ?? false,
          aprovado: automatica,
          ...(automatica ? { dataAprovacao: new Date() } : {}),
        },
        select: { id: true },
      });
      if (automatica && input.tarefaId) {
        await somarHorasATarefa(tx, input.tarefaId, duracaoHoras, ctx);
      }
      return { id: ts.id };
    });
  },

  async aprovar(id: string, ctx: Ctx): Promise<void> {
    const ts = await prisma.timesheet.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { aprovado: true, motivoRejeicao: true },
    });
    if (!ts) throw new NotFoundError('Timesheet não encontrado');
    if (ts.aprovado) throw new BusinessRuleError('JA_APROVADO', 'Timesheet já aprovado');
    if (ts.motivoRejeicao !== null) {
      throw new BusinessRuleError('TIMESHEET_REJEITADO', 'Timesheet rejeitado não pode ser aprovado');
    }

    await prisma.timesheet.update({
      where: { id },
      data: { aprovado: true, aprovadoPorId: ctx.userId, dataAprovacao: new Date() },
    });

    // Actualizar horasTrabalhadas na tarefa se associada
    const atualizado = await prisma.timesheet.findFirst({
      where: { id },
      select: { tarefaId: true, duracaoHoras: true },
    });
    if (atualizado?.tarefaId) {
      await somarHorasATarefa(prisma, atualizado.tarefaId, Number(atualizado.duracaoHoras), ctx);
    }
  },

  /**
   * Rejeita um registo por aprovar (#167, molde de `Ausencia`): grava o motivo e mantém
   * `aprovado = false`; as horas da tarefa não mudam. Rejeitar é terminal — o registo não se
   * aprova nem se rejeita depois.
   */
  async rejeitar(id: string, motivoRejeicao: string, ctx: Ctx): Promise<void> {
    const ts = await prisma.timesheet.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { aprovado: true, motivoRejeicao: true },
    });
    if (!ts) throw new NotFoundError('Timesheet não encontrado');
    if (ts.aprovado) throw new BusinessRuleError('JA_APROVADO', 'Timesheet já aprovado não pode ser rejeitado');
    if (ts.motivoRejeicao !== null) {
      throw new BusinessRuleError('TIMESHEET_REJEITADO', 'Timesheet já foi rejeitado');
    }

    await prisma.timesheet.update({ where: { id }, data: { motivoRejeicao } });
  },

  async listar(filter: FilterTimesheetInput, ctx: Ctx) {
    return paginate(
      (a) =>
        prisma.timesheet.findMany({
          ...a,
          where: {
            tenantId: ctx.tenantId,
            ...(filter.projetoId ? { projetoId: filter.projetoId } : {}),
            ...(filter.colaboradorId ? { colaboradorId: filter.colaboradorId } : {}),
            ...(filter.dataInicio || filter.dataFim
              ? {
                  data: {
                    ...(filter.dataInicio ? { gte: filter.dataInicio } : {}),
                    ...(filter.dataFim ? { lte: filter.dataFim } : {}),
                  },
                }
              : {}),
          },
        }),
      { cursor: filter.cursor, take: filter.take, orderBy: { data: 'desc' } },
    );
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// MarcoService
// ─────────────────────────────────────────────────────────────────────────────

export const MarcoService = {
  async criar(input: CreateMarcoInput, ctx: Ctx): Promise<{ id: string }> {
    await exigirProjetoDoTenant(input.projetoId, ctx);

    const marco = await prisma.marco.create({
      data: {
        tenantId: ctx.tenantId,
        projetoId: input.projetoId,
        nome: input.nome,
        descricao: input.descricao,
        dataPrevista: input.dataPrevista,
        status: 'PENDENTE',
      },
      select: { id: true },
    });
    return { id: marco.id };
  },

  async transitarStatus(id: string, novoStatus: string, ctx: Ctx): Promise<void> {
    const marco = await prisma.marco.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { status: true },
    });
    if (!marco) throw new NotFoundError('Marco não encontrado');

    transitar(TRANSICOES_MARCO, marco.status, novoStatus);

    await prisma.marco.update({
      where: { id },
      data: {
        status: novoStatus as never,
        ...(novoStatus === 'CONCLUIDO' ? { dataReal: new Date(), progresso: 100 } : {}),
      },
    });
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// OrcamentoProjetoService
// ─────────────────────────────────────────────────────────────────────────────

export const OrcamentoProjetoService = {
  async criar(input: CreateOrcamentoProjetoInput, ctx: Ctx): Promise<{ id: string }> {
    const ultimaVersao = await prisma.orcamentoProjeto.findFirst({
      where: { projetoId: input.projetoId, tenantId: ctx.tenantId },
      orderBy: { versao: 'desc' },
      select: { versao: true },
    });

    const versao = (ultimaVersao?.versao ?? 0) + 1;

    const totalPlanejado = input.categorias.reduce((s, c) => s + c.valorPlanejado, 0);

    const orcamento = await prisma.$transaction(async (tx) => {
      const orc = await tx.orcamentoProjeto.create({
        data: {
          tenantId: ctx.tenantId,
          projetoId: input.projetoId,
          versao,
          status: 'RASCUNHO',
          totalPlanejado,
          observacoes: input.observacoes,
        },
        select: { id: true },
      });

      for (const cat of input.categorias) {
        const categoria = await tx.categoriaOrcamento.create({
          data: {
            tenantId: ctx.tenantId,
            orcamentoProjetoId: orc.id,
            nome: cat.nome,
            tipo: cat.tipo,
            valorPlanejado: cat.valorPlanejado,
          },
          select: { id: true },
        });

        if (cat.itens?.length) {
          await tx.itemOrcamento.createMany({
            data: cat.itens.map((item) => ({
              tenantId: ctx.tenantId,
              categoriaOrcamentoId: categoria.id,
              descricao: item.descricao,
              quantidade: item.quantidade,
              valorUnitario: item.valorUnitario,
              valorTotal: item.quantidade * item.valorUnitario,
              fornecedor: item.fornecedor,
              dataCompra: item.dataCompra,
              observacoes: item.observacoes,
            })),
          });
        }
      }

      return orc;
    });

    return { id: orcamento.id };
  },

  async transitarStatus(id: string, novoStatus: string, ctx: Ctx): Promise<void> {
    const orcamento = await prisma.orcamentoProjeto.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { status: true },
    });
    if (!orcamento) throw new NotFoundError('Orçamento não encontrado');

    transitar(TRANSICOES_ORCAMENTO, orcamento.status, novoStatus);

    await prisma.orcamentoProjeto.update({
      where: { id },
      data: {
        status: novoStatus as never,
        ...(novoStatus === 'APROVADO' ? { aprovadoPorId: ctx.userId, dataAprovacao: new Date() } : {}),
      },
    });
  },

  async obter(id: string, ctx: Ctx) {
    const orc = await prisma.orcamentoProjeto.findFirst({
      where: { id, tenantId: ctx.tenantId },
      include: {
        categorias: { include: { itens: true } },
      },
    });
    if (!orc) throw new NotFoundError('Orçamento não encontrado');
    return orc;
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// CronogramaService — vista de Gantt sobre tarefas + marcos
// ─────────────────────────────────────────────────────────────────────────────

export const CronogramaService = {
  /**
   * Retorna tarefas e marcos de um projecto ordenados por data de início/prevista.
   * Inclui dependências para renderizar ligações no Gantt.
   */
  async cronograma(projetoId: string, ctx: Ctx) {
    const projeto = await prisma.projeto.findFirst({
      where: { id: projetoId, tenantId: ctx.tenantId },
      select: { id: true, nome: true, dataInicio: true, dataFimPrevista: true, status: true },
    });
    if (!projeto) throw new NotFoundError('Projecto não encontrado');

    const [tarefas, marcos] = await Promise.all([
      prisma.tarefaProjeto.findMany({
        where: { projetoId, tenantId: ctx.tenantId },
        orderBy: [{ dataInicio: 'asc' }, { dataFimPrevista: 'asc' }],
        select: {
          id: true,
          codigo: true,
          titulo: true,
          status: true,
          prioridade: true,
          dataInicio: true,
          dataFimPrevista: true,
          dataFimReal: true,
          progresso: true,
          dependencias: true,
          responsavelId: true,
          tarefaPaiId: true,
        },
      }),
      prisma.marco.findMany({
        where: { projetoId, tenantId: ctx.tenantId },
        orderBy: { dataPrevista: 'asc' },
        select: {
          id: true,
          nome: true,
          status: true,
          dataPrevista: true,
          dataReal: true,
          progresso: true,
        },
      }),
    ]);

    return { projeto, tarefas, marcos };
  },

  /**
   * Lista projectos activos com as suas tarefas para o cronograma global.
   */
  async listarCronograma(ctx: Ctx) {
    const projetos = await prisma.projeto.findMany({
      where: {
        tenantId: ctx.tenantId,
        status: { in: ['PLANEAMENTO', 'EM_ANDAMENTO', 'PAUSADO'] },
      },
      orderBy: { dataInicio: 'asc' },
      select: {
        id: true,
        codigo: true,
        nome: true,
        status: true,
        prioridade: true,
        dataInicio: true,
        dataFimPrevista: true,
        progresso: true,
        _count: { select: { tarefas: true } },
      },
    });
    return projetos;
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// RelatorioService — agregações para dashboards e relatórios
// ─────────────────────────────────────────────────────────────────────────────

export const RelatorioService = {
  /**
   * Relatório de um projecto: progresso, desvio orçamental, horas, marcos.
   */
  async relatorio(projetoId: string, ctx: Ctx) {
    const projeto = await prisma.projeto.findFirst({
      where: { id: projetoId, tenantId: ctx.tenantId },
      select: {
        id: true,
        nome: true,
        codigo: true,
        status: true,
        progresso: true,
        orcamentoPlanejado: true,
        horasEstimadas: true,
        dataInicio: true,
        dataFimPrevista: true,
        dataFimReal: true,
      },
    });
    if (!projeto) throw new NotFoundError('Projecto não encontrado');

    const [tarefasStats, horasStats, orcamentosStats, marcosStats] = await Promise.all([
      prisma.tarefaProjeto.groupBy({
        by: ['status'],
        where: { projetoId, tenantId: ctx.tenantId },
        _count: { id: true },
      }),
      prisma.timesheet.aggregate({
        where: { projetoId, tenantId: ctx.tenantId },
        _sum: { duracaoHoras: true },
      }),
      prisma.orcamentoProjeto.findFirst({
        where: { projetoId, tenantId: ctx.tenantId, status: 'APROVADO' },
        orderBy: { versao: 'desc' },
        select: { totalPlanejado: true, totalUtilizado: true },
      }),
      prisma.marco.findMany({
        where: { projetoId, tenantId: ctx.tenantId },
        select: { id: true, nome: true, status: true, dataPrevista: true, dataReal: true },
        orderBy: { dataPrevista: 'asc' },
      }),
    ]);

    const totalTarefas = tarefasStats.reduce((s, g) => s + g._count.id, 0);
    const concluidas = tarefasStats.find((g) => g.status === 'CONCLUIDA')?._count.id ?? 0;
    const horasTrabalhadas = Number(horasStats._sum.duracaoHoras ?? 0);
    const hoje = new Date();
    const marcosAtrasados = marcosStats.filter(
      (m) => m.status !== 'CONCLUIDO' && new Date(m.dataPrevista) < hoje,
    );

    return {
      projeto,
      tarefas: { total: totalTarefas, concluidas, emProgresso: tarefasStats.find((g) => g.status === 'EM_PROGRESSO')?._count.id ?? 0 },
      horas: { estimadas: projeto.horasEstimadas ?? 0, trabalhadas: horasTrabalhadas },
      orcamento: {
        planejado: Number(projeto.orcamentoPlanejado ?? orcamentosStats?.totalPlanejado ?? 0),
        utilizado: Number(orcamentosStats?.totalUtilizado ?? 0),
      },
      marcos: { total: marcosStats.length, atrasados: marcosAtrasados.length, lista: marcosStats },
    };
  },

  /**
   * KPIs globais de todos os projectos do tenant.
   */
  async kpisGlobais(ctx: Ctx) {
    const [
      totalProjetos,
      emAndamento,
      concluidos,
      horasTotal,
    ] = await Promise.all([
      prisma.projeto.count({ where: { tenantId: ctx.tenantId } }),
      prisma.projeto.count({ where: { tenantId: ctx.tenantId, status: 'EM_ANDAMENTO' } }),
      prisma.projeto.count({ where: { tenantId: ctx.tenantId, status: 'CONCLUIDO' } }),
      prisma.timesheet.aggregate({
        where: { tenantId: ctx.tenantId },
        _sum: { duracaoHoras: true },
      }),
    ]);

    return {
      totalProjetos,
      emAndamento,
      concluidos,
      horasTotal: Number(horasTotal._sum.duracaoHoras ?? 0),
    };
  },

  /**
   * Dados de progresso por projecto para gráficos.
   */
  async progressoPorProjeto(ctx: Ctx) {
    const projetos = await prisma.projeto.findMany({
      where: {
        tenantId: ctx.tenantId,
        status: { in: ['PLANEAMENTO', 'EM_ANDAMENTO', 'PAUSADO', 'CONCLUIDO'] },
      },
      orderBy: { dataFimPrevista: 'asc' },
      select: {
        id: true,
        nome: true,
        codigo: true,
        status: true,
        progresso: true,
        dataFimPrevista: true,
        orcamentoPlanejado: true,
        _count: { select: { tarefas: true } },
      },
      take: 20,
    });
    return projetos;
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Leituras das páginas de projectos (#746 — movidas tal e qual das page.tsx)
// ─────────────────────────────────────────────────────────────────────────────

type FiltroPaginaCursor = { cursor?: string; take: number };

/** `/projetos/marcos` — KPIs. */
export async function kpisMarcos(ctx: Ctx) {
  const { tenantId } = ctx;
  const [total, concluidos, emAndamento, atrasados] = await Promise.all([
    prisma.marco.count({ where: { tenantId } }),
    prisma.marco.count({ where: { tenantId, status: 'CONCLUIDO' } }),
    prisma.marco.count({ where: { tenantId, status: 'EM_ANDAMENTO' } }),
    prisma.marco.count({ where: { tenantId, status: 'ATRASADO' } }),
  ]);
  return { total, concluidos, emAndamento, atrasados };
}

/** `/projetos/marcos` — tabela. */
export async function listarMarcosPagina(filtros: FiltroPaginaCursor & { status?: string; q?: string }, ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.marco.findMany({
    where: {
      tenantId,
      ...(filtros.status ? { status: filtros.status as never } : {}),
      ...(filtros.q
        ? { nome: { contains: filtros.q, mode: 'insensitive' as const } }
        : {}),
    },
    select: {
      id: true,
      nome: true,
      dataPrevista: true,
      dataReal: true,
      status: true,
      progresso: true,
      projeto: { select: { nome: true } },
    },
    orderBy: { dataPrevista: 'asc' },
    take: filtros.take,
    ...(filtros.cursor ? { cursor: { id: filtros.cursor }, skip: 1 } : {}),
  });
}

/** `/projetos/orcamento` — tabela. */
export async function listarOrcamentosPagina(filtros: FiltroPaginaCursor & { status?: string; q?: string }, ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.orcamentoProjeto.findMany({
    where: {
      tenantId,
      ...(filtros.status ? { status: filtros.status as never } : {}),
      ...(filtros.q
        ? { projeto: { nome: { contains: filtros.q, mode: 'insensitive' as const } } }
        : {}),
    },
    include: {
      projeto: { select: { nome: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: filtros.take,
    ...(filtros.cursor ? { cursor: { id: filtros.cursor }, skip: 1 } : {}),
  });
}

/** `/projetos/tarefas` — tabela. */
export async function listarTarefasPagina(
  filtros: FiltroPaginaCursor & { status?: string; prioridade?: string },
  ctx: Ctx,
) {
  const { tenantId } = ctx;
  return prisma.tarefaProjeto.findMany({
    where: {
      tenantId,
      ...(filtros.status ? { status: filtros.status as never } : {}),
      ...(filtros.prioridade ? { prioridade: filtros.prioridade as never } : {}),
    },
    select: {
      id: true,
      codigo: true,
      titulo: true,
      status: true,
      prioridade: true,
      dataFimPrevista: true,
      projeto: { select: { nome: true } },
    },
    orderBy: [{ status: 'asc' }, { posicao: 'asc' }],
    take: filtros.take,
    ...(filtros.cursor ? { cursor: { id: filtros.cursor }, skip: 1 } : {}),
  });
}

/** `/projetos/timesheet/[id]` — o registo, ou `null`. */
export async function obterTimesheetDetalhe(id: string, ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.timesheet.findFirst({
    where: { id, tenantId },
    select: {
      id: true,
      data: true,
      horaInicio: true,
      horaFim: true,
      duracaoHoras: true,
      descricao: true,
      tipo: true,
      faturavel: true,
      aprovado: true,
      dataAprovacao: true,
      motivoRejeicao: true,
      projeto: { select: { id: true, codigo: true, nome: true } },
      tarefa: { select: { id: true, codigo: true, titulo: true } },
      colaborador: { select: { nome: true } },
    },
  });
}

/** `/projetos/timesheet/novo` — projectos e colaboradores activos para escolher. */
export async function listarOpcoesNovoTimesheet(ctx: Ctx) {
  const { tenantId } = ctx;
  return Promise.all([
    prisma.projeto.findMany({
      where: { tenantId },
      select: { id: true, nome: true, codigo: true },
      orderBy: { nome: 'asc' },
    }),
    prisma.colaborador.findMany({
      where: { tenantId, status: 'ACTIVO' },
      select: { id: true, nome: true, codigo: true },
      orderBy: { nome: 'asc' },
    }),
  ]);
}

/** `/projetos/timesheet` — tabela. */
export async function listarTimesheetsPagina(filtros: FiltroPaginaCursor & { tipo?: string; q?: string }, ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.timesheet.findMany({
    where: {
      tenantId,
      ...(filtros.tipo ? { tipo: filtros.tipo as never } : {}),
      ...(filtros.q
        ? {
            OR: [
              { descricao: { contains: filtros.q, mode: 'insensitive' as const } },
              { projeto: { nome: { contains: filtros.q, mode: 'insensitive' as const } } },
              { colaborador: { nome: { contains: filtros.q, mode: 'insensitive' as const } } },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      data: true,
      duracaoHoras: true,
      tipo: true,
      faturavel: true,
      aprovado: true,
      motivoRejeicao: true,
      projeto: { select: { nome: true } },
      colaborador: { select: { nome: true } },
    },
    orderBy: { data: 'desc' },
    take: filtros.take,
    ...(filtros.cursor ? { cursor: { id: filtros.cursor }, skip: 1 } : {}),
  });
}
