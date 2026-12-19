/**
 * Spec 26 / ADR-0051 §4 — permissões do pedido actual.
 *
 * Excepção ao gate LEITURA_DIRECTA_SESSAO: este ficheiro (e qualquer outro
 * sob src/server/modulos/) está isento de propósito — é o único sítio onde
 * a leitura de session.user.permissions é autorizada, para a interseccionar
 * com o estado dos módulos antes de propagar para o resto do sistema.
 */
import 'server-only';
import { contextoModulos } from '@/server/modulos/estado';
import { permissoesEfectivas } from '@/server/modulos/permissoes-efectivas';
import { carregarAuth } from '@/lib/auth-tardio';

type SessionLike = {
  user: {
    tenantId?: string | null;
    permissions?: string[] | null;
  };
};

/**
 * Lê session.user.permissions sem qualquer intersecção (raw da sessão).
 *
 * Utilizado por `createSafeAction` e `withApi` para evitar a leitura directa
 * de `.permissions` fora do directório `src/server/modulos/` (gate
 * LEITURA_DIRECTA_SESSAO). Devolve a lista como está — a intersecção com o
 * estado dos módulos é feita a seguir via `permissoesEfectivas`.
 */
export function permissoesDaSessao(session: SessionLike): string[] {
  return session.user.permissions ?? [];
}

/**
 * Permissões efectivas do pedido actual: intersecção das permissões
 * da sessão com os módulos activos do tenant (ADR-0051 §4).
 *
 *   - sem sessão (`auth()` → null)       → conjunto vazio (não lê módulos)
 *   - sessão sem tenantId (plataforma)   → permissões da sessão como estão
 *   - sessão com tenantId                → permissoesEfectivas(perms, estados)
 */
export async function permissoesDoPedido(): Promise<Set<string>> {
  // Import tardio: quem importa este módulo só para permissoesDaSessao não
  // arrasta o next-auth — igual ao padrão de withApi (mesma razão: runtime Node puro).
  const { auth } = await carregarAuth();
  const session = await auth();
  if (!session?.user) return new Set();

  const permissoes = session.user.permissions ?? [];
  const { tenantId } = session.user;

  // Sessão do administrador de plataforma (sem tenant): sem intersecção com módulos.
  if (!tenantId) {
    return new Set(permissoes);
  }

  const { estados } = await contextoModulos(tenantId);
  return permissoesEfectivas(permissoes, estados);
}
