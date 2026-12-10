import { NextResponse } from 'next/server';
import { withCron } from '@/lib/api/with-cron';
import { logger } from '@/server/observability/logger';
import { reprocessarNotificacoes } from '@/server/services/plataforma/notificacao.service';
import type { CodigoModulo } from '@/lib/modulos';

/**
 * Módulo a que este cron pertence (ADR-0051 §4). Verificado pelo gate-modulos.mjs.
 * NUCLEO: as notificações são de todos os tipos e de todos os tenants; o módulo de cada tipo já
 * foi decidido na emissão (`MODULO_POR_TIPO`) — isto só entrega o que ficou por entregar.
 */
export const MODULO: CodigoModulo = 'NUCLEO';

/**
 * GET /api/cron/despachar-notificacoes — reenvio dos e-mails de notificação (#758).
 *
 * O lado consumidor do «persistir-depois-enviar»: retoma as notificações cujo e-mail não saiu —
 * PENDENTE abandonadas há mais de 10 min (processo morto antes ou a meio do envio) e FALHA com
 * tentativas por gastar (no máximo 5, com espera crescente). A reserva é atómica
 * (`FOR UPDATE SKIP LOCKED`): nunca envia uma que o despacho normal esteja a enviar.
 *
 * Ao contrário do `transporte-alertas`, os e-mails saem ANTES da resposta: o corpo diz quantos
 * saíram. No máximo 500 por corrida, 5 em simultâneo.
 *
 * Idempotente: o que já saiu está ENVIADO e o que falhou só volta depois da espera.
 *
 * Protecção: `Authorization: Bearer <CRON_SECRET>`, verificada pelo `withCron`.
 * Agendamento: a cada 15 min (minuto 0, 15, 30 e 45 de cada hora) — ver infra/local/cron/crontab e
 * docs/runbooks/agendador.md. Uma corrida ainda viva quando chega a seguinte: o `withCron` responde
 * 409 `CRON_EM_CURSO` à nova; MAX_POR_CORRIDA (500) limita o que uma corrida pode demorar.
 */
export const runtime = 'nodejs';

export const GET = withCron(async () => {
  try {
    const resultado = await reprocessarNotificacoes();
    logger.info({ ...resultado }, '[cron] despachar-notificacoes concluído');

    const data = { ...resultado, timestamp: new Date().toISOString() };
    if (resultado.porRegistar > 0) {
      // Os e-mails saíram mas o desfecho não ficou gravado: a corrida dá-se como falhada.
      return NextResponse.json(
        {
          error: {
            code: 'ERRO_INTERNO',
            message: `${resultado.porRegistar} notificação(ões) sem desfecho gravado.`,
          },
          data,
        },
        { status: 500 },
      );
    }
    return NextResponse.json({ data });
  } catch (e) {
    logger.error(
      { err: { message: (e as Error)?.message, stack: (e as Error)?.stack } },
      '[cron] despachar-notificacoes falhou',
    );
    return NextResponse.json(
      { error: { code: 'ERRO_INTERNO', message: 'Erro no processamento do cron.' } },
      { status: 500 },
    );
  }
});
