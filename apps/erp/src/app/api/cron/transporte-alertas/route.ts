// F3 — Job de recálculo de estado de documentos de transporte
// Recalcula EstadoDocumento (VALIDO | PROXIMO_EXPIRAR | EXPIRADO) para todos os
// documentos de todos os tenants activos, e emite notificações idempotentes.
//
// Chamada: GET /api/cron/transporte-alertas
// Protecção: Authorization: Bearer <CRON_SECRET>, verificada pelo `withCron` (dentro do
// `withApi`: requestId, logger estruturado e métricas RED — issue #186).
// Agendamento: diário, 03:30 UTC — ver infra/local/cron/crontab e docs/runbooks/agendador.md.
//
// Nota: cron-safe — idempotente; pode ser re-executado sem efeitos secundários.
// Idempotência de notificações: uma notificação por (tipo, entidadeId, userId) por dia.
//
// Custo (#755): um número fixo de consultas por tenant, seja qual for o número de alertas e de
// utilizadores. Os e-mails saem DEPOIS da resposta, com concorrência limitada por processo: a
// resposta diz que os estados e as notificações estão gravados, não que o correio saiu (isso é
// o `estadoEnvio` de cada notificação). Um SMTP lento não consome o `--max-time` do agendador.
//
// Um tenant que falhe não impede os outros; a corrida responde 500 na mesma, para o agendador a
// dar como falhada, e traz em `data.resultados` quem falhou (`erro`).

import { NextResponse } from 'next/server';
import { withCron } from '@/lib/api/with-cron';
import { logger } from '@/server/observability/logger';
import { prismaBase } from '@/server/db/client';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { listarTenantsComAcesso } from '@/server/provisioning/tenants-com-acesso';
import { USER_ID_AUTOMATICO } from '@/server/services/financas/contabilidade.service';
import { recalcularEstadosDocumentos, gerarAlertasDocumentos } from '@/server/services/operacoes/alertas.service';
import { despacharNotificacoes, notificacaoService } from '@/server/services/plataforma/notificacao.service';
import { estadoDoTenant } from '@/server/modulos/estado';
import type { CodigoModulo } from '@/lib/modulos';

/** Módulo a que este cron pertence (ADR-0051 §4). Verificado pelo gate-modulos.mjs. */
export const MODULO: CodigoModulo = 'TRANSPORTE';

// ============================================================
// Emitir notificações para utilizadores com permissão de transporte
// ============================================================

/**
 * Permissão mínima para receber alertas de transporte.
 * Alinha com o catálogo RBAC (prisma/seed/rbac.ts).
 * Apenas utilizadores com 'transporte:viatura:listar' (ou superior) recebem
 * notificações de frota — não envia email a toda a gente (ex.: leitura@ sem transporte).
 */
const PERMISSAO_TRANSPORTE = 'transporte:viatura:listar';

async function emitirNotificacoesAlerta(
  tenantId: string,
  alertas: Array<{
    id: string;
    tipo: 'DOCUMENTO_EXPIRADO' | 'DOCUMENTO_PROXIMO_EXPIRAR' | 'MANUTENCAO_PENDENTE';
    entidadeId: string;
    entidadeNome: string;
    descricao: string;
  }>,
): Promise<{ emitidas: number; porDespachar: string[] }> {
  if (alertas.length === 0) return { emitidas: 0, porDespachar: [] };

  // MAJOR 3 FIX: Filtrar apenas utilizadores com permissão de transporte.
  // Evita enviar email diário a toda a gente (incluindo perfis sem acesso à frota).
  // Carrega via roles → rolePermissions → permissão 'transporte:viatura:listar'.
  const utilizadores = await prismaBase.user.findMany({
    where: {
      tenantId,
      ativo: true,
      deletedAt: null,
      roles: {
        some: {
          role: {
            permissions: {
              some: {
                permission: { code: PERMISSAO_TRANSPORTE },
              },
            },
          },
        },
      },
    },
    select: { id: true },
  });

  // `emitirEmLote` aceita a lista vazia: sem utilizadores não há nada a emitir.
  const { semDestinatario, porDespachar } = await notificacaoService.emitirEmLote(
    alertas.flatMap((alerta) =>
      utilizadores.map((utilizador) => ({
        userId: utilizador.id,
        tipo: alerta.tipo,
        titulo: alerta.entidadeNome,
        mensagem: alerta.descricao,
        entidadeTipo: 'VEICULO_OU_MOTORISTA',
        entidadeId: alerta.entidadeId,
      })),
    ),
    { tenantId },
  );

  // Conta alertas × utilizadores atendidos, incluindo os que já tinham sido notificados hoje.
  return {
    emitidas: alertas.length * (utilizadores.length - semDestinatario.length),
    porDespachar,
  };
}

// ============================================================
// Um tenant
// ============================================================

async function processarTenant(tenantId: string) {
  // 1. Recalcular estados dos documentos
  // O serviço usa o cliente estendido: precisa do contexto do tenant.
  const resultado = await runWithTenantContext(
    { tenantId, userId: USER_ID_AUTOMATICO },
    () => recalcularEstadosDocumentos({ tenantId }),
  );

  // 2. Carregar documentos com alertas para gerar notificações
  const [docsViatura, docsMotorista] = await Promise.all([
    prismaBase.documentoViatura.findMany({
      where: {
        tenantId,
        estado: { in: ['EXPIRADO', 'PROXIMO_EXPIRAR'] },
      },
      select: {
        id: true,
        estado: true,
        dataValidade: true,
        prazoAlertaDias: true,
        tipo: true,
        numero: true,
        viaturaId: true,
        // #840: o aviso identifica a viatura pela matrícula, não pelo id (mesma consulta: #755).
        viatura: { select: { matricula: true, marca: true, modelo: true } },
      },
    }),
    prismaBase.documentoMotorista.findMany({
      where: {
        tenantId,
        estado: { in: ['EXPIRADO', 'PROXIMO_EXPIRAR'] },
      },
      select: {
        id: true,
        estado: true,
        dataValidade: true,
        tipo: true,
        numero: true,
        motoristaId: true,
        motorista: { select: { nomeCompleto: true } },
      },
    }),
  ]);

  // Mapear para o formato esperado por gerarAlertasDocumentos
  type DocEstado = 'VALIDO' | 'PROXIMO_EXPIRAR' | 'EXPIRADO';
  const viaturasMap = new Map<
    string,
    { id: string; marca: string; modelo: string; matricula: string; documentos: Array<{ id: string; tipo: string; numero: string; dataValidade: Date; estado: DocEstado }> }
  >();

  for (const doc of docsViatura) {
    const vId = doc.viaturaId;
    if (!viaturasMap.has(vId)) {
      viaturasMap.set(vId, {
        id: vId,
        ...doc.viatura,
        documentos: [],
      });
    }
    viaturasMap.get(vId)!.documentos.push({
      id: doc.id,
      tipo: doc.tipo,
      numero: doc.numero,
      dataValidade: doc.dataValidade,
      estado: doc.estado as DocEstado,
    });
  }

  const alertasViatura = gerarAlertasDocumentos(
    Array.from(viaturasMap.values()),
    docsMotorista.map((d) => ({
      id: d.motoristaId,
      nomeCompleto: d.motorista.nomeCompleto,
      documentos: [{
        id: d.id,
        tipo: d.tipo,
        numero: d.numero,
        dataValidade: d.dataValidade,
        estado: d.estado as DocEstado,
      }],
    })),
  );

  // 3. Emitir notificações (idempotentes por entidadeId+tipo+userId por dia)
  const alertasParaEmitir = alertasViatura
    .filter((a): a is typeof a & { tipo: 'DOCUMENTO_EXPIRADO' | 'DOCUMENTO_PROXIMO_EXPIRAR' | 'MANUTENCAO_PENDENTE' } =>
      ['DOCUMENTO_EXPIRADO', 'DOCUMENTO_PROXIMO_EXPIRAR', 'MANUTENCAO_PENDENTE'].includes(a.tipo),
    )
    .map((a) => ({
      id: a.id,
      tipo: a.tipo as 'DOCUMENTO_EXPIRADO' | 'DOCUMENTO_PROXIMO_EXPIRAR' | 'MANUTENCAO_PENDENTE',
      entidadeId: a.entidadeId,
      entidadeNome: a.entidadeNome,
      descricao: a.descricao,
    }));

  const { emitidas, porDespachar } = await emitirNotificacoesAlerta(tenantId, alertasParaEmitir);

  return { ...resultado, notificacoesEmitidas: emitidas, porDespachar };
}

// ============================================================
// Handler
// ============================================================

export const GET = withCron(async () => {
  try {
    // Só tenants com acesso (não apagados, Assinatura aberta ou em Leitura) — issue #198.
    const tenants = await listarTenantsComAcesso();

    const resultados: Array<{
      tenantId: string;
      slug: string;
      viaturasActualizadas: number;
      motoristasActualizados: number;
      notificacoesEmitidas: number;
      erro?: 'ERRO_INTERNO';
    }> = [];
    const porDespachar: string[] = [];

    for (const tenant of tenants) {
      const { id: tenantId, slug } = tenant;
      try {
        // ADR-0051 §4: só processa tenants com TRANSPORTE ACTIVO.
        // DESLIGADO, LEITURA e INDISPONIVEL: salta sem recalcular nem notificar.
        const estados = await estadoDoTenant(tenantId);
        if (estados.TRANSPORTE !== 'ACTIVO') continue;

        const { porDespachar: ids, ...contagens } = await processarTenant(tenantId);
        for (const id of ids) porDespachar.push(id);
        resultados.push({ tenantId, slug, ...contagens });
      } catch (e) {
        // O detalhe fica no registo; a resposta só diz qual falhou.
        logger.error(
          { tenantId, err: { message: (e as Error)?.message, stack: (e as Error)?.stack } },
          '[cron] transporte-alertas falhou para tenant',
        );
        resultados.push({
          tenantId,
          slug,
          viaturasActualizadas: 0,
          motoristasActualizados: 0,
          notificacoesEmitidas: 0,
          erro: 'ERRO_INTERNO',
        });
      }
    }

    // Uma só fila, depois de todos os tenants, e fora da resposta (nunca lança).
    void despacharNotificacoes(porDespachar);

    const totalViatura = resultados.reduce((s, r) => s + r.viaturasActualizadas, 0);
    const totalMotorista = resultados.reduce((s, r) => s + r.motoristasActualizados, 0);
    const totalNotificacoes = resultados.reduce((s, r) => s + r.notificacoesEmitidas, 0);

    const nErro = resultados.filter((r) => r.erro).length;

    logger.info(
      {
        tenants: tenants.length,
        nErro,
        totalViaturasActualizadas: totalViatura,
        totalMotoristasActualizados: totalMotorista,
        totalNotificacoesEmitidas: totalNotificacoes,
        emailsEmFila: porDespachar.length,
      },
      '[cron] transporte-alertas concluído',
    );

    const data = {
      tenants: tenants.length,
      nErro,
      totalViaturasActualizadas: totalViatura,
      totalMotoristasActualizados: totalMotorista,
      // Alias da grafia antiga (#201), mantido por compatibilidade com quem ainda
      // o leia fora do repositório. Obsoleto: lê `totalMotoristasActualizados`.
      totalMotoistasActualizados: totalMotorista,
      totalNotificacoesEmitidas: totalNotificacoes,
      resultados: resultados.map((r) => ({ ...r, motoistasActualizados: r.motoristasActualizados })),
      timestamp: new Date().toISOString(),
    };
    if (nErro > 0) {
      return NextResponse.json(
        {
          error: { code: 'ERRO_INTERNO', message: `Erro no processamento de ${nErro} tenant(s).` },
          data,
        },
        { status: 500 },
      );
    }
    return NextResponse.json({ data });
  } catch (e) {
    logger.error(
      { err: { message: (e as Error)?.message, stack: (e as Error)?.stack } },
      '[cron] transporte-alertas falhou',
    );
    return NextResponse.json(
      { error: { code: 'ERRO_INTERNO', message: 'Erro no processamento do cron.' } },
      { status: 500 },
    );
  }
});
