/**
 * Render de PDF fora do event loop (#713, PERF-06).
 *
 * O fio principal só expande o documento (`serializarArvorePdf`, cedendo a vez entre páginas) e
 * o layout do `@react-pdf/renderer` corre no `pdf-worker.mjs`, sob o semáforo global de
 * `trabalho-isolado.ts`: `PDF_RENDER_CONCORRENCIA` (omissão 1) renders em simultâneo por
 * processo, os seguintes esperam até `PDF_RENDER_ESPERA_MS` (omissão 20 s) e depois 503
 * `PDF_OCUPADO`; `PDF_RENDER_TECTO_MS` (omissão 120 s) por render.
 *
 * Medido (balancete de 3000 linhas): em processo, 11,1 s seguidos de event loop parado; no
 * worker, o pior bloqueio do fio principal é ~40 ms (a cópia da árvore para o worker).
 */
import 'server-only';
import type { ReactElement } from 'react';
import { executarIsolado, type TipoTrabalho } from '@/lib/trabalho-isolado';
import { serializarArvorePdf } from './arvore-pdf';

const PDF: TipoTrabalho = {
  worker: 'src/lib/documents/pdf/pdf-worker.mjs',
  prefixo: 'PDF_RENDER',
  omissoes: { concorrencia: 1, esperaMs: 20_000, tectoMs: 120_000 },
  ocupado: {
    codigo: 'PDF_OCUPADO',
    mensagem:
      'Há outros documentos PDF a ser gerados neste momento. Tente de novo dentro de instantes ou exporte em CSV/Excel.',
  },
  demorado: {
    codigo: 'PDF_DEMOROU_DEMASIADO',
    mensagem: 'O documento demorou demasiado a gerar. Aplique filtros ou exporte em CSV/Excel.',
  },
};

/**
 * Renderiza um documento `@react-pdf` (a raiz tem de dar um `<Document>`) num worker.
 * A expansão corre antes de esperar pela vez: um documento mal formado falha já.
 */
export async function renderPdfIsolado(documento: ReactElement): Promise<Uint8Array> {
  const arvore = await serializarArvorePdf(documento);
  return executarIsolado(PDF, arvore);
}
