/**
 * Núcleo puro da regularização de inventário (ADR-0042 passo 1 + adenda 2026-12-06, #764).
 * Golden à mão e propriedades: o lançamento equilibra, 211 fica a zero, 223 fica com o Ef.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { Prisma } from '@prisma/client';
import {
  valorizarInventario,
  montarRegularizacao,
  PGC_INVENTARIO,
  type ProdutoParaValorizar,
  type PartidaRegularizacao,
} from '../regularizacao-inventario.nucleo';

const D = (v: string | number) => new Prisma.Decimal(v);

function produto(p: Partial<ProdutoParaValorizar> & { produtoId: string }): ProdutoParaValorizar {
  return {
    quantidadeEi: D(0),
    valorEi: D(0),
    quantidadeRecebida: D(0),
    valorRecebido: D(0),
    quantidadeEf: D(0),
    ...p,
  };
}

function liquido(partidas: PartidaRegularizacao[], conta: string): Prisma.Decimal {
  return partidas
    .filter((p) => p.contaCodigo === conta)
    .reduce((s, p) => (p.tipo === 'DEBITO' ? s.plus(p.valor) : s.minus(p.valor)), D(0));
}

function totais(partidas: PartidaRegularizacao[]) {
  const d = partidas.filter((p) => p.tipo === 'DEBITO').reduce((s, p) => s.plus(p.valor), D(0));
  const c = partidas.filter((p) => p.tipo === 'CREDITO').reduce((s, p) => s.plus(p.valor), D(0));
  return { d, c };
}

describe('valorizarInventario — custo médio ponderado do período', () => {
  it('golden: médio do período, declarado, sem custo e sem stock final', () => {
    const r = valorizarInventario(
      [
        // A: Ei 10 a 100 + 20 recebidas a 130 → médio 120; Ef 12 → 1440
        produto({ produtoId: 'A', quantidadeEi: D(10), valorEi: D(1000), quantidadeRecebida: D(20), valorRecebido: D(2600), quantidadeEf: D(12) }),
        // B: só compras, vendeu tudo → Ef 0
        produto({ produtoId: 'B', quantidadeRecebida: D(5), valorRecebido: D(250), quantidadeEf: D(0) }),
        // C: stock sem compra nem Ei → custo declarado 40 → 120
        produto({ produtoId: 'C', quantidadeEf: D(3) }),
        // D: stock sem custo nenhum → recusado
        produto({ produtoId: 'D', quantidadeEf: D(2) }),
      ],
      new Map([['C', D(40)]]),
    );

    expect(r.semCusto).toEqual(['D']);
    const a = r.linhas.find((l) => l.produtoId === 'A')!;
    expect(a.custoUnitario.toString()).toBe('120');
    expect(a.valorEf.toString()).toBe('1440');
    expect(a.origemCusto).toBe('MEDIO_PERIODO');
    const b = r.linhas.find((l) => l.produtoId === 'B')!;
    expect(b.valorEf.toString()).toBe('0');
    const c = r.linhas.find((l) => l.produtoId === 'C')!;
    expect(c.origemCusto).toBe('DECLARADO');
    expect(c.valorEf.toString()).toBe('120');
    expect(r.valorEf.toString()).toBe('1560');
    expect(r.valorEi.toString()).toBe('1000');
  });

  it('o custo declarado não substitui o médio quando há compras ou Ei', () => {
    const r = valorizarInventario(
      [produto({ produtoId: 'A', quantidadeRecebida: D(4), valorRecebido: D(100), quantidadeEf: D(4) })],
      new Map([['A', D(999)]]),
    );
    expect(r.linhas[0].custoUnitario.toString()).toBe('25');
    expect(r.linhas[0].origemCusto).toBe('MEDIO_PERIODO');
  });

  it('uma só unidade de base (Ei + recebido = 1) já dá custo médio', () => {
    const v = valorizarInventario([produto({ produtoId: 'U', quantidadeRecebida: D(1), valorRecebido: D('12.5'), quantidadeEf: D(1) })], new Map());
    expect(v.semCusto).toEqual([]);
    expect(v.linhas[0].origemCusto).toBe('MEDIO_PERIODO');
    expect(v.valorEf.toString()).toBe('12.5');
  });

  it('devolve TODOS os produtos sem custo de uma vez', () => {
    const r = valorizarInventario(
      [produto({ produtoId: 'X', quantidadeEf: D(1) }), produto({ produtoId: 'Y', quantidadeEf: D(5) })],
      new Map(),
    );
    expect(r.semCusto).toEqual(['X', 'Y']);
  });

  it('propriedade: o custo médio fica entre o custo do Ei e o das compras', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1000 }),
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 1, max: 1000 }),
        fc.integer({ min: 1, max: 100_000 }),
        (qEi, cEi, qRec, cRec) => {
          const r = valorizarInventario(
            [produto({
              produtoId: 'P',
              quantidadeEi: D(qEi),
              valorEi: D(qEi).times(cEi),
              quantidadeRecebida: D(qRec),
              valorRecebido: D(qRec).times(cRec),
              quantidadeEf: D(1),
            })],
            new Map(),
          );
          const custo = r.linhas[0].custoUnitario;
          const lo = Math.min(cEi, cRec) - 0.000001;
          const hi = Math.max(cEi, cRec) + 0.000001;
          return custo.gte(lo) && custo.lte(hi);
        },
      ),
    );
  });
});

describe('montarRegularizacao — lançamento do período', () => {
  it('golden: regularização corrente (D 223 / C 211 compras; D 6112 / C 223 CMV)', () => {
    const r = montarRegularizacao({ valorEi: D(1000), valorEf: D(1560), saldo211: D(2850) });
    expect(r.compras.toString()).toBe('2850');
    expect(r.cmv.toString()).toBe('2290');
    expect(liquido(r.partidas, PGC_INVENTARIO.compras).toString()).toBe('-2850');
    expect(liquido(r.partidas, PGC_INVENTARIO.armazem).toString()).toBe('560'); // Ef − Ei
    expect(liquido(r.partidas, PGC_INVENTARIO.cmv).toString()).toBe('2290');
    expect(r.partidas.some((p) => p.contaCodigo === PGC_INVENTARIO.resultadosTransitados)).toBe(false);
  });

  it('golden: primeira regularização reconcilia o saldo antigo de 211 com o Ei declarado', () => {
    // B = 1500 (300 de exercícios encerrados), movimento do período = 2850, Ei = 1000 → Δ = 500
    const r = montarRegularizacao({
      valorEi: D(1000),
      valorEf: D(1560),
      saldo211: D(4350),
      inicial: { saldo211Anterior: D(1500), saldo211ExerciciosEncerrados: D(300) },
    });
    expect(r.compras.toString()).toBe('2850');
    expect(r.cmv.toString()).toBe('2290');
    expect(r.ajusteResultadosTransitados.toString()).toBe('300');
    expect(r.ajusteCusto.toString()).toBe('200');
    expect(liquido(r.partidas, PGC_INVENTARIO.compras).toString()).toBe('-4350');
    expect(liquido(r.partidas, PGC_INVENTARIO.armazem).toString()).toBe('1560'); // Ef
    expect(liquido(r.partidas, PGC_INVENTARIO.cmv).toString()).toBe('2490'); // 2290 + 200
    expect(liquido(r.partidas, PGC_INVENTARIO.resultadosTransitados).toString()).toBe('300');
  });

  it('primeira regularização com Δ de cêntimos vai a 59 até aos encerrados e o resto a 6112', () => {
    const r = montarRegularizacao({
      valorEi: D('999.5'),
      valorEf: D(0),
      saldo211: D(1000),
      inicial: { saldo211Anterior: D(1000), saldo211ExerciciosEncerrados: D('0.2') },
    });
    expect(r.ajusteResultadosTransitados.toString()).toBe('0.2');
    expect(r.ajusteCusto.toString()).toBe('0.3');
  });

  it('primeira regularização com Ei acima das compras lançadas credita 59', () => {
    const r = montarRegularizacao({
      valorEi: D(800),
      valorEf: D(800),
      saldo211: D(500),
      inicial: { saldo211Anterior: D(500), saldo211ExerciciosEncerrados: D(0) },
    });
    expect(r.ajusteResultadosTransitados.toString()).toBe('-300');
    expect(r.ajusteCusto.toString()).toBe('0');
    expect(liquido(r.partidas, PGC_INVENTARIO.resultadosTransitados).toString()).toBe('-300');
    expect(r.cmv.toString()).toBe('0');
  });

  it('CMV negativo inverte as partidas em vez de recusar', () => {
    const r = montarRegularizacao({ valorEi: D(0), valorEf: D(300), saldo211: D(100) });
    expect(r.cmv.toString()).toBe('-200');
    const p6112 = r.partidas.filter((p) => p.contaCodigo === PGC_INVENTARIO.cmv);
    expect(p6112).toHaveLength(1);
    expect(p6112[0].tipo).toBe('CREDITO');
    expect(p6112[0].valor.toString()).toBe('200');
  });

  it('tudo a zero não produz partidas', () => {
    const r = montarRegularizacao({ valorEi: D(0), valorEf: D(0), saldo211: D(0) });
    expect(r.partidas).toEqual([]);
  });

  const cent = fc.integer({ min: -10_000_000, max: 10_000_000 }).map((n) => D(n).dividedBy(100));
  const naoNeg = fc.integer({ min: 0, max: 10_000_000 }).map((n) => D(n).dividedBy(100));

  it('propriedade: equilibra, 211 a zero, 223 = Ef (inicial) ou Ef − Ei, valores positivos', () => {
    fc.assert(
      fc.property(naoNeg, naoNeg, cent, fc.option(fc.tuple(cent, cent)), (ei, ef, s211, ini) => {
        const r = montarRegularizacao({
          valorEi: ei,
          valorEf: ef,
          saldo211: s211,
          inicial: ini ? { saldo211Anterior: ini[0], saldo211ExerciciosEncerrados: ini[1] } : undefined,
        });
        const { d, c } = totais(r.partidas);
        const esperado223 = ini ? ef : ef.minus(ei);
        return (
          d.equals(c) &&
          liquido(r.partidas, PGC_INVENTARIO.compras).equals(s211.negated()) &&
          liquido(r.partidas, PGC_INVENTARIO.armazem).equals(esperado223) &&
          r.partidas.every((p) => p.valor.gt(0))
        );
      }),
    );
  });
});
