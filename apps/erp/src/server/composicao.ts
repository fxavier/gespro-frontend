/**
 * Raiz de composição dos ganchos entre domínios (#744, ARQ-02).
 *
 * Finanças declara o que precisa que o comercial faça dentro das suas transacções
 * (`services/financas/ganchos.interface.ts`); este módulo liga as implementações publicadas pelo
 * comercial. Vive FORA de `services/` de propósito: é o único sítio que conhece os dois lados, e
 * nenhum domínio o importa para obter regras — só para garantir o registo.
 *
 * Quem o carrega (o efeito é o registo; a leitura é feita na chamada, logo a ordem dos imports não
 * conta — basta ter sido carregado no processo antes da primeira operação):
 *   - `src/server/safe-action.ts` e `src/lib/api/with-api.ts` — todas as Server Actions e Route
 *     Handlers (crons incluídos);
 *   - `src/server/services/comercial/index.ts` — a composição do comercial;
 *   - os scripts que escrevem pelos serviços (`scripts/regularizar-vendas-encomenda.ts`,
 *     `scripts/regularizar-vendas-pos.ts`);
 *   - os `setupFiles` das duas configs do vitest.
 * Um ponto de entrada novo que se esqueça disto falha alto (`GANCHOS_FINANCAS_NAO_REGISTADOS`).
 *
 * Leve de propósito: só tipos e funções que recebem o `tx` — nada carrega o cliente Prisma.
 */
import 'server-only';

import { registarGanchosFinancas } from '@/server/services/financas/ganchos.interface';
import { fecharSessoesPOSDoCaixaEmTx } from '@/server/services/comercial/sessao-pos-caixa';
import { registarHistoricoTransacaoEmTx } from '@/server/services/comercial/historico-transacao';
import {
  acertarComissoesDaVendaEmTx,
  trancarComissoesDaFaturaEmTx,
} from '@/server/services/comercial/comissao-ciclo';

registarGanchosFinancas({
  caixa: { fecharSessoesPOSDoCaixaEmTx },
  faturacao: { registarHistoricoTransacaoEmTx, trancarComissoesDaFaturaEmTx, acertarComissoesDaVendaEmTx },
});
