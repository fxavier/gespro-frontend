'use server';
/**
 * Server Actions — Vendas + POS + Encomendas + Devoluções + Trocas + Vendedores (WS C + WS-10)
 */
import { createSafeAction } from '@/server/safe-action';
import { BusinessRuleError } from '@/lib/errors';
import {
  vendaService,
  sessaoPOSService,
  encomendaService,
  devolucaoService,
  trocaService,
  vendedorService,
} from '@/server/services/comercial/index';
import { listarCategorias, listarProdutos } from '@/server/services/inventario/catalogo.service';
import {
  CreateVendaSchema,
  UpdateVendaSchema,
  TransitarVendaSchema,
  AnularVendaSchema,
  AbrirSessaoPOSSchema,
  FecharSessaoPOSSchema,
  CreateEncomendaSchema,
  UpdateEncomendaSchema,
  TransitarEncomendaSchema,
  ConfirmarEncomendaSchema,
  ConverterEncomendaEmVendaSchema,
  CreateDevolucaoSchema,
  CreateTrocaSchema,
  ProcessarDevolucaoSchema,
  CreateVendedorSchema,
  UpdateVendedorSchema,
} from '@/lib/validations/vendas';
import { z } from 'zod';
import { idEntidade } from '@/lib/validations/common';

// ---------------------------------------------------------------------------
// Vendas
// ---------------------------------------------------------------------------

export const criarVenda = createSafeAction({
  schema: CreateVendaSchema,
  // #720: é a venda do terminal POS (só o pos-terminal a chama) — a mesma permissão da
  // rota /pos e das outras actions do POS. Com `vendas:criar` bastava não ter `pos:operar`
  // para vender pelo POS sem nunca poder abrir o ecrã.
  permission: 'pos:operar',
  revalidate: {
    paths: ['/vendas'],
    tags: ['vendas'],
  },
  handler: async (input, ctx) => {
    return vendaService.criar(input, ctx);
  },
});

export const atualizarVenda = createSafeAction({
  schema: z.object({
    id: idEntidade('ID inválido'),
    data: UpdateVendaSchema,
  }),
  permission: 'vendas:editar',
  revalidate: {
    tags: ['vendas'],
  },
  handler: async ({ id, data }, ctx) => {
    return vendaService.atualizar(id, data, ctx);
  },
});

export const transitarVendaAction = createSafeAction({
  schema: TransitarVendaSchema,
  permission: 'vendas:editar',
  revalidate: {
    tags: ['vendas'],
  },
  handler: async (input, ctx) => {
    return vendaService.transitar(input, ctx);
  },
});

export const cancelarVenda = createSafeAction({
  schema: z.object({
    id: idEntidade('ID inválido'),
    motivo: z.string().max(500).optional(),
  }),
  permission: 'vendas:cancelar',
  encerramento: true,
  revalidate: {
    paths: ['/vendas'],
    tags: ['vendas'],
  },
  handler: async ({ id, motivo }, ctx) => {
    return vendaService.transitar({ vendaId: id, paraStatus: 'CANCELADA', motivo }, ctx);
  },
});

/**
 * Anular uma venda POS paga por nota de crédito (ADR-0041 §8). A permissão é a de cancelar
 * vendas; a devolução mexe em caixa/banca, por isso exige ainda as mesmas permissões que a
 * liquidação da NC por devolução (`liquidarNotaCredito`): `caixa:operar` para a parte em
 * dinheiro e `financas:banca:escrita` para a parte bancária.
 */
export const anularVenda = createSafeAction({
  schema: AnularVendaSchema,
  permission: 'vendas:cancelar',
  revalidate: {
    paths: ['/vendas', '/vendas/notas-credito'],
    tags: ['vendas', 'faturacao'],
  },
  handler: async ({ vendaId, motivo }, ctx) => {
    const venda = await vendaService.buscarPorId(vendaId, ctx);
    const meios = new Set((venda.pagamentos ?? []).map((p) => p.tipo));
    if (meios.has('DINHEIRO') && !ctx.permissions.has('caixa:operar')) {
      throw new BusinessRuleError(
        'MEIO_PAGAMENTO_SEM_PERMISSAO',
        'Não tem permissão para operar o caixa: a devolução em dinheiro não é possível.',
      );
    }
    const bancarios = [...meios].some((m) => m !== 'DINHEIRO' && m !== 'CREDITO');
    if (bancarios && !ctx.permissions.has('financas:banca:escrita')) {
      throw new BusinessRuleError(
        'MEIO_PAGAMENTO_SEM_PERMISSAO',
        'Não tem permissão para movimentar contas bancárias: a devolução por cartão ou carteira móvel não é possível.',
      );
    }
    return vendaService.anular(vendaId, { motivo }, { tenantId: ctx.tenantId, userId: ctx.userId });
  },
});

// ---------------------------------------------------------------------------
// POS
// ---------------------------------------------------------------------------

export const abrirSessaoPOS = createSafeAction({
  schema: AbrirSessaoPOSSchema,
  permission: 'pos:operar',
  revalidate: {
    tags: ['sessao-pos'],
  },
  handler: async (input, ctx) => {
    return sessaoPOSService.abrir(input, ctx);
  },
});

export const fecharSessaoPOS = createSafeAction({
  schema: FecharSessaoPOSSchema,
  permission: 'pos:operar',
  revalidate: {
    paths: ['/pos'],
    tags: ['sessao-pos'],
  },
  handler: async (input, ctx) => {
    return sessaoPOSService.fechar(input, ctx);
  },
});

export const suspenderSessaoPOS = createSafeAction({
  schema: z.object({ sessaoPOSId: idEntidade() }),
  permission: 'pos:operar',
  revalidate: {
    tags: ['sessao-pos'],
  },
  handler: async ({ sessaoPOSId }, ctx) => {
    return sessaoPOSService.suspender(sessaoPOSId, ctx);
  },
});

export const retomarSessaoPOS = createSafeAction({
  schema: z.object({ sessaoPOSId: idEntidade() }),
  permission: 'pos:operar',
  revalidate: {
    tags: ['sessao-pos'],
  },
  handler: async ({ sessaoPOSId }, ctx) => {
    return sessaoPOSService.retomar(sessaoPOSId, ctx);
  },
});

// ---------------------------------------------------------------------------
// Encomendas (WS-10)
// ---------------------------------------------------------------------------

/**
 * Pesquisas para as caixas de selecção dos formulários de venda.
 *
 * São leituras, mas passam pelo pipeline de action porque quem as chama é um
 * Client Component — o termo vem do que o utilizador escreve. Devolvem poucos
 * campos de propósito: é o que a caixa mostra, nada mais.
 */
export const procurarVendedores = createSafeAction({
  schema: z.object({ q: z.string().max(200).optional() }),
  permission: 'vendas:vendedores:ver',
  permiteEmLeitura: true,
  handler: async ({ q }, ctx) => {
    const pagina = await vendedorService.listar(
      { q, status: 'ATIVO', take: 20, orderBy: 'nome', order: 'asc' },
      ctx,
    );
    return pagina.items.map((v) => ({ id: v.id, nome: v.nome }));
  },
});

/** #861 — categoria de uma regra de comissão POR_CATEGORIA (`ComboboxRemoto`). */
export const procurarCategoriasProduto = createSafeAction({
  schema: z.object({ q: z.string().max(200).optional() }),
  permission: 'produtos:ver',
  permiteEmLeitura: true,
  handler: async ({ q }, ctx) => {
    const pagina = await listarCategorias({ search: q, ativo: true, take: 20 }, ctx);
    return pagina.items.map((c) => ({ id: c.id, nome: c.nome }));
  },
});

export const procurarProdutos = createSafeAction({
  schema: z.object({ q: z.string().max(200).optional() }),
  permission: 'produtos:ver',
  permiteEmLeitura: true,
  handler: async ({ q }, ctx) => {
    const pagina = await listarProdutos(
      { search: q, ativo: true, take: 20, orderBy: 'nome', orderDir: 'asc' },
      ctx,
    );
    // `precoVenda` já vem serializado em string pelo serviço (ADR A9).
    return pagina.items.map((p) => ({
      id: p.id,
      nome: p.nome,
      sku: p.sku,
      precoVenda: p.precoVenda,
      taxaIva: p.taxaIva,
    }));
  },
});

/**
 * Pesquisa de produtos do terminal POS (#128): no servidor, por nome, SKU ou código de
 * barras, sobre o catálogo activo inteiro — o terminal só recebe à partida os primeiros 60.
 * Mesma permissão do terminal (quem vende tem de encontrar o que vende).
 */
export const procurarProdutosPOS = createSafeAction({
  schema: z.object({ q: z.string().trim().min(1).max(200) }),
  permission: 'pos:operar',
  permiteEmLeitura: true,
  handler: async ({ q }, ctx) => {
    const pagina = await listarProdutos(
      { search: q, ativo: true, take: 60, orderBy: 'nome', orderDir: 'asc' },
      ctx,
    );
    return pagina.items.map((p) => ({
      id: p.id,
      nome: p.nome,
      sku: p.sku,
      codigoBarras: p.codigoBarras,
      precoVenda: p.precoVenda,
      taxaIva: p.taxaIva,
    }));
  },
});

/**
 * Pesquisa de vendas pelo número para o `ComboboxRemoto` da nova devolução (#265). Com
 * `clienteId`, só as vendas desse cliente. Leitura: corre em modo de Leitura; só é chamada com
 * termo — nunca `procurar('')`.
 */
export const procurarVendas = createSafeAction({
  schema: z.object({
    q: z.string().trim().min(1).max(200),
    clienteId: idEntidade().optional(),
  }),
  permission: 'vendas:ver',
  permiteEmLeitura: true,
  handler: async ({ q, clienteId }, ctx) => {
    const pagina = await vendaService.listar(
      { q, clienteId, take: 50, orderBy: 'dataVenda', order: 'desc' },
      ctx,
    );
    return pagina.items.map((v) => ({ id: v.id, numero: v.numero, clienteNome: v.clienteNome }));
  },
});

/**
 * Linhas da factura de uma venda ainda por devolver (#562): a nova devolução pré-preenche-se
 * daqui — preço e taxa da factura, quantidade até facturado − já creditado. Leitura.
 */
export const obterLinhasDevolviveis = createSafeAction({
  schema: z.object({ vendaId: idEntidade('Seleccione a venda') }),
  permission: 'vendas:ver',
  permiteEmLeitura: true,
  handler: async ({ vendaId }, ctx) => devolucaoService.linhasDevolviveis(vendaId, ctx),
});

export const criarEncomenda = createSafeAction({
  schema: CreateEncomendaSchema,
  permission: 'vendas:encomendas:criar',
  revalidate: {
    paths: ['/vendas/pedidos'],
    tags: ['encomendas'],
  },
  handler: async (input, ctx) => {
    return encomendaService.criar(input, ctx);
  },
});

export const atualizarEncomenda = createSafeAction({
  schema: z.object({
    id: idEntidade('ID inválido'),
    data: UpdateEncomendaSchema,
  }),
  permission: 'vendas:encomendas:editar',
  revalidate: {
    tags: ['encomendas'],
    paths: ['/vendas/pedidos'],
  },
  handler: async ({ id, data }, ctx) => {
    return encomendaService.atualizar(id, data, ctx);
  },
});

export const transitarEncomenda = createSafeAction({
  schema: TransitarEncomendaSchema,
  permission: 'vendas:encomendas:confirmar',
  revalidate: {
    tags: ['encomendas'],
  },
  handler: async (input, ctx) => {
    return encomendaService.transitar(input, ctx);
  },
});

/** RASCUNHO → CONFIRMADA, reservando o stock na localização escolhida (#129). */
export const confirmarEncomenda = createSafeAction({
  schema: ConfirmarEncomendaSchema,
  permission: 'vendas:encomendas:confirmar',
  revalidate: {
    paths: ['/vendas/pedidos'],
    tags: ['encomendas'],
  },
  handler: async ({ encomendaId, localizacaoId }, ctx) => {
    return encomendaService.transitar({ encomendaId, paraStatus: 'CONFIRMADA', localizacaoId }, ctx);
  },
});

/**
 * Converter a partir do detalhe (#129): um pagamento a CRÉDITO pelo total da encomenda, sem
 * sessão de caixa — o serviço emite uma Factura (D 411, #563). O total lê-se no servidor.
 */
export const converterEncomendaEmVendaACredito = createSafeAction({
  schema: z.object({ encomendaId: idEntidade('ID de encomenda inválido') }),
  permission: 'vendas:encomendas:converter',
  revalidate: {
    paths: ['/vendas/pedidos', '/vendas'],
    tags: ['encomendas', 'vendas'],
  },
  handler: async ({ encomendaId }, ctx) => {
    const encomenda = await encomendaService.obter(encomendaId, ctx);
    return encomendaService.converterEmVenda(
      encomendaId,
      [{ tipo: 'CREDITO', valor: Number(encomenda.total) }],
      ctx,
    );
  },
});

export const converterEncomendaEmVenda = createSafeAction({
  schema: ConverterEncomendaEmVendaSchema,
  permission: 'vendas:encomendas:converter',
  revalidate: {
    paths: ['/vendas/pedidos', '/vendas'],
    tags: ['encomendas', 'vendas'],
  },
  handler: async ({ encomendaId, pagamentos, sessaoCaixaId, localizacaoId }, ctx) => {
    return encomendaService.converterEmVenda(
      encomendaId,
      pagamentos,
      ctx,
      { sessaoCaixaId, localizacaoId },
    );
  },
});

export const cancelarEncomenda = createSafeAction({
  schema: z.object({
    id: idEntidade('ID inválido'),
    localizacaoId: idEntidade().optional(),
  }),
  permission: 'vendas:encomendas:cancelar',
  encerramento: true,
  revalidate: {
    paths: ['/vendas/pedidos'],
    tags: ['encomendas'],
  },
  handler: async ({ id, localizacaoId }, ctx) => {
    return encomendaService.transitar(
      { encomendaId: id, paraStatus: 'CANCELADA', localizacaoId },
      ctx,
    );
  },
});

// ---------------------------------------------------------------------------
// Devoluções (WS-10)
// ---------------------------------------------------------------------------

export const criarDevolucao = createSafeAction({
  schema: CreateDevolucaoSchema,
  permission: 'vendas:devolucoes:criar',
  revalidate: {
    paths: ['/vendas/devolucoes'],
    tags: ['devolucoes'],
  },
  handler: async (input, ctx) => {
    return devolucaoService.criar(input, ctx);
  },
});

export const aprovarDevolucao = createSafeAction({
  schema: z.object({ id: idEntidade('ID inválido') }),
  permission: 'vendas:devolucoes:aprovar',
  revalidate: {
    paths: ['/vendas/devolucoes'],
    tags: ['devolucoes'],
  },
  handler: async ({ id }, ctx) => {
    return devolucaoService.aprovar(id, ctx);
  },
});

export const processarDevolucao = createSafeAction({
  schema: ProcessarDevolucaoSchema,
  permission: 'vendas:devolucoes:processar',
  revalidate: {
    paths: ['/vendas/devolucoes'],
    tags: ['devolucoes'],
  },
  handler: async ({ id, localizacaoId, sessaoCaixaId }, ctx) => {
    return devolucaoService.processar(id, ctx, { localizacaoId, sessaoCaixaId });
  },
});

export const rejeitarDevolucao = createSafeAction({
  schema: z.object({ id: idEntidade('ID inválido') }),
  permission: 'vendas:devolucoes:rejeitar',
  revalidate: {
    paths: ['/vendas/devolucoes'],
    tags: ['devolucoes'],
  },
  handler: async ({ id }, ctx) => {
    return devolucaoService.rejeitar(id, ctx);
  },
});

// ---------------------------------------------------------------------------
// Trocas (WS-10)
// ---------------------------------------------------------------------------

export const criarTroca = createSafeAction({
  schema: CreateTrocaSchema,
  permission: 'vendas:trocas:criar',
  revalidate: {
    paths: ['/vendas/trocas', '/vendas/devolucoes'],
    tags: ['trocas', 'devolucoes'],
  },
  handler: async (input, ctx) => {
    return trocaService.criar(input, ctx);
  },
});

// ---------------------------------------------------------------------------
// Vendedores (WS-10)
// ---------------------------------------------------------------------------

export const criarVendedor = createSafeAction({
  schema: CreateVendedorSchema,
  permission: 'vendas:vendedores:criar',
  revalidate: {
    paths: ['/vendas/vendedores'],
    tags: ['vendedores'],
  },
  handler: async (input, ctx) => {
    return vendedorService.criar(input, ctx);
  },
});

export const atualizarVendedor = createSafeAction({
  schema: z.object({
    id: idEntidade('ID inválido'),
    data: UpdateVendedorSchema,
  }),
  permission: 'vendas:vendedores:editar',
  revalidate: {
    paths: ['/vendas/vendedores'],
    tags: ['vendedores'],
  },
  handler: async ({ id, data }, ctx) => {
    return vendedorService.atualizar(id, data, ctx);
  },
});

/**
 * Desactivar, não apagar (#131): grava `status = INATIVO`. Pede a permissão mais restrita
 * (`excluir`) porque substitui o «Excluir» no ecrã.
 */
export const desativarVendedor = createSafeAction({
  schema: z.object({ id: idEntidade('ID inválido') }),
  permission: 'vendas:vendedores:excluir',
  revalidate: {
    paths: ['/vendas/vendedores'],
    tags: ['vendedores'],
  },
  handler: async ({ id }, ctx) => {
    return vendedorService.desativar(id, ctx);
  },
});

export const excluirVendedor = createSafeAction({
  schema: z.object({ id: idEntidade('ID inválido') }),
  permission: 'vendas:vendedores:excluir',
  revalidate: {
    paths: ['/vendas/vendedores'],
    tags: ['vendedores'],
  },
  handler: async ({ id }, ctx) => {
    return vendedorService.excluir(id, ctx);
  },
});
