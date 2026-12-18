/**
 * #904 — os ramos do despejo no SIGTERM (`despejarAntesDeSair`) e a leitura das
 * variáveis `OTEL_BLRP_*`, isolados do SDK.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { despejarAntesDeSair, opcoesLoteLogsDoAmbiente } from '../otel-lote';

const EXIT_ORIGINAL = process.exit;
let exitReal: ReturnType<typeof vi.fn>;

function diferida() {
  let resolver!: () => void;
  let rejeitar!: (e: Error) => void;
  const promessa = new Promise<void>((r, j) => {
    resolver = r;
    rejeitar = j;
  });
  return { promessa, resolver, rejeitar };
}

beforeEach(() => {
  vi.useFakeTimers();
  exitReal = vi.fn();
  process.exit = exitReal as unknown as typeof process.exit;
  // Por omissão há outro ouvinte de SIGTERM (o do Next).
  vi.spyOn(process, 'listenerCount').mockReturnValue(2);
});

afterEach(() => {
  process.exit = EXIT_ORIGINAL;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('despejarAntesDeSair (#904)', () => {
  it('o despejo corre no process.exit (não no sinal) e o exit espera por ele, com o código pedido', async () => {
    const d = diferida();
    const shutdown = vi.fn(() => d.promessa);
    despejarAntesDeSair(shutdown)();

    // Entre o sinal e o exit o Next ainda drena pedidos: o SDK continua aberto.
    expect(shutdown).not.toHaveBeenCalled();

    process.exit(7);
    expect(shutdown).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(exitReal).not.toHaveBeenCalled();

    d.resolver();
    await vi.advanceTimersByTimeAsync(0);
    expect(exitReal).toHaveBeenCalledTimes(1);
    expect(exitReal).toHaveBeenCalledWith(7);
  });

  it('um shutdown que nunca acaba não pendura o encerramento: sai ao fim do tecto', async () => {
    despejarAntesDeSair(() => new Promise<void>(() => {}), 5_000)();
    process.exit(143);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(exitReal).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(exitReal).toHaveBeenCalledWith(143);
  });

  it('um shutdown que rejeita não impede a saída', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    despejarAntesDeSair(() => Promise.reject(new Error('colector em baixo')))();
    process.exit(143);
    await vi.advanceTimersByTimeAsync(0);
    expect(exitReal).toHaveBeenCalledWith(143);
  });

  it('um segundo SIGTERM não volta a embrulhar o exit nem a encerrar o SDK', async () => {
    const shutdown = vi.fn(async () => {});
    const ouvinte = despejarAntesDeSair(shutdown);
    ouvinte();
    const embrulhado = process.exit;
    ouvinte();
    expect(process.exit).toBe(embrulhado);
    process.exit(143);
    process.exit(143);
    await vi.advanceTimersByTimeAsync(0);
    expect(shutdown).toHaveBeenCalledTimes(1);
  });

  it('se for o único ouvinte de SIGTERM, despeja e sai sozinho com 143', async () => {
    vi.mocked(process.listenerCount).mockReturnValue(1);
    const shutdown = vi.fn(async () => {});
    despejarAntesDeSair(shutdown)();
    expect(shutdown).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(exitReal).toHaveBeenCalledWith(143);
  });
});

describe('opcoesLoteLogsDoAmbiente (#904)', () => {
  it('sem variáveis não fixa nada (valem as omissões do SDK)', () => {
    expect(opcoesLoteLogsDoAmbiente({})).toEqual({});
  });

  it('lê as quatro variáveis padrão OTEL_BLRP_*', () => {
    expect(
      opcoesLoteLogsDoAmbiente({
        OTEL_BLRP_MAX_EXPORT_BATCH_SIZE: '100',
        OTEL_BLRP_MAX_QUEUE_SIZE: '400',
        OTEL_BLRP_SCHEDULE_DELAY: '0',
        OTEL_BLRP_EXPORT_TIMEOUT: '10000',
      }),
    ).toEqual({ maxExportBatchSize: 100, maxQueueSize: 400, scheduledDelayMillis: 0, exportTimeoutMillis: 10_000 });
  });

  it('ignora valores vazios, não numéricos, negativos e tamanhos 0 (lote 0 pendura o despejo)', () => {
    expect(
      opcoesLoteLogsDoAmbiente({
        OTEL_BLRP_MAX_EXPORT_BATCH_SIZE: '0',
        OTEL_BLRP_MAX_QUEUE_SIZE: '0',
        OTEL_BLRP_SCHEDULE_DELAY: 'abc',
        OTEL_BLRP_EXPORT_TIMEOUT: '-5',
      }),
    ).toEqual({});
    expect(opcoesLoteLogsDoAmbiente({ OTEL_BLRP_SCHEDULE_DELAY: '  ' })).toEqual({});
  });
});
