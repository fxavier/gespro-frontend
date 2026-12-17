/**
 * E2E — issue #565: o detalhe da nota de débito e as duas acções dela (cancelar e liquidar).
 *
 * Da lista /vendas/notas-debito, o clique na linha abre o detalhe. Uma ND EMITIDA mostra
 * «Cancelar» e «Liquidar»; cada uma é uma rota de formulário.
 *   - Liquidar por transferência (Millennium bim → 121): a ND passa a LIQUIDADA e o detalhe
 *     deixa de oferecer as acções.
 *   - Cancelar com motivo: a ND passa a CANCELADA, com o motivo e a ligação para o estorno do
 *     lançamento da emissão.
 *
 * ESCREVE NA BASE: cada corrida deixa DUAS notas de débito (Acerto de preço, 1 × 100,00 MT a
 * 16 %) para o cliente Maria Santos no tenant `demo`, com a série NOTA_DEBITO avançada:
 *   - uma LIQUIDADA: lançamento da emissão (D 411 / C 711 / C 44331) e recebimento
 *     (D 121 / C 411, 116,00);
 *   - uma CANCELADA: lançamento da emissão e o seu estorno.
 *
 * O período de cada ND escolhe-se pelo ESTADO DA BASE (#619), não pelo calendário: emitir e
 * cancelar são recusados num período com o IVA apurado/declarado ou fechado
 * (ND_PERIODO_IVA_APURADO, PERIODO_FECHADO), e o `demo` acumula apuramentos de outras corridas.
 * `periodosLivres()` lê os meses do ano corrente, até hoje, abertos e sem apuramento activo:
 *   - liquidar emite no mais recente deles;
 *   - cancelar emite no mais recente ANTERIOR ao mês corrente (ou no corrente, se não houver), e
 *     precisa também do mês corrente livre — o estorno leva a data de hoje e toca no IVA.
 * Sem período que sirva, o caso faz `test.skip` com o motivo, em vez de falhar na recusa.
 * Não há limpeza: documento fiscal emitido não se apaga. A sentinela do `projecao.golden` acusa.
 */

import { test, expect, type Page } from '@playwright/test';
import { comBaseDados } from './helpers/db';
import { abrir, escaparRegex, marca, submeterECapturar } from './helpers/faturacao-ui';
import { esperarPaginaPronta } from './helpers/pagina-pronta';

const CLIENTE = 'Maria Santos'; // CLI-0003 do seed comercial
const CONTA_BANCARIA = /Millennium bim/;

/** Hoje em Maputo, `aaaa-mm-dd`. */
const hojeMaputo = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Maputo' }).format(new Date());

/**
 * Códigos (`aaaa-mm`) dos meses do ano corrente do `demo`, até ao mês corrente, com o período
 * ABERTO e sem apuramento de IVA APURADO/DECLARADO — os que aceitam emitir e cancelar uma ND.
 * Do mais recente para o mais antigo.
 */
async function periodosLivres(): Promise<string[]> {
  const hoje = hojeMaputo();
  return comBaseDados(async (c) => {
    const r = await c.query<{ codigo: string }>(
      `SELECT p.codigo FROM "PeriodoContabil" p
         JOIN "Tenant" t ON t.id = p."tenantId"
        WHERE t.slug = 'demo' AND p.estado = 'ABERTO' AND p.ordem BETWEEN 1 AND 12
          AND p.codigo LIKE $1 AND p.codigo <= $2
          AND NOT EXISTS (SELECT 1 FROM "ApuramentoIva" a
                           WHERE a."periodoId" = p.id AND a.estado IN ('APURADO', 'DECLARADO'))
        ORDER BY p.codigo DESC`,
      [`${hoje.slice(0, 4)}-%`, hoje.slice(0, 7)],
    );
    return r.rows.map((x) => x.codigo);
  });
}

/** Data de emissão dentro do período: hoje no mês corrente, dia 15 nos anteriores. */
const dataNoPeriodo = (codigo: string) => (codigo === hojeMaputo().slice(0, 7) ? hojeMaputo() : `${codigo}-15`);

const popoverAberto = (page: Page) => page.locator('[data-radix-popper-content-wrapper]').last();

async function escolherNoSelect(page: Page, nome: RegExp, opcao: string | RegExp) {
  await page.getByRole('combobox', { name: nome }).click();
  await page.getByRole('option', { name: opcao }).first().click();
}

/** Emite uma ND pela UI e abre o detalhe a partir da lista. Devolve o número. */
async function emitirEAbrirDetalhe(page: Page, rotulo: string, dataEmissao?: string): Promise<string> {
  const m = marca(rotulo);
  await abrir(page, '/vendas/notas-debito/nova', 'Nova Nota de Débito');

  const cliente = page.getByRole('combobox', { name: /^Cliente/ });
  await cliente.click();
  const popover = popoverAberto(page);
  const pesquisa = popover.getByRole('combobox').or(popover.getByPlaceholder(/Pesquisar/)).first();
  if (await pesquisa.isVisible().catch(() => false)) await pesquisa.fill(CLIENTE);
  await popover.getByRole('option', { name: new RegExp(escaparRegex(CLIENTE)) }).first().click();
  await expect(cliente).toHaveText(new RegExp(escaparRegex(CLIENTE)));

  if (dataEmissao) await page.getByLabel(/^Data de emissão/).fill(dataEmissao);
  await escolherNoSelect(page, /^Motivo/, 'Outro');
  await page.getByLabel(/^Descrição/).first().fill(m);
  await page.getByLabel(/^Preço/).first().fill('100');

  const { numero, corpo } = await submeterECapturar(page, page.getByRole('button', { name: 'Emitir Nota de Débito' }), m);
  expect(numero, `a emissão não devolveu o documento: ${corpo.slice(0, 400)}`).not.toBeNull();

  await page.waitForURL(/\/vendas\/notas-debito$/, { timeout: 60_000 });
  await esperarPaginaPronta(page);
  const linha = page.locator('tbody tr', { hasText: numero! });
  await expect(linha, `a ND ${numero} não aparece na lista`).toBeVisible({ timeout: 20_000 });
  await linha.getByText(numero!, { exact: true }).click();
  await page.waitForURL(/\/vendas\/notas-debito\/[^/]+$/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: `Nota de débito ${numero}`, level: 1 })).toBeVisible({ timeout: 30_000 });
  await esperarPaginaPronta(page);
  return numero!;
}

test.describe('/vendas/notas-debito/[id] — cancelar e liquidar (#565)', () => {
  test('liquidar por transferência: a ND fica LIQUIDADA e sem acções', async ({ page }) => {
    test.setTimeout(240_000);
    const [periodo] = await periodosLivres();
    test.skip(!periodo, 'Nenhum período do ano corrente do `demo` está aberto e sem IVA apurado.');
    const numero = await emitirEAbrirDetalhe(page, 'ND liquidar', dataNoPeriodo(periodo));

    await page.getByRole('link', { name: 'Liquidar', exact: true }).click();
    await expect(page.getByRole('heading', { name: `Liquidar ${numero}`, level: 1 })).toBeVisible({ timeout: 30_000 });
    await esperarPaginaPronta(page);
    await expect(page.getByTestId('nd-total')).toContainText('116');

    await expect(page.getByRole('combobox', { name: 'Forma de pagamento' })).toHaveText(/Transferência bancária/);
    await escolherNoSelect(page, /^Conta bancária/, CONTA_BANCARIA);
    await page.getByRole('button', { name: 'Liquidar nota de débito' }).click();

    await page.waitForURL(/\/vendas\/notas-debito\/[^/]+$/, { timeout: 60_000 });
    await expect(page.getByRole('heading', { name: `Nota de débito ${numero}`, level: 1 })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('nd-liquidacao')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('nd-recebimento'), 'o detalhe liga ao lançamento do recebimento (#619)').toBeVisible();
    await expect(page.getByRole('link', { name: 'Liquidar', exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Cancelar', exact: true })).toHaveCount(0);
  });

  test('cancelar com motivo: a ND fica CANCELADA, com o motivo e o estorno', async ({ page }) => {
    test.setTimeout(240_000);
    const livres = await periodosLivres();
    const corrente = hojeMaputo().slice(0, 7);
    test.skip(
      !livres.includes(corrente),
      `O mês corrente (${corrente}) do \`demo\` tem o IVA apurado ou está fechado: o estorno do cancelamento seria recusado.`,
    );
    const periodo = livres.find((c) => c < corrente) ?? corrente;
    const numero = await emitirEAbrirDetalhe(page, 'ND cancelar', dataNoPeriodo(periodo));
    await page.getByRole('tab', { name: /Detalhes/ }).click();
    await expect(page.getByTestId('nd-lancamento')).toBeVisible();

    await page.getByRole('link', { name: 'Cancelar', exact: true }).click();
    await expect(page.getByRole('heading', { name: `Cancelar ${numero}`, level: 1 })).toBeVisible({ timeout: 30_000 });
    await esperarPaginaPronta(page);
    await page.getByLabel('Motivo').fill('Emitida por engano (E2E #565)');
    await page.getByRole('button', { name: 'Cancelar nota de débito' }).click();

    await page.waitForURL(/\/vendas\/notas-debito\/[^/]+$/, { timeout: 60_000 });
    await expect(page.getByRole('heading', { name: `Nota de débito ${numero}`, level: 1 })).toBeVisible({ timeout: 30_000 });
    const cancelamento = page.getByTestId('nd-cancelamento');
    await expect(cancelamento).toBeVisible({ timeout: 30_000 });
    await expect(cancelamento).toContainText('Emitida por engano (E2E #565)');
    await expect(page.getByTestId('nd-estorno')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Liquidar', exact: true })).toHaveCount(0);
  });
});
