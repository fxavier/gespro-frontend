/**
 * Worker de CONTROLO do oráculo `trabalho-isolado-713.test.ts` (#713). Não é produção.
 *
 * Fala o protocolo de `src/lib/trabalho-isolado.ts` (`{ id, dados }` → `{ id, ok, resultado | erro }`)
 * e faz o que o teste mandar em `dados.accao`, para provocar cada caminho do semáforo:
 *  - `dormir`  — responde passado `dados.ms` (sem ocupar CPU);
 *  - `ocupar`  — CPU síncrona durante `dados.ms` (não consegue responder nem ouvir; só morto pára);
 *  - `sair`    — `process.exit(7)` a meio do trabalho;
 *  - `lancar`  — excepção não apanhada (evento `error` no fio principal);
 *  - `recusar` — responde `ok: false`;
 *  - `eco`     — responde já.
 * O resultado é JSON em bytes: `{ threadId, inicio, fim }` (relógio de parede, ms).
 */
import { parentPort, threadId } from 'node:worker_threads';

function responder(id, inicio) {
  const resultado = new TextEncoder().encode(JSON.stringify({ threadId, inicio, fim: Date.now() }));
  parentPort.postMessage({ id, ok: true, resultado }, [resultado.buffer]);
}

parentPort.on('message', ({ id, dados }) => {
  const inicio = Date.now();
  switch (dados.accao) {
    case 'dormir':
      setTimeout(() => responder(id, inicio), dados.ms);
      return;
    case 'ocupar': {
      const ate = Date.now() + dados.ms;
      while (Date.now() < ate) {
        /* CPU */
      }
      responder(id, inicio);
      return;
    }
    case 'sair':
      setTimeout(() => process.exit(7), 20);
      return;
    case 'lancar':
      setTimeout(() => {
        throw new Error('o worker de controlo rebentou');
      }, 20);
      return;
    case 'recusar':
      parentPort.postMessage({ id, ok: false, erro: 'recusado pelo worker de controlo' });
      return;
    default:
      responder(id, inicio);
  }
});
