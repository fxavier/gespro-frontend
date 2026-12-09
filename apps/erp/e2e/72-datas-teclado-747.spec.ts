/**
 * E2E — #747: uma data ESCRITA no teclado fica a que se escreveu.
 *
 * `fill()` fixa o valor de uma vez e não passa pelos estados intermédios. Ao escrever
 * 31/03/2027, o «0» do mês deixa o `<input type="date">` por instantes sem valor
 * (`onChange(undefined)`); nesse momento o campo não pode voltar à data por omissão — senão o
 * documento sai com o dia de omissão e o mês e o ano escritos, sem erro nenhum.
 *
 * Deixa uma factura de 11,60 MT no tenant `demo` por corrida («E2E #747 teclado …»).
 */
import { test, expect, type Locator, type Page } from '@playwright/test';
import { comBaseDados } from './helpers/db';
import { abrir, diaMaputo, escolherCliente } from './helpers/faturacao-ui';

/** Escreve dd mm aaaa tecla a tecla (o contexto corre em pt-PT). */
async function escrever(page: Page, campo: Locator, iso: string) {
  const [ano, mes, dia] = iso.split('-');
  await campo.focus();
  await page.keyboard.type(`${dia}${mes}${ano}`, { delay: 40 });
}

/** Um dia diferente do de omissão, num mês com zero à esquerda: é esse zero que esvazia o campo. */
const anoSeguinte = Number(diaMaputo(0).slice(0, 4)) + 1;
const ESCRITA = diaMaputo(30).endsWith('-31') ? `${anoSeguinte}-03-30` : `${anoSeguinte}-03-31`;

test('factura: o vencimento escrito no teclado é o que fica gravado', async ({ page }) => {
  test.setTimeout(120_000);
  const descricao = `E2E #747 teclado ${Date.now()}`;
  await abrir(page, '/faturacao/nova', 'Nova Fatura');
  await escolherCliente(page, 'Maria');
  await page.getByLabel('Descrição da linha 1').fill(descricao);
  await page.getByLabel('Preço unitário linha 1').fill('10');

  const vencimento = page.getByLabel('Data de Vencimento');
  await escrever(page, vencimento, ESCRITA);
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
  await escrever(page, emissao, ESCRITA);
  await expect(emissao).toHaveValue(ESCRITA);
});

test('limpar uma data alterada deixa o campo vazio, não a data por omissão', async ({ page }) => {
  await abrir(page, '/faturacao/nova', 'Nova Fatura');
  const vencimento = page.getByLabel('Data de Vencimento');
  await vencimento.fill(diaMaputo(45));
  await vencimento.fill('');
  await expect(vencimento).toHaveValue('');
});
