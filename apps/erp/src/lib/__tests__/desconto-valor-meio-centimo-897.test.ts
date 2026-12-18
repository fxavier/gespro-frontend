/**
 * #897 — a linha da venda POS passa ao documento fiscal com o desconto em VALOR (a factura não tem
 * percentagem). Esse valor tem de reproduzir, pela regra única `arredondarLinha(q·p − d, taxa)`, a
 * MESMA linha que o terminal calculou com `calcularTotaisVendaPOS` — senão `emitirDocumentoEmTx`
 * recusa com `TOTAIS_NAO_BATEM`.
 *
 * Caso real: 1,5 × 10,01 = 15,015 (meio cêntimo) → subtotal 15,02. Derivar d = round(15,015 − 15,02)
 * dava −0,01 (o meio arredonda para longe de zero), e a base do documento passava a 15,025 → 15,03.
 *
 * Oráculo: `arredondarLinha` (a regra do núcleo de emissão), nunca o código testado.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { Prisma } from '@prisma/client';
import { arredondarLinha, calcularTotaisVendaPOS, descontoEmValor } from '@/lib/vendas-totais';
import { TAXAS_IVA } from '@/lib/iva';

const D = (v: unknown) => new Prisma.Decimal(String(v));

/** A linha que o núcleo de emissão espera para (q, p, d, taxa). */
function linhaDoDocumento(q: number, p: number, d: Prisma.Decimal, taxa: number) {
  return arredondarLinha(D(q).mul(D(p)).minus(d), taxa);
}

describe('#897 — desconto em valor da linha POS', () => {
  it('1,5 × 10,01 sem desconto: d = 0 e o documento dá 15,02 como o terminal', () => {
    const { linhas } = calcularTotaisVendaPOS([{ quantidade: 1.5, precoUnitario: 10.01, taxaIva: 0.16 }]);
    expect(linhas[0].subtotal.toFixed(2)).toBe('15.02');
    const d = descontoEmValor(1.5, 10.01, linhas[0].subtotal);
    expect(d.toFixed(2)).toBe('0.00');
    const doc = linhaDoDocumento(1.5, 10.01, d, 0.16);
    expect(doc.subtotal.equals(linhas[0].subtotal)).toBe(true);
    expect(doc.ivaItem.equals(linhas[0].ivaItem)).toBe(true);
    expect(doc.total.equals(linhas[0].total)).toBe(true);
  });

  // Quantidades com até 4 casas (divisores 2, 4, 8, 16…) põem q·p muitas vezes num meio cêntimo.
  const quantidade = fc
    .tuple(fc.integer({ min: 1, max: 20_000 }), fc.constantFrom(1, 2, 4, 8, 16, 10, 100, 1_000, 10_000))
    .map(([n, div]) => n / div);
  const preco = fc.integer({ min: 0, max: 1_000_000 }).map((n) => n / 100);
  const percentagem = fc.oneof(
    fc.constant(0),
    fc.constant(100),
    fc.integer({ min: 0, max: 10_000 }).map((n) => n / 100),
  );

  it('1,5 × 10,01 com 100% de desconto: a linha é zero no terminal e no documento', () => {
    const { linhas } = calcularTotaisVendaPOS([{ quantidade: 1.5, precoUnitario: 10.01, desconto: 100, taxaIva: 0.16 }]);
    expect(linhas[0].total.isZero()).toBe(true);
    const doc = linhaDoDocumento(1.5, 10.01, descontoEmValor(1.5, 10.01, linhas[0].subtotal), 0.16);
    expect(doc.subtotal.toFixed(2)).toBe('0.00');
    expect(doc.total.toFixed(2)).toBe('0.00');
  });

  it('propriedade: d ≥ 0 a 2 casas, d ≤ q·p ao cêntimo, e arredondarLinha(q·p − d) = linha do terminal', () => {
    fc.assert(
      fc.property(quantidade, preco, percentagem, fc.constantFrom(...TAXAS_IVA), (q, p, pct, taxa) => {
        const { linhas } = calcularTotaisVendaPOS([{ quantidade: q, precoUnitario: p, desconto: pct, taxaIva: taxa }]);
        const l = linhas[0];
        const d = descontoEmValor(q, p, l.subtotal);
        expect(d.isNegative()).toBe(false);
        expect(d.decimalPlaces()).toBeLessThanOrEqual(2);
        // Só a linha toda descontada pode passar q·p, e nunca além do cêntimo: 15,015 → 15,02.
        expect(d.lte(D(q).mul(D(p)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP))).toBe(true);
        const doc = linhaDoDocumento(q, p, d, taxa);
        expect(doc.subtotal.equals(l.subtotal), `subtotal ${doc.subtotal} ≠ ${l.subtotal}`).toBe(true);
        expect(doc.ivaItem.equals(l.ivaItem)).toBe(true);
        expect(doc.total.equals(l.total)).toBe(true);
      }),
      { numRuns: 2_000 },
    );
  });
});
