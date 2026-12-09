import 'server-only';

/**
 * Leitura dos relatórios de violação da CSP (#739, SEC-05).
 *
 * Dois formatos chegam ao mesmo endpoint, consoante o browser e a directiva
 * que ele honra:
 *   · `application/csp-report` — `report-uri` (Firefox, Safari, Chrome antigo):
 *     `{ "csp-report": { "effective-directive", "blocked-uri", "document-uri", … } }`;
 *   · `application/reports+json` — `report-to` (Reporting API, Chromium):
 *     `[{ "type": "csp-violation", "body": { effectiveDirective, blockedURL, documentURL, … } }]`.
 *
 * O resultado é sempre a mesma forma reduzida, já sem query string nem
 * fragmento nos URLs (é onde moram tokens, ids e e-mails) e com os textos
 * truncados. Nada disto vai à base: só ao log e à métrica.
 */

/** Tecto do corpo. Um relatório real tem 1–2 KB; um lote do report-to, poucos. */
export const CSP_REPORT_MAX_BYTES = 16 * 1024;

/** Relatórios lidos por pedido; o resto de um lote é descartado. */
export const CSP_REPORT_MAX_POR_PEDIDO = 20;

const MAX_TEXTO = 300;

export type FormatoRelatorioCsp = 'csp-report' | 'reports+json';

export interface ViolacaoCsp {
  effectiveDirective: string;
  blockedUri: string;
  documentUri: string;
  sourceFile: string;
  lineNumber: number | null;
  /** `enforce` (bloqueado) ou `report` (report-only). */
  disposition: string;
}

/**
 * Directivas conhecidas — as únicas que entram como etiqueta da métrica.
 * Fora delas, `outra`: o valor vem do cliente e não pode decidir cardinalidade.
 */
const DIRECTIVAS_CONHECIDAS = new Set([
  'default-src',
  'script-src',
  'script-src-elem',
  'script-src-attr',
  'style-src',
  'style-src-elem',
  'style-src-attr',
  'img-src',
  'font-src',
  'connect-src',
  'frame-src',
  'frame-ancestors',
  'form-action',
  'base-uri',
  'object-src',
  'worker-src',
  'child-src',
  'media-src',
  'manifest-src',
]);

export function directivaParaMetrica(directiva: string): string {
  return DIRECTIVAS_CONHECIDAS.has(directiva) ? directiva : 'outra';
}

/** O formato pelo `Content-Type`, ou `null` se não for nenhum dos dois. */
export function formatoDoContentType(contentType: string | null): FormatoRelatorioCsp | null {
  const tipo = (contentType ?? '').split(';')[0].trim().toLowerCase();
  if (tipo === 'application/csp-report') return 'csp-report';
  if (tipo === 'application/reports+json') return 'reports+json';
  return null;
}

/**
 * Tira query string e fragmento a um URL. Valores que não são URL (`inline`,
 * `eval`, `self`, `data`) passam como estão. Sempre truncado.
 */
export function semQuery(valor: unknown): string {
  if (typeof valor !== 'string' || valor === '') return '';
  let limpo = valor;
  try {
    const url = new URL(valor);
    url.search = '';
    url.hash = '';
    // `data:`/`blob:` levam o conteúdo no próprio URL — só o esquema interessa.
    limpo = url.protocol === 'data:' || url.protocol === 'blob:' ? url.protocol.slice(0, -1) : url.toString();
  } catch {
    limpo = valor.split(/[?#]/)[0];
  }
  return limpo.slice(0, MAX_TEXTO);
}

function texto(valor: unknown): string {
  return typeof valor === 'string' ? valor.slice(0, MAX_TEXTO) : '';
}

function numero(valor: unknown): number | null {
  return typeof valor === 'number' && Number.isFinite(valor) ? valor : null;
}

function objecto(valor: unknown): Record<string, unknown> | null {
  return valor !== null && typeof valor === 'object' && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)
    : null;
}

/** A directiva efectiva; o `violated-directive` antigo traz a política inteira da directiva. */
function directivaDe(efectiva: unknown, violada: unknown): string {
  const bruto = typeof efectiva === 'string' && efectiva ? efectiva : texto(violada);
  return bruto.trim().split(/\s+/)[0]?.slice(0, 64) ?? '';
}

function deCspReport(corpo: unknown): ViolacaoCsp[] {
  const r = objecto(objecto(corpo)?.['csp-report']);
  if (!r) return [];
  return [
    {
      effectiveDirective: directivaDe(r['effective-directive'], r['violated-directive']),
      blockedUri: semQuery(r['blocked-uri']),
      documentUri: semQuery(r['document-uri']),
      sourceFile: semQuery(r['source-file']),
      lineNumber: numero(r['line-number']),
      disposition: texto(r['disposition']) || 'enforce',
    },
  ];
}

function deReportsJson(corpo: unknown): ViolacaoCsp[] {
  if (!Array.isArray(corpo)) return [];
  const violacoes: ViolacaoCsp[] = [];
  for (const item of corpo.slice(0, CSP_REPORT_MAX_POR_PEDIDO)) {
    const relatorio = objecto(item);
    if (!relatorio || relatorio.type !== 'csp-violation') continue;
    const b = objecto(relatorio.body);
    if (!b) continue;
    violacoes.push({
      effectiveDirective: directivaDe(b.effectiveDirective, b.violatedDirective),
      blockedUri: semQuery(b.blockedURL),
      documentUri: semQuery(b.documentURL ?? relatorio.url),
      sourceFile: semQuery(b.sourceFile),
      lineNumber: numero(b.lineNumber),
      disposition: texto(b.disposition) || 'enforce',
    });
  }
  return violacoes;
}

/** Converte o JSON já lido nas violações reduzidas. Formas inesperadas dão `[]`. */
export function lerRelatoriosCsp(formato: FormatoRelatorioCsp, corpo: unknown): ViolacaoCsp[] {
  return formato === 'csp-report' ? deCspReport(corpo) : deReportsJson(corpo);
}

/**
 * Lê o corpo até `limite` bytes e pára aí: devolve `null` se o corpo passar o
 * tecto. Não confia no `Content-Length` (pode faltar, num envio por blocos, ou
 * mentir) — conta o que chega e cancela o fluxo ao passar.
 */
export async function lerCorpoLimitado(req: Request, limite = CSP_REPORT_MAX_BYTES): Promise<string | null> {
  if (!req.body) return '';
  const leitor = req.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.byteLength;
    if (total > limite) {
      await leitor.cancel().catch(() => undefined);
      return null;
    }
    partes.push(value);
  }
  const junto = new Uint8Array(total);
  let pos = 0;
  for (const parte of partes) {
    junto.set(parte, pos);
    pos += parte.byteLength;
  }
  return new TextDecoder().decode(junto);
}
