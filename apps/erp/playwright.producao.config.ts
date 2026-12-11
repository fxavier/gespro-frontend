import { defineConfig, devices } from '@playwright/test';
import base, { RELATORIO } from './playwright.config';

/**
 * Smoke E2E contra o BUILD DE PRODUÇÃO (#763) — job `e2e-producao` do CI.
 *
 * Sem `webServer`, de propósito: o servidor é o standalone do `next build`, arrancado
 * pelo CI antes (`BASE_URL`, por omissão http://localhost:3000). O `webServer` da config
 * principal, sem servidor à escuta, arrancaria `pnpm dev` em silêncio — e o smoke
 * passava contra o modo que não quer provar. Sem servidor, aqui falha logo.
 *
 * Sem retries: um smoke instável é um smoke partido.
 */
export default defineConfig({
  ...base,
  retries: 0,
  webServer: undefined,
  reporter: [['list'], ['html', { outputFolder: RELATORIO, open: 'never' }]],
  use: { ...base.use, video: 'retain-on-failure', trace: 'retain-on-failure' },
  projects: [
    { name: 'setup', testMatch: /.*\.setup\.ts/ },
    {
      name: 'producao',
      testMatch: /.*\.smoke\.ts/,
      use: { ...devices['Desktop Chrome'], storageState: 'playwright/.auth/admin.json' },
      dependencies: ['setup'],
    },
  ],
});
