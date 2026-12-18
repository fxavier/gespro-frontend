/**
 * #904 — apoio ao `instrumentation-node.ts` para exportar os logs em lote e não os
 * perder no encerramento. Sem dependências do SDK (o `instrumentation-node.ts` carrega
 * os pacotes OTel por `import('…')` literal, que o standalone precisa).
 */

/** Opções do `BatchLogRecordProcessor`, com o nome que o SDK lhes dá. */
export interface OpcoesLoteLogs {
  maxExportBatchSize?: number;
  maxQueueSize?: number;
  scheduledDelayMillis?: number;
  exportTimeoutMillis?: number;
}

/**
 * Lê as variáveis padrão `OTEL_BLRP_*` da especificação OpenTelemetry. O
 * `BatchLogRecordProcessor` do OTel JS 3.x já não as lê sozinho (só o NodeSDK o faz,
 * quando é ele a construir o processador); sem elas valem as omissões do SDK:
 * lote de 512, fila de 2048, um envio por segundo, 30 s de tecto por exportação.
 * Valores vazios, negativos ou não numéricos são ignorados.
 */
export function opcoesLoteLogsDoAmbiente(env: NodeJS.ProcessEnv = process.env): OpcoesLoteLogs {
  const ler = (nome: string): number | undefined => {
    const bruto = env[nome]?.trim();
    if (!bruto) return undefined;
    const n = Number(bruto);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };
  const opcoes: OpcoesLoteLogs = {
    maxExportBatchSize: ler('OTEL_BLRP_MAX_EXPORT_BATCH_SIZE'),
    maxQueueSize: ler('OTEL_BLRP_MAX_QUEUE_SIZE'),
    scheduledDelayMillis: ler('OTEL_BLRP_SCHEDULE_DELAY'),
    exportTimeoutMillis: ler('OTEL_BLRP_EXPORT_TIMEOUT'),
  };
  return Object.fromEntries(Object.entries(opcoes).filter(([, v]) => v !== undefined));
}

/**
 * Ouvinte de SIGTERM que encerra o SDK garantindo que o último lote sai:
 * `process.on('SIGTERM', despejarAntesDeSair(() => sdk.shutdown()))`.
 *
 * O `start-server` do Next trata o mesmo SIGTERM: fecha o servidor e chama
 * `process.exit(143)` — o que pode acontecer antes de a exportação HTTP do lote
 * terminar. Por isso, a partir do sinal, um `process.exit` espera pelo `shutdown()`
 * (com tecto `prazoMs`, para um colector em baixo não pendurar o encerramento).
 * Se ninguém mais tratar o SIGTERM, sai-se nós próprios com 143 depois do despejo.
 */
export function despejarAntesDeSair(shutdown: () => Promise<void>, prazoMs = 5_000): () => void {
  let emCurso: Promise<void> | null = null;

  return () => {
    if (emCurso) return;
    let tecto: NodeJS.Timeout | undefined;
    emCurso = Promise.race([
      shutdown().catch((e) => console.error('[instrumentation] OTel shutdown error:', e)),
      new Promise<void>((r) => {
        tecto = setTimeout(r, prazoMs);
      }),
    ]).finally(() => clearTimeout(tecto));

    const exitOriginal = process.exit;
    const aguardar = emCurso;
    process.exit = ((codigo?: number | string | null) => {
      void aguardar.finally(() => exitOriginal.call(process, codigo));
    }) as typeof process.exit;

    if (process.listenerCount('SIGTERM') === 1) {
      void aguardar.finally(() => process.exit(143));
    }
  };
}
