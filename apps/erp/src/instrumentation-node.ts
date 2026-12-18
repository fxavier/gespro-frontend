/**
 * Corpo Node-only do Instrumentation Hook (#533). Separado de
 * `instrumentation.ts` porque o Next analisa esse ficheiro também para o
 * runtime Edge e avisava «A Node.js API is used (process.on …) not supported
 * in the Edge Runtime». Aqui só se chega por `register()` quando
 * `NEXT_RUNTIME === 'nodejs'`. Comportamento e configuração: ver o cabeçalho de
 * `instrumentation.ts`.
 *
 * Os `import('…')` com string literal são deliberados: o @vercel/nft segue-os
 * e inclui os pacotes no output standalone (B1 fix).
 */
export async function registerNode(): Promise<void> {
  // #552: em produção, sem limitador partilhado, isto lança — fora do try de
  // propósito. O Next guarda a promessa rejeitada: o processo fica vivo e responde
  // 500 a todos os pedidos (/api/health incluído), e o health check impede a
  // instância de entrar ao serviço. Ver src/server/security/arranque-rate-limit.ts.
  // #735: o mesmo para o ambiente incompleto (EMAIL_PROVIDER, STORAGE_DRIVER, segredos).
  const { verificarAmbienteProducao } = await import('./server/security/arranque-ambiente');
  verificarAmbienteProducao();
  const { verificarDriverRateLimit } = await import('./server/security/arranque-rate-limit');
  verificarDriverRateLimit();

  // Arrancar sondas de saúde independentemente do OTLP estar ou não configurado.
  // Mesmo sem backend de telemetria, as métricas ficam disponíveis em /api/metrics.
  try {
    const { startProbes } = await import('./server/observability/probes');
    startProbes();
  } catch (e) {
    // Sondas não críticas — nunca bloqueiam o arranque
    console.error('[instrumentation] sondas de saúde não arrancaram:', (e as Error)?.message ?? e);
  }

  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!endpoint) {
    // OTEL não configurado — modo silencioso (não bloqueia o arranque).
    // As métricas continuam disponíveis em /api/metrics via prom-client.
    return;
  }

  try {
    // Imports estáticos-por-string: visíveis ao @vercel/nft e incluídos no standalone.
    // serverExternalPackages em next.config.ts garante que não são bundled — ficam
    // em node_modules e são carregados em runtime pelo Node.js. (B1 fix)
    const { NodeSDK } = await import('@opentelemetry/sdk-node');
    const { OTLPTraceExporter } = await import('@opentelemetry/exporter-trace-otlp-http');
    const { OTLPLogExporter } = await import('@opentelemetry/exporter-logs-otlp-http');
    // BatchLogRecordProcessor vive em @opentelemetry/sdk-logs, não em sdk-node (B1c fix)
    const { BatchLogRecordProcessor } = await import('@opentelemetry/sdk-logs');
    const { opcoesLoteLogsDoAmbiente, despejarAntesDeSair } = await import('./server/observability/otel-lote');
    const { resourceFromAttributes } = await import('@opentelemetry/resources');
    const { ATTR_SERVICE_NAME } = await import('@opentelemetry/semantic-conventions');
    // TraceIdRatioBasedSampler: sampler correcto para amostragem por ratio (M3 fix).
    // No OpenTelemetry JS 3.x vive em @opentelemetry/sdk-trace (sucessor de sdk-trace-base, #677).
    const { TraceIdRatioBasedSampler } = await import('@opentelemetry/sdk-trace');

    // Carregamento opcional: instrumentação Prisma (só se @prisma/instrumentation instalado)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let prismaInstrumentation: any[] = [];
    try {
      const { PrismaInstrumentation } = await import('@prisma/instrumentation');
      prismaInstrumentation = [new PrismaInstrumentation()];
    } catch {
      // @prisma/instrumentation não instalado — continuar sem ela
    }

    const sampleRate = parseFloat(process.env.OTEL_SAMPLE_RATE ?? '1');
    const serviceName = process.env.OTEL_SERVICE_NAME ?? 'gespro-erp';

    // Endpoints OTLP derivados do endpoint base (ADR-0026 §3 — uma variável):
    //   Traces:  <endpoint>/v1/traces
    //   Logs:    <endpoint>/v1/logs
    const traceUrl = `${endpoint}/v1/traces`;
    const logsUrl = `${endpoint}/v1/logs`;

    const sdk = new NodeSDK({
      resource: resourceFromAttributes({ [ATTR_SERVICE_NAME]: serviceName }),
      traceExporter: new OTLPTraceExporter({ url: traceUrl }),
      // Exportador de logs via OTLP para o Loki, em LOTE (#904): um pedido HTTP por
      // lote (omissão: até 512 linhas ou 1 s), não um por linha. Afinável pelas variáveis
      // padrão OTEL_BLRP_* (ver otel-lote.ts). O último lote sai no SIGTERM (abaixo).
      // OTel JS 3.x (#677): só a forma plural `logRecordProcessors`, e o processador
      // recebe opções `{ exporter }` em vez do exportador posicional.
      logRecordProcessors: [
        new BatchLogRecordProcessor({
          exporter: new OTLPLogExporter({ url: logsUrl }),
          ...opcoesLoteLogsDoAmbiente(),
        }),
      ],
      ...(prismaInstrumentation.length > 0 && { instrumentations: prismaInstrumentation }),
      // Amostragem configurável por TraceIdRatioBasedSampler (M3 fix:
      // decision:1 = RECORD_ONLY, não exportado; TraceIdRatioBasedSampler usa RECORD_AND_SAMPLED)
      ...(sampleRate < 1 && {
        sampler: new TraceIdRatioBasedSampler(sampleRate),
      }),
    });

    sdk.start();

    // Shutdown gracioso ao terminar o processo: despeja o lote de logs (e os spans)
    // antes de o process.exit do Next fechar o processo (#904).
    process.on('SIGTERM', despejarAntesDeSair(() => sdk.shutdown()));

    console.log(`[instrumentation] OpenTelemetry activo — endpoint: ${endpoint} · serviço: ${serviceName}`);
  } catch (e) {
    // Pacotes OTel não instalados ou configuração inválida — degradar silenciosamente
    console.error('[instrumentation] OpenTelemetry não disponível:', (e as Error)?.message ?? e);
  }
}
