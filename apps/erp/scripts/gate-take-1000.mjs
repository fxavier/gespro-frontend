#!/usr/bin/env node
/**
 * Gate CI: `take: 1000` em page.tsx (#705)
 *
 * Falha se algum `src/app/**\/page.tsx` pedir a um serviço uma página de 1000 ou mais
 * registos (`take: 1000`, `take: 5000`, `take: 1_000`…). Esse padrão servia para calcular
 * KPIs em JS: carrega linhas sem necessidade e dá números ERRADOS acima do tecto, porque
 * soma/conta só a primeira página. KPIs fazem-se no serviço com `count`/`aggregate`/
 * `groupBy` (ex.: `kpisFaturas`, `kpisContasPagar`, `contarCotacoesPorStatus`).
 *
 * Exit code 0 = OK; 1 = violações encontradas.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const SRC_APP = join(ROOT, 'src', 'app');
const TECTO = 1000;

// `take: <literal numérico>`; o valor decide-se abaixo (>= TECTO).
const TAKE_RE = /\btake\s*:\s*(\d[\d_]*)/g;

const violacoes = [];

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.next') continue;
      walk(full);
    } else if (entry.isFile() && entry.name === 'page.tsx') {
      const linhas = readFileSync(full, 'utf8').split('\n');
      linhas.forEach((linha, i) => {
        for (const m of linha.matchAll(TAKE_RE)) {
          if (Number(m[1].replaceAll('_', '')) >= TECTO) {
            violacoes.push(`${relative(ROOT, full)}:${i + 1}  →  ${linha.trim()}`);
          }
        }
      });
    }
  }
}

console.log(`Gate: take >= ${TECTO} em src/app/**/page.tsx`);
console.log('─'.repeat(60));

walk(SRC_APP);

if (violacoes.length === 0) {
  console.log(`✓ Nenhuma violação encontrada. take >= ${TECTO} em page.tsx: 0`);
  process.exit(0);
} else {
  for (const v of violacoes) console.error(`  BLOCKER ${v}`);
  console.error(
    `\n✗ ${violacoes.length} ocorrência(s) de take >= ${TECTO} em page.tsx.` +
      '\nRESOLUÇÃO: os KPIs calculam-se no serviço do domínio com count/aggregate/groupBy,' +
      '\nsobre o mesmo construtor de `where` da listagem; a tabela usa a listagem paginada normal.',
  );
  process.exit(1);
}
