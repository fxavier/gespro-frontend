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
  'fatura' | 'notaCredito' | 'notaDebito' | 'serieDocumento' | '$queryRaw'
>;

/**
 * #941 — documentos lidos de cada vez. Um `findMany` com `include` das linhas manda os ids dos
 * documentos como parâmetros do `IN` das linhas; ler o tenant inteiro de uma vez passava o limite do
 * Postgres (32 767) e o Prisma rebentava com P2029. Por lote, a memória fica limitada por tenant.
 */
export const TAMANHO_LOTE_VERIFICADOR = 500;

export interface OpcoesVerificacao {
  /** Documentos por leitura (omissão: `TAMANHO_LOTE_VERIFICADOR`). */
  tamanhoLote?: number;
}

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

/** Estado da cadeia de uma série, levado de um lote para o seguinte. */
interface EstadoCadeia {
  anterior: string | null;
  cadeiaComecou: boolean;
}

function verificarLote(
  tipo: TabelaDocumentoFiscal,
  docs: DocumentoLido[],
  serieTipo: string,
  estado: EstadoCadeia,
  relatorio: RelatorioIntegridade,
): void {
  for (const doc of docs) {
    if (doc.hashValidacao == null) {
      if (estado.cadeiaComecou) relatorio.divergencias.push({ tipo, id: doc.id, numero: doc.numero, motivo: 'HASH_EM_FALTA' });
      else relatorio.semHash++;
      estado.anterior = null;
      continue;
    }
    estado.cadeiaComecou = true;
    relatorio.documentosVerificados++;
    let bate = false;
    for (const linhas of ordensDasLinhas(doc.linhas)) {
      if (hashDocumento({ ...doc, linhas, serieTipo }, doc.nuitEmitente ?? '', estado.anterior) === doc.hashValidacao) {
        bate = true;
        break;
      }
    }
    if (!bate) relatorio.divergencias.push({ tipo, id: doc.id, numero: doc.numero, motivo: 'HASH_DIVERGENTE' });
    estado.anterior = doc.hashValidacao;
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

/** Lê os documentos com os ids dados (um lote), já no formato do hash. */
const CARREGAR: Record<TabelaDocumentoFiscal, (db: ClienteLeitura, ids: string[]) => Promise<DocumentoLido[]>> = {
  Fatura: async (db, ids) =>
    (
      await db.fatura.findMany({
        where: { id: { in: ids } },
        select: {
          id: true, serieDocumentoId: true, numero: true, moeda: true, dataEmissao: true,
          subtotal: true, ivaTotal: true, total: true, nuitCliente: true, nuitEmitente: true, hashValidacao: true,
          linhas: { select: SELECT_LINHA, orderBy: ORDEM_LINHAS },
        },
      })
    ).map((f) => ({ ...f, nuitAdquirente: f.nuitCliente })),
  NotaCredito: async (db, ids) =>
    (
      await db.notaCredito.findMany({
        where: { id: { in: ids } },
        select: {
          id: true, serieDocumentoId: true, numero: true, moeda: true, dataEmissao: true,
          subtotal: true, ivaTotal: true, total: true, motivo: true, nuitEmitente: true, hashValidacao: true,
          faturaOriginal: { select: { numero: true, nuitCliente: true } },
          linhas: { select: SELECT_LINHA, orderBy: ORDEM_LINHAS },
        },
      })
    ).map((nc) => ({
      ...nc,
      nuitAdquirente: nc.faturaOriginal.nuitCliente,
      extras: [nc.faturaOriginal.numero, nc.motivo],
    })),
  NotaDebito: async (db, ids) =>
    (
      await db.notaDebito.findMany({
        where: { id: { in: ids } },
        select: {
          id: true, serieDocumentoId: true, numero: true, moeda: true, dataEmissao: true,
          subtotal: true, ivaTotal: true, total: true, motivo: true, nuitCliente: true, nuitEmitente: true, hashValidacao: true,
          faturaReferencia: { select: { numero: true } },
          linhas: { select: SELECT_LINHA, orderBy: ORDEM_LINHAS },
        },
      })
    ).map((nd) => ({
      ...nd,
      nuitAdquirente: nd.nuitCliente,
      extras: [nd.faturaReferencia?.numero ?? '', nd.motivo],
    })),
};

/**
 * Percorre os documentos de uma série pela ordem do número inteiro (`length(numero), numero` — a
 * mesma da emissão e do `selarDocumentoEmTx`), um lote de cada vez, com cursor no último número lido.
 * O número é único no tenant (`@@unique([tenantId, numero])`), logo o cursor não salta nem repete.
 */
async function* lotesDaSerie(
  db: ClienteLeitura,
  tabela: TabelaDocumentoFiscal,
  tenantId: string,
  serieId: string,
  tamanhoLote: number,
): AsyncGenerator<DocumentoLido[]> {
  let ultimo: string | null = null;
  for (;;) {
    const depois: Prisma.Sql = ultimo == null ? Prisma.empty : Prisma.sql`AND (length(numero), numero) > (length(${ultimo}), ${ultimo})`;
    const pagina: Array<{ id: string; numero: string }> = await db.$queryRaw<Array<{ id: string; numero: string }>>`
      SELECT id, numero FROM ${SQL_TABELA[tabela]}
       WHERE "tenantId" = ${tenantId} AND "serieDocumentoId" = ${serieId} ${depois}
       ORDER BY length(numero), numero
       LIMIT ${tamanhoLote}`;
    if (pagina.length === 0) return;
    const porId = new Map((await CARREGAR[tabela](db, pagina.map((p) => p.id))).map((d) => [d.id, d]));
    yield pagina.map((p) => porId.get(p.id)).filter((d): d is DocumentoLido => d != null);
    if (pagina.length < tamanhoLote) return;
    ultimo = pagina[pagina.length - 1]!.numero;
  }
}

/**
 * Recalcula as cadeias de hash de FT, FR, NC e ND de um tenant (#571). Só lê.
 * `db` permite correr dentro de uma transacção (testes, ou quem quer uma leitura consistente).
 * Lê série a série e por lotes (#941): a memória e os parâmetros de cada consulta ficam limitados
 * pelo lote, seja qual for o volume do tenant.
 */
export async function verificarIntegridadeFiscal(
  tenantId: string,
  db: ClienteLeitura = prismaBase,
  { tamanhoLote = TAMANHO_LOTE_VERIFICADOR }: OpcoesVerificacao = {},
): Promise<RelatorioIntegridade> {
  if (!Number.isInteger(tamanhoLote) || tamanhoLote < 1) throw new Error(`tamanhoLote inválido: ${tamanhoLote}`);
  const series = await db.serieDocumento.findMany({ where: { tenantId }, select: { id: true, tipo: true }, orderBy: { id: 'asc' } });
  const relatorio: RelatorioIntegridade = { documentosVerificados: 0, semHash: 0, divergencias: [] };
  const tabelas: TabelaDocumentoFiscal[] = ['Fatura', 'NotaCredito', 'NotaDebito'];
  for (const tabela of tabelas) {
    for (const serie of series) {
      const estado: EstadoCadeia = { anterior: null, cadeiaComecou: false };
      for await (const lote of lotesDaSerie(db, tabela, tenantId, serie.id, tamanhoLote)) {
        verificarLote(tabela, lote, serie.tipo as string, estado, relatorio);
      }
    }
  }
  return relatorio;
}
