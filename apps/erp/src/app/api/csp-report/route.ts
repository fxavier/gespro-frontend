import { NextResponse, type NextRequest } from 'next/server';
import { withApi } from '@/lib/api/with-api';
import { logger } from '@/server/observability/logger';
import { cspViolacoesTotal } from '@/server/observability/prom-registry';
import { ipDoCliente } from '@/server/security/ip-cliente';
import { cspReportLimiter, rateLimitedResponse } from '@/server/security/rate-limiter';
import {
  CSP_REPORT_MAX_BYTES,
  directivaParaMetrica,
  formatoDoContentType,
  lerCorpoLimitado,
  lerRelatoriosCsp,
} from '@/server/security/csp-report';

/**
 * POST /api/csp-report — destino das violações da CSP (#739, SEC-05).
 *
 * É para aqui que aponta o `report-uri` da política
 * (`src/lib/security/headers.ts`; o `report-to` saiu por não entregar — ver
 * lá). Aceita também `reports+json` para o dia em que voltar. Público por natureza: quem
 * envia é o browser, sem sessão — por isso está em `PUBLIC_PATHS` no
 * `src/proxy.ts`. A protecção é própria:
 *   · limite por IP (`cspReportLimiter`, 120/min) → 429;
 *   · `Content-Type` só `application/csp-report` ou `application/reports+json` → 415;
 *   · corpo até 16 KB, contado byte a byte e não pelo `Content-Length` → 413;
 *   · JSON inválido → 400.
 *
 * Cada violação vai ao log estruturado (`warn`, com redacção) só com os campos
 * que servem para a corrigir — directiva, URL bloqueado e documento, ambos sem
 * query string — e conta na métrica `csp_violacoes_total`. **Nada vai à base**:
 * é um sinal operacional, e um endpoint público que escrevesse seria uma porta
 * para encher tabelas.
 *
 * Resposta 204 sem corpo: o browser não lê a resposta.
 */
export const runtime = 'nodejs';

function erro(status: number, code: string, message: string): Response {
  return NextResponse.json({ error: { code, message } }, { status });
}

export const POST = withApi(
  async (req: NextRequest) => {
    const rl = await cspReportLimiter.consume(`${ipDoCliente(req.headers)}::csp-report`);
    if (rl.limited) return rateLimitedResponse(rl.retryAfterSec);

    const formato = formatoDoContentType(req.headers.get('content-type'));
    if (!formato) {
      return erro(415, 'TIPO_NAO_SUPORTADO', 'Tipo de conteúdo não suportado.');
    }

    const declarado = Number(req.headers.get('content-length') ?? 0);
    if (declarado > CSP_REPORT_MAX_BYTES) {
      return erro(413, 'CORPO_DEMASIADO_GRANDE', 'Relatório demasiado grande.');
    }
    const corpo = await lerCorpoLimitado(req);
    if (corpo === null) {
      return erro(413, 'CORPO_DEMASIADO_GRANDE', 'Relatório demasiado grande.');
    }

    let json: unknown;
    try {
      json = JSON.parse(corpo);
    } catch {
      return erro(400, 'JSON_INVALIDO', 'Relatório ilegível.');
    }

    for (const v of lerRelatoriosCsp(formato, json)) {
      cspViolacoesTotal.inc({
        directiva: directivaParaMetrica(v.effectiveDirective),
        modo: v.disposition === 'report' ? 'report' : 'enforce',
      });
      logger.warn(
        {
          evento: 'csp.violacao',
          formato,
          'effective-directive': v.effectiveDirective,
          'blocked-uri': v.blockedUri,
          'document-uri': v.documentUri,
          'source-file': v.sourceFile,
          'line-number': v.lineNumber,
          disposition: v.disposition,
        },
        '[csp] violação da política',
      );
    }

    return new Response(null, { status: 204 });
  },
  { public: true, rota: '/api/csp-report' },
);
