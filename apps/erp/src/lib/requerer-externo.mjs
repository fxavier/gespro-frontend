/**
 * Carrega, a partir de um worker de `trabalho-isolado.ts` (#713), um pacote EXTERNO ao bundler —
 * no repositório e no output standalone ISOLADO (o que o `COPY .next/standalone` da imagem leva).
 *
 * Porquê: no standalone o `apps/erp/node_modules` só tem o `next`. Os externos ficam em
 * `apps/erp/.next/node_modules/<nome>-<hash>` (symlink do Next para `node_modules/.pnpm/…`) e
 * um `import 'react'` vindo de `src/lib/…` não os encontra — dentro do repositório só
 * «funcionava» porque o Node subia até ao `node_modules` real. O verificador
 * (`scripts/verificar-workers-standalone-713.mjs`) corre os workers numa cópia fora da árvore.
 *
 * Ordem: (1) resolução normal a partir deste ficheiro (dev, vitest, repositório); (2) o symlink
 * com hash em `apps/erp/.next/node_modules`, seguido até ao pacote real. Devolve também um
 * `requerer` ancorado DENTRO do pacote, para as dependências irmãs (o `react` do
 * `@react-pdf/renderer`) virem da mesma instância que o pacote usa.
 *
 * Os pacotes são carregados com `require` (Node ≥ 22.12 aceita `require` de ESM, caso do
 * react-pdf); o `react` é CJS, logo é uma só instância para o worker e para o renderer.
 *
 * Entra no standalone pelo `outputFileTracingIncludes` (`next.config.ts`), como os workers.
 */
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const base = createRequire(import.meta.url);
// Este ficheiro vive em apps/erp/src/lib → apps/erp/.next/node_modules.
const EXTERNOS_DO_NEXT = fileURLToPath(new URL('../../.next/node_modules/', import.meta.url));

function naoEncontrado(e) {
  return e && (e.code === 'MODULE_NOT_FOUND' || e.code === 'ERR_MODULE_NOT_FOUND');
}

/** Pasta real do pacote a partir do symlink `<nome>-<hash>` do Next, ou null. */
function pastaNoStandalone(nome) {
  const [ambito, curto] = nome.startsWith('@') ? nome.split('/') : [null, nome];
  const dir = ambito ? path.join(EXTERNOS_DO_NEXT, ambito) : EXTERNOS_DO_NEXT;
  if (!existsSync(dir)) return null;
  const padrao = new RegExp(`^${curto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-[0-9a-f]{8,}$`);
  const entrada = readdirSync(dir).find((n) => padrao.test(n));
  return entrada ? realpathSync(path.join(dir, entrada)) : null;
}

/**
 * @param {string} nome nome do pacote (ex.: '@react-pdf/renderer', 'xlsx')
 * @returns {{ modulo: any, requerer: NodeJS.Require }}
 */
export function requererExterno(nome) {
  try {
    return { modulo: base(nome), requerer: base };
  } catch (e) {
    if (!naoEncontrado(e)) throw e;
  }
  const pasta = pastaNoStandalone(nome);
  if (!pasta) {
    throw new Error(
      `requerer-externo: «${nome}» não está no node_modules nem em ${EXTERNOS_DO_NEXT} — ` +
        'o pacote tem de ser externo ao bundler (serverExternalPackages).',
    );
  }
  // Pasta `node_modules` que contém o pacote (com âmbito, sobe dois níveis).
  const raiz = nome.startsWith('@') ? path.dirname(path.dirname(pasta)) : path.dirname(pasta);
  const modulo = createRequire(path.join(raiz, 'requerer-externo.js'))(nome);
  return { modulo, requerer: createRequire(path.join(pasta, 'package.json')) };
}
