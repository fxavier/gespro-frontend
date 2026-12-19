/**
 * Construção dos cabeçalhos de segurança HTTP — módulo do servidor (lê `STORAGE_DRIVER`/`S3_*`).
 *
 * Sem uso de crypto.getRandomValues/btoa (o nonce vem de fora) nem de server-only.
 * Recebe nonce e opções como parâmetros simples → testável em Vitest puro (Node).
 *
 * Importado TANTO no src/proxy.ts COMO nos testes, para garantir que
 * os testes exercem exactamente a mesma lógica de produção.
 */

import { origensDeUpload } from '@/lib/storage/objeto/url-bucket';

export interface SecurityHeadersOptions {
  nonce: string;
  isDev: boolean;
  /** true → Content-Security-Policy; false/omit → Content-Security-Policy-Report-Only */
  enforceCSP: boolean;
}

export interface SecurityHeaders {
  [headerName: string]: string;
}

// ---------------------------------------------------------------------------
// Destino dos relatórios de violação (#739, SEC-05)
// ---------------------------------------------------------------------------

/** Rota interna que recebe os relatórios (`src/app/api/csp-report/route.ts`). */
export const CSP_REPORT_PATH = '/api/csp-report';

/**
 * Nome do grupo declarado em `Reporting-Endpoints`. Hoje NENHUMA directiva o
 * cita (ver `CSP_REPORT_DIRECTIVES`): o cabeçalho fica, inofensivo, para o dia
 * em que o `report-to` voltar.
 */
export const CSP_REPORT_GROUP = 'csp-endpoint';

/**
 * Directiva de relatório da política — só `report-uri`. Partilhada com
 * `cspRegisto` (`src/app/registo/csp.ts`) para as duas políticas não divergirem.
 *
 * SEM `report-to`, de propósito (#739). Medido em Chromium (localhost, `next
 * start` e `next dev`): com `report-to` na política, o browser ignora o
 * `report-uri` (CSP3) e a Reporting API não entregou relatório nenhum — nem
 * com URL relativa nem absoluta, nem ao fim de 130 s. Só com `report-uri` o
 * relatório chega a `/api/csp-report` em ~5 s, em todos os browsers.
 *
 * Para o voltar a pôr: provar primeiro a entrega do `report-to` por HTTPS num
 * ambiente real (o E2E `71-csp-aplicada` vigia a entrega) e só então
 * acrescentar `report-to ${CSP_REPORT_GROUP}` aqui — o endpoint já aceita
 * `application/reports+json`.
 */
export const CSP_REPORT_DIRECTIVES: readonly string[] = [`report-uri ${CSP_REPORT_PATH}`];

/**
 * Destinos de `fetch`/XHR: a própria origem e, com `STORAGE_DRIVER=s3`, o bucket para onde o
 * `<UploadDocumento>` envia os ficheiros directamente (#830). Partilhada com a CSP do `/registo`:
 * uma navegação do lado do cliente mantém a política do primeiro documento carregado.
 */
export function connectSrc(isDev: boolean): string {
  // #834: com `S3_PESSOAL_BUCKET`, também a origem do bucket dos documentos pessoais.
  return ["'self'", isDev && 'ws://localhost:* wss://localhost:*', ...origensDeUpload()]
    .filter(Boolean)
    .join(' ');
}

/**
 * Constrói a directiva CSP completa para a aplicação GestPro.
 *
 * Turbopack/dev precisa de:
 *   - 'unsafe-eval' em script-src (HMR runtime)
 *   - ws://localhost:* em connect-src (HMR WebSocket)
 */
export function buildCspPolicy(nonce: string, isDev: boolean): string {
  const scriptSrc = isDev
    ? `'self' 'nonce-${nonce}' 'unsafe-eval'`
    : `'self' 'nonce-${nonce}'`;

  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    // Next.js injeta CSS crítico inline; Tailwind usa inline styles.
    "style-src 'self' 'unsafe-inline'",
    // Imagens: self + data URI + fontes externas declaradas em next.config.ts
    "img-src 'self' data: https://images.pexels.com https://images.unsplash.com",
    // next/font self-hosted após build
    "font-src 'self' data:",
    `connect-src ${connectSrc(isDev)}`,
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "worker-src 'self' blob:",
    ...CSP_REPORT_DIRECTIVES,
  ].join('; ');
}

/**
 * Devolve o Record de cabeçalhos de segurança HTTP prontos a aplicar à resposta.
 *
 * HSTS só em produção (não emitir em dev sobre HTTP local).
 * CSP em report-only por omissão; enforce via opção `enforceCSP: true`
 * (em produção, `CSP_ENFORCE=true` — `.railway/railway.ts`, #739). Nos dois
 * modos as violações chegam a `CSP_REPORT_PATH`.
 */
export function buildSecurityHeaders(opts: SecurityHeadersOptions): SecurityHeaders {
  const { nonce, isDev, enforceCSP } = opts;
  const cspPolicy = buildCspPolicy(nonce, isDev);
  const cspHeaderName = enforceCSP
    ? 'Content-Security-Policy'
    : 'Content-Security-Policy-Report-Only';

  const headers: SecurityHeaders = {
    [cspHeaderName]: cspPolicy,
    // Declara o grupo da Reporting API. Nenhuma directiva o cita hoje (ver
    // `CSP_REPORT_DIRECTIVES`): sem `report-to`, o browser não o usa para a CSP.
    'Reporting-Endpoints': `${CSP_REPORT_GROUP}="${CSP_REPORT_PATH}"`,
    'x-nonce': nonce,
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': [
      'camera=()',
      'microphone=()',
      'geolocation=()',
      'payment=()',
      'usb=()',
      'interest-cohort=()',
    ].join(', '),
  };

  // HSTS — apenas HTTPS; sem `preload` por omissão (irreversível; requer submissão manual)
  if (!isDev) {
    headers['Strict-Transport-Security'] = 'max-age=63072000; includeSubDomains';
  }

  return headers;
}
