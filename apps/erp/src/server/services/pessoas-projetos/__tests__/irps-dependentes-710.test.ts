/**
 * Oráculo da #710 — IRPS pela coluna de dependentes do colaborador.
 *
 * Contrato de `escolherEscaloesPorDependentes(escaloes, n)`:
 *   - escolhe a MAIOR coluna carregada que não excede n; com 0..m sem lacunas é min(n, m);
 *   - com lacunas cai para a coluna carregada abaixo, nunca acima de n;
 *   - nenhuma coluna ≤ n (lista vazia incluída) → `TABELA_IRPS_EM_FALTA`;
 *   - n negativo ou não inteiro → `NUMERO_DEPENDENTES_INVALIDO`;
 *   - devolve só os escalões dessa coluna, por `ordem` ascendente.
 *
 * Propriedade fiscal (critério da issue): para a mesma base tributável, a retenção NÃO
 * cresce com o número de dependentes. As tabelas são SINTÉTICAS e monótonas (a coluna
 * n+1 tem taxas ≤ e parcelas a abater ≥ às da coluna n, com os mesmos limites); a tabela
 * legal real é acto [HUMANO] e não é verificada aqui.
 *
 * Escrito pelo verificador do #710; um agente de implementação que o altere é BLOCKER.
 */
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { Prisma } from '@prisma/client';
import { BusinessRuleError } from '@/lib/errors';
import {
  calcularIRPS,
  calcularPayroll,
  escolherEscaloesPorDependentes,
  type EscalaoIRPSColuna,
  type EntradaCalculoPayroll,
} from '../payroll-calculo';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

function codigoDe(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    if (e instanceof BusinessRuleError) return e.code;
    throw e;
  }
  return undefined;
}

// ─────────────────────────────────────────────────────────────────────────────
// Geradores
// ─────────────────────────────────────────────────────────────────────────────

/** Uma coluna-base: k escalões com limites crescentes (em MT inteiros), taxas em ‰ e parcelas em cêntimos. */
const arbColunaBase = fc
  .array(
    fc.record({
      largura: fc.integer({ min: 1, max: 200_000 }),
      taxaPermil: fc.integer({ min: 0, max: 450 }),
      parcelaCent: fc.integer({ min: 0, max: 5_000_000 }),
    }),
    { minLength: 1, maxLength: 6 },
  )
  .map((linhas) => {
    let inf = 0;
    return linhas.map((l, i) => {
      const sup = inf + l.largura;
      const e = {
        ordem: i + 1,
        limiteInferior: inf,
        limiteSuperior: i === linhas.length - 1 ? null : sup,
        taxaPermil: l.taxaPermil,
        parcelaCent: l.parcelaCent,
      };
      inf = sup;
      return e;
    });
  });

/**
 * Tabela com as colunas 0..m (m ≤ 6): cada coluna seguinte reduz a taxa e aumenta a parcela
 * de cada escalão de forma não-negativa (cumulativa) — monótona por construção.
 */
const arbTabelaMonotona = fc
  .tuple(
    arbColunaBase,
    fc.array(
      fc.array(fc.record({ menosTaxa: fc.integer({ min: 0, max: 40 }), maisParcela: fc.integer({ min: 0, max: 300_000 }) }), {
        minLength: 6,
        maxLength: 6,
      }),
      { minLength: 0, maxLength: 6 },
    ),
  )
  .map(([base, deltas]) => {
    const colunas: EscalaoIRPSColuna[] = [];
    let actual = base.map((e) => ({ ...e }));
    const empurrar = (n: number) => {
      for (const e of actual) {
        colunas.push({
          numeroDependentes: n,
          ordem: e.ordem,
          limiteInferior: D(e.limiteInferior),
          limiteSuperior: e.limiteSuperior === null ? null : D(e.limiteSuperior),
          taxa: D(e.taxaPermil).div(1000),
          parcelaAbater: D(e.parcelaCent).div(100),
        });
      }
    };
    empurrar(0);
    deltas.forEach((d, i) => {
      actual = actual.map((e, j) => ({
        ...e,
        taxaPermil: Math.max(0, e.taxaPermil - d[j].menosTaxa),
        parcelaCent: e.parcelaCent + d[j].maisParcela,
      }));
      empurrar(i + 1);
    });
    return { colunas, m: deltas.length };
  });

/** Escalões mínimos (um por coluna) para os testes da escolha: a coluna lê-se no resultado. */
function colunasSoltas(cols: number[], escaloesPorColuna = 2): EscalaoIRPSColuna[] {
  const out: EscalaoIRPSColuna[] = [];
  for (const c of cols) {
    for (let o = 1; o <= escaloesPorColuna; o++) {
      out.push({
        numeroDependentes: c,
        ordem: o,
        limiteInferior: D((o - 1) * 1000),
        limiteSuperior: o === escaloesPorColuna ? null : D(o * 1000),
        taxa: D('0.1'),
        parcelaAbater: D(c),
      });
    }
  }
  return out;
}

/** Baralha de forma determinista (fast-check dá a semente). */
const arbBaralhado = <T>(xs: T[]) =>
  fc.array(fc.integer(), { minLength: xs.length, maxLength: xs.length }).map((chaves) =>
    xs.map((x, i) => ({ x, k: chaves[i] })).sort((a, b) => a.k - b.k).map((p) => p.x),
  );

// ─────────────────────────────────────────────────────────────────────────────
// escolherEscaloesPorDependentes
// ─────────────────────────────────────────────────────────────────────────────

describe('escolherEscaloesPorDependentes (#710)', () => {
  it('colunas 0..m sem lacunas → coluna min(n, m)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 8 }), fc.integer({ min: 0, max: 20 }), (m, n) => {
        const cols = Array.from({ length: m + 1 }, (_, i) => i);
        const r = escolherEscaloesPorDependentes(colunasSoltas(cols), n);
        expect(r.length).toBe(2);
        for (const e of r) expect(e.numeroDependentes).toBe(Math.min(n, m));
      }),
      { numRuns: 300 },
    );
  });

  it('com lacunas: a maior coluna ≤ n, nunca uma acima de n', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 0, max: 10 }), { minLength: 1, maxLength: 11 }),
        fc.integer({ min: 0, max: 12 }),
        (cols, n) => {
          const abaixo = cols.filter((c) => c <= n);
          const escaloes = colunasSoltas(cols);
          if (abaixo.length === 0) {
            expect(codigoDe(() => escolherEscaloesPorDependentes(escaloes, n))).toBe('TABELA_IRPS_EM_FALTA');
            return;
          }
          const esperada = Math.max(...abaixo);
          const r = escolherEscaloesPorDependentes(escaloes, n);
          expect(r.length).toBe(2);
          for (const e of r) {
            expect(e.numeroDependentes).toBeLessThanOrEqual(n);
            expect(e.numeroDependentes).toBe(esperada);
          }
        },
      ),
      { numRuns: 500 },
    );
  });

  it('exemplo com lacuna: colunas {0, 3}, n = 2 → coluna 0 (a de baixo, não a 3)', () => {
    const r = escolherEscaloesPorDependentes(colunasSoltas([3, 0]), 2);
    expect(r.map((e) => e.numeroDependentes)).toEqual([0, 0]);
  });

  it('lista vazia → TABELA_IRPS_EM_FALTA (qualquer n válido)', () => {
    for (const n of [0, 1, 5]) {
      expect(codigoDe(() => escolherEscaloesPorDependentes([], n))).toBe('TABELA_IRPS_EM_FALTA');
    }
  });

  it('n negativo ou não inteiro → NUMERO_DEPENDENTES_INVALIDO', () => {
    const escaloes = colunasSoltas([0, 1, 2]);
    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer({ max: -1 }),
          fc.double({ noNaN: false }).filter((x) => !Number.isInteger(x)),
        ),
        (n) => {
          expect(codigoDe(() => escolherEscaloesPorDependentes(escaloes, n))).toBe('NUMERO_DEPENDENTES_INVALIDO');
        },
      ),
      { numRuns: 300 },
    );
    // a validação vem antes da tabela: lista vazia com n inválido também é NUMERO_DEPENDENTES_INVALIDO
    expect(codigoDe(() => escolherEscaloesPorDependentes([], -1))).toBe('NUMERO_DEPENDENTES_INVALIDO');
  });

  it('devolve os escalões da coluna por ordem ascendente, qualquer que seja a ordem de entrada', () => {
    const base = colunasSoltas([0, 1, 2], 5);
    fc.assert(
      fc.property(arbBaralhado(base), fc.integer({ min: 0, max: 4 }), (baralhado, n) => {
        const r = escolherEscaloesPorDependentes(baralhado, n);
        expect(r.map((e) => e.ordem)).toEqual([1, 2, 3, 4, 5]);
        expect(new Set(r.map((e) => e.numeroDependentes))).toEqual(new Set([Math.min(n, 2)]));
      }),
      { numRuns: 200 },
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Propriedade fiscal: a retenção não cresce com os dependentes
// ─────────────────────────────────────────────────────────────────────────────

describe('IRPS não cresce com o número de dependentes (#710, tabelas sintéticas monótonas)', () => {
  it('calcularIRPS(base, coluna(n2)) ≤ calcularIRPS(base, coluna(n1)) para n1 ≤ n2', () => {
    fc.assert(
      fc.property(
        arbTabelaMonotona,
        fc.integer({ min: 0, max: 200_000_000 }),
        fc.integer({ min: 0, max: 10 }),
        fc.integer({ min: 0, max: 10 }),
        ({ colunas }, baseCent, a, b) => {
          const [n1, n2] = a <= b ? [a, b] : [b, a];
          const base = D(baseCent).div(100);
          const r1 = calcularIRPS(base, escolherEscaloesPorDependentes(colunas, n1));
          const r2 = calcularIRPS(base, escolherEscaloesPorDependentes(colunas, n2));
          expect(r2.lte(r1), `base ${base} n1=${n1}→${r1} n2=${n2}→${r2}`).toBe(true);
        },
      ),
      { numRuns: 1000 },
    );
  });

  it('o mesmo pelo motor completo: irps e líquido do calcularPayroll', () => {
    const entrada = (salario: Prisma.Decimal, escaloes: EscalaoIRPSColuna[]): EntradaCalculoPayroll => ({
      salarioBase: salario,
      subsidios: { alimentacao: D(0), transporte: D(0), habitacao: D(0), outros: D(0) },
      variaveis: { horasExtras: D(0), comissoes: D(0), bonus: D(0), outros: D(0) },
      descontosDiversos: [],
      tabelaInss: { taxaTrabalhador: D('0.03'), taxaEntidade: D('0.04'), tetoIncidencia: null },
      escaloesIrps: escaloes,
    });
    fc.assert(
      fc.property(
        arbTabelaMonotona,
        fc.integer({ min: 0, max: 50_000_000 }),
        fc.integer({ min: 0, max: 10 }),
        ({ colunas }, salCent, n) => {
          const sal = D(salCent).div(100);
          const p0 = calcularPayroll(entrada(sal, escolherEscaloesPorDependentes(colunas, n)));
          const p1 = calcularPayroll(entrada(sal, escolherEscaloesPorDependentes(colunas, n + 1)));
          expect(p1.irps.lte(p0.irps)).toBe(true);
          expect(p1.liquido.gte(p0.liquido)).toBe(true);
          expect(p1.baseIrps.eq(p0.baseIrps)).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('exemplo: a coluna 2 aplica-se de facto (retém menos que a geral quando a tabela o diz)', () => {
    // coluna 0: 20% − 0; coluna 1: 15% − 0; coluna 2: 10% − 100
    const tab: EscalaoIRPSColuna[] = [0, 1, 2].map((n) => ({
      numeroDependentes: n,
      ordem: 1,
      limiteInferior: D(0),
      limiteSuperior: null,
      taxa: D(['0.20', '0.15', '0.10'][n]),
      parcelaAbater: D([0, 0, 100][n]),
    }));
    const base = D(10_000);
    expect(calcularIRPS(base, escolherEscaloesPorDependentes(tab, 0)).toString()).toBe('2000');
    expect(calcularIRPS(base, escolherEscaloesPorDependentes(tab, 1)).toString()).toBe('1500');
    expect(calcularIRPS(base, escolherEscaloesPorDependentes(tab, 2)).toString()).toBe('900');
    expect(calcularIRPS(base, escolherEscaloesPorDependentes(tab, 5)).toString()).toBe('900');
  });
});
