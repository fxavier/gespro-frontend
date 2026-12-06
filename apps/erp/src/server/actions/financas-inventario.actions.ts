'use server';
/**
 * Regularização de inventário — sistema periódico (ADR-0042, #764). Regularizar e estornar são
 * passos do fecho: usam `financas:fechar_periodo` (adenda de 2026-12-06, sem permissão nova).
 */
import { createSafeAction } from '@/server/safe-action';
import {
  DefinirSistemaInventarioSchema,
  EstornarRegularizacaoSchema,
  PreverRegularizacaoSchema,
  RegularizarInventarioSchema,
} from '@/lib/validations/regularizacao-inventario';
import {
  definirSistemaInventario,
  estornarRegularizacaoInventario,
  preverRegularizacao,
  regularizarInventario,
} from '@/server/services/financas/regularizacao-inventario.service';

const REVALIDAR = {
  tags: ['regularizacao-inventario', 'periodos-contabeis', 'contabilidade'],
  paths: ['/contabilidade/regularizacao-inventario'],
};

export const preverRegularizacaoAction = createSafeAction({
  schema: PreverRegularizacaoSchema,
  permission: 'financas:ver',
  permiteEmLeitura: true,
  handler: (input, ctx) => preverRegularizacao(input, ctx),
});

export const regularizarInventarioAction = createSafeAction({
  schema: RegularizarInventarioSchema,
  permission: 'financas:fechar_periodo',
  revalidate: REVALIDAR,
  handler: (input, ctx) => regularizarInventario(input, ctx),
});

export const estornarRegularizacaoAction = createSafeAction({
  schema: EstornarRegularizacaoSchema,
  permission: 'financas:fechar_periodo',
  revalidate: REVALIDAR,
  handler: (input, ctx) => estornarRegularizacaoInventario(input, ctx),
});

export const definirSistemaInventarioAction = createSafeAction({
  schema: DefinirSistemaInventarioSchema,
  permission: 'financas:fechar_periodo',
  revalidate: REVALIDAR,
  handler: (input, ctx) => definirSistemaInventario(input, ctx),
});
