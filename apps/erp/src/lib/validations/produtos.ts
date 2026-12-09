// Validações Zod — Catálogo de Produtos (WS A)
// Partilhado cliente/servidor. Nunca importar lógica server-only aqui.

import { z } from 'zod';
import { parcial, idEntidade } from './common';
import { taxaIvaSchema } from '@/lib/iva';

// ─── Categoria de Produto ─────────────────────────────────────────────────────

export const CategoriaProdutoCreateSchema = z.object({
  nome: z.string().min(1, 'Nome é obrigatório').max(100),
  descricao: z.string().max(500).optional(),
  cor: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/, 'Cor deve ser um código hexadecimal válido')
    .default('#6366f1'),
  icone: z.string().max(50).optional(),
  ativo: z.boolean().default(true),
});

export const CategoriaProdutoUpdateSchema = parcial(CategoriaProdutoCreateSchema);

export const CategoriaProdutoFilterSchema = z.object({
  search: z.string().optional(),
  ativo: z.boolean().optional(),
  cursor: z.string().optional(),
  take: z.coerce.number().int().min(1).max(100).default(25),
});

export type CategoriaProdutoCreate = z.infer<typeof CategoriaProdutoCreateSchema>;
export type CategoriaProdutoUpdate = z.infer<typeof CategoriaProdutoUpdateSchema>;
export type CategoriaProdutoFilter = z.infer<typeof CategoriaProdutoFilterSchema>;

// ─── Produto ──────────────────────────────────────────────────────────────────

/** Partilhada com o formulário de edição de produto, que tem o seu próprio schema. */
export const MENSAGEM_TAXA_IVA_PRODUTO = 'Taxa de IVA deve ser 0 (isento) ou 0.16 (16%)';

export const ProdutoCreateSchema = z.object({
  sku: z.string().min(1, 'SKU é obrigatório').max(50),
  codigoBarras: z.string().max(50).optional(),
  nome: z.string().min(1, 'Nome é obrigatório').max(200),
  descricao: z.string().max(2000).optional(),
  categoriaId: idEntidade('ID de categoria inválido'),
  marca: z.string().max(100).optional(),
  unidadeMedida: z.string().min(1, 'Unidade de medida é obrigatória').max(20),
  precoVenda: z.coerce.number().nonnegative('Preço de venda deve ser positivo'),
  precoCompra: z.coerce.number().nonnegative('Preço de compra deve ser positivo'),
  taxaIva: taxaIvaSchema(MENSAGEM_TAXA_IVA_PRODUTO),
  stockMinimo: z.coerce.number().nonnegative().default(0),
  stockMaximo: z.coerce.number().positive().optional(),
  dataValidade: z.coerce.date().optional(),
  imagens: z.array(z.string().url()).default([]),
  ativo: z.boolean().default(true),
});

export const ProdutoUpdateSchema = parcial(ProdutoCreateSchema).omit({ sku: true });

export const ProdutoFilterSchema = z.object({
  search: z.string().optional(),
  categoriaId: z.string().optional(),
  ativo: z.boolean().optional(),
  stockBaixo: z.boolean().optional(),
  cursor: z.string().optional(),
  take: z.coerce.number().int().min(1).max(100).default(25),
  orderBy: z
    .enum(['nome', 'sku', 'createdAt', 'precoVenda', 'stockMinimo'])
    .default('createdAt'),
  orderDir: z.enum(['asc', 'desc']).default('desc'),
});

export type ProdutoCreate = z.infer<typeof ProdutoCreateSchema>;
export type ProdutoUpdate = z.infer<typeof ProdutoUpdateSchema>;
export type ProdutoFilter = z.infer<typeof ProdutoFilterSchema>;

// ─── Variante de Produto ──────────────────────────────────────────────────────

export const VarianteProdutoCreateSchema = z.object({
  produtoId: idEntidade('ID de produto inválido'),
  nome: z.string().min(1).max(100),
  valor: z.string().min(1).max(100),
  precoAdicional: z.coerce.number().default(0),
});

export const VarianteProdutoUpdateSchema = parcial(VarianteProdutoCreateSchema).omit({
  produtoId: true,
});

export type VarianteProdutoCreate = z.infer<typeof VarianteProdutoCreateSchema>;
export type VarianteProdutoUpdate = z.infer<typeof VarianteProdutoUpdateSchema>;
