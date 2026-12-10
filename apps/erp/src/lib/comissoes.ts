/** Indicadores de uma lista de comissões (#751): os acertos abatem valor, mas não são mais comissões. */
export function resumirComissoes(
  comissoes: ReadonlyArray<{ status: string; valorComissao: string; acertoDeId: string | null }>,
) {
  const originais = comissoes.filter((c) => !c.acertoDeId);
  return {
    total: originais.length,
    pendentes: originais.filter((c) => c.status === 'PENDENTE').length,
    pagas: originais.filter((c) => c.status === 'PAGA').length,
    /** Sem as canceladas: não são devidas a ninguém. */
    valorTotal: comissoes
      .filter((c) => c.status !== 'CANCELADA')
      .reduce((acc, c) => acc + parseFloat(c.valorComissao), 0),
  };
}
