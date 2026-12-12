// Serviço de Alertas — WS F (Wave 2)
// Porta src/services/transporte-alertas.service.ts para a nova camada Prisma.
// gerarAlertasDocumentos + gerarAlertasManutencao são funções puras.
// recalcularEstadosDocumentos usa Prisma (F3 — agendado por cron).

import 'server-only';
import { prisma } from '@/server/db/client';
import type { EstadoDocumento } from '@prisma/client';
import type { Ctx } from '@/server/services/types';
import { calcularEstadoDocumento, calcularEstadoDocumentoMotorista } from './alocacao.service';
import type {
  IAlertasService,
  Alerta,
  ViaturaComDocumentos,
  MotoristaComDocumentos,
  ManutencaoViaturaRef,
} from './alertas.interface';

// ============================================================
// gerarAlertasDocumentos (pure)
// ============================================================

export function gerarAlertasDocumentos(
  viaturas: ViaturaComDocumentos[],
  motoristas: MotoristaComDocumentos[],
): Alerta[] {
  const alertas: Alerta[] = [];
  const agora = new Date();

  for (const viatura of viaturas) {
    for (const doc of viatura.documentos) {
      if (doc.estado === 'VALIDO') continue;

      const urgencia = doc.estado === 'EXPIRADO' ? 'CRITICO' : 'AVISO';
      const descricao =
        doc.estado === 'EXPIRADO'
          ? `Viatura ${viatura.matricula}: ${doc.tipo} (nº ${doc.numero}) expirou em ${formatarData(doc.dataValidade)}.`
          : `Viatura ${viatura.matricula}: ${doc.tipo} (nº ${doc.numero}) expira em ${formatarData(doc.dataValidade)}.`;

      alertas.push({
        id: `alerta-viat-doc-${viatura.id}-${doc.id}`,
        tipo: doc.estado === 'EXPIRADO' ? 'DOCUMENTO_EXPIRADO' : 'DOCUMENTO_PROXIMO_EXPIRAR',
        urgencia,
        entidade: 'VIATURA',
        entidadeId: viatura.id,
        entidadeNome: `${viatura.marca} ${viatura.modelo} (${viatura.matricula})`,
        descricao,
        dataAlerta: agora,
      });
    }
  }

  for (const motorista of motoristas) {
    for (const doc of motorista.documentos) {
      if (doc.estado === 'VALIDO') continue;

      const urgencia = doc.estado === 'EXPIRADO' ? 'CRITICO' : 'AVISO';
      const descricao =
        doc.estado === 'EXPIRADO'
          ? `Motorista ${motorista.nomeCompleto}: ${doc.tipo} (nº ${doc.numero}) expirou em ${formatarData(doc.dataValidade)}.`
          : `Motorista ${motorista.nomeCompleto}: ${doc.tipo} (nº ${doc.numero}) expira em ${formatarData(doc.dataValidade)}.`;

      alertas.push({
        id: `alerta-mot-doc-${motorista.id}-${doc.id}`,
        tipo: doc.estado === 'EXPIRADO' ? 'DOCUMENTO_EXPIRADO' : 'DOCUMENTO_PROXIMO_EXPIRAR',
        urgencia,
        entidade: 'MOTORISTA',
        entidadeId: motorista.id,
        entidadeNome: motorista.nomeCompleto,
        descricao,
        dataAlerta: agora,
      });
    }
  }

  return alertas;
}

// ============================================================
// gerarAlertasManutencao (pure)
// ============================================================

export function gerarAlertasManutencao(
  viaturas: ViaturaComDocumentos[],
  manutencoes: ManutencaoViaturaRef[],
): Alerta[] {
  const alertas: Alerta[] = [];
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);

  const viaturasPorId = new Map(viaturas.map((v) => [v.id, v]));

  for (const m of manutencoes) {
    if (m.tipo !== 'PREVENTIVA') continue;
    if (!m.proximaManutencaoData) continue;

    const proxData = new Date(m.proximaManutencaoData);
    proxData.setHours(0, 0, 0, 0);

    if (proxData > hoje) continue;

    // #840: a manutenção cai com a viatura (FK em cascata, sem soft delete), por isso a viatura está
    // sempre na lista do mesmo tenant. Sem ela não há o que mostrar — nunca o id interno.
    const viatura = viaturasPorId.get(m.viaturaId);
    if (!viatura) continue;
    const entidadeNome = `${viatura.marca} ${viatura.modelo} (${viatura.matricula})`;
    const descricao = `Viatura ${viatura.matricula}: manutenção preventiva prevista para ${formatarData(proxData)} está em atraso.`;

    alertas.push({
      id: `alerta-manut-${m.id}`,
      tipo: 'MANUTENCAO_PENDENTE',
      urgencia: 'AVISO',
      entidade: 'VIATURA',
      entidadeId: m.viaturaId,
      entidadeNome,
      descricao,
      dataAlerta: new Date(),
    });
  }

  return alertas;
}

// ============================================================
// recalcularEstadosDocumentos (F3 — efeito de lado DB)
// ============================================================

export async function recalcularEstadosDocumentos(ctx: {
  tenantId: string;
}): Promise<{ viaturasActualizadas: number; motoristasActualizados: number }> {
  const { tenantId } = ctx;

  // Carregar todos os documentos do tenant
  const [docsViatura, docsMotorista] = await Promise.all([
    prisma.documentoViatura.findMany({
      where: { tenantId },
      select: { id: true, dataValidade: true, prazoAlertaDias: true, estado: true },
    }),
    prisma.documentoMotorista.findMany({
      where: { tenantId },
      select: { id: true, dataValidade: true, estado: true },
    }),
  ]);

  // Só os desactualizados, agrupados pelo estado novo: no máximo uma escrita por estado e por
  // tabela, seja qual for o tamanho da frota (#755). Nenhum dos dois modelos é auditado.
  const viaturasPorEstado = new Map<EstadoDocumento, string[]>();
  for (const doc of docsViatura) {
    const estado = calcularEstadoDocumento(doc.dataValidade, doc.prazoAlertaDias);
    if (doc.estado !== estado) agrupar(viaturasPorEstado, estado, doc.id);
  }
  // Documentos de motorista: prazo fixo — mesma regra da criação.
  const motoristasPorEstado = new Map<EstadoDocumento, string[]>();
  for (const doc of docsMotorista) {
    const estado = calcularEstadoDocumentoMotorista(doc.dataValidade);
    if (doc.estado !== estado) agrupar(motoristasPorEstado, estado, doc.id);
  }

  let viaturasActualizadas = 0;
  for (const [estado, ids] of viaturasPorEstado) {
    const { count } = await prisma.documentoViatura.updateMany({
      where: { tenantId, id: { in: ids } },
      data: { estado },
    });
    viaturasActualizadas += count;
  }
  let motoristasActualizados = 0;
  for (const [estado, ids] of motoristasPorEstado) {
    const { count } = await prisma.documentoMotorista.updateMany({
      where: { tenantId, id: { in: ids } },
      data: { estado },
    });
    motoristasActualizados += count;
  }

  return { viaturasActualizadas, motoristasActualizados };
}

// ============================================================
// Instância do serviço (singleton)
// ============================================================

export const alertasService: IAlertasService = {
  gerarAlertasDocumentos,
  gerarAlertasManutencao,
  recalcularEstadosDocumentos,
};

// ============================================================
// Utilitário interno
// ============================================================

function agrupar<K>(grupos: Map<K, string[]>, chave: K, id: string): void {
  const ids = grupos.get(chave);
  if (ids) ids.push(id);
  else grupos.set(chave, [id]);
}

function formatarData(data: Date): string {
  return new Date(data).toLocaleDateString('pt-PT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

// ============================================================
// Leitura do painel de transporte (#746 — movida tal e qual da page.tsx)
// ============================================================

/**
 * `/transporte` — dados de entrada dos alertas operacionais: viaturas e motoristas com os
 * documentos, e as manutenções. Três leituras, pela mesma ordem que a página fazia.
 */
export async function lerDadosAlertasPainel(ctx: Ctx) {
  const { tenantId } = ctx;
  const viaturasComDocs = await prisma.viatura.findMany({
    where: { tenantId },
    select: {
      id: true, matricula: true, marca: true, modelo: true,
      documentos: { select: { id: true, tipo: true, numero: true, dataValidade: true, estado: true } },
    },
  });

  const motoristasComDocs = await prisma.motorista.findMany({
    where: { tenantId },
    select: {
      id: true, nomeCompleto: true,
      documentos: { select: { id: true, tipo: true, numero: true, dataValidade: true, estado: true } },
    },
  });

  const manutencoesParaAlerta = await prisma.manutencaoViatura.findMany({
    where: { tenantId },
    select: { id: true, viaturaId: true, tipo: true, proximaManutencaoData: true },
  });

  return { viaturasComDocs, motoristasComDocs, manutencoesParaAlerta };
}
