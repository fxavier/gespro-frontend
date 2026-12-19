import 'server-only'; // A5: serviços são server-only
import { BusinessRuleError } from '@/lib/errors';
import type {
  CotacaoComercial,
  Fatura,
  MetodoPagamentoTipo,
  NotaCredito,
  NotaDebito,
  Prisma,
  Proforma,
  SerieDocumento,
  StatusCotacaoComercial,
  StatusFatura,
  StatusNotaCredito,
  StatusNotaDebito,
  StatusProforma,
  TipoSerieDocumento,
} from '@prisma/client';
import type {
  CriarSerieDocumentoInput,
  LiquidarNotaCreditoInput,
  EditarSerieDocumentoInput,
  IdSerieDocumentoInput,
  EmitirFaturaInput,
  RegistarPagamentoFaturaInput,
  FiltroFaturaInput,
  EmitirNotaCreditoInput,
  FiltroNotaCreditoInput,
  EmitirNotaDebitoInput,
  FiltroNotaDebitoInput,
  LiquidarNotaDebitoInput,
  CriarProformaInput,
  FiltroProformaInput,
  CriarCotacaoComercialInput,
  FiltroCotacaoComercialInput,
} from '@/lib/validations/faturacao';

// ---------------------------------------------------------------------------
// Contexto
// ---------------------------------------------------------------------------

export interface Ctx {
  tenantId: string;
  userId: string;
}

// ---------------------------------------------------------------------------
// Tipos de domínio — os do schema Prisma, nunca uma cópia à mão (#748): um enum ou
// um campo que mude em prisma/schema/financas.prisma parte aqui a compilação.
// ADR-0003 ponto 3: `TipoSerieDocumento` cobre documentos fiscais E operacionais.
// ---------------------------------------------------------------------------

export type {
  CotacaoComercial,
  Fatura,
  LinhaCotacaoComercial,
  LinhaFatura,
  LinhaNotaCredito,
  LinhaNotaDebito,
  LinhaProforma,
  NotaCredito,
  NotaDebito,
  Proforma,
  SerieDocumento,
  StatusCotacaoComercial,
  StatusFatura,
  StatusNotaCredito,
  StatusNotaDebito,
  StatusProforma,
  TipoSerieDocumento,
} from '@prisma/client';

// ---------------------------------------------------------------------------
// Máquinas de estado
// ---------------------------------------------------------------------------

/**
 * Transições de Fatura.
 *
 * RASCUNHO          → EMITIDA
 * EMITIDA           → PAGA | PARCIALMENTE_PAGA | VENCIDA | CANCELADA
 * PARCIALMENTE_PAGA → PAGA | VENCIDA
 * VENCIDA           → PAGA | PARCIALMENTE_PAGA | CANCELADA (via nota de crédito)
 * PAGA              → []  (terminal)
 * CANCELADA         → []  (terminal)
 *
 * Após EMITIDA, os campos financeiros são imutáveis;
 * correcção de valores apenas via NotaCredito referenciada.
 */
export const TRANSICOES_FATURA: Record<StatusFatura, StatusFatura[]> = {
  RASCUNHO: ['EMITIDA'],
  EMITIDA: ['PAGA', 'PARCIALMENTE_PAGA', 'VENCIDA', 'CANCELADA'],
  PARCIALMENTE_PAGA: ['PAGA', 'VENCIDA'],
  VENCIDA: ['PAGA', 'PARCIALMENTE_PAGA', 'CANCELADA'],
  PAGA: [],
  CANCELADA: [],
};

/**
 * Transições de NotaCredito.
 *
 * RASCUNHO → EMITIDA
 * EMITIDA  → LIQUIDADA | CANCELADA
 * LIQUIDADA → []  (terminal)
 * CANCELADA → []  (terminal)
 */
export const TRANSICOES_NOTA_CREDITO: Record<StatusNotaCredito, StatusNotaCredito[]> = {
  RASCUNHO: ['EMITIDA'],
  EMITIDA: ['LIQUIDADA', 'CANCELADA'],
  LIQUIDADA: [],
  CANCELADA: [],
};

/**
 * Transições de NotaDebito.
 *
 * RASCUNHO → EMITIDA
 * EMITIDA  → LIQUIDADA | CANCELADA
 * LIQUIDADA → []  (terminal)
 * CANCELADA → []  (terminal)
 */
export const TRANSICOES_NOTA_DEBITO: Record<StatusNotaDebito, StatusNotaDebito[]> = {
  RASCUNHO: ['EMITIDA'],
  EMITIDA: ['LIQUIDADA', 'CANCELADA'],
  LIQUIDADA: [],
  CANCELADA: [],
};

/**
 * Transições de Proforma.
 *
 * RASCUNHO → ENVIADA | CANCELADA
 * ENVIADA  → ACEITE | EXPIRADA | CANCELADA
 * ACEITE   → CONVERTIDA | CANCELADA
 * CONVERTIDA → []  (terminal)
 * EXPIRADA   → []  (terminal)
 * CANCELADA  → []  (terminal)
 */
/** P2 (fatura-pdf-pagamento) — estados em que a factura aceita um pagamento (serviço e UI). */
export const ESTADOS_FATURA_PAGAVEL: readonly StatusFatura[] = ['EMITIDA', 'PARCIALMENTE_PAGA', 'VENCIDA'];

/** #148 — estados em que a factura original aceita compensação de uma NC (serviço e UI). */
export const ESTADOS_FATURA_COMPENSAVEL: readonly StatusFatura[] = ['EMITIDA', 'PARCIALMENTE_PAGA', 'VENCIDA'];

/** #258 — facturas que o formulário de NC oferece: emitidas, nunca rascunho nem cancelada. */
export const ESTADOS_FATURA_CREDITAVEL: readonly StatusFatura[] = ['EMITIDA', 'PARCIALMENTE_PAGA', 'PAGA', 'VENCIDA'];

export const TRANSICOES_PROFORMA: Record<StatusProforma, StatusProforma[]> = {
  RASCUNHO: ['ENVIADA', 'CANCELADA'],
  ENVIADA: ['ACEITE', 'EXPIRADA', 'CANCELADA'],
  ACEITE: ['CONVERTIDA', 'CANCELADA'],
  CONVERTIDA: [],
  EXPIRADA: [],
  CANCELADA: [],
};

/**
 * Transições de CotacaoComercial.
 *
 * RASCUNHO → ENVIADA | CANCELADA
 * ENVIADA  → ACEITE | REJEITADA | EXPIRADA
 * ACEITE   → CONVERTIDA
 * REJEITADA  → []  (terminal)
 * CONVERTIDA → []  (terminal)
 * EXPIRADA   → []  (terminal)
 * CANCELADA  → []  (terminal)
 */
export const TRANSICOES_COTACAO_COMERCIAL: Record<
  StatusCotacaoComercial,
  StatusCotacaoComercial[]
> = {
  RASCUNHO: ['ENVIADA', 'CANCELADA'],
  ENVIADA: ['ACEITE', 'REJEITADA', 'EXPIRADA'],
  ACEITE: ['CONVERTIDA'],
  REJEITADA: [],
  CONVERTIDA: [],
  EXPIRADA: [],
  CANCELADA: [],
};

// ---------------------------------------------------------------------------
// Funções de transição
// ---------------------------------------------------------------------------

type TransicoesMap<S extends string> = Record<S, S[]>;

function validarTransicao<S extends string>(
  mapa: TransicoesMap<S>,
  actual: S,
  alvo: S,
  entidade: string,
): void {
  const permitidas = mapa[actual] ?? ([] as S[]);
  if (!permitidas.includes(alvo)) {
    throw new BusinessRuleError(
      'TRANSICAO_INVALIDA',
      `Transição inválida de ${entidade}: ${actual} → ${alvo}. Permitidas: ${permitidas.join(', ') || 'nenhuma'}`,
      { estadoActual: actual, estadoAlvo: alvo, permitidas },
    );
  }
}

export const transitarFatura = (actual: StatusFatura, alvo: StatusFatura): void =>
  validarTransicao(TRANSICOES_FATURA, actual, alvo, 'factura');

export const transitarNotaCredito = (actual: StatusNotaCredito, alvo: StatusNotaCredito): void =>
  validarTransicao(TRANSICOES_NOTA_CREDITO, actual, alvo, 'nota de crédito');

export const transitarNotaDebito = (actual: StatusNotaDebito, alvo: StatusNotaDebito): void =>
  validarTransicao(TRANSICOES_NOTA_DEBITO, actual, alvo, 'nota de débito');

export const transitarProforma = (actual: StatusProforma, alvo: StatusProforma): void =>
  validarTransicao(TRANSICOES_PROFORMA, actual, alvo, 'proforma');

export const transitarCotacaoComercial = (
  actual: StatusCotacaoComercial,
  alvo: StatusCotacaoComercial,
): void => validarTransicao(TRANSICOES_COTACAO_COMERCIAL, actual, alvo, 'cotação');

// ---------------------------------------------------------------------------
// Tipos de resultado
// ---------------------------------------------------------------------------

// Cada `*Completa` sai do `include` que a consulta usa (#748): o tipo promete o que a consulta traz.

export const INCLUDE_FATURA = {
  linhas: { orderBy: { ordemLinha: 'asc' } },
  serieDocumento: { select: { id: true, tipo: true, prefixo: true, ano: true } },
} satisfies Prisma.FaturaInclude;

export type FaturaCompleta = Prisma.FaturaGetPayload<{ include: typeof INCLUDE_FATURA }>;

/** Factura emitida a crédito com os avisos que não bloqueiam a emissão (#318: limite de crédito). */
export type FaturaEmitida = FaturaCompleta & { avisos: string[] };

export const INCLUDE_NOTA_CREDITO = {
  linhas: { orderBy: { ordemLinha: 'asc' } },
  faturaOriginal: { select: { id: true, numero: true, total: true } },
} satisfies Prisma.NotaCreditoInclude;

export type NotaCreditoCompleta = Prisma.NotaCreditoGetPayload<{ include: typeof INCLUDE_NOTA_CREDITO }>;

/**
 * `clienteId`: a nota de crédito não tem cliente próprio — herda o da
 * factura que corrige, e a listagem precisa dele para mostrar o nome.
 */
export const INCLUDE_NOTA_CREDITO_LISTAGEM = {
  linhas: { orderBy: { ordemLinha: 'asc' } },
  faturaOriginal: { select: { id: true, numero: true, total: true, clienteId: true } },
} satisfies Prisma.NotaCreditoInclude;

export type NotaCreditoListada = Prisma.NotaCreditoGetPayload<{ include: typeof INCLUDE_NOTA_CREDITO_LISTAGEM }>;

export const INCLUDE_NOTA_DEBITO = {
  linhas: { orderBy: { ordemLinha: 'asc' } },
  faturaReferencia: { select: { id: true, numero: true, total: true } },
} satisfies Prisma.NotaDebitoInclude;

export type NotaDebitoCompleta = Prisma.NotaDebitoGetPayload<{ include: typeof INCLUDE_NOTA_DEBITO }>;

export const INCLUDE_PROFORMA = {
  linhas: { orderBy: { ordemLinha: 'asc' } },
} satisfies Prisma.ProformaInclude;

export type ProformaCompleta = Prisma.ProformaGetPayload<{ include: typeof INCLUDE_PROFORMA }>;

export const INCLUDE_COTACAO_COMERCIAL = {
  linhas: { orderBy: { ordemLinha: 'asc' } },
} satisfies Prisma.CotacaoComercialInclude;

export type CotacaoComercialCompleta = Prisma.CotacaoComercialGetPayload<{
  include: typeof INCLUDE_COTACAO_COMERCIAL;
}>;

export interface PaginacaoFaturacao<T> {
  items: T[];
  nextCursor: string | null;
}

// ---------------------------------------------------------------------------
// Interface do serviço de faturação
// ---------------------------------------------------------------------------

/** Variações do documento emitido por `emitirDocumentoEmTx`; as omissões são as da factura comum. */
export interface OpcoesEmissaoDocumento {
  /** Série que numera o documento (omissão: FATURA). */
  tipoSerie?: TipoSerieDocumento;
  /**
   * Pagamentos do documento (venda POS, troca — ADR-0041 §1, §4). O núcleo deriva deles:
   * - o estado: FATURA_RECIBO nasce PAGA (`totalPago = total`); FATURA nasce PARCIALMENTE_PAGA
   *   com `totalPago = Σ não-CREDITO`, ou EMITIDA quando tudo é CREDITO;
   * - o lançamento: D conta do meio por pagamento (configuração `ContaMeioPagamentoPOS` do
   *   tenant; omissões 111/121/411) / C 711 / C 44331.
   * Σ ≠ total → PAGAMENTOS_NAO_BATEM_TOTAL, antes de qualquer escrita.
   * Omissão: factura comum (D 411; FATURA EMITIDA, FATURA_RECIBO PAGA).
   */
  pagamentos?: ReadonlyArray<{ tipo: MetodoPagamentoTipo; valor: Prisma.Decimal }>;
  /**
   * Corre imediatamente antes de numerar o documento, com as validações e leituras já feitas: é onde
   * o chamador pede outro número na mesma tx (a venda POS, o da venda) sem segurar a série dele
   * durante essas leituras (#754). Não pode trancar stock nem diário.
   */
  antesDeNumerar?: () => Promise<void>;
  /**
   * ADR-0057 §2. `DIFERIDO` (só a venda POS de uma sessão POR_SESSAO, com `pagamentos` e
   * `sessaoPOSId`): o documento emite-se igual, mas em vez do lançamento gravam-se as partidas que
   * ele teria (`PartidaVendaPOSDiferida`); `lancamentoId` fica nulo até ao fecho da sessão.
   * Omissão: `IMEDIATO`.
   */
  lancamento?: 'IMEDIATO' | 'DIFERIDO';
  /** Sessão POS do documento — obrigatória com `lancamento: 'DIFERIDO'`. */
  sessaoPOSId?: string;
}

export interface IFaturacaoService {
  // --- Séries de documento ---
  /**
   * #149. Recusa: SERIE_ANO_INVALIDO (S5: só o ano corrente e o seguinte, Africa/Maputo),
   * SERIE_ACTIVA_EXISTENTE (S1), SERIE_DUPLICADA (tipo+ano+prefixo). proximoNumero = numeroInicial.
   */
  criarSerie(input: CriarSerieDocumentoInput, ctx: Ctx): Promise<SerieDocumento>;
  listarSeries(ctx: Ctx): Promise<SerieDocumento[]>;
  /** #149. SERIE_USADA se já numerou (S3); SERIE_DUPLICADA; proximoNumero acompanha numeroInicial. */
  editarSerie(input: EditarSerieDocumentoInput, ctx: Ctx): Promise<SerieDocumento>;
  /** #149. SERIE_ACTIVA_EXISTENTE se outra do mesmo tipo+ano estiver activa (S1). Qualquer ano. */
  activarSerie(input: IdSerieDocumentoInput, ctx: Ctx): Promise<SerieDocumento>;
  desactivarSerie(input: IdSerieDocumentoInput, ctx: Ctx): Promise<SerieDocumento>;
  /** #149. SERIE_USADA se já numerou (S3). */
  eliminarSerie(input: IdSerieDocumentoInput, ctx: Ctx): Promise<void>;

  /**
   * Obtém o próximo número de série dentro de uma transacção,
   * usando UPDATE...RETURNING para serialização sem lacunas.
   * O número só persiste se a transacção confirmar (commit).
   *
   * Assinatura canónica exposta a TODOS os WS (B6, ADR decisão 3):
   *   `proximoNumeroSerie(tx, tipo, ctx)`
   * `tipo` é TipoSerieDocumento (enum unificado em D).
   * `tenantId` vem de ctx — nunca passado directamente.
   * WS A, B, C, E, F importam esta assinatura e NÃO criam variantes locais.
   *
   * @throws BusinessRuleError('SERIE_NAO_ENCONTRADA') se não existir série activa.
   */
  proximoNumeroSerie(
    tx: Prisma.TransactionClient,
    tipo: TipoSerieDocumento,
    ctx: Ctx,
    data: Date,
  ): Promise<string>;

  /**
   * #93 — o mesmo `UPDATE … RETURNING` de `proximoNumeroSerie`, mas devolve
   * também o id da série que numerou (a activa do tipo no ano, em Maputo, da
   * `data`). As portas de emissão gravam esse id; nunca um id vindo do input.
   *
   * @throws BusinessRuleError('SERIE_NAO_ENCONTRADA') se não existir série activa.
   */
  numerarDocumento(
    tx: Prisma.TransactionClient,
    tipo: TipoSerieDocumento,
    ctx: Ctx,
    data: Date,
  ): Promise<{ numero: string; serieDocumentoId: string }>;

  // --- Facturas ---
  emitirFatura(input: EmitirFaturaInput, ctx: Ctx): Promise<FaturaEmitida>;
  /**
   * Núcleo da emissão (ADR-0041 §3), na transacção do chamador e sem consultar a sessão.
   * Contrato publicado para WS C (venda POS → Factura-Recibo).
   */
  emitirDocumentoEmTx(
    tx: Prisma.TransactionClient,
    input: EmitirFaturaInput,
    ctx: Ctx,
    opcoes?: OpcoesEmissaoDocumento,
  ): Promise<FaturaCompleta>;
  /**
   * Avisos (#318) depois de dar crédito ao cliente na tx: crédito utilizado acima do limite.
   * Não bloqueia; limite 0 = sem limite definido.
   */
  avisosLimiteCreditoEmTx(tx: Prisma.TransactionClient, clienteId: string, ctx: Ctx): Promise<string[]>;
  obterFatura(id: string, ctx: Ctx): Promise<FaturaCompleta | null>;
  listarFaturas(
    filtro: FiltroFaturaInput,
    ctx: Ctx,
  ): Promise<PaginacaoFaturacao<FaturaCompleta>>;
  registarPagamento(
    input: RegistarPagamentoFaturaInput,
    ctx: Ctx & { permissions?: ReadonlySet<string> },
  ): Promise<FaturaCompleta>;
  marcarVencida(faturaId: string, ctx: Ctx): Promise<Fatura>;

  // --- Notas de crédito ---
  emitirNotaCredito(input: EmitirNotaCreditoInput, ctx: Ctx): Promise<NotaCreditoCompleta>;
  /**
   * Núcleo da emissão da NC (ADR-0041 §8), na transacção do chamador e sem consultar a sessão.
   * Contrato publicado para WS C (anulação da venda POS, devolução, troca). Tranca a factura e
   * recusa creditar além do total dela (NC_EXCEDE_FATURA: Σ NC não canceladas + esta > total).
   */
  emitirNotaCreditoEmTx(
    tx: Prisma.TransactionClient,
    input: EmitirNotaCreditoInput,
    ctx: Ctx,
  ): Promise<NotaCreditoCompleta>;
  /**
   * #329 — texto legal fixo do motivo de isenção para as linhas a 0% dos caminhos automáticos
   * (POS, anulação, devolução, troca), derivado do regime de IVA do tenant.
   */
  motivoIsencaoAutomaticoEmTx(tx: Prisma.TransactionClient, ctx: Ctx): Promise<string>;
  obterNotaCredito(id: string, ctx: Ctx): Promise<NotaCreditoCompleta | null>;
  listarNotasCredito(
    filtro: FiltroNotaCreditoInput,
    ctx: Ctx,
  ): Promise<PaginacaoFaturacao<NotaCreditoListada>>;
  /**
   * #148 — liquidação total. DEVOLUCAO: lançamento 411 → meio (e movimento de caixa em
   * numerário); COMPENSACAO: abate ao `totalPago` da factura original, sem lançamento. Na troca
   * (ADR-0041 §8) o crédito abate ao documento da troca e a COMPENSACAO não tem lançamento próprio,
   * salvo a parte devolvida em numerário (D 411 / C 111).
   * Recusa: NC_COMPENSACAO_EXCEDE_SALDO, FATURA_NAO_COMPENSAVEL, MEIO_PAGAMENTO_SEM_PERMISSAO
   * (DEVOLUCAO: NUMERARIO exige `caixa:operar`, as outras formas `financas:banca:escrita`;
   * sem `permissions` no ctx, recusa), transição inválida. Movimento de caixa: DEVOLUCAO.
   */
  liquidarNotaCredito(
    input: LiquidarNotaCreditoInput,
    ctx: Ctx & { permissions?: ReadonlySet<string> },
  ): Promise<NotaCredito>;
  /**
   * ADR-0041 §8 — liquida por DEVOLUCAO, na transacção do chamador, a NC que credita a factura
   * inteira: D 411 total / C nas contas debitadas pelo lançamento da factura, pelos mesmos
   * valores. Sem movimento de caixa (é do chamador) e sem `ctx.permissions` (são da action).
   * Parte a crédito (D 411 na factura, #322): compensada contra o saldo da factura, sem lançamento;
   * o lançamento só cobre a parte paga. Havendo compensação, `formaLiquidacao` = COMPENSACAO.
   * Recusa: NC_DEVOLUCAO_PARCIAL, NC_COMPENSACAO_EXCEDE_SALDO, FATURA_NAO_COMPENSAVEL,
   * DOCUMENTO_SEM_LANCAMENTO, transição inválida.
   */
  devolverNotaCreditoPelosMeiosOriginaisEmTx(
    tx: Prisma.TransactionClient,
    input: { notaCreditoId: string; data: Date },
    ctx: Ctx,
  ): Promise<NotaCredito>;
  /**
   * ADR-0041 §8 — liquidação total, na transacção do chamador, da NC de uma devolução ou troca
   * de balcão: `numerario` (D 411 / C 111; o movimento de caixa é do chamador) + `compensado`
   * (abatido à nova Factura-Recibo da troca, sem lançamento) = total da NC.
   * Recusa: NC_LIQUIDACAO_INCOMPLETA, transição inválida.
   */
  liquidarNotaCreditoEmTx(
    tx: Prisma.TransactionClient,
    input: { notaCreditoId: string; data: Date; numerario: Prisma.Decimal; compensado: Prisma.Decimal },
    ctx: Ctx,
  ): Promise<NotaCredito>;
  /** #148 — estorna o lançamento da NC na mesma transacção; PERIODO_FECHADO sem escrita. */
  cancelarNotaCredito(id: string, motivo: string, ctx: Ctx): Promise<NotaCredito>;

  // --- Notas de débito ---
  emitirNotaDebito(input: EmitirNotaDebitoInput, ctx: Ctx): Promise<NotaDebitoCompleta>;
  obterNotaDebito(id: string, ctx: Ctx): Promise<NotaDebitoCompleta | null>;
  listarNotasDebito(
    filtro: FiltroNotaDebitoInput,
    ctx: Ctx,
  ): Promise<PaginacaoFaturacao<NotaDebitoCompleta>>;
  /**
   * #565 — recebimento do total da ND: D conta do meio / C 411, origem PAGAMENTO,
   * `documentoOrigemTipo 'NotaDebito'`; em numerário também RECEBIMENTO na caixa.
   * Recusa: MEIO_PAGAMENTO_SEM_PERMISSAO, PAGAMENTO_DATA_ANTERIOR_EMISSAO, transição inválida.
   */
  liquidarNotaDebito(
    input: LiquidarNotaDebitoInput,
    ctx: Ctx & { permissions?: ReadonlySet<string> },
  ): Promise<NotaDebito>;
  /** ADR-0039 §3 — cancela (só EMITIDA) e estorna o lançamento; recusa ND_PERIODO_IVA_APURADO. */
  cancelarNotaDebito(id: string, motivo: string, ctx: Ctx): Promise<NotaDebito>;

  // --- Proformas ---
  criarProforma(input: CriarProformaInput, ctx: Ctx): Promise<ProformaCompleta>;
  enviarProforma(id: string, ctx: Ctx): Promise<Proforma>;
  aceitarProforma(id: string, ctx: Ctx): Promise<Proforma>;
  converterProformaEmFatura(id: string, ctx: Ctx): Promise<FaturaCompleta>;
  cancelarProforma(id: string, motivo: string, ctx: Ctx): Promise<Proforma>;
  obterProforma(id: string, ctx: Ctx): Promise<ProformaCompleta | null>;
  listarProformas(
    filtro: FiltroProformaInput,
    ctx: Ctx,
  ): Promise<PaginacaoFaturacao<ProformaCompleta>>;

  // --- Cotações comerciais ---
  criarCotacaoComercial(
    input: CriarCotacaoComercialInput,
    ctx: Ctx,
  ): Promise<CotacaoComercialCompleta>;
  enviarCotacaoComercial(id: string, ctx: Ctx): Promise<CotacaoComercial>;
  aceitarCotacaoComercial(id: string, ctx: Ctx): Promise<CotacaoComercial>;
  rejeitarCotacaoComercial(id: string, motivo: string, ctx: Ctx): Promise<CotacaoComercial>;
  /** #148 — só RASCUNHO → CANCELADA; motivo em `motivoCancelamento`. */
  cancelarCotacaoComercial(id: string, motivo: string, ctx: Ctx): Promise<CotacaoComercial>;
  converterCotacaoEmProforma(id: string, ctx: Ctx): Promise<ProformaCompleta>;
  obterCotacaoComercial(id: string, ctx: Ctx): Promise<CotacaoComercialCompleta | null>;
  listarCotacoesComerciais(
    filtro: FiltroCotacaoComercialInput,
    ctx: Ctx,
  ): Promise<PaginacaoFaturacao<CotacaoComercialCompleta>>;
}
