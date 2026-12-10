import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { taxaIvaSchema } from '@/lib/iva';
import { FORMAS_PAGAMENTO, type FormaPagamento } from '@/lib/meios-pagamento';
import { NATUREZAS_NOTA_DEBITO, motivoIsencaoEmFalta } from '@/lib/nota-debito';
import { arredondarLinha } from '@/lib/vendas-totais';
import { dataDocumento, idEntidade, inicioDoDia, fimDoDia, erroDeTipo, duasCasas } from './common';

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const StatusFaturaEnum = z.enum([
  'RASCUNHO',
  'EMITIDA',
  'PAGA',
  'PARCIALMENTE_PAGA',
  'VENCIDA',
  'CANCELADA',
]);

export const StatusNotaCreditoEnum = z.enum([
  'RASCUNHO',
  'EMITIDA',
  'LIQUIDADA',
  'CANCELADA',
]);

export const StatusNotaDebitoEnum = z.enum([
  'RASCUNHO',
  'EMITIDA',
  'LIQUIDADA',
  'CANCELADA',
]);

export const StatusProformaEnum = z.enum([
  'RASCUNHO',
  'ENVIADA',
  'ACEITE',
  'CONVERTIDA',
  'EXPIRADA',
  'CANCELADA',
]);

export const StatusCotacaoComercialEnum = z.enum([
  'RASCUNHO',
  'ENVIADA',
  'ACEITE',
  'REJEITADA',
  'CONVERTIDA',
  'EXPIRADA',
  'CANCELADA',
]);

export const TipoSerieDocumentoEnum = z.enum([
  'FATURA',
  'NOTA_CREDITO',
  'NOTA_DEBITO',
  'PROFORMA',
  'COTACAO_COMERCIAL',
  'RECIBO',
  'FATURA_RECIBO',
]);

// ---------------------------------------------------------------------------
// Helpers de linha (partilhado por Fatura, NC, ND, Proforma, Cotacao)
// ---------------------------------------------------------------------------

export const LinhaDocumentoSchema = z
  .object({
    produtoId: idEntidade().optional(),
    descricao: z.string().min(1, 'Descrição obrigatória').max(500),
    quantidade: z
      .number(erroDeTipo('Quantidade obrigatória'))
      .positive('Quantidade deve ser positiva'),
    precoUnitario: z
      .number(erroDeTipo('Preço unitário obrigatório'))
      .nonnegative('Preço não pode ser negativo')
      .superRefine(duasCasas('Máximo 2 casas decimais')),
    desconto: z
      .number()
      .nonnegative('Desconto não pode ser negativo')
      .superRefine(duasCasas('Máximo 2 casas decimais'))
      .default(0),
    taxaIva: taxaIvaSchema(),
    // #329 (ADR-0039 §4): obrigatório a 0% em Factura/NC/ND — exigido no núcleo de emissão,
    // não aqui: Proforma e Cotação partilham este schema e aceitam 0% sem motivo.
    motivoIsencao: z.string().trim().max(500).optional(),
    ordemLinha: z.number().int().nonnegative().default(0),
  })
  .superRefine((l, ctx) => {
    // #617: o desconto é um valor e nunca excede a linha — senão o subtotal sai negativo.
    // Comparado com q·p exacto (Decimal), não arredondado: 0,5 × 22,59 = 11,295 recusa 11,30.
    if (new Prisma.Decimal(String(l.desconto)).gt(new Prisma.Decimal(String(l.quantidade)).mul(String(l.precoUnitario)))) {
      ctx.addIssue({
        code: 'custom',
        path: ['desconto'],
        message: 'O desconto não pode exceder o valor da linha (quantidade × preço).',
      });
    }
  })
  .transform((l) => {
    // #570: Decimal, meio para cima — a mesma função da linha do POS (`vendas-totais.ts`).
    // #723: devolve strings a 2 casas — o dinheiro nunca passa por `number`.
    const base = new Prisma.Decimal(String(l.quantidade)).mul(String(l.precoUnitario)).minus(String(l.desconto));
    const { subtotal, ivaItem, total } = arredondarLinha(base, l.taxaIva);
    return { ...l, subtotal: subtotal.toFixed(2), ivaItem: ivaItem.toFixed(2), total: total.toFixed(2) };
  });

export type LinhaDocumentoInput = z.infer<typeof LinhaDocumentoSchema>;

/**
 * #329 — refinamento dos FORMULÁRIOS de Factura, NC e ND: a linha a 0% sem motivo fica marcada
 * no próprio campo antes de ir ao servidor. A regra que manda é a do núcleo de emissão
 * (`MOTIVO_ISENCAO_EM_FALTA`); os schemas de emissão não a levam porque Proforma/Cotação
 * partilham a linha e porque os caminhos automáticos (POS) preenchem o motivo no serviço.
 */
export function exigirMotivoIsencaoNasLinhas(
  d: { linhas: ReadonlyArray<{ taxaIva: number; motivoIsencao?: string }> },
  ctx: Pick<z.RefinementCtx, 'addIssue'>,
): void {
  d.linhas.forEach((l, i) => {
    if (motivoIsencaoEmFalta(l)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['linhas', i, 'motivoIsencao'],
        message: 'Indique o motivo de isenção (IVA a 0%).',
      });
    }
  });
}

// ---------------------------------------------------------------------------
// SerieDocumento
// ---------------------------------------------------------------------------

// #149: o formato é fixo ({prefixo}/{ano}/{numero:06}) — não entra pelo cliente.
// O ano (corrente ou seguinte, Africa/Maputo) é verificado no serviço: depende do relógio.
const prefixoSerie = z
  .string()
  .trim()
  .toUpperCase()
  .min(1, 'Prefixo obrigatório')
  .max(10, 'Máximo 10 caracteres')
  .regex(/^[A-Z0-9-]+$/, 'Só letras, algarismos e hífen');

const numeroInicialSerie = z
  .number(erroDeTipo('Número inicial obrigatório', 'Número inválido'))
  .int('Tem de ser inteiro')
  .min(1, 'Mínimo 1')
  .max(999_999, 'Máximo 999999');

export const CriarSerieDocumentoSchema = z.object({
  tipo: TipoSerieDocumentoEnum,
  prefixo: prefixoSerie,
  ano: z.number().int().min(2020).max(2100),
  numeroInicial: numeroInicialSerie.default(1),
});

export type CriarSerieDocumentoInput = z.infer<typeof CriarSerieDocumentoSchema>;

/** Só enquanto a série não numerou nenhum documento (S3). */
export const EditarSerieDocumentoSchema = z.object({
  id: idEntidade(),
  prefixo: prefixoSerie,
  numeroInicial: numeroInicialSerie,
});

export type EditarSerieDocumentoInput = z.infer<typeof EditarSerieDocumentoSchema>;

export const IdSerieDocumentoSchema = z.object({ id: idEntidade() });

export type IdSerieDocumentoInput = z.infer<typeof IdSerieDocumentoSchema>;

// ---------------------------------------------------------------------------
// Meio de pagamento (recebimento de factura e devolução de NC)
// ---------------------------------------------------------------------------

export const FormaPagamentoEnum = z.enum(
  FORMAS_PAGAMENTO.map((f) => f.value) as [FormaPagamento, ...FormaPagamento[]],
);

/** Fora do numerário, o dinheiro passa por uma conta bancária — tem de vir escolhida. */
export function exigirContaBancariaForaDoNumerario(
  d: { formaPagamento: FormaPagamento; contaBancariaId?: string },
  ctx: Pick<z.RefinementCtx, 'addIssue'>,
): void {
  if (d.formaPagamento !== 'NUMERARIO' && !d.contaBancariaId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['contaBancariaId'],
      message: 'A conta bancária é obrigatória para esta forma de pagamento.',
    });
  }
}

// ---------------------------------------------------------------------------
// Fatura
// ---------------------------------------------------------------------------

export const EmitirFaturaSchema = z
  .object({
    clienteId: z.string().min(1, 'Cliente obrigatório'),
    vendaId: z.string().optional(),
    moeda: z.string().length(3).default('MZN'),
    dataEmissao: dataDocumento('Data de emissão'),
    dataVencimento: dataDocumento('Data de vencimento'),
    linhas: z.array(LinhaDocumentoSchema).min(1, 'Mínimo 1 linha de factura'),
    observacoes: z.string().max(1000).optional(),
  })
  .refine(
    (d) => d.dataVencimento >= d.dataEmissao,
    { message: 'Data de vencimento não pode ser anterior à data de emissão', path: ['dataVencimento'] },
  );

export type EmitirFaturaInput = z.infer<typeof EmitirFaturaSchema>;

/** O formulário de /faturacao/nova: o schema da emissão mais o motivo de isenção a 0% (#329). */
export const EmitirFaturaFormSchema = EmitirFaturaSchema.superRefine(exigirMotivoIsencaoNasLinhas);

/**
 * Recebimento de uma factura (P2, fatura-pdf-pagamento): lança D meio / C 411. O meio
 * resolve-se como na devolução da NC — a sessão de caixa nunca vem do cliente.
 */
export const RegistarPagamentoFaturaSchema = z
  .object({
    faturaId: idEntidade('ID de factura inválido'),
    valor: z
      .number(erroDeTipo('Valor de pagamento obrigatório', 'Valor inválido'))
      .positive('Valor deve ser positivo')
      .superRefine(duasCasas()),
    dataPagamento: dataDocumento('Data do pagamento'),
    formaPagamento: FormaPagamentoEnum,
    contaBancariaId: idEntidade().optional(),
    observacoes: z.string().max(500).optional(),
  })
  .superRefine(exigirContaBancariaForaDoNumerario);

export type RegistarPagamentoFaturaInput = z.infer<typeof RegistarPagamentoFaturaSchema>;

export const FiltroFaturaSchema = z.object({
  clienteId: z.string().optional(),
  status: StatusFaturaEnum.optional(),
  dataEmissaoInicio: inicioDoDia().optional(),
  dataEmissaoFim: fimDoDia().optional(),
  dataVencimentoInicio: inicioDoDia().optional(),
  dataVencimentoFim: fimDoDia().optional(),
  search: z.string().max(100).optional(), // número ou nome de cliente
  cursor: idEntidade().optional(),
  take: z.number().int().min(1).max(100).default(25),
});

export type FiltroFaturaInput = z.infer<typeof FiltroFaturaSchema>;

// ---------------------------------------------------------------------------
// NotaCredito
// ---------------------------------------------------------------------------

export const EmitirNotaCreditoSchema = z.object({
  faturaOriginalId: idEntidade('ID de factura original inválido'),
  motivo: z.string().min(1, 'Motivo obrigatório').max(500),
  moeda: z.string().length(3).default('MZN'),
  dataEmissao: dataDocumento('Data de emissão'),
  linhas: z.array(LinhaDocumentoSchema).min(1, 'Mínimo 1 linha'),
  observacoes: z.string().max(1000).optional(),
});

export type EmitirNotaCreditoInput = z.infer<typeof EmitirNotaCreditoSchema>;

/**
 * O formulário de /faturacao/nota-credito/nova: o schema da emissão mais o motivo de isenção a
 * 0% (#329). Na combobox, um id inválido só pode ser «nada escolhido» — daí a mensagem.
 */
export const EmitirNotaCreditoFormSchema = EmitirNotaCreditoSchema.extend({
  faturaOriginalId: idEntidade('Factura original obrigatória'),
}).superRefine(exigirMotivoIsencaoNasLinhas);

export const FiltroNotaCreditoSchema = z.object({
  faturaOriginalId: idEntidade().optional(),
  status: StatusNotaCreditoEnum.optional(),
  dataInicio: inicioDoDia().optional(),
  dataFim: fimDoDia().optional(),
  cursor: idEntidade().optional(),
  take: z.number().int().min(1).max(100).default(25),
});

export type FiltroNotaCreditoInput = z.infer<typeof FiltroNotaCreditoSchema>;

// ---------------------------------------------------------------------------
// NotaDebito
// ---------------------------------------------------------------------------

export const EmitirNotaDebitoSchema = z.object({
  clienteId: z.string().min(1, 'Cliente obrigatório'),
  faturaReferenciaId: idEntidade().optional(),
  motivo: z.string().min(1, 'Motivo obrigatório').max(500),
  /** Escolhe a conta de crédito do lançamento (ADR-0039 §1). */
  natureza: z.enum(NATUREZAS_NOTA_DEBITO).default('ACERTO_PRECO'),
  /** Conta a crédito escolhida no acto; sem ela, vale a omissão do tenant para a natureza. */
  contaCreditoId: idEntidade('ID de conta inválido').optional(),
  moeda: z.string().length(3).default('MZN'),
  dataEmissao: dataDocumento('Data de emissão'),
  linhas: z.array(LinhaDocumentoSchema).min(1, 'Mínimo 1 linha'),
  observacoes: z.string().max(1000).optional(),
});

export type EmitirNotaDebitoInput = z.infer<typeof EmitirNotaDebitoSchema>;

export const FiltroNotaDebitoSchema = z.object({
  clienteId: z.string().optional(),
  status: StatusNotaDebitoEnum.optional(),
  dataInicio: inicioDoDia().optional(),
  dataFim: fimDoDia().optional(),
  cursor: idEntidade().optional(),
  take: z.number().int().min(1).max(100).default(25),
});

export type FiltroNotaDebitoInput = z.infer<typeof FiltroNotaDebitoSchema>;

// ---------------------------------------------------------------------------
// Proforma
// ---------------------------------------------------------------------------

export const CriarProformaSchema = z
  .object({
    clienteId: z.string().min(1, 'Cliente obrigatório'),
    moeda: z.string().length(3).default('MZN'),
    dataEmissao: dataDocumento('Data de emissão'),
    dataValidade: dataDocumento('Data de validade'),
    linhas: z.array(LinhaDocumentoSchema).min(1, 'Mínimo 1 linha'),
    observacoes: z.string().max(1000).optional(),
  })
  .refine(
    (d) => d.dataValidade > d.dataEmissao,
    { message: 'Data de validade deve ser posterior à data de emissão', path: ['dataValidade'] },
  );

export type CriarProformaInput = z.infer<typeof CriarProformaSchema>;

export const FiltroProformaSchema = z.object({
  clienteId: z.string().optional(),
  status: StatusProformaEnum.optional(),
  dataInicio: inicioDoDia().optional(),
  dataFim: fimDoDia().optional(),
  cursor: idEntidade().optional(),
  take: z.number().int().min(1).max(100).default(25),
});

export type FiltroProformaInput = z.infer<typeof FiltroProformaSchema>;

// ---------------------------------------------------------------------------
// CotacaoComercial
// ---------------------------------------------------------------------------

export const CriarCotacaoComercialSchema = z
  .object({
    clienteId: z.string().min(1, 'Cliente obrigatório'),
    moeda: z.string().length(3).default('MZN'),
    dataEmissao: dataDocumento('Data de emissão'),
    dataValidade: dataDocumento('Data de validade'),
    linhas: z.array(LinhaDocumentoSchema).min(1, 'Mínimo 1 linha'),
    condicoesComerciais: z.string().max(2000).optional(),
    observacoes: z.string().max(1000).optional(),
  })
  .refine(
    (d) => d.dataValidade > d.dataEmissao,
    { message: 'Data de validade deve ser posterior à data de emissão', path: ['dataValidade'] },
  );

export type CriarCotacaoComercialInput = z.infer<typeof CriarCotacaoComercialSchema>;

export const FiltroCotacaoComercialSchema = z.object({
  clienteId: z.string().optional(),
  status: StatusCotacaoComercialEnum.optional(),
  dataInicio: inicioDoDia().optional(),
  dataFim: fimDoDia().optional(),
  cursor: idEntidade().optional(),
  take: z.number().int().min(1).max(100).default(25),
});

export type FiltroCotacaoComercialInput = z.infer<typeof FiltroCotacaoComercialSchema>;

// ---------------------------------------------------------------------------
// #148 — cancelar (NC, proforma, cotação) e liquidar NC
// ---------------------------------------------------------------------------

/** Motivo obrigatório; vai para `motivoCancelamento`, nunca para `observacoes`. */
export const CancelarDocumentoSchema = z.object({
  id: idEntidade(),
  motivo: z.string().trim().min(3, 'Indique o motivo (mínimo 3 caracteres)').max(500),
});

export type CancelarDocumentoInput = z.infer<typeof CancelarDocumentoSchema>;

/**
 * Liquidação TOTAL da NC. DEVOLUCAO: dinheiro ao cliente pelo meio escolhido
 * (lançamento 411 → meio). COMPENSACAO: abate ao saldo da factura original.
 */
export const LiquidarNotaCreditoSchema = z
  .discriminatedUnion('forma', [
    z.object({
      id: idEntidade(),
      forma: z.literal('COMPENSACAO'),
      data: dataDocumento('Data da liquidação'),
    }),
    z.object({
      id: idEntidade(),
      forma: z.literal('DEVOLUCAO'),
      data: dataDocumento('Data da liquidação'),
      formaPagamento: FormaPagamentoEnum,
      contaBancariaId: idEntidade().optional(),
    }),
  ])
  .superRefine((d, ctx) => {
    if (d.forma === 'DEVOLUCAO') exigirContaBancariaForaDoNumerario(d, ctx);
  });

export type LiquidarNotaCreditoInput = z.infer<typeof LiquidarNotaCreditoSchema>;

/**
 * #565 — liquidar a ND é receber o total dela (D conta do meio / C 411), como o
 * `RegistarPagamentoFaturaSchema`. O recebimento parcial fica para depois.
 */
export const LiquidarNotaDebitoSchema = z
  .object({
    id: idEntidade('ID de nota de débito inválido'),
    dataPagamento: dataDocumento('Data do recebimento'),
    formaPagamento: FormaPagamentoEnum,
    contaBancariaId: idEntidade().optional(),
  })
  .superRefine(exigirContaBancariaForaDoNumerario);

export type LiquidarNotaDebitoInput = z.infer<typeof LiquidarNotaDebitoSchema>;
