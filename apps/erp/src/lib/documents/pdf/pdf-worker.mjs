/**
 * Worker de render PDF (#713, PERF-06) — corre o layout do `@react-pdf/renderer` FORA do
 * event loop do pedido.
 *
 * Ficheiro JavaScript simples, de propósito: NÃO passa pelo bundler do Next. É lançado por
 * caminho (`new Worker(<cwd>/src/lib/documents/pdf/pdf-worker.mjs)`) pelo `trabalho-isolado.ts`
 * e entra no output standalone por `outputFileTracingIncludes` (`next.config.ts`). Só usa
 * pacotes externos (`react`, `@react-pdf/renderer` — externo por omissão no Next), carregados
 * por `requerer-externo.mjs`.
 *
 * Recebe a árvore já EXPANDIDA no fio principal (`serializarArvorePdf`): só primitivos do
 * react-pdf (strings como 'VIEW', 'TEXT'…) com props serializáveis. A única função que a
 * árvore pode trazer é o `render` de numeração de páginas, transportado como modelo com
 * marcas (as mesmas constantes de `arvore-pdf.ts`).
 */
import { parentPort } from 'node:worker_threads';
import { requererExterno } from '../../requerer-externo.mjs';

// Pacotes externos por `requererExterno` (não por `import`): no standalone isolado o
// `node_modules` de `apps/erp` não os tem (ver `requerer-externo.mjs`). O `react` vem do
// mesmo sítio que o renderer usa, para ser a mesma instância.
const { modulo: reactPdf, requerer } = requererExterno('@react-pdf/renderer');
const { renderToBuffer } = reactPdf;
const { createElement } = requerer('react');

// Têm de coincidir com `MARCA_PAGINA`/`MARCA_TOTAL` de `arvore-pdf.ts`.
const MARCA_PAGINA = '\u0001PAGINA\u0001';
const MARCA_TOTAL = '\u0001TOTAL\u0001';

function props(p) {
  const r = p.render;
  if (r && typeof r === 'object' && typeof r.modelo === 'string') {
    const modelo = r.modelo;
    return {
      ...p,
      render: ({ pageNumber, totalPages }) =>
        modelo.split(MARCA_PAGINA).join(String(pageNumber)).split(MARCA_TOTAL).join(String(totalPages)),
    };
  }
  return p;
}

function elemento(no) {
  if (typeof no === 'string') return no;
  return createElement(no.t, props(no.p), ...no.c.map(elemento));
}

// Protocolo de `trabalho-isolado.ts`: `{ id, dados }` → `{ id, ok, resultado | erro }`.
parentPort.on('message', async ({ id, dados }) => {
  try {
    const buffer = await renderToBuffer(elemento(dados));
    const resultado = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength).slice();
    parentPort.postMessage({ id, ok: true, resultado }, [resultado.buffer]);
  } catch (e) {
    parentPort.postMessage({ id, ok: false, erro: e instanceof Error ? e.stack || e.message : String(e) });
  }
});
