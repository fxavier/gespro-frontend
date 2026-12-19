import { NextResponse } from 'next/server';
import { withCron } from '@/lib/api/with-cron';
import type { CodigoModulo } from '@/lib/modulos';

/**
 * Módulo a que este cron pertence (ADR-0051 §4). Verificado pelo gate-modulos.mjs.
 * `NUCLEO` e não `FATURACAO`: a integridade dos documentos já emitidos é uma leitura legal que
 * não depende de o módulo estar ligado hoje (o POS também emite Factura-Recibo).
 */
export const MODULO: CodigoModulo = 'NUCLEO';
import { logger } from '@/server/observability/logger';
import { listarTenantsComAcesso } from '@/server/provisioning/tenants-com-acesso';
import {
  verificarIntegridadeFiscal,
  type DivergenciaIntegridade,
} from '@/server/services/financas/integridade-fiscal.service';

/**
 * GET /api/cron/verificar-integridade-fiscal — verificador periódico da cadeia de hash dos
 * documentos fiscais (FT, FR, NC, ND) — issue #571, ADR-0054 §3.
 *
 * Para cada tenant com acesso, recalcula a cadeia e REPORTA — nunca repara (um documento fiscal
 * não se corrige por cima). Alerta: cada documento divergente sai no logger estruturado a nível
 * `error` (`evento: 'fiscal.integridade.divergencia'`) e a corrida responde 500, para o agendador
 * a dar como falhada e o monitor de batimento (runbook §Alertas) avisar. Repetir é inócuo: só lê.
 *
 * Protecção: Authorization: Bearer <CRON_SECRET>, verificado pelo `withCron`.
 * Agendamento: diário, 03:45 UTC — ver infra/local/cron/crontab e docs/runbooks/agendador.md.
 */
export const runtime = 'nodejs';

export const GET = withCron(async () => {
  const tenants = await listarTenantsComAcesso();
  const resultados: Array<{
    tenantId: string;
    slug: string;
    documentosVerificados: number;
    semHash: number;
    divergencias: DivergenciaIntegridade[];
    erro?: string;
  }> = [];

  for (const tenant of tenants) {
    try {
      const r = await verificarIntegridadeFiscal(tenant.id);
      for (const d of r.divergencias) {
        logger.error(
          { evento: 'fiscal.integridade.divergencia', tenantId: tenant.id, ...d },
          '[cron] verificar-integridade-fiscal: documento fiscal com integridade quebrada',
        );
      }
      resultados.push({ tenantId: tenant.id, slug: tenant.slug, ...r });
    } catch (e) {
      const msg = (e as Error)?.message ?? 'Erro desconhecido';
      logger.error({ tenantId: tenant.id, err: msg }, '[cron] verificar-integridade-fiscal falhou para tenant');
      resultados.push({ tenantId: tenant.id, slug: tenant.slug, documentosVerificados: 0, semHash: 0, divergencias: [], erro: msg });
    }
  }

  const nDivergencias = resultados.reduce((a, r) => a + r.divergencias.length, 0);
  const nErro = resultados.filter((r) => r.erro).length;
  const documentosVerificados = resultados.reduce((a, r) => a + r.documentosVerificados, 0);
  logger.info(
    { totalTenants: tenants.length, documentosVerificados, nDivergencias, nErro },
    '[cron] verificar-integridade-fiscal concluído',
  );

  return NextResponse.json(
    {
      data: {
        totalTenants: tenants.length,
        documentosVerificados,
        nDivergencias,
        nErro,
        // Só os tenants com algo a dizer; os íntegros contam no total.
        resultados: resultados.filter((r) => r.divergencias.length > 0 || r.erro),
        timestamp: new Date().toISOString(),
      },
    },
    { status: nDivergencias > 0 || nErro > 0 ? 500 : 200 },
  );
});
