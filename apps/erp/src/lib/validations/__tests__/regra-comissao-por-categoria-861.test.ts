/**
 * #861 — a regra POR_CATEGORIA casa com a categoria do produto vendido: sem `categoriaId` nunca se
 * aplicava, logo o schema de criação recusa-a, com o erro no campo `categoriaId`. Os outros tipos não
 * a exigem. Escrito pelo verificador; um agente de implementação que o altere é BLOCKER.
 */
import { describe, expect, it } from 'vitest';
import { CreateRegraComissaoSchema } from '@/lib/validations/vendas';

const base = { nome: 'Por categoria', percentualBase: 20, descricao: 'Regra #861' };

describe('#861 CreateRegraComissaoSchema — POR_CATEGORIA exige categoriaId', () => {
  it('sem categoriaId → recusada, com o erro em categoriaId', () => {
    const r = CreateRegraComissaoSchema.safeParse({ ...base, tipo: 'POR_CATEGORIA' });
    expect(r.success).toBe(false);
    expect(r.error!.issues.some((i) => i.path[0] === 'categoriaId')).toBe(true);
  });

  it('categoriaId vazio (combobox por escolher) → recusada', () => {
    expect(CreateRegraComissaoSchema.safeParse({ ...base, tipo: 'POR_CATEGORIA', categoriaId: '' }).success).toBe(false);
  });

  it('com categoriaId → aceite e devolvido', () => {
    const r = CreateRegraComissaoSchema.parse({ ...base, tipo: 'POR_CATEGORIA', categoriaId: 'clx861categoria0000000000' });
    expect(r.categoriaId).toBe('clx861categoria0000000000');
  });

  it('FIXA e POR_META continuam a não exigir categoriaId', () => {
    expect(CreateRegraComissaoSchema.safeParse({ ...base, tipo: 'FIXA' }).success).toBe(true);
    expect(CreateRegraComissaoSchema.safeParse({ ...base, tipo: 'POR_META' }).success).toBe(true);
  });
});
