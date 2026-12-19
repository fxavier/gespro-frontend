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
