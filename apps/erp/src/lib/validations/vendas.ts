/**
 * Zod schemas — WS C Comercial (Vendas, POS, Comissões)
 * Partilhado cliente/servidor: sem 'server-only', sem imports de Prisma.
 *
 * DECISÃO PROVISÓRIA #7: Venda unificada — POS, Encomenda e Ecommerce.
 * Ver docs/handoff/ws-c-comercial.md.
 */

import { z } from 'zod';
import { taxaIvaSchema } from '@/lib/iva';
import { idEntidade, inicioDoDia, fimDoDia, erroDeTipo } from './common';

// ---------------------------------------------------------------------------
// Enums (espelham os enums Prisma em SCREAMING_SNAKE)
// ---------------------------------------------------------------------------

export const OrigemVendaEnum = z.enum(['POS', 'ENCOMENDA', 'ECOMMERCE', 'MANUAL']);

export const StatusVendaEnum = z.enum([
  'RASCUNHO',
  'PENDENTE',
  'CONFIRMADA',
  'EM_PREPARACAO',
  'FATURADA',
  'CONCLUIDA',
  'CANCELADA',
  'DEVOLVIDA',
]);

export const MetodoPagamentoTipoEnum = z.enum([
  'DINHEIRO',
  'CARTAO',
  'TRANSFERENCIA',
  'MPESA',
  'EMOLA',
  'CREDITO',
]);

export const StatusSessaoPOSEnum = z.enum(['ABERTA', 'FECHADA', 'SUSPENSA']);

export const TipoRegraComissaoEnum = z.enum([
  'FIXA',
  'ESCALONADA',
  'POR_CATEGORIA',
  'POR_META',
  'POR_PERIODO',
]);

export const StatusComissaoEnum = z.enum(['PENDENTE', 'APROVADA', 'PAGA', 'CANCELADA']);

// ---------------------------------------------------------------------------
// Item de Venda
// ---------------------------------------------------------------------------

export const CreateItemVendaSchema = z.object({
  produtoId: idEntidade('ID de produto inválido'),
  varianteId: idEntidade('ID de variante inválido').optional(),
  nomeProduto: z.string().min(1, 'Nome do produto obrigatório').max(200),
  sku: z.string().max(100).optional(),
  quantidade: z
    .number(erroDeTipo('Quantidade obrigatória'))
    .positive('Quantidade deve ser positiva'),
  precoUnitario: z
    .number(erroDeTipo('Preço unitário obrigatório'))
    .nonnegative('Preço não pode ser negativo'),
  desconto: z
    .number()
    .min(0, 'Desconto não pode ser negativo')
    .max(100, 'Desconto não pode exceder 100%')
    .default(0),
  taxaIva: taxaIvaSchema(),
});

// ---------------------------------------------------------------------------
// Pagamento
// ---------------------------------------------------------------------------

export const CreatePagamentoVendaSchema = z.object({
  tipo: MetodoPagamentoTipoEnum,
  valor: z.number(erroDeTipo('Valor do pagamento obrigatório')).positive('Valor deve ser positivo'),
  referencia: z.string().max(100).optional(),
  troco: z.number().nonnegative('Troco não pode ser negativo').optional(),
});

// ---------------------------------------------------------------------------
// Sessão POS
// ---------------------------------------------------------------------------

export const AbrirSessaoPOSSchema = z.object({
  sessaoCaixaId: idEntidade('ID de sessão de caixa inválido'),
  // lojaId removido (ADR-0003 A7 — multi-loja adiado; WS G não modela Loja)
});

export const FecharSessaoPOSSchema = z.object({
  sessaoPOSId: idEntidade('ID de sessão POS inválido'),
});

// ---------------------------------------------------------------------------
// Venda (DECISÃO PROVISÓRIA #7: unificada)
// ---------------------------------------------------------------------------

export const CreateVendaSchema = z
  .object({
    origem: OrigemVendaEnum.default('POS'),
    clienteId: idEntidade('ID de cliente inválido').optional(),
    vendedorId: idEntidade('ID de vendedor inválido'),
    sessaoPOSId: idEntidade('ID de sessão POS inválido').optional(),
    sessaoCaixaId: idEntidade('ID de sessão de caixa inválido').optional(),
    // ADR-0003 A10: localização de origem (serviço resolve default por tenant na Wave 2)
    localizacaoOrigemId: idEntidade('ID de localização inválido').optional(),
    // ADR-0003 A10 / decisão #7: campos de encomenda (origem=ENCOMENDA)
    dataEntregaPrevista: z.coerce.date().optional(),
    enderecoEntregaId: idEntidade('ID de endereço de entrega inválido').optional(),
    observacoes: z.string().max(1000).optional(),
    itens: z
      .array(CreateItemVendaSchema)
      .min(1, 'A venda deve ter pelo menos um item'),
    pagamentos: z
      .array(CreatePagamentoVendaSchema)
      .min(1, 'A venda deve ter pelo menos um pagamento'),
    dataVenda: z.coerce.date().optional(),
    // ADR-0041 §5: chave por tentativa de venda (terminal POS). Um retry com a mesma chave
    // devolve a venda já gravada em vez de duplicar documento, stock e caixa.
    chaveIdempotencia: z.string().min(1).max(100).optional(),
  })
  .refine(
    (data) => {
      // POS exige sessão de POS e de caixa vinculadas
      if (data.origem === 'POS') {
        return Boolean(data.sessaoPOSId && data.sessaoCaixaId);
      }
      return true;
    },
    {
      message: 'Venda POS requer sessaoPOSId e sessaoCaixaId',
      path: ['sessaoPOSId'],
    },
  );

export const UpdateVendaSchema = z.object({
  clienteId: idEntidade().optional().nullable(),
  observacoes: z.string().max(1000).optional().nullable(),
});

export const TransitarVendaSchema = z.object({
  vendaId: idEntidade('ID de venda inválido'),
  paraStatus: StatusVendaEnum,
  motivo: z.string().max(500).optional(),
});

/** Anular uma venda POS por nota de crédito (ADR-0041 §8). O motivo vai para a NC. */
export const AnularVendaSchema = z.object({
  vendaId: idEntidade('ID de venda inválido'),
  motivo: z.string().trim().min(1, 'Indique o motivo da anulação').max(500, 'Máximo 500 caracteres'),
});

export const FilterVendaSchema = z.object({
  cursor: z.string().optional(),
  take: z.number().int().min(1).max(100).default(25),
  /** Busca por número de venda ou nome do cliente */
  q: z.string().max(200).optional(),
  origem: OrigemVendaEnum.optional(),
  status: StatusVendaEnum.optional(),
  clienteId: idEntidade().optional(),
  vendedorId: idEntidade().optional(),
  sessaoPOSId: idEntidade().optional(),
  dataInicio: inicioDoDia().optional(),
  dataFim: fimDoDia().optional(),
  orderBy: z.enum(['dataVenda', 'total', 'createdAt']).default('dataVenda'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

// ---------------------------------------------------------------------------
// Regra de Comissão
// ---------------------------------------------------------------------------

export const CreateRegraComissaoSchema = z
  .object({
    nome: z.string().min(2, 'Nome obrigatório').max(100),
    tipo: TipoRegraComissaoEnum,
    vendedorId: idEntidade('ID de vendedor inválido').optional(),
    categoriaId: idEntidade('ID de categoria inválido').optional(),
    percentualBase: z
      .number()
      .min(0, 'Percentual não pode ser negativo')
      .max(100, 'Percentual não pode exceder 100'),
    percentualBonus: z
      .number()
      .min(0)
      .max(100)
      .optional(),
    valorMinimo: z.number().nonnegative().optional(),
    // #815: «sem tecto» é a ausência; 0 excluía todas as vendas.
    valorMaximo: z.number().positive('O valor máximo tem de ser maior do que zero').optional(),
    quantidadeMinima: z.number().nonnegative().optional(),
    metaPercentual: z.number().min(0).max(100).optional(),
    dataInicio: inicioDoDia().optional(),
    dataFim: fimDoDia().optional(),
    prioridade: z.number().int().min(1).max(99).default(1),
    descricao: z.string().max(500),
    ativa: z.boolean().default(true),
  })
  .refine(
    (data) => {
      if (data.valorMinimo !== undefined && data.valorMaximo !== undefined) {
        return data.valorMinimo <= data.valorMaximo;
      }
      return true;
    },
    {
      message: 'Valor mínimo deve ser menor ou igual ao valor máximo',
      path: ['valorMaximo'],
    },
  )
  // #861: a POR_CATEGORIA casa com a categoria do produto vendido; sem ela nunca se aplicava.
  .refine((data) => data.tipo !== 'POR_CATEGORIA' || data.categoriaId !== undefined, {
    message: 'Escolha a categoria de produtos a que a regra se aplica',
    path: ['categoriaId'],
  })
  // #815: a ESCALONADA aplica-se a partir do valor mínimo; sem ele nunca se aplicava.
  .refine((data) => data.tipo !== 'ESCALONADA' || data.valorMinimo !== undefined, {
    message: 'Indique a partir de que valor de venda a regra escalonada se aplica',
    path: ['valorMinimo'],
  })
  .refine(
    (data) => {
      if (data.dataInicio && data.dataFim) {
        return data.dataInicio <= data.dataFim;
      }
      return true;
    },
    {
      message: 'Data de início deve ser anterior à data de fim',
      path: ['dataFim'],
    },
  );

export const UpdateRegraComissaoSchema = z.object({
  nome: z.string().min(2).max(100).optional(),
  // #869: a categoria de uma POR_CATEGORIA corrige-se depois de criada (as antigas podem não ter).
  categoriaId: idEntidade().optional(),
  percentualBase: z.number().min(0).max(100).optional(),
  percentualBonus: z.number().min(0).max(100).optional().nullable(),
  valorMinimo: z.number().nonnegative().optional().nullable(),
  valorMaximo: z.number().positive('O valor máximo tem de ser maior do que zero').optional().nullable(),
  quantidadeMinima: z.number().nonnegative().optional().nullable(),
  metaPercentual: z.number().min(0).max(100).optional().nullable(),
  dataInicio: inicioDoDia().optional().nullable(),
  dataFim: fimDoDia().optional().nullable(),
  prioridade: z.number().int().min(1).max(99).optional(),
  descricao: z.string().max(500).optional(),
  ativa: z.boolean().optional(),
});

export const FilterRegraComissaoSchema = z.object({
  cursor: z.string().optional(),
  take: z.number().int().min(1).max(100).default(25),
  tipo: TipoRegraComissaoEnum.optional(),
  vendedorId: idEntidade().optional(),
  ativa: z.boolean().optional(),
});

export const FilterComissaoSchema = z.object({
  cursor: z.string().optional(),
  take: z.number().int().min(1).max(100).default(25),
  vendedorId: idEntidade().optional(),
  status: StatusComissaoEnum.optional(),
  dataInicio: inicioDoDia().optional(),
  dataFim: fimDoDia().optional(),
  orderBy: z.enum(['createdAt', 'valorComissao', 'pagoEm']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

/** Cancelar comissão (#131): o motivo fica registado em `detalhes`. */
export const CancelarComissaoSchema = z.object({
  id: idEntidade(),
  motivo: z.string().trim().min(10, 'Motivo deve ter pelo menos 10 caracteres').max(500),
});

// ---------------------------------------------------------------------------
// WS-10: Encomendas, Devoluções, Trocas, Vendedores
// ---------------------------------------------------------------------------

export const StatusEncomendaEnum = z.enum([
  'RASCUNHO',
  'CONFIRMADA',
  'PARCIALMENTE_ENTREGUE',
  'CONCLUIDA',
  'CANCELADA',
]);

export const StatusDevolucaoEnum = z.enum([
  'PENDENTE',
  'APROVADA',
  'PROCESSADA',
  'REJEITADA',
]);

export const MotivoDevolucaoEnum = z.enum([
  'DEFEITO',
  'PRODUTO_ERRADO',
  'INSATISFACAO',
  'EXCESSO_PEDIDO',
  'AVARIA_TRANSPORTE',
  'OUTRO',
]);

export const StatusVendedorEnum = z.enum(['ATIVO', 'INATIVO', 'SUSPENSO']);

// Vendedor
export const CreateVendedorSchema = z.object({
  colaboradorId: idEntidade().optional(),
  userId: idEntidade().optional(),
  nome: z.string().min(2, 'Nome obrigatório').max(200),
  email: z.string().email('Email inválido').optional(),
  telefone: z.string().max(30).optional(),
  metaMensal: z.number().nonnegative('Meta não pode ser negativa').optional(),
  observacoes: z.string().max(1000).optional(),
});

export const UpdateVendedorSchema = z.object({
  nome: z.string().min(2).max(200).optional(),
  email: z.string().email().optional().nullable(),
  telefone: z.string().max(30).optional().nullable(),
  metaMensal: z.number().nonnegative().optional().nullable(),
  status: StatusVendedorEnum.optional(),
  observacoes: z.string().max(1000).optional().nullable(),
});

export const FilterVendedorSchema = z.object({
  cursor: z.string().optional(),
  take: z.number().int().min(1).max(100).default(25),
  q: z.string().max(200).optional(),
  status: StatusVendedorEnum.optional(),
  orderBy: z.enum(['nome', 'createdAt']).default('nome'),
  order: z.enum(['asc', 'desc']).default('asc'),
});

// Item de Encomenda
export const CreateItemEncomendaSchema = z.object({
  produtoId: idEntidade('ID de produto inválido'),
  varianteId: idEntidade().optional(),
  nomeProduto: z.string().min(1).max(200),
  sku: z.string().max(100).optional(),
  quantidade: z.number().positive('Quantidade deve ser positiva'),
  precoUnitario: z.number().nonnegative('Preço não pode ser negativo'),
  desconto: z.number().min(0).max(100).default(0),
  taxaIva: taxaIvaSchema(),
});

// Encomenda
export const CreateEncomendaSchema = z.object({
  clienteId: idEntidade('ID de cliente inválido'),
  vendedorId: idEntidade().optional(),
  dataPrevista: z.coerce.date().optional(),
  enderecoEntregaId: idEntidade().optional(),
  notas: z.string().max(2000).optional(),
  itens: z.array(CreateItemEncomendaSchema).min(1, 'Encomenda deve ter pelo menos um item'),
});

export const UpdateEncomendaSchema = z.object({
  clienteId: idEntidade('ID de cliente inválido').optional(),
  itens: z.array(CreateItemEncomendaSchema).min(1, 'Encomenda deve ter pelo menos um item').optional(),
  dataPrevista: z.coerce.date().optional().nullable(),
  enderecoEntregaId: idEntidade().optional().nullable(),
  notas: z.string().max(2000).optional().nullable(),
  vendedorId: idEntidade().optional().nullable(),
});

export const FilterEncomendaSchema = z.object({
  cursor: z.string().optional(),
  take: z.number().int().min(1).max(100).default(25),
  q: z.string().max(200).optional(),
  status: StatusEncomendaEnum.optional(),
  clienteId: idEntidade().optional(),
  vendedorId: idEntidade().optional(),
  dataInicio: inicioDoDia().optional(),
  dataFim: fimDoDia().optional(),
  orderBy: z.enum(['dataPrevista', 'total', 'createdAt']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

export const TransitarEncomendaSchema = z.object({
  encomendaId: idEntidade('ID de encomenda inválido'),
  paraStatus: StatusEncomendaEnum,
  motivo: z.string().max(500).optional(),
  localizacaoId: idEntidade('Localização inválida').optional(), // para reservarStock ao confirmar
});

/** Confirmar uma encomenda (RASCUNHO → CONFIRMADA): a localização onde o stock é reservado. */
export const ConfirmarEncomendaSchema = z.object({
  encomendaId: idEntidade('ID de encomenda inválido'),
  localizacaoId: idEntidade('Seleccione a localização onde reservar o stock'),
});
export type ConfirmarEncomendaInput = z.infer<typeof ConfirmarEncomendaSchema>;

export const ConverterEncomendaEmVendaSchema = z.object({
  encomendaId: idEntidade('ID de encomenda inválido'),
  sessaoCaixaId: idEntidade().optional(),
  /** Localização de stock para baixa directa (fallback se não houver reservas) */
  localizacaoId: idEntidade().optional(),
  pagamentos: z
    .array(CreatePagamentoVendaSchema)
    .min(1, 'A venda deve ter pelo menos um pagamento'),
});

// Item de Devolução
export const CreateItemDevolucaoSchema = z.object({
  produtoId: idEntidade('ID de produto inválido'),
  varianteId: idEntidade().optional(),
  nomeProduto: z.string().min(1).max(200),
  sku: z.string().max(100).optional(),
  quantidade: z.number().positive('Quantidade deve ser positiva'),
  valorUnitario: z.number().nonnegative('Valor não pode ser negativo'),
  taxaIva: taxaIvaSchema(),
});

// Devolução
export const CreateDevolucaoSchema = z.object({
  clienteId: idEntidade('ID de cliente inválido'),
  vendaId: idEntidade().optional(),
  faturaId: idEntidade().optional(),
  motivo: MotivoDevolucaoEnum,
  reembolso: z.boolean().default(false),
  sessaoCaixaId: idEntidade().optional(), // para reembolso em caixa
  observacoes: z.string().max(2000).optional(),
  itens: z.array(CreateItemDevolucaoSchema).min(1, 'Devolução deve ter pelo menos um item'),
  localizacaoId: idEntidade().optional(), // destino do stock devolvido
});

export const FilterDevolucaoSchema = z.object({
  cursor: z.string().optional(),
  take: z.number().int().min(1).max(100).default(25),
  q: z.string().max(200).optional(),
  status: StatusDevolucaoEnum.optional(),
  motivo: MotivoDevolucaoEnum.optional(),
  clienteId: idEntidade().optional(),
  dataInicio: inicioDoDia().optional(),
  dataFim: fimDoDia().optional(),
  orderBy: z.enum(['createdAt', 'valorTotal']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

// Troca
export const CreateTrocaSchema = z.object({
  devolucaoId: idEntidade('ID de devolução inválido'),
  // Novo item para substituição
  novoItem: CreateItemEncomendaSchema,
  sessaoCaixaId: idEntidade().optional(),
  pagamentos: z
    .array(CreatePagamentoVendaSchema)
    .default([]),
  observacoes: z.string().max(2000).optional(),
  localizacaoId: idEntidade().optional(),
});

/**
 * Processar devolução (#130). A action aceita a localização opcional (chamadores antigos); o
 * ecrã exige-a — sem ela o stock devolvido não reentra em lado nenhum.
 */
export const ProcessarDevolucaoSchema = z.object({
  id: idEntidade('ID inválido'),
  localizacaoId: idEntidade().optional(),
  sessaoCaixaId: idEntidade().optional(),
});
export const ProcessarDevolucaoFormSchema = ProcessarDevolucaoSchema.extend({
  localizacaoId: idEntidade('Seleccione a localização onde o stock devolvido entra'),
});
export type ProcessarDevolucaoFormInput = z.infer<typeof ProcessarDevolucaoFormSchema>;

/** Nova troca pelo ecrã (#130): mesma action, com a localização de entrada obrigatória. */
export const CriarTrocaFormSchema = CreateTrocaSchema.extend({
  novoItem: CreateItemEncomendaSchema.extend({
    produtoId: idEntidade('Seleccione o produto de substituição'),
  }),
  localizacaoId: idEntidade('Seleccione a localização onde o stock devolvido entra'),
});

// ---------------------------------------------------------------------------
// Tipos inferidos
// ---------------------------------------------------------------------------

export type CreateVendaInput = z.infer<typeof CreateVendaSchema>;
export type UpdateVendaInput = z.infer<typeof UpdateVendaSchema>;
export type FilterVendaInput = z.infer<typeof FilterVendaSchema>;
export type TransitarVendaInput = z.infer<typeof TransitarVendaSchema>;
export type AnularVendaInput = z.infer<typeof AnularVendaSchema>;
export type CreateItemVendaInput = z.infer<typeof CreateItemVendaSchema>;
export type CreatePagamentoVendaInput = z.infer<typeof CreatePagamentoVendaSchema>;
export type AbrirSessaoPOSInput = z.infer<typeof AbrirSessaoPOSSchema>;
export type FecharSessaoPOSInput = z.infer<typeof FecharSessaoPOSSchema>;
export type CreateRegraComissaoInput = z.infer<typeof CreateRegraComissaoSchema>;
export type UpdateRegraComissaoInput = z.infer<typeof UpdateRegraComissaoSchema>;
export type FilterRegraComissaoInput = z.infer<typeof FilterRegraComissaoSchema>;
export type FilterComissaoInput = z.infer<typeof FilterComissaoSchema>;
export type CancelarComissaoInput = z.infer<typeof CancelarComissaoSchema>;

// WS-10
export type CreateVendedorInput = z.infer<typeof CreateVendedorSchema>;
export type UpdateVendedorInput = z.infer<typeof UpdateVendedorSchema>;
export type FilterVendedorInput = z.infer<typeof FilterVendedorSchema>;
export type CreateItemEncomendaInput = z.infer<typeof CreateItemEncomendaSchema>;
export type CreateEncomendaInput = z.infer<typeof CreateEncomendaSchema>;
export type UpdateEncomendaInput = z.infer<typeof UpdateEncomendaSchema>;
export type FilterEncomendaInput = z.infer<typeof FilterEncomendaSchema>;
export type TransitarEncomendaInput = z.infer<typeof TransitarEncomendaSchema>;
export type ConverterEncomendaEmVendaInput = z.infer<typeof ConverterEncomendaEmVendaSchema>;
export type CreateItemDevolucaoInput = z.infer<typeof CreateItemDevolucaoSchema>;
export type CreateDevolucaoInput = z.infer<typeof CreateDevolucaoSchema>;
export type FilterDevolucaoInput = z.infer<typeof FilterDevolucaoSchema>;
export type CreateTrocaInput = z.infer<typeof CreateTrocaSchema>;
export type CriarTrocaFormInput = z.infer<typeof CriarTrocaFormSchema>;
