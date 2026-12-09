/**
 * #742 (TST-07) — oráculo do hook `usePermissions` REAL.
 *
 * Antes este ficheiro testava uma cópia local (`buildCanFns`) e passava fosse qual fosse o hook.
 * Agora o hook é montado de verdade: um componente-sonda chama-o dentro do
 * `PermissoesEfectivasProvider` (o mesmo que os layouts usam) e o `renderToStaticMarkup` do
 * `react-dom/server` corre o render — sem dependências novas nem DOM. Só o `useSession` é dobrado.
 *
 * Contrato:
 *   - as permissões vêm do provider (papel ∩ módulos, ADR-0051 §4), nunca da sessão;
 *   - sem provider → conjunto vazio, `can` sempre `false`;
 *   - `can` = pertença; `canAny` = alguma; `canAll` = todas (lista vazia → `true`, vacuidade);
 *   - `isLoading`/`isAuthenticated` reflectem o `status` da sessão.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { usePermissions } from './usePermissions';
import { PermissoesEfectivasProvider } from '@/components/providers/permissoes-efectivas-provider';

type Status = 'authenticated' | 'loading' | 'unauthenticated';

const sessao = vi.hoisted(() => ({ status: 'authenticated' as Status }));

vi.mock('next-auth/react', () => ({
  useSession: () => ({
    // A sessão traz permissões de PAPEL que o hook tem de ignorar (só o provider conta).
    data:
      sessao.status === 'authenticated'
        ? { user: { id: 'u1', permissions: ['sessao:so_no_papel', 'faturacao:anular'] } }
        : null,
    status: sessao.status,
  }),
}));

type Resultado = ReturnType<typeof usePermissions>;

/** Monta o hook real e devolve o que ele devolveu no render. */
function montar(permissoes?: string[]): Resultado {
  let capturado: Resultado | undefined;
  function Sonda() {
    capturado = usePermissions();
    return null;
  }
  const sonda = createElement(Sonda);
  renderToStaticMarkup(
    permissoes === undefined
      ? sonda
      : createElement(PermissoesEfectivasProvider, { permissoes }, sonda),
  );
  if (!capturado) throw new Error('a sonda não renderizou');
  return capturado;
}

beforeEach(() => {
  sessao.status = 'authenticated';
});

describe('usePermissions — can/canAny/canAll sobre o provider', () => {
  it('can() é verdadeiro só para as permissões do provider', () => {
    const { can, permissions } = montar(['faturacao:ver', 'faturacao:criar']);
    expect(can('faturacao:ver')).toBe(true);
    expect(can('faturacao:criar')).toBe(true);
    expect(can('faturacao:anular')).toBe(false);
    expect([...permissions].sort()).toEqual(['faturacao:criar', 'faturacao:ver']);
  });

  it('ignora as permissões da sessão (papel sem módulos)', () => {
    const { can } = montar(['faturacao:ver']);
    expect(can('sessao:so_no_papel')).toBe(false);
    expect(can('faturacao:anular')).toBe(false);
  });

  it('canAny() basta uma; nenhuma → falso; lista vazia → falso', () => {
    const { canAny } = montar(['faturacao:ver']);
    expect(canAny('faturacao:anular', 'faturacao:ver')).toBe(true);
    expect(canAny('faturacao:ver', 'faturacao:anular')).toBe(true);
    expect(canAny('faturacao:anular', 'faturacao:criar')).toBe(false);
    expect(canAny()).toBe(false);
  });

  it('canAll() exige todas; lista vazia → verdadeiro', () => {
    const { canAll } = montar(['faturacao:ver', 'faturacao:criar']);
    expect(canAll('faturacao:ver', 'faturacao:criar')).toBe(true);
    expect(canAll('faturacao:ver', 'faturacao:anular')).toBe(false);
    expect(canAll('faturacao:anular', 'faturacao:ver')).toBe(false);
    expect(canAll()).toBe(true);
  });
});

describe('usePermissions — sem provider', () => {
  it('devolve conjunto vazio e nunca concede', () => {
    const { permissions, can, canAny, canAll } = montar();
    expect(permissions.size).toBe(0);
    expect(can('faturacao:ver')).toBe(false);
    expect(can('sessao:so_no_papel')).toBe(false);
    expect(canAny('faturacao:ver', 'sessao:so_no_papel')).toBe(false);
    expect(canAll('faturacao:ver')).toBe(false);
  });

  it('provider com lista vazia equivale a sem provider', () => {
    const { permissions, can } = montar([]);
    expect(permissions.size).toBe(0);
    expect(can('faturacao:ver')).toBe(false);
  });
});

describe('usePermissions — estado da sessão', () => {
  it.each([
    ['authenticated', { isLoading: false, isAuthenticated: true }],
    ['loading', { isLoading: true, isAuthenticated: false }],
    ['unauthenticated', { isLoading: false, isAuthenticated: false }],
  ] as const)('status %s', (status, esperado) => {
    sessao.status = status;
    const { isLoading, isAuthenticated } = montar(['faturacao:ver']);
    expect({ isLoading, isAuthenticated }).toEqual(esperado);
  });

  it('as permissões não dependem do estado da sessão (vêm do provider)', () => {
    sessao.status = 'loading';
    expect(montar(['faturacao:ver']).can('faturacao:ver')).toBe(true);
  });
});
