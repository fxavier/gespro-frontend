import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright E2E — GestPro
 *
 * Corre contra a app local (pnpm dev ou pnpm build && pnpm start) e contra um
 * Keycloak REAL (docker compose up -d — o realm gespro importa os cinco
 * utilizadores demo; ADR-0013 §6/§7). O login E2E conduz o formulário do
 * Keycloak, nunca um duplo.
 *
 * Utilizadores de teste (identidade no realm, espelho local pelo seed):
 *   admin@demo.mz       / demo1234  (ADMIN)
 *   gestor@demo.mz      / demo1234  (GESTOR)
 *   financeiro@demo.mz  / demo1234  (FINANCEIRO)
 *   operador@demo.mz    / demo1234  (OPERADOR)
 *   leitura@demo.mz     / demo1234  (LEITURA)
 */

/*
 * Servidor EXTERNO (#763): com `E2E_SERVIDOR_EXTERNO=1` não há `webServer` — a suite corre contra o
 * que estiver em `BASE_URL` (no CI, o standalone do `next build`). Sem servidor à escuta falha logo,
 * em vez de arrancar `pnpm dev` em silêncio e provar o modo errado. Sem a variável, tudo como antes.
 */
const SERVIDOR_EXTERNO = process.env.E2E_SERVIDOR_EXTERNO === '1';
/* Pasta do relatório (HTML + results.json): o CI corre a suite mais de uma vez no mesmo job e cada
   corrida limpa a sua — sem isto, a segunda apagava o relatório da primeira. */
export const RELATORIO = process.env.E2E_RELATORIO ?? 'playwright-report';

export default defineConfig({
  testDir: './e2e',
  /* Timeout por teste — suficiente para SSR + hydration */
  timeout: 30_000,
  /* Timeout de asserção */
  expect: { timeout: 10_000 },
  /* Correr testes em sequência (app local shared) */
  fullyParallel: false,
  workers: 1,
  /*
   * Em CI há UMA nova tentativa, e ela não deixa passar nada (#763): um teste que só passa à
   * segunda é instável, não verde — `scripts/e2e-flaky.mjs` lê o relatório JSON abaixo e FALHA
   * o job, com o erro da primeira tentativa no resumo. A nova tentativa serve para separar
   * «instável» de «partido» e para gravar o trace (`trace: 'on-first-retry'`). Local: sempre 0.
   */
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ['list'],
    ['html', { outputFolder: RELATORIO, open: 'never' }],
    // Lido pelo `scripts/e2e-flaky.mjs` no CI (#763) — um instável falha o job.
    ['json', { outputFile: `${RELATORIO}/results.json` }],
  ],
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:3000',
    /* Screenshot em falha */
    screenshot: 'only-on-failure',
    /* Video em CI */
    video: process.env.CI ? 'retain-on-failure' : 'off',
    /* Trace em falha */
    trace: 'on-first-retry',
    /* Locale PT-PT para datas e formatos */
    locale: 'pt-PT',
    timezoneId: 'Africa/Maputo',
    /* Ignora erros de HTTPS self-signed */
    ignoreHTTPSErrors: true,
  },
  projects: [
    /* Setup global: autenticação — cria ficheiro de estado de sessão */
    {
      name: 'setup',
      testMatch: /.*\.setup\.ts/,
    },
    /* Testes E2E principais */
    {
      name: 'e2e',
      use: {
        ...devices['Desktop Chrome'],
        /* Reutiliza estado de sessão criado no setup */
        storageState: 'playwright/.auth/admin.json',
      },
      dependencies: ['setup'],
    },
    /* Capturas do Manual de Utilizador (docs/manual/img) — só a pedido: --project=manual */
    {
      name: 'manual',
      testMatch: /.*\.manual\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        storageState: 'playwright/.auth/admin.json',
      },
      dependencies: ['setup'],
    },
    /* Testes de A11y — mesmo browser, dependem do setup */
    {
      name: 'a11y',
      testMatch: /.*\.a11y\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        storageState: 'playwright/.auth/admin.json',
      },
      dependencies: ['setup'],
    },
  ],
  /* Iniciar o servidor de desenvolvimento automaticamente se não estiver a correr — excepto com
     `E2E_SERVIDOR_EXTERNO=1` (acima). O smoke contra o build de produção (`e2e/*.smoke.ts`) tem
     config própria, sem webServer: `playwright.producao.config.ts` (#763). */
  webServer: SERVIDOR_EXTERNO ? undefined : {
    command: 'pnpm dev',
    url: 'http://localhost:3000',
    reuseExistingServer: true,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      ...process.env,
      // Cenário obrigatório de expiração/renovação (07-sessao.spec.ts):
      // o intervalo de re-resolução em SEGUNDOS — nenhum teste espera 15 min
      // (ADR-0013 §6). Sobrepõe-se com AUTH_SESSION_MAX_AGE no ambiente.
      AUTH_SESSION_MAX_AGE: process.env.AUTH_SESSION_MAX_AGE ?? '8',
      // #373: o E2E 36 regista um tenant novo por corrida e o registo público só
      // deixa 3/h por IP e por e-mail. A porta de rate-limit honra esta bandeira
      // só fora de produção (NODE_ENV ≠ production) e só para o registo. Com um
      // servidor reutilizado (`reuseExistingServer`) não se aplica: arranca-o com
      // RATE_LIMIT_REGISTO_DESLIGADO=1.
      RATE_LIMIT_REGISTO_DESLIGADO: process.env.RATE_LIMIT_REGISTO_DESLIGADO ?? '1',
      // #739: a suite corre com a CSP APLICADA, como em produção — um script sem nonce parte
      // aqui, não no Railway. O e2e/71-csp-aplicada.spec.ts falha se ela vier em report-only.
      // Com um servidor reutilizado, arranca-o com CSP_ENFORCE=true.
      CSP_ENFORCE: process.env.CSP_ENFORCE ?? 'true',
    },
  },
});
