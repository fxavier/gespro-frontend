/**
 * E2E — #973: emitir um documento não pode ficar preso no formulário quando a
 * navegação para a lista cai para um carregamento completo.
 *
 * Defeito: os formulários de emissão (factura, NC, proforma, cotação) mantinham
 * o `UnsavedChangesGuard` armado durante a submissão. O `router.push` do Next
 * faz uma navegação completa (MPA) quando o pedido RSC falha; o `beforeunload`
 * do guarda pedia «sair da página?» por um documento que JÁ estava gravado, e
 * o Playwright dispensa o diálogo — a navegação era cancelada e o formulário
 * ficava em «A emitir…». Era a instabilidade do `21-nc-proforma-cotacao`.
 *
 * Aqui a falha do RSC é provocada (uma vez, por destino) em vez de esperada.
 * Deixa uma factura e uma NC no tenant `demo` por corrida, como o `21`.
 */

import { test, expect, type Page } from '@playwright/test';
import { emitirFatura, emitirNotaCredito } from './helpers/faturacao-ui';
import { comBaseDados } from './helpers/db';
import { esperarPaginaPronta } from './helpers/pagina-pronta';

/** Faz falhar o próximo GET RSC (não-prefetch) para `caminho`, como uma falha de rede. */
async function falharProximoRsc(page: Page, caminho: string) {
  let falhou = false;
  await page.route(
    (url) => url.pathname === caminho,
    async (route) => {
      const req = route.request();
      if (!falhou && req.method() === 'GET' && req.headers()['rsc'] && !req.headers()['next-router-prefetch']) {
        falhou = true;
        await route.abort('connectionreset');
        return;
      }
      await route.fallback();
    },
  );
}

/**
 * Faz falhar TODOS os pedidos RSC para `caminho` (prefetch incluído); o carregamento completo (sem
 * cabeçalho `rsc`) passa. Com uma falha só, o `router.push` dentro de `useTransition` volta a pedir
 * o RSC e chega à lista por navegação suave — o defeito não se via (#977).
 */
async function falharRsc(page: Page, caminho: string) {
  await page.route(
    (url) => url.pathname === caminho,
    async (route) => {
      if (route.request().headers()['rsc']) return route.abort('connectionreset');
      await route.fallback();
    },
  );
}

test('emitir factura e NC com o RSC da lista a falhar: chega à lista, sem «sair da página?»', async ({ page }) => {
  test.setTimeout(180_000);
  const dialogos: string[] = [];
  page.on('dialog', (d) => {
    dialogos.push(d.type());
    void d.dismiss();
  });

  await falharProximoRsc(page, '/faturacao');
  const fatura = await emitirFatura(page);

  await falharProximoRsc(page, '/faturacao/nota-credito');
  const nc = await emitirNotaCredito(page, fatura.numero);
  expect(nc).toBeTruthy();

  expect(dialogos, 'um documento gravado não pode pedir confirmação de saída').toEqual([]);
});

/*
 * #977 — o mesmo defeito fora de `faturacao/`: ~67 formulários passavam só `isDirty` ao guarda.
 * Um de cada lado da correcção: dentro de `<Form>` (o guarda lê o react-hook-form do contexto),
 * com `useActionState` e o `router.push` num efeito; e fora de `<Form>` (`control` passado à mão),
 * com `useTransition`. Os dois gravam e depois o RSC da lista cai. O `afterAll` apaga o que criam.
 */
test.describe('#977 — formulários fora de faturacao/ com o RSC da lista a falhar', () => {
  const marca = `e2e-977-${Date.now()}`;
  let dialogos: string[] = [];

  test.beforeEach(({ page }) => {
    dialogos = [];
    page.on('dialog', (d) => {
      dialogos.push(d.type());
      void d.dismiss();
    });
  });

  test.afterAll(async () => {
    await comBaseDados(async (c) => {
      await c.query(`DELETE FROM "CategoriaAtivo" WHERE nome = $1`, [marca]);
      await c.query(`DELETE FROM "CategoriaTicket" WHERE nome = $1`, [marca]);
    });
  });

  test('categoria de activo (dentro de <Form>, useActionState): chega à lista', async ({ page }) => {
    await falharRsc(page, '/inventario/categorias');
    await page.goto('/inventario/categorias/novo');
    await esperarPaginaPronta(page);
    await page.getByLabel('Código *').fill(marca.slice(-12));
    await page.getByLabel('Nome *').fill(marca);
    await page.getByRole('button', { name: 'Criar Categoria' }).click();
    await page.waitForURL((u) => u.pathname === '/inventario/categorias', { timeout: 30_000 });
    expect(dialogos, 'um registo gravado não pode pedir confirmação de saída').toEqual([]);
  });

  test('categoria de ticket (fora de <Form>, useTransition): chega à lista', async ({ page }) => {
    await falharRsc(page, '/tickets/categorias');
    await page.goto('/tickets/categorias/nova');
    await esperarPaginaPronta(page);
    await page.getByLabel('Nome *').fill(marca);
    await page.getByLabel('Tempo de Resposta *').fill('60');
    await page.getByLabel('Tempo de Resolução *').fill('480');
    await page.getByRole('button', { name: 'Criar Categoria' }).click();
    await page.waitForURL((u) => u.pathname === '/tickets/categorias', { timeout: 30_000 });
    expect(dialogos, 'um registo gravado não pode pedir confirmação de saída').toEqual([]);
  });
});
