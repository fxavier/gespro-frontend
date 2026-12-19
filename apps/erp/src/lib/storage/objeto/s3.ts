import 'server-only';
import { createHmac } from 'node:crypto';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ValidationError } from '@/lib/errors';
import type { ObjectStorage } from './porta';
import { bucketDaKey, urlDoBucket } from './url-bucket';

/**
 * Adaptador S3 (produção). Config via env (`S3_BUCKET`, `S3_REGION`; `S3_ENDPOINT` e
 * `S3_FORCE_PATH_STYLE` para um S3 compatível, ex.: MinIO do perfil `full` — ADR-0017 §0);
 * credenciais via cadeia default do SDK (IAM role do App Runner) — ZERO
 * segredos no repo. O cliente S3 é preguiçoso e singleton por processo.
 */

const TTL_PUT_SEGUNDOS = 60;
const ALGORITMO = 'AWS4-HMAC-SHA256';

let clienteS3: S3Client | null = null;

/** Bucket da key: o dos documentos pessoais ou o geral (#834, `bucketDaKey`). */
function bucket(key: string): string {
  const b = bucketDaKey(key);
  if (!b) throw new Error('S3_BUCKET não definido (STORAGE_DRIVER=s3)');
  return b;
}

function cliente(): S3Client {
  if (clienteS3) return clienteS3;
  const region = process.env.S3_REGION;
  if (!region) throw new Error('S3_REGION não definido (STORAGE_DRIVER=s3)');
  const endpoint = process.env.S3_ENDPOINT || undefined;
  // Sem `credentials`: usa a cadeia default (IAM role / env / perfil).
  clienteS3 = new S3Client({
    region,
    endpoint,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    // #733: tectos explícitos — sem eles um S3 lento prende o pedido indefinidamente.
    requestHandler: { connectionTimeout: 5_000, requestTimeout: 30_000 },
  });
  return clienteS3;
}

function hmac(chave: Buffer | string, dados: string): Buffer {
  return createHmac('sha256', chave).update(dados, 'utf8').digest();
}

/**
 * Assina um upload por POST com política (SigV4 de POST, ADR-0017 §1). Ao contrário do PUT por
 * query-string, a política aceita `content-length-range`: o S3 recusa (400 EntityTooLarge) um
 * ficheiro acima de `maxBytes`. A key e o Content-Type ficam presos por igualdade exacta.
 *
 * Com `checksumSha256` (SHA-256 do ficheiro em base64, calculado no browser), o formulário leva
 * `x-amz-checksum-algorithm` e `x-amz-checksum-sha256`, também presos por igualdade: um bucket
 * com Object Lock e retenção por omissão recusa escritas sem `Content-MD5` nem checksum (#575),
 * e o S3 recusa bytes que não batam com o digest.
 */
async function assinarPost(
  key: string,
  contentType: string,
  maxBytes: number,
  checksumSha256?: string,
) {
  // AWS real (sem `S3_ENDPOINT`): o Object Lock recusa o POST sem checksum com um 400 opaco. Sem
  // `crypto.subtle` (fora de HTTPS) o browser não o calcula — recusa-se aqui, com explicação (#643).
  if (!checksumSha256 && !process.env.S3_ENDPOINT) {
    throw new ValidationError(
      'O browser não conseguiu calcular o checksum do ficheiro. Abra a aplicação em HTTPS e tente de novo.',
    );
  }
  const region = process.env.S3_REGION!;
  const b = bucket(key);
  const cred = await cliente().config.credentials();
  const agora = new Date();
  const amzDate = agora.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const dia = amzDate.slice(0, 8);
  const credencial = `${cred.accessKeyId}/${dia}/${region}/s3/aws4_request`;

  const fields: Record<string, string> = {
    bucket: b,
    key,
    'Content-Type': contentType,
    'X-Amz-Algorithm': ALGORITMO,
    'X-Amz-Credential': credencial,
    'X-Amz-Date': amzDate,
  };
  if (cred.sessionToken) fields['X-Amz-Security-Token'] = cred.sessionToken;
  if (checksumSha256) {
    fields['x-amz-checksum-algorithm'] = 'SHA256';
    fields['x-amz-checksum-sha256'] = checksumSha256;
  }

  const politica = {
    expiration: new Date(agora.getTime() + TTL_PUT_SEGUNDOS * 1000).toISOString(),
    conditions: [
      ...Object.entries(fields).map(([k, v]) => ({ [k]: v })),
      ['content-length-range', 0, maxBytes],
    ],
  };
  const politicaB64 = Buffer.from(JSON.stringify(politica), 'utf8').toString('base64');
  const kDate = hmac(`AWS4${cred.secretAccessKey}`, dia);
  const kSigning = hmac(hmac(hmac(kDate, region), 's3'), 'aws4_request');
  const assinatura = createHmac('sha256', kSigning).update(politicaB64, 'utf8').digest('hex');

  return {
    method: 'POST' as const,
    url: urlDoBucket(b, region),
    fields: { ...fields, Policy: politicaB64, 'X-Amz-Signature': assinatura },
    // Num POST multipart o Content-Type vai no formulário; o browser põe o do pedido.
    headers: {},
  };
}

/**
 * `ListObjectsV2` paginado em cada bucket distinto (geral e, se definido, o pessoal — #834). Só as
 * versões correntes: um documento apagado (marcador de apagamento, versão retida pelo Object Lock
 * ou à espera de expirar no bucket pessoal) não aparece. De cada bucket, só as keys que o
 * `bucketDaKey` lá põe: um resíduo pessoal no bucket geral, de antes do #834, a aplicação já não
 * o serve — e o `get` iria procurá-lo ao bucket pessoal.
 */
async function* listarObjetosS3(prefixo: string): AsyncGenerator<string> {
  const geral = process.env.S3_BUCKET;
  if (!geral) throw new Error('S3_BUCKET não definido (STORAGE_DRIVER=s3)');
  const pessoal = process.env.S3_PESSOAL_BUCKET?.trim();
  const buckets = pessoal && pessoal !== geral ? [geral, pessoal] : [geral];
  for (const b of buckets) {
    let ContinuationToken: string | undefined;
    do {
      const r = await cliente().send(new ListObjectsV2Command({ Bucket: b, Prefix: prefixo, ContinuationToken }));
      for (const o of r.Contents ?? []) {
        if (o.Key && bucketDaKey(o.Key) === b) yield o.Key;
      }
      ContinuationToken = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (ContinuationToken);
  }
}

export function criarS3Storage(): ObjectStorage {
  return {
    async presignPut(key, { contentType, maxBytes, checksumSha256 }) {
      return assinarPost(key, contentType, maxBytes, checksumSha256);
    },

    async presignGet(key, ttlSegundos) {
      const comando = new GetObjectCommand({ Bucket: bucket(key), Key: key });
      return getSignedUrl(cliente(), comando, { expiresIn: ttlSegundos });
    },

    async put(key, bytes, contentType) {
      await cliente().send(
        new PutObjectCommand({ Bucket: bucket(key), Key: key, Body: bytes, ContentType: contentType }),
      );
    },

    async delete(key) {
      await cliente().send(new DeleteObjectCommand({ Bucket: bucket(key), Key: key }));
    },

    listar: listarObjetosS3,

    async get(key) {
      try {
        const r = await cliente().send(new GetObjectCommand({ Bucket: bucket(key), Key: key }));
        return r.Body ? await r.Body.transformToByteArray() : new Uint8Array(0);
      } catch (e) {
        if (e instanceof NoSuchKey || (e as { name?: string })?.name === 'NoSuchKey') return null;
        throw e;
      }
    },
  };
}
