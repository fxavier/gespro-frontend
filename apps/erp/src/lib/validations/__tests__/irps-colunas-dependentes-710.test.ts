/**
 * #710 — uma vigência IRPS com tabelas por dependentes (colunas 0..n).
 *
 * O schema validava a contiguidade sobre todas as linhas juntas, ordenadas por
 * `ordem`: duas colunas com escalões 1..3 cada eram recusadas. Cada coluna é
 * uma tabela própria; a coluna 0 (tabela geral) é obrigatória; e a fonte legal
 * fica na `descricao` sempre que há colunas por dependentes.
 */
import { describe, it, expect } from 'vitest';
import { CriarEscaloesIRPSSchema } from '../payroll';

function coluna(n: number, base = 0) {
  return [
    { ordem: 1, limiteInferior: 0, limiteSuperior: 20_250 + base, taxa: 0, parcelaAbater: 0, numeroDependentes: n },
    { ordem: 2, limiteInferior: 20_250 + base, limiteSuperior: 50_000, taxa: 0.1, parcelaAbater: 2_025, numeroDependentes: n },
    { ordem: 3, limiteInferior: 50_000, limiteSuperior: null, taxa: 0.2, parcelaAbater: 7_025, numeroDependentes: n },
  ];
}

const FONTE = 'BR I série n.º 00/2026 — tabela de retenção';

describe('CriarEscaloesIRPSSchema — colunas por dependentes (#710)', () => {
  it('aceita a tabela geral sozinha, sem descrição (comportamento anterior)', () => {
    const r = CriarEscaloesIRPSSchema.safeParse({ vigenciaInicio: '2099-01-01', escaloes: coluna(0) });
    expect(r.success).toBe(true);
  });

  it('aceita várias colunas, cada uma com os seus escalões 1..n', () => {
    const r = CriarEscaloesIRPSSchema.safeParse({
      vigenciaInicio: '2099-01-01',
      descricao: FONTE,
      escaloes: [...coluna(0), ...coluna(1, 1_000), ...coluna(2, 2_000)],
    });
    expect(r.success).toBe(true);
  });

  it('valida a contiguidade dentro de cada coluna', () => {
    const partida = coluna(2);
    partida[1] = { ...partida[1], limiteSuperior: null }; // escalão do meio sem limite
    const r = CriarEscaloesIRPSSchema.safeParse({
      vigenciaInicio: '2099-01-01',
      descricao: FONTE,
      escaloes: [...coluna(0), ...partida],
    });
    expect(r.success).toBe(false);
  });

  it('recusa uma vigência sem a coluna 0 (tabela geral)', () => {
    const r = CriarEscaloesIRPSSchema.safeParse({
      vigenciaInicio: '2099-01-01',
      descricao: FONTE,
      escaloes: coluna(1),
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues.map((i) => i.message).join(' ')).toMatch(/tabela geral/i);
    }
  });

  it('recusa ordens repetidas dentro da mesma coluna', () => {
    const r = CriarEscaloesIRPSSchema.safeParse({
      vigenciaInicio: '2099-01-01',
      escaloes: [...coluna(0), { ...coluna(0)[2] }],
    });
    expect(r.success).toBe(false);
  });

  it('exige a fonte legal na descrição quando há colunas por dependentes', () => {
    const sem = CriarEscaloesIRPSSchema.safeParse({
      vigenciaInicio: '2099-01-01',
      escaloes: [...coluna(0), ...coluna(1)],
    });
    expect(sem.success).toBe(false);
    if (!sem.success) {
      expect(sem.error.issues.map((i) => i.message).join(' ')).toMatch(/fonte legal/i);
    }
    const branco = CriarEscaloesIRPSSchema.safeParse({
      vigenciaInicio: '2099-01-01',
      descricao: '   ',
      escaloes: [...coluna(0), ...coluna(1)],
    });
    expect(branco.success).toBe(false);
  });
});
