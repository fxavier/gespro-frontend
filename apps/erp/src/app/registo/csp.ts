/**
 * Política de segurança de conteúdo da rota pública `/registo`
 * (ADR-0031 §Consequências, Requisito 2.5; spec 21 tarefa 3.4).
 *
 * O ecrã de registo é a ÚNICA rota do ERP que carrega o widget Turnstile, e o
 * widget precisa de duas coisas que a política geral proíbe: o script da
 * Cloudflare e um `<iframe>`. A excepção é **da rota**, nunca do ERP — abrir
 * `challenges.cloudflare.com` nas rotas autenticadas para servir um ecrã
 * anónimo seria pagar em toda a aplicação o preço de uma página.
 *
 * Onde é aplicada: no `src/proxy.ts` — dono único dos cabeçalhos de
 * segurança (CLAUDE.md) e o único com o `pathname` E o nonce por pedido. Não
 * no `next.config.ts`: o proxy escreve o mesmo nome de cabeçalho por último e
 * um CSP substitui-se, não se acrescenta (medido com `next build && next
 * start` + `curl -D -`). Com `CSP_ENFORCE=true` (produção desde o #739) vai em
 * `Content-Security-Policy`; sem ela, em report-only.
 *
 * O que a política muda face à geral, e só isto:
 *   · `script-src` ganha `https://challenges.cloudflare.com` (o widget);
 *   · `frame-src` passa de `'none'` para a mesma origem (o desafio é um
 *     `<iframe>`).
 * Tudo o resto é idêntico — e é o teste que o garante, directiva a directiva.
 */

import { CSP_REPORT_DIRECTIVES } from '@/lib/security/headers';

export const TURNSTILE_ORIGEM = 'https://challenges.cloudflare.com';

/**
 * Espelha `buildCspPolicy` (`src/lib/security/headers.ts`) com as duas
 * directivas acima alteradas. Os parâmetros são os mesmos por construção: o
 * proxy aplica-a com o nonce do pedido, sem perder o que a política geral já
 * dava — incluindo o destino dos relatórios de violação (#739).
 */
export function cspRegisto(nonce: string, isDev: boolean): string {
  const scriptSrc = isDev
    ? `'self' 'nonce-${nonce}' 'unsafe-eval' ${TURNSTILE_ORIGEM}`
    : `'self' 'nonce-${nonce}' ${TURNSTILE_ORIGEM}`;

  const connectSrc = isDev
    ? "'self' ws://localhost:* wss://localhost:*"
    : "'self'";

  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https://images.pexels.com https://images.unsplash.com",
    "font-src 'self' data:",
    `connect-src ${connectSrc}`,
    `frame-src ${TURNSTILE_ORIGEM}`,
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "worker-src 'self' blob:",
    ...CSP_REPORT_DIRECTIVES,
  ].join('; ');
}
