/**
 * Issue #925 — a porta `ObjectStorage` lista e lê objectos, para a exportação integral levar os
 * ficheiros carregados.
 *
 * Contrato:
 *   - `listar(prefixo)` → as keys dos objectos CORRENTES sob o prefixo, por ordem, sem repetições;
 *   - `get(key)` → os bytes do objecto, ou `null` se já não existir.
 *
 *   local: percorre a pasta; os sidecars `.ct` não são objectos; nada fora do prefixo.
 *   s3:    `ListObjectsV2` paginado em cada bucket distinto (`S3_BUCKET` e `S3_PESSOAL_BUCKET`,
 *          #834) e, de cada bucket, só as keys que o `bucketDaKey` lá põe — as que a aplicação
 *          consegue servir; versões não correntes não existem para o `ListObjectsV2`, logo um
 *          documento apagado não volta. `get` usa o bucket da key; `NoSuchKey` → `null`.
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock('@aws-sdk/client-s3', async (importOriginal) => {
  const original = await importOriginal<typeof import('@aws-sdk/client-s3')>();
  class S3ClientDobrado extends original.S3Client {
    override send = mocks.send as unknown as InstanceType<typeof original.S3Client>['send'];
  }
  return { ...original, S3Client: S3ClientDobrado };
});

import { GetObjectCommand, ListObjectsV2Command, NoSuchKey } from '@aws-sdk/client-s3';
import { criarS3Storage } from '../s3';
import { criarLocalStorage, guardarObjetoLocal } from '../local';

async function todas(it: AsyncIterable<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const k of it) out.push(k);
  return out;
}

const bytes = (s: string) => new TextEncoder().encode(s);

describe('#925 — adaptador local: listar e get', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gespro-925-'));
  });
  beforeEach(() => vi.stubEnv('STORAGE_LOCAL_DIR', dir));
  afterEach(() => vi.unstubAllEnvs());
  afterAll(() => fs.rm(dir, { recursive: true, force: true }));

  it('lista só os objectos do prefixo, sem sidecars, por ordem; get devolve os bytes', async () => {
    await guardarObjetoLocal('tenant/t-a/fornecedor/f1/u1-contrato.pdf', bytes('%PDF contrato'), 'application/pdf');
    await guardarObjetoLocal('tenant/t-a/colaborador/c1/u2-bi.pdf', bytes('%PDF bi'), 'application/pdf');
    await guardarObjetoLocal('tenant/t-a/encerramento/e1/balanco.pdf', bytes('%PDF balanco'), 'application/pdf');
    // Um ficheiro do cliente cujo nome acaba em `.ct` é um objecto, não um sidecar.
    await guardarObjetoLocal('tenant/t-a/ativo/a1/u3-notas.ct', bytes('texto'), 'text/plain');
    await guardarObjetoLocal('tenant/t-b/fornecedor/f9/u9-outro.pdf', bytes('%PDF outro'), 'application/pdf');
    await guardarObjetoLocal('tenant/t-ab/fornecedor/f9/u9-prefixo.pdf', bytes('%PDF prefixo'), 'application/pdf');

    const s = criarLocalStorage();
    expect(await todas(s.listar('tenant/t-a/'))).toEqual([
      'tenant/t-a/ativo/a1/u3-notas.ct',
      'tenant/t-a/colaborador/c1/u2-bi.pdf',
      'tenant/t-a/encerramento/e1/balanco.pdf',
      'tenant/t-a/fornecedor/f1/u1-contrato.pdf',
    ]);
    expect(new TextDecoder().decode((await s.get('tenant/t-a/fornecedor/f1/u1-contrato.pdf'))!)).toBe('%PDF contrato');
    expect(new TextDecoder().decode((await s.get('tenant/t-a/ativo/a1/u3-notas.ct'))!)).toBe('texto');
  });

  it('prefixo sem pasta → nada; key inexistente → null; apagado deixa de ser listado', async () => {
    const s = criarLocalStorage();
    expect(await todas(s.listar('tenant/nao-existe/'))).toEqual([]);
    expect(await s.get('tenant/t-a/fornecedor/f1/nao-existe.pdf')).toBeNull();

    await guardarObjetoLocal('tenant/t-c/viatura/v1/u1-livrete.pdf', bytes('x'), 'application/pdf');
    await s.delete('tenant/t-c/viatura/v1/u1-livrete.pdf');
    expect(await todas(s.listar('tenant/t-c/'))).toEqual([]);
  });

  it('recusa um prefixo fora do directório base', async () => {
    const s = criarLocalStorage();
    await expect(todas(s.listar('../../'))).rejects.toThrow();
  });
});

const REGIAO = 'af-south-1';
const GERAL = 'gespro-docs-925';
const PESSOAL = 'gespro-pessoal-925';

function pagina(keys: string[], seguinte?: string) {
  return {
    Contents: keys.map((Key) => ({ Key })),
    IsTruncated: seguinte !== undefined,
    NextContinuationToken: seguinte,
  };
}

describe('#925 — adaptador s3: listar e get', () => {
  beforeEach(() => {
    vi.stubEnv('S3_BUCKET', GERAL);
    vi.stubEnv('S3_PESSOAL_BUCKET', PESSOAL);
    vi.stubEnv('S3_REGION', REGIAO);
    vi.stubEnv('S3_ENDPOINT', undefined);
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'AKIAORACULO925TESTE');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'segredo-falso-do-oraculo-925');
    mocks.send.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it('pagina nos dois buckets e só traz de cada um as keys que lá vivem', async () => {
    mocks.send.mockImplementation(async (cmd: unknown) => {
      expect(cmd).toBeInstanceOf(ListObjectsV2Command);
      const { Bucket, Prefix, ContinuationToken } = (cmd as InstanceType<typeof ListObjectsV2Command>).input;
      expect(Prefix).toBe('tenant/t-a/');
      if (Bucket === GERAL && !ContinuationToken) {
        return pagina(['tenant/t-a/ativo/a1/x.pdf'], 'tok-2');
      }
      if (Bucket === GERAL && ContinuationToken === 'tok-2') {
        // Resíduo de antes do #834 no bucket geral: a aplicação já não o serve.
        return pagina(['tenant/t-a/colaborador/c1/antigo.pdf', 'tenant/t-a/fornecedor/f1/y.pdf']);
      }
      if (Bucket === PESSOAL) return pagina(['tenant/t-a/colaborador/c1/bi.pdf', 'tenant/t-a/motorista/m1/carta.pdf']);
      throw new Error(`pedido inesperado: ${Bucket} ${ContinuationToken}`);
    });

    expect(await todas(criarS3Storage().listar('tenant/t-a/'))).toEqual([
      'tenant/t-a/ativo/a1/x.pdf',
      'tenant/t-a/fornecedor/f1/y.pdf',
      'tenant/t-a/colaborador/c1/bi.pdf',
      'tenant/t-a/motorista/m1/carta.pdf',
    ]);
  });

  it('sem S3_PESSOAL_BUCKET lista um só bucket', async () => {
    vi.stubEnv('S3_PESSOAL_BUCKET', '');
    mocks.send.mockResolvedValue(pagina(['tenant/t-a/colaborador/c1/bi.pdf']));
    expect(await todas(criarS3Storage().listar('tenant/t-a/'))).toEqual(['tenant/t-a/colaborador/c1/bi.pdf']);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect((mocks.send.mock.calls[0]![0] as InstanceType<typeof ListObjectsV2Command>).input.Bucket).toBe(GERAL);
  });

  it('get lê do bucket da key; NoSuchKey → null', async () => {
    mocks.send.mockImplementation(async (cmd: unknown) => {
      expect(cmd).toBeInstanceOf(GetObjectCommand);
      const { Bucket, Key } = (cmd as InstanceType<typeof GetObjectCommand>).input;
      if (Key === 'tenant/t-a/colaborador/c1/bi.pdf') {
        expect(Bucket).toBe(PESSOAL);
        return { Body: { transformToByteArray: async () => bytes('%PDF bi') } };
      }
      throw new NoSuchKey({ message: 'não existe', $metadata: {} });
    });
    const s = criarS3Storage();
    expect(new TextDecoder().decode((await s.get('tenant/t-a/colaborador/c1/bi.pdf'))!)).toBe('%PDF bi');
    expect(await s.get('tenant/t-a/fornecedor/f1/sumiu.pdf')).toBeNull();
  });

  it('outro erro do S3 propaga-se', async () => {
    mocks.send.mockRejectedValue(new Error('AccessDenied'));
    await expect(criarS3Storage().get('tenant/t-a/fornecedor/f1/y.pdf')).rejects.toThrow('AccessDenied');
  });
});
