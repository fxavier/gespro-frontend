import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import { paginate } from '@/server/db/paginate';
import type { Ctx } from '@/server/services/types';
import { keyDoRecurso, prefixoTenant, urlRefParaKey } from '@/lib/storage/objeto';
import { registarAuditoriaEmTx } from '@/server/db/auditoria-em-tx';
import { apagarFicheiroPessoal, ficheiroUsadoPorOutro } from './ficheiro-pessoal';
import {
  TRANSICOES_COLABORADOR,
  TRANSICOES_SOLICITACAO_FERIAS,
  TRANSICOES_AUSENCIA,
  TRANSICOES_AVALIACAO,
  TRANSICOES_FORMACAO,
} from './rh.interface';
import type {
  CreateColaboradorInput,
  UpdateColaboradorInput,
  FilterColaboradorInput,
  CreateAusenciaInput,
  UpdateAusenciaInput,
  CreateFeriasInput,
  CreateSolicitacaoFeriasInput,
  AprovarSolicitacaoFeriasInput,
  CreateRegistoAssiduidadeInput,
  FilterAssiduidadeInput,
  CreateAvaliacaoInput,
  UpdateAvaliacaoInput,
  CreateFormacaoInput,
  UpdateFormacaoInput,
  AdicionarDocumentoColaboradorInput,
} from '@/lib/validations/rh';

// ─────────────────────────────────────────────────────────────────────────────
// Utilitário partilhado: validação de transição de estado
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Valida a transição de estado e lança BusinessRuleError se inválida.
 * Exportado para testes e reutilização.
 */
export function transitar(
  mapa: Record<string, string[]>,
  estadoActual: string,
  novoEstado: string,
  codigo = 'TRANSICAO_INVALIDA',
  mensagem?: string,
): void {
  const permitidas = mapa[estadoActual] ?? [];
  if (!permitidas.includes(novoEstado)) {
    throw new BusinessRuleError(
      codigo,
      mensagem ?? `Transição de '${estadoActual}' para '${novoEstado}' não é permitida`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ColaboradorService
// ─────────────────────────────────────────────────────────────────────────────

/**
 * #160 — o `Colaborador` tem `@@unique([tenantId, codigo|nuit|bi|email])`, que não olha para
 * `deletedAt` (o arquivado continua a ocupar o valor). Traduz-se o P2002 da própria escrita — é o
 * único sítio que também apanha a corrida — para uma regra de negócio por campo, com
 * `details.fieldErrors` no formato que os formulários passam ao `form.setError`.
 */
const CAMPOS_UNICOS_COLABORADOR = [
  ['codigo', 'código'],
  ['nuit', 'NUIT'],
  ['bi', 'BI'],
  ['email', 'email'],
] as const;

async function comUnicidadeColaborador<T>(escrever: () => Promise<T>): Promise<T> {
  try {
    return await escrever();
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') throw e;
    // Com o driver-adapter os campos vêm em `meta.driverAdapterError`; sem ele, em `meta.target`.
    const meta = JSON.stringify(e.meta ?? {});
    const violado = CAMPOS_UNICOS_COLABORADOR.find(([campo]) =>
      new RegExp(`(^|[^A-Za-z])${campo}([^A-Za-z]|$)`).test(meta),
    );
    if (!violado) throw e;
    const [campo, rotulo] = violado;
    const mensagem = `Já existe um colaborador com este ${rotulo}.`;
    throw new BusinessRuleError(`COLABORADOR_${campo.toUpperCase()}_DUPLICADO`, mensagem, {
      fieldErrors: { [campo]: [mensagem] },
    });
  }
}

export const ColaboradorService = {
  async criar(input: CreateColaboradorInput, ctx: Ctx): Promise<{ id: string }> {
    const colaborador = await comUnicidadeColaborador(() =>
      prisma.colaborador.create({
        data: {
          tenantId: ctx.tenantId,
          codigo: input.codigo,
          nome: input.nome,
          dataNascimento: input.dataNascimento,
          genero: input.genero,
          estadoCivil: input.estadoCivil,
          numeroDependentes: input.numeroDependentes,
          nacionalidade: input.nacionalidade,
          naturalidadeProvincia: input.naturalidadeProvincia,
          naturalidadeDistrito: input.naturalidadeDistrito,
          bi: input.bi,
          nuit: input.nuit,
          niss: input.niss,
          email: input.email,
          telefone: input.telefone,
          telefoneAlternativo: input.telefoneAlternativo,
          enderecoRua: input.enderecoRua,
          enderecoNumero: input.enderecoNumero,
          enderecoBairro: input.enderecoBairro,
          enderecoCidade: input.enderecoCidade,
          enderecoProvincia: input.enderecoProvincia,
          enderecoCodigoPostal: input.enderecoCodigoPostal,
          emergenciaNome: input.emergenciaNome,
          emergenciaParentesco: input.emergenciaParentesco,
          emergenciaTelefone: input.emergenciaTelefone,
          fotoUrl: input.fotoUrl,
          departamentoId: input.departamentoId,
          cargoId: input.cargoId,
          supervisorId: input.supervisorId,
          dataAdmissao: input.dataAdmissao,
          status: input.status ?? 'PERIODO_EXPERIMENTAL',
          tipoContrato: input.tipoContrato,
          regimeTrabalho: input.regimeTrabalho,
          horarioTrabalho: input.horarioTrabalho,
          salarioBase: input.salarioBase,
          subsidioAlimentacao: input.subsidioAlimentacao,
          subsidioTransporte: input.subsidioTransporte,
          subsidioHabitacao: input.subsidioHabitacao,
          subsidiosOutros: input.subsidiosOutros,
          localizacao: input.localizacao,
          bancoBanco: input.bancoBanco,
          bancoNib: input.bancoNib,
          bancoTitular: input.bancoTitular,
          nivelAcesso: input.nivelAcesso ?? 'USUARIO',
          observacoes: input.observacoes,
        },
        select: { id: true },
      }),
    );
    return { id: colaborador.id };
  },

  async actualizar(id: string, input: UpdateColaboradorInput, ctx: Ctx): Promise<{ id: string }> {
    const existente = await prisma.colaborador.findFirst({
      where: { id, tenantId: ctx.tenantId, deletedAt: null },
      select: { id: true },
    });
    if (!existente) throw new NotFoundError('Colaborador não encontrado');

    await comUnicidadeColaborador(() =>
      prisma.colaborador.update({
        where: { id },
        data: {
          nome: input.nome,
          email: input.email,
          telefone: input.telefone,
          tipoContrato: input.tipoContrato,
          regimeTrabalho: input.regimeTrabalho,
          departamentoId: input.departamentoId,
          cargoId: input.cargoId,
          supervisorId: input.supervisorId,
          salarioBase: input.salarioBase,
          subsidioAlimentacao: input.subsidioAlimentacao,
          subsidioTransporte: input.subsidioTransporte,
          subsidioHabitacao: input.subsidioHabitacao,
          subsidiosOutros: input.subsidiosOutros,
          numeroDependentes: input.numeroDependentes,
          horarioTrabalho: input.horarioTrabalho,
          localizacao: input.localizacao,
          nivelAcesso: input.nivelAcesso,
          observacoes: input.observacoes,
          fotoUrl: input.fotoUrl,
        },
      }),
    );
    return { id };
  },

  async transitarStatus(id: string, novoStatus: string, ctx: Ctx): Promise<void> {
    const colaborador = await prisma.colaborador.findFirst({
      where: { id, tenantId: ctx.tenantId, deletedAt: null },
      select: { status: true },
    });
    if (!colaborador) throw new NotFoundError('Colaborador não encontrado');

    transitar(TRANSICOES_COLABORADOR, colaborador.status, novoStatus);

    await prisma.colaborador.update({
      where: { id },
      data: {
        status: novoStatus as never,
        ...(novoStatus === 'INACTIVO' ? { dataDemissao: new Date() } : {}),
      },
    });
  },

  async arquivar(id: string, ctx: Ctx): Promise<void> {
    const existente = await prisma.colaborador.findFirst({
      where: { id, tenantId: ctx.tenantId, deletedAt: null },
      select: { id: true },
    });
    if (!existente) throw new NotFoundError('Colaborador não encontrado');
    await prisma.colaborador.update({ where: { id }, data: { deletedAt: new Date() } });
  },

  async listar(filter: FilterColaboradorInput, ctx: Ctx) {
    return paginate(
      (a) =>
        prisma.colaborador.findMany({
          ...a,
          where: {
            tenantId: ctx.tenantId,
            deletedAt: null,
            ...(filter.status ? { status: filter.status } : {}),
            ...(filter.departamentoId ? { departamentoId: filter.departamentoId } : {}),
            ...(filter.cargoId ? { cargoId: filter.cargoId } : {}),
            ...(filter.search
              ? { OR: [{ nome: { contains: filter.search, mode: 'insensitive' } }, { codigo: { contains: filter.search, mode: 'insensitive' } }] }
              : {}),
          },
          select: { id: true, codigo: true, nome: true, status: true, departamentoId: true, cargoId: true, email: true },
        }),
      { cursor: filter.cursor, take: filter.take, orderBy: { nome: 'asc' } },
    );
  },

  /** KPI (#104): colaboradores não apagados, opcionalmente por estado — o universo de `listar`. */
  async contar(filter: { status?: FilterColaboradorInput['status'] }, ctx: Ctx): Promise<number> {
    return prisma.colaborador.count({
      where: {
        tenantId: ctx.tenantId,
        deletedAt: null,
        ...(filter.status ? { status: filter.status } : {}),
      },
    });
  },

  async obter(id: string, ctx: Ctx) {
    const c = await prisma.colaborador.findFirst({
      where: { id, tenantId: ctx.tenantId, deletedAt: null },
      include: {
        departamento: { select: { id: true, nome: true } },
        cargo: { select: { id: true, nome: true } },
        formacaoAcademica: true,
      },
    });
    if (!c) throw new NotFoundError('Colaborador não encontrado');
    return c;
  },

  /** Departamentos e cargos activos do tenant, para os selectores do formulário. */
  async listarOpcoes(ctx: Ctx) {
    const where = { tenantId: ctx.tenantId, ativo: true };
    const [departamentos, cargos] = await Promise.all([
      prisma.departamento.findMany({ where, orderBy: { nome: 'asc' }, select: { id: true, nome: true } }),
      prisma.cargo.findMany({
        where,
        orderBy: { nome: 'asc' },
        select: { id: true, nome: true, departamentoId: true },
      }),
    ]);
    return { departamentos, cargos };
  },

  /**
   * #163 — regista o metadado de um documento carregado pelo presign (ADR-0017). O colaborador
   * tem de ser do tenant e não arquivado (senão 404); a ref tem de resolver para uma key sob o
   * prefixo do tenant (travão B2, como `fornecedorService.adicionarDocumento`).
   */
  async adicionarDocumento(input: AdicionarDocumentoColaboradorInput, ctx: Ctx) {
    const colaborador = await prisma.colaborador.findFirst({
      where: { id: input.colaboradorId, tenantId: ctx.tenantId, deletedAt: null },
      select: { id: true },
    });
    if (!colaborador) throw new NotFoundError('Colaborador não encontrado');

    const key = urlRefParaKey(input.url);
    if (!key || !key.startsWith(prefixoTenant(ctx.tenantId))) {
      throw new BusinessRuleError(
        'STORAGE_KEY_CROSS_TENANT',
        'A referência de armazenamento do documento não pertence a esta empresa',
      );
    }
    // #750: a key é a da pasta deste colaborador (a que o presign deriva). Sem isto, registar a ref
    // de outro ficheiro da empresa dava acesso a ele e, com a remoção, apagava-o.
    if (!keyDoRecurso(key, { tenantId: ctx.tenantId, recurso: 'colaborador', recursoId: colaborador.id })) {
      throw new BusinessRuleError(
        'STORAGE_KEY_OUTRO_REGISTO',
        'A referência de armazenamento do documento não pertence a este colaborador',
      );
    }

    return prisma.documentoColaborador.create({
      data: {
        tenantId: ctx.tenantId,
        colaboradorId: colaborador.id,
        tipo: input.tipo,
        nome: input.nome,
        url: input.url,
        storageKey: key,
        tamanho: input.tamanho ?? null,
      },
      select: { id: true, tipo: true, nome: true, dataUpload: true, tamanho: true },
    });
  },

  /** #163 — documentos do colaborador (do tenant), do mais recente para o mais antigo. */
  async listarDocumentos(colaboradorId: string, ctx: Ctx) {
    const colaborador = await prisma.colaborador.findFirst({
      where: { id: colaboradorId, tenantId: ctx.tenantId, deletedAt: null },
      select: { id: true },
    });
    if (!colaborador) throw new NotFoundError('Colaborador não encontrado');
    return prisma.documentoColaborador.findMany({
      where: { tenantId: ctx.tenantId, colaboradorId, deletedAt: null },
      orderBy: [{ dataUpload: 'desc' }, { id: 'desc' }],
      select: { id: true, tipo: true, nome: true, dataUpload: true, tamanho: true },
    });
  },

  /**
   * #750 — remove o documento e apaga o ficheiro (armazenamento primeiro: `apagarFicheiroPessoal`).
   * Não exige o colaborador activo: os documentos de um ex-colaborador também se removem.
   *
   * `ficheiroApagado: false` quando não há ficheiro nosso para apagar — uma ligação externa, uma
   * key fora da pasta do colaborador, ou um ficheiro que outro registo ainda usa. O trilho leva o id, o tipo e o
   * colaborador, sem o nome do ficheiro: o `AuditLog` é append-only e nada lá se apaga depois.
   */
  async removerDocumento(documentoId: string, ctx: Ctx): Promise<{ ficheiroApagado: boolean }> {
    const doc = await prisma.documentoColaborador.findFirst({
      where: { id: documentoId, tenantId: ctx.tenantId, deletedAt: null },
      select: { id: true, colaboradorId: true, tipo: true, url: true, storageKey: true },
    });
    if (!doc) throw new NotFoundError('Documento não encontrado');

    const key = doc.storageKey ?? urlRefParaKey(doc.url);
    const ficheiroApagado =
      !!key &&
      keyDoRecurso(key, { tenantId: ctx.tenantId, recurso: 'colaborador', recursoId: doc.colaboradorId }) &&
      !(await ficheiroUsadoPorOutro(key, doc.id, ctx));
    if (ficheiroApagado) {
      await apagarFicheiroPessoal(
        key,
        { entidade: 'DocumentoColaborador', id: doc.id },
        'Não foi possível apagar o ficheiro no armazenamento. O documento não foi removido; tente novamente.',
      );
    }

    await prisma.$transaction(async (tx) => {
      const deletedAt = new Date();
      const { count } = await tx.documentoColaborador.updateMany({
        where: { id: doc.id, tenantId: ctx.tenantId, deletedAt: null },
        data: { deletedAt },
      });
      // Duplo clique: o outro pedido já o removeu e já deixou o registo no trilho.
      if (count === 0) return;
      await registarAuditoriaEmTx(
        tx,
        {
          entidade: 'DocumentoColaborador',
          entidadeId: doc.id,
          accao: 'DELETE',
          antes: { colaboradorId: doc.colaboradorId, tipo: doc.tipo },
          depois: { deletedAt, ficheiroApagado },
          operacao: 'REMOVER_DOCUMENTO',
        },
        ctx,
      );
    });
    return { ficheiroApagado };
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// FeriasService — saldo gerido transaccionalmente
// ─────────────────────────────────────────────────────────────────────────────

export const FeriasService = {
  async iniciarPeriodo(input: CreateFeriasInput, ctx: Ctx): Promise<{ id: string }> {
    // #156 — o colaboradorId vem do cliente: de outro tenant é 404, nunca um período alheio.
    const colaborador = await prisma.colaborador.findFirst({
      where: { id: input.colaboradorId, tenantId: ctx.tenantId, deletedAt: null },
      select: { id: true },
    });
    if (!colaborador) throw new NotFoundError('Colaborador não encontrado');

    const ferias = await prisma.ferias.create({
      data: {
        tenantId: ctx.tenantId,
        colaboradorId: input.colaboradorId,
        periodoAquisitivoInicio: input.periodoAquisitivoInicio,
        periodoAquisitivoFim: input.periodoAquisitivoFim,
        diasDisponiveis: input.diasDisponiveis,
        diasUsados: 0,
      },
      select: { id: true },
    });
    return { id: ferias.id };
  },

  async solicitar(input: CreateSolicitacaoFeriasInput, ctx: Ctx): Promise<{ id: string }> {
    const ferias = await prisma.ferias.findFirst({
      where: { id: input.feriasId, tenantId: ctx.tenantId },
      select: { diasDisponiveis: true, diasUsados: true },
    });
    if (!ferias) throw new NotFoundError('Período de férias não encontrado');

    const diasPendentes = await prisma.solicitacaoFerias.aggregate({
      where: { feriasId: input.feriasId, status: 'PENDENTE', tenantId: ctx.tenantId },
      _sum: { diasSolicitados: true },
    });

    const diasDisponiveis =
      ferias.diasDisponiveis -
      ferias.diasUsados -
      (diasPendentes._sum.diasSolicitados ?? 0);

    if (input.diasSolicitados > diasDisponiveis) {
      throw new BusinessRuleError(
        'SALDO_FERIAS_INSUFICIENTE',
        `Saldo disponível (${diasDisponiveis} dias) insuficiente para ${input.diasSolicitados} dias solicitados`,
      );
    }

    const sol = await prisma.solicitacaoFerias.create({
      data: {
        tenantId: ctx.tenantId,
        feriasId: input.feriasId,
        dataInicio: input.dataInicio,
        dataFim: input.dataFim,
        diasSolicitados: input.diasSolicitados,
        tipo: input.tipo,
        status: 'PENDENTE',
        observacoes: input.observacoes,
        solicitadoPorId: ctx.userId,
      },
      select: { id: true },
    });
    return { id: sol.id };
  },

  async aprovar(input: AprovarSolicitacaoFeriasInput, ctx: Ctx): Promise<void> {
    await prisma.$transaction(async (tx) => {
      const sol = await tx.solicitacaoFerias.findFirst({
        where: { id: input.solicitacaoId, tenantId: ctx.tenantId },
        select: { status: true, feriasId: true, diasSolicitados: true },
      });
      if (!sol) throw new NotFoundError('Solicitação não encontrada');

      transitar(TRANSICOES_SOLICITACAO_FERIAS, sol.status, input.status);

      // #156 — guarda de estado na própria escrita: duas aprovações em corrida leem ambas
      // PENDENTE, só uma muda a linha e só essa desconta o saldo.
      const { count } = await tx.solicitacaoFerias.updateMany({
        where: { id: input.solicitacaoId, tenantId: ctx.tenantId, status: sol.status },
        data: {
          status: input.status,
          aprovadoPorId: ctx.userId,
          dataAprovacao: new Date(),
          motivoRejeicao: input.status === 'REJEITADA' ? input.motivoRejeicao : null,
        },
      });
      if (count === 0) {
        throw new BusinessRuleError('TRANSICAO_INVALIDA', 'O pedido de férias já não está pendente');
      }

      // Descontar do saldo apenas ao APROVAR
      if (input.status === 'APROVADA') {
        await tx.ferias.update({
          where: { id: sol.feriasId },
          data: { diasUsados: { increment: sol.diasSolicitados } },
        });
      }
    });
  },

  /**
   * #156 — cancelamento pelo próprio: só quem submeteu o pedido, e só enquanto PENDENTE
   * (um APROVADO devolveria dias ao saldo sem o aprovador). Pedidos sem solicitante
   * gravado (anteriores à coluna) não são cancelados por ninguém.
   */
  async cancelarSolicitacao(solicitacaoId: string, ctx: Ctx): Promise<void> {
    const sol = await prisma.solicitacaoFerias.findFirst({
      where: { id: solicitacaoId, tenantId: ctx.tenantId },
      select: { status: true, solicitadoPorId: true },
    });
    if (!sol) throw new NotFoundError('Solicitação não encontrada');

    if (!sol.solicitadoPorId || sol.solicitadoPorId !== ctx.userId) {
      throw new BusinessRuleError(
        'SOLICITACAO_FERIAS_ALHEIA',
        'Só quem submeteu o pedido de férias o pode cancelar',
      );
    }
    if (sol.status !== 'PENDENTE') {
      throw new BusinessRuleError(
        'TRANSICAO_INVALIDA',
        'Só um pedido de férias pendente pode ser cancelado',
      );
    }
    transitar(TRANSICOES_SOLICITACAO_FERIAS, sol.status, 'CANCELADA');

    const { count } = await prisma.solicitacaoFerias.updateMany({
      where: { id: solicitacaoId, tenantId: ctx.tenantId, status: 'PENDENTE' },
      data: { status: 'CANCELADA' },
    });
    if (count === 0) {
      throw new BusinessRuleError('TRANSICAO_INVALIDA', 'O pedido de férias já não está pendente');
    }
  },

  async obterSaldo(
    colaboradorId: string,
    ctx: Ctx,
  ): Promise<{ diasDisponiveis: number; diasUsados: number; diasPendentes: number }> {
    const ferias = await prisma.ferias.findFirst({
      where: { colaboradorId, tenantId: ctx.tenantId },
      orderBy: { periodoAquisitivoInicio: 'desc' },
      select: { diasDisponiveis: true, diasUsados: true, id: true },
    });
    if (!ferias) return { diasDisponiveis: 0, diasUsados: 0, diasPendentes: 0 };

    const pendentes = await prisma.solicitacaoFerias.aggregate({
      where: { feriasId: ferias.id, status: 'PENDENTE', tenantId: ctx.tenantId },
      _sum: { diasSolicitados: true },
    });

    return {
      diasDisponiveis: ferias.diasDisponiveis,
      diasUsados: ferias.diasUsados,
      diasPendentes: pendentes._sum.diasSolicitados ?? 0,
    };
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// AusenciaService
// ─────────────────────────────────────────────────────────────────────────────

export const AusenciaService = {
  async registar(input: CreateAusenciaInput, ctx: Ctx): Promise<{ id: string }> {
    const dias = Math.ceil(
      (input.dataFim.getTime() - input.dataInicio.getTime()) / (1000 * 60 * 60 * 24),
    ) + 1;

    const ausencia = await prisma.ausencia.create({
      data: {
        tenantId: ctx.tenantId,
        colaboradorId: input.colaboradorId,
        tipo: input.tipo,
        dataInicio: input.dataInicio,
        dataFim: input.dataFim,
        diasAusencia: dias,
        justificada: input.justificada ?? false,
        justificativa: input.justificativa,
        status: 'PENDENTE',
        observacoes: input.observacoes,
      },
      select: { id: true },
    });
    return { id: ausencia.id };
  },

  async aprovar(id: string, input: UpdateAusenciaInput, ctx: Ctx): Promise<void> {
    const ausencia = await prisma.ausencia.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { status: true },
    });
    if (!ausencia) throw new NotFoundError('Ausência não encontrada');

    transitar(TRANSICOES_AUSENCIA, ausencia.status, input.status);

    const motivoRejeicao = input.motivoRejeicao?.trim();
    if (input.status === 'REJEITADA' && !motivoRejeicao) {
      throw new BusinessRuleError('MOTIVO_REJEICAO_OBRIGATORIO', 'Motivo de rejeição é obrigatório');
    }

    await prisma.ausencia.update({
      where: { id },
      data: {
        status: input.status,
        aprovadoPorId: ctx.userId,
        dataAprovacao: new Date(),
        ...(input.status === 'REJEITADA' ? { motivoRejeicao } : {}),
        observacoes: input.observacoes,
      },
    });
  },

  async listar(
    filter: {
      colaboradorId?: string;
      status?: string;
      dataInicio?: Date;
      dataFim?: Date;
      cursor?: string;
      take?: number;
    },
    ctx: Ctx,
  ) {
    return paginate(
      (a) =>
        prisma.ausencia.findMany({
          ...a,
          where: {
            tenantId: ctx.tenantId,
            ...(filter.colaboradorId ? { colaboradorId: filter.colaboradorId } : {}),
            ...(filter.status ? { status: filter.status as never } : {}),
            ...(filter.dataInicio ? { dataInicio: { gte: filter.dataInicio } } : {}),
            ...(filter.dataFim ? { dataFim: { lte: filter.dataFim } } : {}),
          },
          select: { id: true, colaboradorId: true, tipo: true, status: true, dataInicio: true, dataFim: true, diasAusencia: true },
        }),
      { cursor: filter.cursor, take: filter.take ?? 25, orderBy: { dataInicio: 'desc' } },
    );
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// AssiduidadeService
// ─────────────────────────────────────────────────────────────────────────────

export const AssiduidadeService = {
  async registar(input: CreateRegistoAssiduidadeInput, ctx: Ctx): Promise<{ id: string }> {
    // Unicidade: um registo por colaborador+data (schema: @@unique([tenantId, colaboradorId, data]))
    const existente = await prisma.registoAssiduidade.findUnique({
      where: {
        tenantId_colaboradorId_data: {
          tenantId: ctx.tenantId,
          colaboradorId: input.colaboradorId,
          data: input.data,
        },
      },
      select: { id: true },
    });
    if (existente) {
      throw new BusinessRuleError(
        'REGISTO_DUPLICADO',
        'Já existe um registo de assiduidade para este colaborador nesta data',
      );
    }

    const horasTrabalhadas =
      (input.saida.getTime() - input.entrada.getTime()) / (1000 * 60 * 60);
    const horasExtras = Math.max(0, horasTrabalhadas - 8);

    const registo = await prisma.registoAssiduidade.create({
      data: {
        tenantId: ctx.tenantId,
        colaboradorId: input.colaboradorId,
        data: input.data,
        entrada: input.entrada,
        saidaAlmoco: input.saidaAlmoco,
        retornoAlmoco: input.retornoAlmoco,
        saida: input.saida,
        horasTrabalhadas,
        horasExtras,
        atrasos: 0, // DB default; schema não expõe atrasos no input
        tipo: input.tipo,
        observacoes: input.observacoes,
      },
      select: { id: true },
    });
    return { id: registo.id };
  },

  async listar(filter: FilterAssiduidadeInput, ctx: Ctx) {
    return paginate(
      (a) =>
        prisma.registoAssiduidade.findMany({
          ...a,
          where: {
            tenantId: ctx.tenantId,
            ...(filter.colaboradorId ? { colaboradorId: filter.colaboradorId } : {}),
            ...(filter.tipo ? { tipo: filter.tipo } : {}),
            ...(filter.dataInicio || filter.dataFim
              ? {
                  data: {
                    ...(filter.dataInicio ? { gte: filter.dataInicio } : {}),
                    ...(filter.dataFim ? { lte: filter.dataFim } : {}),
                  },
                }
              : {}),
          },
          include: { colaborador: { select: { nome: true } } },
        }),
      { cursor: filter.cursor, take: filter.take, orderBy: { data: 'desc' } },
    );
  },

  async obter(id: string, ctx: Ctx) {
    const r = await prisma.registoAssiduidade.findFirst({
      where: { id, tenantId: ctx.tenantId },
      include: { colaborador: { select: { id: true, nome: true, codigo: true } } },
    });
    if (!r) throw new NotFoundError('Registo de assiduidade não encontrado');
    return r;
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// AvaliacaoService
// ─────────────────────────────────────────────────────────────────────────────

export const AvaliacaoService = {
  async criar(input: CreateAvaliacaoInput, ctx: Ctx): Promise<{ id: string }> {
    const avaliacao = await prisma.$transaction(async (tx) => {
      // O avaliador é o Colaborador do utilizador da sessão; a correspondência User↔Colaborador
      // faz-se por email, no mesmo tenant (como nas comissões do payroll). #155
      const user = await tx.user.findFirst({
        where: { id: ctx.userId, tenantId: ctx.tenantId },
        select: { email: true },
      });
      const avaliador = user
        ? await tx.colaborador.findFirst({
            where: { tenantId: ctx.tenantId, email: user.email },
            select: { id: true },
          })
        : null;
      if (!avaliador) {
        throw new BusinessRuleError(
          'AVALIADOR_SEM_COLABORADOR',
          'O seu utilizador não tem um colaborador associado nesta empresa (o email tem de coincidir). Peça aos Recursos Humanos que o registe como colaborador para poder avaliar.',
        );
      }
      if (avaliador.id === input.colaboradorId) {
        throw new BusinessRuleError('AUTO_AVALIACAO', 'O colaborador não pode avaliar-se a si próprio');
      }

      const av = await tx.avaliacao.create({
        data: {
          tenantId: ctx.tenantId,
          colaboradorId: input.colaboradorId,
          avaliadorId: avaliador.id,
          periodo: input.periodo,
          tipo: input.tipo,
          status: 'PENDENTE',
          dataInicio: input.dataInicio,
          pontosFortes: input.pontosFortes ?? [],
          pontosDesenvolvimento: input.pontosDesenvolvimento ?? [],
          planoAcao: input.planoAcao ?? [],
          comentarios: input.comentarios,
        },
        select: { id: true },
      });

      // Criar critérios
      if (input.criterios?.length) {
        await tx.criterioAvaliacao.createMany({
          data: input.criterios.map((c) => ({
            tenantId: ctx.tenantId,
            avaliacaoId: av.id,
            nome: c.nome,
            descricao: c.descricao,
            peso: c.peso,
            nota: c.nota,
            comentario: c.comentario,
          })),
        });
      }
      return av;
    });
    return { id: avaliacao.id };
  },

  async actualizar(id: string, input: UpdateAvaliacaoInput, ctx: Ctx): Promise<void> {
    const existente = await prisma.avaliacao.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { status: true },
    });
    if (!existente) throw new NotFoundError('Avaliação não encontrada');

    await prisma.avaliacao.update({
      where: { id },
      data: {
        criterios: input.criterios
          ? {
              deleteMany: {},
              createMany: {
                data: input.criterios.map((c) => ({
                  tenantId: ctx.tenantId,
                  avaliacaoId: id,
                  nome: c.nome,
                  descricao: c.descricao,
                  peso: c.peso,
                  nota: c.nota,
                  comentario: c.comentario,
                })),
              },
            }
          : undefined,
        pontosFortes: input.pontosFortes,
        pontosDesenvolvimento: input.pontosDesenvolvimento,
        planoAcao: input.planoAcao,
        comentarios: input.comentarios,
        dataConclusao: input.dataConclusao,
      },
    });
  },

  async listar(
    filter: {
      status?: string;
      tipo?: string;
      colaboradorId?: string;
      periodo?: string;
      cursor?: string;
      take?: number;
    },
    ctx: Ctx,
  ) {
    return paginate(
      (a) =>
        prisma.avaliacao.findMany({
          ...a,
          where: {
            tenantId: ctx.tenantId,
            ...(filter.status ? { status: filter.status as never } : {}),
            ...(filter.tipo ? { tipo: filter.tipo as never } : {}),
            ...(filter.colaboradorId ? { colaboradorId: filter.colaboradorId } : {}),
            ...(filter.periodo ? { periodo: filter.periodo } : {}),
          },
          include: {
            colaborador: { select: { nome: true } },
            avaliador: { select: { nome: true } },
          },
        }),
      { cursor: filter.cursor, take: filter.take ?? 25, orderBy: { dataInicio: 'desc' } },
    );
  },

  async obter(id: string, ctx: Ctx) {
    const av = await prisma.avaliacao.findFirst({
      where: { id, tenantId: ctx.tenantId },
      include: {
        colaborador: { select: { id: true, nome: true, codigo: true } },
        avaliador: { select: { id: true, nome: true, codigo: true } },
        criterios: true,
      },
    });
    if (!av) throw new NotFoundError('Avaliação não encontrada');
    return av;
  },

  async transitarStatus(id: string, novoStatus: string, ctx: Ctx): Promise<void> {
    const avaliacao = await prisma.avaliacao.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { status: true, criterios: { select: { nota: true, peso: true } } },
    });
    if (!avaliacao) throw new NotFoundError('Avaliação não encontrada');

    transitar(TRANSICOES_AVALIACAO, avaliacao.status, novoStatus);

    let notaFinal: number | undefined;
    if (novoStatus === 'CONCLUIDA' && avaliacao.criterios.length > 0) {
      const pesoTotal = avaliacao.criterios.reduce((s, c) => s + Number(c.peso), 0);
      notaFinal =
        avaliacao.criterios.reduce((s, c) => s + Number(c.nota) * Number(c.peso), 0) /
        (pesoTotal || 1);
    }

    await prisma.avaliacao.update({
      where: { id },
      data: {
        status: novoStatus as never,
        ...(notaFinal !== undefined ? { notaFinal } : {}),
        ...(novoStatus === 'CONCLUIDA' ? { dataConclusao: new Date() } : {}),
      },
    });
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// FormacaoService
// ─────────────────────────────────────────────────────────────────────────────

export const FormacaoService = {
  async criar(input: CreateFormacaoInput, ctx: Ctx): Promise<{ id: string }> {
    const formacao = await prisma.formacao.create({
      data: {
        tenantId: ctx.tenantId,
        titulo: input.titulo,
        descricao: input.descricao,
        categoria: input.categoria,
        instrutor: input.instrutor,
        cargaHoraria: input.cargaHoraria,
        dataInicio: input.dataInicio,
        dataFim: input.dataFim,
        local: input.local,
        modalidade: input.modalidade,
        vagasDisponiveis: input.vagasDisponiveis,
        status: 'PLANEADA',
        custoTotal: input.custoTotal,
        observacoes: input.observacoes,
      },
      select: { id: true },
    });
    return { id: formacao.id };
  },

  async actualizar(id: string, input: UpdateFormacaoInput, ctx: Ctx): Promise<void> {
    const existente = await prisma.formacao.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { status: true },
    });
    if (!existente) throw new NotFoundError('Formação não encontrada');
    if (existente.status === 'CONCLUIDA' || existente.status === 'CANCELADA') {
      throw new BusinessRuleError('FORMACAO_FECHADA', 'Não é possível editar uma formação concluída ou cancelada');
    }

    await prisma.formacao.update({
      where: { id },
      data: {
        titulo: input.titulo,
        descricao: input.descricao,
        dataInicio: input.dataInicio,
        dataFim: input.dataFim,
        local: input.local,
        vagasDisponiveis: input.vagasDisponiveis,
        custoTotal: input.custoTotal,
        observacoes: input.observacoes,
      },
    });
  },

  async transitarStatus(id: string, novoStatus: string, ctx: Ctx): Promise<void> {
    const formacao = await prisma.formacao.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { status: true },
    });
    if (!formacao) throw new NotFoundError('Formação não encontrada');

    transitar(TRANSICOES_FORMACAO, formacao.status, novoStatus);

    await prisma.formacao.update({
      where: { id },
      data: { status: novoStatus as never },
    });
  },

  async inscreverColaborador(
    formacaoId: string,
    colaboradorId: string,
    ctx: Ctx,
  ): Promise<{ id: string }> {
    const formacao = await prisma.formacao.findFirst({
      where: { id: formacaoId, tenantId: ctx.tenantId },
      select: { status: true, vagasDisponiveis: true, _count: { select: { participantes: true } } },
    });
    if (!formacao) throw new NotFoundError('Formação não encontrada');
    if (formacao.status !== 'PLANEADA' && formacao.status !== 'EM_ANDAMENTO') {
      throw new BusinessRuleError('FORMACAO_FECHADA', 'Formação não aceita inscrições');
    }
    if (formacao._count.participantes >= formacao.vagasDisponiveis) {
      throw new BusinessRuleError('VAGAS_ESGOTADAS', 'Não há vagas disponíveis nesta formação');
    }

    const participante = await prisma.participanteFormacao.create({
      data: {
        tenantId: ctx.tenantId,
        formacaoId,
        colaboradorId,
        status: 'INSCRITO',
      },
      select: { id: true },
    });
    return { id: participante.id };
  },

  async listar(filter: { search?: string; status?: string; cursor?: string; take?: number }, ctx: Ctx) {
    return paginate(
      (a) =>
        prisma.formacao.findMany({
          ...a,
          where: {
            tenantId: ctx.tenantId,
            ...(filter.status ? { status: filter.status as never } : {}),
            ...(filter.search ? { titulo: { contains: filter.search, mode: 'insensitive' } } : {}),
          },
          select: { id: true, titulo: true, status: true, dataInicio: true, dataFim: true, vagasDisponiveis: true, _count: { select: { participantes: true } } },
        }),
      { cursor: filter.cursor, take: filter.take ?? 25, orderBy: { dataInicio: 'asc' } },
    );
  },

  async obter(id: string, ctx: Ctx) {
    const formacao = await prisma.formacao.findFirst({
      where: { id, tenantId: ctx.tenantId },
      include: {
        participantes: {
          include: {
            colaborador: { select: { id: true, nome: true, codigo: true } },
          },
          orderBy: { dataInscricao: 'asc' },
        },
      },
    });
    if (!formacao) throw new NotFoundError('Formação não encontrada');
    return formacao;
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Leituras das páginas de RH (#746 — movidas tal e qual das page.tsx)
// ─────────────────────────────────────────────────────────────────────────────

type FiltroPaginaCursor = { cursor?: string; take: number };

/** Colaboradores activos para escolher num formulário (assiduidade, avaliação, formação). */
export async function listarColaboradoresActivosParaEscolha(ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.colaborador.findMany({
    where: { tenantId, status: 'ACTIVO' },
    select: { id: true, nome: true, codigo: true },
    orderBy: { nome: 'asc' },
  });
}

/** `/rh` — KPIs do painel. */
export async function kpisPainelRh(ctx: Ctx) {
  const { tenantId } = ctx;
  const hoje = new Date();

  const [
    totalColaboradores,
    activos,
    inactivos,
    feriasPendentes,
    avaliacoesPendentes,
    ausenciasHoje,
  ] = await Promise.all([
    prisma.colaborador.count({ where: { tenantId } }),
    prisma.colaborador.count({ where: { tenantId, status: 'ACTIVO' } }),
    prisma.colaborador.count({ where: { tenantId, status: { not: 'ACTIVO' } } }),
    prisma.solicitacaoFerias.count({
      where: { tenantId, status: 'PENDENTE' },
    }),
    prisma.avaliacao.count({
      where: { tenantId, status: 'PENDENTE' },
    }),
    prisma.ausencia.count({
      where: {
        tenantId,
        dataInicio: { lte: hoje },
        dataFim: { gte: hoje },
      },
    }),
  ]);
  return { totalColaboradores, activos, inactivos, feriasPendentes, avaliacoesPendentes, ausenciasHoje };
}

/** `/rh` — os cinco colaboradores activos mais recentes. */
export async function listarColaboradoresRecentes(ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.colaborador.findMany({
    where: { tenantId, status: 'ACTIVO' },
    select: {
      id: true,
      nome: true,
      codigo: true,
      cargo: { select: { nome: true } },
      departamento: { select: { nome: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });
}

/** `/rh/assiduidade` — KPIs do mês corrente. */
export async function kpisAssiduidadeMes(ctx: Ctx) {
  const { tenantId } = ctx;
  const hoje = new Date();
  const inicioPeriodo = new Date(hoje.getFullYear(), hoje.getMonth(), 1);

  const [totalMes, normais, ausencias] = await Promise.all([
    prisma.registoAssiduidade.count({
      where: { tenantId, data: { gte: inicioPeriodo } },
    }),
    prisma.registoAssiduidade.count({
      where: { tenantId, tipo: 'NORMAL', data: { gte: inicioPeriodo } },
    }),
    prisma.registoAssiduidade.count({
      where: { tenantId, tipo: 'AUSENCIA', data: { gte: inicioPeriodo } },
    }),
  ]);
  return { totalMes, normais, ausencias };
}

/** `/producao/mao-obra` — KPIs (presenças de hoje, colaboradores activos). */
export async function kpisMaoObra(ctx: Ctx) {
  const { tenantId } = ctx;
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const amanha = new Date(hoje);
  amanha.setDate(amanha.getDate() + 1);

  const [presencasHoje, totalColaboradores] = await Promise.all([
    prisma.registoAssiduidade.count({
      where: { tenantId, data: { gte: hoje, lt: amanha } },
    }),
    prisma.colaborador.count({
      where: { tenantId, status: 'ACTIVO' },
    }),
  ]);
  return { presencasHoje, totalColaboradores };
}

/** `/producao/mao-obra` — tabela de registos de assiduidade. */
export async function listarAssiduidadeMaoObra(filtros: FiltroPaginaCursor & { tipo?: string }, ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.registoAssiduidade.findMany({
    where: {
      tenantId,
      ...(filtros.tipo ? { tipo: filtros.tipo as never } : {}),
    },
    select: {
      id: true,
      data: true,
      tipo: true,
      horasTrabalhadas: true,
      horasExtras: true,
      atrasos: true,
      colaborador: { select: { nome: true } },
    },
    orderBy: { data: 'desc' },
    take: filtros.take,
    ...(filtros.cursor ? { cursor: { id: filtros.cursor }, skip: 1 } : {}),
  });
}

/** `/rh/ausencias/[id]/rejeitar` — a ausência, ou `null`. */
export async function obterAusenciaParaRejeitar(id: string, ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.ausencia.findFirst({
    where: { id, tenantId },
    select: {
      id: true,
      status: true,
      dataInicio: true,
      dataFim: true,
      diasAusencia: true,
      colaborador: { select: { nome: true } },
    },
  });
}

/** `/rh/ausencias` — tabela. */
export async function listarAusenciasPagina(filtros: FiltroPaginaCursor & { status?: string }, ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.ausencia.findMany({
    where: {
      tenantId,
      ...(filtros.status ? { status: filtros.status as never } : {}),
    },
    include: {
      colaborador: { select: { nome: true } },
    },
    orderBy: { dataInicio: 'desc' },
    take: filtros.take,
    ...(filtros.cursor ? { cursor: { id: filtros.cursor }, skip: 1 } : {}),
  });
}

/**
 * `/rh/ausencias` (#94) — folhas já criadas nos meses das ausências pendentes (aprovar uma
 * ausência de um mês com folha obriga a recalcular essa folha).
 */
export async function listarFolhasDosMesesDasAusencias(pendentes: Array<{ dataInicio: Date }>, ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.folhaPagamento.findMany({
    where: {
      tenantId,
      OR: pendentes.map((a) => ({
        anoReferencia: a.dataInicio.getUTCFullYear(),
        mesReferencia: a.dataInicio.getUTCMonth() + 1,
      })),
    },
    select: { anoReferencia: true, mesReferencia: true },
  });
}

/** `/rh/documentos` — tabela. */
export async function listarDocumentosColaboradoresPagina(filtros: FiltroPaginaCursor & { tipo?: string }, ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.documentoColaborador.findMany({
    where: {
      tenantId,
      deletedAt: null,
      ...(filtros.tipo ? { tipo: filtros.tipo as never } : {}),
    },
    select: {
      id: true,
      tipo: true,
      nome: true,
      dataUpload: true,
      colaborador: { select: { nome: true } },
    },
    orderBy: { dataUpload: 'desc' },
    take: filtros.take,
    ...(filtros.cursor ? { cursor: { id: filtros.cursor }, skip: 1 } : {}),
  });
}

/** `/rh/ferias/[id]/rejeitar` — a solicitação, ou `null`. */
export async function obterSolicitacaoFeriasParaRejeitar(id: string, ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.solicitacaoFerias.findFirst({
    where: { id, tenantId },
    select: {
      id: true,
      status: true,
      dataInicio: true,
      dataFim: true,
      diasSolicitados: true,
      ferias: { select: { colaborador: { select: { nome: true } } } },
    },
  });
}

/** `/rh/ferias/nova` — períodos aquisitivos para escolher. */
export async function listarPeriodosFeriasParaEscolha(ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.ferias.findMany({
    where: { tenantId },
    select: {
      id: true,
      periodoAquisitivoInicio: true,
      periodoAquisitivoFim: true,
      diasDisponiveis: true,
      diasUsados: true,
      colaborador: { select: { nome: true, codigo: true } },
    },
    orderBy: { periodoAquisitivoInicio: 'desc' },
  });
}

/** `/rh/ferias` — tabela de solicitações. */
export async function listarSolicitacoesFeriasPagina(filtros: FiltroPaginaCursor & { status?: string }, ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.solicitacaoFerias.findMany({
    where: {
      tenantId,
      ...(filtros.status ? { status: filtros.status as never } : {}),
    },
    select: {
      id: true,
      dataInicio: true,
      dataFim: true,
      diasSolicitados: true,
      tipo: true,
      status: true,
      solicitadoPorId: true,
      ferias: {
        select: {
          colaborador: { select: { nome: true } },
        },
      },
    },
    orderBy: { dataSolicitacao: 'desc' },
    take: filtros.take,
    ...(filtros.cursor ? { cursor: { id: filtros.cursor }, skip: 1 } : {}),
  });
}

/** `/rh/ferias/periodos/novo` — primeira página de colaboradores (não apagados). */
export async function listarColaboradoresParaNovoPeriodoFerias(ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.colaborador.findMany({
    where: { tenantId, deletedAt: null },
    orderBy: { nome: 'asc' },
    take: 50,
    select: { id: true, codigo: true, nome: true },
  });
}

/** `/rh/payroll/novo` — colaboradores activos (não apagados) a processar. */
export async function contarColaboradoresActivosParaPayroll(ctx: Ctx) {
  const { tenantId } = ctx;
  return prisma.colaborador.count({
    where: { tenantId, status: 'ACTIVO', deletedAt: null },
  });
}
