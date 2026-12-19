/**
 * E2E — ADR-0057 (#334): integração contabilística das vendas POS por sessão.
 *
 *   1. O admin escolhe «Por sessão POS» em /contabilidade/configuracoes/integracao-pos.
 *   2. O operador abre o caixa e o POS (a sessão POS nasce POR_SESSAO) e vende em dinheiro: o
 *      documento sai (FR/…) mas fica sem lançamento, com as partidas congeladas.
 *   3. O operador fecha o caixa pela UI: a sessão POS fecha com ele e é integrada — a factura passa a
 *      apontar para um lançamento `SessaoPOS`, que o detalhe do caixa e o da factura mostram.
 *   4. O admin repõe «Imediata» pela UI (e o afterAll repõe-a na base, se o teste cair a meio).
 *
 * Arranca de qualquer estado do operador: fecha os caixas dele pela UI e, na base, as sessões POS
 * IMEDIATA vivas sobre caixas alheios (o seed demo-vendas sorteia o vendedor da sessão POS corrente
 * e o responsável do caixa dela em separado — no CI calhou ao operador).
 *
 * ESCREVE NA BASE do tenant `demo`: uma venda, uma Factura-Recibo, o lançamento agregado, uma sessão
 * de caixa do operador aberta e fechada. A configuração volta a IMEDIATA (os goldens assumem-na).
 */

import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { Client } from 'pg';
import { loginAs, USERS } from './helpers/auth';
import { esperarPaginaPronta } from './helpers/pagina-pronta';

test.use({ storageState: { cookies: [], origins: [] } });

const PRODUTO = 'Agrafador Metálico'; // PAP-004, IVA 16 %, com stock no seed

const DENOMINACOES: Array<{ label: string; valor: number }> = [
  { label: 'Nota MT 1000', valor: 1000 },
  { label: 'Nota MT 500', valor: 500 },
  { label: 'Nota MT 200', valor: 200 },
  { label: 'Nota MT 100', valor: 100 },
  { label: 'Nota MT 50', valor: 50 },
  { label: 'Nota MT 20', valor: 20 },
  { label: 'Moeda MT 10', valor: 10 },
  { label: 'Moeda MT 5', valor: 5 },
  { label: 'Moeda MT 2', valor: 2 },
  { label: 'Moeda MT 1', valor: 1 },
];

function urlBaseDados(): string {
  for (const f of [path.join(process.cwd(), '.env'), path.join(process.cwd(), 'apps/erp/.env')]) {
    if (fs.existsSync(f)) {
      try {
        process.loadEnvFile(f);
      } catch {
        // já carregado
      }
      break;
    }
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL não está definida — verifique apps/erp/.env');
  return url;
}

async function comBase<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: urlBaseDados() });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

async function modoDoDemo(): Promise<string | null> {
  return comBase(async (c) => {
    const r = await c.query(
      `SELECT cf."integracaoVendasPOS"::text AS modo FROM "ConfiguracaoFiscal" cf
         JOIN "Tenant" t ON t.id = cf."tenantId" WHERE t.slug = 'demo'`,
    );
    return (r.rows[0]?.modo as string | undefined) ?? null;
  });
}

async function caixaAbertoDe(email: string): Promise<{ id: string; tenantId: string } | null> {
  return comBase(async (c) => {
    const r = await c.query(
      `SELECT s.id, s."tenantId" FROM "SessaoCaixa" s
         JOIN "User" u ON u.id = s."responsavelId" AND u."tenantId" = s."tenantId"
        WHERE u.email = $1 AND s.status = 'ABERTA'`,
      [email],
    );
    return (r.rows[0] as { id: string; tenantId: string } | undefined) ?? null;
  });
}

/**
 * Sessões POS vivas do utilizador que sobram depois de fechar os caixas dele (estão sobre caixas de
 * outro responsável). Só as IMEDIATA, que não têm nada por integrar; uma POR_SESSAO aqui é defeito.
 */
async function fecharSessoesPOSAlheiasDe(email: string): Promise<void> {
  await comBase(async (c) => {
    const vivas = `FROM "SessaoPOS" s JOIN "User" u ON u.id = s."vendedorId" AND u."tenantId" = s."tenantId"
      WHERE u.email = $1 AND s.status IN ('ABERTA', 'SUSPENSA')`;
    await c.query(
      `UPDATE "SessaoPOS" SET status = 'FECHADA', "fechadoEm" = now()
        WHERE id IN (SELECT s.id ${vivas} AND s.integracao = 'IMEDIATA')`,
      [email],
    );
    const r = await c.query(`SELECT s.id ${vivas}`, [email]);
    expect(r.rows, 'sessões POS POR_SESSAO vivas sobre caixas alheios').toEqual([]);
  });
}

/** Saldo esperado em cêntimos: fundo + entradas − saídas (ABERTURA e FECHAMENTO fora). */
async function esperadoEmCentimos(sessaoId: string): Promise<number> {
  return comBase(async (c) => {
    const r = await c.query(
      `SELECT ROUND(100 * (s."fundoInicial"
                + COALESCE(SUM(m.valor) FILTER (WHERE m.tipo IN ('VENDA','RECEBIMENTO','REFORCO')), 0)
                - COALESCE(SUM(m.valor) FILTER (WHERE m.tipo IN ('SANGRIA','DEVOLUCAO','PAGAMENTO')), 0)))::bigint AS c
         FROM "SessaoCaixa" s LEFT JOIN "MovimentoCaixa" m ON m."sessaoCaixaId" = s.id AND m."tenantId" = s."tenantId"
        WHERE s.id = $1 GROUP BY s.id, s."fundoInicial"`,
      [sessaoId],
    );
    return Number(r.rows[0].c);
  });
}

/** Fecha o caixa aberto de quem está na página, contando o esperado (parte inteira) em notas. */
async function fecharCaixaPelaUI(page: Page, sessaoId: string): Promise<void> {
  let resto = Math.floor((await esperadoEmCentimos(sessaoId)) / 100);
  await page.goto('/caixa/fechamento');
  await expect(page.getByRole('heading', { name: 'Fecho de Caixa' })).toBeVisible({ timeout: 30_000 });
  await esperarPaginaPronta(page);
  await page.getByRole('button', { name: 'Prosseguir para Contagem' }).click();
  await expect(page.getByText('Contagem Física', { exact: true })).toBeVisible({ timeout: 10_000 });
  for (const d of DENOMINACOES) {
    const q = Math.floor(resto / d.valor);
    resto -= q * d.valor;
    if (q === 0) continue;
    const campo = page.getByText(d.label, { exact: true }).locator('..').locator('input');
    await campo.fill(String(q));
    await expect(campo).toHaveValue(String(q));
  }
  await page.getByRole('button', { name: 'Prosseguir', exact: true }).click();
  await expect(page.getByText('Resumo do Fecho')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Confirmar Fecho' }).click();
  await page.waitForURL((u) => u.pathname === '/caixa', { timeout: 30_000 });
}

async function escolherModo(page: Page, rotulo: RegExp): Promise<void> {
  await page.goto('/contabilidade/configuracoes/integracao-pos');
  await expect(page.getByRole('heading', { name: 'Integração contabilística das vendas POS' })).toBeVisible({
    timeout: 30_000,
  });
  await esperarPaginaPronta(page);
  const opcao = page.getByRole('radio', { name: rotulo });
  if (await opcao.isChecked()) return;
  await opcao.click();
  await page.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText(/Modo de integração guardado/)).toBeVisible({ timeout: 15_000 });
}

test.afterAll(async () => {
  // Rede: os goldens e os outros E2E assumem IMEDIATA no `demo`.
  await comBase((c) =>
    c.query(
      `UPDATE "ConfiguracaoFiscal" SET "integracaoVendasPOS" = 'IMEDIATA'
        WHERE "tenantId" = (SELECT id FROM "Tenant" WHERE slug = 'demo')`,
    ),
  );
});

test('modo por sessão: a venda POS só é lançada no fecho do caixa, num lançamento da sessão', async ({ browser }) => {
  test.setTimeout(240_000);

  // 1. Admin escolhe «Por sessão POS».
  const admin = await browser.newPage();
  await loginAs(admin, USERS.admin);
  await escolherModo(admin, /Por sessão POS/);
  expect(await modoDoDemo()).toBe('POR_SESSAO');

  // 2. Operador: caixa novo (fecha um que tenha ficado de corridas anteriores), POS e uma venda.
  const op = await browser.newPage();
  await loginAs(op, USERS.operador);
  // Estado deixado pelo seed e por specs anteriores: os caixas do operador fecham pela UI (o que
  // integra as sessões POS deles); sessões POS IMEDIATA vivas sobre caixas de OUTRO responsável
  // fecham-se na base — o /pos mostrava o terminal delas em vez da abertura de caixa.
  for (let antigo = await caixaAbertoDe(USERS.operador.email), n = 0; antigo && n < 5; n++) {
    await fecharCaixaPelaUI(op, antigo.id);
    antigo = await caixaAbertoDe(USERS.operador.email);
  }
  expect(await caixaAbertoDe(USERS.operador.email), 'o operador ficou sem caixa aberto').toBeNull();
  await fecharSessoesPOSAlheiasDe(USERS.operador.email);

  await op.goto('/pos');
  await op.waitForLoadState('domcontentloaded');
  await expect(op.getByRole('heading', { name: 'Abertura de Caixa' })).toBeVisible({ timeout: 30_000 });
  await esperarPaginaPronta(op);
  const checks = op.locator('[role="checkbox"]');
  for (let i = 0, n = await checks.count(); i < n; i++) await checks.nth(i).click();
  await op.getByRole('button', { name: 'Prosseguir' }).click();
  await expect(op.getByText('Dados da Abertura')).toBeVisible();
  await op.getByLabel(/Fundo Inicial/i).fill('1000');
  await op.getByRole('button', { name: 'Confirmar Abertura' }).click();
  await op.waitForURL(/\/pos$/, { timeout: 30_000 });

  const pesquisa = op.getByRole('textbox', { name: /Pesquisar produto/i });
  await expect(pesquisa).toBeVisible({ timeout: 60_000 });
  await esperarPaginaPronta(op);

  const caixa = await caixaAbertoDe(USERS.operador.email);
  expect(caixa, 'o operador tem um caixa aberto').not.toBeNull();
  const sessaoPOS = await comBase(async (c) => {
    const r = await c.query(
      `SELECT id, integracao::text AS integracao FROM "SessaoPOS" WHERE "sessaoCaixaId" = $1 AND status = 'ABERTA'`,
      [caixa!.id],
    );
    return r.rows[0] as { id: string; integracao: string };
  });
  expect(sessaoPOS.integracao, 'a sessão POS fixou o modo na abertura').toBe('POR_SESSAO');

  await pesquisa.fill(PRODUTO);
  await op.getByRole('button', { name: new RegExp(PRODUTO) }).first().click();
  await op.getByRole('button', { name: /Finalizar \(F10\)/ }).click();
  await op.getByRole('button', { name: 'Dinheiro', exact: true }).click();
  await op.getByRole('textbox', { name: /Valor do pagamento 1\b/ }).fill('500');
  await op.getByRole('button', { name: /^Pagar MT/ }).click();
  const toast = op.locator('[data-sonner-toast][data-type="success"]').filter({ hasText: /registada/ });
  await expect(toast, 'a venda não foi registada (sem toast de sucesso)').toBeVisible({ timeout: 30_000 });

  const antes = await comBase(async (c) => {
    const r = await c.query(
      `SELECT f.id, f.numero, f."lancamentoId",
              (SELECT count(*)::int FROM "PartidaVendaPOSDiferida" p WHERE p."faturaId" = f.id) AS partidas
         FROM "Venda" v JOIN "Fatura" f ON f.id = v."faturaId"
        WHERE v."sessaoPOSId" = $1`,
      [sessaoPOS.id],
    );
    return r.rows as Array<{ id: string; numero: string; lancamentoId: string | null; partidas: number }>;
  });
  expect(antes, 'uma venda com documento na sessão').toHaveLength(1);
  expect(antes[0].numero).toMatch(/^FR/);
  expect(antes[0].lancamentoId, 'sem lançamento antes do fecho').toBeNull();
  expect(antes[0].partidas, 'partidas congeladas').toBeGreaterThan(0);

  // 3. Fecho do caixa pela UI → a sessão POS fecha e é integrada.
  await fecharCaixaPelaUI(op, caixa!.id);
  const depois = await comBase(async (c) => {
    const r = await c.query(
      `SELECT l.id, l.numero, l."documentoOrigemTipo", l."documentoOrigemId"
         FROM "Fatura" f JOIN "Lancamento" l ON l.id = f."lancamentoId" WHERE f.id = $1`,
      [antes[0].id],
    );
    return r.rows[0] as { id: string; numero: string; documentoOrigemTipo: string; documentoOrigemId: string };
  });
  expect(depois?.documentoOrigemTipo, 'a factura aponta para o lançamento da sessão').toBe('SessaoPOS');
  expect(depois.documentoOrigemId).toBe(sessaoPOS.id);

  // O detalhe do caixa e o da factura mostram-no.
  await admin.goto(`/caixa/${caixa!.id}`);
  const seccao = admin.getByTestId('integracao-sessoes-pos');
  await expect(seccao).toBeVisible({ timeout: 30_000 });
  await expect(seccao.getByRole('link', { name: `Lançamento ${depois.numero}` })).toBeVisible();
  await admin.goto(`/faturacao/${antes[0].id}`);
  await expect(admin.getByRole('link', { name: /Lançamento de integração da sessão POS/ })).toBeVisible({
    timeout: 30_000,
  });

  // 4. Repor «Imediata».
  await escolherModo(admin, /Imediata/);
  expect(await modoDoDemo()).toBe('IMEDIATA');
});
