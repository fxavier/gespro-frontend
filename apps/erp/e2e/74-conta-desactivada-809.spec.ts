/**
 * E2E (#809): «conta desactivada» só sai a quem já sabe a palavra-passe.
 *
 * O `/auth/login` mostra «Esta conta está desactivada…» quando o direct grant do Keycloak responde
 * `Account disabled` (`motivoDaRecusa` em `src/server/auth/direct-grant.ts`). Isso só é seguro
 * porque o Keycloak 26.7 valida a palavra-passe ANTES de dizer que a conta está desactivada: com a
 * palavra-passe errada, uma conta desactivada responde `Invalid user credentials`, tal como uma
 * conta que não existe (adenda #809 ao ADR-0029). Uma actualização do Keycloak que passasse a
 * dizer `Account disabled` antes de verificar a palavra-passe deixava qualquer anónimo enumerar,
 * pelo nosso ecrã de login, as contas desactivadas — sem erro nenhum noutro lado. Este teste
 * tranca o comportamento ponta a ponta, contra o Keycloak REAL do CI:
 *
 *   1. desactivada + palavra-passe ERRADA → o alerta é EXACTAMENTE o de um e-mail inexistente com
 *      palavra-passe errada (e é a mensagem das credenciais), e nunca o texto «desactivada»;
 *   2. desactivada + palavra-passe CERTA → o alerta é o «desactivada».
 *
 * Dados: uma identidade descartável no realm `gespro` (e-mail único por corrida, sem `User` local),
 * desactivada pela Admin API (`PUT /admin/realms/gespro/users/{id}` com `enabled: false`) e apagada
 * no `afterAll`. Nunca um utilizador demo — outras specs entram com eles. Não escreve na base.
 *
 * Limites: o login do ERP conta falhas por IP (adenda #738: 10 / 15 min) — esta spec gasta três
 * (inexistente, desactivada-errada, desactivada-certa). A afirmação de que o texto de referência é
 * a mensagem das credenciais impede que um 429 nas duas tentativas do caso 1 passe por igualdade.
 * O realm tem `quickLoginCheckMilliSeconds: 1000`: duas falhas da mesma conta em menos de 1 s
 * trancam-na e a recusa passa a `Invalid user credentials` — por isso o caso 2 espera esse
 * intervalo depois da falha do caso 1 (sem isso o caso 2 ficava vermelho por acaso, nunca verde).
 *
 * Correr: npx playwright test e2e/74-conta-desactivada-809.spec.ts --project=e2e
 * Depois: git checkout -- apps/erp/playwright/.auth/admin.json
 *
 * Escrito pelo verificador do #809; um agente de implementação que o altere é BLOCKER.
 */

import { test, expect, type Page } from '@playwright/test';
import {
  KEYCLOAK_BASE,
  apagarIdentidadeKeycloak,
  criarIdentidadeSemUserLocal,
  expectErroLogin,
  keycloakAdminToken,
  preencherLogin,
} from './helpers/auth';

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial' });

const MENSAGEM_CREDENCIAIS = 'E-mail ou palavra-passe incorrectos.';
const MENSAGEM_DESACTIVADA = 'Esta conta está desactivada. Contacte o administrador da sua empresa.';

const SUFIXO = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const EMAIL_DESACTIVADA = `desactivada-809-${SUFIXO}@teste-e2e.mz`;
const EMAIL_INEXISTENTE = `inexistente-809-${SUFIXO}@teste-e2e.mz`;
const PALAVRA_CERTA = 'segredo-desactivada-809';
const PALAVRA_ERRADA = 'nao-e-esta-809';

let idIdentidade: string | undefined;
let ultimaFalhaDaConta = 0;

async function textoDoAlerta(page: Page, email: string, password: string): Promise<string> {
  await page.goto('/auth/login');
  await preencherLogin(page, { email, password });
  await expectErroLogin(page);
  // Continua no ecrã de login: a recusa não abriu sessão.
  expect(new URL(page.url()).pathname).toBe('/auth/login');
  return (await page.locator('form [role=alert]').first().innerText()).trim();
}

test.beforeAll(async () => {
  idIdentidade = await criarIdentidadeSemUserLocal(EMAIL_DESACTIVADA, PALAVRA_CERTA);
  const token = await keycloakAdminToken();
  const url = `${KEYCLOAK_BASE}/admin/realms/gespro/users/${idIdentidade}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: false }),
  });
  expect(res.status, 'desactivar a identidade pela Admin API').toBe(204);
  const lida = (await (await fetch(url, { headers: { Authorization: `Bearer ${token}` } })).json()) as {
    enabled: boolean;
  };
  expect(lida.enabled, 'a identidade ficou desactivada no realm').toBe(false);
});

test.afterAll(async () => {
  if (idIdentidade) await apagarIdentidadeKeycloak(idIdentidade);
});

test('desactivada + palavra-passe errada: a mesma recusa que um e-mail inexistente (#809)', async ({
  page,
}) => {
  const referencia = await textoDoAlerta(page, EMAIL_INEXISTENTE, PALAVRA_ERRADA);
  // A referência é mesmo a das credenciais — não um 429 nem «indisponível» que igualasse os dois.
  expect(referencia).toBe(MENSAGEM_CREDENCIAIS);

  const desactivada = await textoDoAlerta(page, EMAIL_DESACTIVADA, PALAVRA_ERRADA);
  ultimaFalhaDaConta = Date.now();

  expect(desactivada, 'uma conta desactivada não se distingue sem a palavra-passe').toBe(referencia);
  expect(desactivada).not.toContain('desactivada');
});

test('desactivada + palavra-passe certa: «Esta conta está desactivada» (#809)', async ({ page }) => {
  // Fora da janela de «login rápido» do realm (1 s) desde a falha do caso anterior.
  const espera = ultimaFalhaDaConta + 1_500 - Date.now();
  if (espera > 0) await page.waitForTimeout(espera);

  const texto = await textoDoAlerta(page, EMAIL_DESACTIVADA, PALAVRA_CERTA);
  expect(texto).toBe(MENSAGEM_DESACTIVADA);
});
