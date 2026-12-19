/**
 * ORÁCULO ADR-0057 teste 1 (#334) — núcleo puro `agregarPartidasVendaPOS`
 * (`services/financas/integracao-pos.ts`).
 *
 * Contrato (ADR-0057 §3): no fecho da sessão POS, as partidas congeladas de cada documento
 * (`PartidaVendaPOSDiferida`) somam-se por `(contaId, tipo)` num único lançamento.
 *   - uma entrada por par `(contaId, tipo)` distinto presente na entrada;
 *   - valor = soma exacta (Decimal) das entradas desse par;
 *   - débito e crédito da MESMA conta NÃO se compensam (o razão vê movD e movC como no modo
 *     imediato, onde cada documento tem o seu lançamento);
 *   - lista vazia → `[]` (nenhum lançamento);
 *   - ordem determinística, independente da ordem da entrada: DEBITO antes de CREDITO, depois
 *     `contaId` ascendente por comparação de strings;
 *   - documentos equilibrados ⇒ agregado equilibrado, e Σ D = Σ totais dos documentos.
 *
 * Escrito pelo verificador ANTES da implementação (doutrina: quem escreve o oráculo não é quem
 * implementa). NUNCA `vitest -u`; um agente de implementação que altere este ficheiro é BLOCKER.
 */
import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { agregarPartidasVendaPOS } from '../integracao-pos';

const D = (v: string | number) => new Prisma.Decimal(String(v));
const ZERO = D(0);

type Tipo = 'DEBITO' | 'CREDITO';
type Entrada = { contaId: string; tipo: Tipo; valor: Prisma.Decimal | string };

/** Contas plausíveis de uma venda POS (ids opacos; nomes escolhidos para que a ordem por string importe). */
const CONTAS_DEBITO = ['c-111', 'c-121', 'c-122', 'c-411'];
const CONTAS_CREDITO = ['c-711', 'c-712', 'c-44331'];
/** Contas que podem aparecer dos dois lados (ex.: 411 a crédito numa venda e a débito noutra — ou mal configurada). */
const CONTAS_QUALQUER = [...CONTAS_DEBITO, ...CONTAS_CREDITO];

/** Cêntimos positivos → string com duas casas. */
const centimos = fc.integer({ min: 1, max: 10_000_000 });
const emDecimal = (c: number) => D(c).dividedBy(100);

/**
 * Um documento equilibrado: créditos arbitrários (receita/IVA) e débitos (meios) que somam o mesmo
 * total — o último débito fecha a diferença. Valores Decimal ou string, ao acaso (o contrato aceita os dois).
 */
const documento = fc
  .record({
    creditos: fc.array(fc.record({ contaId: fc.constantFrom(...CONTAS_CREDITO), c: centimos }), { minLength: 1, maxLength: 4 }),
    nDebitos: fc.integer({ min: 1, max: 3 }),
    cortes: fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 3, maxLength: 3 }),
    contasDebito: fc.array(fc.constantFrom(...CONTAS_DEBITO), { minLength: 3, maxLength: 3 }),
    comoString: fc.boolean(),
  })
  .map(({ creditos, nDebitos, cortes, contasDebito, comoString }) => {
    const totalC = creditos.reduce((a, x) => a + x.c, 0);
    // Repartir totalC em nDebitos partes inteiras ≥ 0 (a última fecha), descartando as nulas.
    const partes: number[] = [];
    let resto = totalC;
    for (let i = 0; i < nDebitos - 1; i++) {
      const p = Math.floor(resto * cortes[i] * 0.5);
      partes.push(p);
      resto -= p;
    }
    partes.push(resto);
    const fmt = (c: number) => (comoString ? emDecimal(c).toFixed(2) : emDecimal(c));
    const partidas: Entrada[] = [
      ...partes
        .map((c, i) => ({ contaId: contasDebito[i], tipo: 'DEBITO' as const, c }))
        .filter((x) => x.c > 0)
        .map(({ contaId, tipo, c }) => ({ contaId, tipo, valor: fmt(c) })),
      ...creditos.map(({ contaId, c }) => ({ contaId, tipo: 'CREDITO' as const, valor: fmt(c) })),
    ];
    return { partidas, total: emDecimal(totalC) };
  });

const documentos = fc.array(documento, { minLength: 0, maxLength: 25 });

/** Partidas arbitrárias, não necessariamente equilibradas, com contas dos dois lados. */
const partidasLivres = fc.array(
  fc.record({
    contaId: fc.constantFrom(...CONTAS_QUALQUER),
    tipo: fc.constantFrom<Tipo>('DEBITO', 'CREDITO'),
    c: centimos,
  }),
  { minLength: 0, maxLength: 40 },
);

const chave = (p: { contaId: string; tipo: string }) => `${p.contaId}|${p.tipo}`;

/** Oráculo independente: soma por chave com Decimal. */
function somaPorChave(ps: ReadonlyArray<Entrada>): Map<string, Prisma.Decimal> {
  const m = new Map<string, Prisma.Decimal>();
  for (const p of ps) m.set(chave(p), (m.get(chave(p)) ?? ZERO).plus(D(String(p.valor))));
  return m;
}

const somaTipo = (ps: ReadonlyArray<{ tipo: string; valor: Prisma.Decimal | string }>, tipo: Tipo) =>
  ps.filter((p) => p.tipo === tipo).reduce((a, p) => a.plus(D(String(p.valor))), ZERO);

/** Ordem do contrato: DEBITO antes de CREDITO, depois contaId ascendente (comparação de strings). */
function ordemDoContrato(a: { contaId: string; tipo: string }, b: { contaId: string; tipo: string }): number {
  if (a.tipo !== b.tipo) return a.tipo === 'DEBITO' ? -1 : 1;
  return a.contaId < b.contaId ? -1 : a.contaId > b.contaId ? 1 : 0;
}

function serializar(ps: ReadonlyArray<{ contaId: string; tipo: string; valor: Prisma.Decimal }>) {
  return ps.map((p) => `${p.contaId}|${p.tipo}|${D(String(p.valor)).toFixed(2)}`);
}

/** Baralho determinístico a partir de uma semente (fast-check dá a permutação). */
function permutar<T>(xs: T[], ordem: number[]): T[] {
  return xs
    .map((x, i) => ({ x, k: ordem[i % Math.max(ordem.length, 1)] ?? 0, i }))
    .sort((a, b) => a.k - b.k || b.i - a.i)
    .map(({ x }) => x);
}

describe('agregarPartidasVendaPOS — propriedades (ADR-0057 teste 1)', () => {
  it('documentos equilibrados → agregado equilibrado, Σ D = Σ C = Σ totais dos documentos', () => {
    fc.assert(
      fc.property(documentos, (docs) => {
        const entrada = docs.flatMap((d) => d.partidas);
        const totalDocs = docs.reduce((a, d) => a.plus(d.total), ZERO);
        const agregado = agregarPartidasVendaPOS(entrada);
        const sD = somaTipo(agregado, 'DEBITO');
        const sC = somaTipo(agregado, 'CREDITO');
        expect(sD.equals(sC), `Σ D ${sD} ≠ Σ C ${sC}`).toBe(true);
        expect(sD.equals(totalDocs), `Σ D ${sD} ≠ Σ totais ${totalDocs}`).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it('uma entrada por (contaId, tipo) distinto; valor = Σ exacta das entradas desse par; valores Decimal', () => {
    fc.assert(
      fc.property(partidasLivres, (livres) => {
        const entrada: Entrada[] = livres.map(({ contaId, tipo, c }) => ({ contaId, tipo, valor: emDecimal(c) }));
        const agregado = agregarPartidasVendaPOS(entrada);
        const esperado = somaPorChave(entrada);

        expect(agregado.length, 'uma entrada por par distinto').toBe(esperado.size);
        const vistas = new Set<string>();
        for (const p of agregado) {
          expect(p.valor, `valor de ${chave(p)} é Prisma.Decimal`).toBeInstanceOf(Prisma.Decimal);
          expect(vistas.has(chave(p)), `par ${chave(p)} repetido`).toBe(false);
          vistas.add(chave(p));
          const e = esperado.get(chave(p));
          expect(e, `par ${chave(p)} não estava na entrada`).toBeDefined();
          expect(p.valor.equals(e!), `${chave(p)}: ${p.valor} ≠ ${e}`).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('não compensa débito e crédito da mesma conta (o razão mantém movD e movC)', () => {
    fc.assert(
      fc.property(fc.constantFrom(...CONTAS_QUALQUER), centimos, centimos, (contaId, d, c) => {
        const agregado = agregarPartidasVendaPOS([
          { contaId, tipo: 'DEBITO', valor: emDecimal(d) },
          { contaId, tipo: 'CREDITO', valor: emDecimal(c) },
        ]);
        expect(serializar(agregado)).toEqual([
          `${contaId}|DEBITO|${emDecimal(d).toFixed(2)}`,
          `${contaId}|CREDITO|${emDecimal(c).toFixed(2)}`,
        ]);
      }),
      { numRuns: 100 },
    );
  });

  it('ordem determinística (DEBITO antes de CREDITO, contaId ascendente) e independente da ordem da entrada', () => {
    fc.assert(
      fc.property(partidasLivres, fc.array(fc.integer(), { minLength: 1, maxLength: 40 }), (livres, ordem) => {
        const entrada: Entrada[] = livres.map(({ contaId, tipo, c }) => ({ contaId, tipo, valor: emDecimal(c) }));
        const a = agregarPartidasVendaPOS(entrada);
        const b = agregarPartidasVendaPOS(permutar(entrada, ordem));
        const c = agregarPartidasVendaPOS([...entrada].reverse());
        expect(serializar(b), 'permutação da entrada muda o agregado').toEqual(serializar(a));
        expect(serializar(c), 'entrada invertida muda o agregado').toEqual(serializar(a));
        expect(serializar([...a].sort(ordemDoContrato)), 'ordem fora do contrato').toEqual(serializar(a));
      }),
      { numRuns: 300 },
    );
  });

  it('não muta a entrada', () => {
    fc.assert(
      fc.property(partidasLivres, (livres) => {
        const entrada: Entrada[] = livres.map(({ contaId, tipo, c }) => ({ contaId, tipo, valor: emDecimal(c).toFixed(2) }));
        const copia = JSON.stringify(entrada);
        agregarPartidasVendaPOS(entrada);
        expect(JSON.stringify(entrada)).toBe(copia);
      }),
      { numRuns: 50 },
    );
  });
});

describe('agregarPartidasVendaPOS — exemplos à mão', () => {
  it('lista vazia → nenhuma partida (nenhum lançamento)', () => {
    expect(agregarPartidasVendaPOS([])).toEqual([]);
  });

  it('três vendas (dinheiro, cartão, mista) e uma a crédito → somas por conta à mão', () => {
    // V1 dinheiro 1160 = 1000 (711) + 160 IVA
    // V2 cartão 580 = 500 (712) + 80 IVA
    // V3 dinheiro 300 + cartão 860 = 1000 (711) + 160 IVA
    // V4 crédito 116,58 = 100,50 (711) + 16,08 IVA
    const entrada: Entrada[] = [
      { contaId: 'c-111', tipo: 'DEBITO', valor: D('1160.00') },
      { contaId: 'c-711', tipo: 'CREDITO', valor: D('1000.00') },
      { contaId: 'c-44331', tipo: 'CREDITO', valor: D('160.00') },
      { contaId: 'c-121', tipo: 'DEBITO', valor: '580.00' },
      { contaId: 'c-712', tipo: 'CREDITO', valor: '500.00' },
      { contaId: 'c-44331', tipo: 'CREDITO', valor: '80.00' },
      { contaId: 'c-111', tipo: 'DEBITO', valor: D('300') },
      { contaId: 'c-121', tipo: 'DEBITO', valor: D('860') },
      { contaId: 'c-711', tipo: 'CREDITO', valor: D('1000') },
      { contaId: 'c-44331', tipo: 'CREDITO', valor: D('160') },
      { contaId: 'c-411', tipo: 'DEBITO', valor: '116.58' },
      { contaId: 'c-711', tipo: 'CREDITO', valor: '100.50' },
      { contaId: 'c-44331', tipo: 'CREDITO', valor: '16.08' },
    ];
    // D: 111 = 1160 + 300 = 1460 · 121 = 580 + 860 = 1440 · 411 = 116,58  → Σ 3016,58
    // C: 44331 = 160 + 80 + 160 + 16,08 = 416,08 · 711 = 1000 + 1000 + 100,50 = 2100,50 · 712 = 500 → Σ 3016,58
    expect(serializar(agregarPartidasVendaPOS(entrada))).toEqual([
      'c-111|DEBITO|1460.00',
      'c-121|DEBITO|1440.00',
      'c-411|DEBITO|116.58',
      'c-44331|CREDITO|416.08',
      'c-711|CREDITO|2100.50',
      'c-712|CREDITO|500.00',
    ]);
  });

  it('soma exacta sem erro de vírgula flutuante (0,10 + 0,20 = 0,30; 1/3 de cêntimo não aparece)', () => {
    const out = agregarPartidasVendaPOS([
      { contaId: 'c-111', tipo: 'DEBITO', valor: '0.10' },
      { contaId: 'c-111', tipo: 'DEBITO', valor: '0.20' },
      { contaId: 'c-711', tipo: 'CREDITO', valor: D('0.30') },
    ]);
    expect(out).toHaveLength(2);
    expect(out[0].valor.equals(D('0.30'))).toBe(true);
    expect(out[0].valor.toString()).toBe('0.3');
    expect(out[1].valor.equals(D('0.30'))).toBe(true);
  });
});
