/**
 * Modos de integração contabilística das vendas POS (ADR-0057 §6) — módulo neutro (client-safe).
 */
export const MODOS_INTEGRACAO_VENDAS_POS = ['IMEDIATA', 'POR_SESSAO'] as const;
export type ModoIntegracaoVendasPOS = (typeof MODOS_INTEGRACAO_VENDAS_POS)[number];

export const ROTULO_MODO_INTEGRACAO_POS: Record<ModoIntegracaoVendasPOS, { titulo: string; descricao: string }> = {
  IMEDIATA: {
    titulo: 'Imediata — um lançamento por venda',
    descricao:
      'Cada venda POS lança no diário de vendas no momento em que é feita (D meio de pagamento / C vendas / C IVA liquidado).',
  },
  POR_SESSAO: {
    titulo: 'Por sessão POS — um lançamento por sessão e período',
    descricao:
      'O documento fiscal sai na venda, como sempre; o lançamento junta as vendas da sessão e é feito ao fechar a ' +
      'sessão POS (ou o caixa). Enquanto a sessão estiver aberta, o período não fecha e o IVA não se apura.',
  },
};
