#!/usr/bin/env node
/**
 * Verificação pós-build (#61): nenhuma página HTML do ERP é prerendered.
 *
 * A CSP leva um nonce gerado POR PEDIDO no `src/proxy.ts`. HTML prerendered no `next build` não
 * o pode transportar: os scripts inline do Next saem sem nonce e, com `CSP_ENFORCE=true`, o
 * browser bloqueia-os — a página mostra-se mas não hidrata. Foi assim que o ecrã de login partiu
 * (#61, corrigido no #739: o layout raiz lê `headers()` e torna todas as rotas dinâmicas).
 *
 * O que este verificador apanha é a regressão silenciosa: uma rota nova com
 * `export const dynamic = 'force-static'`, `revalidate`, `generateStaticParams` ou um layout
 * raiz que deixe de ler os cabeçalhos. Lê o `prerender-manifest.json` — a fonte que o próprio
 * Next escreve — e falha com qualquer página (`routeType: 'page'`) fora das excepções.
 * Route handlers estáticos (`routeType: 'route'`: ícones, robots) não têm scripts e passam.
 *
 * Decisão e custo: ADR-0053.
 *
 *   node scripts/verificar-rotas-estaticas-61.mjs [caminho/do/prerender-manifest.json]
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Excepções, cada uma com a razão. Só entra aqui o que o Next prerendera sem passar pelo layout
 * raiz — nunca uma página nossa.
 */
const EXCEPCOES = new Map([
  [
    '/_global-error',
    'página de erro do próprio Next (app/global-error.tsx substitui o layout raiz). Com a CSP ' +
      'aplicada mostra-se sem hidratar — só aparece quando o layout raiz rebenta (ADR-0053).',
  ],
]);

const caminho =
  process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '.next', 'prerender-manifest.json');

console.log('Verificação: páginas prerendered (sem nonce CSP por pedido)');

if (!existsSync(caminho)) {
  console.error(`✗ ${caminho} não existe — corre \`next build\` antes desta verificação.`);
  process.exit(1);
}

const manifesto = JSON.parse(readFileSync(caminho, 'utf8'));

/** Página HTML: `routeType` no Next 16; sem ele (manifestos antigos), quem tem `dataRoute` RSC. */
function ehPagina(entrada) {
  if (entrada?.routeType) return entrada.routeType === 'page';
  return entrada?.dataRoute != null;
}

const violacoes = [
  ...Object.entries(manifesto.routes ?? {}),
  ...Object.entries(manifesto.dynamicRoutes ?? {}),
]
  .filter(([rota, entrada]) => ehPagina(entrada) && !EXCEPCOES.has(rota) && !EXCEPCOES.has(entrada?.srcRoute))
  .map(([rota]) => rota);

if (violacoes.length === 0) {
  console.log(`✓ Nenhuma página estática (excepções: ${[...EXCEPCOES.keys()].join(', ')}).`);
} else {
  console.error(`✗ ${violacoes.length} página(s) prerendered — com CSP_ENFORCE=true não hidratam:`);
  for (const r of [...new Set(violacoes)].sort()) console.error(`  - ${r}`);
  console.error(
    '\nRESOLUÇÃO: a página tem de ser dinâmica (é o layout raiz que o garante ao ler headers()).\n' +
      "Tira `dynamic = 'force-static'`, `revalidate` ou `generateStaticParams` da rota. Ver ADR-0053.",
  );
  process.exit(1);
}
