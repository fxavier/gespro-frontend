/**
 * #710 — a tabela IRPS 2026 que o seed carrega, passada pelo motor, reproduz
 * ao cêntimo o CSV de docs/ (F + t × (R − L) por coluna de dependentes).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { calcularIRPS, escolherEscaloesPorDependentes } from '../payroll-calculo';
import { escaloesIRPS2026 } from '../../../../../prisma/seed/data/irps-2026';
import { CriarEscaloesIRPSSchema } from '@/lib/validations/payroll';

const CSV = resolve(__dirname, '../../../../../../../docs/tabela_irps_mocambique_2026.csv');

/** Parte uma linha CSV com campos entre aspas e vírgula decimal. */
function campos(linha: string): string[] {
  return linha
    .trim()
    .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map((c) => c.replace(/"/g, '').replace(',', '.'));
}

const linhas = readFileSync(CSV, 'utf8').replace(/^﻿/, '').trim().split('\n').slice(1).map(campos);
const escaloes = escaloesIRPS2026();

describe('#710 — tabela IRPS 2026 por dependentes', () => {
  it('o CSV tem dez escalões', () => expect(linhas).toHaveLength(10));

  for (const [min, max, f0, f1, f2, f3, f4, coef] of linhas) {
    const fixas = [f0, f1, f2, f3, f4];
    const L = Number(min);
    const pontos = max ? [L, Math.round(((L + Number(max)) / 2) * 100) / 100, Number(max)] : [L, L + 12345.67];
    for (const n of [0, 1, 2, 3, 4, 7]) {
      const F = fixas[Math.min(n, 4)];
      it(`${min}–${max || '∞'} com ${n} dependentes`, () => {
        for (const R of pontos) {
          const esperado = F ? new Prisma.Decimal(F).plus(new Prisma.Decimal(coef).times(R - L)).toDecimalPlaces(2) : new Prisma.Decimal(0);
          const obtido = calcularIRPS(new Prisma.Decimal(R), escolherEscaloesPorDependentes(escaloes, n));
          expect(obtido.toFixed(2), `R = ${R}`).toBe(esperado.toFixed(2));
        }
      });
    }
  }

  it('passa a validação do formulário de nova vigência', () => {
    const r = CriarEscaloesIRPSSchema.safeParse({
      vigenciaInicio: new Date(Date.UTC(2026, 0, 1)),
      descricao: 'Lei 11/2025',
      escaloes: escaloes.map((e) => ({
        ...e,
        limiteInferior: e.limiteInferior.toNumber(),
        limiteSuperior: e.limiteSuperior?.toNumber() ?? null,
        taxa: e.taxa.toNumber(),
        parcelaAbater: e.parcelaAbater.toNumber(),
      })),
    });
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  });
});
