/**
 * #742 (TST-07) — oráculo do cálculo de comissão REAL (`calcularComissaoPura`, `comissao-calculo.ts`).
 *
 * Antes este ficheiro reimplementava o cálculo numa cópia local e passava fosse qual fosse o
 * serviço. Agora importa a função de produção que o `ComissaoService.calcularComissao` chama
 * (a delegação está provada no fim do ficheiro, com a BD dobrada).
 *
 * Contrato (o do serviço, não o da cópia antiga):
 *   - As regras chegam JÁ filtradas (activas, do vendedor ou globais) e ordenadas por prioridade:
 *     a função não filtra por `ativa` nem por vendedor nas regras especiais — isso é do chamador.
 *   - Base: 5 % («Comissão Base Padrão»), ou o `percentualBase` da primeira FIXA DO PRÓPRIO
 *     vendedor; sem ela, a da primeira FIXA global (`vendedorId` null, #815); a FIXA de outro
 *     vendedor nunca é base.
 *   - Limites: uma regra fora de [valorMinimo, valorMaximo] (inclusivos) é ignorada. Os limites
 *     são `Decimal` da BD; `0` é um valor (um `Decimal` é sempre verdadeiro), `null` é «sem limite».
 *   - ESCALONADA substitui o percentual só se tiver `valorMinimo` e a venda o atingir.
 *   - POR_META soma `percentualBonus` ao percentual e `valor × bónus / 100` à comissão.
 *   - POR_PERIODO compara dias civis de Maputo (`hoje` é `aaaa-mm-dd`).
 *   - Devolve `Prisma.Decimal` e as linhas de `detalhes`.
 *
 * Escrito pelo verificador; um agente de implementação que o altere é BLOCKER.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fc from 'fast-check';
import { Prisma } from '@prisma/client';

const Decimal = Prisma.Decimal;

// --- BD dobrada (só para a prova de delegação; o núcleo puro não a usa) ---------------------
const bd = vi.hoisted(() => ({
  regras: [] as unknown[],
  somaValorBaseMes: null as string | null,
}));

vi.mock('@/server/db/client', () => {
  const regraComissao = { findMany: vi.fn(async () => bd.regras) };
  const comissao = {
    aggregate: vi.fn(async () => ({
      _sum: { valorComissao: null, valorBase: bd.somaValorBaseMes },
    })),
    findMany: vi.fn(async () => []),
  };
  const cliente = { regraComissao, comissao };
  return { prisma: cliente, prismaBase: cliente };
});

// Espião sobre a função REAL: a delegação chama-a e o resultado é o dela.
vi.mock('../comissao-calculo', async (importOriginal) => {
  const real = await importOriginal<typeof import('../comissao-calculo')>();
  return { ...real, calcularComissaoPura: vi.fn(real.calcularComissaoPura) };
});

import {
  calcularComissaoPura,
  precisaMetaMensal,
  type RegraParaCalculoComissao,
} from '../comissao-calculo';
import { comissaoService } from '../comissao.service';
import { prisma } from '@/server/db/client';

// ---------------------------------------------------------------------------
// Dados de teste
// ---------------------------------------------------------------------------

const VENDEDOR = 'cvendedor742';
const OUTRO_VENDEDOR = 'coutro742';
const HOJE = '2026-06-15';

function regra(p: Partial<Omit<RegraParaCalculoComissao, 'percentualBase' | 'percentualBonus' | 'valorMinimo' | 'valorMaximo' | 'metaPercentual'>> & {
  percentualBase?: number | string;
  percentualBonus?: number | string | null;
  valorMinimo?: number | string | null;
  valorMaximo?: number | string | null;
  metaPercentual?: number | string | null;
}): RegraParaCalculoComissao {
  const d = (v: number | string | null | undefined) => (v == null ? null : new Decimal(v));
  return {
    nome: p.nome ?? 'Regra',
    tipo: p.tipo ?? 'FIXA',
    vendedorId: p.vendedorId === undefined ? VENDEDOR : p.vendedorId,
    categoriaId: p.categoriaId ?? null,
    percentualBase: new Decimal(p.percentualBase ?? 5),
    percentualBonus: d(p.percentualBonus),
    valorMinimo: d(p.valorMinimo),
    valorMaximo: d(p.valorMaximo),
    metaPercentual: d(p.metaPercentual),
    dataInicio: p.dataInicio ?? null,
    dataFim: p.dataFim ?? null,
  };
}

const regraBase = regra({ nome: 'Base 5%', tipo: 'FIXA', percentualBase: 5 });
const regraEscalonada = regra({
  nome: 'Escalonada 7%', tipo: 'ESCALONADA', percentualBase: 7, valorMinimo: 50000,
});
const regraMeta = regra({
  nome: 'Bónus Meta', tipo: 'POR_META', percentualBase: 5, percentualBonus: 2, metaPercentual: 100,
});

function calcular(
  valor: number | string,
  regras: RegraParaCalculoComissao[],
  opts: { itens?: Array<{ categoriaId: string; valor: number | string }>; meta?: number; hoje?: string } = {},
) {
  return calcularComissaoPura(VENDEDOR, valor, regras, opts.itens, opts.meta ?? 0, opts.hoje ?? HOJE);
}

// ---------------------------------------------------------------------------
// Exemplo fixo — bónus de 10 % (critério de aceitação do #742)
// ---------------------------------------------------------------------------

describe('exemplo fixo: FIXA 5 % + bónus de meta 10 %', () => {
  const bonus10 = regra({
    nome: 'Bónus Meta 10%', tipo: 'POR_META', percentualBase: 5, percentualBonus: 10, metaPercentual: 100,
  });

  it('venda de 20 000 MT com a meta a 100 % → 15 % e 3 000,00 MT exactos', () => {
    const r = calcular('20000', [regraBase, bonus10], { meta: 100 });
    expect(r.percentualFinal.toFixed(6)).toBe('15.000000');
    expect(r.valorComissao.toFixed(2)).toBe('3000.00');
    expect(r.regrasAplicadas).toEqual(['Base 5%', 'Bónus Meta 10%']);
    expect(r.detalhes).toEqual(['Base: 5.00%', 'Bónus Meta 10%: +10.00% (meta 100% ≥ 100%)']);
  });

  it('meta a 99,99 % → sem bónus: 5 % e 1 000,00 MT', () => {
    const r = calcular('20000', [regraBase, bonus10], { meta: 99.99 });
    expect(r.percentualFinal.toFixed(6)).toBe('5.000000');
    expect(r.valorComissao.toFixed(2)).toBe('1000.00');
    expect(r.regrasAplicadas).toEqual(['Base 5%']);
  });
});

// ---------------------------------------------------------------------------
// Unit tests
// ---------------------------------------------------------------------------

describe('calcularComissaoPura', () => {
  it('sem FIXA do vendedor → 5 % «Comissão Base Padrão»', () => {
    const r = calcular(10000, []);
    expect(r.percentualFinal.toString()).toBe('5');
    expect(r.valorComissao.toString()).toBe('500');
    expect(r.regrasAplicadas).toEqual(['Comissão Base Padrão']);
    expect(r.detalhes).toEqual(['Padrão: 5.00%']);
  });

  it('FIXA do vendedor define a base', () => {
    const r = calcular(10000, [regra({ nome: 'Base 6%', percentualBase: 6 })]);
    expect(r.percentualFinal.toString()).toBe('6');
    expect(r.valorComissao.toString()).toBe('600');
    expect(r.regrasAplicadas).toEqual(['Base 6%']);
  });

  it('escalão 7 % aplica-se quando venda ≥ valorMinimo', () => {
    const r = calcular(60000, [regraBase, regraEscalonada]);
    expect(r.percentualFinal.toString()).toBe('7');
    expect(r.valorComissao.toString()).toBe('4200');
    expect(r.detalhes[1]).toBe('Escalonada 7%: 7.00% (venda ≥ MT 50000.00)');
  });

  it('escalão 7 % NÃO se aplica quando venda < valorMinimo', () => {
    const r = calcular(30000, [regraBase, regraEscalonada]);
    expect(r.percentualFinal.toString()).toBe('5');
    expect(r.valorComissao.toString()).toBe('1500');
  });

  it('bónus de meta NÃO se aplica com meta insuficiente', () => {
    const r = calcular(10000, [regraBase, regraMeta], { meta: 80 });
    expect(r.percentualFinal.toString()).toBe('5');
    expect(r.regrasAplicadas).not.toContain('Bónus Meta');
  });

  it('POR_META sem metaPercentual exige 100 %', () => {
    const semMinimo = regra({ nome: 'Meta s/ mínimo', tipo: 'POR_META', percentualBonus: 2 });
    expect(calcular(10000, [regraBase, semMinimo], { meta: 99 }).percentualFinal.toString()).toBe('5');
    expect(calcular(10000, [regraBase, semMinimo], { meta: 100 }).percentualFinal.toString()).toBe('7');
  });

  // #869: este caso dizia 10 % / 500 MT — só o item da categoria contava e o resto da venda
  // ficava sem comissão. Decisão do dono do produto (2026-12-13): o resto segue a regra geral.
  // T = 6 000, F = 1 000 → resto = 10 000 × 1 000 / 6 000 = 1 666,67 × 5 % = 83,33;
  // categoria = 5 000 × 10 % = 500 → 583,33; percentual = 583,333…/10 000 × 100 = 5,833333.
  it('regra por categoria: categoria ao seu percentual, o resto da venda à regra geral (#869)', () => {
    const categ = regra({
      nome: 'Categoria Premium', tipo: 'POR_CATEGORIA', categoriaId: 'cat-premium', percentualBase: 10,
    });
    const r = calcular(10000, [regraBase, categ], {
      itens: [{ categoriaId: 'outra', valor: 1000 }, { categoriaId: 'cat-premium', valor: 5000 }],
    });
    expect(r.valorComissao.toFixed(2)).toBe('583.33');
    expect(r.percentualFinal.toString()).toBe('5.833333');
    expect(r.regrasAplicadas).toContain('Categoria Premium');
  });

  it('regra por categoria sem item da categoria (ou sem itens) não se aplica', () => {
    const categ = regra({
      nome: 'Categoria Premium', tipo: 'POR_CATEGORIA', categoriaId: 'cat-premium', percentualBase: 10,
    });
    expect(calcular(10000, [regraBase, categ]).valorComissao.toString()).toBe('500');
    expect(
      calcular(10000, [regraBase, categ], { itens: [{ categoriaId: 'outra', valor: 9000 }] })
        .valorComissao.toString(),
    ).toBe('500');
  });

  it('venda de 0 → comissão 0', () => {
    expect(calcular(0, [regraBase]).valorComissao.isZero()).toBe(true);
  });

  it('a ordem das regras é a prioridade: a última que se aplica decide o percentual', () => {
    const esc8 = regra({ nome: 'Esc 8%', tipo: 'ESCALONADA', percentualBase: 8, valorMinimo: 1000 });
    const esc6 = regra({ nome: 'Esc 6%', tipo: 'ESCALONADA', percentualBase: 6, valorMinimo: 1000 });
    expect(calcular(5000, [regraBase, esc8, esc6]).percentualFinal.toString()).toBe('6');
    expect(calcular(5000, [regraBase, esc6, esc8]).percentualFinal.toString()).toBe('8');
  });
});

// ---------------------------------------------------------------------------
// #869 — venda mista: a POR_CATEGORIA aplica-se à SOMA dos itens da categoria; o resto da venda
// segue a regra geral (P). Os itens vêm sem IVA e o valor da venda com IVA, por isso a base do
// resto é proporcional: valor × F / T (T = Σ itens, F = Σ itens sem POR_CATEGORIA aplicada).
// Números escritos à mão a partir do contrato, não da implementação.
// ---------------------------------------------------------------------------

describe('#869 POR_CATEGORIA em venda mista', () => {
  const premium10 = regra({
    nome: 'Premium 10%', tipo: 'POR_CATEGORIA', categoriaId: 'cat-premium', percentualBase: 10,
  });

  it('vários itens da mesma categoria somam-se', () => {
    // T = 10 000, F = 5 000 → resto 10 000 × ½ × 5 % = 250; categoria (2 000 + 3 000) × 10 % = 500.
    const r = calcular('10000', [regraBase, premium10], {
      itens: [
        { categoriaId: 'cat-premium', valor: 2000 },
        { categoriaId: 'outra', valor: 5000 },
        { categoriaId: 'cat-premium', valor: 3000 },
      ],
    });
    expect(r.valorComissao.toFixed(2)).toBe('750.00');
    expect(r.percentualFinal.toString()).toBe('7.5');
    expect(r.regrasAplicadas).toContain('Premium 10%');
  });

  it('venda mista com IVA: o resto, proporcional ao valor com IVA, vai a P', () => {
    // valor 11 600 (16 % IVA sobre 10 000); T = 10 000, F = 4 000 → resto 4 640 × 5 % = 232;
    // categoria 6 000 × 10 % = 600 → 832; percentual 832 / 11 600 × 100 = 7,172413793… → 7,172414.
    const r = calcular('11600', [regraBase, premium10], {
      itens: [{ categoriaId: 'outra', valor: 4000 }, { categoriaId: 'cat-premium', valor: 6000 }],
    });
    expect(r.valorComissao.toFixed(2)).toBe('832.00');
    expect(r.percentualFinal.toString()).toBe('7.172414');
  });

  it('P é a da ESCALONADA quando a venda atinge o escalão', () => {
    // valor 60 000 ≥ 50 000 → P = 7; T = 60 000, F = 30 000 → 30 000 × 7 % = 2 100; cat 3 000 → 5 100.
    const r = calcular('60000', [regraBase, regraEscalonada, premium10], {
      itens: [{ categoriaId: 'outra', valor: 30000 }, { categoriaId: 'cat-premium', valor: 30000 }],
    });
    expect(r.valorComissao.toFixed(2)).toBe('5100.00');
    expect(r.percentualFinal.toString()).toBe('8.5');
  });

  it('todos os itens na categoria → resto 0', () => {
    // F = 0 → resto 0; categoria 10 000 × 10 % = 1 000; percentual 1 000 / 11 600 × 100 = 8,620689655… → 8,62069.
    const r = calcular('11600', [regraBase, premium10], {
      itens: [{ categoriaId: 'cat-premium', valor: 4000 }, { categoriaId: 'cat-premium', valor: 6000 }],
    });
    expect(r.valorComissao.toFixed(2)).toBe('1000.00');
    expect(r.percentualFinal.toString()).toBe('8.62069');
  });

  it('duas categorias com duas regras aplicam-se cada uma', () => {
    const basico3 = regra({
      nome: 'Básico 3%', tipo: 'POR_CATEGORIA', categoriaId: 'cat-basico', percentualBase: 3,
    });
    // T = 20 000, F = 10 000 → resto 10 000 × 5 % = 500; premium 5 000 × 10 % = 500; básico 5 000 × 3 % = 150.
    const r = calcular('20000', [regraBase, premium10, basico3], {
      itens: [
        { categoriaId: 'cat-premium', valor: 5000 },
        { categoriaId: 'cat-basico', valor: 5000 },
        { categoriaId: 'outra', valor: 10000 },
      ],
    });
    expect(r.valorComissao.toFixed(2)).toBe('1150.00');
    expect(r.percentualFinal.toString()).toBe('5.75');
    expect(r.regrasAplicadas).toEqual(expect.arrayContaining(['Premium 10%', 'Básico 3%']));
  });

  it('mesma categoria com duas regras → vale a última pela prioridade', () => {
    const premium4 = regra({
      nome: 'Premium 4%', tipo: 'POR_CATEGORIA', categoriaId: 'cat-premium', percentualBase: 4,
    });
    const itens = [{ categoriaId: 'cat-premium', valor: 4000 }, { categoriaId: 'outra', valor: 6000 }];
    // resto 6 000 × 5 % = 300 em ambos.
    const a = calcular('10000', [regraBase, premium10, premium4], { itens });
    expect(a.valorComissao.toFixed(2)).toBe('460.00'); // 300 + 4 000 × 4 %
    expect(a.regrasAplicadas).toContain('Premium 4%');
    expect(a.regrasAplicadas).not.toContain('Premium 10%');

    const b = calcular('10000', [regraBase, premium4, premium10], { itens });
    expect(b.valorComissao.toFixed(2)).toBe('700.00'); // 300 + 4 000 × 10 %
    expect(b.regrasAplicadas).toContain('Premium 10%');
    expect(b.regrasAplicadas).not.toContain('Premium 4%');
  });

  it('o bónus POR_META entra só no resto (P = base + bónus), não na categoria', () => {
    // P = 5 + 2 = 7; T = 10 000, F = 5 000 → resto 5 000 × 7 % = 350; categoria 5 000 × 10 % = 500 → 850.
    const r = calcular('10000', [regraBase, regraMeta, premium10], {
      meta: 100,
      itens: [{ categoriaId: 'cat-premium', valor: 5000 }, { categoriaId: 'outra', valor: 5000 }],
    });
    expect(r.valorComissao.toFixed(2)).toBe('850.00');
    expect(r.percentualFinal.toString()).toBe('8.5');
  });

  it('POR_CATEGORIA fora dos limites do valor da VENDA é ignorada', () => {
    const premiumAte5k = regra({
      nome: 'Premium até 5k', tipo: 'POR_CATEGORIA', categoriaId: 'cat-premium', percentualBase: 10,
      valorMaximo: 5000,
    });
    // venda 10 000 > 5 000 → só a regra geral: 10 000 × 5 % = 500.
    const r = calcular('10000', [regraBase, premiumAte5k], {
      itens: [{ categoriaId: 'cat-premium', valor: 4000 }, { categoriaId: 'outra', valor: 6000 }],
    });
    expect(r.valorComissao.toFixed(2)).toBe('500.00');
    expect(r.percentualFinal.toString()).toBe('5');
    expect(r.regrasAplicadas).not.toContain('Premium até 5k');
  });

  it('T = 0 (itens a zero) não rebenta: resto 0, categoria 0', () => {
    let r!: ReturnType<typeof calcular>;
    expect(() => {
      r = calcular('1000', [regraBase, premium10], { itens: [{ categoriaId: 'cat-premium', valor: 0 }] });
    }).not.toThrow();
    expect(r.valorComissao.isZero()).toBe(true);
    expect(r.percentualFinal.isZero()).toBe(true);
  });

  it('venda de 0 com POR_CATEGORIA aplicada não rebenta e mantém P', () => {
    let r!: ReturnType<typeof calcular>;
    expect(() => {
      r = calcular('0', [regraBase, premium10], {
        itens: [{ categoriaId: 'cat-premium', valor: 0 }, { categoriaId: 'outra', valor: 0 }],
      });
    }).not.toThrow();
    expect(r.valorComissao.isZero()).toBe(true);
    expect(r.percentualFinal.toString()).toBe('5');
  });

  it('[property] uma categoria aplicada: comissão = valor × F / T × P / 100 + C × pct / 100', () => {
    const centimos = fc.integer({ min: 1, max: 100_000_000 }).map((c) => new Decimal(c).div(100));
    const pct = fc.integer({ min: 0, max: 10000 }).map((c) => new Decimal(c).div(100));
    fc.assert(
      fc.property(
        centimos,
        pct,
        pct,
        fc.array(centimos, { minLength: 1, maxLength: 5 }),
        fc.array(fc.tuple(fc.constantFrom('outra', 'outra-2'), centimos), { maxLength: 5 }),
        (valor, p, pc, daCategoria, fora) => {
          const base = { ...regraBase, percentualBase: p };
          const cat = { ...premium10, percentualBase: pc };
          const itens = [
            ...daCategoria.map((v) => ({ categoriaId: 'cat-premium', valor: v.toString() })),
            ...fora.map(([c, v]) => ({ categoriaId: c, valor: v.toString() })),
          ];
          const C = daCategoria.reduce((s, v) => s.plus(v), new Decimal(0));
          const F = fora.reduce((s, [, v]) => s.plus(v), new Decimal(0));
          const T = C.plus(F);
          const esperado = valor.mul(F).div(T).mul(p).div(100).plus(C.mul(pc).div(100));

          const r = calcularComissaoPura(VENDEDOR, valor, [base, cat], itens, 0, HOJE);
          expect(r.valorComissao).toBeInstanceOf(Decimal);
          expect(r.valorComissao.minus(esperado).abs().lessThan('1e-8')).toBe(true);
          expect(r.percentualFinal.toString()).toBe(
            esperado.mul(100).div(valor).toDecimalPlaces(6).toString(),
          );
          expect(r.regrasAplicadas).toContain('Premium 10%');
        },
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// Divergência 1 — vendedor: a base é só a FIXA do próprio vendedor
// ---------------------------------------------------------------------------

describe('vendedor da regra FIXA', () => {
  it('a FIXA de outro vendedor nunca é base, mesmo sendo a primeira', () => {
    const alheia = regra({ nome: 'Base alheia 9%', percentualBase: 9, vendedorId: OUTRO_VENDEDOR });
    const r = calcular(10000, [alheia]);
    expect(r.percentualFinal.toString()).toBe('5');
    expect(r.regrasAplicadas).toEqual(['Comissão Base Padrão']);
  });

  it('com a alheia à frente, a base é a do próprio vendedor', () => {
    const alheia = regra({ nome: 'Base alheia 9%', percentualBase: 9, vendedorId: OUTRO_VENDEDOR });
    const propria = regra({ nome: 'Base própria 6%', percentualBase: 6 });
    const r = calcular(10000, [alheia, propria]);
    expect(r.percentualFinal.toString()).toBe('6');
    expect(r.valorComissao.toString()).toBe('600');
    expect(r.regrasAplicadas).toEqual(['Base própria 6%']);
  });

  it('duas FIXA do vendedor → vale a primeira (maior prioridade)', () => {
    const r = calcular(10000, [
      regra({ nome: 'Primeira 6%', percentualBase: 6 }),
      regra({ nome: 'Segunda 8%', percentualBase: 8 }),
    ]);
    expect(r.percentualFinal.toString()).toBe('6');
    expect(r.regrasAplicadas).toEqual(['Primeira 6%']);
  });
});

// ---------------------------------------------------------------------------
// Divergência 4 — limites como Decimal: 0 é valor, null é «sem limite»; limites inclusivos
// ---------------------------------------------------------------------------

describe('limites [valorMinimo, valorMaximo]', () => {
  it('ESCALONADA com valorMinimo = 0 aplica-se a qualquer venda', () => {
    const esc = regra({ nome: 'Esc desde 0', tipo: 'ESCALONADA', percentualBase: 7, valorMinimo: 0 });
    expect(calcular('0.01', [regraBase, esc]).percentualFinal.toString()).toBe('7');
    expect(calcular(0, [regraBase, esc]).regrasAplicadas).toContain('Esc desde 0');
  });

  it('ESCALONADA sem valorMinimo (null) nunca se aplica', () => {
    const esc = regra({ nome: 'Esc sem mínimo', tipo: 'ESCALONADA', percentualBase: 7 });
    const r = calcular(1_000_000, [regraBase, esc]);
    expect(r.percentualFinal.toString()).toBe('5');
    expect(r.regrasAplicadas).not.toContain('Esc sem mínimo');
  });

  it('valorMinimo é inclusivo: venda = mínimo aplica, mínimo − 0,01 não', () => {
    expect(calcular('50000', [regraBase, regraEscalonada]).percentualFinal.toString()).toBe('7');
    expect(calcular('49999.99', [regraBase, regraEscalonada]).percentualFinal.toString()).toBe('5');
  });

  it('valorMaximo é inclusivo: venda = máximo aplica, máximo + 0,01 exclui', () => {
    const esc = regra({
      nome: 'Esc 1k-10k', tipo: 'ESCALONADA', percentualBase: 7, valorMinimo: 1000, valorMaximo: 10000,
    });
    expect(calcular('10000', [regraBase, esc]).percentualFinal.toString()).toBe('7');
    expect(calcular('10000.01', [regraBase, esc]).percentualFinal.toString()).toBe('5');
  });

  it('o tecto exclui qualquer tipo de regra (aqui, POR_META)', () => {
    const meta = regra({
      nome: 'Meta até 5k', tipo: 'POR_META', percentualBonus: 2, metaPercentual: 100, valorMaximo: 5000,
    });
    expect(calcular(5000, [regraBase, meta], { meta: 100 }).percentualFinal.toString()).toBe('7');
    expect(calcular(5001, [regraBase, meta], { meta: 100 }).percentualFinal.toString()).toBe('5');
  });

  it('valorMaximo null = sem tecto', () => {
    const esc = regra({ nome: 'Esc sem tecto', tipo: 'ESCALONADA', percentualBase: 7, valorMinimo: 1 });
    expect(calcular('999999999.99', [regraBase, esc]).percentualFinal.toString()).toBe('7');
  });

  it('valorMaximo = 0 é um tecto de 0: exclui qualquer venda positiva (não é «sem tecto»)', () => {
    const esc = regra({
      nome: 'Esc tecto 0', tipo: 'ESCALONADA', percentualBase: 7, valorMinimo: 0, valorMaximo: 0,
    });
    expect(calcular('0.01', [regraBase, esc]).percentualFinal.toString()).toBe('5');
    expect(calcular(0, [regraBase, esc]).percentualFinal.toString()).toBe('7');
  });
});

// ---------------------------------------------------------------------------
// Divergência 5 — POR_PERIODO por dia civil de Maputo
// ---------------------------------------------------------------------------

describe('POR_PERIODO — dias civis de Maputo', () => {
  // Junho de 2026 gravado pelo schema novo (instantes de Maputo) e pelo antigo (meia-noite UTC).
  const nova = regra({
    nome: 'Junho', tipo: 'POR_PERIODO', percentualBase: 8,
    dataInicio: new Date('2026-05-31T22:00:00.000Z'), dataFim: new Date('2026-06-30T21:59:59.999Z'),
  });
  const legada = regra({
    nome: 'Junho legada', tipo: 'POR_PERIODO', percentualBase: 8,
    dataInicio: new Date('2026-06-01T00:00:00.000Z'), dataFim: new Date('2026-06-30T00:00:00.000Z'),
  });

  it.each([
    ['2026-05-31', '5'],
    ['2026-06-01', '8'],
    ['2026-06-15', '8'],
    ['2026-06-30', '8'],
    ['2026-07-01', '5'],
  ])('hoje %s → %s %%', (hoje, esperado) => {
    expect(calcular(10000, [regraBase, nova], { hoje }).percentualFinal.toString()).toBe(esperado);
    expect(calcular(10000, [regraBase, legada], { hoje }).percentualFinal.toString()).toBe(esperado);
  });

  it('sem dataInicio ou sem dataFim não se aplica', () => {
    const semFim = regra({
      nome: 'Sem fim', tipo: 'POR_PERIODO', percentualBase: 8, dataInicio: new Date('2026-01-01T00:00:00Z'),
    });
    expect(calcular(10000, [regraBase, semFim]).percentualFinal.toString()).toBe('5');
  });

  it('detalhe do período especial', () => {
    expect(calcular(10000, [regraBase, nova]).detalhes).toEqual([
      'Base: 5.00%',
      'Junho: 8.00% (período especial)',
    ]);
  });
});

// ---------------------------------------------------------------------------
// precisaMetaMensal
// ---------------------------------------------------------------------------

describe('precisaMetaMensal', () => {
  it('só com POR_META com bónus', () => {
    expect(precisaMetaMensal([regraBase, regraEscalonada])).toBe(false);
    expect(precisaMetaMensal([regraBase, regra({ tipo: 'POR_META', percentualBonus: null })])).toBe(false);
    expect(precisaMetaMensal([regraBase, regraMeta])).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Property tests (semântica real)
// ---------------------------------------------------------------------------

describe('[property] cálculo de comissão', () => {
  // Cêntimos inteiros → string decimal exacta (sem floats).
  const valorArb = fc.integer({ min: 1, max: 100_000_000 }).map((c) => new Decimal(c).div(100));
  const pctArb = fc.integer({ min: 0, max: 10000 }).map((c) => new Decimal(c).div(100)); // 0..100 %

  const regraEspecialArb = fc.record({
    tipo: fc.constantFrom('FIXA', 'ESCALONADA', 'POR_META', 'POR_PERIODO') as fc.Arbitrary<
      RegraParaCalculoComissao['tipo']
    >,
    vendedorId: fc.constantFrom<string | null>(VENDEDOR, OUTRO_VENDEDOR, null),
    percentualBase: pctArb,
    percentualBonus: fc.option(pctArb, { nil: null }),
    valorMinimo: fc.option(valorArb, { nil: null }),
    valorMaximo: fc.option(valorArb, { nil: null }),
  }).map((r) => ({
    ...regra({ nome: `R-${r.tipo}`, tipo: r.tipo, vendedorId: r.vendedorId }),
    percentualBase: r.percentualBase,
    percentualBonus: r.percentualBonus,
    valorMinimo: r.valorMinimo,
    valorMaximo: r.valorMaximo,
    dataInicio: new Date('2026-06-01T00:00:00Z'),
    dataFim: new Date('2026-06-30T00:00:00Z'),
  }));

  it('[property] devolve Decimal, comissão ≥ 0 e comissão = valor × percentual / 100 (sem POR_CATEGORIA)', () => {
    fc.assert(
      fc.property(
        valorArb,
        fc.array(regraEspecialArb, { maxLength: 6 }),
        fc.integer({ min: 0, max: 200 }),
        (valor, regras, meta) => {
          const r = calcularComissaoPura(VENDEDOR, valor, regras, undefined, meta, HOJE);
          expect(r.valorComissao).toBeInstanceOf(Decimal);
          expect(r.percentualFinal).toBeInstanceOf(Decimal);
          expect(r.valorComissao.isNegative()).toBe(false);
          expect(r.valorComissao.toDecimalPlaces(8).toString()).toBe(
            valor.mul(r.percentualFinal).div(100).toDecimalPlaces(8).toString(),
          );
          expect(r.detalhes.length).toBe(r.regrasAplicadas.length);
        },
      ),
    );
  });

  it('[property] só FIXA de outros vendedores → sempre 5 % padrão', () => {
    fc.assert(
      fc.property(valorArb, fc.array(pctArb, { minLength: 1, maxLength: 4 }), (valor, pcts) => {
        const alheias = pcts.map((p, i) => ({
          ...regra({ nome: `Alheia ${i}`, vendedorId: OUTRO_VENDEDOR }),
          percentualBase: p,
        }));
        const r = calcularComissaoPura(VENDEDOR, valor, alheias, undefined, 0, HOJE);
        expect(r.percentualFinal.toString()).toBe('5');
        expect(r.regrasAplicadas).toEqual(['Comissão Base Padrão']);
      }),
    );
  });

  it('[property] escalonada 7 % ≥ base 5 % para venda ≥ limiar', () => {
    fc.assert(
      fc.property(fc.integer({ min: 5_000_000, max: 100_000_000 }), (cent) => {
        const valor = new Decimal(cent).div(100);
        const base = calcular(valor.toString(), [regraBase]).valorComissao;
        const esc = calcular(valor.toString(), [regraBase, regraEscalonada]).valorComissao;
        expect(esc.greaterThanOrEqualTo(base)).toBe(true);
      }),
    );
  });

  it('[property] bónus de meta soma exactamente valor × bónus / 100', () => {
    fc.assert(
      fc.property(valorArb, pctArb, (valor, bonus) => {
        const metaR = { ...regraMeta, percentualBonus: bonus };
        const sem = calcular(valor.toString(), [regraBase], { meta: 100 }).valorComissao;
        const com = calcular(valor.toString(), [regraBase, metaR], { meta: 100 }).valorComissao;
        expect(com.minus(sem).toString()).toBe(valor.mul(bonus).div(100).toString());
      }),
    );
  });

  it('[property] monótona no valor da venda (mesmas regras)', () => {
    fc.assert(
      fc.property(
        fc.tuple(valorArb, valorArb).filter(([a, b]) => a.lessThan(b)),
        ([menor, maior]) => {
          const cMenor = calcular(menor.toString(), [regraBase, regraMeta], { meta: 100 }).valorComissao;
          const cMaior = calcular(maior.toString(), [regraBase, regraMeta], { meta: 100 }).valorComissao;
          expect(cMaior.greaterThanOrEqualTo(cMenor)).toBe(true);
        },
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// Delegação — ComissaoService.calcularComissao chama a função pura (BD dobrada)
// ---------------------------------------------------------------------------

describe('ComissaoService.calcularComissao delega em calcularComissaoPura', () => {
  const ctx = { tenantId: 'tenant-742', userId: VENDEDOR };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(calcularComissaoPura).mockClear();
    vi.mocked(prisma.regraComissao.findMany).mockClear();
    vi.mocked(prisma.comissao.aggregate).mockClear();
    bd.somaValorBaseMes = null;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lê as regras activas do vendedor ou globais por prioridade e devolve o resultado da pura', async () => {
    // 22h30 UTC de 30/06 = 00h30 de 01/07 em Maputo.
    vi.setSystemTime(new Date('2026-06-30T22:30:00.000Z'));
    const bonus10 = regra({
      nome: 'Bónus Meta 10%', tipo: 'POR_META', percentualBonus: 10, metaPercentual: 100, vendedorId: null,
    });
    bd.regras = [regraBase, bonus10];
    bd.somaValorBaseMes = '100000'; // meta padrão 100 000 MT → 100 %

    const r = await comissaoService.calcularComissao(VENDEDOR, 'venda-1', '20000', undefined, ctx);

    expect(prisma.regraComissao.findMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-742',
        ativa: true,
        OR: [{ vendedorId: VENDEDOR }, { vendedorId: null }],
      },
      orderBy: { prioridade: 'asc' },
    });
    expect(calcularComissaoPura).toHaveBeenCalledTimes(1);
    const [vend, valor, regras, itens, meta, hoje] = vi.mocked(calcularComissaoPura).mock.calls[0];
    expect(vend).toBe(VENDEDOR);
    expect(new Decimal(valor).toString()).toBe('20000');
    expect(regras).toBe(bd.regras);
    expect(itens).toBeUndefined();
    expect(meta).toBe(100);
    expect(hoje).toBe('2026-07-01');

    expect(r).toEqual({
      vendedorId: VENDEDOR,
      vendaId: 'venda-1',
      valorBase: '20000',
      percentualAplicado: '15',
      valorComissao: '3000',
      regrasAplicadas: ['Base 5%', 'Bónus Meta 10%'],
      detalhes: 'Base: 5.00%\nBónus Meta 10%: +10.00% (meta 100% ≥ 100%)',
    });
  });

  it('sem POR_META com bónus não lê a meta mensal e passa 0', async () => {
    vi.setSystemTime(new Date('2026-06-15T10:00:00.000Z'));
    bd.regras = [regraBase, regraEscalonada];
    const itens = [{ categoriaId: 'c1', valor: '100' }];

    await comissaoService.calcularComissao(VENDEDOR, 'venda-2', '60000', itens, ctx);

    expect(prisma.comissao.aggregate).not.toHaveBeenCalled();
    const [, , , itensPassados, meta, hoje] = vi.mocked(calcularComissaoPura).mock.calls[0];
    expect(itensPassados).toBe(itens);
    expect(meta).toBe(0);
    expect(hoje).toBe('2026-06-15');
  });
});

// ---------------------------------------------------------------------------
// #815 — a FIXA global («todos os vendedores») é base quando o vendedor não tem a sua
// ---------------------------------------------------------------------------

describe('#815 FIXA global', () => {
  const global7 = regra({ nome: 'Global 7%', percentualBase: 7, vendedorId: null });
  const propria6 = regra({ nome: 'Própria 6%', percentualBase: 6 });
  const alheia9 = regra({ nome: 'Alheia 9%', percentualBase: 9, vendedorId: OUTRO_VENDEDOR });

  it('sem FIXA do vendedor, a global vale: 7 % de 1000 → 70', () => {
    const r = calcular('1000', [global7]);
    expect(r.percentualFinal.toString()).toBe('7');
    expect(r.valorComissao.toFixed(2)).toBe('70.00');
    expect(r.regrasAplicadas).toEqual(['Global 7%']);
    expect(r.detalhes).toEqual(['Base: 7.00%']);
  });

  it('a FIXA do vendedor ganha à global, seja qual for a ordem', () => {
    for (const regras of [[global7, propria6], [propria6, global7]]) {
      const r = calcular('1000', regras);
      expect(r.percentualFinal.toString()).toBe('6');
      expect(r.valorComissao.toFixed(2)).toBe('60.00');
      expect(r.regrasAplicadas).toEqual(['Própria 6%']);
    }
  });

  it('a FIXA de outro vendedor à frente não tapa a global', () => {
    const r = calcular('1000', [alheia9, global7]);
    expect(r.percentualFinal.toString()).toBe('7');
    expect(r.regrasAplicadas).toEqual(['Global 7%']);
  });

  it('duas globais → vale a primeira (maior prioridade)', () => {
    const global8 = regra({ nome: 'Global 8%', percentualBase: 8, vendedorId: null });
    expect(calcular('1000', [global8, global7]).percentualFinal.toString()).toBe('8');
  });

  it('sem FIXA nenhuma → 5 % padrão', () => {
    const r = calcular('1000', [alheia9]);
    expect(r.percentualFinal.toString()).toBe('5');
    expect(r.valorComissao.toFixed(2)).toBe('50.00');
    expect(r.regrasAplicadas).toEqual(['Comissão Base Padrão']);
  });

  it('a global é base e uma ESCALONADA com mínimo substitui-a acima do limiar', () => {
    const esc = regra({ nome: 'Esc 9%', tipo: 'ESCALONADA', percentualBase: 9, valorMinimo: 5000, vendedorId: null });
    expect(calcular('4999.99', [global7, esc]).percentualFinal.toString()).toBe('7');
    const r = calcular('5000', [global7, esc]);
    expect(r.percentualFinal.toString()).toBe('9');
    expect(r.valorComissao.toFixed(2)).toBe('450.00');
    expect(r.regrasAplicadas).toEqual(['Global 7%', 'Esc 9%']);
  });

  it('[property] com global e sem FIXA própria, a base é sempre a da global', () => {
    const pctArb = fc.integer({ min: 0, max: 10000 }).map((c) => new Decimal(c).div(100));
    fc.assert(
      fc.property(pctArb, fc.integer({ min: 1, max: 100_000_000 }), (pct, cent) => {
        const valor = new Decimal(cent).div(100);
        const g = { ...global7, percentualBase: pct };
        const r = calcularComissaoPura(VENDEDOR, valor, [alheia9, g], undefined, 0, HOJE);
        expect(r.percentualFinal.equals(pct)).toBe(true);
        expect(r.valorComissao.equals(valor.mul(pct).div(100))).toBe(true);
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// #815 — a meta mensal conta desde o início do mês civil de Maputo (BD dobrada)
// ---------------------------------------------------------------------------

describe('#815 meta mensal: início do mês civil de Maputo', () => {
  const ctx = { tenantId: 'tenant-815', userId: VENDEDOR };
  const bonus = regra({ nome: 'Bónus', tipo: 'POR_META', percentualBonus: 2, metaPercentual: 100, vendedorId: null });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.mocked(prisma.comissao.aggregate).mockClear();
    bd.regras = [regraBase, bonus];
    bd.somaValorBaseMes = null;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function gteDaMeta(relogio: string): Promise<string> {
    vi.setSystemTime(new Date(relogio));
    await comissaoService.calcularComissao(VENDEDOR, 'venda-815', '1000', undefined, ctx);
    expect(prisma.comissao.aggregate).toHaveBeenCalledTimes(1);
    const arg = vi.mocked(prisma.comissao.aggregate).mock.calls[0][0] as unknown as {
      where: { createdAt: { gte: Date } };
    };
    return arg.where.createdAt.gte.toISOString();
  }

  it.each([
    // 00h30 de Maputo de 01/07 (ainda 30/06 em UTC) → Julho de Maputo.
    ['2026-06-30T22:30:00.000Z', '2026-06-30T22:00:00.000Z'],
    // 23h59 de Maputo de 31/03 → Março.
    ['2026-03-31T21:59:00.000Z', '2026-02-28T22:00:00.000Z'],
    // 00h30 de Maputo de 01/01/2027 → Janeiro de 2027.
    ['2026-12-31T22:30:00.000Z', '2026-12-31T22:00:00.000Z'],
    // 12h00 de Maputo a meio do mês.
    ['2026-06-15T10:00:00.000Z', '2026-05-31T22:00:00.000Z'],
  ])('relógio %s → meta lida desde %s', async (relogio, inicio) => {
    expect(await gteDaMeta(relogio)).toBe(inicio);
  });
});
