/**
 * ORÁCULO — spec 26, nó 1.12 (Req 8): o `ChecklistOnboarding` ganha o passo OPCIONAL «Escolher os
 * módulos que vai usar», com ligação para `/definicoes/modulos`, só para quem tem
 * `core_tenancy:modulos:configurar`. Escrito pelo VERIFICADOR; alterá-lo do lado de quem
 * implementa é BLOCKER.
 *
 * Contrato:
 *   C1 Com a permissão: o passo aparece, com um `<a href="/definicoes/modulos">`.
 *   C2 Sem a permissão: nem o passo nem a ligação.
 *   C3 Opcional: não conta para o progresso — o contador continua «n/5» (os cinco passos de
 *      sempre), e com os cinco feitos o checklist desaparece mesmo sem o passo dos módulos feito.
 *   C4 Saltável sem efeito (Req 8.2): o passo é só uma ligação — o componente não importa actions.
 *
 * De onde vem a permissão: o gate `gate-modulos` proíbe ler `session.user.permissions` fora de
 * `src/server/modulos/` e `auth.ts`; num Server Component o caminho é `permissoesDoPedido()`
 * (`@/server/modulos/permissoes-do-pedido`, já interseccionado com os módulos). O duplo dá a MESMA
 * resposta por esse caminho, por `can()`/`auth()` de `@/lib/auth`, e por uma prop
 * `permissoes: string[]` que o teste passa — a implementação pode usar qualquer um.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement, isValidElement, Fragment, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const PERM = 'core_tenancy:modulos:configurar';

const h = vi.hoisted(() => ({
  perms: [] as string[],
  contagens: { cliente: 0, produto: 0, fatura: 0, user: 1 },
}));

vi.mock('@/server/modulos/permissoes-do-pedido', () => ({
  permissoesDoPedido: vi.fn(async () => new Set(h.perms)),
  permissoesDaSessao: vi.fn(() => [...h.perms]),
}));
vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { id: 'user-1', tenantId: 'tenant-1', permissions: [...h.perms] } })),
  can: vi.fn(async (p: string) => h.perms.includes(p)),
}));
vi.mock('@/server/db/tenant-extension', () => ({
  runWithTenantContext: (_ctx: unknown, fn: () => unknown) => fn(),
}));
vi.mock('@/server/services/plataforma/assinatura.service', () => {
  const a = { id: 'ass-1', tenantId: 'tenant-1', planoAssinatura: 'BASICO', estado: 'TRIAL', diasRestantesTrial: 10 };
  const obterOuNulo = vi.fn(async () => a);
  return { obterOuNulo, assinaturaService: { obterOuNulo, obter: obterOuNulo } };
});
// #746: o componente já não lê o cliente Prisma — pede as contagens ao serviço de analytics.
// Dobra-se o serviço (a fronteira que o componente vê), com as mesmas contagens de antes; a
// consulta em si (`contagensOnboarding`) prova-se contra a base em
// `test/integration/kpis-paginas-746.test.ts`.
vi.mock('@/server/services/plataforma/analytics.service', () => ({
  contagensOnboarding: vi.fn(async () => ({
    clientes: h.contagens.cliente,
    produtos: h.contagens.produto,
    faturas: h.contagens.fatura,
    utilizadores: h.contagens.user,
  })),
}));
vi.mock('next/navigation', () => ({
  redirect: vi.fn(() => {
    throw new Error('redirect inesperado');
  }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/dashboard',
  useSearchParams: () => new URLSearchParams(),
}));

async function resolver(n: ReactNode): Promise<ReactNode> {
  if (n == null || typeof n !== 'object') return n;
  if (Array.isArray(n)) return Promise.all(n.map(resolver));
  if (!isValidElement(n)) return n;
  const el: any = n;
  if (typeof el.type === 'function' && el.type.constructor?.name === 'AsyncFunction') {
    return resolver(await el.type(el.props));
  }
  if (el.props && 'children' in el.props) {
    const filhos = await resolver(el.props.children);
    return createElement(el.type, { ...el.props, key: el.key }, filhos);
  }
  return n;
}

async function render(emailVerificado = true): Promise<string> {
  const { ChecklistOnboarding } = await import('../checklist-onboarding');
  const arvore = await resolver(
    createElement(ChecklistOnboarding as any, {
      tenantId: 'tenant-1',
      userId: 'user-1',
      emailVerificado,
      permissoes: [...h.perms],
    }),
  );
  return renderToStaticMarkup(createElement(Fragment, null, arvore));
}

function texto(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
}

const PASSO = 'Escolher os módulos que vai usar';
const HREF = /<a\b[^>]*href="\/definicoes\/modulos"/;

beforeEach(() => {
  h.perms = [];
  h.contagens = { cliente: 0, produto: 0, fatura: 0, user: 1 };
});

describe('spec 26 / 1.12 — passo opcional dos módulos no checklist de onboarding', () => {
  it('C1 — com core_tenancy:modulos:configurar: o passo aparece, com ligação para /definicoes/modulos', async () => {
    h.perms = ['clientes:ver', PERM];
    const html = await render();
    expect(texto(html)).toContain(PASSO);
    expect(html).toMatch(HREF);
  });

  it('C2 — sem a permissão: nem o passo nem a ligação', async () => {
    h.perms = ['clientes:ver', 'core_tenancy:configurar'];
    const html = await render();
    expect(texto(html)).toContain('Primeiros passos'); // o checklist continua lá
    expect(texto(html)).not.toContain(PASSO);
    expect(html).not.toMatch(HREF);
  });

  it('C3 — opcional: o contador continua sobre os cinco passos de sempre', async () => {
    h.perms = [PERM];
    h.contagens = { cliente: 1, produto: 0, fatura: 0, user: 1 }; // e-mail + cliente feitos
    const t = texto(await render());
    expect(t).toMatch(/(?<!\d)2 ?\/ ?5(?!\d)/);
    expect(t).not.toMatch(/(?<!\d)\d+ ?\/ ?6(?!\d)/);
  });

  it('C3 — opcional: com os cinco passos feitos o checklist desaparece, mesmo com o passo dos módulos por fazer', async () => {
    h.perms = [PERM];
    h.contagens = { cliente: 1, produto: 1, fatura: 1, user: 2 };
    const html = await render();
    expect(texto(html)).not.toContain('Primeiros passos');
    expect(texto(html)).not.toContain(PASSO);
  });

  it('C4 — saltável sem efeito: o checklist não chama actions (o passo é só uma ligação)', () => {
    const src = readFileSync(path.resolve(__dirname, '../checklist-onboarding.tsx'), 'utf8');
    expect(src).not.toMatch(/from\s+['"]@\/server\/actions\//);
    // Gate LEITURA_DIRECTA_SESSAO (Req 9.1): nada de ler .permissions da sessão aqui.
    expect(src).not.toMatch(/\buser[?!]?\s*\.permissions\b/);
  });
});
