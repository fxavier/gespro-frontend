#!/usr/bin/env node
/**
 * Gera `src/lib/rotas-com-pagina.ts`: os padrões de URL que têm `page.tsx` (#695).
 *
 * As migalhas (`components/layout/Breadcrumbs.tsx`) só ligam a um segmento-pai que tenha página;
 * um `<Link>` para um pai sem página (ex.: `/definicoes`) dá 404 ao clicar e, em `next start`,
 * o prefetch desse 404 fica pendurado no browser (#594). O cliente não pode ler o sistema de
 * ficheiros, por isso a lista vive num módulo gerado; o teste
 * `src/lib/__tests__/migalhas-695.test.ts` falha quando fica desactualizada.
 *
 * Uso (a partir de apps/erp): node scripts/gerar-rotas-com-pagina.mjs
 */
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function paginas(dir, segs = []) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isFile() && e.name === 'page.tsx') out.push(segs);
    if (!e.isDirectory()) continue;
    // Slots paralelos e intercepções não são URLs próprios; pastas privadas não são rotas.
    if (e.name.startsWith('@') || e.name.startsWith('(.') || e.name.startsWith('_')) continue;
    const grupo = /^\(.*\)$/.test(e.name);
    out.push(...paginas(join(dir, e.name), grupo ? segs : [...segs, e.name]));
  }
  return out;
}

const rotas = [...new Set(paginas('src/app').map((s) => `/${s.join('/')}`))].sort();
const corpo = rotas.map((r) => `  '${r}',`).join('\n');
writeFileSync(
  'src/lib/rotas-com-pagina.ts',
  `/**
 * GERADO por \`node scripts/gerar-rotas-com-pagina.mjs\` — não editar à mão (#695).
 * Padrões de URL com \`page.tsx\` em src/app (grupos de rota removidos; sem slots nem intercepções).
 */
export const ROTAS_COM_PAGINA: readonly string[] = [
${corpo}
];
`,
);
console.log(`${rotas.length} rotas com página → src/lib/rotas-com-pagina.ts`);
