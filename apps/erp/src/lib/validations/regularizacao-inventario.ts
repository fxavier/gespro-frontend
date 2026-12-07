/**
 * Validações Zod da regularização de inventário (ADR-0042, #764).
 * Partilhado cliente/servidor — sem 'server-only'.
 */
import { z } from 'zod';
import { idEntidade } from './common';

/** Custo unitário: decimal não negativo, até 6 casas (o custo médio guarda 6). */
const custoUnitario = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,6})?$/, 'Custo unitário inválido — use um número com ponto decimal, até 6 casas');

const custosPorProduto = z.record(idEntidade('ID do produto inválido'), custoUnitario);

export const PreverRegularizacaoSchema = z.object({
  periodoId: idEntidade('ID do período inválido'),
  custosIniciais: custosPorProduto.optional(),
  custosDeclarados: custosPorProduto.optional(),
});
export const RegularizarInventarioSchema = PreverRegularizacaoSchema;
export type RegularizarInventarioInput = z.infer<typeof RegularizarInventarioSchema>;

export const EstornarRegularizacaoSchema = z.object({
  regularizacaoId: idEntidade('ID da regularização inválido'),
  motivo: z.string().trim().min(10, 'Motivo deve ter pelo menos 10 caracteres'),
});
export type EstornarRegularizacaoInput = z.infer<typeof EstornarRegularizacaoSchema>;

export const DefinirSistemaInventarioSchema = z.object({
  sistema: z.enum(['NAO_APLICAVEL', 'PERIODICO'], 'Sistema de inventário inválido'),
});
