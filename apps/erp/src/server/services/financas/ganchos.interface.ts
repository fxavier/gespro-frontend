import 'server-only'; // A5: serviços são server-only
import type { Prisma, StatusHistoricoTransacao, TipoHistoricoTransacao } from '@prisma/client';
import type { Ctx, TxClient as Tx } from '@/server/services/types';

/**
 * Ganchos de finanças (#744, ARQ-02) — o que o caixa e a faturação precisam que OUTRO domínio faça
 * dentro da mesma transacção, sem que finanças importe esse domínio.
 *
 * Até ao #744, `caixa.service` importava `fecharSessoesPOSDoCaixaEmTx` e `faturacao.service`
 * importava `registarHistoricoTransacaoEmTx`, ambos de comercial: um ciclo comercial ↔ finanças.
 * Agora finanças declara aqui a forma do que precisa e o comercial regista a implementação pela
 * composição (`src/server/composicao.ts`). O gancho corre NA tx do chamador e NO MESMO PONTO de
 * antes: a ordem de trancas (SessaoPOS → SessaoCaixa no fecho; na emissão, a «Ordem global de
 * trancas» do CLAUDE.md) e a semântica não mudam.
 *
 * Sem registo não há omissão silenciosa: `ganchosCaixa()`/`ganchosFaturacao()` lançam
 * `GANCHOS_FINANCAS_NAO_REGISTADOS` no ponto de uso — um fecho de caixa que deixasse sessões POS
 * órfãs, ou uma factura sem entrada na ficha do cliente, seria pior do que um erro 500.
 * A leitura é feita na chamada (nunca no carregamento do módulo): a ordem dos imports não conta,
 * só que a composição tenha sido carregada algures no processo.
 */

/** Chamados por `caixa.service` (fecho e cancelamento da sessão de caixa). */
export interface GanchosCaixa {
  /**
   * #270: fecha as SessaoPOS ABERTA/SUSPENSA da sessão de caixa, trancando-as `FOR UPDATE` ANTES da
   * SessaoCaixa (ordem SessaoPOS → SessaoCaixa). Recusa com `SESSAO_COM_VENDAS_PENDENTES`.
   * Devolve quantas fechou.
   */
  fecharSessoesPOSDoCaixaEmTx(tx: Tx, sessaoCaixaId: string, ctx: Ctx): Promise<number>;
}

/** Entrada na ficha do cliente (#134); append-only. */
export interface EntradaHistoricoTransacao {
  clienteId: string;
  tipo: TipoHistoricoTransacao;
  referencia: string;
  descricao: string;
  valor: Prisma.Decimal | string;
  moeda?: string;
  dataTransacao: Date;
  status: StatusHistoricoTransacao;
}

/** Chamados por `faturacao.service` (emissão e recebimento de facturas, notas de crédito). */
export interface GanchosFaturacao {
  /** #134: uma entrada no histórico de transacções do cliente, na tx do chamador. */
  registarHistoricoTransacaoEmTx(tx: Tx, dados: EntradaHistoricoTransacao, ctx: Ctx): Promise<void>;
  /**
   * #751: tranca a venda da factura e as comissões dela, ANTES de trancar a factura ou a nota (ordem
   * Venda → Comissao → Fatura). Devolve a venda, ou `null` se a factura não vem de uma venda.
   */
  trancarComissoesDaFaturaEmTx(tx: Tx, faturaId: string, ctx: Ctx): Promise<string | null>;
  /** #751: depois de emitir ou cancelar a nota de crédito, acerta as comissões pelo que resta da venda. */
  acertarComissoesDaVendaEmTx(tx: Tx, vendaId: string, motivo: string, ctx: Ctx): Promise<void>;
}

export interface GanchosFinancas {
  caixa: GanchosCaixa;
  faturacao: GanchosFaturacao;
}

let registados: GanchosFinancas | null = null;

/** Só a composição chama isto. Registar de novo substitui (recarregamento do módulo em dev). */
export function registarGanchosFinancas(ganchos: GanchosFinancas): void {
  registados = ganchos;
}

function exigirRegistados(): GanchosFinancas {
  if (!registados) {
    throw new Error(
      'GANCHOS_FINANCAS_NAO_REGISTADOS: o caixa/faturação precisa dos ganchos do comercial e a ' +
        'composição não foi carregada neste processo. Importe `@/server/composicao` no ponto de ' +
        'entrada (action, rota, script, setup de testes) — #744.',
    );
  }
  return registados;
}

export function ganchosCaixa(): GanchosCaixa {
  return exigirRegistados().caixa;
}

export function ganchosFaturacao(): GanchosFaturacao {
  return exigirRegistados().faturacao;
}
