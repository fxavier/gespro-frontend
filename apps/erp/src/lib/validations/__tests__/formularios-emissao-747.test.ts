/**
 * #747 — os schemas dos formulários únicos de factura e de nota de crédito.
 *
 * Cada caso afirma o CAMPO e a mensagem: o formulário só mostra o que chega ao caminho certo.
 */
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { EmitirFaturaFormSchema, EmitirNotaCreditoFormSchema } from '@/lib/validations/faturacao';

const linha = { descricao: 'Serviço', quantidade: 2, precoUnitario: 100, desconto: 0, taxaIva: 0.16 };
const fatura = {
  clienteId: 'cjld2cjxh0000qzrmn831i7rn',
  moeda: 'MZN',
  dataEmissao: new Date('2026-10-07T12:00:00+02:00'),
  dataVencimento: new Date('2026-11-06T12:00:00+02:00'),
  linhas: [linha],
};
const nota = {
  faturaOriginalId: 'cjld2cjxh0001qzrmn831i7ro',
  motivo: 'Devolução de mercadoria',
  dataEmissao: fatura.dataEmissao,
  linhas: [linha],
};

/** `{ 'linhas.0.quantidade': 'mensagem' }` */
function erros(schema: z.ZodType, dados: unknown): Record<string, string> {
  const r = schema.safeParse(dados);
  return r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message]));
}

const FORMULARIOS = [
  ['factura', EmitirFaturaFormSchema, fatura],
  ['nota de crédito', EmitirNotaCreditoFormSchema, nota],
] as const;

describe.each(FORMULARIOS)('formulário de %s — linhas (#747)', (_nome, schema, base) => {
  const comLinha = (l: object) => erros(schema, { ...base, linhas: [{ ...linha, ...l }] });

  it('aceita o documento válido', () => {
    expect(erros(schema, base)).toEqual({});
  });

  it.each([
    ['descrição vazia', { descricao: '' }, 'descricao', 'Descrição obrigatória'],
    ['quantidade 0', { quantidade: 0 }, 'quantidade', 'Quantidade deve ser positiva'],
    ['quantidade por preencher', { quantidade: undefined }, 'quantidade', 'Quantidade obrigatória'],
    ['preço negativo', { precoUnitario: -5 }, 'precoUnitario', 'Preço não pode ser negativo'],
    ['preço por preencher', { precoUnitario: undefined }, 'precoUnitario', 'Preço unitário obrigatório'],
    ['preço com 3 casas', { precoUnitario: 1.005 }, 'precoUnitario', 'Máximo 2 casas decimais'],
    ['desconto negativo', { desconto: -1 }, 'desconto', 'Desconto não pode ser negativo'],
    ['desconto com 3 casas', { desconto: 1.005 }, 'desconto', 'Máximo 2 casas decimais'],
    ['desconto acima da linha', { desconto: 200.01 }, 'desconto', 'O desconto não pode exceder o valor da linha (quantidade × preço).'],
  ])('%s: erro no próprio campo', (_caso, l, campo, mensagem) => {
    const r = comLinha(l);
    // Preço negativo arrasta também a regra #617 (desconto 0 > valor negativo da linha): não é o que se afirma aqui.
    if (campo === 'precoUnitario') delete r['linhas.0.desconto'];
    expect(r).toEqual({ [`linhas.0.${campo}`]: mensagem });
  });

  it('sem linhas: recusa', () => {
    expect(Object.keys(erros(schema, { ...base, linhas: [] }))).toEqual(['linhas']);
  });

  it('linha a 0%: exige o motivo na linha certa; só espaços não é motivo', () => {
    const isenta = { ...linha, taxaIva: 0 };
    const esperado = { 'linhas.1.motivoIsencao': 'Indique o motivo de isenção (IVA a 0%).' };
    expect(erros(schema, { ...base, linhas: [linha, isenta] })).toEqual(esperado);
    expect(erros(schema, { ...base, linhas: [linha, { ...isenta, motivoIsencao: '   ' }] })).toEqual(esperado);
    expect(erros(schema, { ...base, linhas: [linha, { ...isenta, motivoIsencao: 'Artigo 9.º do CIVA' }] })).toEqual({});
  });
});

describe('formulário de factura — cabeçalho (#747)', () => {
  it('vencimento anterior à emissão: erro no vencimento; o próprio dia serve', () => {
    expect(erros(EmitirFaturaFormSchema, { ...fatura, dataVencimento: new Date('2026-10-06T12:00:00+02:00') })).toEqual({
      dataVencimento: 'Data de vencimento não pode ser anterior à data de emissão',
    });
    expect(erros(EmitirFaturaFormSchema, { ...fatura, dataVencimento: fatura.dataEmissao })).toEqual({});
  });

  it('sem cliente: recusa', () => {
    expect(erros(EmitirFaturaFormSchema, { ...fatura, clienteId: '' })).toEqual({ clienteId: 'Cliente obrigatório' });
  });
});

describe('formulário de nota de crédito — cabeçalho (#747)', () => {
  it('sem factura escolhida e sem motivo: as mensagens dizem o que falta', () => {
    expect(erros(EmitirNotaCreditoFormSchema, { ...nota, faturaOriginalId: '', motivo: '' })).toEqual({
      faturaOriginalId: 'Factura original obrigatória',
      motivo: 'Motivo obrigatório',
    });
  });
});
