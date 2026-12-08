#!/usr/bin/env node
/**
 * Gate CI: páginas do dashboard sem permissão de rota (#717, SEC-02).
 *
 * A guarda de página corre no proxy (`src/proxy.ts`) e só protege rotas do mapa
 * `PERMISSAO_POR_ROTA` (`src/lib/permissoes-rotas.ts`). Uma página do dashboard fora do mapa
 * abre a qualquer sessão do tenant — foi assim que `/stock` ficou sem guarda nenhuma. Este gate
 * recusa toda a `page.tsx` de `src/app/(dashboard)` cujo caminho não caia num prefixo do mapa
 * nem numa excepção declarada abaixo, com a razão.
 *
 * Exit code 0 = OK; 1 = violações encontradas.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/** Rotas abertas a qualquer sessão do tenant, de propósito. */
const EXCEPCOES = {
  '/dashboard': 'ROTAS_PUBLICAS — o painel inicial de qualquer sessão',
  '/notificacoes': 'as notificações e preferências do próprio utilizador',
  '/sem-acesso': 'o destino da recusa do proxy',
  '/dev': 'demonstração de padrões; notFound() fora de desenvolvimento',
  '/procurement': 'só redireccionamentos para /compras (que é guardado)',
};

const mapa = readFileSync('src/lib/permissoes-rotas.ts', 'utf8');
const corpo = mapa.slice(mapa.indexOf('PERMISSAO_POR_ROTA'), mapa.indexOf('};', mapa.indexOf('PERMISSAO_POR_ROTA')));
const prefixos = [...corpo.matchAll(/'(\/[^']*)'\s*:/g)].map((m) => m[1]);
if (prefixos.length < 10) {
  console.error(`  BLOCKER não consegui ler PERMISSAO_POR_ROTA (${prefixos.length} prefixos)`);
  process.exit(1);
}

const cobre = (rota, p) => rota === p || rota.startsWith(`${p}/`);

const paginas = execFileSync('git', ['ls-files', 'src/app/(dashboard)/**/page.tsx'], { encoding: 'utf8' })
  .split('\n')
  .filter(Boolean);

const violacoes = [];
for (const f of paginas) {
  const rota =
    f
      .replace(/^src\/app\/\(dashboard\)/, '')
      .replace(/\/page\.tsx$/, '')
      .split('/')
      .filter((s) => s && !s.startsWith('@') && !/^\(.*\)/.test(s))
      .map((s) => `/${s}`)
      .join('') || '/';
  if (prefixos.some((p) => cobre(rota, p))) continue;
  if (Object.keys(EXCEPCOES).some((p) => cobre(rota, p))) continue;
  violacoes.push(`${f}  →  ${rota}`);
}

if (violacoes.length) {
  for (const v of violacoes) console.error(`  BLOCKER ${v}`);
  console.error(
    `\n${violacoes.length} página(s) sem permissão de rota: acrescente o prefixo a PERMISSAO_POR_ROTA ` +
      '(src/lib/permissoes-rotas.ts) ou, se é de propósito aberta, a EXCEPCOES neste gate, com a razão.',
  );
  process.exit(1);
}
console.log(`  OK ${paginas.length} páginas do dashboard, todas sob permissão de rota ou excepção declarada.`);
