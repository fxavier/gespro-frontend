/**
 * E2E — issue #717 (SEC-02): pedido RSC forjado não contorna a guarda de página.
 *
 * ORÁCULO — escrito pelo VERIFICADOR distinto. Um agente de implementação que altere este
 * ficheiro é BLOCKER.
 *
 * O ataque: um pedido com `RSC: 1` e um `Next-Router-State-Tree` que declara presentes o layout
 * do dashboard e o layout da rota faz o servidor renderizar só a página — a guarda do layout
 * (`exigirPermissaoPagina`) não corre. Critério da issue:
 *   01 — OPERADOR (sem `admin:ver_auditoria`) pede /core-tenancy/auditoria assim: o payload não
 *        traz linhas de AuditLog e traz o ecrã «Sem permissão».
 *   02 — o mesmo para /core-tenancy/utilizadores (sem `admin:ver_utilizadores`): nenhum e-mail
 *        de outro utilizador.
 *   03 — ADMIN com o módulo TICKETS DESLIGADO pede /tickets/lista assim: nenhum ticket no
 *        payload, e o ecrã «módulo não activo».
 *   04 — /stock (ceded0aa: `inventario:ver`, módulo INVENTARIO): o ADMIN com INVENTARIO DESLIGADO
 *        pede /stock/reposicao assim — sem a página, com «módulo não activo». O OPERADOR tem
 *        `inventario:ver` (rbac), por isso o caso de papel fica nos unitários.
 * Cada caso tem um CONTROLO positivo (o mesmo pedido forjado, por quem pode, traz os dados) —
 * sem ele, um payload vazio por outro motivo passaria por protecção.
 *
 * Medido pelo verificador (2026-12-08, `next start` sem o bloco «Guarda de página (#717)» do
 * proxy): 01, 02 e 03 vermelhos no payload RSC forjado — e mesmo um GET de documento normal do
 * OPERADOR a /core-tenancy/auditoria trazia 23 entityIds no payload embebido (a página renderiza em
 * paralelo com o layout que mostra «Sem permissão»). Por isso cada caso afirma também o HTML.
 *
 * Deixa o tenant `demo` como estava: o estado de TICKETS é reposto no afterAll (sempre).
 * Escreve no AuditLog (UPDATE de ModuloTenant) — o mesmo que o 69-modulos.
 *
 * Correr contra `next start` (ver CLAUDE.md): config temporário `{...base, webServer: undefined}`
 * e BASE_URL. Sessão por `loginAs` em cada teste (não depende do storageState).
 */
import { test, expect, type Page } from '@playwright/test';
import { USERS, lerSessaoIsolada, loginAs } from './helpers/auth';
import { comBaseDados } from './helpers/db';

/** Árvore de estado do router com o layout do dashboard e os da rota já presentes no cliente. */
function arvore(segmentos: string[]): string {
  let no: unknown = ['__PAGE__', {}];
  for (const s of [...segmentos].reverse()) no = [s, { children: no }];
  return encodeURIComponent(
    JSON.stringify(['', { children: ['(dashboard)', { children: no }] }]),
  );
}

/**
 * Pedido RSC forjado. A query `v=717` faz a chave da página divergir da da árvore, para o servidor
 * renderizar a página e só a página (os layouts declarados ficam por renderizar).
 */
async function pedirRsc(page: Page, caminho: string): Promise<string> {
  const segs = caminho.split('/').filter(Boolean);
  const res = await page.request.get(`${caminho}?v=717`, {
    headers: { RSC: '1', 'Next-Router-State-Tree': arvore(segs) },
  });
  expect(res.status(), `${caminho}: estado HTTP`).toBeLessThan(400);
  return res.text();
}

/** Pedido de documento normal (HTML + payload embebido) — a guarda do layout corre aqui. */
async function pedirHtml(page: Page, caminho: string): Promise<string> {
  const res = await page.request.get(caminho);
  return res.text();
}

/**
 * Sessão de quem? Afirma o e-mail pela própria app antes de qualquer pedido forjado: um payload
 * «do OPERADOR» que vem de outra sessão não prova nada.
 */
async function entrarComo(page: Page, user: { email: string; password: string }): Promise<void> {
  await loginAs(page, user);
  const esperado = await comBaseDados(async (c) => {
    const r = await c.query<{ id: string }>(`SELECT id FROM "User" WHERE lower(email) = lower($1)`, [user.email]);
    return r.rows[0]?.id;
  });
  // Isolado: um GET pelo `page.request` corria com o do dashboard e podia apagar a sessão (#853).
  const sessao = await lerSessaoIsolada(page);
  expect(sessao?.user?.id, `a sessão não é de ${user.email}`).toBe(esperado);
}

async function tenantDemoId(): Promise<string> {
  return comBaseDados(async (c) => {
    const r = await c.query<{ id: string }>(`SELECT id FROM "Tenant" WHERE slug = 'demo' LIMIT 1`);
    if (!r.rows[0]) throw new Error('STOP: tenant demo não encontrado');
    return r.rows[0].id;
  });
}

/** entityIds do AuditLog que a página mostra (as mais recentes), lidos na hora. */
async function entityIdsRecentes(tenantId: string): Promise<string[]> {
  return comBaseDados(async (c) => {
    const r = await c.query<{ entityId: string }>(
      `SELECT DISTINCT "entityId" FROM (
         SELECT "entityId" FROM "AuditLog" WHERE "tenantId" = $1 AND "entityId" IS NOT NULL
         ORDER BY "createdAt" DESC LIMIT 25) s`,
      [tenantId],
    );
    return r.rows.map((x) => x.entityId);
  });
}

async function numerosTickets(tenantId: string): Promise<string[]> {
  return comBaseDados(async (c) => {
    const r = await c.query<{ numero: string }>(
      `SELECT numero FROM "Ticket" WHERE "tenantId" = $1`,
      [tenantId],
    );
    return r.rows.map((x) => x.numero);
  });
}

/** Estado original das linhas de TICKETS e INVENTARIO (null = sem linha). */
let ticketsOriginal: boolean | null | undefined;
let inventarioOriginal: boolean | null | undefined;

async function definirModulo(tenantId: string, modulo: string, ligado: boolean): Promise<void> {
  await comBaseDados(async (c) => {
    const r = await c.query(
      `UPDATE "ModuloTenant" SET ligado = $3, "updatedAt" = NOW() WHERE "tenantId" = $1 AND modulo = $2`,
      [tenantId, modulo, ligado],
    );
    if (r.rowCount === 0) throw new Error(`STOP: sem linha ModuloTenant ${modulo} no tenant demo`);
  });
}

async function lerModulo(tenantId: string, modulo: string): Promise<boolean | null> {
  return comBaseDados(async (c) => {
    const r = await c.query<{ ligado: boolean }>(
      `SELECT ligado FROM "ModuloTenant" WHERE "tenantId" = $1 AND modulo = $2`,
      [tenantId, modulo],
    );
    return r.rows[0]?.ligado ?? null;
  });
}

const definirTickets = (tenantId: string, ligado: boolean) => definirModulo(tenantId, 'TICKETS', ligado);

/**
 * Contextos SEM sessão herdada. `browser.newContext()` herda o `storageState` do projecto `e2e`
 * (o admin.json do setup): no CI (PR #779) o contexto «do OPERADOR» manteve a sessão do ADMIN
 * depois do login (trace: `/api/auth/session` com o id do admin e 315 permissões antes e depois do
 * POST /auth/login) e o caso 01 «viu» o AuditLog por ser ADMIN, não por falha da guarda.
 */
const SEM_SESSAO = { storageState: { cookies: [], origins: [] } };
test.use(SEM_SESSAO);

test.describe('70 — #717 guarda de página no proxy contra pedidos RSC forjados', () => {
  test.describe.configure({ mode: 'serial' });
  let tenantId: string;

  test.beforeAll(async () => {
    tenantId = await tenantDemoId();
    ticketsOriginal = await lerModulo(tenantId, 'TICKETS');
    inventarioOriginal = await lerModulo(tenantId, 'INVENTARIO');
  });

  test.afterAll(async () => {
    if (typeof ticketsOriginal === 'boolean') await definirTickets(tenantId, ticketsOriginal);
    if (typeof inventarioOriginal === 'boolean') await definirModulo(tenantId, 'INVENTARIO', inventarioOriginal);
  });

  test('01 — OPERADOR não lê o AuditLog por RSC forjado (controlo: o ADMIN lê)', async ({ browser }) => {
    test.setTimeout(90_000);
    const ids = await entityIdsRecentes(tenantId);
    expect(ids.length, 'o tenant demo não tem AuditLog para provar nada').toBeGreaterThan(0);

    const ctxAdmin = await browser.newContext(SEM_SESSAO);
    const admin = await ctxAdmin.newPage();
    await entrarComo(admin, USERS.admin);
    const controlo = await pedirRsc(admin, '/core-tenancy/auditoria');
    expect(controlo).toContain('Registo de Auditoria');
    expect(ids.some((id) => controlo.includes(id)), 'controlo: o ADMIN devia ver entityIds do AuditLog').toBe(true);
    await ctxAdmin.close();

    const ctxOp = await browser.newContext(SEM_SESSAO);
    const op = await ctxOp.newPage();
    await entrarComo(op, USERS.operador);
    const payload = await pedirRsc(op, '/core-tenancy/auditoria');
    expect(ids.filter((id) => payload.includes(id)), 'entityIds do AuditLog no payload do OPERADOR').toEqual([]);
    expect(payload).not.toContain('Registo de Auditoria');
    expect(payload).toContain('sem-permissao');

    const html = await pedirHtml(op, '/core-tenancy/auditoria');
    expect(ids.filter((id) => html.includes(id)), 'entityIds do AuditLog no HTML do OPERADOR').toEqual([]);
    await ctxOp.close();
  });

  test('02 — OPERADOR não lê os utilizadores por RSC forjado (controlo: o ADMIN lê)', async ({ browser }) => {
    test.setTimeout(90_000);
    const outros = [USERS.admin.email, USERS.gestor.email, USERS.financeiro.email, USERS.leitura.email];

    const ctxAdmin = await browser.newContext(SEM_SESSAO);
    const admin = await ctxAdmin.newPage();
    await entrarComo(admin, USERS.admin);
    const controlo = await pedirRsc(admin, '/core-tenancy/utilizadores');
    expect(controlo, 'controlo: o ADMIN devia ver o e-mail do gestor').toContain(USERS.gestor.email);
    await ctxAdmin.close();

    const ctxOp = await browser.newContext(SEM_SESSAO);
    const op = await ctxOp.newPage();
    await entrarComo(op, USERS.operador);
    const payload = await pedirRsc(op, '/core-tenancy/utilizadores');
    expect(outros.filter((e) => payload.includes(e)), 'e-mails de outros utilizadores no payload').toEqual([]);
    expect(payload).toContain('sem-permissao');

    const html = await pedirHtml(op, '/core-tenancy/utilizadores');
    expect(outros.filter((e) => html.includes(e)), 'e-mails de outros utilizadores no HTML').toEqual([]);
    await ctxOp.close();
  });

  test('03 — módulo TICKETS DESLIGADO: o ADMIN não lê tickets por RSC forjado', async ({ browser }) => {
    test.setTimeout(90_000);
    test.skip(ticketsOriginal !== true, 'TICKETS tem de estar ligado no tenant demo para o controlo');
    const numeros = await numerosTickets(tenantId);
    expect(numeros.length, 'o tenant demo não tem tickets para provar nada').toBeGreaterThan(0);

    const ctx = await browser.newContext(SEM_SESSAO);
    const admin = await ctx.newPage();
    await entrarComo(admin, USERS.admin);

    const controlo = await pedirRsc(admin, '/tickets/lista');
    expect(numeros.some((n) => controlo.includes(n)), 'controlo: com TICKETS ligado, o payload traz tickets').toBe(true);

    await definirTickets(tenantId, false);
    try {
      const payload = await pedirRsc(admin, '/tickets/lista');
      expect(numeros.filter((n) => payload.includes(n)), 'tickets no payload com o módulo DESLIGADO').toEqual([]);
      expect(payload).toContain('modulo-nao-activo');

      const html = await pedirHtml(admin, '/tickets/lista');
      expect(numeros.filter((n) => html.includes(n)), 'tickets no HTML com o módulo DESLIGADO').toEqual([]);
    } finally {
      await definirTickets(tenantId, true);
    }
    await ctx.close();
  });

  test('04 — módulo INVENTARIO DESLIGADO: o ADMIN não lê /stock/reposicao por RSC forjado', async ({ browser }) => {
    test.setTimeout(90_000);
    test.skip(inventarioOriginal !== true, 'INVENTARIO tem de estar ligado no tenant demo para o controlo');
    const ctx = await browser.newContext(SEM_SESSAO);
    const admin = await ctx.newPage();
    await entrarComo(admin, USERS.admin);

    const controlo = await pedirRsc(admin, '/stock/reposicao');
    expect(controlo, 'controlo: com INVENTARIO ligado, a página vem no payload').toContain('Reposição de Stock');

    await definirModulo(tenantId, 'INVENTARIO', false);
    try {
      const payload = await pedirRsc(admin, '/stock/reposicao');
      expect(payload).not.toContain('Reposição de Stock');
      expect(payload).toContain('modulo-nao-activo');
      const html = await pedirHtml(admin, '/stock/reposicao');
      expect(html).not.toContain('Reposição de Stock');
    } finally {
      await definirModulo(tenantId, 'INVENTARIO', true);
    }
    await ctx.close();
  });
});
