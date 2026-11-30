import 'server-only';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { listarSeries } from '@/server/services/financas/faturacao.service';
import type { SerieDocumento } from '@/server/services/financas/faturacao.interface';
import { TipoSerieDocumentoEnum } from '@/lib/validations/faturacao';
import type { TipoSerieGerivel } from '@/lib/series-documento';

export const PERM_LEITURA = 'faturacao:leitura';
export const PERM_ESCRITA = 'faturacao:series:escrita';

export interface AcessoSeries {
  ctx: { tenantId: string; userId: string };
  podeLer: boolean;
  podeEscrever: boolean;
}

/** Sessão + as duas permissões das séries (#149). Sem sessão, vai para o login. */
export async function acessoSeries(): Promise<AcessoSeries> {
  const { session } = await exigirSessaoDeTenant();
  const { tenantId, id: userId } = session.user;
  const permissoes = await permissoesDoPedido();
  const tem = (p: string) => permissoes.has(p);
  return {
    ctx: { tenantId, userId },
    podeLer: tem(PERM_LEITURA),
    podeEscrever: tem(PERM_ESCRITA),
  };
}

export type SerieGerivel = SerieDocumento & { tipo: TipoSerieGerivel };

const eGerivel = (s: SerieDocumento): s is SerieGerivel => TipoSerieDocumentoEnum.safeParse(s.tipo).success;

/**
 * As séries que o ecrã gere: `listarSeries` devolve também as operacionais
 * (VENDA, ENCOMENDA…), que não entram aqui — são numeradas pelo sistema.
 */
export async function listarSeriesGeriveis(ctx: AcessoSeries['ctx']): Promise<SerieGerivel[]> {
  const todas = await runWithTenantContext(ctx, () => listarSeries(ctx));
  return todas.filter(eGerivel);
}

