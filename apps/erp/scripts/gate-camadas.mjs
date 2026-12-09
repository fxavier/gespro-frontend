#!/usr/bin/env node
/**
 * Gate CI: camadas — páginas e componentes não tocam no cliente Prisma; actions não abrem
 * transacções (#746, ARQ-05).
 *
 * O fluxo normativo do CLAUDE.md («Fluxo de dados») é: a página (Server Component) chama o
 * SERVIÇO do domínio, e a action chama o serviço, que abre a `$transaction` se precisar. Quando
 * a página lê o Prisma directamente, as regras de leitura (que estados contam, `deletedAt`, o
 * filtro de tenant) espalham-se pelas páginas e divergem do serviço; quando a action abre a tx,
 * a fronteira transaccional sobe uma camada.
 *
 * Recusa:
 *   1. CLIENTE — em `src/app/(dashboard)/**` e `src/components/**`, qualquer import de
 *      `@/server/db/client` (ou de um caminho relativo que resolva para `src/server/db/client`),
 *      em `import … from`, `import '…'`, `export … from` e `import('…')`.
 *      `import type` CONTA: não há tipo legítimo para uma página tirar do cliente — os tipos
 *      dos modelos vêm de `@prisma/client`, e as formas de leitura do serviço (`Awaited<
 *      ReturnType<…>>` ou o `*.interface.ts` do domínio).
 *   2. TRANSACCAO — em `src/server/actions/**`, qualquer `<cliente>.$transaction(` (seja
 *      `prisma`, `prismaBase` ou outro nome). A action chama uma função do serviço que abre a tx
 *      (ex.: `OrdemProducaoService.criarEmTransaccao`, `registarEntradaStockDirecta`).
 *
 * Ficam de fora os testes (`__tests__/`, `*.test.*`, `*.spec.*`): dobrar o cliente com
 * `vi.mock('@/server/db/client', …)` é legítimo. Os comentários não contam.
 *
 * Casos que ainda existam por boa razão vão em EXCECOES, `<regra> <ficheiro>` → motivo. Uma
 * violação nova falha; uma excepção declarada que já não aconteça (lista morta) também falha —
 * retire-a daqui no mesmo pull request que a corrige.
 *
 * Raiz: argumento 1, ou `GATE_CAMADAS_ROOT`, ou o `cwd` (a pasta `apps/erp`). `verificarCamadas`
 * é pura (lê o disco, não sai do processo), para testes em caixa preta numa árvore temporária.
 *
 * Exit code 0 = OK; 1 = violações ou excepções mortas.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/** `<regra> <ficheiro relativo a apps/erp>` → motivo. Vazia à data do gate (#746). */
export const EXCECOES = {};

/** Pastas onde o cliente Prisma é proibido (relativas a `src/`). */
export const PASTAS_SEM_CLIENTE = ['app/(dashboard)', 'components'];

/** Pasta onde a abertura de transacções é proibida (relativa a `src/`). */
export const PASTA_ACTIONS = 'server/actions';

const RE_IMPORT =
  /(?:\bimport\s+(?:type\s+)?[^;'"]*?\s+from\s*|\bexport\s+(?:type\s+)?(?:\*|\{[\s\S]*?\})(?:\s+as\s+\w+)?\s+from\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;

const RE_TRANSACCAO = /\b[A-Za-z_$][\w$]*\s*\.\s*\$transaction\s*\(/g;

/** Código sem comentários, com o mesmo número de linhas (para reportar a linha certa). */
export function semComentarios(codigo) {
  return codigo
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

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
    else if (/\.[cm]?[jt]sx?$/.test(nome) && !ehTeste(nome)) out.push(p);
  }
  return out;
}

/** O especificador aponta para `src/server/db/client`? */
export function apontaParaCliente(especificador, ficheiro, src) {
  let abs;
  if (especificador.startsWith('@/')) abs = join(src, especificador.slice(2));
  else if (especificador.startsWith('.')) abs = resolve(dirname(ficheiro), especificador);
  else return false;
  const rel = relative(src, abs).split(sep).join('/').replace(/\.[cm]?[jt]sx?$/, '');
  return rel === 'server/db/client' || rel === 'server/db/client/index';
}

const linhaDe = (texto, indice) => texto.slice(0, indice).split('\n').length;

/**
 * @param {string} raiz pasta com `src/` (normalmente `apps/erp`)
 * @param {Record<string,string>} [excecoes]
 * @returns {{ violacoes: {regra:'CLIENTE'|'TRANSACCAO', ficheiro:string, linha:number, trecho:string}[],
 *            mortas: string[], analisados: number }}
 */
export function verificarCamadas(raiz, excecoes = EXCECOES) {
  const src = join(raiz, 'src');
  const violacoes = [];
  const vistas = new Set();
  let analisados = 0;

  const registar = (regra, ficheiro, linha, trecho) => {
    const rel = relative(raiz, ficheiro).split(sep).join('/');
    const chave = `${regra} ${rel}`;
    if (chave in excecoes) {
      vistas.add(chave);
      return;
    }
    violacoes.push({ regra, ficheiro: rel, linha, trecho: trecho.trim() });
  };

  for (const pasta of PASTAS_SEM_CLIENTE) {
    for (const ficheiro of listarFicheiros(join(src, pasta))) {
      analisados++;
      const codigo = semComentarios(readFileSync(ficheiro, 'utf8'));
      for (const m of codigo.matchAll(RE_IMPORT)) {
        if (!apontaParaCliente(m[1], ficheiro, src)) continue;
        registar('CLIENTE', ficheiro, linhaDe(codigo, m.index), m[0]);
      }
    }
  }

  for (const ficheiro of listarFicheiros(join(src, PASTA_ACTIONS))) {
    analisados++;
    const codigo = semComentarios(readFileSync(ficheiro, 'utf8'));
    for (const m of codigo.matchAll(RE_TRANSACCAO)) {
      registar('TRANSACCAO', ficheiro, linhaDe(codigo, m.index), m[0]);
    }
  }

  const mortas = Object.keys(excecoes).filter((k) => !vistas.has(k));
  return { violacoes, mortas, analisados };
}

const executadoDirectamente = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (executadoDirectamente) {
  const raiz = resolve(process.argv[2] ?? process.env.GATE_CAMADAS_ROOT ?? process.cwd());
  const { violacoes, mortas, analisados } = verificarCamadas(raiz);

  for (const v of violacoes) {
    const o_que =
      v.regra === 'CLIENTE'
        ? 'importa o cliente Prisma (@/server/db/client)'
        : 'abre uma transacção na action';
    console.error(`  BLOCKER [${v.regra}] ${v.ficheiro}:${v.linha}  →  ${o_que}: ${v.trecho}`);
  }
  for (const k of mortas) {
    console.error(`  BLOCKER excepção morta em EXCECOES: ${k} — já não acontece; retire-a do gate.`);
  }
  if (violacoes.length || mortas.length) {
    console.error(
      `\n${violacoes.length} violação(ões) de camada e ${mortas.length} excepção(ões) morta(s).` +
        '\nRESOLUÇÃO: a leitura vai para uma função listar*/obter*/kpis* do serviço do domínio, que a' +
        '\npágina chama dentro de runWithTenantContext; a transacção abre-se numa função do serviço que' +
        '\na action chama. Tipos de modelos vêm de @prisma/client. EXCECOES não se alarga por conveniência.',
    );
    process.exit(1);
  }
  console.log(
    `  OK ${analisados} ficheiros; nenhuma página/componente importa o cliente Prisma e nenhuma action ` +
      `abre transacções (${Object.keys(EXCECOES).length} excepção(ões) declarada(s)).`,
  );
}
