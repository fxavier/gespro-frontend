/**
 * Oráculo do nó 1.7 (spec 26, ADR-0051 §4) — escrito pelo VERIFICADOR; alterá-lo do lado de quem
 * implementa é BLOCKER.
 *
 * Contrato: no cliente, `usePermissions` e o shim `auth-context` deixam de ler
 * `session.user.permissions` (papel, sem módulos) e passam a ler as permissões EFECTIVAS
 * (papel ∩ módulo) de `PermissoesEfectivasProvider`, alimentado pelo layout (Server Component →
 * prop → Client Provider). O provider vive em `src/components/providers/permissoes-efectivas-provider.tsx`
 * e exporta `PermissoesEfectivasProvider({ permissoes: string[] })` e `usePermissoesEfectivas()`.
 *
 * Ficheiro `.ts` e não `.tsx`: o `include` do vitest unitário é `src/**\/*.test.ts`. Sem Testing
 * Library nem jsdom no projecto — render no servidor (`react-dom/server`), como o oráculo #102/#103 do
 * StatusBadge. A sessão é dobrada com permissões que NUNCA são as efectivas: se aparecerem, o hook
 * ainda lê a sessão.
 */
import { describe, it, expect, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const DA_SESSAO = ['sessao:so_papel', 'inventario:ver'];
const EFECTIVAS = ['faturacao:ver', 'faturacao:criar'];

vi.mock('next-auth/react', () => ({
  useSession: vi.fn(() => ({
    data: {
      user: {
        id: 'u1',
        tenantId: 't1',
        name: 'Ana',
        email: 'ana@demo.mz',
        permissions: ['sessao:so_papel', 'inventario:ver'],
      },
      expires: '2099-01-01T00:00:00.000Z',
    },
    status: 'authenticated',
  })),
  signIn: vi.fn(),
  signOut: vi.fn(),
  SessionProvider: ({ children }: { children: ReactNode }) => children,
}));

const CAMINHO_PROVIDER = '@/components/providers/permissoes-efectivas-provider';

async function provider(): Promise<{
  PermissoesEfectivasProvider: (p: { permissoes: string[]; children?: ReactNode }) => ReactNode;
  usePermissoesEfectivas: () => ReadonlySet<string>;
}> {
  const mod: any = await import(/* @vite-ignore */ CAMINHO_PROVIDER);
  expect(typeof mod.PermissoesEfectivasProvider, 'exporta PermissoesEfectivasProvider').toBe('function');
  expect(typeof mod.usePermissoesEfectivas, 'exporta usePermissoesEfectivas').toBe('function');
  return mod;
}

/** Renderiza `sonda` dentro do provider e devolve o JSON que a sonda escreveu. */
async function dentroDoProvider(permissoes: string[], sonda: () => unknown): Promise<any> {
  const { PermissoesEfectivasProvider } = await provider();
  const Sonda = () => createElement('pre', null, JSON.stringify(sonda()));
  const html = renderToStaticMarkup(
    createElement(PermissoesEfectivasProvider as any, { permissoes }, createElement(Sonda)),
  );
  const m = html.match(/<pre>([\s\S]*)<\/pre>/);
  expect(m, 'a sonda renderizou').not.toBeNull();
  return JSON.parse(m![1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
}

describe('usePermissoesEfectivas — o provider entrega o que o layout lhe passou', () => {
  it('devolve um conjunto com exactamente as permissões da prop', async () => {
    const { usePermissoesEfectivas } = await provider();
    const lido = await dentroDoProvider(EFECTIVAS, () => {
      const s = usePermissoesEfectivas();
      return { ehSet: s instanceof Set, valores: [...s].sort() };
    });
    expect(lido.ehSet).toBe(true);
    expect(lido.valores).toEqual([...EFECTIVAS].sort());
  });

  it('lista vazia → conjunto vazio (módulos todos fora não herdam o papel)', async () => {
    const { usePermissoesEfectivas } = await provider();
    const lido = await dentroDoProvider([], () => [...usePermissoesEfectivas()]);
    expect(lido).toEqual([]);
  });
});

describe('usePermissions lê as permissões efectivas, não as da sessão', () => {
  it('permissions/can/canAny/canAll seguem o provider', async () => {
    const { usePermissions } = await import('@/hooks/usePermissions');
    const lido = await dentroDoProvider(EFECTIVAS, () => {
      const p = usePermissions();
      return {
        valores: [...p.permissions].sort(),
        podeFaturar: p.can('faturacao:ver'),
        podeInventarioDaSessao: p.can('inventario:ver'),
        podeSoPapel: p.can('sessao:so_papel'),
        algumaDaSessao: p.canAny('inventario:ver', 'sessao:so_papel'),
        todasEfectivas: p.canAll(...EFECTIVAS),
      };
    });
    expect(lido.valores).toEqual([...EFECTIVAS].sort());
    expect(lido.podeFaturar).toBe(true);
    expect(lido.podeInventarioDaSessao, 'permissão do papel cujo módulo está fora').toBe(false);
    expect(lido.podeSoPapel).toBe(false);
    expect(lido.algumaDaSessao).toBe(false);
    expect(lido.todasEfectivas).toBe(true);
  });

  it('sem provider nunca cai para as permissões da sessão', async () => {
    const { usePermissions } = await import('@/hooks/usePermissions');
    const Sonda = () => createElement('pre', null, JSON.stringify([...usePermissions().permissions]));
    let html: string | null = null;
    try {
      html = renderToStaticMarkup(createElement(Sonda));
    } catch {
      // Lançar sem provider também cumpre o contrato: o que não pode é ler a sessão.
      return;
    }
    for (const p of DA_SESSAO) expect(html).not.toContain(p);
  });
});

describe('auth-context (shim useAuth) — usuario.permissoes são as efectivas', () => {
  it('dentro do provider, usuario.permissoes = permissões efectivas', async () => {
    const { AuthProvider, useAuth } = await import('@/lib/auth-context');
    const { PermissoesEfectivasProvider } = await provider();
    const Sonda = () => createElement('pre', null, JSON.stringify(useAuth().usuario?.permissoes ?? null));
    const html = renderToStaticMarkup(
      createElement(
        PermissoesEfectivasProvider as any,
        { permissoes: EFECTIVAS },
        createElement(AuthProvider, null, createElement(Sonda)),
      ),
    );
    const m = html.match(/<pre>([\s\S]*)<\/pre>/);
    expect(m).not.toBeNull();
    const permissoes = JSON.parse(m![1].replace(/&quot;/g, '"'));
    expect([...(permissoes ?? [])].sort()).toEqual([...EFECTIVAS].sort());
  });
});
