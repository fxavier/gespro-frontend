'use server';
/**
 * Server Actions — Comissões (WS C)
 * Permissões: comissoes:gerir, comissoes:pagar
 */
import { createSafeAction } from '@/server/safe-action';
import { comissaoService } from '@/server/services/comercial/comissao.service';
import {
  CreateRegraComissaoSchema,
  UpdateRegraComissaoSchema,
  CancelarComissaoSchema,
} from '@/lib/validations/vendas';
import { z } from 'zod';
import { idEntidade } from '@/lib/validations/common';

// ---------------------------------------------------------------------------
// Regras de comissão
// ---------------------------------------------------------------------------

export const criarRegraComissao = createSafeAction({
  schema: CreateRegraComissaoSchema,
  permission: 'comissoes:gerir',
  revalidate: {
    paths: ['/comissoes/regras'],
    tags: ['regras-comissao'],
  },
  handler: async (input, ctx) => {
    return comissaoService.criarRegra(input, ctx);
  },
});

export const atualizarRegraComissao = createSafeAction({
  schema: z.object({
    id: idEntidade('ID inválido'),
    data: UpdateRegraComissaoSchema,
  }),
  permission: 'comissoes:gerir',
  revalidate: {
    tags: ['regras-comissao'],
  },
  handler: async ({ id, data }, ctx) => {
    return comissaoService.atualizarRegra(id, data, ctx);
  },
});

export const ativarDesativarRegraComissao = createSafeAction({
  schema: z.object({
    id: idEntidade(),
    ativa: z.boolean(),
  }),
  permission: 'comissoes:gerir',
  revalidate: {
    tags: ['regras-comissao'],
  },
  handler: async ({ id, ativa }, ctx) => {
    return comissaoService.ativarDesativarRegra(id, ativa, ctx);
  },
});

// ---------------------------------------------------------------------------
// Gestão de comissões
// ---------------------------------------------------------------------------

export const aprovarComissao = createSafeAction({
  schema: z.object({ id: idEntidade() }),
  permission: 'comissoes:gerir',
  revalidate: {
    paths: ['/vendas/comissoes'],
    tags: ['comissoes'],
  },
  handler: async ({ id }, ctx) => {
    return comissaoService.aprovar(id, ctx);
  },
});

export const marcarComissaoPaga = createSafeAction({
  schema: z.object({ id: idEntidade() }),
  permission: 'comissoes:pagar',
  revalidate: {
    paths: ['/vendas/comissoes'],
    tags: ['comissoes'],
  },
  handler: async ({ id }, ctx) => {
    return comissaoService.marcarPaga(id, ctx);
  },
});

export const cancelarComissao = createSafeAction({
  schema: CancelarComissaoSchema,
  permission: 'comissoes:gerir',
  revalidate: {
    paths: ['/vendas/comissoes'],
    tags: ['comissoes'],
  },
  handler: async ({ id, motivo }, ctx) => {
    return comissaoService.cancelar(id, motivo, ctx);
  },
});
