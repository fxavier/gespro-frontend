#!/usr/bin/env node
/**
 * VERIFICADOR da #713 (PERF-06) — os workers de CPU arrancam a partir do output standalone
 * ISOLADO, como na imagem Docker (`COPY .next/standalone ./`).
 *
 * Porquê copiar: dentro do repositório, o Node resolve `react`/`@react-pdf/renderer`/`xlsx`
 * subindo de `.next/standalone/apps/erp/src/lib/...` até ao `apps/erp/node_modules` REAL do
 * repositório — e o worker «funciona» por acidente. Numa cópia fora da árvore só há o que o
 * standalone leva, que é o que a produção tem.
 *
 * Uso (a partir de apps/erp, depois de `pnpm --filter erp build`):
 *   node scripts/verificar-workers-standalone-713.mjs [caminho/para/.next/standalone]
 * Sai com 1 se algum worker não carregar ou não produzir o ficheiro esperado.
 */
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

const origem = path.resolve(process.argv[2] ?? '.next/standalone');
if (!existsSync(path.join(origem, 'apps/erp/server.js'))) {
  console.error(`Sem output standalone em ${origem} (falta apps/erp/server.js). Corre o build primeiro.`);
  process.exit(2);
}

const destino = mkdtempSync(path.join(tmpdir(), 'gespro-standalone-713-'));
cpSync(origem, destino, { recursive: true, verbatimSymlinks: true });
const raizApp = path.join(destino, 'apps/erp');

const CASOS = [
  {
    worker: 'documents/pdf/pdf-worker.mjs',
    dados: { t: 'DOCUMENT', p: {}, c: [{ t: 'PAGE', p: { size: 'A4' }, c: [{ t: 'TEXT', p: {}, c: ['Verificador 713'] }] }] },
    assinatura: '%PDF-',
  },
  { worker: 'reporting/xlsx-worker.mjs', dados: { folha: 'F', aoa: [['a', 1], ['b', 2]] }, assinatura: 'PK' },
];

function correr({ worker, dados, assinatura }) {
  const ficheiro = path.join(raizApp, 'src', 'lib', worker);
  return new Promise((resolve) => {
    if (!existsSync(ficheiro)) return resolve(`${worker}: ficheiro AUSENTE do standalone`);
    const w = new Worker(ficheiro);
    const fim = (r) => {
      void w.terminate();
      resolve(r);
    };
    const relogio = setTimeout(() => fim(`${worker}: sem resposta em 60 s`), 60_000);
    w.on('error', (e) => {
      clearTimeout(relogio);
      fim(`${worker}: ${e.code ?? 'ERRO'} ${String(e.message).split('\n')[0]}`);
    });
    w.on('message', (m) => {
      clearTimeout(relogio);
      if (!m.ok) return fim(`${worker}: falhou — ${String(m.erro).split('\n')[0]}`);
      const ini = Buffer.from(m.resultado.subarray(0, assinatura.length)).toString('latin1');
      fim(ini === assinatura ? null : `${worker}: resultado sem a assinatura ${assinatura}`);
    });
    w.postMessage({ id: 1, dados });
  });
}

// O trabalho-isolado.ts resolve o worker a partir do cwd (o server.js do standalone faz chdir).
process.chdir(raizApp);
let falhas = 0;
try {
  for (const caso of CASOS) {
    const erro = await correr(caso);
    if (erro) {
      falhas += 1;
      console.error(`FALHA  ${erro}`);
    } else {
      console.log(`OK     ${caso.worker}`);
    }
  }
} finally {
  process.chdir(tmpdir());
  rmSync(destino, { recursive: true, force: true });
}
process.exit(falhas ? 1 : 0);
