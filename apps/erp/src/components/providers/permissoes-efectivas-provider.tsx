'use client';

/**
 * Provider de permissões efectivas (ADR-0051 §4, nó 1.7).
 *
 * O layout (Server Component) calcula as permissões efectivas via
 * `permissoesDoPedido()` (papel ∩ módulos activos) e passa-as a este provider.
 * Os hooks cliente lêem daqui — nunca de `session.user.permissions` (papel sem módulos).
 *
 * Sem provider → conjunto vazio (nunca lança).
 */

import { createContext, useContext, useMemo, type ReactNode } from 'react';

const PermissoesEfectivasContext = createContext<ReadonlySet<string>>(new Set());

/**
 * Fornece as permissões efectivas (papel ∩ módulos) a todos os descendentes.
 * Deve envolver o `children` nos layouts com barra lateral.
 */
export function PermissoesEfectivasProvider({
  permissoes,
  children,
}: {
  permissoes: string[];
  children?: ReactNode;
}) {
  const conjunto = useMemo(() => new Set(permissoes), [permissoes]);
  return (
    <PermissoesEfectivasContext.Provider value={conjunto}>
      {children}
    </PermissoesEfectivasContext.Provider>
  );
}

/**
 * Lê as permissões efectivas do provider mais próximo.
 * Sem provider → conjunto vazio.
 */
export function usePermissoesEfectivas(): ReadonlySet<string> {
  return useContext(PermissoesEfectivasContext);
}
