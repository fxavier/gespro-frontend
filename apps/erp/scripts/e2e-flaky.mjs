#!/usr/bin/env node
/**
 * Lista os E2E INSTÁVEIS de uma corrida do Playwright (#763) — os que falharam
 * e passaram numa nova tentativa (`retries` do `playwright.config.ts`).
 *
 * Os retries em CI são uma medida temporária: um teste que só passa à segunda
 * é instável, não verde. Este script torna-os visíveis sem bloquear o merge —
 * escreve-os no resumo do job (`$GITHUB_STEP_SUMMARY`) e emite um `::warning::`
 * por teste, ancorado no ficheiro e na linha. Sai SEMPRE com 0: a falha é do
 * passo do Playwright, não deste. Quando a lista estiver limpa, o follow-up do
 * #763 passa os retries a 0 (instável = falha) e este script deixa de ser preciso.
 *
 * Uso (a partir de apps/erp): node scripts/e2e-flaky.mjs [playwright-report/results.json]
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ficheiro = process.argv[2] ?? 'playwright-report/results.json';

if (!existsSync(ficheiro)) {
  console.log(`::notice::Sem relatório JSON do Playwright em ${ficheiro} — nada a listar (#763).`);
  process.exit(0);
}

let relatorio;
try {
  relatorio = JSON.parse(readFileSync(ficheiro, 'utf8'));
} catch (e) {
  console.log(`::warning::Relatório JSON do Playwright ilegível (${ficheiro}): ${e.message}`);
  process.exit(0);
}

// Escapes dos comandos de workflow do GitHub (mensagem e propriedades).
const escMsg = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escProp = (s) => escMsg(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

const raiz = relatorio.config?.rootDir ?? process.cwd();
const base = process.env.GITHUB_WORKSPACE ?? process.cwd();

/** Percorre as suites e devolve os testes com estado `flaky`. */
function instaveis(suites, titulos = []) {
  const lista = [];
  for (const suite of suites ?? []) {
    // A suite do ficheiro tem por título o próprio caminho: não entra no título do teste.
    const caminho = suite.title && suite.title !== suite.file ? [...titulos, suite.title] : titulos;
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        if (t.status !== 'flaky') continue;
        lista.push({
          ficheiro: path.relative(base, path.join(raiz, spec.file)),
          linha: spec.line,
          titulo: [...caminho, spec.title].join(' › '),
          projecto: t.projectName,
          tentativas: (t.results ?? []).length,
        });
      }
    }
    lista.push(...instaveis(suite.suites, caminho));
  }
  return lista;
}

const lista = instaveis(relatorio.suites);

for (const t of lista) {
  console.log(
    `::warning file=${escProp(t.ficheiro)},line=${t.linha},title=${escProp('E2E instável (#763)')}::` +
      escMsg(`[${t.projecto}] ${t.titulo} — passou só à tentativa ${t.tentativas}`),
  );
}

const resumo = [
  '### E2E instáveis (passaram só numa nova tentativa) — #763',
  '',
  lista.length === 0
    ? 'Nenhum.'
    : [
        `${lista.length} teste(s) — não bloqueia o merge; corrige-os antes de o CI passar a \`retries: 0\`.`,
        '',
        '| Projecto | Teste | Ficheiro | Tentativas |',
        '|---|---|---|---|',
        ...lista.map(
          (t) => `| ${t.projecto} | ${t.titulo.replace(/\|/g, '\\|')} | \`${t.ficheiro}:${t.linha}\` | ${t.tentativas} |`,
        ),
      ].join('\n'),
  '',
].join('\n');

if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, resumo);
console.log(resumo);
