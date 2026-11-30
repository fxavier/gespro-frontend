'use client';

import { useSession } from 'next-auth/react';
import { usePermissoesEfectivas } from '@/components/providers/permissoes-efectivas-provider';

/**
 * Hook cliente que expõe as permissões EFECTIVAS (papel ∩ módulos activos).
 * As permissões vêm do `PermissoesEfectivasProvider` alimentado pelo layout —
 * nunca directamente da sessão (ADR-0051 §4, nó 1.7).
 *
 * Sem provider (ex.: fora do dashboard) devolve conjunto vazio.
 *
 * Uso:
 *   const { can, permissions, isLoading } = usePermissions()
 *   if (can('faturacao:criar')) { ... }
 */
export function usePermissions() {
  const { status } = useSession();
  const permissions = usePermissoesEfectivas();

  function can(permission: string): boolean {
    return permissions.has(permission);
  }

  function canAny(...perms: string[]): boolean {
    return perms.some((p) => permissions.has(p));
  }

  function canAll(...perms: string[]): boolean {
    return perms.every((p) => permissions.has(p));
  }

  return {
    permissions,
    can,
    canAny,
    canAll,
    isLoading: status === 'loading',
    isAuthenticated: status === 'authenticated',
  };
}
