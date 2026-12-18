import { RECURSOS_PESSOAIS } from '@/lib/storage/documento-config';

/**
 * Endereço do bucket para onde o browser envia os ficheiros (POST com política, ADR-0017 §1).
 *
 * Módulo sem SDK de propósito: a assinatura (`s3.ts`) e a CSP (`lib/security/headers.ts`, no
 * proxy) têm de usar a MESMA origem, senão o browser bloqueia o carregamento (#830).
 */
export function urlDoBucket(b: string, region: string): string {
  const endpoint = process.env.S3_ENDPOINT;
  if (!endpoint) return `https://${b}.s3.${region}.amazonaws.com/`;
  const u = new URL(endpoint);
  if (process.env.S3_FORCE_PATH_STYLE === 'true') {
    return `${u.origin}${u.pathname.replace(/\/$/, '')}/${b}`;
  }
  return `${u.protocol}//${b}.${u.host}${u.pathname.replace(/\/$/, '')}/`;
}

/**
 * Bucket de uma key `tenant/{tenantId}/{recurso}/…` (#834, ADR-0054 §2): os recursos de
 * `RECURSOS_PESSOAIS` vão para `S3_PESSOAL_BUCKET`; o resto, e tudo quando essa variável falta
 * (dev — em produção o arranque exige-a), para `S3_BUCKET`. `undefined` se não houver bucket.
 */
export function bucketDaKey(key: string): string | undefined {
  const recurso = key.split('/')[2];
  const pessoal = process.env.S3_PESSOAL_BUCKET?.trim();
  if (pessoal && (RECURSOS_PESSOAIS as readonly string[]).includes(recurso)) return pessoal;
  return process.env.S3_BUCKET || undefined;
}

/**
 * Origens externas dos carregamentos (bucket geral e, se definido, o dos documentos pessoais),
 * sem repetições. Vazio com o driver `local` ou com o S3 mal configurado; nunca lança.
 */
export function origensDeUpload(): string[] {
  const geral = origemDeUpload();
  if (!geral) return [];
  const pessoal = origemDoBucket(process.env.S3_PESSOAL_BUCKET?.trim());
  return pessoal && pessoal !== geral ? [geral, pessoal] : [geral];
}

function origemDoBucket(b: string | undefined): string | null {
  const { S3_REGION } = process.env;
  if (!b || !S3_REGION) return null;
  try {
    const { origin } = new URL(urlDoBucket(b, S3_REGION));
    // Um endpoint sem esquema (`minio:9000`) é um URL válido cuja origem é o texto "null".
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

/**
 * Origem externa dos carregamentos, ou `null` quando vão para a própria aplicação (driver `local`).
 * Nunca lança: corre no proxy, em todos os pedidos, e uma configuração de S3 inválida só pode
 * partir os carregamentos, não a aplicação inteira.
 */
export function origemDeUpload(): string | null {
  if (process.env.STORAGE_DRIVER !== 's3') return null;
  return origemDoBucket(process.env.S3_BUCKET);
}
