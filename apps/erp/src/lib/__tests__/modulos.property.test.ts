/**
 * Spec 26 / ADR-0051 §3 — `estadoModulos` (ORÁCULO do nó 1.1-v, escrito pelo verificador; outro agente
 * implementa `src/lib/modulos.ts` e não pode alterar este ficheiro).
 *
 * Invariantes do design §6, verificados sobre o catálogo REAL (`MODULOS`) e sobre catálogos GERADOS
 * (os mesmos 15 códigos; NUCLEO com `nucleo: true` e sem dependências; os outros com `dependeDe`
 * aleatório mas acíclico — permutação, cada módulo só aponta para os anteriores — e prefixos vazios).
 * A ordem das chaves do catálogo gerado NÃO é topológica: a função tem de avaliar pela ordem das
 * dependências, não pela ordem de iteração do objecto.
 *
 * Regra (ADR §3, emendada na aceitação):
 *  - NUCLEO é sempre ACTIVO.
 *  - m ≠ NUCLEO: DESLIGADO ⇔ m ∈ direito ∧ m ∈ desligados;
 *                ACTIVO ⇔ m ∈ direito ∧ m ∉ desligados ∧ toda a dependência ACTIVO;
 *                resto: LEITURA se m ∈ jaUsados, senão INDISPONIVEL.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  MODULOS,
  estadoModulos,
  type CodigoModulo,
  type DefinicaoModulo,
  type EstadoModulo,
} from '@/lib/modulos';

type Catalogo = Readonly<Record<CodigoModulo, DefinicaoModulo>>;
type Entrada = {
  direito: ReadonlySet<CodigoModulo>;
  desligados: ReadonlySet<CodigoModulo>;
  jaUsados: ReadonlySet<CodigoModulo>;
};

const CODIGOS: readonly CodigoModulo[] = [
  'NUCLEO',
  'FATURACAO',
  'INVENTARIO',
  'ATIVOS',
  'CAIXA',
  'VENDAS_POS',
  'COMPRAS',
  'SERVICOS',
  'TESOURARIA',
  'RH',
  'PROJETOS',
  'PRODUCAO',
  'TRANSPORTE',
  'TICKETS',
  'ANALYTICS',
];
const NAO_NUCLEO: readonly CodigoModulo[] = CODIGOS.filter((c) => c !== 'NUCLEO');
const ESTADOS: readonly EstadoModulo[] = ['ACTIVO', 'DESLIGADO', 'LEITURA', 'INDISPONIVEL'];

const NUM_RUNS = 1000;
/** 1000 corridas por propriedade passam o tecto de 5 s por omissão numa máquina carregada. */
const TECTO_MS = 60_000;

// ── Geradores ──────────────────────────────────────────────────────────────────

/** Subconjunto qualquer dos 15 códigos — o NUCLEO entra às vezes, e tem de ser indiferente. */
const subconjunto = fc.subarray([...CODIGOS]).map((a) => new Set<CodigoModulo>(a) as ReadonlySet<CodigoModulo>);

const entrada: fc.Arbitrary<Entrada> = fc.record({
  direito: subconjunto,
  desligados: subconjunto,
  jaUsados: subconjunto,
});

function definicao(codigo: CodigoModulo, dependeDe: readonly CodigoModulo[]): DefinicaoModulo {
  return {
    codigo,
    nome: codigo,
    descricao: '',
    nucleo: codigo === 'NUCLEO',
    dependeDe,
    prefixosPermissao: [],
    prefixosRota: [],
  };
}

/**
 * Catálogo gerado: permutação dos 14 não-núcleo; cada um depende de até 3 dos que o precedem na
 * permutação (acíclico por construção) e, às vezes, também do NUCLEO. As chaves do objecto ficam
 * pela ordem de `CODIGOS`, que em geral não é a ordem topológica.
 */
const catalogoGerado: fc.Arbitrary<Catalogo> = fc
  .shuffledSubarray([...NAO_NUCLEO], { minLength: NAO_NUCLEO.length, maxLength: NAO_NUCLEO.length })
  .chain((perm) =>
    fc
      .tuple(
        fc.tuple(...perm.map((_, i) => fc.subarray(perm.slice(0, i), { maxLength: Math.min(3, i) }))),
        fc.tuple(...perm.map(() => fc.boolean())),
      )
      .map(([deps, comNucleo]) => {
        const dependencias = new Map<CodigoModulo, readonly CodigoModulo[]>();
        perm.forEach((m, i) => {
          dependencias.set(m, comNucleo[i] ? ['NUCLEO', ...deps[i]] : deps[i]);
        });
        const cat = {} as Record<CodigoModulo, DefinicaoModulo>;
        for (const c of CODIGOS) cat[c] = definicao(c, c === 'NUCLEO' ? [] : (dependencias.get(c) ?? []));
        return cat as Catalogo;
      }),
  );

/** O mesmo catálogo com as chaves inseridas pela ordem inversa. */
function invertido(cat: Catalogo): Catalogo {
  const out = {} as Record<CodigoModulo, DefinicaoModulo>;
  for (const c of [...CODIGOS].reverse()) out[c] = cat[c];
  return out as Catalogo;
}

function comMais(s: ReadonlySet<CodigoModulo>, m: CodigoModulo): ReadonlySet<CodigoModulo> {
  return new Set([...s, m]);
}

/** O estado que a definição do ADR §3 exige para `m`, dados os estados (já calculados) das dependências. */
function estadoPelaDefinicao(
  m: CodigoModulo,
  e: Entrada,
  cat: Catalogo,
  r: Record<CodigoModulo, EstadoModulo>,
): EstadoModulo {
  if (m === 'NUCLEO') return 'ACTIVO';
  if (e.direito.has(m) && e.desligados.has(m)) return 'DESLIGADO';
  if (e.direito.has(m) && cat[m].dependeDe.every((d: CodigoModulo) => r[d] === 'ACTIVO')) return 'ACTIVO';
  return e.jaUsados.has(m) ? 'LEITURA' : 'INDISPONIVEL';
}

// ── Suite de invariantes, corrida sobre os dois tipos de catálogo ──────────────

/**
 * Cada propriedade junta as violações numa lista e só chama `expect` quando a lista não está vazia:
 * a mensagem diz que módulo falhou, e as 1000 corridas não pagam um `expect` por módulo.
 */
function semViolacoes(violacoes: readonly unknown[]): void {
  if (violacoes.length > 0) expect(violacoes).toEqual([]);
}

/** Propriedade com 1000 corridas, sobre um catálogo e uma entrada aleatórios. */
function propriedade(
  titulo: string,
  catalogos: fc.Arbitrary<Catalogo>,
  violacoes: (cat: Catalogo, e: Entrada, x: CodigoModulo) => readonly unknown[],
) {
  it(
    titulo,
    () => {
      fc.assert(
        fc.property(catalogos, entrada, fc.constantFrom(...CODIGOS), (cat, e, x) => {
          semViolacoes(violacoes(cat, e, x));
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TECTO_MS,
  );
}

function invariantes(nome: string, catalogos: fc.Arbitrary<Catalogo>) {
  describe(`estadoModulos — invariantes (${nome})`, () => {
    propriedade('I5b totalidade: devolve exactamente os 15 códigos, cada um com um só dos quatro estados', catalogos, (cat, e) => {
      const r = estadoModulos(e, cat);
      const chaves = Object.keys(r).sort();
      const v: unknown[] = [];
      if (chaves.join() !== [...CODIGOS].sort().join()) v.push({ chaves });
      for (const m of CODIGOS) if (!ESTADOS.includes(r[m])) v.push({ modulo: m, estado: r[m] });
      return v;
    });

    propriedade(
      'I5b exaustivo e exclusivo: cada estado é o que a regra do ADR §3 manda, dados os das dependências',
      catalogos,
      (cat, e) => {
        const r = estadoModulos(e, cat);
        return CODIGOS.map((m) => ({ modulo: m, obtido: r[m], esperado: estadoPelaDefinicao(m, e, cat, r) })).filter(
          (x) => x.obtido !== x.esperado,
        );
      },
    );

    propriedade('I1: o NUCLEO é ACTIVO para toda a entrada (mesmo sem direito, desligado ou nunca usado)', catalogos, (cat, e) => {
      const estado = estadoModulos(e, cat).NUCLEO;
      return estado === 'ACTIVO' ? [] : [{ modulo: 'NUCLEO', estado }];
    });

    propriedade('I2 fecho: se m é ACTIVO, toda a dependência de m é ACTIVO', catalogos, (cat, e) => {
      const r = estadoModulos(e, cat);
      return CODIGOS.filter((m) => r[m] === 'ACTIVO').flatMap((m) =>
        cat[m].dependeDe.filter((d: CodigoModulo) => r[d] !== 'ACTIVO').map((d: CodigoModulo) => ({ modulo: m, dependencia: d, estado: r[d] })),
      );
    });

    propriedade('I3: fora do NUCLEO, ACTIVO ⇒ m ∈ direito ∧ m ∉ desligados', catalogos, (cat, e) => {
      const r = estadoModulos(e, cat);
      return NAO_NUCLEO.filter((m) => r[m] === 'ACTIVO' && (!e.direito.has(m) || e.desligados.has(m))).map((m) => ({
        modulo: m,
        direito: e.direito.has(m),
        desligado: e.desligados.has(m),
      }));
    });

    propriedade('I4: fora do NUCLEO, DESLIGADO ⇔ m ∈ direito ∧ m ∈ desligados', catalogos, (cat, e) => {
      const r = estadoModulos(e, cat);
      return NAO_NUCLEO.filter((m) => (r[m] === 'DESLIGADO') !== (e.direito.has(m) && e.desligados.has(m))).map((m) => ({
        modulo: m,
        estado: r[m],
        direito: e.direito.has(m),
        desligado: e.desligados.has(m),
      }));
    });

    propriedade('I5: INDISPONIVEL ⇒ m ∉ jaUsados; LEITURA ⇒ m ∈ jaUsados', catalogos, (cat, e) => {
      const r = estadoModulos(e, cat);
      return NAO_NUCLEO.filter(
        (m) => (r[m] === 'INDISPONIVEL' && e.jaUsados.has(m)) || (r[m] === 'LEITURA' && !e.jaUsados.has(m)),
      ).map((m) => ({ modulo: m, estado: r[m], jaUsado: e.jaUsados.has(m) }));
    });

    propriedade('I6 monotonia: acrescentar direito a um módulo nunca tira outro de ACTIVO', catalogos, (cat, e, x) => {
      const antes = estadoModulos(e, cat);
      const depois = estadoModulos({ ...e, direito: comMais(e.direito, x) }, cat);
      return CODIGOS.filter((m) => antes[m] === 'ACTIVO' && depois[m] !== 'ACTIVO').map((m) => ({
        acrescentado: x,
        modulo: m,
        depois: depois[m],
      }));
    });

    propriedade('I6 monotonia: desligar um módulo nunca torna outro ACTIVO', catalogos, (cat, e, x) => {
      const antes = estadoModulos(e, cat);
      const depois = estadoModulos({ ...e, desligados: comMais(e.desligados, x) }, cat);
      return CODIGOS.filter((m) => antes[m] !== 'ACTIVO' && depois[m] === 'ACTIVO').map((m) => ({
        desligado: x,
        modulo: m,
        antes: antes[m],
      }));
    });

    propriedade(
      'função pura: mesma entrada, mesmo resultado; não muta as entradas; não depende da ordem das chaves',
      catalogos,
      (cat, e) => {
        const foto = (x: Entrada) => [x.direito, x.desligados, x.jaUsados].map((s) => [...s].sort().join()).join('|');
        const antes = foto(e);
        const r1 = estadoModulos(e, cat);
        const r2 = estadoModulos(e, cat);
        const r3 = estadoModulos(e, invertido(cat));
        const v: unknown[] = [];
        for (const m of CODIGOS) {
          if (r2[m] !== r1[m]) v.push({ modulo: m, primeira: r1[m], segunda: r2[m] });
          if (r3[m] !== r1[m]) v.push({ modulo: m, ordemNormal: r1[m], ordemInvertida: r3[m] });
        }
        if (foto(e) !== antes) v.push({ entradaMutada: { antes, depois: foto(e) } });
        return v;
      },
    );
  });
}

invariantes('catálogo real', fc.constant(MODULOS));
invariantes('catálogos gerados acíclicos', catalogoGerado);

describe('estadoModulos — catálogo por omissão', () => {
  it('sem o segundo argumento usa MODULOS', () => {
    fc.assert(
      fc.property(entrada, (e) => {
        expect(estadoModulos(e)).toEqual(estadoModulos(e, MODULOS));
      }),
      { numRuns: NUM_RUNS },
    );
  }, TECTO_MS);
});

// ── Exemplos de mesa (ADR-0051 §3), sobre o catálogo real ───────────────────────

const conj = (...m: CodigoModulo[]): ReadonlySet<CodigoModulo> => new Set(m);
const TODOS = conj(...CODIGOS);
const VAZIO = conj();
const todosExcepto = (...fora: CodigoModulo[]) => conj(...CODIGOS.filter((c) => !fora.includes(c)));

describe('estadoModulos — tabela do ADR-0051 §3 (catálogo real)', () => {
  it('direito a tudo, nada desligado, nada usado → tudo ACTIVO (Fase 1 no deploy)', () => {
    const r = estadoModulos({ direito: TODOS, desligados: VAZIO, jaUsados: VAZIO });
    for (const c of CODIGOS) expect(r[c], c).toBe('ACTIVO');
  });

  it('sem direito a nada e nunca usado → só o NUCLEO ACTIVO, o resto INDISPONIVEL', () => {
    const r = estadoModulos({ direito: VAZIO, desligados: VAZIO, jaUsados: VAZIO });
    expect(r.NUCLEO).toBe('ACTIVO');
    for (const c of NAO_NUCLEO) expect(r[c], c).toBe('INDISPONIVEL');
  });

  it('sem direito a nada mas tudo já usado → o resto em LEITURA (perder o direito nunca esconde dados)', () => {
    const r = estadoModulos({ direito: VAZIO, desligados: VAZIO, jaUsados: TODOS });
    expect(r.NUCLEO).toBe('ACTIVO');
    for (const c of NAO_NUCLEO) expect(r[c], c).toBe('LEITURA');
  });

  it('NUCLEO sem direito, desligado e nunca usado continua ACTIVO', () => {
    const r = estadoModulos({ direito: VAZIO, desligados: conj('NUCLEO'), jaUsados: VAZIO });
    expect(r.NUCLEO).toBe('ACTIVO');
  });

  it('VENDAS_POS com direito e ligado, INVENTARIO sem direito e nunca usado → VENDAS_POS INDISPONIVEL', () => {
    const r = estadoModulos({ direito: todosExcepto('INVENTARIO'), desligados: VAZIO, jaUsados: VAZIO });
    expect(r.INVENTARIO).toBe('INDISPONIVEL');
    expect(r.FATURACAO).toBe('ACTIVO');
    expect(r.CAIXA).toBe('ACTIVO');
    expect(r.VENDAS_POS).toBe('INDISPONIVEL');
    // os outros dependentes de INVENTARIO caem com ele
    expect(r.ATIVOS).toBe('INDISPONIVEL');
    expect(r.COMPRAS).toBe('INDISPONIVEL');
    expect(r.PRODUCAO).toBe('INDISPONIVEL');
    // quem não depende de INVENTARIO fica ACTIVO
    expect(r.SERVICOS).toBe('ACTIVO');
    expect(r.TESOURARIA).toBe('ACTIVO');
  });

  it('o mesmo, com VENDAS_POS já usado → VENDAS_POS em LEITURA', () => {
    const r = estadoModulos({ direito: todosExcepto('INVENTARIO'), desligados: VAZIO, jaUsados: conj('VENDAS_POS') });
    expect(r.INVENTARIO).toBe('INDISPONIVEL');
    expect(r.VENDAS_POS).toBe('LEITURA');
  });

  it('INVENTARIO desligado pelo Tenant: ele DESLIGADO, dependentes usados em LEITURA, dependentes desligados DESLIGADO', () => {
    const r = estadoModulos({
      direito: TODOS,
      desligados: conj('INVENTARIO', 'ATIVOS'),
      jaUsados: conj('VENDAS_POS', 'COMPRAS'),
    });
    expect(r.INVENTARIO).toBe('DESLIGADO');
    expect(r.ATIVOS).toBe('DESLIGADO'); // desligado vence «dependência não activa»
    expect(r.VENDAS_POS).toBe('LEITURA');
    expect(r.COMPRAS).toBe('LEITURA');
    expect(r.PRODUCAO).toBe('INDISPONIVEL'); // com direito, ligado, dependência não activa, nunca usado
  });

  it('desligado sem direito não é DESLIGADO: segue «já usado»', () => {
    const r = estadoModulos({ direito: VAZIO, desligados: conj('TICKETS', 'RH'), jaUsados: conj('TICKETS') });
    expect(r.TICKETS).toBe('LEITURA');
    expect(r.RH).toBe('INDISPONIVEL');
  });

  it('cadeia: INVENTARIO em LEITURA (sem direito, usado) → ATIVOS com direito, ligado e nunca usado INDISPONIVEL', () => {
    const r = estadoModulos({ direito: todosExcepto('INVENTARIO'), desligados: VAZIO, jaUsados: conj('INVENTARIO') });
    expect(r.INVENTARIO).toBe('LEITURA');
    expect(r.ATIVOS).toBe('INDISPONIVEL');
  });

  it('CAIXA desligada → VENDAS_POS não activo; FATURACAO continua ACTIVO (a caixa é integração opcional dela)', () => {
    const r = estadoModulos({ direito: TODOS, desligados: conj('CAIXA'), jaUsados: VAZIO });
    expect(r.CAIXA).toBe('DESLIGADO');
    expect(r.VENDAS_POS).toBe('INDISPONIVEL');
    expect(r.FATURACAO).toBe('ACTIVO');
    expect(r.RH).toBe('ACTIVO');
  });

  it('FATURACAO sem direito mas usada → LEITURA; VENDAS_POS com direito e usado → LEITURA', () => {
    const r = estadoModulos({
      direito: todosExcepto('FATURACAO'),
      desligados: VAZIO,
      jaUsados: conj('FATURACAO', 'VENDAS_POS'),
    });
    expect(r.FATURACAO).toBe('LEITURA');
    expect(r.VENDAS_POS).toBe('LEITURA');
    expect(r.INVENTARIO).toBe('ACTIVO');
    expect(r.CAIXA).toBe('ACTIVO');
  });
});

// I7 fica no 1.4-v (permissoes-efectivas.ts, server-only).
