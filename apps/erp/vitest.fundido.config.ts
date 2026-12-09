import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config';
import { limiaresFundidos } from './vitest.cobertura';

/**
 * Fusão da cobertura unit + integração (#743) — só para `vitest --merge-reports`.
 *
 *   pnpm test:coverage:fundida   (lê coverage/blob/*.json, escreve coverage/fundida/)
 *
 * Cada suite grava um blob (`--reporter=blob --outputFile.blob=coverage/blob/<nome>.json`)
 * com o mapa de cobertura já filtrado pelo mesmo `include` (vitest.cobertura.ts); o
 * `--merge-reports` funde os mapas e aplica estes limiares ao resultado. Em CI é o job
 * `coverage`, que só corre com `test` e `integration` verdes.
 */
export default mergeConfig(
  base,
  defineConfig({
    test: {
      coverage: {
        reportsDirectory: 'coverage/fundida',
        thresholds: limiaresFundidos,
      },
    },
  }),
);
