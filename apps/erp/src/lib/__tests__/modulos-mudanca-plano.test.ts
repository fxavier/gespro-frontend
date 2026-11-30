/**
 * Spec 26 / ADR-0051 §6, Req 5.5 — `efeitoDaMudancaDePlano` (ORÁCULO do nó 1.11, escrito pelo
 * VERIFICADOR; quem implementa não altera este ficheiro — BLOCKER).
 *
 * Contrato (fixado pelo orquestrador), em `src/lib/modulos.ts` (módulo neutro, puro):
 *   efeitoDaMudancaDePlano(e, modulosDoPlanoNovo) → { passamALeitura, ficamIndisponiveis }
 * Compara `estadoModulos(e)` com `estadoModulos({ ...e, direito: modulosDoPlanoNovo })`:
 *   - passamALeitura     = módulos que NÃO eram LEITURA e passam a LEITURA;
 *   - ficamIndisponiveis = módulos que NÃO eram INDISPONIVEL e passam a INDISPONIVEL;
 *   - ambos pela ordem do catálogo (`MODULOS`).
 * O oráculo independente é `estadoModulos` (já trancado pelo nó 1.1-v); aqui confere-se a diferença.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import * as modulos from '@/lib/modulos';
import { MODULOS, estadoModulos, type CodigoModulo } from '@/lib/modulos';

type Entrada = {
  direito: ReadonlySet<CodigoModulo>;
  desligados: ReadonlySet<CodigoModulo>;
  jaUsados: ReadonlySet<CodigoModulo>;
};
type Efeito = { passamALeitura: CodigoModulo[]; ficamIndisponiveis: CodigoModulo[] };

const CATALOGO = Object.keys(MODULOS) as CodigoModulo[];
const NAO_NUCLEO = CATALOGO.filter((c) => !MODULOS[c].nucleo);

/** Obtém a função pelo módulo; se faltar, o teste falha com a razão (e não com TypeError). */
function efeito(e: Entrada, novo: ReadonlySet<CodigoModulo>): Efeito {
  const f = (modulos as Record<string, unknown>).efeitoDaMudancaDePlano as
    | ((e: Entrada, n: ReadonlySet<CodigoModulo>) => Efeito)
    | undefined;
  expect(typeof f, 'src/lib/modulos.ts tem de exportar efeitoDaMudancaDePlano').toBe('function');
  return f!(e, novo);
}

const s = (...c: CodigoModulo[]) => new Set<CodigoModulo>(c);
const tudo = () => new Set<CodigoModulo>(NAO_NUCLEO);
const menos = (...c: CodigoModulo[]) => new Set<CodigoModulo>(NAO_NUCLEO.filter((m) => !c.includes(m)));

/** Índice no catálogo — para confirmar a ordem. */
const idx = (c: CodigoModulo) => CATALOGO.indexOf(c);
const pelaOrdemDoCatalogo = (xs: readonly CodigoModulo[]) =>
  xs.every((x, i) => i === 0 || idx(xs[i - 1]!) < idx(x));

describe('efeitoDaMudancaDePlano — exemplos', () => {
  it('plano novo igual ao direito actual → nada muda', () => {
    const e: Entrada = { direito: tudo(), desligados: s('TICKETS'), jaUsados: s('INVENTARIO') };
    expect(efeito(e, tudo())).toEqual({ passamALeitura: [], ficamIndisponiveis: [] });
  });

  it('tirar INVENTARIO arrasta os dependentes: usados → Leitura, nunca usados → Indisponível', () => {
    // Usados: INVENTARIO, VENDAS_POS, COMPRAS. Nunca usados: ATIVOS, PRODUCAO.
    const e: Entrada = { direito: tudo(), desligados: s(), jaUsados: s('INVENTARIO', 'VENDAS_POS', 'COMPRAS') };
    expect(efeito(e, menos('INVENTARIO'))).toEqual({
      passamALeitura: ['INVENTARIO', 'VENDAS_POS', 'COMPRAS'],
      ficamIndisponiveis: ['ATIVOS', 'PRODUCAO'],
    });
  });

  it('tirar INVENTARIO com todos os dependentes usados → todos a Leitura, ordem do catálogo', () => {
    const e: Entrada = {
      direito: tudo(),
      desligados: s(),
      jaUsados: s('PRODUCAO', 'ATIVOS', 'COMPRAS', 'VENDAS_POS', 'INVENTARIO'),
    };
    expect(efeito(e, menos('INVENTARIO'))).toEqual({
      passamALeitura: ['INVENTARIO', 'ATIVOS', 'VENDAS_POS', 'COMPRAS', 'PRODUCAO'],
      ficamIndisponiveis: [],
    });
  });

  it('tirar INVENTARIO num tenant que nunca o usou → ele e os dependentes ficam Indisponíveis', () => {
    const e: Entrada = { direito: tudo(), desligados: s(), jaUsados: s() };
    expect(efeito(e, menos('INVENTARIO'))).toEqual({
      passamALeitura: [],
      ficamIndisponiveis: ['INVENTARIO', 'ATIVOS', 'VENDAS_POS', 'COMPRAS', 'PRODUCAO'],
    });
  });

  it('módulo DESLIGADO que perde o direito → Leitura se usado, Indisponível se não (nunca fica DESLIGADO)', () => {
    const e: Entrada = { direito: tudo(), desligados: s('RH', 'TICKETS'), jaUsados: s('RH') };
    expect(efeito(e, menos('RH', 'TICKETS'))).toEqual({
      passamALeitura: ['RH'],
      ficamIndisponiveis: ['TICKETS'],
    });
  });

  it('módulo já em Leitura que continua sem direito → não é listado (não «passa» a Leitura)', () => {
    // RH já está em LEITURA (sem direito, usado); o plano novo também não o tem.
    const e: Entrada = { direito: menos('RH'), desligados: s(), jaUsados: s('RH') };
    expect(efeito(e, menos('RH', 'TRANSPORTE'))).toEqual({
      passamALeitura: [],
      ficamIndisponiveis: ['TRANSPORTE'],
    });
  });

  it('subir de plano (ganhar módulos) → ninguém passa a Leitura nem a Indisponível', () => {
    const e: Entrada = { direito: s('FATURACAO', 'CAIXA'), desligados: s(), jaUsados: s('INVENTARIO') };
    expect(efeito(e, tudo())).toEqual({ passamALeitura: [], ficamIndisponiveis: [] });
  });

  it('mudança lateral: o que sai vai a Leitura/Indisponível, o que entra não aparece', () => {
    const e: Entrada = { direito: s('FATURACAO', 'RH'), desligados: s(), jaUsados: s('RH') };
    expect(efeito(e, s('FATURACAO', 'TRANSPORTE'))).toEqual({
      passamALeitura: ['RH'],
      ficamIndisponiveis: [],
    });
  });

  it('não muta as entradas', () => {
    const direito = tudo();
    const desligados = s('TICKETS');
    const jaUsados = s('INVENTARIO');
    const novo = s('FATURACAO');
    efeito({ direito, desligados, jaUsados }, novo);
    expect([...direito]).toEqual(NAO_NUCLEO);
    expect([...desligados]).toEqual(['TICKETS']);
    expect([...jaUsados]).toEqual(['INVENTARIO']);
    expect([...novo]).toEqual(['FATURACAO']);
  });
});

// ── Propriedades ───────────────────────────────────────────────────────────────

/** Subconjunto qualquer dos 15 códigos — o NUCLEO entra às vezes, e tem de ser indiferente. */
const subconjunto = fc.subarray(CATALOGO).map((xs) => new Set<CodigoModulo>(xs));
const entrada = fc.record({ direito: subconjunto, desligados: subconjunto, jaUsados: subconjunto });

const NUM_RUNS = 500;
const TECTO_MS = 60_000;

describe('efeitoDaMudancaDePlano — propriedades', () => {
  it(
    'resultados disjuntos, sem NUCLEO, sem repetidos e pela ordem do catálogo',
    () => {
      fc.assert(
        fc.property(entrada, subconjunto, (e, novo) => {
          const r = efeito(e, novo);
          const leitura = new Set(r.passamALeitura);
          expect(r.ficamIndisponiveis.some((m) => leitura.has(m))).toBe(false);
          expect(r.passamALeitura).not.toContain('NUCLEO');
          expect(r.ficamIndisponiveis).not.toContain('NUCLEO');
          expect(leitura.size).toBe(r.passamALeitura.length);
          expect(new Set(r.ficamIndisponiveis).size).toBe(r.ficamIndisponiveis.length);
          expect(pelaOrdemDoCatalogo(r.passamALeitura)).toBe(true);
          expect(pelaOrdemDoCatalogo(r.ficamIndisponiveis)).toBe(true);
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TECTO_MS,
  );

  it(
    'plano novo = direito actual → ambos vazios',
    () => {
      fc.assert(
        fc.property(entrada, (e) => {
          expect(efeito(e, new Set(e.direito))).toEqual({ passamALeitura: [], ficamIndisponiveis: [] });
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TECTO_MS,
  );

  it(
    'coincide com a diferença de estadoModulos antes/depois (definição do contrato)',
    () => {
      fc.assert(
        fc.property(entrada, subconjunto, (e, novo) => {
          const antes = estadoModulos(e);
          const depois = estadoModulos({ ...e, direito: novo });
          const esperado: Efeito = {
            passamALeitura: CATALOGO.filter((m) => antes[m] !== 'LEITURA' && depois[m] === 'LEITURA'),
            ficamIndisponiveis: CATALOGO.filter(
              (m) => antes[m] !== 'INDISPONIVEL' && depois[m] === 'INDISPONIVEL',
            ),
          };
          expect(efeito(e, novo)).toEqual(esperado);
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TECTO_MS,
  );
});
