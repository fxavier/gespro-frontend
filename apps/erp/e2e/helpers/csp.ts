/**
 * Vigia de violações da CSP no browser (#739, SEC-05).
 *
 * Junta duas fontes, porque nenhuma chega sozinha:
 *   · o evento `securitypolicyviolation` do documento (dispara nos dois modos —
 *     aplicada e report-only — e traz a directiva e o URL bloqueado);
 *   · a consola do browser («…violates the following Content Security Policy
 *     directive…»), que apanha o que acontece antes de o script de vigia correr.
 *
 * O registo do evento vai por `exposeFunction`, que sobrevive às navegações; o
 * `addInitScript` corre em cada documento antes de qualquer script da página.
 *
 * Uso: `const csp = await vigiarCsp(page)` antes do primeiro `goto`; no fim,
 * `expect(csp.violacoes()).toEqual([])`.
 */
import type { Page } from '@playwright/test';

export interface VigiaCsp {
  violacoes(): string[];
}

export async function vigiarCsp(page: Page): Promise<VigiaCsp> {
  const lista: string[] = [];

  await page.exposeFunction('__gesproViolacaoCsp', (linha: string) => {
    lista.push(linha);
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      const w = window as unknown as { __gesproViolacaoCsp?: (l: string) => void };
      w.__gesproViolacaoCsp?.(
        `[evento] ${e.disposition} ${e.effectiveDirective} ${e.blockedURI || '(inline)'} @ ${location.pathname}`,
      );
    });
  });
  page.on('console', (msg) => {
    const texto = msg.text();
    if (/Content Security Policy/i.test(texto)) {
      lista.push(`[consola] ${texto.slice(0, 300)} @ ${new URL(page.url()).pathname}`);
    }
  });

  return { violacoes: () => [...lista] };
}
