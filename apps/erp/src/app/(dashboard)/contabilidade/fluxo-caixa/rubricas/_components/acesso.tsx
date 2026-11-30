import 'server-only';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { voltarSeguro } from '@/lib/validations/fluxo-caixa';

export const PERM_LEITURA = 'financas:fluxo-caixa:leitura';
export const PERM_CONFIGURAR = 'financas:fluxo-caixa:configurar';
export const PERM_VALIDAR = 'financas:fluxo-caixa:validar';

export interface AcessoDFC {
  ctx: { tenantId: string; userId: string };
  podeLer: boolean;
  podeConfigurar: boolean;
  podeValidar: boolean;
}

/** Sessão + as três permissões da DFC. Sem sessão, vai para o login. */
export async function acessoDFC(): Promise<AcessoDFC> {
  const { session } = await exigirSessaoDeTenant();
  const { tenantId, id: userId } = session.user;
  const permissoes = await permissoesDoPedido();
  const tem = (p: string) => permissoes.has(p);
  return {
    ctx: { tenantId, userId },
    podeLer: tem(PERM_LEITURA) || tem(PERM_CONFIGURAR) || tem(PERM_VALIDAR),
    podeConfigurar: tem(PERM_CONFIGURAR),
    podeValidar: tem(PERM_VALIDAR),
  };
}

/** O `?voltar=` da URL, só se for um caminho interno da contabilidade. */
export function lerVoltar(v: string | string[] | undefined): string | null {
  return voltarSeguro(Array.isArray(v) ? v[0] : v);
}

