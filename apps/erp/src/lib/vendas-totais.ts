/**
 * Totais da venda POS (ADR-0041 §3) — o ÚNICO cálculo, partilhado pelo terminal
 * (browser) e por `VendaService.criar`: Σ pagamentos só iguala o total ao cêntimo
 * se os dois lados calcularem da mesma maneira.
 *
 * Arredonda como a facturação — por linha, a 2 casas, meio para cima — e os totais
 * do documento são somas das linhas já arredondadas.
 *
 * Client-safe: no browser `@prisma/client` resolve para `index-browser` (só o Decimal).
 */
import { Prisma } from '@prisma/client';

type Valor = number | string | Prisma.Decimal;

export interface ItemTotaisVendaPOS {
  quantidade: Valor;
  precoUnitario: Valor;
  /** Percentagem 0–100. */
  desconto?: Valor;
  /** Fracção (0.16). */
  taxaIva: Valor;
}

export interface LinhaTotaisVendaPOS {
  subtotal: Prisma.Decimal;
  ivaItem: Prisma.Decimal;
  total: Prisma.Decimal;
}

export interface TotaisVendaPOS {
  linhas: LinhaTotaisVendaPOS[];
  subtotal: Prisma.Decimal;
  ivaTotal: Prisma.Decimal;
  total: Prisma.Decimal;
}

const D = (v: Valor) => new Prisma.Decimal(String(v));
const r2 = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/**
 * Arredondamento de UMA linha a partir da base já descontada (#570): subtotal e IVA a 2 casas,
 * meio para cima; total = subtotal + IVA. Partilhado com as linhas de Factura/NC/ND/Proforma/
 * Cotação (`LinhaDocumentoSchema`), cujo desconto é um valor e não uma percentagem.
 */
export function arredondarLinha(base: Valor, taxaIva: Valor): LinhaTotaisVendaPOS {
  // #897: a base nunca fica abaixo de zero. Só a linha POS toda descontada sobre um meio cêntimo
  // (1,5 × 10,01 a 100%: 15,015 − 15,02) chega cá negativa, e o meio para cima dava −0,01.
  const sub = r2(Prisma.Decimal.max(D(base), 0));
  const iva = r2(sub.mul(D(taxaIva)));
  return { subtotal: sub, ivaItem: iva, total: sub.plus(iva) };
}

/**
 * Desconto em VALOR da linha do documento fiscal que reproduz uma linha da venda POS (#897): na
 * factura o desconto não é percentagem, e `arredondarLinha(q·p − d, taxa)` — a regra do núcleo de
 * emissão — tem de devolver o mesmo `subtotal` que o terminal calculou.
 *
 * d = q·p − subtotal, a 2 casas meio para cima, e nunca negativo: sem desconto, 1,5 × 10,01 =
 * 15,015 arredonda para 15,02 e o resíduo −0,005 não é desconto (arredondá-lo dava −0,01 e o
 * documento 15,03). Só a linha toda descontada pode passar q·p, e nunca além do cêntimo.
 */
export function descontoEmValor(quantidade: Valor, precoUnitario: Valor, subtotal: Valor): Prisma.Decimal {
  const resto = D(quantidade).mul(D(precoUnitario)).minus(D(subtotal));
  return resto.gt(0) ? r2(resto) : new Prisma.Decimal(0);
}

/**
 * Totais de um documento = Σ das linhas já arredondadas (#723) — a ÚNICA soma, usada pelo POS,
 * Factura, NC, ND, Proforma, Cotação e Encomenda.
 */
export function somarLinhas(linhas: ReadonlyArray<{ subtotal: Valor; ivaItem: Valor }>) {
  let subtotal = new Prisma.Decimal(0);
  let ivaTotal = new Prisma.Decimal(0);
  for (const l of linhas) {
    subtotal = subtotal.plus(D(l.subtotal));
    ivaTotal = ivaTotal.plus(D(l.ivaItem));
  }
  return { subtotal, ivaTotal, total: subtotal.plus(ivaTotal) };
}

export function calcularTotaisVendaPOS(itens: readonly ItemTotaisVendaPOS[]): TotaisVendaPOS {
  const linhas = itens.map((i) =>
    arredondarLinha(
      D(i.quantidade).mul(D(i.precoUnitario)).mul(D(100).minus(D(i.desconto ?? 0))).div(100),
      i.taxaIva,
    ),
  );
  return { linhas, ...somarLinhas(linhas) };
}
