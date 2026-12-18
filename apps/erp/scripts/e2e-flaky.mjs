#!/usr/bin/env node
/**
 * Falha o job se houver E2E INSTÁVEIS numa corrida do Playwright (#763) — os que
 * falharam e passaram numa nova tentativa (`retries: 1` do `playwright.config.ts`).
 *
 * Um teste que só passa à segunda é instável, não verde: este script escreve-os no
 * resumo do job (`$GITHUB_STEP_SUMMARY`), com o erro da PRIMEIRA tentativa, emite um
 * `::error::` por teste, ancorado no ficheiro e na linha, e sai com 1. A nova
 * tentativa fica só para separar «instável» (falhou uma vez) de «partido» (falhou
 * as duas, e aí é o passo do Playwright que falha) e para gravar o trace
 * (`trace: 'on-first-retry'`) — nunca para deixar passar.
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

/** O erro da primeira tentativa falhada numa linha (até ao «Call log»), sem cores ANSI. */
function primeiroErro(resultados) {
  const r = (resultados ?? []).find((x) => x.status !== 'passed' && x.error);
  // eslint-disable-next-line no-control-regex
  const msg = String(r?.error?.message ?? '').replace(/\u001b\[[0-9;]*m/g, '');
  const linhas = [];
  for (const l of msg.split('\n')) {
    if (/^\s*Call log/i.test(l)) break;
    if (l.trim()) linhas.push(l.trim());
  }
  return linhas.join(' · ').slice(0, 400);
}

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
          erro: primeiroErro(t.results),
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
    `::error file=${escProp(t.ficheiro)},line=${t.linha},title=${escProp('E2E instável (#763)')}::` +
      escMsg(`[${t.projecto}] ${t.titulo} — passou só à tentativa ${t.tentativas}. 1.ª: ${t.erro}`),
  );
}

const resumo = [
  '### E2E instáveis (passaram só numa nova tentativa) — #763',
  '',
  lista.length === 0
    ? 'Nenhum.'
    : [
        `${lista.length} teste(s) — **o job falha**: um teste instável não é verde. Corrige o teste ` +
          '(ou o produto), não o tecto; o trace da nova tentativa está no relatório HTML.',
        '',
        '| Projecto | Teste | Ficheiro | Tentativas | Erro da 1.ª |',
        '|---|---|---|---|---|',
        ...lista.map(
          (t) =>
            `| ${t.projecto} | ${t.titulo.replace(/\|/g, '\\|')} | \`${t.ficheiro}:${t.linha}\` | ${t.tentativas} | ${t.erro.replace(/\|/g, '\\|')} |`,
        ),
      ].join('\n'),
  '',
].join('\n');

if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, resumo);
console.log(resumo);
process.exit(lista.length > 0 ? 1 : 0);
