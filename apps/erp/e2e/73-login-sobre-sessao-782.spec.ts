/**
 * E2E (#782): entrar como outra pessoa num browser que já tem sessão fica com a sessão NOVA.
 *
 * O defeito, lido no trace do CI (run 48072748433): o contexto trazia a sessão do ADMIN
 * (`authjs.session-token.0/.1/.2`, do `storageState`) e fazia login como OPERADOR em `/auth/login`.
 * Ordem observada:
 *   1. no mount do ecrã, o `SessionProvider` global dispara `GET /api/auth/session` (dois em dev,
 *      pelo StrictMode), com os cookies do ADMIN;
 *   2. o `POST` do login (Server Action) responde com os cookies do OPERADOR — `.0`, `.1` — e apaga
 *      o `.2` (o token do operador é mais curto);
 *   3. as respostas dos GETs do passo 1 chegam DEPOIS; o Auth.js reemite o cookie em cada
 *      `GET /api/auth/session` (sessão deslizante), e os três pedaços do ADMIN ficam por cima.
 * Resultado: `/api/auth/session` devolve o ADMIN depois de o OPERADOR ter entrado.
 *
 * Determinismo: localmente os GETs do passo 1 respondem antes de alguém escrever no formulário, e a
 * corrida só aparecia no CI. O teste fixa a ORDEM do trace sem alterar conteúdo nenhum: cada
 * `GET /api/auth/session` feito enquanto se está no `/auth/login` vai ao servidor LOGO (com os
 * cookies que o browser mandou — os do ADMIN), mas a resposta só é entregue ao browser quando o
 * formulário, depois do `POST`, pede o documento seguinte (`window.location.assign`). Esse pedido
 * de documento fica retido até as respostas atrasadas estarem entregues, para a página do login não
 * ser descarregada a meio (o que cancelaria os GETs e esconderia o defeito). O pedido ao servidor
 * sai pelo `fetch` do Node e não pelo do Playwright: o `Set-Cookie` só pode chegar ao browser no
 * `fulfill`, nunca antes.
 *
 * Sem a correcção, a falha é na identidade (a sessão devolve o id do ADMIN e as permissões dele).
 * Com ela, em `/auth/*` o provider arranca com `session={null}` e não há GET nenhum para atrasar.
 *
 * Não deixa nada na base: só abre sessões (e o `primeiroAcessoEm` do operador, que o seed já tem).
 */

import { test, expect } from '@playwright/test';
import { USERS, lerSessaoIsolada, preencherLogin } from './helpers/auth';
import { comBaseDados } from './helpers/db';
import { esperarHidratada, esperarPaginaPronta } from './helpers/pagina-pronta';

// O projecto `e2e` já traz a sessão do ADMIN (`playwright/.auth/admin.json`) — é esse o ponto de partida.

const PEDACO_SESSAO = /session-token\.\d+$/;

/** Nomes dos pedaços do token que um conjunto de `Set-Cookie` APAGA (Max-Age=0 ou data passada). */
function pedacosApagados(setCookies: string[]): string[] {
  return setCookies
    .filter((c) => /;\s*max-age=0(\s*;|$)/i.test(c) || /;\s*expires=[^;]*1970/i.test(c))
    .map((c) => c.slice(0, c.indexOf('=')).trim())
    .filter((nome) => PEDACO_SESSAO.test(nome));
}

test('login como OPERADOR sobre a sessão do ADMIN fica com a sessão do OPERADOR (#782)', async ({ page }) => {
  test.setTimeout(120_000);

  const operadorId = await comBaseDados(async (c) => {
    const r = await c.query<{ id: string }>(`SELECT id FROM "User" WHERE lower(email) = lower($1)`, [
      USERS.operador.email,
    ]);
    return r.rows[0]?.id;
  });
  expect(operadorId, 'operador do seed').toBeTruthy();

  // Ponto de partida: a sessão é mesmo do ADMIN (senão o teste não prova nada).
  const antes = (await (await page.request.get('/api/auth/session')).json()) as {
    user?: { id?: string; permissions?: string[] };
  } | null;
  expect(antes?.user?.permissions, 'o contexto devia trazer a sessão do ADMIN').toContain('admin:ver_auditoria');

  // ---- GETs da sessão no /auth/login: pedidos já, respostas retidas ----
  let soltoJa = false;
  let soltar!: () => void;
  const solto = new Promise<void>((r) => (soltar = r));
  const libertar = () => {
    soltoJa = true;
    soltar();
  };
  const entregas: Promise<void>[] = [];
  let retidos = 0;
  await page.route('**/api/auth/session', async (route) => {
    if (soltoJa || route.request().method() !== 'GET') return route.continue().catch(() => {});
    retidos++;
    let entregue!: () => void;
    entregas.push(new Promise<void>((r) => (entregue = r)));
    try {
      const cabecalhos = await route.request().allHeaders();
      // Já, com os cookies do browser (os do ADMIN): é o servidor que reemite o cookie.
      const pedido = fetch(route.request().url(), { headers: cabecalhos, redirect: 'manual' });
      // Tecto: se o login nunca navegar, o teste falha no `waitForURL`, não aqui.
      await Promise.race([solto, new Promise((r) => setTimeout(r, 60_000))]);
      const res = await pedido;
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => (headers[k] = v));
      const setCookie = res.headers.getSetCookie();
      if (setCookie.length) headers['set-cookie'] = setCookie.join('\n');
      await route.fulfill({ status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) }).catch(() => {});
    } finally {
      entregue();
    }
  });

  await page.goto('/auth/login');
  // Hidratação antes de escrever; a rede não fica quieta, por construção (os GETs retidos).
  await esperarHidratada(page);

  // ---- O documento a seguir ao login só sai depois de as respostas atrasadas chegarem ----
  await page.route('**/*', async (route) => {
    // Só a navegação do frame principal (o `window.location.assign` do formulário).
    const req = route.request();
    if (!req.isNavigationRequest() || req.frame() !== page.mainFrame()) return route.fallback();
    libertar();
    await Promise.all(entregas);
    return route.fallback();
  });

  const respostaLogin = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      new URL(r.url()).pathname === '/auth/login' &&
      'next-action' in r.request().headers(),
    { timeout: 60_000 },
  );
  await preencherLogin(page, USERS.operador);
  const setCookieLogin = (await (await respostaLogin).headersArray())
    .filter((h) => h.name.toLowerCase() === 'set-cookie')
    .map((h) => h.value);

  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
  libertar(); // se a navegação não passou pelo route (não devia), não deixa nada retido
  await Promise.all(entregas);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await esperarPaginaPronta(page);
  test.info().annotations.push({ type: 'GETs de sessão retidos no /auth/login', description: String(retidos) });

  // ---- De quem é a sessão que ficou ----
  // Isolado: o `page.request` partilha o jar com a página, e um GET em paralelo com o do dashboard
  // entrelaça os pedaços reemitidos do cookie e apaga a sessão (#853). Lê sem escrever no jar — e
  // o jar que se inspecciona a seguir é exactamente o que o browser ficou depois do login.
  const sessao = await lerSessaoIsolada(page);
  expect(sessao?.user?.id, 'depois do login como OPERADOR, a sessão é de outra pessoa').toBe(operadorId);
  expect(sessao?.user?.permissions ?? [], 'a sessão traz as permissões do ADMIN').not.toContain('admin:ver_auditoria');

  // E nenhum pedaço do token que o login apagou voltou ao jar (era o `.2` do ADMIN no trace).
  const apagados = pedacosApagados(setCookieLogin);
  const noJar = (await page.context().cookies()).map((c) => c.name).filter((n) => PEDACO_SESSAO.test(n));
  for (const nome of apagados) {
    expect(noJar, `o pedaço ${nome}, apagado pelo login, voltou ao jar`).not.toContain(nome);
  }
});
