/**
 * #693 — o logger estruturado entrega cada registo à API de logs do OpenTelemetry
 * (é por aí que o `LoggerProvider` do `instrumentation-node.ts` o exporta por OTLP
 * para o Loki), **já redactado**: o que sai por OTLP é o mesmo que sai no stdout.
 */
import { logs, SeverityNumber } from '@opentelemetry/api';
import {
  InMemoryLogRecordExporter,
  LoggerProvider,
  SimpleLogRecordProcessor,
} from '@opentelemetry/sdk-logs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../logger';

const exportador = new InMemoryLogRecordExporter();
const fornecedor = new LoggerProvider({
  processors: [new SimpleLogRecordProcessor({ exporter: exportador })],
});

beforeAll(() => {
  logs.setGlobalLoggerProvider(fornecedor);
  // O stdout continua a ser escrito; aqui só interessa o caminho OTel.
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
});

afterAll(async () => {
  vi.restoreAllMocks();
  logs.disable();
  await fornecedor.shutdown();
});

beforeEach(() => exportador.reset());

describe('logger → API de logs do OpenTelemetry (#693)', () => {
  it('emite um LogRecord com corpo, severidade e atributos', () => {
    logger.child({ modulo: 'teste' }).info({ facturaId: 'f1', linhas: 3 }, 'factura emitida');

    const registos = exportador.getFinishedLogRecords();
    expect(registos).toHaveLength(1);
    const [r] = registos;
    expect(r.body).toBe('factura emitida');
    expect(r.severityNumber).toBe(SeverityNumber.INFO);
    expect(r.severityText).toBe('info');
    expect(r.attributes).toMatchObject({ service: 'gespro', modulo: 'teste', facturaId: 'f1', linhas: 3 });
  });

  it('mapeia os quatro níveis', () => {
    logger.debug({}, 'd');
    logger.info({}, 'i');
    logger.warn({}, 'w');
    logger.error({}, 'e');
    expect(exportador.getFinishedLogRecords().map((r) => r.severityNumber)).toEqual([
      SeverityNumber.DEBUG,
      SeverityNumber.INFO,
      SeverityNumber.WARN,
      SeverityNumber.ERROR,
    ]);
  });

  it('nunca exporta segredos nem PII — a redacção acontece antes da exportação', () => {
    logger.info(
      {
        password: 'super-secret-123',
        nuit: '400123456',
        utilizador: { email: 'a@b.mz', accessToken: 'eyJhbGci-xyz' },
      },
      'login',
    );

    const [r] = exportador.getFinishedLogRecords();
    const serializado = JSON.stringify({ body: r.body, attributes: r.attributes });
    expect(serializado).not.toContain('super-secret-123');
    expect(serializado).not.toContain('400123456');
    expect(serializado).not.toContain('eyJhbGci-xyz');
    expect(r.attributes.password).toBe('[REDACTED]');
    expect(r.attributes.nuit).toBe('[REDACTED]');
    // Objectos aninhados viram JSON (atributos OTel só aceitam primitivos), já redactados.
    expect(JSON.parse(r.attributes.utilizador as string)).toEqual({
      email: 'a@b.mz',
      accessToken: '[REDACTED]',
    });
  });

  it('sem fornecedor registado, registar não lança', () => {
    logs.disable();
    try {
      expect(() => logger.info({ a: 1 }, 'sem sdk')).not.toThrow();
    } finally {
      logs.setGlobalLoggerProvider(fornecedor);
    }
  });
});
