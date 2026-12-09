#!/usr/bin/env node
/**
 * Gate CI: tecto de casts que fogem ao sistema de tipos (#748, ARQ-11; tecto: ADR-0024 §4).
 *
 * `x as unknown as T` e `x as never` desligam o compilador: um enum renomeado ou um campo
 * retirado do schema passa no `tsc` e só rebenta em runtime. Não se apagam os que existem de uma
 * vez — este gate garante que o número só desce.
 *
 * Conta em `src/`, fora de testes (`__tests__/`, `*.test.*`, `*.spec.*`):
 *   1. DUPLO — uma conversão cujo operando já é uma conversão para `unknown`:
 *      `x as unknown as T`, `(x as unknown) as T`, `<T><unknown>x`.
 *   2. NEVER — uma conversão para `never` ou `never[]`.
 * `x as unknown as never` é uma conversão para `never`: conta uma vez.
 * Lê a árvore sintáctica, não o texto: comentários, strings e texto JSX não contam; um cast partido
 * por quebras de linha (o TypeScript só as admite depois do `as`) ou por um comentário conta, e o
 * que está dentro de `${…}` também. O parser é o do Babel porque o `typescript` 7 (nativo) já não
 * expõe um em JavaScript.
 *
 * O número tem de ser IGUAL ao TECTO:
 *   - acima: falha e lista os ficheiros. Derive o tipo (`Prisma.XGetPayload<…>`, enums do
 *     `@prisma/client`, `TxClient`) — o tecto não se sobe;
 *   - abaixo: também falha, a pedir que se baixe o TECTO no mesmo pull request. Sem isso, a folga
 *     deixava entrar casts novos.
 *
 * Raiz: argumento 1, ou `GATE_CASTS_ROOT`, ou o `cwd` (a pasta `apps/erp`). `contarCasts` e
 * `verificarCasts` não saem do processo, para testes em caixa preta numa árvore temporária.
 *
 * Exit code 0 = igual ao tecto; 1 = acima ou abaixo.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from '@babel/parser';

/** Só desce. */
export const TECTO = 256;

function ehTeste(nome) {
  return /\.(test|spec)\.[cm]?[jt]sx?$/.test(nome);
}

function listarFicheiros(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const nome of readdirSync(dir)) {
    if (nome === '__tests__' || nome === 'node_modules' || nome === '.next') continue;
    const p = join(dir, nome);
    if (statSync(p).isDirectory()) out.push(...listarFicheiros(p));
    else if (/\.[cm]?tsx?$/.test(nome) && !ehTeste(nome)) out.push(p);
  }
  return out;
}

const ehConversao = (no) => no.type === 'TSAsExpression' || no.type === 'TSTypeAssertion';

function ehNever(tipo) {
  if (tipo.type === 'TSArrayType') return ehNever(tipo.elementType);
  if (tipo.type === 'TSParenthesizedType') return ehNever(tipo.typeAnnotation);
  return tipo.type === 'TSNeverKeyword';
}

function regraDe(no) {
  if (!ehConversao(no)) return null;
  if (ehNever(no.typeAnnotation)) return 'NEVER';
  // Os parênteses não são nós: `(x as unknown) as T` tem a mesma árvore que `x as unknown as T`.
  const operando = no.expression;
  return ehConversao(operando) && operando.typeAnnotation.type === 'TSUnknownKeyword' ? 'DUPLO' : null;
}

/**
 * @param {string} codigo
 * @param {string} [nome] decide a gramática: só `.tsx` aceita JSX
 * @returns {{ regra: 'DUPLO'|'NEVER', linha: number }[]} por linha (a do tipo de destino)
 */
export function contarCasts(codigo, nome = 'ficheiro.ts') {
  if (!/\b(?:unknown|never)\b/.test(codigo)) return [];
  const plugins = nome.endsWith('.tsx') ? ['typescript', 'jsx'] : ['typescript'];
  let arvore;
  try {
    arvore = parse(codigo, { sourceType: 'module', plugins });
  } catch (e) {
    // Um ficheiro que não se lê não conta como zero: o gate falha e diz qual.
    throw new Error(`gate-casts: não consegui ler ${nome}: ${e.message}`, { cause: e });
  }
  const casts = [];
  const visitar = (no) => {
    const regra = regraDe(no);
    if (regra) casts.push({ regra, linha: no.typeAnnotation.loc.start.line });
    for (const valor of Object.values(no)) {
      for (const filho of Array.isArray(valor) ? valor : [valor]) {
        if (typeof filho?.type === 'string') visitar(filho);
      }
    }
  };
  visitar(arvore.program);
  return casts.sort((a, b) => a.linha - b.linha);
}

/**
 * @param {string} raiz pasta com `src/` (normalmente `apps/erp`)
 * @param {number} [tecto]
 * @returns {{ estado: 'IGUAL'|'ACIMA'|'ABAIXO', total: number, tecto: number, analisados: number,
 *            ficheiros: { ficheiro: string, linhas: number[] }[] }} ficheiros com mais casts primeiro
 */
export function verificarCasts(raiz, tecto = TECTO) {
  const ficheiros = [];
  let total = 0;
  const todos = listarFicheiros(join(raiz, 'src'));
  for (const caminho of todos) {
    const casts = contarCasts(readFileSync(caminho, 'utf8'), caminho);
    if (!casts.length) continue;
    total += casts.length;
    ficheiros.push({ ficheiro: relative(raiz, caminho).split(sep).join('/'), linhas: casts.map((c) => c.linha) });
  }
  ficheiros.sort((a, b) => b.linhas.length - a.linhas.length || (a.ficheiro < b.ficheiro ? -1 : 1));
  const estado = total > tecto ? 'ACIMA' : total < tecto ? 'ABAIXO' : 'IGUAL';
  return { estado, total, tecto, analisados: todos.length, ficheiros };
}

const executadoDirectamente = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (executadoDirectamente) {
  const raiz = resolve(process.argv[2] ?? process.env.GATE_CASTS_ROOT ?? process.cwd());
  const { estado, total, tecto, analisados, ficheiros } = verificarCasts(raiz);

  if (estado === 'ACIMA') {
    for (const f of ficheiros) console.error(`  ${f.linhas.length}  ${f.ficheiro}:${f.linhas.join(',')}`);
    console.error(
      `\n  BLOCKER ${total} casts (\`as unknown as\` + \`as never\`); o tecto é ${tecto}.` +
        '\nRESOLUÇÃO: derive o tipo em vez de o forçar — Prisma.XGetPayload com o include partilhado,' +
        '\nenums do @prisma/client, TxClient para o tx. O TECTO de scripts/gate-casts.mjs não se sobe.',
    );
    process.exit(1);
  }
  if (estado === 'ABAIXO') {
    console.error(
      `  BLOCKER ${total} casts e o tecto é ${tecto}: baixe o TECTO de scripts/gate-casts.mjs para ${total}` +
        '\nneste pull request. O tecto só desce; a folga deixaria entrar casts novos.',
    );
    process.exit(1);
  }
  console.log(`  OK ${analisados} ficheiros; ${total} casts (\`as unknown as\` + \`as never\`), igual ao tecto.`);
}
