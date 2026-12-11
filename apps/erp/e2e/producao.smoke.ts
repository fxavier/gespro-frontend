/**
 * SMOKE CONTRA O BUILD DE PRODUÇÃO (#763, TST-09).
 *
 * Corre só pela `playwright.producao.config.ts` (job `e2e-producao` do CI), contra o
 * standalone do `next build` — nunca contra o `pnpm dev`. Cada caso prova algo que só o
 * build de produção decide, e que a suite principal (em `next dev`) não vê:
 *
 *   · cabeçalhos do proxy em produção — HSTS só sai com NODE_ENV=production e a CSP de
 *     produção não leva 'unsafe-eval'. Também é a guarda do próprio smoke: contra um
 *     `next dev`, falha aqui, em vez de passar a provar o modo errado;
 *   · o proxy corre no build (#530/#540: proxy fora de `src/` comportava-se de forma
 *     diferente em dev e no build) — sem sessão, um ecrã redirige para o login e as
 *     sondas respondem 200;
 *   · login com a CSP aplicada e sem 'unsafe-eval' — o que o 71-csp-aplicada só vê com
 *     o valor máximo contra `next start`;
 *   · `/<lista>/novo` por navegação CLIENT-SIDE a partir da listagem — o interceptor
 *     `@panel/(.)[id]` das requisições também apanha `novo` e só falha contra o build
 *     de produção (CLAUDE.md, «Golden standard»; `_components/abrir-rota-real.tsx`);
 *     o prefetch de segmentos é só de produção;
 *   · o terminal POS e o ecrã de emissão de factura carregam (sem emitir nada).
 *
 * Esperas por locators concretos, NUNCA `networkidle`: em `next start` o prefetch de
 * segmentos mantém a rede ocupada e a espera pendura (#594).
 *
 * O clique tem de acontecer DEPOIS da hidratação: antes dela, o `<a>` faz uma navegação
 * completa — que nunca é interceptada — e o teste passaria com o defeito presente.
 *
 * Escreve só o que abrir o terminal escreve (sessão POS, se houver caixa aberto) — na
 * base efémera do job. Não emite documentos.
 */
import { test, expect, type Locator, type Page } from '@playwright/test';
import { vigiarCsp } from './helpers/csp';
import { loginAs, USERS } from './helpers/auth';

test.setTimeout(60_000);

/** Espera que o React tenha hidratado o elemento (o React liga a fibra ao nó DOM). */
async function esperarHidratado(alvo: Locator): Promise<void> {
  await expect(alvo).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(() => alvo.evaluate((el) => Object.keys(el).some((k) => k.startsWith('__reactFiber$'))), {
      timeout: 20_000,
      message: 'o elemento não hidratou — o clique seria uma navegação completa',
    })
    .toBe(true);
}

/** Lista → link «Novo…» (já hidratado) → formulário, não a listagem. */
async function novoPelaListagem(
  page: Page,
  o: { lista: string; tituloLista: string; link: string; destino: RegExp; tituloForm: string },
): Promise<void> {
  await page.goto(o.lista);
  const cabecalhoLista = page.getByRole('heading', { name: o.tituloLista, exact: true });
  await expect(cabecalhoLista).toBeVisible({ timeout: 20_000 });

  const link = page.getByRole('main').getByRole('link', { name: o.link }).first();
  await esperarHidratado(link);
  await link.click();

  await expect(page).toHaveURL(o.destino, { timeout: 20_000 });
  await expect(page.getByRole('heading', { name: o.tituloForm })).toBeVisible({ timeout: 20_000 });
  // O defeito do interceptor: URL certo, `children` ainda com a listagem.
  await expect(cabecalhoLista).toHaveCount(0);
}

test.describe('produção — sem sessão', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('o servidor é o build de produção: cabeçalhos de segurança do proxy', async ({ request }) => {
    const res = await request.get('/auth/login');
    expect(res.status()).toBe(200);
    const h = res.headers();
    expect(
      h['strict-transport-security'],
      'Sem HSTS: o servidor não corre em produção (NODE_ENV) — o smoke não pode correr contra o next dev.',
    ).toContain('max-age=');
    const csp = h['content-security-policy'];
    expect(csp, 'CSP em report-only ou ausente: arranca o servidor com CSP_ENFORCE=true.').toBeTruthy();
    expect(csp).toMatch(/script-src 'self' 'nonce-[^']+'/);
    expect(csp).not.toContain('unsafe-eval');
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['x-content-type-options']).toBe('nosniff');
  });

  test('ecrã do dashboard sem sessão redirige para o login', async ({ request }) => {
    const res = await request.get('/compras/requisicoes', { maxRedirects: 0 });
    expect(res.status()).toBe(307);
    const destino = new URL(res.headers()['location'] ?? '', 'http://x');
    expect(destino.pathname).toBe('/auth/login');
    expect(destino.searchParams.get('callbackUrl')).toContain('/compras/requisicoes');
  });

  test('/api/health e /api/ready respondem 200 sem sessão', async ({ request }) => {
    for (const rota of ['/api/health', '/api/ready']) {
      const res = await request.get(rota, { maxRedirects: 0 });
      expect(res.status(), rota).toBe(200);
    }
  });

  test('login hidrata e entra com a CSP de produção, sem violações', async ({ page }) => {
    const csp = await vigiarCsp(page);
    await loginAs(page, USERS.admin);
    await expect(page).toHaveURL(/\/dashboard/);
    expect(csp.violacoes()).toEqual([]);
  });
});

test.describe('produção — com sessão', () => {
  test('requisições: «Nova Requisição» abre o formulário, não fica na listagem (interceptor)', async ({ page }) => {
    const csp = await vigiarCsp(page);
    await novoPelaListagem(page, {
      lista: '/compras/requisicoes',
      tituloLista: 'Requisições de Compra',
      link: 'Nova Requisição',
      destino: /\/compras\/requisicoes\/novo$/,
      tituloForm: 'Nova Requisição de Compra',
    });
    expect(csp.violacoes()).toEqual([]);
  });

  test('clientes: «Novo Cliente» abre o formulário por navegação client-side', async ({ page }) => {
    const csp = await vigiarCsp(page);
    await novoPelaListagem(page, {
      lista: '/clientes',
      tituloLista: 'Clientes',
      link: 'Novo Cliente',
      destino: /\/clientes\/novo$/,
      tituloForm: 'Novo Cliente',
    });
    expect(csp.violacoes()).toEqual([]);
  });

  test('faturação: «Nova Fatura» abre o ecrã de emissão (sem emitir)', async ({ page }) => {
    const csp = await vigiarCsp(page);
    await novoPelaListagem(page, {
      lista: '/faturacao',
      tituloLista: 'Faturação',
      link: 'Nova Fatura',
      destino: /\/faturacao\/nova$/,
      tituloForm: 'Nova Fatura',
    });
    await expect(page.getByRole('button', { name: 'Emitir Fatura' })).toBeVisible();
    expect(csp.violacoes()).toEqual([]);
  });

  test('POS: o terminal carrega (ou pede a abertura de caixa)', async ({ page }) => {
    await page.goto('/pos');
    // Caixa aberto ⇒ terminal (a sessão POS abre sozinha); sem caixa ⇒ abertura com volta ao /pos.
    const terminal = page.getByRole('textbox', { name: /Pesquisar produto/i });
    const abertura = page.getByRole('heading', { name: 'Abertura de Caixa' });
    await expect(terminal.or(abertura)).toBeVisible({ timeout: 30_000 });
    if (await abertura.isVisible()) {
      expect(new URL(page.url()).searchParams.get('voltar')).toBe('/pos');
    }
  });
});
