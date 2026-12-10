/**
 * E2E — #747: uma data ESCRITA no teclado fica a que se escreveu.
 *
 * `fill()` fixa o valor de uma vez e não passa pelos estados intermédios. Ao escrever
 * 03/03/2027, o «0» do mês deixa o `<input type="date">` por instantes sem valor
 * (`onChange(undefined)`); nesse momento o campo não pode voltar à data por omissão — senão o
 * documento sai com parte da data de omissão e o resto da escrita, sem erro nenhum.
 *
 * A ordem dos segmentos (dd/mm ou mm/dd) é a da máquina, não a do `locale` do contexto: a data
 * escrita tem o dia igual ao mês, para se ler igual nas duas.
 *
 * Deixa uma factura de 11,60 MT no tenant `demo` por corrida («E2E #747 teclado …»).
 */
import { test, expect, type Locator, type Page } from '@playwright/test';
import { comBaseDados } from './helpers/db';
import { abrir, diaMaputo, escolherCliente } from './helpers/faturacao-ui';

const anoSeguinte = Number(diaMaputo(0).slice(0, 4)) + 1;

/**
 * «nn», dia e mês da data escrita: com zero à esquerda (é ele que esvazia o campo) e diferente do
 * dia e do mês das omissões (hoje e +30) — igual a um deles, o defeito podia passar despercebido.
 */
const omissoes = [diaMaputo(0), diaMaputo(30)].flatMap((d) => d.split('-').slice(1));
const NN = ['03', '04', '05', '06', '07'].find((n) => !omissoes.includes(n))!;
const ESCRITA = `${anoSeguinte}-${NN}-${NN}`;

/** Escreve `ESCRITA` tecla a tecla. */
async function escrever(page: Page, campo: Locator) {
  await campo.focus();
  await page.keyboard.type(`${NN}${NN}${anoSeguinte}`, { delay: 40 });
}

test('factura: o vencimento escrito no teclado é o que fica gravado', async ({ page }) => {
  test.setTimeout(120_000);
  const descricao = `E2E #747 teclado ${Date.now()}`;
  await abrir(page, '/faturacao/nova', 'Nova Fatura');
  await escolherCliente(page, 'Maria');
  await page.getByLabel('Descrição da linha 1').fill(descricao);
  await page.getByLabel('Preço unitário linha 1').fill('10');

  const vencimento = page.getByLabel('Data de Vencimento');
  await escrever(page, vencimento);
  await page.getByRole('button', { name: 'Emitir Fatura' }).click();
  await page.waitForURL(/\/faturacao$/, { timeout: 60_000 });

  const gravado = await comBaseDados(async (c) => {
    const r = await c.query(
      `SELECT to_char(f."dataVencimento" AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Maputo', 'YYYY-MM-DD') AS dia
         FROM "Fatura" f JOIN "LinhaFatura" l ON l."faturaId" = f.id WHERE l.descricao = $1`,
      [descricao],
    );
    return r.rows.map((x) => x.dia as string);
  });
  expect(gravado).toEqual([ESCRITA]);
});

test('nota de crédito: a data de emissão escrita no teclado é a que o campo mostra', async ({ page }) => {
  await abrir(page, '/faturacao/nota-credito/nova', 'Nova Nota de Crédito');
  const emissao = page.getByLabel('Data de Emissão');
  await escrever(page, emissao);
  await expect(emissao).toHaveValue(ESCRITA);
});

test('limpar uma data alterada deixa o campo vazio, não a data por omissão', async ({ page }) => {
  await abrir(page, '/faturacao/nova', 'Nova Fatura');
  const vencimento = page.getByLabel('Data de Vencimento');
  await vencimento.fill(diaMaputo(45));
  await vencimento.fill('');
  // O erro só aparece depois de o formulário receber o vazio: antes disso o campo está vazio
  // mesmo com o defeito, e a asserção passava por chegar cedo.
  await page.getByRole('button', { name: 'Emitir Fatura' }).click();
  await expect(page.getByText('Data de vencimento inválida')).toBeVisible();
  await expect(vencimento).toHaveValue('');
});
