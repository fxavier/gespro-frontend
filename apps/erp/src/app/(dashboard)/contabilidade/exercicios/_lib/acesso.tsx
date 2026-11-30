import 'server-only';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import * as contabilidadeService from '@/server/services/financas/contabilidade.service';
import type { ExercicioContabil } from '@/server/services/financas/contabilidade.interface';

/** As três permissões do encerramento do exercício (ADR-0035, #138) — as mesmas das actions. */
export const PERM_ENCERRAR = 'financas:exercicio:encerrar';
export const PERM_REABRIR = 'financas:exercicio:reabrir';
export const PERM_ENCERRAR_DEFINITIVO = 'financas:exercicio:encerrar-definitivo';
/** Aplicar o resultado e anular a aplicação (ADR-0035 §5, #364) — a mesma das duas actions. */
export const PERM_APLICAR_RESULTADO = 'financas:exercicio:aplicar-resultado';
/** Descarregar os PDF arquivados do encerramento (ADR-0035 §8, #365) — a da rota de download. */
export const PERM_EXPORTAR = 'financas:exportar';

export interface AcessoExercicios {
  ctx: { tenantId: string; userId: string };
  podeEncerrar: boolean;
  podeReabrir: boolean;
  podeEncerrarDefinitivo: boolean;
  podeAplicarResultado: boolean;
  podeExportar: boolean;
}

/** Sessão + permissões do encerramento e da aplicação do resultado. Sem sessão, vai para o login. */
export async function acessoExercicios(): Promise<AcessoExercicios> {
  const { session } = await exigirSessaoDeTenant();
  const { tenantId, id: userId } = session.user;
  const permissoes = await permissoesDoPedido();
  return {
    ctx: { tenantId, userId },
    podeEncerrar: permissoes.has(PERM_ENCERRAR),
    podeReabrir: permissoes.has(PERM_REABRIR),
    podeEncerrarDefinitivo: permissoes.has(PERM_ENCERRAR_DEFINITIVO),
    podeAplicarResultado: permissoes.has(PERM_APLICAR_RESULTADO),
    podeExportar: permissoes.has(PERM_EXPORTAR),
  };
}

/** O exercício do tenant da sessão, ou `null` (id desconhecido ou de outro tenant). */
export async function obterExercicioDoTenant(
  id: string,
  ctx: { tenantId: string; userId: string },
): Promise<ExercicioContabil | null> {
  const exercicios = await runWithTenantContext(ctx, () => contabilidadeService.listarExercicios(ctx));
  return exercicios.find((e) => e.id === id && e.tenantId === ctx.tenantId) ?? null;
}

