'use server';
import { createSafeAction } from '@/server/safe-action';
import {
  AbrirSessaoCaixaSchema,
  FecharSessaoCaixaSchema,
  SangriaSchema,
  CancelarSessaoCaixaSchema,
  ReforcoSchema,
  FiltroSessaoCaixaSchema,
  FiltroMovimentoCaixaSchema,
} from '@/lib/validations/caixa';
import * as caixa from '@/server/services/financas/caixa.service';
import { z } from 'zod';
import { idEntidade } from '@/lib/validations/common';

export const abrirSessaoCaixa = createSafeAction({
  schema: AbrirSessaoCaixaSchema,
  permission: 'caixa:abertura',
  revalidate: { tags: ['caixa'] },
  handler: (input, ctx) => caixa.abrirSessao(input, ctx),
});

export const fecharSessaoCaixa = createSafeAction({
  schema: FecharSessaoCaixaSchema,
  permission: 'caixa:fecho',
  encerramento: true,
  revalidate: { tags: ['caixa'] },
  handler: (input, ctx) => caixa.fecharSessao(input, ctx),
});

export const cancelarSessaoCaixa = createSafeAction({
  schema: CancelarSessaoCaixaSchema,
  permission: 'caixa:cancelar',
  encerramento: true,
  revalidate: { tags: ['caixa'] },
  handler: (input, ctx) => caixa.cancelarSessao(input.sessaoCaixaId, input.motivo, ctx),
});

export const registarSangria = createSafeAction({
  schema: SangriaSchema,
  permission: 'caixa:sangria',
  revalidate: { tags: ['caixa'] },
  handler: (input, ctx) => caixa.registarSangria(input, ctx),
});

export const registarReforco = createSafeAction({
  schema: ReforcoSchema,
  permission: 'caixa:reforco',
  revalidate: { tags: ['caixa'] },
  handler: (input, ctx) => caixa.registarReforco(input, ctx),
});

export const obterSessaoAtual = createSafeAction({
  permission: 'caixa:leitura',
  permiteEmLeitura: true,
  handler: (_, ctx) => caixa.obterSessaoAtual(ctx),
});

export const obterSessaoCaixa = createSafeAction({
  schema: z.object({ id: idEntidade() }),
  permission: 'caixa:leitura',
  permiteEmLeitura: true,
  handler: (input, ctx) => caixa.obterSessao(input.id, ctx),
});

export const listarSessoesCaixa = createSafeAction({
  schema: FiltroSessaoCaixaSchema,
  permission: 'caixa:leitura',
  permiteEmLeitura: true,
  handler: (input, ctx) => caixa.listarSessoes(input, ctx),
});

export const listarMovimentosCaixa = createSafeAction({
  schema: FiltroMovimentoCaixaSchema,
  permission: 'caixa:leitura',
  permiteEmLeitura: true,
  handler: (input, ctx) => caixa.listarMovimentos(input, ctx),
});

export const obterResumoCaixa = createSafeAction({
  schema: z.object({ sessaoCaixaId: idEntidade() }),
  permission: 'caixa:leitura',
  permiteEmLeitura: true,
  handler: (input, ctx) => caixa.resumoSessao(input.sessaoCaixaId, ctx),
});
