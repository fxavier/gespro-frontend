import 'server-only';
import { prisma } from '@/server/db/client';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import { recursoDaKey, urlRefParaKey } from '@/lib/storage/objeto';
import { RECURSOS_DOCUMENTO } from '@/lib/storage/documento-config';
import { registarAuditoriaEmTx } from '@/server/db/auditoria-em-tx';
import { apagarFicheiroPessoal } from './ficheiro-pessoal';
import { transitar } from './rh.service';
import { TRANSICOES_VAGA, TRANSICOES_CANDIDATURA, calcularMidpoint, candidaturaAdmissivel } from '@/lib/state-machines';
import type { Ctx, TxClient } from '@/server/services/types';
import type {
  VagaInput,
  UpdateVagaInput,
  FilterVagaInput,
  CandidatoInput,
  UpdateCandidatoInput,
  FilterCandidatoInput,
  CandidaturaInput,
  MoverEtapaInput,
  MoverPosicaoKanbanInput,
  EntrevistaInput,
  AdmitirInput,
  TransitarStatusVagaInput,
} from '@/lib/validations/recrutamento';
import { Prisma } from '@prisma/client';

// ─────────────────────────────────────────────────────────────────────────────
// Utilitário: geração de código sequencial simples (prefixo + timestamp)
// ─────────────────────────────────────────────────────────────────────────────

function gerarCodigoVaga(): string {
  return `VAG-${Date.now().toString(36).toUpperCase()}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// VagaService
// ─────────────────────────────────────────────────────────────────────────────

export const VagaService = {
  async criar(input: VagaInput, ctx: Ctx): Promise<{ id: string; codigo: string }> {
    let codigo = gerarCodigoVaga();
    // Garante unicidade no tenant (loop defensivo)
    let tentativas = 0;
    while (tentativas < 3) {
      const existe = await prisma.vaga.findUnique({
        where: { tenantId_codigo: { tenantId: ctx.tenantId, codigo } },
        select: { id: true },
      });
      if (!existe) break;
      codigo = gerarCodigoVaga();
      tentativas++;
    }

    const vaga = await prisma.vaga.create({
      data: {
        tenantId: ctx.tenantId,
        codigo,
        titulo: input.titulo,
        descricao: input.descricao,
        departamentoId: input.departamentoId ?? null,
        cargoId: input.cargoId ?? null,
        numeroPosicoes: input.numeroPosicoes ?? 1,
        salarioMin: input.salarioMin != null ? new Prisma.Decimal(input.salarioMin) : null,
        salarioMax: input.salarioMax != null ? new Prisma.Decimal(input.salarioMax) : null,
        regimeTrabalho: input.regimeTrabalho,
        tipoContrato: input.tipoContrato,
        localizacao: input.localizacao ?? null,
        requisitos: input.requisitos ?? [],
        dataAbertura: input.dataAbertura ?? null,
        dataFecho: input.dataFecho ?? null,
        responsavelId: input.responsavelId ?? null,
        status: 'RASCUNHO',
      },
      select: { id: true, codigo: true },
    });

    return vaga;
  },

  async actualizar(id: string, input: UpdateVagaInput, ctx: Ctx): Promise<void> {
    const vaga = await prisma.vaga.findUnique({
      where: { id },
      select: { id: true, tenantId: true, status: true },
    });
    if (!vaga || vaga.tenantId !== ctx.tenantId) throw new NotFoundError('Vaga não encontrada');
    if (vaga.status === 'FECHADA' || vaga.status === 'CANCELADA') {
      throw new BusinessRuleError('VAGA_TERMINAL', 'Não é possível editar uma vaga fechada ou cancelada');
    }

    await prisma.vaga.update({
      where: { id },
      data: {
        titulo: input.titulo,
        descricao: input.descricao,
        departamentoId: input.departamentoId ?? undefined,
        cargoId: input.cargoId ?? undefined,
        numeroPosicoes: input.numeroPosicoes,
        salarioMin: input.salarioMin != null ? new Prisma.Decimal(input.salarioMin) : undefined,
        salarioMax: input.salarioMax != null ? new Prisma.Decimal(input.salarioMax) : undefined,
        regimeTrabalho: input.regimeTrabalho,
        tipoContrato: input.tipoContrato,
        localizacao: input.localizacao ?? undefined,
        requisitos: input.requisitos,
        dataAbertura: input.dataAbertura ?? undefined,
        dataFecho: input.dataFecho ?? undefined,
        responsavelId: input.responsavelId ?? undefined,
      },
    });
  },

  async transitarStatus(input: TransitarStatusVagaInput, ctx: Ctx): Promise<void> {
    const vaga = await prisma.vaga.findUnique({
      where: { id: input.vagaId },
      select: { id: true, tenantId: true, status: true },
    });
    if (!vaga || vaga.tenantId !== ctx.tenantId) throw new NotFoundError('Vaga não encontrada');

    transitar(TRANSICOES_VAGA, vaga.status, input.novoStatus, 'TRANSICAO_VAGA_INVALIDA');

    await prisma.vaga.update({
      where: { id: input.vagaId },
      data: {
        status: input.novoStatus,
        dataAbertura: input.novoStatus === 'ABERTA' ? new Date() : undefined,
        dataFecho: (input.novoStatus === 'FECHADA' || input.novoStatus === 'CANCELADA') ? new Date() : undefined,
      },
    });
  },

  async listar(filter: FilterVagaInput, ctx: Ctx) {
    const { q, status, take, cursor, orderBy, orderDir } = filter;

    const where: Prisma.VagaWhereInput = {
      tenantId: ctx.tenantId,
      ...(status ? { status } : {}),
      ...(q ? {
        OR: [
          { titulo: { contains: q, mode: 'insensitive' } },
          { codigo: { contains: q, mode: 'insensitive' } },
          { localizacao: { contains: q, mode: 'insensitive' } },
        ],
      } : {}),
    };

    const items = await prisma.vaga.findMany({
      where,
      take: take + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      orderBy: { [orderBy]: orderDir },
      select: {
        id: true,
        codigo: true,
        titulo: true,
        status: true,
        numeroPosicoes: true,
        posicoesPreenchidas: true,
        localizacao: true,
        regimeTrabalho: true,
        tipoContrato: true,
        dataAbertura: true,
        createdAt: true,
        _count: { select: { candidaturas: true } },
      },
    });

    const hasMore = items.length > take;
    if (hasMore) items.pop();

    return {
      items,
      nextCursor: hasMore ? items[items.length - 1]?.id ?? null : null,
    };
  },

  async obter(id: string, ctx: Ctx) {
    const vaga = await prisma.vaga.findUnique({
      where: { id },
      include: {
        candidaturas: {
          include: {
            candidato: { select: { id: true, nome: true, email: true, anonimizadoEm: true } },
            entrevistas: { orderBy: { dataHora: 'desc' }, take: 1, select: { id: true, tipo: true, dataHora: true, avaliacao: true, recomendaAvancar: true } },
          },
          orderBy: [{ etapa: 'asc' }, { posicao: 'asc' }],
        },
      },
    });
    if (!vaga || vaga.tenantId !== ctx.tenantId) throw new NotFoundError('Vaga não encontrada');
    return vaga;
  },

  async contarPorStatus(ctx: Ctx) {
    const counts = await prisma.vaga.groupBy({
      by: ['status'],
      where: { tenantId: ctx.tenantId },
      _count: { _all: true },
    });
    const map = Object.fromEntries(counts.map((c) => [c.status, c._count._all]));
    return {
      total: counts.reduce((sum, c) => sum + c._count._all, 0),
      rascunho: map['RASCUNHO'] ?? 0,
      abertas: map['ABERTA'] ?? 0,
      emTriagem: map['EM_TRIAGEM'] ?? 0,
      fechadas: map['FECHADA'] ?? 0,
      canceladas: map['CANCELADA'] ?? 0,
    };
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// CandidatoService
// ─────────────────────────────────────────────────────────────────────────────

const candidatoAnonimizado = () =>
  new BusinessRuleError(
    'CANDIDATO_ANONIMIZADO',
    'Os dados deste candidato foram eliminados. Se a pessoa voltar a candidatar-se, registe um candidato novo.',
  );

/**
 * #750 — segura o candidato (`FOR SHARE`) e recusa se os dados já foram eliminados. Toda a escrita
 * que possa pôr dados pessoais numa candidatura chama isto na sua tx, antes de escrever: sem a
 * tranca, uma nota gravada ao mesmo tempo que a anonimização sobrevivia-lhe.
 * Ordem das trancas: `Candidato` → `Candidatura` → `Vaga`.
 */
async function trancarCandidatoComDados(tx: TxClient, candidatoId: string, ctx: Ctx): Promise<void> {
  const [c] = await tx.$queryRaw<{ anonimizadoEm: Date | null }[]>(
    Prisma.sql`SELECT "anonimizadoEm" FROM "Candidato" WHERE id = ${candidatoId} AND "tenantId" = ${ctx.tenantId} FOR SHARE`,
  );
  if (!c) throw new NotFoundError('Candidato não encontrado');
  if (c.anonimizadoEm) throw candidatoAnonimizado();
}

/**
 * A key do CV, se for um ficheiro que a eliminação do candidato pode apagar; senão `null`.
 * O `cvUrl` é escrito pelo cliente: uma ligação externa, a key de outra empresa, o ficheiro de
 * outro módulo (um PDF do encerramento, por exemplo) e um documento que está na ficha de um
 * colaborador não se apagam por aqui.
 */
async function keyDoCvApagavel(cvUrl: string | null, ctx: Ctx): Promise<string | null> {
  const key = cvUrl ? urlRefParaKey(cvUrl) : null;
  const recurso = key ? recursoDaKey(key, ctx.tenantId) : null;
  if (!key || !recurso || key.split('/').includes('..')) return null;
  if (recurso !== 'colaborador') {
    return (RECURSOS_DOCUMENTO as readonly string[]).includes(recurso) ? null : key;
  }
  const naFicha = await prisma.documentoColaborador.findFirst({
    where: { tenantId: ctx.tenantId, storageKey: key, deletedAt: null },
    select: { id: true },
  });
  return naFicha ? null : key;
}

/** O que aconteceu ao CV: não havia; foi apagado; a ligação saiu mas o ficheiro não é nosso para apagar. */
export type DestinoCv = 'SEM_CV' | 'APAGADO' | 'NAO_APAGADO';

export const CandidatoService = {
  async criar(input: CandidatoInput, ctx: Ctx): Promise<{ id: string }> {
    // Unicidade: email por tenant
    const existe = await prisma.candidato.findFirst({
      where: { tenantId: ctx.tenantId, email: input.email },
      select: { id: true },
    });
    if (existe) {
      throw new BusinessRuleError('CANDIDATO_EMAIL_DUPLICADO', `Já existe um candidato com o email '${input.email}'`);
    }

    const candidato = await prisma.candidato.create({
      data: {
        tenantId: ctx.tenantId,
        nome: input.nome,
        email: input.email,
        telefone: input.telefone,
        bi: input.bi ?? null,
        nuit: input.nuit ?? null,
        cvUrl: input.cvUrl ?? null,
        linkedinUrl: input.linkedinUrl ?? null,
        observacoes: input.observacoes ?? null,
      },
      select: { id: true },
    });
    return candidato;
  },

  async actualizar(id: string, input: UpdateCandidatoInput, ctx: Ctx): Promise<void> {
    const candidato = await prisma.candidato.findUnique({
      where: { id },
      select: { id: true, tenantId: true },
    });
    if (!candidato || candidato.tenantId !== ctx.tenantId) throw new NotFoundError('Candidato não encontrado');

    const { count } = await prisma.candidato.updateMany({
      where: { id, tenantId: ctx.tenantId, anonimizadoEm: null },
      data: {
        nome: input.nome,
        email: input.email,
        telefone: input.telefone,
        bi: input.bi ?? undefined,
        nuit: input.nuit ?? undefined,
        cvUrl: input.cvUrl ?? undefined,
        linkedinUrl: input.linkedinUrl ?? undefined,
        observacoes: input.observacoes ?? undefined,
      },
    });
    if (count === 0) throw candidatoAnonimizado();
  },

  /**
   * #750 — elimina os dados pessoais do candidato. Irreversível.
   *
   * Anonimiza em vez de apagar a linha: as candidaturas ficam, sem a pessoa, para as contagens da
   * vaga não mudarem e para a ligação `Candidatura.colaboradorId` de um admitido não se partir (o
   * colaborador não é tocado). O email passa a um marcador único, o que liberta o endereço.
   *
   * Sai: nome, contactos, BI, NUIT, CV, LinkedIn e observações; fonte, pretensão, nota de triagem e
   * motivo de rejeição; as notas do histórico; as entrevistas inteiras, que são apreciações da pessoa.
   * Uma candidatura em curso passa a DESISTIU — não há a quem continuar o processo.
   *
   * O trilho é escrito aqui, à mão e só com contagens. `Candidato` está fora de `AUDIT_MODELS` de
   * propósito: a extensão copiava o estado anterior para um `AuditLog` que não se apaga.
   */
  async anonimizar(id: string, ctx: Ctx): Promise<{ cv: DestinoCv }> {
    const candidato = await prisma.candidato.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { cvUrl: true, anonimizadoEm: true },
    });
    if (!candidato) throw new NotFoundError('Candidato não encontrado');
    if (candidato.anonimizadoEm) throw candidatoAnonimizado();

    const key = await keyDoCvApagavel(candidato.cvUrl, ctx);
    if (key) {
      await apagarFicheiroPessoal(
        key,
        { entidade: 'Candidato', id },
        'Não foi possível apagar o CV no armazenamento. Os dados do candidato não foram eliminados; tente novamente.',
      );
    }
    const cv: DestinoCv = key ? 'APAGADO' : candidato.cvUrl ? 'NAO_APAGADO' : 'SEM_CV';

    await prisma.$transaction(async (tx) => {
      const [actual] = await tx.$queryRaw<{ cvUrl: string | null; anonimizadoEm: Date | null }[]>(
        Prisma.sql`SELECT "cvUrl", "anonimizadoEm" FROM "Candidato" WHERE id = ${id} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`,
      );
      if (!actual) throw new NotFoundError('Candidato não encontrado');
      if (actual.anonimizadoEm) throw candidatoAnonimizado();
      // Trocaram o CV entretanto: o novo ainda está no armazenamento. Repetir apaga-o.
      if (actual.cvUrl !== candidato.cvUrl) {
        throw new BusinessRuleError(
          'CANDIDATO_ALTERADO',
          'O CV do candidato foi alterado entretanto. Os dados não foram eliminados; tente novamente.',
        );
      }

      const anonimizadoEm = new Date();
      const candidaturas = await tx.candidatura.findMany({
        where: { tenantId: ctx.tenantId, candidatoId: id },
        select: { id: true, etapa: true },
      });
      const daPessoa = { tenantId: ctx.tenantId, candidaturaId: { in: candidaturas.map((c) => c.id) } };

      await tx.candidato.update({
        where: { id, tenantId: ctx.tenantId },
        data: {
          nome: 'Candidato anonimizado',
          email: `anonimizado-${id}@anonimizado.invalid`,
          telefone: '',
          bi: null,
          nuit: null,
          cvUrl: null,
          linkedinUrl: null,
          observacoes: null,
          anonimizadoEm,
        },
      });
      await tx.candidatura.updateMany({
        where: { tenantId: ctx.tenantId, candidatoId: id },
        data: { fonte: null, pretensaoSalarial: null, notaTriagem: null, motivoRejeicao: null },
      });
      const entrevistas = await tx.entrevista.deleteMany({ where: daPessoa });
      await tx.historicoCandidatura.updateMany({ where: daPessoa, data: { notas: null } });

      const emCurso = candidaturas.filter((c) => (TRANSICOES_CANDIDATURA[c.etapa] ?? []).includes('DESISTIU'));
      await tx.candidatura.updateMany({
        where: { tenantId: ctx.tenantId, id: { in: emCurso.map((c) => c.id) } },
        data: { etapa: 'DESISTIU' },
      });
      await tx.historicoCandidatura.createMany({
        data: emCurso.map((c) => ({
          tenantId: ctx.tenantId,
          candidaturaId: c.id,
          etapaAnterior: c.etapa,
          etapaNova: 'DESISTIU' as const,
          responsavelId: ctx.userId,
          notas: 'Dados pessoais do candidato eliminados',
        })),
      });

      await registarAuditoriaEmTx(
        tx,
        {
          entidade: 'Candidato',
          entidadeId: id,
          accao: 'UPDATE',
          depois: { anonimizadoEm, candidaturas: candidaturas.length, entrevistasApagadas: entrevistas.count, cv },
          operacao: 'ANONIMIZAR',
        },
        ctx,
      );
    });
    return { cv };
  },

  async listar(filter: FilterCandidatoInput, ctx: Ctx) {
    const { q, take, cursor } = filter;

    const where: Prisma.CandidatoWhereInput = {
      tenantId: ctx.tenantId,
      anonimizadoEm: null,
      ...(q ? {
        OR: [
          { nome: { contains: q, mode: 'insensitive' } },
          { email: { contains: q, mode: 'insensitive' } },
        ],
      } : {}),
    };

    const items = await prisma.candidato.findMany({
      where,
      take: take + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        nome: true,
        email: true,
        telefone: true,
        bi: true,
        nuit: true,
        createdAt: true,
        _count: { select: { candidaturas: true } },
      },
    });

    const hasMore = items.length > take;
    if (hasMore) items.pop();

    return {
      items,
      nextCursor: hasMore ? items[items.length - 1]?.id ?? null : null,
    };
  },

  async obter(id: string, ctx: Ctx) {
    const candidato = await prisma.candidato.findUnique({
      where: { id },
      include: {
        candidaturas: {
          include: { vaga: { select: { id: true, titulo: true, codigo: true, status: true } } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!candidato || candidato.tenantId !== ctx.tenantId) throw new NotFoundError('Candidato não encontrado');
    return candidato;
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// CandidaturaService
// ─────────────────────────────────────────────────────────────────────────────

export const CandidaturaService = {
  /**
   * Submete uma candidatura a uma vaga.
   * Valida: vaga ABERTA ou EM_TRIAGEM + unicidade candidato/vaga.
   */
  async candidatar(input: CandidaturaInput, ctx: Ctx): Promise<{ id: string }> {
    // Verificar vaga
    const vaga = await prisma.vaga.findUnique({
      where: { id: input.vagaId },
      select: { id: true, tenantId: true, status: true, titulo: true },
    });
    if (!vaga || vaga.tenantId !== ctx.tenantId) throw new NotFoundError('Vaga não encontrada');
    if (vaga.status !== 'ABERTA' && vaga.status !== 'EM_TRIAGEM') {
      throw new BusinessRuleError('VAGA_NAO_ACEITA_CANDIDATURAS', `A vaga '${vaga.titulo}' não está a aceitar candidaturas (status: ${vaga.status})`);
    }

    // Verificar candidato
    const candidato = await prisma.candidato.findUnique({
      where: { id: input.candidatoId },
      select: { id: true, tenantId: true },
    });
    if (!candidato || candidato.tenantId !== ctx.tenantId) throw new NotFoundError('Candidato não encontrado');

    // Unicidade
    const existente = await prisma.candidatura.findUnique({
      where: {
        tenantId_vagaId_candidatoId: {
          tenantId: ctx.tenantId,
          vagaId: input.vagaId,
          candidatoId: input.candidatoId,
        },
      },
      select: { id: true },
    });
    if (existente) {
      throw new BusinessRuleError('CANDIDATURA_DUPLICADA', 'Este candidato já se candidatou a esta vaga');
    }

    // Calcular posição no final da coluna RECEBIDA
    const ultima = await prisma.candidatura.findFirst({
      where: { tenantId: ctx.tenantId, vagaId: input.vagaId, etapa: 'RECEBIDA' },
      orderBy: { posicao: 'desc' },
      select: { posicao: true },
    });

    const posicao = calcularMidpoint(ultima?.posicao ?? null, null);

    return prisma.$transaction(async (tx) => {
      await trancarCandidatoComDados(tx, input.candidatoId, ctx);
      const candidatura = await tx.candidatura.create({
        data: {
          tenantId: ctx.tenantId,
          vagaId: input.vagaId,
          candidatoId: input.candidatoId,
          fonte: input.fonte ?? null,
          pretensaoSalarial: input.pretensaoSalarial != null ? new Prisma.Decimal(input.pretensaoSalarial) : null,
          notaTriagem: input.notaTriagem != null ? new Prisma.Decimal(input.notaTriagem) : null,
          posicao,
          etapa: 'RECEBIDA',
        },
        select: { id: true },
      });

      // Histórico inicial
      await tx.historicoCandidatura.create({
        data: {
          tenantId: ctx.tenantId,
          candidaturaId: candidatura.id,
          etapaAnterior: null,
          etapaNova: 'RECEBIDA',
          responsavelId: ctx.userId,
          notas: 'Candidatura recebida',
        },
      });

      return candidatura;
    });
  },

  /**
   * Move a candidatura para a próxima etapa do pipeline.
   * Valida transição, cria histórico e registo de auditoria.
   */
  async moverEtapa(input: MoverEtapaInput, ctx: Ctx): Promise<void> {
    const candidatura = await prisma.candidatura.findUnique({
      where: { id: input.candidaturaId },
      select: { id: true, tenantId: true, etapa: true, vagaId: true, candidatoId: true },
    });
    if (!candidatura || candidatura.tenantId !== ctx.tenantId) {
      throw new NotFoundError('Candidatura não encontrada');
    }

    transitar(TRANSICOES_CANDIDATURA, candidatura.etapa, input.novaEtapa, 'TRANSICAO_CANDIDATURA_INVALIDA');

    // Calcular posição no fim da nova coluna
    const ultima = await prisma.candidatura.findFirst({
      where: {
        tenantId: ctx.tenantId,
        vagaId: candidatura.vagaId,
        etapa: input.novaEtapa,
        id: { not: input.candidaturaId },
      },
      orderBy: { posicao: 'desc' },
      select: { posicao: true },
    });
    const posicao = calcularMidpoint(ultima?.posicao ?? null, null);

    await prisma.$transaction(async (tx) => {
      await trancarCandidatoComDados(tx, candidatura.candidatoId, ctx);
      await tx.candidatura.update({
        where: { id: input.candidaturaId },
        data: {
          etapa: input.novaEtapa,
          posicao,
          motivoRejeicao: input.motivoRejeicao ?? undefined,
        },
      });

      await tx.historicoCandidatura.create({
        data: {
          tenantId: ctx.tenantId,
          candidaturaId: input.candidaturaId,
          etapaAnterior: candidatura.etapa,
          etapaNova: input.novaEtapa,
          responsavelId: ctx.userId,
          notas: input.notas ?? null,
        },
      });
    });
  },

  /**
   * Move a posição fraccional no kanban (drag-and-drop).
   * Pode também mudar de etapa se novaEtapa for fornecida.
   */
  async moverPosicaoKanban(input: MoverPosicaoKanbanInput, ctx: Ctx): Promise<void> {
    const candidatura = await prisma.candidatura.findUnique({
      where: { id: input.candidaturaId },
      select: { id: true, tenantId: true, etapa: true, candidatoId: true },
    });
    if (!candidatura || candidatura.tenantId !== ctx.tenantId) {
      throw new NotFoundError('Candidatura não encontrada');
    }

    // Se mudar de etapa, valida transição
    if (input.novaEtapa && input.novaEtapa !== candidatura.etapa) {
      transitar(TRANSICOES_CANDIDATURA, candidatura.etapa, input.novaEtapa, 'TRANSICAO_CANDIDATURA_INVALIDA');
    }

    await prisma.$transaction(async (tx) => {
      await trancarCandidatoComDados(tx, candidatura.candidatoId, ctx);
      await tx.candidatura.update({
        where: { id: input.candidaturaId },
        data: {
          posicao: input.posicao,
          ...(input.novaEtapa ? { etapa: input.novaEtapa } : {}),
        },
      });

      // Se mudou de etapa, registar histórico
      if (input.novaEtapa && input.novaEtapa !== candidatura.etapa) {
        await tx.historicoCandidatura.create({
          data: {
            tenantId: ctx.tenantId,
            candidaturaId: input.candidaturaId,
            etapaAnterior: candidatura.etapa,
            etapaNova: input.novaEtapa,
            responsavelId: ctx.userId,
            notas: 'Movido via kanban',
          },
        });
      }
    });
  },

  /**
   * Regista uma entrevista para a candidatura.
   */
  async registarEntrevista(input: EntrevistaInput, ctx: Ctx): Promise<{ id: string }> {
    const candidatura = await prisma.candidatura.findUnique({
      where: { id: input.candidaturaId },
      select: { id: true, tenantId: true, candidatoId: true },
    });
    if (!candidatura || candidatura.tenantId !== ctx.tenantId) {
      throw new NotFoundError('Candidatura não encontrada');
    }

    return prisma.$transaction(async (tx) => {
      await trancarCandidatoComDados(tx, candidatura.candidatoId, ctx);
      return tx.entrevista.create({
        data: {
          tenantId: ctx.tenantId,
          candidaturaId: input.candidaturaId,
          tipo: input.tipo,
          dataHora: input.dataHora,
          entrevistadores: input.entrevistadores,
          avaliacao: input.avaliacao != null ? new Prisma.Decimal(input.avaliacao) : null,
          parecer: input.parecer ?? null,
          recomendaAvancar: input.recomendaAvancar ?? null,
        },
        select: { id: true },
      });
    });
  },

  /**
   * Admite o candidato como Colaborador, numa $transaction atómica:
   * 1. Cria Colaborador (valida unicidade NUIT/BI/email antes)
   * 2. Marca candidatura.etapa = CONTRATADO, colaboradorId preenchido (também a partir de
   *    CONTRATADO sem colaborador — #157)
   * 3. Regista histórico
   * 4. Incrementa vaga.posicoesPreenchidas
   * 5. Fecha vaga automaticamente se posições ficarem preenchidas
   */
  async admitir(input: AdmitirInput, ctx: Ctx): Promise<{ colaboradorId: string }> {
    const candidatura = await prisma.candidatura.findUnique({
      where: { id: input.candidaturaId },
      include: {
        vaga: { select: { id: true, tenantId: true, numeroPosicoes: true, posicoesPreenchidas: true, status: true } },
        candidato: { select: { id: true, nome: true, email: true } },
      },
    });
    if (!candidatura || candidatura.tenantId !== ctx.tenantId) {
      throw new NotFoundError('Candidatura não encontrada');
    }
    // «Já admitida» decide-se pelo colaborador, não pela etapa (#157): uma candidatura marcada
    // CONTRATADO no pipeline, sem colaborador, continua admissível.
    if (candidatura.colaboradorId) {
      throw new BusinessRuleError('CANDIDATURA_JA_ADMITIDA', 'Esta candidatura já foi convertida em colaborador');
    }
    if (!candidaturaAdmissivel(candidatura)) {
      // Valida transição via máquina de estado (só PROPOSTA→CONTRATADO é permitido)
      transitar(TRANSICOES_CANDIDATURA, candidatura.etapa, 'CONTRATADO', 'ETAPA_INVALIDA_ADMISSAO');
    }

    // Validar unicidade de Colaborador antes da transacção (melhor UX)
    const [colabNuit, colabBi, colabEmail] = await Promise.all([
      prisma.colaborador.findFirst({
        where: { tenantId: ctx.tenantId, nuit: input.nuit },
        select: { id: true },
      }),
      prisma.colaborador.findFirst({
        where: { tenantId: ctx.tenantId, bi: input.bi },
        select: { id: true },
      }),
      prisma.colaborador.findFirst({
        where: { tenantId: ctx.tenantId, email: input.email },
        select: { id: true },
      }),
    ]);

    if (colabNuit) throw new BusinessRuleError('COLABORADOR_NUIT_DUPLICADO', `Já existe um colaborador com o NUIT '${input.nuit}'`);
    if (colabBi) throw new BusinessRuleError('COLABORADOR_BI_DUPLICADO', `Já existe um colaborador com o BI '${input.bi}'`);
    if (colabEmail) throw new BusinessRuleError('COLABORADOR_EMAIL_DUPLICADO', `Já existe um colaborador com o email '${input.email}'`);

    // Validar código de colaborador
    const colabCodigo = await prisma.colaborador.findFirst({
      where: { tenantId: ctx.tenantId, codigo: input.codigo },
      select: { id: true },
    });
    if (colabCodigo) throw new BusinessRuleError('COLABORADOR_CODIGO_DUPLICADO', `Já existe um colaborador com o código '${input.codigo}'`);

    const result = await prisma.$transaction(async (tx) => {
      await trancarCandidatoComDados(tx, candidatura.candidato.id, ctx);

      // 1. Criar Colaborador
      const colaborador = await tx.colaborador.create({
        data: {
          tenantId: ctx.tenantId,
          codigo: input.codigo,
          nome: input.nome,
          dataNascimento: input.dataNascimento,
          genero: input.genero,
          estadoCivil: input.estadoCivil,
          nacionalidade: input.nacionalidade,
          naturalidadeProvincia: input.naturalidadeProvincia,
          naturalidadeDistrito: input.naturalidadeDistrito,
          bi: input.bi,
          nuit: input.nuit,
          niss: input.niss ?? null,
          email: input.email,
          telefone: input.telefone,
          telefoneAlternativo: input.telefoneAlternativo ?? null,
          enderecoRua: input.enderecoRua,
          enderecoNumero: input.enderecoNumero,
          enderecoBairro: input.enderecoBairro,
          enderecoCidade: input.enderecoCidade,
          enderecoProvincia: input.enderecoProvincia,
          enderecoCodigoPostal: input.enderecoCodigoPostal ?? null,
          emergenciaNome: input.emergenciaNome,
          emergenciaParentesco: input.emergenciaParentesco,
          emergenciaTelefone: input.emergenciaTelefone,
          fotoUrl: input.fotoUrl ?? null,
          departamentoId: input.departamentoId ?? null,
          cargoId: input.cargoId ?? null,
          supervisorId: input.supervisorId ?? null,
          dataAdmissao: input.dataAdmissao,
          status: 'PERIODO_EXPERIMENTAL',
          tipoContrato: input.tipoContrato,
          regimeTrabalho: input.regimeTrabalho,
          horarioTrabalho: input.horarioTrabalho ?? null,
          salarioBase: new Prisma.Decimal(input.salarioBase),
          subsidioAlimentacao: input.subsidioAlimentacao != null ? new Prisma.Decimal(input.subsidioAlimentacao) : null,
          subsidioTransporte: input.subsidioTransporte != null ? new Prisma.Decimal(input.subsidioTransporte) : null,
          subsidioHabitacao: input.subsidioHabitacao != null ? new Prisma.Decimal(input.subsidioHabitacao) : null,
          subsidiosOutros: input.subsidiosOutros != null ? new Prisma.Decimal(input.subsidiosOutros) : null,
          localizacao: input.localizacao ?? null,
          bancoBanco: input.bancoBanco ?? null,
          bancoNib: input.bancoNib ?? null,
          bancoTitular: input.bancoTitular ?? null,
          nivelAcesso: input.nivelAcesso ?? 'USUARIO',
          observacoes: input.observacoes ?? null,
        },
        select: { id: true },
      });

      // 2. Actualizar candidatura
      // Condicional a não ter colaborador: duas admissões concorrentes não criam dois colaboradores.
      const ligada = await tx.candidatura.updateMany({
        where: { id: input.candidaturaId, tenantId: ctx.tenantId, colaboradorId: null },
        data: {
          etapa: 'CONTRATADO',
          colaboradorId: colaborador.id,
        },
      });
      if (ligada.count === 0) {
        throw new BusinessRuleError('CANDIDATURA_JA_ADMITIDA', 'Esta candidatura já foi convertida em colaborador');
      }

      // 3. Histórico
      await tx.historicoCandidatura.create({
        data: {
          tenantId: ctx.tenantId,
          candidaturaId: input.candidaturaId,
          etapaAnterior: candidatura.etapa,
          etapaNova: 'CONTRATADO',
          responsavelId: ctx.userId,
          notas: `Admitido como Colaborador (código: ${input.codigo})`,
        },
      });

      // 4. Incrementar posições preenchidas da vaga
      const vagaActualizada = await tx.vaga.update({
        where: { id: candidatura.vagaId },
        data: { posicoesPreenchidas: { increment: 1 } },
        select: { posicoesPreenchidas: true, numeroPosicoes: true, status: true },
      });

      // 5. Fechar vaga automaticamente se todas as posições preenchidas
      if (
        vagaActualizada.posicoesPreenchidas >= vagaActualizada.numeroPosicoes &&
        vagaActualizada.status !== 'FECHADA' &&
        vagaActualizada.status !== 'CANCELADA'
      ) {
        await tx.vaga.update({
          where: { id: candidatura.vagaId },
          data: { status: 'FECHADA', dataFecho: new Date() },
        });
      }

      return { colaboradorId: colaborador.id };
    });

    return result;
  },

  async obter(id: string, ctx: Ctx) {
    const candidatura = await prisma.candidatura.findUnique({
      where: { id },
      include: {
        vaga: { select: { id: true, titulo: true, codigo: true, status: true, regimeTrabalho: true, tipoContrato: true, salarioMin: true, salarioMax: true } },
        candidato: true,
        entrevistas: { orderBy: { dataHora: 'desc' } },
        historico: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!candidatura || candidatura.tenantId !== ctx.tenantId) throw new NotFoundError('Candidatura não encontrada');
    return candidatura;
  },
};
