/**
 * E2E: primeiro acesso com palavra-passe atribuída (ADR-0030).
 *
 * Cobre o ciclo inteiro contra um Keycloak REAL: o administrador cria com
 * palavra-passe, a pessoa entra com a provisória, é obrigada a mudá-la, e a
 * provisória deixa de servir. É o caminho que o ADR-0029 §5 deixava trancado
 * — acertar a palavra-passe e receber «conta por activar», sem saída.
 *
 * CUSTO: cada execução deixa dois utilizadores no tenant demo (um por modo de
 * acesso). Não há apagamento de utilizadores no produto — desactivar é o que
 * existe —, e apagar só a identidade no Keycloak deixaria a linha local órfã.
 * Os endereços levam o prefixo `e2e.` para serem reconhecíveis.
 */

import { test, expect } from '@playwright/test';
import { esperarPaginaPronta } from './helpers/pagina-pronta';

/** O alerta do formulário — o Next tem um `role=alert` próprio para anunciar rotas. */
const alerta = 'form [role=alert]';

async function criarUtilizador(
  page: import('@playwright/test').Page,
  opcoes: { nome: string; email: string; comPalavraPasse: boolean },
) {
  await page.goto('/core-tenancy/utilizadores/novo');
  await expect(page.getByRole('heading', { name: 'Novo Utilizador' })).toBeVisible({
    timeout: 30_000,
  });
  // Escrever antes da hidratação muda o DOM e não o estado do React; e até lá pode haver duas
  // cópias do formulário no DOM, que o modo estrito do getByLabel acusa (#763).
  await esperarPaginaPronta(page);
  await page.getByLabel('Nome Completo').fill(opcoes.nome);
  await page.getByLabel('Email Corporativo').fill(opcoes.email);
  if (opcoes.comPalavraPasse) await page.getByText('Definir palavra-passe agora').click();
  await page.locator('button[role="checkbox"]').last().click(); // um papel qualquer
  await page.getByRole('button', { name: /Criar Utilizador/ }).click();
}

test('palavra-passe atribuída: entra, é obrigado a mudar, e a provisória morre', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const email = `e2e.primeiro-acesso.${Date.now()}@demo.mz`;
  const nova = 'UmaNovaSegura-2026';

  await criarUtilizador(page, { nome: 'E2E Primeiro Acesso', email, comPalavraPasse: true });

  await expect(page.getByRole('heading', { name: 'Utilizador criado' })).toBeVisible({
    timeout: 30_000,
  });
  const provisoria = (await page.locator('dd.font-mono.text-lg').innerText()).trim();
  expect(provisoria).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);

  // Entrar com a provisória leva ao ecrã de mudança, não a um beco sem saída.
  await page.context().clearCookies();
  await page.goto('/auth/login');
  await page.locator('#identificador').fill(email);
  await page.locator('#palavraPasse').fill(provisoria);
  await page.locator('button[type=submit]').click();

  await page.waitForURL(/\/auth\/mudar-palavra-passe/, { timeout: 60_000 });
  await expect(page.locator('#identificador')).toHaveValue(email);

  // A palavra-passe actual é revalidada no Keycloak — enganá-la não passa.
  // A recusa é a mensagem uniforme do #738 (errada = desactivada), não o limite.
  await page.locator('#actual').fill('errada-de-proposito');
  await page.locator('#nova').fill(nova);
  await page.locator('#confirmacao').fill(nova);
  await page.locator('button[type=submit]').click();
  await expect(page.locator(alerta)).toContainText(
    'E-mail ou palavra-passe provisória incorrectos.',
    { timeout: 30_000 },
  );
  await expect(page.locator(alerta)).not.toContainText(/Demasiadas tentativas/i);
  await expect(page).toHaveURL(/\/auth\/mudar-palavra-passe/);

  // Com a certa: muda, e entra sem ter de a escrever outra vez. Uma falha
  // marca o par IP+conta (#738), mas o balde da conta está longe de cheio:
  // o par sozinho não trava.
  await page.locator('#actual').fill(provisoria);
  await page.locator('#nova').fill(nova);
  await page.locator('#confirmacao').fill(nova);
  await page.locator('button[type=submit]').click();
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });

  // A provisória deixou de servir.
  await page.context().clearCookies();
  await page.goto('/auth/login');
  await page.locator('#identificador').fill(email);
  await page.locator('#palavraPasse').fill(provisoria);
  await page.locator('button[type=submit]').click();
  await expect(page.locator(alerta)).toContainText(/incorrect/i, { timeout: 30_000 });
});

test('convite por e-mail continua a ser o caminho por omissão', async ({ page }) => {
  test.setTimeout(180_000);
  const email = `e2e.convite.${Date.now()}@demo.mz`;

  await criarUtilizador(page, { nome: 'E2E Convite', email, comPalavraPasse: false });

  // Sem palavra-passe para mostrar: volta directamente à listagem.
  await page.waitForURL(/\/core-tenancy\/utilizadores$/, { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Utilizador criado' })).toHaveCount(0);

  // #800: repor a palavra-passe envia ao PRÓPRIO a ligação UPDATE_PASSWORD e não mostra
  // palavra-passe nenhuma a quem repõe (com a temporária na mão, um par entrava como o outro).
  //
  // O sub-cenário do #185 (entrar com a provisória de um convite por concluir → o login diz que
  // falta o convite) saiu daqui: dependia da provisória que a reposição devolvia, e já não há
  // caminho na UI para pôr uma palavra-passe conhecida numa conta convidada. Continua provado nos
  // unitários `convite-provisoria-185` (login e mudar-palavra-passe) e `direct-grant-convite-185`.
  await page.getByRole('row', { name: new RegExp(email) }).click();
  await page.waitForURL(/\/core-tenancy\/utilizadores\/[a-z0-9]+$/, { timeout: 60_000 });
  await page.getByRole('button', { name: /Repor palavra-passe/ }).click();
  const dialogo = page.getByRole('alertdialog');
  await expect(dialogo).toBeVisible();
  await expect(dialogo).toContainText(/ligação/i);
  await dialogo.getByRole('button', { name: 'Enviar ligação' }).click();

  // O CI não tem SMTP no Keycloak (ci.yml): aí o envio falha e o produto diz-o
  // (ENVIO_REPOSICAO_FALHOU). Com SMTP (Mailpit, perfil `full`) sai o sucesso. Ambos servem —
  // o que não pode acontecer, em nenhum dos dois, é aparecer uma palavra-passe.
  // Âmbito no toast: a descrição do diálogo também fala na «ligação» e fica no DOM durante a
  // animação de fecho.
  const toast = page.locator('[data-sonner-toast]');
  const sucesso = toast.filter({ hasText: /Enviámos a E2E Convite a ligação/ });
  const falhaEnvio = toast.filter({ hasText: /Não foi possível enviar o e-mail de reposição/ });
  await expect(sucesso.or(falhaEnvio).first()).toBeVisible({ timeout: 30_000 });

  await expect(page.getByRole('heading', { name: 'Palavra-passe reposta' })).toHaveCount(0);
  await expect(page.locator('.font-mono.text-lg')).toHaveCount(0);
  // Formato das provisórias (`gerarPalavraPasseInicial`): três grupos de quatro, isolados.
  const texto = await page.locator('body').innerText();
  expect(texto).not.toMatch(/(?<![\w-])[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}(?![\w-])/);
});
