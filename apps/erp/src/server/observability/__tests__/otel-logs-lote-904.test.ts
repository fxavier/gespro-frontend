/**
 * #904 — os logs saem para o OTLP em LOTE (BatchLogRecordProcessor), não um pedido
 * HTTP por linha, e o SIGTERM despeja o lote pendente antes de o processo sair.
 *
 * Prova contra o `registerNode()` real: dobra-se o NodeSDK (para apanhar os
 * `logRecordProcessors` que recebe) e o exportador OTLP (troca-se por um em memória);
 * o `@opentelemetry/sdk-logs` é o verdadeiro. Os processadores recebidos montam um
 * `LoggerProvider` e o `logger` da casa escreve por ele, como em produção.
 */
import { logs } from '@opentelemetry/api';
import { InMemoryLogRecordExporter, LoggerProvider, type LogRecordProcessor } from '@opentelemetry/sdk-logs';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

const sdkCriado = vi.fn();
let exportador: InMemoryLogRecordExporter;
let exportar: MockInstance<InMemoryLogRecordExporter['export']>;

const SIGTERM_ORIGINAIS = process.listeners('SIGTERM');
const EXIT_ORIGINAL = process.exit;

beforeEach(() => {
  vi.resetModules();
  sdkCriado.mockClear();
  exportador = new InMemoryLogRecordExporter();
  exportar = vi.spyOn(exportador, 'export');
  vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', 'http://otel.invalid:4318');
  vi.doMock('../probes', () => ({ startProbes: () => {} }));
  vi.doMock('../../security/arranque-ambiente', () => ({ verificarAmbienteProducao: () => {} }));
  vi.doMock('../../security/arranque-rate-limit', () => ({ verificarDriverRateLimit: () => {} }));
  vi.doMock('@opentelemetry/sdk-node', () => ({
    NodeSDK: class {
      private provider?: LoggerProvider;
      constructor(private opts: { logRecordProcessors: LogRecordProcessor[] }) {
        sdkCriado(opts);
      }
      start() {
        this.provider = new LoggerProvider({ processors: this.opts.logRecordProcessors });
        logs.setGlobalLoggerProvider(this.provider);
      }
      async shutdown() {
        await this.provider?.shutdown();
      }
    },
  }));
  vi.doMock('@opentelemetry/exporter-trace-otlp-http', () => ({ OTLPTraceExporter: class {} }));
  vi.doMock('@opentelemetry/exporter-logs-otlp-http', () => ({
    OTLPLogExporter: function OTLPLogExporter() {
      return exportador;
    },
  }));
  vi.doMock('@prisma/instrumentation', () => ({ PrismaInstrumentation: class {} }));
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  for (const l of process.listeners('SIGTERM')) {
    if (!SIGTERM_ORIGINAIS.includes(l)) process.removeListener('SIGTERM', l);
  }
  process.exit = EXIT_ORIGINAL;
  logs.disable();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const m of [
    '../probes',
    '../../security/arranque-ambiente',
    '../../security/arranque-rate-limit',
    '@opentelemetry/sdk-node',
    '@opentelemetry/exporter-trace-otlp-http',
    '@opentelemetry/exporter-logs-otlp-http',
    '@prisma/instrumentation',
  ]) {
    vi.doUnmock(m);
  }
});

async function arrancar() {
  const { registerNode } = await import('../../../instrumentation-node');
  await registerNode();
  expect(sdkCriado, 'o NodeSDK não foi criado').toHaveBeenCalledTimes(1);
  const { logger } = await import('../logger');
  return logger;
}

function sigterm(): () => unknown {
  const novos = process.listeners('SIGTERM').filter(
    (l) => !SIGTERM_ORIGINAIS.includes(l) && l.name !== 'ouvinteDoNext',
  );
  expect(novos, 'registerNode() tem de registar um ouvinte de SIGTERM').toHaveLength(1);
  return novos[0] as () => unknown;
}

function registosExportados(): number {
  return exportar.mock.calls.reduce((n, [lote]) => n + lote.length, 0);
}

describe('#904 — logs exportados em lote', () => {
  it('N linhas de log não fazem N exportações: ficam no lote e saem numa só', async () => {
    const logger = await arrancar();
    for (let i = 0; i < 25; i++) logger.info({ i }, `linha ${i}`);

    // Com o SimpleLogRecordProcessor haveria 25 exportações síncronas.
    expect(exportar).not.toHaveBeenCalled();

    const [processador] = (sdkCriado.mock.calls[0][0] as { logRecordProcessors: LogRecordProcessor[] })
      .logRecordProcessors;
    await processador.forceFlush();
    expect(exportar).toHaveBeenCalledTimes(1);
    expect(registosExportados()).toBe(25);
  });

  it('OTEL_BLRP_MAX_EXPORT_BATCH_SIZE parte o lote (as variáveis padrão OTEL_BLRP_* mandam)', async () => {
    vi.stubEnv('OTEL_BLRP_MAX_EXPORT_BATCH_SIZE', '10');
    const logger = await arrancar();
    for (let i = 0; i < 25; i++) logger.info({ i }, `linha ${i}`);

    const [processador] = (sdkCriado.mock.calls[0][0] as { logRecordProcessors: LogRecordProcessor[] })
      .logRecordProcessors;
    await processador.forceFlush();
    expect(exportar.mock.calls.map(([lote]) => lote.length)).toEqual([10, 10, 5]);
  });

  it('SIGTERM despeja o lote pendente ANTES de o process.exit do Next fechar o processo', async () => {
    const exitReal = vi.fn();
    process.exit = exitReal as unknown as typeof process.exit;
    // O start-server do Next regista o seu ouvinte de SIGTERM antes do hook de instrumentação.
    process.on('SIGTERM', function ouvinteDoNext() {});
    const logger = await arrancar();
    const ouvinte = sigterm();

    logger.info({}, 'última linha antes de encerrar');
    logger.warn({}, 'e mais esta');
    expect(exportar).not.toHaveBeenCalled();

    // O start-server do Next trata o SIGTERM e chama process.exit(143) no fim da sua
    // limpeza — que pode chegar antes de a exportação HTTP terminar.
    ouvinte();
    // Entre o sinal e o exit o Next ainda drena os pedidos em curso: os logs deles contam.
    logger.info({}, 'request end de um pedido a drenar');
    process.exit(143);
    expect(exitReal, 'o processo saiu antes de despejar os logs').not.toHaveBeenCalled();

    await vi.waitFor(() => expect(exitReal).toHaveBeenCalledWith(143));
    expect(registosExportados()).toBe(3);
  });
});
