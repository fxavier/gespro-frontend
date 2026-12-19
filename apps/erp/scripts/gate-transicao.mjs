#!/usr/bin/env node
/**
 * Gate CI: dispatch do `useActionState` fora de uma transição (#895, seguimento do #69).
 *
 * O `handleSubmit` do react-hook-form chama o callback FORA de uma transição. Um dispatch do
 * `useActionState` chamado ali faz o React avisar na consola («An async function with
 * useActionState was called outside of a transition»), desalinha o `isPending` e — pior — o
 * `redirect()` da Server Action não é aplicado: a escrita acontece e o utilizador fica no
 * formulário a achar que falhou. O #69 corrigiu 41 formulários; este gate impede o 42.º.
 *
 * Em `src/`, fora de testes, para cada nome desestruturado em 2.º lugar de `useActionState(…)`
 * (ou `React.useActionState`, ou o antigo `useFormState`), recusa:
 *   1. CHAMADA — `dispatch(x)` que não esteja, lexicalmente, dentro da função passada a
 *      `startTransition(…)`, `React.startTransition(…)` ou ao 2.º elemento de `useTransition()`
 *      (qualquer que seja o nome: `const [p, iniciar] = useTransition()`);
 *   2. REFERÊNCIA entregue a quem a chama fora de uma transição — argumento de uma chamada
 *      (`handleSubmit(dispatch)`) ou atributo JSX `on*` (`onClick={dispatch}`).
 * Aceita `action={dispatch}` e `formAction={dispatch}`: aí é o React que chama, já numa transição.
 * Lê a árvore sintáctica (Babel), não o texto: comentários e strings não contam.
 *
 * Correcção: `form.handleSubmit((d) => startTransition(() => dispatch(d)))`.
 *
 * Raiz: argumento 1, ou `GATE_TRANSICAO_ROOT`, ou o `cwd` (a pasta `apps/erp`).
 * `violacoesTransicao` e `verificarTransicao` não saem do processo, para testes em caixa preta.
 *
 * Exit code 0 = nenhuma violação; 1 = violações (ou raiz sem `src/`).
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from '@babel/parser';

const HOOKS_ACCAO = new Set(['useActionState', 'useFormState']);
const ATRIBUTOS_QUE_TRANSITAM = new Set(['action', 'formAction']);

function ehTeste(nome) {
  return /\.(test|spec)\.[cm]?[jt]sx?$/.test(nome);
}

function listarFicheiros(dir) {
  const out = [];
  for (const nome of readdirSync(dir)) {
    if (nome === '__tests__' || nome === 'node_modules' || nome === '.next') continue;
    const p = join(dir, nome);
    if (statSync(p).isDirectory()) out.push(...listarFicheiros(p));
    else if (/\.[cm]?[jt]sx?$/.test(nome) && !ehTeste(nome)) out.push(p);
  }
  return out;
}

/** Nome do hook chamado: `useX(…)` ou `React.useX(…)`. */
function nomeDoHook(init) {
  if (init?.type !== 'CallExpression') return null;
  const c = init.callee;
  if (c.type === 'Identifier') return c.name;
  if (c.type === 'MemberExpression' && !c.computed && c.property.type === 'Identifier') return c.property.name;
  return null;
}

/** 2.º elemento de `const [a, b] = hook(…)`, se for um identificador. */
function segundoDe(declarador) {
  const el = declarador.id.type === 'ArrayPattern' ? declarador.id.elements[1] : null;
  return el?.type === 'Identifier' ? el.name : null;
}

function filhos(no) {
  const out = [];
  for (const [chave, valor] of Object.entries(no)) {
    if (chave === 'loc' || chave === 'leadingComments' || chave === 'trailingComments' || chave === 'innerComments') continue;
    for (const f of Array.isArray(valor) ? valor : [valor]) {
      if (typeof f?.type === 'string') out.push(f);
    }
  }
  return out;
}

const ehFuncao = (no) => no.type === 'ArrowFunctionExpression' || no.type === 'FunctionExpression';

/**
 * @param {string} codigo
 * @param {string} [nome] decide a gramática: `.tsx`/`.jsx` aceitam JSX
 * @returns {{ linha: number, nome: string }[]}
 */
export function violacoesTransicao(codigo, nome = 'ficheiro.tsx') {
  if (!/\buse(?:ActionState|FormState)\b/.test(codigo)) return [];
  const plugins = /\.[jt]sx$/.test(nome) ? ['typescript', 'jsx'] : ['typescript'];
  let arvore;
  try {
    arvore = parse(codigo, { sourceType: 'module', plugins });
  } catch (e) {
    throw new Error(`gate-transicao: não consegui ler ${nome}: ${e.message}`, { cause: e });
  }

  // 1.ª passagem: quem são os dispatches e os startTransition deste ficheiro.
  const dispatches = new Set();
  const iniciadores = new Set(['startTransition']);
  const recolher = (no) => {
    if (no.type === 'VariableDeclarator') {
      const hook = nomeDoHook(no.init);
      const segundo = segundoDe(no);
      if (segundo && HOOKS_ACCAO.has(hook)) dispatches.add(segundo);
      if (segundo && hook === 'useTransition') iniciadores.add(segundo);
    }
    for (const f of filhos(no)) recolher(f);
  };
  recolher(arvore.program);
  if (!dispatches.size) return [];

  const ehIniciador = (chamada) => {
    const c = chamada.callee;
    if (c.type === 'Identifier') return iniciadores.has(c.name);
    return c.type === 'MemberExpression' && !c.computed && c.property.type === 'Identifier' && c.property.name === 'startTransition';
  };
  /** Alguma função antepassada é argumento de um startTransition? */
  const dentroDeTransicao = (pilha) =>
    pilha.some((no, i) => ehFuncao(no) && pilha[i - 1]?.type === 'CallExpression' && pilha[i - 1].arguments.includes(no) && ehIniciador(pilha[i - 1]));

  // 2.ª passagem: cada uso do dispatch, com a pilha de antepassados.
  const violacoes = [];
  const pilha = [];
  const visitar = (no) => {
    if (no.type === 'Identifier' && dispatches.has(no.name) && pilha.length) {
      const pai = pilha[pilha.length - 1];
      let viola = false;
      if (pai.type === 'CallExpression' && pai.callee === no) {
        viola = !dentroDeTransicao(pilha);
      } else if ((pai.type === 'CallExpression' || pai.type === 'NewExpression') && pai.arguments.includes(no)) {
        viola = !ehIniciador(pai) && !dentroDeTransicao(pilha);
      } else if (pai.type === 'JSXExpressionContainer') {
        const atributo = pilha[pilha.length - 2];
        const nomeAtr = atributo?.type === 'JSXAttribute' ? atributo.name.name : null;
        viola = typeof nomeAtr === 'string' && !ATRIBUTOS_QUE_TRANSITAM.has(nomeAtr) && /^on[A-Z]/.test(nomeAtr);
      }
      if (viola) violacoes.push({ linha: no.loc.start.line, nome: no.name });
    }
    pilha.push(no);
    for (const f of filhos(no)) visitar(f);
    pilha.pop();
  };
  visitar(arvore.program);
  return violacoes.sort((a, b) => a.linha - b.linha);
}

/**
 * @param {string} raiz pasta com `src/` (normalmente `apps/erp`)
 * @returns {{ analisados: number, violacoes: { ficheiro: string, linha: number, nome: string }[] }}
 */
export function verificarTransicao(raiz) {
  const src = join(raiz, 'src');
  if (!existsSync(src)) throw new Error(`gate-transicao: ${src} não existe (cwd errado?)`);
  const todos = listarFicheiros(src);
  const violacoes = [];
  for (const caminho of todos) {
    const ficheiro = relative(raiz, caminho).split(sep).join('/');
    for (const v of violacoesTransicao(readFileSync(caminho, 'utf8'), caminho)) violacoes.push({ ficheiro, ...v });
  }
  return { analisados: todos.length, violacoes };
}

const executadoDirectamente = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (executadoDirectamente) {
  const raiz = resolve(process.argv[2] ?? process.env.GATE_TRANSICAO_ROOT ?? process.cwd());
  let r;
  try {
    r = verificarTransicao(raiz);
  } catch (e) {
    console.error(`  BLOCKER ${e.message}`);
    process.exit(1);
  }
  if (r.violacoes.length) {
    for (const v of r.violacoes) console.error(`  BLOCKER ${v.ficheiro}:${v.linha}  →  ${v.nome}(…) fora de startTransition`);
    console.error(
      `\n✗ ${r.violacoes.length} dispatch(es) do useActionState chamados fora de uma transição.` +
        '\nRESOLUÇÃO: form.handleSubmit((d) => startTransition(() => dispatch(d))) — ou action={dispatch}.' +
        '\nFora de uma transição o React avisa, o isPending desalinha e o redirect() da action não é aplicado.',
    );
    process.exit(1);
  }
  console.log(`  OK ${r.analisados} ficheiros; nenhum dispatch do useActionState fora de startTransition.`);
}
