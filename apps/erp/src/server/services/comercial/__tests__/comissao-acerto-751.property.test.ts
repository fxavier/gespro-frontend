/**
 * Oráculo #751 — cálculo puro do acerto de uma comissão (`calcularAcertoPuro`).
 *
 * Expectativa derivada da issue («devolução de 50% → comissão efectiva reduzida a metade») e calculada
 * aqui em cêntimos inteiros (BigInt), sem passar pelo Decimal do código:
 *   devido(creditado) = ⌊(2·comissão·resta + total) / (2·total)⌋, com resta = max(total − creditado, 0)
 * (meio cêntimo para cima). Invariantes, para qualquer sequência de créditos e descréditos:
 *   I1. original + Σ acertos = devido pelo acumulado, ao cêntimo, em cada passo;
 *   I2. 0 ≤ efectivo ≤ original: os acertos nunca excedem a comissão;
 *   I3. tudo creditado ⇒ efectivo 0,00; nada creditado ⇒ efectivo = original;
 *   I4. repetir sem nada novo não gera acerto.
 *
 * Escrito pelo verificador distinto do autor.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { Prisma } from '@prisma/client';
import { calcularAcertoPuro } from '../comissao-calculo';

const D = (centimos: number | bigint) => new Prisma.Decimal(String(centimos)).div(100);
const C = (v: Prisma.Decimal) => BigInt(v.mul(100).toFixed(0));
const soma = (xs: Prisma.Decimal[]) => xs.reduce((a, b) => a.plus(b), new Prisma.Decimal(0));

function devido(valor: bigint, total: bigint, creditado: bigint): bigint {
  const resta = creditado >= total ? BigInt(0) : total - creditado;
  return (BigInt(2) * valor * resta + total) / (BigInt(2) * total);
}

const casos = fc
  .record({
    total: fc.integer({ min: 1, max: 50_000_000 }),
    permilagem: fc.integer({ min: 0, max: 1000 }),
    partes: fc.array(fc.integer({ min: 0, max: 1200 }), { minLength: 1, maxLength: 12 }),
  })
  .map(({ total, permilagem, partes }) => ({
    total,
    comissao: Math.round((total * permilagem) / 1000),
    // Acumulados em qualquer ordem (sobem com uma NC, descem quando é cancelada), alguns acima do total.
    acumulados: partes.map((p) => Math.floor((total * p) / 1000)),
  }));

describe('calcularAcertoPuro (#751)', () => {
  it('I1–I4: o efectivo é sempre o devido pelo acumulado, entre zero e a comissão', () => {
    fc.assert(
      fc.property(casos, ({ total, comissao, acumulados }) => {
        const original = { valorBase: D(total), valorComissao: D(comissao) };
        const acertos: Array<{ valorBase: Prisma.Decimal; valorComissao: Prisma.Decimal }> = [];
        for (const creditado of [...acumulados, total, 0]) {
          const a = calcularAcertoPuro(original, acertos, D(total), D(creditado));
          if (a) acertos.push(a);
          for (const campo of ['valorBase', 'valorComissao'] as const) {
            const efectivo = C(soma([original[campo], ...acertos.map((x) => x[campo])]));
            expect(efectivo).toBe(devido(C(original[campo]), BigInt(total), BigInt(creditado)));
            expect(efectivo >= BigInt(0) && efectivo <= C(original[campo])).toBe(true);
          }
          expect(calcularAcertoPuro(original, acertos, D(total), D(creditado))).toBeNull();
        }
        // O último passo descreditou tudo: volta exactamente à comissão original.
        expect(C(soma([original.valorComissao, ...acertos.map((x) => x.valorComissao)]))).toBe(BigInt(comissao));
      }),
      { numRuns: 1000 },
    );
  });

  it('três terços de 100,00 sobre uma comissão de 10,00: −3,33 −3,34 −3,33', () => {
    // À mão: devido 6,67 (200,00/300,00 de 10,00), 3,33 e 0,00.
    const original = { valorBase: D(30_000), valorComissao: D(1_000) };
    const acertos: Array<{ valorBase: Prisma.Decimal; valorComissao: Prisma.Decimal }> = [];
    for (const creditado of [10_000, 20_000, 30_000]) acertos.push(calcularAcertoPuro(original, acertos, D(30_000), D(creditado))!);
    expect(acertos.map((a) => a.valorComissao.toFixed(2))).toEqual(['-3.33', '-3.34', '-3.33']);
    expect(acertos.map((a) => a.valorBase.toFixed(2))).toEqual(['-100.00', '-100.00', '-100.00']);
  });

  it('venda de total zero não gera acerto (nem divide por zero)', () => {
    const z = { valorBase: D(0), valorComissao: D(0) };
    expect(calcularAcertoPuro(z, [], D(0), D(0))).toBeNull();
  });
});
