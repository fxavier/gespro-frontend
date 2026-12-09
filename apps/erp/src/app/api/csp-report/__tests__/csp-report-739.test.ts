/**
 * ORÁCULO — issue #739 (SEC-05): o destino dos relatórios de violação da CSP.
 *
 * Escrito pelo VERIFICADOR distinto (doutrina docs/agentic/00-doutrina-loop-e-grafo.md).
 * NUNCA `vitest -u`; um agente de implementação que altere este ficheiro é BLOCKER.
 *
 * Contrato de `POST /api/csp-report`:
 *   - relatório válido (`application/csp-report` ou `application/reports+json`) → 204 sem corpo;
 *   - outro Content-Type → 415;
 *   - corpo acima de 16 KB → 413, quer o tamanho venha declarado no `Content-Length`, quer
 *     chegue por blocos sem `Content-Length` (o tecto conta bytes, não confia no cabeçalho);
 *   - JSON inválido → 400;
 *   - mais de 120 pedidos/min do mesmo IP → 429 com `Retry-After`;
 *   - GET não é exportado (o Next responde 405) — o smoke contra `next start` confirma o 405;
 *   - o log (`csp.violacao`) nunca leva query string nem fragmento dos URLs;
 *   - a métrica `csp_violacoes_total` só aceita, em `directiva`, nomes de um conjunto fechado
 *     (tudo o resto vira `outra`) e, em `modo`, `enforce`/`report`;
 *   - não há sessão: o endpoint é público (o proxy deixa passar — ver csp-aplicada-739.test.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock('@/lib/auth', () => ({ auth: mocks.auth }));

type Linha = Record<string, unknown>;
type Rota = { POST: (req: NextRequest) => Promise<Response>; GET?: unknown };

const SEGREDO = 'token-secreto-0f3a9c';

function capturarLogs(): () => Linha[] {
  const brutas: string[] = [];
  const intercept = (chunk: unknown) => {
    brutas.push(typeof chunk === 'string' ? chunk : String(chunk));
    return true;
  };
  vi.spyOn(process.stdout, 'write').mockImplementation(intercept as never);
  vi.spyOn(process.stderr, 'write').mockImplementation(intercept as never);
  return () =>
    brutas
      .join('')
      .split('\n')
      .filter((l) => l.trim().startsWith('{'))
      .flatMap((l) => {
        try {
          return [JSON.parse(l) as Linha];
        } catch {
          return [];
        }
      });
}

let ipSeq = 0;
/** Um IP por teste: o limitador é por IP e o módulo volta a carregar em cada teste. */
function ipNovo(): string {
  ipSeq += 1;
  return `203.0.113.${ipSeq}`;
}

function pedido(
  corpo: BodyInit | null,
  headers: Record<string, string>,
  ip: string,
  extra: RequestInit = {},
): NextRequest {
  return new NextRequest('http://localhost:3000/api/csp-report', {
    method: 'POST',
    body: corpo,
    headers: { 'x-forwarded-for': ip, ...headers },
    ...(extra as object),
  } as ConstructorParameters<typeof NextRequest>[1]);
}

function relatorioCspReport(directiva = 'script-src-elem'): string {
  return JSON.stringify({
    'csp-report': {
      'document-uri': `https://app.gespro.mz/vendas/pos?token=${SEGREDO}#frag-${SEGREDO}`,
      'blocked-uri': `https://evil.example/x.js?k=${SEGREDO}`,
      'effective-directive': directiva,
      'violated-directive': directiva,
      'source-file': `https://app.gespro.mz/_next/static/a.js?v=${SEGREDO}`,
      'line-number': 12,
      disposition: 'enforce',
    },
  });
}

function relatorioReportsJson(directivas: string[], disposition = 'enforce'): string {
  return JSON.stringify(
    directivas.map((d) => ({
      type: 'csp-violation',
      url: `https://app.gespro.mz/x?email=${SEGREDO}`,
      body: {
        effectiveDirective: d,
        blockedURL: `https://evil.example/y?q=${SEGREDO}`,
        documentURL: `https://app.gespro.mz/registo?email=${SEGREDO}`,
        disposition,
      },
    })),
  );
}

async function carregar(): Promise<Rota> {
  return (await import('@/app/api/csp-report/route')) as unknown as Rota;
}

async function serieMetrica(): Promise<Array<Record<string, string | number>>> {
  const { cspViolacoesTotal } = await import('@/server/observability/prom-registry');
  const m = await cspViolacoesTotal.get();
  return m.values.map((v) => ({ ...(v.labels as Record<string, string>), valor: v.value }));
}

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('LOG_LEVEL', 'debug');
  vi.stubEnv('TRUSTED_PROXY_HOPS', '1');
  vi.stubEnv('RATE_LIMIT_DRIVER', 'memory');
  mocks.auth.mockReset();
  mocks.auth.mockResolvedValue(null); // nunca há sessão: quem envia é o browser
  const { cspViolacoesTotal } = await import('@/server/observability/prom-registry');
  cspViolacoesTotal.reset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('#739 — POST /api/csp-report aceita relatórios', () => {
  it('application/csp-report válido → 204 sem corpo, sem sessão', async () => {
    capturarLogs();
    const { POST } = await carregar();
    const res = await POST(pedido(relatorioCspReport(), { 'content-type': 'application/csp-report' }, ipNovo()));
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
  });

  it('application/reports+json válido (com charset) → 204', async () => {
    capturarLogs();
    const { POST } = await carregar();
    const res = await POST(
      pedido(relatorioReportsJson(['script-src-elem']), { 'content-type': 'application/reports+json; charset=utf-8' }, ipNovo()),
    );
    expect(res.status).toBe(204);
  });

  it('GET não é exportado → o Next responde 405', async () => {
    const rota = await carregar();
    expect(rota.GET).toBeUndefined();
  });
});

describe('#739 — POST /api/csp-report recusa', () => {
  it('Content-Type fora dos dois formatos → 415', async () => {
    capturarLogs();
    const { POST } = await carregar();
    for (const ct of ['application/json', 'text/plain', '']) {
      const res = await POST(pedido(relatorioCspReport(), ct ? { 'content-type': ct } : {}, ipNovo()));
      expect(res.status, `content-type «${ct}»`).toBe(415);
    }
  });

  it('corpo acima de 16 KB declarado no Content-Length → 413', async () => {
    capturarLogs();
    const { POST } = await carregar();
    const grande = JSON.stringify({ 'csp-report': { 'blocked-uri': 'x'.repeat(17 * 1024) } });
    const res = await POST(
      pedido(grande, { 'content-type': 'application/csp-report', 'content-length': String(grande.length) }, ipNovo()),
    );
    expect(res.status).toBe(413);
  });

  it('corpo acima de 16 KB por blocos, SEM Content-Length → 413 (o tecto conta bytes)', async () => {
    capturarLogs();
    const { POST } = await carregar();
    const bloco = new TextEncoder().encode('a'.repeat(1024));
    let enviados = 0;
    const fluxo = new ReadableStream<Uint8Array>({
      pull(c) {
        // 64 KB no total, se ninguém parar de ler antes.
        if (enviados >= 64) return c.close();
        enviados += 1;
        c.enqueue(bloco);
      },
    });
    const req = pedido(fluxo, { 'content-type': 'application/csp-report' }, ipNovo(), { duplex: 'half' } as RequestInit);
    expect(req.headers.get('content-length')).toBeNull();
    const res = await POST(req);
    expect(res.status).toBe(413);
    // Parou de ler pouco depois do tecto, não consumiu o fluxo inteiro.
    expect(enviados).toBeLessThan(64);
  });

  it('corpo de 16 KB menos um byte, por blocos, passa o tecto (fronteira)', async () => {
    capturarLogs();
    const { POST } = await carregar();
    const base = relatorioCspReport();
    const corpo = base.slice(0, -2) + ',"pad":"' + 'p'.repeat(16 * 1024 - base.length - 10) + '"}}';
    expect(corpo.length).toBeLessThanOrEqual(16 * 1024);
    const bytes = new TextEncoder().encode(corpo);
    const fluxo = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes.slice(0, 4000));
        c.enqueue(bytes.slice(4000));
        c.close();
      },
    });
    const res = await POST(pedido(fluxo, { 'content-type': 'application/csp-report' }, ipNovo(), { duplex: 'half' } as RequestInit));
    expect(res.status).toBe(204);
  });

  it('JSON inválido → 400', async () => {
    capturarLogs();
    const { POST } = await carregar();
    const res = await POST(pedido('{ isto não é json', { 'content-type': 'application/csp-report' }, ipNovo()));
    expect(res.status).toBe(400);
  });

  it('mais de 120 pedidos/min do mesmo IP → 429 com Retry-After; outro IP continua a passar', async () => {
    capturarLogs();
    const { POST } = await carregar();
    const ip = ipNovo();
    const corpo = relatorioCspReport();
    for (let i = 0; i < 120; i++) {
      const r = await POST(pedido(corpo, { 'content-type': 'application/csp-report' }, ip));
      expect(r.status, `pedido ${i + 1}`).toBe(204);
    }
    const excedido = await POST(pedido(corpo, { 'content-type': 'application/csp-report' }, ip));
    expect(excedido.status).toBe(429);
    expect(Number(excedido.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);

    const outro = await POST(pedido(corpo, { 'content-type': 'application/csp-report' }, ipNovo()));
    expect(outro.status).toBe(204);
  });
});

describe('#739 — o que fica no log e na métrica', () => {
  it('o log csp.violacao não leva query string nem fragmento (nos dois formatos)', async () => {
    const linhas = capturarLogs();
    const { POST } = await carregar();
    const ip = ipNovo();
    await POST(pedido(relatorioCspReport(), { 'content-type': 'application/csp-report' }, ip));
    await POST(pedido(relatorioReportsJson(['img-src']), { 'content-type': 'application/reports+json' }, ip));

    const violacoes = linhas().filter((l) => l.evento === 'csp.violacao');
    expect(violacoes).toHaveLength(2);
    // Nada do segredo em linha NENHUMA do log (nem nas linhas de acesso do withApi).
    expect(JSON.stringify(linhas())).not.toContain(SEGREDO);
    // Mas o sinal útil continua lá: directiva e URL sem a query.
    const [a, b] = violacoes;
    expect(a['effective-directive']).toBe('script-src-elem');
    expect(a['blocked-uri']).toBe('https://evil.example/x.js');
    expect(a['document-uri']).toBe('https://app.gespro.mz/vendas/pos');
    expect(b['effective-directive']).toBe('img-src');
    expect(b['document-uri']).toBe('https://app.gespro.mz/registo');
  });

  it('a métrica conta por directiva e modo, com a directiva num conjunto fechado', async () => {
    capturarLogs();
    const { POST } = await carregar();
    const ip = ipNovo();
    // Lixo controlado por quem envia: cada um destes seria uma série nova se passasse.
    const lixo = ['x-1', 'x-2', `script-src-${SEGREDO}`, 'a'.repeat(60), '{evil="1"}'];
    await POST(pedido(relatorioReportsJson(['script-src-elem', ...lixo]), { 'content-type': 'application/reports+json' }, ip));
    await POST(pedido(relatorioReportsJson(['style-src'], 'report'), { 'content-type': 'application/reports+json' }, ip));
    await POST(pedido(relatorioCspReport('violada-inventada'), { 'content-type': 'application/csp-report' }, ip));

    const series = await serieMetrica();
    const directivas = new Set(series.map((s) => s.directiva));
    const modos = new Set(series.map((s) => s.modo));
    expect([...directivas].sort()).toEqual(['outra', 'script-src-elem', 'style-src']);
    expect([...modos].sort()).toEqual(['enforce', 'report']);
    const outra = series.find((s) => s.directiva === 'outra' && s.modo === 'enforce');
    expect(outra?.valor).toBe(lixo.length + 1);
  });

  it('um modo inventado pelo cliente não cria série: tudo o que não é report conta como enforce', async () => {
    capturarLogs();
    const { POST } = await carregar();
    await POST(pedido(relatorioReportsJson(['img-src'], 'modo-inventado'), { 'content-type': 'application/reports+json' }, ipNovo()));
    const series = await serieMetrica();
    expect(series.map((s) => s.modo)).toEqual(['enforce']);
  });

  it('um lote do report-to com mais de 20 relatórios conta só 20', async () => {
    capturarLogs();
    const { POST } = await carregar();
    const lote = relatorioReportsJson(Array.from({ length: 50 }, () => 'img-src'));
    expect(lote.length).toBeLessThan(16 * 1024);
    const res = await POST(pedido(lote, { 'content-type': 'application/reports+json' }, ipNovo()));
    expect(res.status).toBe(204);
    const series = await serieMetrica();
    expect(series.reduce((t, s) => t + Number(s.valor), 0)).toBe(20);
  });
});
