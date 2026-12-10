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
 * Origem externa dos carregamentos, ou `null` quando vão para a própria aplicação (driver `local`).
 * Nunca lança: corre no proxy, em todos os pedidos, e uma configuração de S3 inválida só pode
 * partir os carregamentos, não a aplicação inteira.
 */
export function origemDeUpload(): string | null {
  const { STORAGE_DRIVER, S3_BUCKET, S3_REGION } = process.env;
  if (STORAGE_DRIVER !== 's3' || !S3_BUCKET || !S3_REGION) return null;
  try {
    const { origin } = new URL(urlDoBucket(S3_BUCKET, S3_REGION));
    // Um endpoint sem esquema (`minio:9000`) é um URL válido cuja origem é o texto "null".
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}
