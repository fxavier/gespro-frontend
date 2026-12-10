/**
 * Oráculo #723 (ARQ-07) — uma só soma de linhas, e o núcleo não confia nos totais do chamador.
 *
 * (a) Propriedade: para linhas aleatórias, `somarLinhas` sobre as linhas do `LinhaDocumentoSchema`
 *     é igual à Σ de `arredondarLinha(q·p − d, taxa)` — e é isso que `emitirDocumentoEmTx` grava
 *     na factura (subtotal, IVA, total) e em cada linha.
 * (b) `emitirDocumentoEmTx` com uma linha adulterada (subtotal, IVA ou total ± 0,01) recusa com
 *     `TOTAIS_NAO_BATEM` e não escreve nada: nem documento, nem linhas, nem lançamento, nem série.
 *
 * Molde: emitir-documento-em-tx.test.ts — prisma mockado, `tx` com estado que regista os `create`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { Prisma } from '@prisma/client';

const h = vi.hoisted(() => ({
  tx: null as any,
  registarLancamento: null as any,
  transaction: null as any,
}));

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => null) }));

vi.mock('@/server/services/financas/contabilidade.service', () => {
  h.registarLancamento = vi.fn().mockResolvedValue({ id: 'lan-723' });
  return {
    registarLancamentoContabilistico: h.registarLancamento,
    prepararLancamentoEmTx: vi.fn(), // #754: leituras do lançamento, antes de numerar
    exigirPeriodoSemIvaApurado: vi.fn(),
  };
});

vi.mock('@/server/db/client', () => {
  h.transaction = vi.fn(async (fn: (tx: unknown) => unknown) => fn(h.tx));
  return { prisma: { $transaction: h.transaction }, prismaBase: { $transaction: h.transaction } };
});

import * as fat from '../faturacao.service';
import { EmitirFaturaSchema, LinhaDocumentoSchema } from '@/lib/validations/faturacao';
import { arredondarLinha, somarLinhas } from '@/lib/vendas-totais';
import { TAXAS_IVA } from '@/lib/iva';

const ctx = { tenantId: 'tenant-723', userId: 'user-723' };
const SERIE = 'cjld2cjxh0000qzrmn831i7rn';
const MOTIVO = 'Isento nos termos do artigo 9.º do CIVA';

function criarTx() {
  const criados: Record<string, any[]> = {};
  const modelo = (nome: string, extra: Record<string, unknown> = {}) => ({
    create: vi.fn(async ({ data }: any) => {
      const reg = { id: `${nome}-${(criados[nome]?.length ?? 0) + 1}`, ...data };
      (criados[nome] ??= []).push(reg);
      return reg;
    }),
    update: vi.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
    findFirst: vi.fn(async () => null),
    findUnique: vi.fn(async () => null),
    ...extra,
  });
  const tx: any = {
    criados,
    $queryRaw: vi.fn(async () => [
      { id: SERIE, numero: 1, prefixo: 'DOC', ano: 2026, formatoNumero: '{prefixo}/{ano}/{numero:06}' },
    ]),
    $executeRaw: vi.fn(async () => 1),
    cliente: {
      findFirst: vi.fn(async () => ({ id: 'cli-723', nuit: '400000723', status: 'ATIVO', deletedAt: null })),
      findUnique: vi.fn(async () => ({ id: 'cli-723', nuit: '400000723' })),
    },
    venda: { findFirst: vi.fn(async () => ({ id: 'ven-723' })) },
    fatura: modelo('fatura', {
      findFirst: vi.fn(async ({ where }: any) =>
        where?.id
          ? { ...(criados.fatura ?? []).find((f) => f.id === where.id), linhas: criados.linhaFatura ?? [] }
          : null,
      ),
    }),
    linhaFatura: modelo('linhaFatura'),
    historicoTransacao: modelo('historicoTransacao'),
    // #708: o trilho de auditoria vai na mesma tx (`registarAuditoriaEmTx`): autor + createMany.
    user: { findFirst: vi.fn(async () => null) },
    auditLog: { createMany: vi.fn(async ({ data }: any) => ({ count: data.length })) },
  };
  return tx;
}

/** Nada foi escrito: nem documento, nem linhas, nem lançamento, nem a série foi tocada. */
function nadaEscrito() {
  expect(h.tx.criados.fatura ?? []).toHaveLength(0);
  expect(h.tx.criados.linhaFatura ?? []).toHaveLength(0);
  expect(h.tx.criados.historicoTransacao ?? []).toHaveLength(0);
  expect(h.registarLancamento).not.toHaveBeenCalled();
  expect(h.tx.$queryRaw).not.toHaveBeenCalled();
  expect(h.tx.$executeRaw).not.toHaveBeenCalled();
}

beforeEach(() => {
  h.tx = criarTx();
  h.registarLancamento.mockClear();
  h.transaction.mockClear();
});

// Linhas aleatórias: quantidade até 4 casas (divisores que caem em meios cêntimos), preço a 2 casas,
// desconto a 2 casas truncado a uma fracção de q·p (logo d ≤ q·p, #617), taxas legais de IVA.
const quantidade = fc
  .tuple(fc.integer({ min: 1, max: 20_000 }), fc.constantFrom(1, 2, 4, 8, 16, 10, 100, 1_000, 10_000))
  .map(([n, div]) => n / div);
const preco = fc.integer({ min: 0, max: 10_000_000 }).map((n) => n / 100);
const linhaArb = fc
  .tuple(quantidade, preco, fc.oneof(fc.constant(0), fc.constant(1_000), fc.integer({ min: 0, max: 1_000 })), fc.constantFrom(...TAXAS_IVA))
  .map(([q, p, k, t]) => ({
    descricao: 'Artigo',
    quantidade: q,
    precoUnitario: p,
    desconto: new Prisma.Decimal(String(q)).mul(String(p)).mul(k).div(1_000).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN).toNumber(),
    taxaIva: t,
    ...(t === 0 ? { motivoIsencao: MOTIVO } : {}),
  }));
const linhasArb = fc.array(linhaArb, { minLength: 1, maxLength: 8 });

/** Oráculo: Σ de arredondarLinha sobre a base exacta q·p − d (em Decimal, sem passar por float). */
function somaEsperada(linhas: ReadonlyArray<{ quantidade: number; precoUnitario: number; desconto: number; taxaIva: number }>) {
  let subtotal = new Prisma.Decimal(0);
  let ivaTotal = new Prisma.Decimal(0);
  const porLinha = linhas.map((l) => {
    const r = arredondarLinha(
      new Prisma.Decimal(String(l.quantidade)).mul(String(l.precoUnitario)).minus(String(l.desconto)),
      l.taxaIva,
    );
    subtotal = subtotal.plus(r.subtotal);
    ivaTotal = ivaTotal.plus(r.ivaItem);
    return r;
  });
  return { porLinha, subtotal, ivaTotal, total: subtotal.plus(ivaTotal) };
}

const igual = (a: Prisma.Decimal.Value, b: Prisma.Decimal.Value) => new Prisma.Decimal(a).equals(b);

describe('#723 (a) — somarLinhas = Σ arredondarLinha, e o núcleo grava isso', () => {
  it('somarLinhas sobre as linhas do schema = Σ arredondarLinha(q·p − d, taxa)', () => {
    fc.assert(
      fc.property(linhasArb, (brutas) => {
        const linhas = brutas.map((l) => LinhaDocumentoSchema.parse(l));
        const esperado = somaEsperada(brutas);
        const s = somarLinhas(linhas);
        expect(igual(s.subtotal, esperado.subtotal), `subtotal ${s.subtotal} ≠ ${esperado.subtotal}`).toBe(true);
        expect(igual(s.ivaTotal, esperado.ivaTotal), `IVA ${s.ivaTotal} ≠ ${esperado.ivaTotal}`).toBe(true);
        expect(igual(s.total, esperado.total), `total ${s.total} ≠ ${esperado.total}`).toBe(true);
        // e cada linha do schema é a de arredondarLinha, a 2 casas
        linhas.forEach((l, i) => {
          expect(l.subtotal).toBe(esperado.porLinha[i].subtotal.toFixed(2));
          expect(l.ivaItem).toBe(esperado.porLinha[i].ivaItem.toFixed(2));
          expect(l.total).toBe(esperado.porLinha[i].total.toFixed(2));
        });
      }),
      { numRuns: 2000 },
    );
  });

  it('emitirDocumentoEmTx grava subtotal/IVA/total = Σ arredondarLinha (documento e linhas)', async () => {
    await fc.assert(
      fc.asyncProperty(linhasArb, async (brutas) => {
        h.tx = criarTx();
        h.registarLancamento.mockClear();
        const input = EmitirFaturaSchema.parse({
          clienteId: 'cli-723',
          dataEmissao: '2026-09-25',
          dataVencimento: '2026-10-25',
          linhas: brutas,
        });
        await fat.emitirDocumentoEmTx(h.tx, input, ctx);

        const esperado = somaEsperada(brutas);
        const [f] = h.tx.criados.fatura;
        expect(igual(f.subtotal, esperado.subtotal), `subtotal ${f.subtotal} ≠ ${esperado.subtotal}`).toBe(true);
        expect(igual(f.ivaTotal, esperado.ivaTotal), `IVA ${f.ivaTotal} ≠ ${esperado.ivaTotal}`).toBe(true);
        expect(igual(f.total, esperado.total), `total ${f.total} ≠ ${esperado.total}`).toBe(true);
        const linhasGravadas = h.tx.criados.linhaFatura ?? f.linhas?.create ?? f.linhas?.createMany?.data;
        expect(linhasGravadas).toHaveLength(brutas.length);
        linhasGravadas.forEach((g: any, i: number) => {
          expect(igual(g.subtotal, esperado.porLinha[i].subtotal)).toBe(true);
          expect(igual(g.ivaItem, esperado.porLinha[i].ivaItem)).toBe(true);
          expect(igual(g.total, esperado.porLinha[i].total)).toBe(true);
        });
      }),
      { numRuns: 200 },
    );
  });
});

describe('#723 (b) — linha adulterada: TOTAIS_NAO_BATEM e nada gravado', () => {
  const inputValido = () =>
    EmitirFaturaSchema.parse({
      clienteId: 'cli-723',
      dataEmissao: '2026-09-25',
      dataVencimento: '2026-10-25',
      linhas: [
        { descricao: 'A', quantidade: 0.5, precoUnitario: 22.59, desconto: 0, taxaIva: 0.16 },
        { descricao: 'B', quantidade: 2, precoUnitario: 1000, desconto: 0, taxaIva: 0.16 },
      ],
    });

  it('o input válido emite (controlo)', async () => {
    await fat.emitirDocumentoEmTx(h.tx, inputValido(), ctx);
    expect(h.tx.criados.fatura).toHaveLength(1);
  });

  it.each([
    ['subtotal', '0.01'],
    ['subtotal', '-0.01'],
    ['ivaItem', '0.01'],
    ['total', '0.01'],
  ] as const)('%s %s na 2.ª linha ⇒ TOTAIS_NAO_BATEM, nada escrito', async (campo, delta) => {
    const input = inputValido();
    const l = input.linhas[1] as any;
    l[campo] = new Prisma.Decimal(l[campo]).plus(delta).toFixed(2);

    await expect(fat.emitirDocumentoEmTx(h.tx, input, ctx)).rejects.toMatchObject({ code: 'TOTAIS_NAO_BATEM' });
    nadaEscrito();
  });

  it('linha coerente consigo mesma mas que não bate com q·p (subtotal e total +0,01) ⇒ TOTAIS_NAO_BATEM', async () => {
    const input = inputValido();
    const l = input.linhas[0] as any;
    l.subtotal = new Prisma.Decimal(l.subtotal).plus('0.01').toFixed(2);
    l.total = new Prisma.Decimal(l.total).plus('0.01').toFixed(2);

    await expect(fat.emitirDocumentoEmTx(h.tx, input, ctx)).rejects.toMatchObject({ code: 'TOTAIS_NAO_BATEM' });
    nadaEscrito();
  });
});
