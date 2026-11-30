/**
 * Spec 26 / ADR-0051 §4 — permissão efectiva = papel ∩ módulo (ORÁCULO do nó 1.4-v, escrito pelo
 * verificador; quem implementa `src/server/modulos/permissoes-efectivas.ts` não pode alterar este
 * ficheiro — alterá-lo é BLOCKER).
 *
 * Contrato fixado pelo orquestrador:
 *   eLeituraPermissao(code)  — último segmento `:` ∈ {ver, leitura, read, exportar, listar}
 *                              (`listar` acrescentado pelo orquestrador na iteração 2 do 1.4-v).
 *   permissoesEfectivas(permissoes, estados) =
 *       { p | estado(moduloDaPermissao(p)) = ACTIVO }
 *     ∪ { p | estado(moduloDaPermissao(p)) = LEITURA ∧ eLeituraPermissao(p) }
 *   Permissão sem módulo → excluída (nunca «núcleo por omissão»).
 *
 * Invariante I7 (design §6): resultado ⊆ entrada, sempre; com todos os módulos ACTIVO, igualdade —
 * sobre as permissões reais de `prisma/seed/rbac.ts` (314 no ADR + `core_tenancy:modulos:configurar`).
 *
 * O conjunto de sufixos de leitura é reescrito AQUI (SUFIXOS_LEITURA) e não lido da implementação:
 * o oráculo não pode usar a função que testa para decidir o esperado.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from '../../../../prisma/seed/rbac';
import { MODULOS, moduloDaPermissao, type CodigoModulo, type EstadoModulo } from '@/lib/modulos';
import { eLeituraPermissao, permissoesEfectivas } from '@/server/modulos/permissoes-efectivas';

const SUFIXOS_LEITURA = new Set(['ver', 'leitura', 'read', 'exportar', 'listar']);
const ultimo = (code: string) => code.split(':').at(-1) as string;
const lerPorContrato = (code: string) => SUFIXOS_LEITURA.has(ultimo(code));

const CODIGOS = Object.keys(MODULOS) as CodigoModulo[];
const ESTADOS: readonly EstadoModulo[] = ['ACTIVO', 'DESLIGADO', 'LEITURA', 'INDISPONIVEL'];
const REAIS = PERMISSIONS.map((p) => p.code);

function todos(estado: EstadoModulo): Record<CodigoModulo, EstadoModulo> {
  return Object.fromEntries(CODIGOS.map((c) => [c, estado])) as Record<CodigoModulo, EstadoModulo>;
}

/** Estados arbitrários; o NUCLEO também varia — a função de permissões não pressupõe I1. */
const arbEstados = fc
  .tuple(...CODIGOS.map(() => fc.constantFrom(...ESTADOS)))
  .map((xs) => Object.fromEntries(CODIGOS.map((c, i) => [c, xs[i]])) as Record<CodigoModulo, EstadoModulo>);

/** Subconjunto das permissões reais, mais lixo sem módulo. */
const arbPermissoes = fc.tuple(
  fc.subarray(REAIS),
  fc.array(fc.constantFrom('sem-modulo:ver', 'inexistente', 'x:y:leitura', ''), { maxLength: 3 }),
).map(([a, b]) => [...a, ...b]);

describe('eLeituraPermissao — sufixo de leitura pelo último segmento', () => {
  it.each([
    ['caixa:ver', true],
    ['caixa:leitura', true],
    ['producao:ordens:read', true],
    ['inventario:exportar', true],
    ['financas:tesouraria:leitura', true],
    ['caixa:operar', false],
    ['producao:anular', false],
    ['vendas:criar', false],
    ['caixa:ver:operar', false], // só o ÚLTIMO segmento conta
    ['ver', true],
    ['tickets:listar', true],
    ['transporte:viatura:listar', true],
    ['caixa:listar:operar', false],
  ])('%s → %s', (code, esperado) => {
    expect(eLeituraPermissao(code)).toBe(esperado);
  });

  it('concorda com o contrato em todas as permissões reais do RBAC', () => {
    const divergentes = REAIS.filter((c) => eLeituraPermissao(c) !== lerPorContrato(c));
    expect(divergentes).toEqual([]);
  });
});

describe('permissoesEfectivas — exemplos (ADR-0051 §4)', () => {
  it('caixa:operar sai com CAIXA em LEITURA; caixa:ver e caixa:leitura ficam', () => {
    const r = permissoesEfectivas(['caixa:operar', 'caixa:ver', 'caixa:leitura'], { ...todos('ACTIVO'), CAIXA: 'LEITURA' });
    expect([...r].sort()).toEqual(['caixa:leitura', 'caixa:ver']);
  });

  it('listar conta como leitura: tickets:listar fica com TICKETS em LEITURA; tickets:criar sai', () => {
    const r = permissoesEfectivas(['tickets:listar', 'tickets:criar'], { ...todos('ACTIVO'), TICKETS: 'LEITURA' });
    expect([...r]).toEqual(['tickets:listar']);
  });

  it('DESLIGADO e INDISPONIVEL não contribuem com nada, nem com leituras', () => {
    for (const estado of ['DESLIGADO', 'INDISPONIVEL'] as const) {
      const r = permissoesEfectivas(['caixa:ver', 'caixa:operar', 'faturacao:leitura'], { ...todos('ACTIVO'), CAIXA: estado });
      expect([...r], estado).toEqual(['faturacao:leitura']);
    }
  });

  it('prefixo mais comprido: financas:tesouraria:* segue a TESOURARIA, não o NUCLEO', () => {
    const r = permissoesEfectivas(['financas:tesouraria:leitura', 'financas:leitura'], {
      ...todos('ACTIVO'),
      TESOURARIA: 'DESLIGADO',
    });
    expect([...r]).toEqual(['financas:leitura']);
  });

  it('permissão sem módulo é excluída mesmo com tudo ACTIVO', () => {
    const r = permissoesEfectivas(['sem-modulo:ver', 'inexistente', 'caixa:ver'], todos('ACTIVO'));
    expect([...r]).toEqual(['caixa:ver']);
  });

  it('aceita qualquer Iterable (Set) e devolve um Set', () => {
    const r = permissoesEfectivas(new Set(['caixa:ver']), todos('ACTIVO'));
    expect(r).toBeInstanceOf(Set);
    expect(r.has('caixa:ver')).toBe(true);
  });

  it('entrada vazia → conjunto vazio', () => {
    expect(permissoesEfectivas([], todos('ACTIVO')).size).toBe(0);
  });
});

describe('I7 — sobre as permissões reais do RBAC', () => {
  it('nenhuma permissão real fica sem módulo (pressuposto da igualdade)', () => {
    expect(REAIS.length).toBeGreaterThanOrEqual(314);
    expect(REAIS.filter((c) => moduloDaPermissao(c) === null)).toEqual([]);
  });

  it('com todos os módulos ACTIVO, permissoesEfectivas = entrada (igualdade)', () => {
    const r = permissoesEfectivas(REAIS, todos('ACTIVO'));
    expect([...r].sort()).toEqual([...new Set(REAIS)].sort());
  });

  it('com todos DESLIGADO/INDISPONIVEL, vazio', () => {
    expect(permissoesEfectivas(REAIS, todos('DESLIGADO')).size).toBe(0);
    expect(permissoesEfectivas(REAIS, todos('INDISPONIVEL')).size).toBe(0);
  });

  it('com todos LEITURA, exactamente as de sufixo de leitura', () => {
    const r = permissoesEfectivas(REAIS, todos('LEITURA'));
    expect([...r].sort()).toEqual([...new Set(REAIS.filter(lerPorContrato))].sort());
  });
});

describe('I7 — propriedades (fast-check)', () => {
  it('resultado ⊆ entrada, para quaisquer estados e permissões', () => {
    fc.assert(
      fc.property(arbPermissoes, arbEstados, (perms, estados) => {
        const entrada = new Set(perms);
        for (const p of permissoesEfectivas(perms, estados)) if (!entrada.has(p)) return false;
        return true;
      }),
      { numRuns: 300 },
    );
  });

  it('é exactamente a fórmula do ADR §4 (pertença decidida pelo oráculo)', () => {
    fc.assert(
      fc.property(arbPermissoes, arbEstados, (perms, estados) => {
        const esperado = new Set(
          perms.filter((p) => {
            const m = moduloDaPermissao(p);
            if (m === null) return false;
            return estados[m] === 'ACTIVO' || (estados[m] === 'LEITURA' && lerPorContrato(p));
          }),
        );
        const r = permissoesEfectivas(perms, estados);
        expect([...r].sort()).toEqual([...esperado].sort());
      }),
      { numRuns: 300 },
    );
  });

  it('módulo DESLIGADO/INDISPONIVEL nunca contribui; LEITURA só com sufixo de leitura', () => {
    fc.assert(
      fc.property(arbPermissoes, arbEstados, (perms, estados) => {
        for (const p of permissoesEfectivas(perms, estados)) {
          const m = moduloDaPermissao(p);
          if (m === null) return false;
          if (estados[m] === 'DESLIGADO' || estados[m] === 'INDISPONIVEL') return false;
          if (estados[m] === 'LEITURA' && !lerPorContrato(p)) return false;
        }
        return true;
      }),
      { numRuns: 300 },
    );
  });

  it('não muta a entrada nem os estados', () => {
    fc.assert(
      fc.property(arbPermissoes, arbEstados, (perms, estados) => {
        const p0 = [...perms];
        const e0 = { ...estados };
        permissoesEfectivas(perms, estados);
        expect(perms).toEqual(p0);
        expect(estados).toEqual(e0);
      }),
      { numRuns: 100 },
    );
  });

  it('monotonia: subir um módulo de LEITURA a ACTIVO nunca tira permissões', () => {
    fc.assert(
      fc.property(arbPermissoes, arbEstados, fc.constantFrom(...CODIGOS), (perms, estados, m) => {
        const antes = permissoesEfectivas(perms, { ...estados, [m]: 'LEITURA' });
        const depois = permissoesEfectivas(perms, { ...estados, [m]: 'ACTIVO' });
        for (const p of antes) if (!depois.has(p)) return false;
        return true;
      }),
      { numRuns: 200 },
    );
  });
});
