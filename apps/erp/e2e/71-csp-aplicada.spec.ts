/**
 * ORÁCULO — issue #739 (SEC-05): as páginas críticas carregam e hidratam com a CSP APLICADA,
 * sem uma única violação.
 *
 * Escrito pelo VERIFICADOR distinto (doutrina docs/agentic/00-doutrina-loop-e-grafo.md).
 * Um agente de implementação que altere este ficheiro é BLOCKER.
 *
 * Pré-condição: o servidor corre com `CSP_ENFORCE=true` (o `playwright.config.ts` liga-a no
 * servidor que arranca; um servidor reutilizado precisa dela no próprio arranque). O primeiro
 * teste falha com essa mensagem se a CSP vier em report-only — não salta: uma suite verde
 * sobre uma CSP que não se aplica é o que a #739 veio fechar.
 *
 * Valor máximo contra `next start` (a política de produção, sem 'unsafe-eval'); em `next dev`
 * a política leva 'unsafe-eval' e ws:, e apanha na mesma scripts sem nonce.
 *
 * Só lê. Nada é emitido nem gravado: as páginas autenticadas são listagens, mapas e o
 * terminal POS — que, com um caixa aberto e sem sessão POS, abre a sessão POS sozinho (como
 * o 04-pos). O teste do destino dos relatórios provoca uma violação de propósito (img-src) e
 * só a consegue ler se o processo do Playwright tiver o `METRICS_SECRET` do servidor.
 */
import { test, expect, type Page } from '@playwright/test';
import { vigiarCsp } from './helpers/csp';
import { loginAs, USERS } from './helpers/auth';
import { esperarPaginaPronta } from './helpers/pagina-pronta';

test.setTimeout(90_000);

const PUBLICAS = ['/auth/login', '/auth/recuperar', '/contactos', '/registo'];

const AUTENTICADAS = [
  '/dashboard',
  '/pos',
  '/vendas',
  '/faturacao',
  '/faturacao/nova', // formulário com zodResolver: o Zod 4 sonda `new Function` sem `jitless`
  '/contabilidade/lancamentos',
  '/contabilidade/razao-geral',
  '/contabilidade/balancete',
  '/contabilidade/dfc', // recharts
  '/tesouraria', // recharts
  '/analytics', // recharts
];

async function abrir(page: Page, caminho: string): Promise<void> {
  const res = await page.goto(caminho);
  expect(res?.status(), `${caminho} respondeu`).toBeLessThan(500);
  await esperarPaginaPronta(page);
}

test.describe('CSP aplicada — páginas públicas', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('o servidor aplica a CSP (não report-only), com destino de relatórios', async ({ request }) => {
    const res = await request.get('/auth/login');
    const cabecalhos = res.headers();
    expect(
      cabecalhos['content-security-policy'],
      'A CSP veio em report-only: arranca o servidor com CSP_ENFORCE=true (#739).',
    ).toBeTruthy();
    expect(cabecalhos['content-security-policy-report-only']).toBeUndefined();
    expect(cabecalhos['content-security-policy']).toContain('report-uri /api/csp-report');
  });

  for (const caminho of PUBLICAS) {
    test(`${caminho} sem violações`, async ({ page }) => {
      const csp = await vigiarCsp(page);
      await abrir(page, caminho);
      expect(csp.violacoes()).toEqual([]);
    });
  }

  test('o login hidrata e entra com a CSP aplicada, sem violações', async ({ page }) => {
    const csp = await vigiarCsp(page);
    await loginAs(page, USERS.admin);
    await esperarPaginaPronta(page);
    expect(csp.violacoes()).toEqual([]);
  });

  test('a vigia não é cega: uma violação provocada é vista', async ({ page }) => {
    const csp = await vigiarCsp(page);
    await abrir(page, '/auth/login');
    await page.evaluate(() => {
      const img = document.createElement('img');
      img.src = 'https://bloqueado.invalid/vigia.png?segredo=1';
      document.body.appendChild(img);
    });
    await expect.poll(() => csp.violacoes().some((v) => v.includes('img-src'))).toBe(true);
  });

  test('o browser entrega o relatório de uma violação ao /api/csp-report', async ({ page, request }) => {
    // Lido na métrica do servidor: o processo do Playwright precisa do METRICS_SECRET do servidor
    // (o CI põe-no no ambiente do job, que o webServer herda).
    const segredo = process.env.METRICS_SECRET;
    test.skip(!segredo, 'Sem METRICS_SECRET no processo do Playwright não se lê a métrica do servidor.');
    const lerImgSrc = async () => {
      const r = await request.get('/api/metrics', { headers: { authorization: `Bearer ${segredo}` } });
      const linha = (await r.text())
        .split('\n')
        .find((l) => l.startsWith('csp_violacoes_total{directiva="img-src"'));
      return linha ? Number(linha.split(' ').pop()) : 0;
    };
    const antes = await lerImgSrc();

    await abrir(page, '/auth/login');
    await page.evaluate(() => {
      const img = document.createElement('img');
      img.src = 'https://bloqueado.invalid/entrega.png';
      document.body.appendChild(img);
    });
    // Com `report-to` na política o Chromium ignora o `report-uri` e entrega pela Reporting
    // API, em lote (até ~60 s). A página fica aberta enquanto se espera.
    await expect.poll(lerImgSrc, { timeout: 80_000, intervals: [2_000] }).toBeGreaterThan(antes);
  });
});

test.describe('CSP aplicada — páginas autenticadas', () => {
  for (const caminho of AUTENTICADAS) {
    test(`${caminho} sem violações`, async ({ page }) => {
      const csp = await vigiarCsp(page);
      await abrir(page, caminho);
      expect(page.url(), 'a sessão do setup caiu no login').not.toContain('/auth/login');
      expect(csp.violacoes()).toEqual([]);
    });
  }
});
