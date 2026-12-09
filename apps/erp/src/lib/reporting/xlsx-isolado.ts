/**
 * XLSX fora do event loop para respostas HTTP (#713, PERF-06).
 *
 * Medido (8 colunas, `Decimal`): 3000 linhas bloqueiam ~90 ms e 10 000 ~250 ms, quase tudo em
 * `aoa_to_sheet` + `XLSX.write`. Abaixo de `CELULAS_EM_LINHA` faz-se aqui (o worker não compensa);
 * acima, as células vão para o `xlsx-worker.mjs`, sob o semáforo global de `trabalho-isolado.ts`
 * (`XLSX_ESCRITA_CONCORRENCIA`, omissão 1; espera `XLSX_ESCRITA_ESPERA_MS`, omissão 20 s).
 */
import 'server-only';
import { executarIsolado, type TipoTrabalho } from '@/lib/trabalho-isolado';
import type { Dataset } from './dataset';
import { folhaXlsx, toXlsx } from './xlsx';

/** ~2500 linhas de 8 colunas: ~70 ms de CPU — abaixo disto, o worker é mais caro do que poupa. */
const CELULAS_EM_LINHA = 20_000;

const XLSX_ESCRITA: TipoTrabalho = {
  worker: 'src/lib/reporting/xlsx-worker.mjs',
  prefixo: 'XLSX_ESCRITA',
  omissoes: { concorrencia: 1, esperaMs: 20_000, tectoMs: 120_000 },
  ocupado: {
    codigo: 'XLSX_OCUPADO',
    mensagem: 'Há outras exportações Excel a ser geradas neste momento. Tente de novo dentro de instantes ou exporte em CSV.',
  },
  demorado: {
    codigo: 'XLSX_DEMOROU_DEMASIADO',
    mensagem: 'A exportação Excel demorou demasiado. Aplique filtros ou exporte em CSV.',
  },
};

export async function toXlsxIsolado(ds: Dataset): Promise<Uint8Array> {
  if (ds.linhas.length * Math.max(1, ds.colunas.length) < CELULAS_EM_LINHA) return toXlsx(ds);
  return executarIsolado(XLSX_ESCRITA, folhaXlsx(ds));
}
