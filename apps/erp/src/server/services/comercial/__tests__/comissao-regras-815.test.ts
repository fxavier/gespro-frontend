/**
 * #815 — oráculos das regras de comissão que o schema aceitava e o cálculo nunca aplicava, e do
 * mês da meta mensal.
 *
 * Contrato:
 *   - CreateRegraComissaoSchema recusa ESCALONADA sem `valorMinimo` (sem ele a regra nunca se
 *     aplicava); com ele, aceita, e o cálculo real (`calcularComissaoPura`) aplica-a ao valor que
 *     o schema devolveu.
 *   - `valorMaximo` = 0 é recusado no Create e no Update («sem tecto» é a ausência: 0 excluía todas
 *     as vendas); ausente (e `null` no Update) é aceite.
 *   - `inicioDoMesCivilMaputo(agora)` é o instante das 00:00 de Maputo (+02:00) do dia 1 do mês civil
 *     de Maputo que contém `agora` — o servidor corre em UTC.
 *
 * Escrito pelo verificador; um agente de implementação que o altere é BLOCKER.
 */
import { describe, it, expect } from 'vitest';
import { Prisma } from '@prisma/client';
import { CreateRegraComissaoSchema, UpdateRegraComissaoSchema } from '@/lib/validations/vendas';
import { inicioDoMesCivilMaputo } from '@/lib/periodo-fiscal';
import { calcularComissaoPura } from '../comissao-calculo';

const base = { nome: 'Escalão', percentualBase: 7, descricao: 'Regra #815' };

function erroEm(r: { success: boolean; error?: { issues: Array<{ path: PropertyKey[] }> } }, campo: string) {
  return !r.success && (r.error?.issues ?? []).some((i) => i.path[0] === campo);
}

describe('#815 ESCALONADA exige valorMinimo', () => {
  it('sem valorMinimo → recusada, com o erro no campo valorMinimo', () => {
    const r = CreateRegraComissaoSchema.safeParse({ ...base, tipo: 'ESCALONADA' });
    expect(r.success).toBe(false);
    expect(erroEm(r, 'valorMinimo')).toBe(true);
  });

  it('com valorMinimo → aceite, e o cálculo real aplica-a a partir dele', () => {
    const input = CreateRegraComissaoSchema.parse({ ...base, tipo: 'ESCALONADA', valorMinimo: 5000 });
    // O que o serviço grava (criarRegra): Decimal ou null.
    const gravada = {
      nome: input.nome,
      tipo: input.tipo,
      vendedorId: input.vendedorId ?? null,
      categoriaId: input.categoriaId ?? null,
      percentualBase: new Prisma.Decimal(input.percentualBase),
      percentualBonus: null,
      valorMinimo: input.valorMinimo != null ? new Prisma.Decimal(input.valorMinimo) : null,
      valorMaximo: input.valorMaximo != null ? new Prisma.Decimal(input.valorMaximo) : null,
      metaPercentual: null,
      dataInicio: null,
      dataFim: null,
    };
    const abaixo = calcularComissaoPura('v', '4999.99', [gravada], undefined, 0, '2026-06-15');
    expect(abaixo.percentualFinal.toString()).toBe('5');
    const acima = calcularComissaoPura('v', '5000', [gravada], undefined, 0, '2026-06-15');
    expect(acima.percentualFinal.toString()).toBe('7');
    expect(acima.valorComissao.toFixed(2)).toBe('350.00');
    expect(acima.regrasAplicadas).toContain('Escalão');
  });

  it('valorMinimo = 0 é um mínimo (aceite)', () => {
    expect(CreateRegraComissaoSchema.safeParse({ ...base, tipo: 'ESCALONADA', valorMinimo: 0 }).success).toBe(true);
  });

  it('os outros tipos continuam a não exigir valorMinimo', () => {
    // #861: a POR_CATEGORIA passou a exigir `categoriaId` (sem ele nunca se aplicava) — dá-se-lhe a
    // categoria para que este caso continue a provar só a ausência de `valorMinimo`.
    for (const tipo of ['FIXA', 'POR_META', 'POR_CATEGORIA'] as const) {
      const extra = tipo === 'POR_CATEGORIA' ? { categoriaId: 'clx861categoria0000000000' } : {};
      expect(CreateRegraComissaoSchema.safeParse({ ...base, tipo, ...extra }).success).toBe(true);
    }
  });
});

describe('#815 valorMaximo tem de ser > 0', () => {
  it('Create: 0 recusado no campo valorMaximo; ausente e positivo aceites', () => {
    const zero = CreateRegraComissaoSchema.safeParse({ ...base, tipo: 'FIXA', valorMaximo: 0 });
    expect(zero.success).toBe(false);
    expect(erroEm(zero, 'valorMaximo')).toBe(true);
    expect(CreateRegraComissaoSchema.safeParse({ ...base, tipo: 'FIXA' }).success).toBe(true);
    expect(CreateRegraComissaoSchema.safeParse({ ...base, tipo: 'FIXA', valorMaximo: 0.01 }).success).toBe(true);
  });

  it('Create: negativo recusado', () => {
    expect(CreateRegraComissaoSchema.safeParse({ ...base, tipo: 'FIXA', valorMaximo: -1 }).success).toBe(false);
  });

  it('Update: 0 recusado; null (limpar o tecto), ausente e positivo aceites', () => {
    const zero = UpdateRegraComissaoSchema.safeParse({ valorMaximo: 0 });
    expect(zero.success).toBe(false);
    expect(erroEm(zero, 'valorMaximo')).toBe(true);
    const nulo = UpdateRegraComissaoSchema.safeParse({ valorMaximo: null });
    expect(nulo.success).toBe(true);
    expect(nulo.data?.valorMaximo).toBeNull();
    expect(UpdateRegraComissaoSchema.safeParse({}).success).toBe(true);
    expect(UpdateRegraComissaoSchema.safeParse({ valorMaximo: 10000 }).success).toBe(true);
  });
});

describe('#815 inicioDoMesCivilMaputo', () => {
  it.each([
    // 00h30 de Maputo de 01/03 (ainda 28/02 em UTC) → Março.
    ['2026-02-28T22:30:00.000Z', '2026-02-28T22:00:00.000Z'],
    // Exactamente as 00h00 de Maputo de 01/03 → Março (início inclusivo).
    ['2026-02-28T22:00:00.000Z', '2026-02-28T22:00:00.000Z'],
    // 23h59:59,999 de Maputo de 28/02 → Fevereiro.
    ['2026-02-28T21:59:59.999Z', '2026-01-31T22:00:00.000Z'],
    // 23h59 de Maputo de 31/03 → Março.
    ['2026-03-31T21:59:00.000Z', '2026-02-28T22:00:00.000Z'],
    // 00h30 de Maputo de 01/04 (ainda 31/03 em UTC) → Abril.
    ['2026-03-31T22:30:00.000Z', '2026-03-31T22:00:00.000Z'],
    // 00h00 de Maputo de 01/01/2027 → Janeiro de 2027.
    ['2026-12-31T22:00:00.000Z', '2026-12-31T22:00:00.000Z'],
    // 23h30 de Maputo de 31/12/2026 → Dezembro de 2026.
    ['2026-12-31T21:30:00.000Z', '2026-11-30T22:00:00.000Z'],
    // Meio do mês.
    ['2026-06-15T10:00:00.000Z', '2026-05-31T22:00:00.000Z'],
  ])('%s → %s', (agora, esperado) => {
    expect(inicioDoMesCivilMaputo(new Date(agora)).toISOString()).toBe(esperado);
  });

  it('o resultado é sempre ≤ agora e está a menos de 31 dias e 1 h dele', () => {
    for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2028, 0, 1); t += 3 * 3_600_000 + 17 * 60_000) {
      const agora = new Date(t);
      const inicio = inicioDoMesCivilMaputo(agora);
      expect(inicio.getTime()).toBeLessThanOrEqual(t);
      expect(t - inicio.getTime()).toBeLessThan(31 * 86_400_000);
      // É meia-noite de Maputo de um dia 1.
      expect(new Date(inicio.getTime() + 2 * 3_600_000).toISOString().slice(8)).toBe('01T00:00:00.000Z');
    }
  });
});
