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
export function opcoesLoteLogsDoAmbiente(env: Record<string, string | undefined> = process.env): OpcoesLoteLogs {
  // `minimo` 1 para os tamanhos: com lote 0 o despejo do SDK faz `splice(0, 0)` em ciclo
  // e esfomeia o event loop (o SIGTERM pendura até ao SIGKILL); fila 0 descarta tudo.
  const ler = (nome: string, minimo = 0): number | undefined => {
    const bruto = env[nome]?.trim();
    if (!bruto) return undefined;
    const n = Number(bruto);
    return Number.isFinite(n) && n >= minimo ? n : undefined;
  };
  const opcoes: OpcoesLoteLogs = {
    maxExportBatchSize: ler('OTEL_BLRP_MAX_EXPORT_BATCH_SIZE', 1),
    maxQueueSize: ler('OTEL_BLRP_MAX_QUEUE_SIZE', 1),
    scheduledDelayMillis: ler('OTEL_BLRP_SCHEDULE_DELAY'),
    exportTimeoutMillis: ler('OTEL_BLRP_EXPORT_TIMEOUT'),
  };
  return Object.fromEntries(Object.entries(opcoes).filter(([, v]) => v !== undefined));
}

/**
 * Ouvinte de SIGTERM que encerra o SDK garantindo que o último lote sai:
 * `process.on('SIGTERM', despejarAntesDeSair(() => sdk.shutdown()))`.
 *
 * O `start-server` do Next trata o mesmo SIGTERM: fecha o servidor, drena os pedidos
 * em curso e só então chama `process.exit(143)`. O despejo corre nesse momento — não
 * no sinal, senão os logs dos pedidos ainda a drenar já não entravam no lote: a partir
 * do sinal, `process.exit` passa a correr primeiro o `shutdown()` (com tecto `prazoMs`,
 * para um colector em baixo não pendurar o encerramento) e só depois sai, com o código
 * pedido. Esse `process.exit` devolve em vez de nunca retornar; quem o chama a seguir a
 * um sinal (o Next) não faz mais nada depois. Se ninguém mais tratar o SIGTERM, sai-se
 * já com 143 (o mesmo despejo). Só SIGTERM: um Ctrl+C (SIGINT) pode perder até um lote.
 */
export function despejarAntesDeSair(shutdown: () => Promise<void>, prazoMs = 5_000): () => void {
  let instalado = false;

  return () => {
    if (instalado) return;
    instalado = true;

    const exitOriginal = process.exit;
    let despejo: Promise<void> | null = null;
    const despejar = (): Promise<void> => {
      if (despejo) return despejo;
      let tecto: NodeJS.Timeout | undefined;
      despejo = Promise.race([
        shutdown().catch((e) => console.error('[instrumentation] OTel shutdown error:', e)),
        new Promise<void>((r) => {
          tecto = setTimeout(r, prazoMs);
        }),
      ]).finally(() => clearTimeout(tecto));
      return despejo;
    };

    process.exit = ((codigo?: number | string | null) => {
      void despejar().finally(() => exitOriginal.call(process, codigo));
    }) as typeof process.exit;

    if (process.listenerCount('SIGTERM') === 1) process.exit(143);
  };
}
