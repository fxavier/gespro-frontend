/**
 * Oráculo #834 (ADR-0056) — com o bucket pessoal (`S3_PESSOAL_BUCKET`), o browser envia documentos
 * para DOIS buckets e a CSP tem de aceitar as duas origens — e só essas.
 *
 * Escrito pelo verificador, não pelo autor da implementação (doutrina
 * docs/agentic/00-doutrina-loop-e-grafo.md); um agente de implementação que o altere é BLOCKER.
 *
 * Contrato:
 *   1. `STORAGE_DRIVER=s3` + `S3_PESSOAL_BUCKET`: `connect-src` traz a origem do bucket geral e a do
 *      pessoal, por esta ordem (AWS virtual-host: duas origens distintas);
 *   2. quando coincidem (path-style com `S3_ENDPOINT`) a origem aparece uma só vez;
 *   3. a origem do pessoal é a da URL que o presign REAL devolve para uma key de colaborador;
 *   4. sem `S3_PESSOAL_BUCKET` a política é a de hoje (o oráculo do #830 continua a valer);
 *   5. com o driver local, `S3_PESSOAL_BUCKET` sozinho não abre origem nenhuma;
 *   6. nenhuma outra directiva muda.
 * Credenciais FALSAS; assinar não fala com a rede.
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCspPolicy } from '@/lib/security/headers';
import { criarS3Storage } from '@/lib/storage/objeto/s3';

const NONCE = 'bm9uY2UtODM0';
const CHECKSUM = createHash('sha256').update('ficheiro-834').digest('base64');

type Ambiente = Record<string, string | undefined>;

const VARIAVEIS = [
  'STORAGE_DRIVER',
  'S3_BUCKET',
  'S3_PESSOAL_BUCKET',
  'S3_REGION',
  'S3_ENDPOINT',
  'S3_FORCE_PATH_STYLE',
  'CSP_ENFORCE',
  'AWS_SESSION_TOKEN',
  'AWS_PROFILE',
] as const;

function ambiente(env: Ambiente) {
  for (const [nome, valor] of Object.entries(env)) vi.stubEnv(nome, valor);
}

beforeEach(() => {
  for (const nome of VARIAVEIS) vi.stubEnv(nome, undefined);
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'AKIAORACULO834TESTE');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'segredo-falso-do-oraculo-834');
});
afterEach(() => vi.unstubAllEnvs());

function directivas(politica: string): Map<string, string[]> {
  return new Map(
    politica.split(';').map((parte) => {
      const [nome, ...fontes] = parte.trim().split(/\s+/);
      return [nome, fontes] as const;
    }),
  );
}

const S3: Ambiente = { STORAGE_DRIVER: 's3', S3_BUCKET: 'docs-834', S3_REGION: 'eu-central-1' };
const COM_PESSOAL: Ambiente = { ...S3, S3_PESSOAL_BUCKET: 'pessoal-834' };
const GERAL_AWS = 'https://docs-834.s3.eu-central-1.amazonaws.com';
const PESSOAL_AWS = 'https://pessoal-834.s3.eu-central-1.amazonaws.com';

describe('#834 — a CSP aceita os dois buckets', () => {
  it('AWS: connect-src traz a origem geral e a pessoal, por esta ordem', () => {
    ambiente(COM_PESSOAL);
    expect(directivas(buildCspPolicy(NONCE, false)).get('connect-src')).toEqual([
      "'self'",
      GERAL_AWS,
      PESSOAL_AWS,
    ]);
  });

  it('em dev as duas origens juntam-se ao WebSocket do HMR', () => {
    ambiente(COM_PESSOAL);
    expect(directivas(buildCspPolicy(NONCE, true)).get('connect-src')).toEqual([
      "'self'",
      'ws://localhost:*',
      'wss://localhost:*',
      GERAL_AWS,
      PESSOAL_AWS,
    ]);
  });

  it('a origem pessoal é a da URL que o presign devolve para um documento de colaborador', async () => {
    ambiente(COM_PESSOAL);
    const { url } = await criarS3Storage().presignPut('tenant/t/colaborador/c/1-bi.pdf', {
      contentType: 'application/pdf',
      maxBytes: 1024,
      checksumSha256: CHECKSUM,
    });
    expect(new URL(url).origin).toBe(PESSOAL_AWS);
    expect(directivas(buildCspPolicy(NONCE, false)).get('connect-src')).toContain(new URL(url).origin);
  });

  it('path-style com S3_ENDPOINT: as duas coincidem e a origem aparece uma só vez', () => {
    ambiente({ ...COM_PESSOAL, S3_ENDPOINT: 'http://minio.local:9000', S3_FORCE_PATH_STYLE: 'true' });
    expect(directivas(buildCspPolicy(NONCE, false)).get('connect-src')).toEqual([
      "'self'",
      'http://minio.local:9000',
    ]);
  });

  it('virtual-host com S3_ENDPOINT: duas origens distintas', () => {
    ambiente({ ...COM_PESSOAL, S3_ENDPOINT: 'https://objectos.exemplo.mz:8443' });
    expect(directivas(buildCspPolicy(NONCE, false)).get('connect-src')).toEqual([
      "'self'",
      'https://docs-834.objectos.exemplo.mz:8443',
      'https://pessoal-834.objectos.exemplo.mz:8443',
    ]);
  });

  it('o mesmo nome nos dois buckets: uma só origem', () => {
    ambiente({ ...S3, S3_PESSOAL_BUCKET: 'docs-834' });
    expect(directivas(buildCspPolicy(NONCE, false)).get('connect-src')).toEqual(["'self'", GERAL_AWS]);
  });

  it('só connect-src muda: as outras directivas ficam iguais às de sem bucket pessoal', () => {
    ambiente(S3);
    const sem = directivas(buildCspPolicy(NONCE, false));
    ambiente(COM_PESSOAL);
    const com = directivas(buildCspPolicy(NONCE, false));
    sem.delete('connect-src');
    com.delete('connect-src');
    expect(com).toEqual(sem);
  });
});

describe('#834 — sem bucket pessoal, ou sem S3, nada muda', () => {
  it.each([
    ['por definir', undefined],
    ['vazio', ''],
  ])('S3_PESSOAL_BUCKET %s: só a origem geral', (_n, valor) => {
    ambiente({ ...S3, S3_PESSOAL_BUCKET: valor });
    expect(directivas(buildCspPolicy(NONCE, false)).get('connect-src')).toEqual(["'self'", GERAL_AWS]);
  });

  it.each([
    ['driver local', { STORAGE_DRIVER: 'local', S3_PESSOAL_BUCKET: 'pessoal-834', S3_REGION: 'local' }],
    ['driver ausente', { S3_PESSOAL_BUCKET: 'pessoal-834', S3_REGION: 'local' }],
  ] as Array<[string, Ambiente]>)('%s com S3_PESSOAL_BUCKET: nenhuma origem externa', (_n, env) => {
    ambiente(env);
    expect(directivas(buildCspPolicy(NONCE, false)).get('connect-src')).toEqual(["'self'"]);
  });
});
