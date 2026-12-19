/**
 * #710 — Tabela mensal de retenção na fonte do IRPS (rendimentos do trabalho), 2026.
 * Lei n.º 11/2025, art. 65-A do CIRPS — BR n.º 248, I Série, Suplemento, de 29/12/2025.
 * Fonte no repositório: docs/tabela_irps_mocambique_2026.csv (o teste
 * irps-2026-710 compara estas linhas com o CSV, ao cêntimo).
 *
 * Cada linha: limites do escalão, parcela fixa por coluna de dependentes
 * (0, 1, 2, 3, 4+; null = sem retenção) e o coeficiente sobre o excedente do
 * limite inferior: imposto = F + t × (R − L).
 * O motor guarda `imposto = R × t − parcelaAbater`, logo parcelaAbater = t × L − F.
 */
import { Prisma } from '@prisma/client';

export const VIGENCIA_IRPS_2026 = new Date(Date.UTC(2026, 0, 1));
export const DESCRICAO_IRPS_2026 =
  'Lei 11/2025, art. 65-A CIRPS — BR n.º 248, I Série, Supl., 29/12/2025 (tabela mensal por dependentes)';

type Linha = { min: string; max: string | null; fixa: (string | null)[]; coef: string | null };

export const TABELA_IRPS_2026: Linha[] = [
  { min: '0', max: '20249.99', fixa: [null, null, null, null, null], coef: null },
  { min: '20250', max: '20749.99', fixa: ['0', null, null, null, null], coef: '0.10' },
  { min: '20750', max: '20999.99', fixa: ['50', '0', null, null, null], coef: '0.10' },
  { min: '21000', max: '21249.99', fixa: ['75', '25', '0', null, null], coef: '0.10' },
  { min: '21250', max: '21749.99', fixa: ['100', '50', '25', '0', null], coef: '0.10' },
  { min: '21750', max: '22249.99', fixa: ['150', '100', '75', '50', '0'], coef: '0.10' },
  { min: '22250', max: '32749.99', fixa: ['200', '150', '125', '100', '50'], coef: '0.15' },
  { min: '32750', max: '60749.99', fixa: ['1775', '1725', '1700', '1675', '1625'], coef: '0.20' },
  { min: '60750', max: '144749.99', fixa: ['7375', '7325', '7300', '7275', '7225'], coef: '0.25' },
  { min: '144750', max: null, fixa: ['28375', '28325', '28300', '28275', '28225'], coef: '0.32' },
];

export interface EscalaoIRPS2026 {
  ordem: number;
  numeroDependentes: number;
  limiteInferior: Prisma.Decimal;
  limiteSuperior: Prisma.Decimal | null;
  taxa: Prisma.Decimal;
  parcelaAbater: Prisma.Decimal;
}

/** Os escalões das cinco colunas (0..4; a coluna 4 serve 4 ou mais dependentes). */
export function escaloesIRPS2026(): EscalaoIRPS2026[] {
  const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
  return [0, 1, 2, 3, 4].flatMap((numeroDependentes) =>
    TABELA_IRPS_2026.map((l, i) => {
      const fixa = l.fixa[numeroDependentes];
      const taxa = fixa === null || l.coef === null ? D(0) : D(l.coef);
      return {
        ordem: i + 1,
        numeroDependentes,
        limiteInferior: D(l.min),
        limiteSuperior: l.max === null ? null : D(l.max),
        taxa,
        parcelaAbater: fixa === null ? D(0) : taxa.times(l.min).minus(fixa),
      };
    }),
  );
}
