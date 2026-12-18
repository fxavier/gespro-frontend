/**
 * Oráculo #834 (ADR-0056) — os documentos pessoais (colaborador, motorista) vão para um bucket
 * próprio, `S3_PESSOAL_BUCKET`, separado do bucket geral (`S3_BUCKET`).
 *
 * Escrito pelo verificador, não pelo autor da implementação (doutrina
 * docs/agentic/00-doutrina-loop-e-grafo.md); um agente de implementação que o altere é BLOCKER.
 * NUNCA `vitest -u`.
 *
 * Contrato:
 *   - `RECURSOS_PESSOAIS` (client-safe, `@/lib/storage/documento-config`) = colaborador, motorista;
 *   - `criarS3Storage()` encaminha pela key: `tenant/{t}/{recurso}/{id}/…` com `recurso` em
 *     `RECURSOS_PESSOAIS` usa `S3_PESSOAL_BUCKET`; qualquer outra key usa `S3_BUCKET`;
 *   - vale para as quatro operações: presignPut (campo `bucket` do formulário, URL e política),
 *     presignGet (bucket da URL assinada), put e delete (Bucket do comando enviado);
 *   - sem `S3_PESSOAL_BUCKET` (ou vazio) as keys pessoais caem no `S3_BUCKET` (dev; em produção o
 *     arranque recusa, `arranque-ambiente.ts`).
 *
 * O `S3Client` é dobrado SÓ no `send` (subclasse do real): put/delete ficam espiados e os
 * presign usam a configuração real. Credenciais FALSAS; assinar não fala com a rede.
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock('@aws-sdk/client-s3', async (importOriginal) => {
  const original = await importOriginal<typeof import('@aws-sdk/client-s3')>();
  class S3ClientDobrado extends original.S3Client {
    override send = mocks.send as unknown as InstanceType<typeof original.S3Client>['send'];
  }
  return { ...original, S3Client: S3ClientDobrado };
});

import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { criarS3Storage } from '../s3';

const REGIAO = 'af-south-1';
const GERAL = 'gespro-docs-834';
const PESSOAL = 'gespro-pessoal-834';
const CHECKSUM = createHash('sha256').update('ficheiro-834').digest('base64');
const PDF = new TextEncoder().encode('%PDF-1.7 bilhete de identidade');

const PESSOAIS: Array<[string, string]> = [
  ['colaborador', 'tenant/tenant-834/colaborador/col1/1700000000000-bi.pdf'],
  ['motorista', 'tenant/tenant-834/motorista/mot1/1700000000000-carta.pdf'],
];

const GERAIS: Array<[string, string]> = [
  ['fornecedor', 'tenant/tenant-834/fornecedor/forn1/1700000000000-contrato.pdf'],
  ['encerramento', 'tenant/tenant-834/encerramento/enc1/balanco.pdf'],
  ['viatura', 'tenant/tenant-834/viatura/v1/1700000000000-livrete.pdf'],
  ['ativo', 'tenant/tenant-834/ativo/a1/1700000000000-factura.pdf'],
  // O recurso é o 3.º segmento: um tenant chamado «colaborador» não torna a key pessoal.
  ['tenant chamado colaborador', 'tenant/colaborador/fornecedor/forn1/x.pdf'],
];

beforeEach(() => {
  vi.stubEnv('S3_BUCKET', GERAL);
  vi.stubEnv('S3_PESSOAL_BUCKET', PESSOAL);
  vi.stubEnv('S3_REGION', REGIAO);
  vi.stubEnv('S3_ENDPOINT', undefined);
  vi.stubEnv('S3_FORCE_PATH_STYLE', undefined);
  vi.stubEnv('AWS_SESSION_TOKEN', undefined);
  vi.stubEnv('AWS_PROFILE', undefined);
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'AKIAORACULO834TESTE');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'segredo-falso-do-oraculo-834');
  mocks.send.mockReset();
  mocks.send.mockResolvedValue({});
});
afterEach(() => vi.unstubAllEnvs());

function campo(fields: Record<string, string>, nome: string): string | undefined {
  const k = Object.keys(fields).find((f) => f.toLowerCase() === nome.toLowerCase());
  return k === undefined ? undefined : fields[k];
}

/** Bucket nas condições de igualdade da política (`{ bucket }` ou `["eq", "$bucket", v]`). */
function bucketDaPolitica(fields: Record<string, string>): string[] {
  const p = JSON.parse(Buffer.from(campo(fields, 'Policy')!, 'base64').toString('utf8')) as {
    conditions: Array<Record<string, string> | unknown[]>;
  };
  const out: string[] = [];
  for (const c of p.conditions) {
    if (Array.isArray(c)) {
      if (String(c[0]).toLowerCase() === 'eq' && String(c[1]).toLowerCase() === '$bucket') out.push(String(c[2]));
    } else {
      for (const [k, v] of Object.entries(c)) if (k.toLowerCase() === 'bucket') out.push(String(v));
    }
  }
  return out;
}

async function bucketDoPut(key: string): Promise<string | undefined> {
  await criarS3Storage().put(key, PDF, 'application/pdf');
  expect(mocks.send).toHaveBeenCalledTimes(1);
  const cmd = mocks.send.mock.calls[0]![0] as InstanceType<typeof PutObjectCommand>;
  expect(cmd).toBeInstanceOf(PutObjectCommand);
  expect(cmd.input.Key).toBe(key);
  return cmd.input.Bucket;
}

async function bucketDoDelete(key: string): Promise<string | undefined> {
  await criarS3Storage().delete(key);
  expect(mocks.send).toHaveBeenCalledTimes(1);
  const cmd = mocks.send.mock.calls[0]![0] as InstanceType<typeof DeleteObjectCommand>;
  expect(cmd).toBeInstanceOf(DeleteObjectCommand);
  expect(cmd.input.Key).toBe(key);
  return cmd.input.Bucket;
}

/** Virtual-host da AWS (sem `S3_ENDPOINT`): o bucket é o 1.º rótulo do host. */
async function bucketDoGet(key: string): Promise<string> {
  const url = new URL(await criarS3Storage().presignGet(key, 300));
  expect(url.host.endsWith(`.s3.${REGIAO}.amazonaws.com`), url.host).toBe(true);
  return url.host.split('.')[0]!;
}

async function assinarPut(key: string) {
  return criarS3Storage().presignPut(key, {
    contentType: 'application/pdf',
    maxBytes: 1024,
    checksumSha256: CHECKSUM,
  }) as Promise<{ url: string; fields: Record<string, string> }>;
}

describe('#834 — RECURSOS_PESSOAIS', () => {
  it('são exactamente colaborador e motorista, e todos são recursos de documento', async () => {
    const cfg = (await import('@/lib/storage/documento-config')) as Record<string, unknown>;
    const pessoais = cfg.RECURSOS_PESSOAIS as readonly string[] | undefined;
    expect(pessoais, 'falta o export RECURSOS_PESSOAIS').toBeDefined();
    expect([...pessoais!].sort()).toEqual(['colaborador', 'motorista']);
    for (const r of pessoais!) expect(cfg.RECURSOS_DOCUMENTO as readonly string[]).toContain(r);
  });
});

describe('#834 — documentos pessoais vão para S3_PESSOAL_BUCKET', () => {
  it.each(PESSOAIS)('%s: put', async (_r, key) => {
    expect(await bucketDoPut(key)).toBe(PESSOAL);
  });

  it.each(PESSOAIS)('%s: delete', async (_r, key) => {
    expect(await bucketDoDelete(key)).toBe(PESSOAL);
  });

  it.each(PESSOAIS)('%s: presignGet', async (_r, key) => {
    expect(await bucketDoGet(key)).toBe(PESSOAL);
  });

  it.each(PESSOAIS)('%s: presignPut (campo bucket, URL e política)', async (_r, key) => {
    const r = await assinarPut(key);
    expect(campo(r.fields, 'bucket')).toBe(PESSOAL);
    expect(new URL(r.url).origin).toBe(`https://${PESSOAL}.s3.${REGIAO}.amazonaws.com`);
    expect(bucketDaPolitica(r.fields)).toEqual([PESSOAL]);
  });
});

describe('#834 — os outros documentos continuam em S3_BUCKET', () => {
  it.each(GERAIS)('%s: put', async (_r, key) => {
    expect(await bucketDoPut(key)).toBe(GERAL);
  });

  it.each(GERAIS)('%s: delete', async (_r, key) => {
    expect(await bucketDoDelete(key)).toBe(GERAL);
  });

  it.each(GERAIS)('%s: presignGet', async (_r, key) => {
    expect(await bucketDoGet(key)).toBe(GERAL);
  });

  it.each(GERAIS)('%s: presignPut (campo bucket, URL e política)', async (_r, key) => {
    const r = await assinarPut(key);
    expect(campo(r.fields, 'bucket')).toBe(GERAL);
    expect(new URL(r.url).origin).toBe(`https://${GERAL}.s3.${REGIAO}.amazonaws.com`);
    expect(bucketDaPolitica(r.fields)).toEqual([GERAL]);
  });
});

describe.each([
  ['S3_PESSOAL_BUCKET por definir', undefined],
  ['S3_PESSOAL_BUCKET vazio', ''],
])('#834 — %s: as keys pessoais caem no S3_BUCKET (dev)', (_n, valor) => {
  beforeEach(() => vi.stubEnv('S3_PESSOAL_BUCKET', valor));

  it.each(PESSOAIS)('%s: put, delete, presignGet e presignPut no S3_BUCKET', async (_r, key) => {
    expect(await bucketDoPut(key)).toBe(GERAL);
    mocks.send.mockClear();
    expect(await bucketDoDelete(key)).toBe(GERAL);
    expect(await bucketDoGet(key)).toBe(GERAL);
    const r = await assinarPut(key);
    expect(campo(r.fields, 'bucket')).toBe(GERAL);
    expect(new URL(r.url).origin).toBe(`https://${GERAL}.s3.${REGIAO}.amazonaws.com`);
  });
});
