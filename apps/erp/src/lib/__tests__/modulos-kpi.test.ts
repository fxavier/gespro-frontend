/**
 * Oráculo do nó 1.7 (spec 26, ADR-0051 §1 «integrações de apresentação» e §4) — escrito pelo
 * VERIFICADOR; alterá-lo do lado de quem implementa é BLOCKER.
 *
 * Contrato: `seccaoDeKpiVisivel(estados, moduloFonte)` (função pura em `src/lib/modulos.ts`) decide se
 * a secção de KPI de um módulo-fonte aparece no /dashboard e no /analytics:
 *   visível ⟺ estados[moduloFonte] ∈ {ACTIVO, LEITURA}.
 * DESLIGADO e INDISPONIVEL escondem a secção. A leitura de cálculo nunca filtra — só a apresentação
 * (ADR-0051 §4); por isso a função recebe o estado e não decide mais nada.
 */
import { describe, it, expect } from 'vitest';
import * as modulos from '@/lib/modulos';
import { MODULOS, type CodigoModulo, type EstadoModulo } from '@/lib/modulos';

type Fn = (estados: Record<CodigoModulo, EstadoModulo>, moduloFonte: CodigoModulo) => boolean;

function fn(): Fn {
  const f = (modulos as Record<string, unknown>).seccaoDeKpiVisivel;
  expect(typeof f, 'src/lib/modulos.ts exporta seccaoDeKpiVisivel').toBe('function');
  return f as Fn;
}

const CODIGOS = Object.keys(MODULOS) as CodigoModulo[];

/** Todos ACTIVO, excepto `fonte`, que fica em `estado`. */
function estadosCom(fonte: CodigoModulo, estado: EstadoModulo): Record<CodigoModulo, EstadoModulo> {
  const e = Object.fromEntries(CODIGOS.map((c) => [c, 'ACTIVO'])) as Record<CodigoModulo, EstadoModulo>;
  e[fonte] = estado;
  return e;
}

/** Módulos-fonte declarados como integração de apresentação no catálogo (NUCLEO e ANALYTICS). */
function fontesDeApresentacao(): CodigoModulo[] {
  const fontes = new Set<CodigoModulo>();
  for (const def of Object.values(MODULOS)) {
    for (const i of def.integracoesOpcionais ?? []) if (i.tipo === 'apresentacao') fontes.add(i.com);
  }
  return [...fontes];
}

const ESPERADO: Record<EstadoModulo, boolean> = {
  ACTIVO: true,
  LEITURA: true,
  DESLIGADO: false,
  INDISPONIVEL: false,
};

describe('seccaoDeKpiVisivel — os quatro estados (ADR-0051 §1, apresentação)', () => {
  it('o catálogo declara integrações de apresentação (o contexto do contrato)', () => {
    const fontes = fontesDeApresentacao();
    expect(fontes.length).toBeGreaterThan(0);
    expect(fontes).toEqual(expect.arrayContaining(['VENDAS_POS', 'INVENTARIO', 'RH']));
  });

  for (const [estado, visivel] of Object.entries(ESPERADO) as [EstadoModulo, boolean][]) {
    it(`${estado} → ${visivel ? 'mostra' : 'esconde'} a secção, para todos os módulos-fonte`, () => {
      const f = fn();
      for (const fonte of fontesDeApresentacao()) {
        expect(f(estadosCom(fonte, estado), fonte), `${fonte} em ${estado}`).toBe(visivel);
      }
    });
  }

  it('decide só pelo estado do módulo-fonte, não pelo dos outros', () => {
    const f = fn();
    const todosDesligados = Object.fromEntries(
      CODIGOS.map((c) => [c, 'DESLIGADO']),
    ) as Record<CodigoModulo, EstadoModulo>;
    expect(f({ ...todosDesligados, INVENTARIO: 'ACTIVO' }, 'INVENTARIO')).toBe(true);
    expect(f({ ...todosDesligados, INVENTARIO: 'LEITURA' }, 'INVENTARIO')).toBe(true);
    expect(f(estadosCom('INVENTARIO', 'INDISPONIVEL'), 'INVENTARIO')).toBe(false);
    expect(f(estadosCom('INVENTARIO', 'INDISPONIVEL'), 'RH')).toBe(true);
  });

  it('é pura: não muta os estados recebidos', () => {
    const f = fn();
    const e = estadosCom('CAIXA', 'LEITURA');
    const copia = { ...e };
    f(e, 'CAIXA');
    expect(e).toEqual(copia);
  });
});
