/**
 * Worker de escrita XLSX (#713, PERF-06) — `aoa_to_sheet` + `XLSX.write` fora do event loop.
 *
 * JavaScript simples, FORA do bundler: lançado por caminho pelo `trabalho-isolado.ts` e copiado
 * para o standalone por `outputFileTracingIncludes`. O `xlsx` está em `serverExternalPackages`
 * (`next.config.ts`) para existir no `node_modules` do standalone.
 *
 * Recebe as células já convertidas por `folhaXlsx` (`xlsx.ts`) e repete o `livroXlsx` de lá —
 * mudar um é mudar o outro.
 */
import { parentPort } from 'node:worker_threads';
import { requererExterno } from '../requerer-externo.mjs';

// Por `requererExterno`, não por `import`: no standalone isolado o `node_modules` de `apps/erp`
// não tem o `xlsx` (ver `requerer-externo.mjs`).
const XLSX = requererExterno('xlsx').modulo;

// Protocolo de `trabalho-isolado.ts`: `{ id, dados }` → `{ id, ok, resultado | erro }`.
parentPort.on('message', ({ id, dados }) => {
  try {
    const ws = XLSX.utils.aoa_to_sheet(dados.aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, dados.folha);
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const resultado = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
    parentPort.postMessage({ id, ok: true, resultado }, [resultado.buffer]);
  } catch (e) {
    parentPort.postMessage({ id, ok: false, erro: e instanceof Error ? e.stack || e.message : String(e) });
  }
});
