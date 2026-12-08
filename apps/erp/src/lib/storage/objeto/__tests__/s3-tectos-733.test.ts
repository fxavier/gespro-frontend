/**
 * Issue #733 (RES-04) — o `S3Client` nasce com tectos de ligação e de pedido.
 *
 * O `S3Client` é o REAL, só espiado por subclasse para guardar a config e a instância. Afirma-se
 * nos dois lados: o que o driver passa ao construtor e o que o SDK fez disso (o `requestHandler`
 * resolvido tem de ser um handler HTTP com os mesmos tectos — prova que a forma literal
 * `{ connectionTimeout, requestTimeout }` é aceite e não ignorada). O `presignGet` assina
 * localmente: credenciais falsas por env, nenhuma rede.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const construcoes: { config: Record<string, unknown>; instancia: unknown }[] = [];

vi.mock('@aws-sdk/client-s3', async (importOriginal) => {
  const real = await importOriginal<typeof import('@aws-sdk/client-s3')>();
  class S3ClientEspiado extends real.S3Client {
    constructor(config: import('@aws-sdk/client-s3').S3ClientConfig) {
      super(config);
      construcoes.push({ config: config as Record<string, unknown>, instancia: this });
    }
  }
  return { ...real, S3Client: S3ClientEspiado };
});

beforeEach(() => {
  vi.resetModules(); // o cliente S3 é singleton por módulo
  construcoes.length = 0;
  process.env.STORAGE_DRIVER = 's3';
  process.env.S3_BUCKET = 'bucket-733';
  process.env.S3_REGION = 'af-south-1';
  process.env.AWS_ACCESS_KEY_ID = 'AKIAFALSO733';
  process.env.AWS_SECRET_ACCESS_KEY = 'segredo-falso-do-teste-733';
});

afterEach(() => {
  delete process.env.STORAGE_DRIVER;
  delete process.env.AWS_ACCESS_KEY_ID;
  delete process.env.AWS_SECRET_ACCESS_KEY;
});

describe('#733 — S3 com tectos de tempo', () => {
  it('o requestHandler leva connectionTimeout 5 s e requestTimeout 30 s', async () => {
    const { criarS3Storage } = await import('../s3');
    const url = await criarS3Storage().presignGet('tenant/t/x/1-a.pdf', 60);
    expect(url).toContain('X-Amz-Signature=');

    expect(construcoes).toHaveLength(1);
    expect(construcoes[0].config.requestHandler).toEqual({
      connectionTimeout: 5_000,
      requestTimeout: 30_000,
    });

    // O que o SDK construiu a partir disso: o NodeHttpHandler resolve a config de forma preguiçosa
    // (`configProvider`, só lida no 1.º pedido), por isso espera-se pela promessa em vez de abrir rede.
    const handler = (construcoes[0].instancia as { config: { requestHandler: unknown } }).config
      .requestHandler as { configProvider?: Promise<Record<string, unknown>> };
    expect(handler.configProvider).toBeInstanceOf(Promise);
    expect(await handler.configProvider).toMatchObject({
      connectionTimeout: 5_000,
      requestTimeout: 30_000,
    });
  });
});
