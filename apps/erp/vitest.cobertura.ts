import type { CoverageOptions } from 'vitest/node';

/**
 * Cobertura partilhada pelos dois projectos vitest (unit e integration) e pela fusão (#743).
 *
 * O mesmo `include` nos dois lados é o que torna a fusão honesta: um ficheiro que nenhum
 * dos dois exercita entra a 0% em ambos, e um serviço novo sem teste nenhum desce a média.
 */
export const coberturaBase = {
  provider: 'v8',
  reporter: ['text-summary', 'html', 'json', 'json-summary'],
  include: ['src/server/**/*.ts', 'src/lib/**/*.ts', 'src/hooks/**/*.ts'],
  exclude: [
    'src/**/*.test.ts',
    'src/**/*.test.tsx',
    'src/**/*.d.ts',
    'src/**/__tests__/**',
    'node_modules/**',
  ],
} satisfies CoverageOptions;

/*
 * Limiares (#743). Política: os limiares SÓ SOBEM. Quem sobe a cobertura sobe o limiar no
 * mesmo PR (baseline nova − 1pp, arredondada para baixo); nunca se baixa um limiar para
 * passar. A regra de cada número é «baseline − 1pp, por baixo»; as baselines estão ao lado.
 */

/**
 * Limiar só da suite unitária (`pnpm test:unit:coverage`, job `test`). O `pnpm check` corre
 * sem `--coverage` e não o aplica. Baseline 2026-12-09:
 *   lines 53.49 · statements 52.66 · functions 44.24 · branches 41.46
 */
export const limiaresUnit = {
  lines: 52,
  statements: 51,
  functions: 43,
  branches: 40,
};

/**
 * Limiares da cobertura FUNDIDA (unit + integração), aplicados só pelo job `coverage` do CI
 * (`pnpm test:coverage:fundida`, vitest.fundido.config.ts). Baseline 2026-12-09:
 *   global      lines 81.62 · statements 80.01 · functions 71.92 · branches 68.08
 *   financas    lines 93.67 · statements 91.09 · functions 90.50 · branches 79.95
 *   comercial   lines 77.18 · statements 76.48 · functions 77.77 · branches 58.34
 *   server/db   lines 98.11 · statements 93.02 · functions 89.28 · branches 87.27
 * O global conta TODOS os ficheiros, incluindo os das pastas abaixo.
 */
export const limiaresFundidos = {
  lines: 80,
  statements: 79,
  functions: 70,
  branches: 67,
  'src/server/services/financas/**': { lines: 92, statements: 90, functions: 89, branches: 78 },
  'src/server/services/comercial/**': { lines: 76, statements: 75, functions: 76, branches: 57 },
  'src/server/db/**': { lines: 97, statements: 92, functions: 88, branches: 86 },
};
