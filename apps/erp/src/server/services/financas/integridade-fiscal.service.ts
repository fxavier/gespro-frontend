import 'server-only';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prismaBase } from '@/server/db/client';
import { serializarDocumentoParaHash, type LinhaDocumentoInput } from '@/lib/documents/fatura-model';
import type { DecimalLike } from '@/lib/reporting/dataset';
import type { Ctx } from './faturacao.interface';

/**
 * Integridade dos documentos fiscais (#336, #571 — ADR-0054).
 *
 * Cada documento fiscal (Factura, Factura-Recibo, Nota de Crédito, Nota de Débito) grava
 * `hashValidacao` = sha256(serialização canónica + hash do documento ANTERIOR da mesma série).
 * O trigger `gespro_recusar_alteracao_fiscal` recusa o UPDATE dos campos fiscais; este módulo
 * recalcula a cadeia e aponta o documento cujo conteúdo ou hash deixou de bater — é o que apanha
 * quem tem DDL e desliga o trigger.
 *
 * Limites conhecidos (ADR-0054 §Consequências): o hash não tem chave — quem reescreve a cadeia
 * INTEIRA a partir do documento adulterado não é detectado. Isso só a assinatura assimétrica
 * resolve, e ela espera pelo parecer legal sobre a certificação da AT.
 */

export type TabelaDocumentoFiscal = 'Fatura' | 'NotaCredito' | 'NotaDebito';

/** O que entra no hash, no formato em que fica gravado. */
export interface DocumentoParaHash {
  numero: string;
  serieTipo: string;
  moeda: string;
  dataEmissao: Date;
  subtotal: DecimalLike;
  ivaTotal: DecimalLike;
  total: DecimalLike;
  linhas: LinhaDocumentoInput[];
  nuitAdquirente: string | null;
  /** NC/ND: documento de referência e motivo. Ausente na Factura (serialização do #336). */
  extras?: string[];
}

/** sha256 hex de (serialização canónica + hash anterior da série; '' no primeiro). */
export function hashDocumento(doc: DocumentoParaHash, nuitEmitente: string, hashAnterior: string | null): string {
  const serializacao = serializarDocumentoParaHash(
    {
      numero: doc.numero,
      serieTipo: doc.serieTipo,
      moeda: doc.moeda,
      dataEmissao: doc.dataEmissao,
      subtotal: doc.subtotal,
      ivaTotal: doc.ivaTotal,
      total: doc.total,
      linhas: doc.linhas,
    },
    { nuitEmitente, nuitAdquirente: doc.nuitAdquirente, extras: doc.extras },
  );
  return createHash('sha256')
    .update(serializacao + (hashAnterior ?? ''))
    .digest('hex');
}

/**
 * Ordem canónica das linhas na emissão: por `ordemLinha` (estável), e — se houver empates, que é o
 * caso de quem não a envia (o schema põe 0 por omissão) — renumeradas pela posição. Assim a ordem
 * que entra no hash é a que se relê da base por `ordemLinha`, e o verificador reproduz o hash.
 */
export function ordenarLinhasParaEmissao<T extends { ordemLinha: number }>(linhas: T[]): T[] {
  const ordenadas = linhas
    .map((l, i) => ({ l, i }))
    .sort((a, b) => a.l.ordemLinha - b.l.ordemLinha || a.i - b.i)
    .map((x) => x.l);
  const distintas = new Set(ordenadas.map((l) => l.ordemLinha)).size === ordenadas.length;
  return distintas ? ordenadas : ordenadas.map((l, i) => ({ ...l, ordemLinha: i }));
}

const SQL_TABELA: Record<TabelaDocumentoFiscal, Prisma.Sql> = {
  Fatura: Prisma.raw('"Fatura"'),
  NotaCredito: Prisma.raw('"NotaCredito"'),
  NotaDebito: Prisma.raw('"NotaDebito"'),
};

/**
 * Calcula e grava o hash de uma NC/ND acabada de criar, na tx da emissão. Chamar depois de
 * `numerarDocumento` (que tranca a série até ao commit) e de gravar as linhas.
 */
export async function selarDocumentoEmTx(
  tx: Prisma.TransactionClient,
  ctx: Ctx,
  tabela: 'NotaCredito' | 'NotaDebito',
  doc: Omit<DocumentoParaHash, 'serieTipo'> & { id: string; serieDocumentoId: string },
): Promise<string> {
  // #937 — o NUIT do emitente é o congelado no documento (preenchido na inserção pelo trigger
  // `*_nuit_emitente`), o mesmo que o verificador relê; nunca o `Tenant.nuit` vivo.
  const [contexto] = await tx.$queryRaw<Array<{ nuit: string | null; tipo: string; anterior: string | null }>>`
    SELECT (SELECT e."nuitEmitente" FROM ${SQL_TABELA[tabela]} e WHERE e.id = ${doc.id} AND e."tenantId" = t.id) AS nuit,
           s.tipo::text AS tipo,
           (SELECT d."hashValidacao" FROM ${SQL_TABELA[tabela]} d
             WHERE d."tenantId" = ${ctx.tenantId}
               AND d."serieDocumentoId" = ${doc.serieDocumentoId}
               AND (length(d.numero), d.numero) < (length(${doc.numero}), ${doc.numero})
             ORDER BY length(d.numero) DESC, d.numero DESC
             LIMIT 1) AS anterior
      FROM "Tenant" t
      JOIN "SerieDocumento" s ON s.id = ${doc.serieDocumentoId} AND s."tenantId" = t.id
     WHERE t.id = ${ctx.tenantId}`;
  if (!contexto) throw new Error(`Série ${doc.serieDocumentoId} não encontrada para selar ${doc.numero}`);
  const hash = hashDocumento({ ...doc, serieTipo: contexto.tipo }, contexto.nuit ?? '', contexto.anterior);
  const where = { id: doc.id };
  if (tabela === 'NotaCredito') await tx.notaCredito.update({ where, data: { hashValidacao: hash } });
  else await tx.notaDebito.update({ where, data: { hashValidacao: hash } });
  return hash;
}

// ---------------------------------------------------------------------------
// Verificador
// ---------------------------------------------------------------------------

export type MotivoDivergencia = 'HASH_DIVERGENTE' | 'HASH_EM_FALTA';

export interface DivergenciaIntegridade {
  tipo: TabelaDocumentoFiscal;
  id: string;
  numero: string;
  motivo: MotivoDivergencia;
}

export interface RelatorioIntegridade {
  documentosVerificados: number;
  /** Documentos anteriores ao hash (#336 para FT, #571 para NC/ND): nada a verificar. */
  semHash: number;
  divergencias: DivergenciaIntegridade[];
}

type ClienteLeitura = Pick<
  Prisma.TransactionClient,
  'fatura' | 'notaCredito' | 'notaDebito' | 'serieDocumento'
>;

const SELECT_LINHA = {
  id: true,
  ordemLinha: true,
  descricao: true,
  quantidade: true,
  precoUnitario: true,
  desconto: true,
  taxaIva: true,
  subtotal: true,
  ivaItem: true,
  total: true,
  motivoIsencao: true,
} as const;
const ORDEM_LINHAS = [{ ordemLinha: 'asc' as const }, { id: 'asc' as const }];
const ORDEM_DOCS = [{ serieDocumentoId: 'asc' as const }, { numero: 'asc' as const }];

interface DocumentoLido extends Omit<DocumentoParaHash, 'serieTipo'> {
  id: string;
  /** #937 — NUIT do emitente congelado na emissão; é o que entrou no hash. */
  nuitEmitente: string | null;
  serieDocumentoId: string;
  hashValidacao: string | null;
  linhas: Array<LinhaDocumentoInput & { ordemLinha: number }>;
}

/** Tecto de ordens tentadas num documento antigo com `ordemLinha` empatada (antes do #571). */
const MAX_ORDENS = 720;

/**
 * Ordens possíveis das linhas: a relida, e — só nos documentos anteriores à ordem canónica, em que
 * a `ordemLinha` empatava e a ordem do hash era a do pedido — as permutações dentro de cada empate.
 */
function* ordensDasLinhas<L extends { ordemLinha: number }>(linhas: L[]): Generator<L[]> {
  yield linhas;
  const grupos: L[][] = [];
  for (const l of linhas) {
    const g = grupos[grupos.length - 1];
    if (g && g[0]!.ordemLinha === l.ordemLinha) g.push(l);
    else grupos.push([l]);
  }
  const fact = (n: number): number => (n <= 1 ? 1 : n * fact(n - 1));
  const total = grupos.reduce((a, g) => a * fact(g.length), 1);
  if (total <= 1 || total > MAX_ORDENS) return;
  const permutacoes = <T>(xs: T[]): T[][] =>
    xs.length <= 1 ? [xs] : xs.flatMap((x, i) => permutacoes([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r]));
  let combinacoes: L[][] = [[]];
  for (const g of grupos) {
    const ps = permutacoes(g);
    combinacoes = combinacoes.flatMap((c) => ps.map((p) => [...c, ...p]));
  }
  for (const c of combinacoes.slice(1)) yield c;
}

function verificarSerie(
  tipo: TabelaDocumentoFiscal,
  docs: DocumentoLido[],
  serieTipo: string,
  relatorio: RelatorioIntegridade,
): void {
  let anterior: string | null = null;
  let cadeiaComecou = false;
  for (const doc of docs) {
    if (doc.hashValidacao == null) {
      if (cadeiaComecou) relatorio.divergencias.push({ tipo, id: doc.id, numero: doc.numero, motivo: 'HASH_EM_FALTA' });
      else relatorio.semHash++;
      anterior = null;
      continue;
    }
    cadeiaComecou = true;
    relatorio.documentosVerificados++;
    let bate = false;
    for (const linhas of ordensDasLinhas(doc.linhas)) {
      if (hashDocumento({ ...doc, linhas, serieTipo }, doc.nuitEmitente ?? '', anterior) === doc.hashValidacao) {
        bate = true;
        break;
      }
    }
    if (!bate) relatorio.divergencias.push({ tipo, id: doc.id, numero: doc.numero, motivo: 'HASH_DIVERGENTE' });
    anterior = doc.hashValidacao;
  }
}

/**
 * #721 (spec 25 R4.3) — ordem do número INTEIRO dentro da série. O formato é fixo por série (S4) e
 * só o número varia, logo «mais curto primeiro, depois lexicográfico» é a ordem dos inteiros; a
 * ordem textual pura punha `…/1000000` antes de `…/999999`. A emissão e o `selarDocumentoEmTx`
 * usam a mesma regra em SQL (`length(numero), numero`).
 */
export function compararNumeroNaSerie(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

function porSerie(docs: DocumentoLido[]): Map<string, DocumentoLido[]> {
  const m = new Map<string, DocumentoLido[]>();
  for (const d of docs) {
    const lista = m.get(d.serieDocumentoId) ?? [];
    lista.push(d);
    m.set(d.serieDocumentoId, lista);
  }
  for (const lista of m.values()) lista.sort((x, y) => compararNumeroNaSerie(x.numero, y.numero));
  return m;
}

/**
 * Recalcula as cadeias de hash de FT, FR, NC e ND de um tenant (#571). Só lê.
 * `db` permite correr dentro de uma transacção (testes, ou quem quer uma leitura consistente).
 */
export async function verificarIntegridadeFiscal(
  tenantId: string,
  db: ClienteLeitura = prismaBase,
): Promise<RelatorioIntegridade> {
  const [series, faturas, notasCredito, notasDebito] = await Promise.all([
    db.serieDocumento.findMany({ where: { tenantId }, select: { id: true, tipo: true } }),
    db.fatura.findMany({
      where: { tenantId },
      orderBy: ORDEM_DOCS,
      select: {
        id: true, serieDocumentoId: true, numero: true, moeda: true, dataEmissao: true,
        subtotal: true, ivaTotal: true, total: true, nuitCliente: true, nuitEmitente: true, hashValidacao: true,
        linhas: { select: SELECT_LINHA, orderBy: ORDEM_LINHAS },
      },
    }),
    db.notaCredito.findMany({
      where: { tenantId },
      orderBy: ORDEM_DOCS,
      select: {
        id: true, serieDocumentoId: true, numero: true, moeda: true, dataEmissao: true,
        subtotal: true, ivaTotal: true, total: true, motivo: true, nuitEmitente: true, hashValidacao: true,
        faturaOriginal: { select: { numero: true, nuitCliente: true } },
        linhas: { select: SELECT_LINHA, orderBy: ORDEM_LINHAS },
      },
    }),
    db.notaDebito.findMany({
      where: { tenantId },
      orderBy: ORDEM_DOCS,
      select: {
        id: true, serieDocumentoId: true, numero: true, moeda: true, dataEmissao: true,
        subtotal: true, ivaTotal: true, total: true, motivo: true, nuitCliente: true, nuitEmitente: true, hashValidacao: true,
        faturaReferencia: { select: { numero: true } },
        linhas: { select: SELECT_LINHA, orderBy: ORDEM_LINHAS },
      },
    }),
  ]);
  const tipoDaSerie = new Map(series.map((s) => [s.id, s.tipo as string]));
  const relatorio: RelatorioIntegridade = { documentosVerificados: 0, semHash: 0, divergencias: [] };

  const lidos: Array<[TabelaDocumentoFiscal, DocumentoLido[]]> = [
    ['Fatura', faturas.map((f) => ({ ...f, nuitAdquirente: f.nuitCliente }))],
    [
      'NotaCredito',
      notasCredito.map((nc) => ({
        ...nc,
        nuitAdquirente: nc.faturaOriginal.nuitCliente,
        extras: [nc.faturaOriginal.numero, nc.motivo],
      })),
    ],
    [
      'NotaDebito',
      notasDebito.map((nd) => ({
        ...nd,
        nuitAdquirente: nd.nuitCliente,
        extras: [nd.faturaReferencia?.numero ?? '', nd.motivo],
      })),
    ],
  ];
  for (const [tipo, docs] of lidos) {
    for (const [serieId, daSerie] of porSerie(docs)) {
      verificarSerie(tipo, daSerie, tipoDaSerie.get(serieId) ?? '', relatorio);
    }
  }
  return relatorio;
}
