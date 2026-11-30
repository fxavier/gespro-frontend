/**
 * E2E (spec 26, nó 1.13-v): página /definicoes/modulos — ligar e desligar módulos por tenant.
 *
 * ORÁCULO — escrito pelo verificador do nó 1.13-v antes da implementação (nó 1.8).
 * Um agente de implementação que altere este ficheiro é BLOCKER.
 *
 * Contrato fixado (nó 1.8 ainda não implementado — RED esperado):
 *   - Rota `/definicoes/modulos`, guardada por `core_tenancy:modulos:configurar` (ADMIN).
 *     A entry `/definicoes/modulos` → `core_tenancy:modulos:configurar` deve ser
 *     acrescentada a PERMISSAO_POR_ROTA em `src/lib/permissoes-rotas.ts`.
 *   - PageHeader com título «Módulos».
 *   - Uma linha por módulo (os 15 do catálogo), cada com `data-modulo="<CODIGO>"`,
 *     StatusBadge do estado (Activo / Desligado / Leitura / Indisponível) e acção
 *     «Desligar» (ACTIVO) ou «Ligar» (DESLIGADO). NUCLEO nunca tem acção.
 *   - Desligar pede confirmação num AlertDialog com texto a descrever o que deixa
 *     de aparecer e «Nada é apagado»; botão de confirmação com rótulo exacto «Desligar».
 *   - Recusas mostradas por toast de erro (data-type="error") com a mensagem de
 *     recusa, incluindo os nomes dos módulos dependentes (ex.: «Vendas e POS»).
 *   - Server Action `configurarModulo({ codigo, ligado })` em
 *     `src/server/actions/modulos.actions.ts`.
 *
 * Casos:
 *   01 — /definicoes/modulos lista as 15 linhas; TRANSPORTE Activo; NUCLEO sem acção.
 *   02 — Desligar TRANSPORTE → badge Desligado; barra lateral esconde o grupo
 *        «Transporte & Logística»; /transporte mostra data-testid="modulo-nao-activo";
 *        /transporte/veiculos/novo (escrita) também mostra modulo-nao-activo.
 *   03 — Ligar TRANSPORTE → badge Activo; grupo volta à barra lateral; /transporte responde.
 *   04 — Desligar INVENTARIO com VENDAS_POS ligado → toast de erro com «Vendas e POS»;
 *        estado de INVENTARIO não muda (continua Activo).
 *   05 — gestor@demo.mz (sem core_tenancy:modulos:configurar) → «Sem permissão»;
 *        nenhuma linha de módulo renderiza.
 *
 * afterAll: restaura TRANSPORTE e INVENTARIO para ligado no tenant demo via SQL directo.
 * Se o afterAll correr sem erros, nada fica modificado no tenant demo.
 *
 * Correr (precisa de pnpm dev + docker compose up -d):
 *   cd apps/erp
 *   npx playwright test e2e/69-modulos.spec.ts --project=e2e
 * Depois: git checkout -- playwright/.auth/admin.json
 */

import { test, expect, type Page } from '@playwright/test';
import { USERS, preencherLogin } from './helpers/auth';
import { comBaseDados } from './helpers/db';

// Os 15 módulos do catálogo (ADR-0051 / lib/modulos.ts).
const TODOS_OS_MODULOS = [
  'NUCLEO', 'FATURACAO', 'INVENTARIO', 'ATIVOS', 'CAIXA', 'VENDAS_POS',
  'COMPRAS', 'SERVICOS', 'TESOURARIA', 'RH', 'PROJETOS', 'PRODUCAO',
  'TRANSPORTE', 'TICKETS', 'ANALYTICS',
] as const;

// ── locadores reutilizáveis ────────────────────────────────────────────────────

function principal(page: Page) {
  return page.locator('#main-content');
}

function navegacaoPrincipal(page: Page) {
  return page.getByRole('navigation', { name: 'Navegação principal' });
}

// ── cleanup de base ───────────────────────────────────────────────────────────

/** ID do tenant demo — falha com STOP se não existir. */
async function tenantDemoId(): Promise<string> {
  return comBaseDados(async (c) => {
    const r = await c.query<{ id: string }>(
      `SELECT id FROM "Tenant" WHERE slug = 'demo' LIMIT 1`,
    );
    if (!r.rows[0]) throw new Error('STOP: tenant demo não encontrado');
    return r.rows[0].id;
  });
}

// =============================================================================

test.describe('69-modulos — /definicoes/modulos', () => {
  test.describe.configure({ mode: 'serial' });

  /**
   * Restaura TRANSPORTE (caso 2 desliga, caso 3 liga de volta; se caso 3 falhar
   * — fase RED — este afterAll garante o restauro) e INVENTARIO (precaução
   * idempotente; caso 4 é uma tentativa recusada). UPDATE sem linhas não é erro.
   */
  test.afterAll(async () => {
    const tenantId = await tenantDemoId();
    await comBaseDados(async (c) => {
      await c.query(
        `UPDATE "ModuloTenant"
         SET ligado = true, "updatedAt" = NOW()
         WHERE "tenantId" = $1 AND modulo IN ('TRANSPORTE', 'INVENTARIO')`,
        [tenantId],
      );
    });
  });

  // ── Caso 1 ────────────────────────────────────────────────────────────────

  test('01 — /definicoes/modulos lista os 15 módulos; TRANSPORTE Activo; NUCLEO sem acção', async ({ page }) => {
    test.setTimeout(60_000);

    await page.goto('/definicoes/modulos');
    await page.waitForLoadState('domcontentloaded');

    // Título da página (PageHeader)
    await expect(
      principal(page).getByRole('heading', { name: /^módulos$/i }),
    ).toBeVisible({ timeout: 20_000 });

    // Uma linha por módulo identificada por data-modulo
    for (const codigo of TODOS_OS_MODULOS) {
      await expect(
        page.locator(`[data-modulo="${codigo}"]`),
        `linha do módulo ${codigo}`,
      ).toBeVisible({ timeout: 15_000 });
    }

    // TRANSPORTE: badge «Activo» + botão «Desligar»
    const linhaTrans = page.locator('[data-modulo="TRANSPORTE"]');
    await expect(linhaTrans.getByText(/activo/i), 'TRANSPORTE badge Activo').toBeVisible();
    await expect(
      linhaTrans.getByRole('button', { name: /desligar/i }),
      'TRANSPORTE botão Desligar',
    ).toBeVisible();

    // NUCLEO: sem qualquer botão de acção (nunca pode ser desligado)
    const linhaNucleo = page.locator('[data-modulo="NUCLEO"]');
    await expect(
      linhaNucleo.getByRole('button', { name: /(desligar|ligar)/i }),
      'NUCLEO sem botão de acção',
    ).toHaveCount(0);
  });

  // ── Caso 2 ────────────────────────────────────────────────────────────────

  test('02 — desligar TRANSPORTE; badge Desligado; barra lateral esconde grupo; /transporte mostra modulo-nao-activo; escrita bloqueada', async ({ page }) => {
    test.setTimeout(90_000);

    await page.goto('/definicoes/modulos');
    await page.waitForLoadState('domcontentloaded');

    const linhaTrans = page.locator('[data-modulo="TRANSPORTE"]');
    await linhaTrans.getByRole('button', { name: /desligar/i }).click();

    // AlertDialog: «Nada é apagado» + botão de confirmação com texto exacto «Desligar»
    const dialogo = page.getByRole('alertdialog');
    await expect(dialogo).toBeVisible({ timeout: 10_000 });
    await expect(
      dialogo.getByText(/nada é apagado/i),
      'AlertDialog menciona «Nada é apagado»',
    ).toBeVisible();
    await dialogo.getByRole('button', { name: /^desligar$/i }).click();
    await expect(dialogo).toBeHidden({ timeout: 15_000 });

    // Badge passa a «Desligado»; botão passa a «Ligar»
    await expect(linhaTrans.getByText(/desligado/i), 'badge Desligado').toBeVisible({ timeout: 10_000 });
    await expect(
      linhaTrans.getByRole('button', { name: /^ligar$/i }),
      'botão Ligar aparece',
    ).toBeVisible();

    // Barra lateral: após revalidação do layout, o grupo «Transporte & Logística»
    // desaparece (todos os filhos ficam sem permissão efectiva: transporte:ver
    // deixa de estar nas permissoesDoPedido() com TRANSPORTE DESLIGADO).
    // Recarregar força novo render com permissões actualizadas.
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    const nav = navegacaoPrincipal(page);
    await expect(nav, 'navegação principal presente').toBeVisible({ timeout: 15_000 });
    await expect(
      nav.getByRole('button', { name: /transporte/i }),
      'grupo «Transporte & Logística» ausente da barra lateral',
    ).toHaveCount(0);
    await expect(
      nav.getByRole('link', { name: /viaturas/i }),
      'link «Viaturas» ausente',
    ).toHaveCount(0);

    // /transporte mostra ModuloNaoActivo (data-testid="modulo-nao-activo")
    // O layout /transporte/layout.tsx chama exigirPermissaoPagina('/transporte');
    // com TRANSPORTE DESLIGADO devolve <ModuloNaoActivo> em vez de children.
    await page.goto('/transporte');
    await page.waitForLoadState('domcontentloaded');
    await expect(
      page.locator('[data-testid="modulo-nao-activo"]'),
      '/transporte mostra modulo-nao-activo',
    ).toBeVisible({ timeout: 10_000 });

    // Escrita bloqueada: /transporte/veiculos/novo também mostra modulo-nao-activo.
    // O layout bloqueia TODA a árvore /transporte/**, incluindo rotas de criação,
    // antes do formulário renderizar (ADR-0051 §4).
    await page.goto('/transporte/veiculos/novo');
    await page.waitForLoadState('domcontentloaded');
    await expect(
      page.locator('[data-testid="modulo-nao-activo"]'),
      '/transporte/veiculos/novo mostra modulo-nao-activo (criação bloqueada)',
    ).toBeVisible({ timeout: 10_000 });
  });

  // ── Caso 3 ────────────────────────────────────────────────────────────────

  test('03 — ligar TRANSPORTE; badge Activo; barra lateral restaurada; /transporte responde', async ({ page }) => {
    test.setTimeout(90_000);

    await page.goto('/definicoes/modulos');
    await page.waitForLoadState('domcontentloaded');

    const linhaTrans = page.locator('[data-modulo="TRANSPORTE"]');
    // Pré-condição: estado do caso 2 — badge «Desligado», botão «Ligar»
    await expect(
      linhaTrans.getByRole('button', { name: /^ligar$/i }),
      'botão Ligar presente (pré-condição)',
    ).toBeVisible({ timeout: 10_000 });
    await linhaTrans.getByRole('button', { name: /^ligar$/i }).click();

    // Badge volta a «Activo»; botão passa a «Desligar»
    await expect(linhaTrans.getByText(/activo/i), 'badge volta a Activo').toBeVisible({ timeout: 10_000 });
    await expect(
      linhaTrans.getByRole('button', { name: /desligar/i }),
      'botão Desligar aparece',
    ).toBeVisible();

    // Barra lateral: grupo «Transporte & Logística» volta a aparecer
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    const nav = navegacaoPrincipal(page);
    await expect(nav, 'navegação principal presente').toBeVisible({ timeout: 15_000 });
    await expect(
      nav.getByRole('button', { name: /transporte/i }),
      'grupo «Transporte & Logística» volta à barra lateral',
    ).toBeVisible({ timeout: 10_000 });

    // /transporte já não mostra modulo-nao-activo
    await page.goto('/transporte');
    await page.waitForLoadState('domcontentloaded');
    await expect(
      page.locator('[data-testid="modulo-nao-activo"]'),
      '/transporte sem modulo-nao-activo',
    ).toHaveCount(0, { timeout: 10_000 });
  });

  // ── Caso 4 ────────────────────────────────────────────────────────────────

  test('04 — desligar INVENTARIO com VENDAS_POS activo → toast de recusa «Vendas e POS»; estado não muda', async ({ page }) => {
    test.setTimeout(60_000);

    await page.goto('/definicoes/modulos');
    await page.waitForLoadState('domcontentloaded');

    // INVENTARIO tem botão «Desligar» (seed: ACTIVO, VENDAS_POS também ACTIVO)
    const linhaInv = page.locator('[data-modulo="INVENTARIO"]');
    await expect(
      linhaInv.getByRole('button', { name: /desligar/i }),
      'INVENTARIO botão Desligar presente',
    ).toBeVisible({ timeout: 15_000 });
    await linhaInv.getByRole('button', { name: /desligar/i }).click();

    // O utilizador confirma no AlertDialog
    const dialogo = page.getByRole('alertdialog');
    await expect(dialogo).toBeVisible({ timeout: 10_000 });
    await dialogo.getByRole('button', { name: /^desligar$/i }).click();
    await expect(dialogo).toBeHidden({ timeout: 15_000 });

    // A Server Action devolve MODULO_COM_DEPENDENTES; a página mostra toast de erro
    // com os nomes dos módulos dependentes activos, incluindo «Vendas e POS»
    // (nome do VENDAS_POS no catálogo src/lib/modulos.ts).
    const toast = page.locator('[data-sonner-toast][data-type="error"]');
    await expect(toast.first(), 'toast de erro visível').toBeVisible({ timeout: 10_000 });
    await expect(toast.first(), 'toast menciona «Vendas e POS»').toContainText(/vendas e pos/i);

    // Estado de INVENTARIO não mudou — badge continua «Activo»
    await expect(linhaInv.getByText(/activo/i), 'INVENTARIO continua Activo').toBeVisible();
  });

  // ── Caso 5 ────────────────────────────────────────────────────────────────

  test('05 — gestor@demo.mz (sem core_tenancy:modulos:configurar) vê «Sem permissão»', async ({ browser }) => {
    test.setTimeout(120_000);

    // Contexto limpo para gestor — não partilha a sessão admin do projecto e2e
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    try {
      await page.goto('/auth/login');
      await preencherLogin(page, USERS.gestor);
      await page.waitForURL(/\/(dashboard|$)/, { timeout: 60_000 });

      await page.goto('/definicoes/modulos');
      await page.waitForLoadState('domcontentloaded');

      // A guarda exigirPermissaoPagina('/definicoes/modulos') devolve <SemPermissao>
      // (data-testid="sem-permissao") porque GESTOR não tem core_tenancy:modulos:configurar.
      await expect(
        page.locator('[data-testid="sem-permissao"]'),
        'componente SemPermissao visível para gestor',
      ).toBeVisible({ timeout: 20_000 });

      // A listagem de módulos não renderiza
      await expect(
        page.locator('[data-modulo]'),
        'nenhuma linha de módulo visível para gestor',
      ).toHaveCount(0);
    } finally {
      await ctx.close();
    }
  });
});
