/** Oráculo #751 — KPI das listas de comissões: os acertos abatem valor, mas não são mais comissões. */
import { describe, expect, it } from 'vitest';
import { resumirComissoes } from '../comissoes';

const c = (status: string, valorComissao: string, acertoDeId: string | null = null) => ({ status, valorComissao, acertoDeId });

describe('resumirComissoes', () => {
  it('conta só originais; o valor soma os acertos e exclui as canceladas', () => {
    const r = resumirComissoes([
      c('PENDENTE', '100'),
      c('PENDENTE', '-40', 'a'),
      c('PAGA', '232'),
      c('APROVADA', '-116', 'b'),
      c('PAGA', '-10', 'b'),
      c('CANCELADA', '500'),
      c('CANCELADA', '-500', 'c'),
    ]);
    // À mão: 3 originais; 1 pendente, 1 paga; 100 − 40 + 232 − 116 − 10 = 166.
    expect(r).toEqual({ total: 3, pendentes: 1, pagas: 1, valorTotal: 166 });
  });

  it('lista vazia', () => {
    expect(resumirComissoes([])).toEqual({ total: 0, pendentes: 0, pagas: 0, valorTotal: 0 });
  });
});
