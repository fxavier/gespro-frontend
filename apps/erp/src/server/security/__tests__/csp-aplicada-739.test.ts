/**
 * ORÁCULO — issue #739 (SEC-05): a CSP está aplicada em produção e tem destino de relatórios.
 *
 * Escrito pelo VERIFICADOR distinto (doutrina docs/agentic/00-doutrina-loop-e-grafo.md).
 * NUNCA `vitest -u`; um agente de implementação que altere este ficheiro é BLOCKER.
 *
 * Contrato (critérios de aceitação da issue + o que o autor declarou):
 *   (a) Com `NODE_ENV=production` e `CSP_ENFORCE=true`, o proxy responde com
 *       `Content-Security-Policy` (nunca `…-Report-Only`) com `report-uri /api/csp-report` — a
 *       única directiva de relatório que todos os browsers entregam. `report-to` é opcional; se
 *       existir, o grupo que cita tem de estar em `Reporting-Endpoints` e apontar para o mesmo
 *       endpoint. (Atenção: com `report-to` presente o Chromium IGNORA o `report-uri` — se a
 *       Reporting API não entregar, o Chromium não manda nada. Isso prova-se no E2E 71, não aqui.)
 *       `/registo` mantém a excepção do Turnstile, no mesmo cabeçalho aplicado e com as
 *       mesmas directivas de relatório.
 *   (b) `.railway/railway.ts` põe `CSP_ENFORCE: "true"` no ambiente do serviço `erp` — lido
 *       do ficheiro avaliado (com `railway/iac` dobrado), não de um comentário.
 *   (d) O proxy põe a CSP também no PEDIDO (o Next tira dali o nonce dos seus scripts), com o
 *       MESMO nonce da CSP da resposta e do `x-nonce` — em rota pública e em rota autenticada.
 *   (e) `/api/csp-report` é público: sem sessão o proxy deixa passar (sem 307 para o login).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { NextRequest } from 'next/server';

const estado = vi.hoisted(() => ({ token: null as Record<string, unknown> | null }));
vi.mock('next-auth/jwt', () => ({ getToken: async () => estado.token }));
vi.mock('@/server/modulos/estado', async () => {
  const { MODULOS } = await import('@/lib/modulos');
  const codigos = Object.keys(MODULOS);
  return {
    estadoDoTenant: async () => Object.fromEntries(codigos.map((c) => [c, 'ACTIVO'])),
  };
});

const BASE = 'http://localhost:3000';
const REPORT_URI = 'report-uri /api/csp-report';

/**
 * Se a política cita um grupo em `report-to`, o `Reporting-Endpoints` declara-o e aponta para o
 * endpoint; sem `report-to`, nada a verificar.
 */
function reportToCoerente(csp: string, reportingEndpoints: string | null): void {
  const grupo = directivas(csp).get('report-to');
  if (grupo === undefined) return;
  expect(reportingEndpoints, `report-to ${grupo} sem Reporting-Endpoints`).toBeTruthy();
  const declarados = new Map(
    reportingEndpoints!.split(',').map((par) => {
      const [nome, valor] = par.trim().split('=');
      return [nome.trim(), valor?.trim().replace(/^"|"$/g, '')] as const;
    }),
  );
  expect(declarados.get(grupo), `grupo ${grupo} em Reporting-Endpoints`).toBe('/api/csp-report');
}

async function pedir(caminho: string): Promise<Response> {
  const { proxy } = await import('@/proxy');
  return proxy(new NextRequest(`${BASE}${caminho}`));
}

function directivas(politica: string): Map<string, string> {
  return new Map(
    politica.split(';').map((parte) => {
      const [nome, ...resto] = parte.trim().split(/\s+/);
      return [nome, resto.join(' ')] as const;
    }),
  );
}

function nonceDe(politica: string | null): string | null {
  return politica?.match(/'nonce-([^']+)'/)?.[1] ?? null;
}

/** Cabeçalho que o proxy pôs no pedido reescrito (`NextResponse.next({ request })`). */
function doPedido(res: Response, nome: string): string | null {
  return res.headers.get(`x-middleware-request-${nome}`);
}

function emProducao(enforce: string | null = 'true') {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('CSP_ENFORCE', enforce ?? '');
}

beforeEach(() => {
  vi.resetModules();
  estado.token = null;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

// ---------------------------------------------------------------------------
// (a) Produção: cabeçalho aplicado, com destino de relatórios
// ---------------------------------------------------------------------------

describe('(a) produção com CSP_ENFORCE=true', () => {
  it.each(['/auth/login', '/contactos'])('%s: Content-Security-Policy aplicada, não report-only', async (rota) => {
    emProducao();
    const res = await pedir(rota);
    const csp = res.headers.get('content-security-policy');
    expect(csp).toBeTruthy();
    expect(res.headers.get('content-security-policy-report-only')).toBeNull();
    const d = directivas(csp!);
    expect(d.get('report-uri')).toBe('/api/csp-report');
    reportToCoerente(csp!, res.headers.get('reporting-endpoints'));
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it('report-to, se presente, cita um grupo declarado em Reporting-Endpoints que aponta para o endpoint', async () => {
    emProducao();
    for (const rota of ['/auth/login', '/registo', '/dashboard']) {
      const res = await pedir(rota);
      reportToCoerente(res.headers.get('content-security-policy')!, res.headers.get('reporting-endpoints'));
    }
  });

  it('rota privada sem sessão (307 para o login) leva a mesma CSP aplicada', async () => {
    emProducao();
    const res = await pedir('/dashboard');
    expect(res.status).toBe(307);
    const csp = res.headers.get('content-security-policy');
    expect(csp).toContain(REPORT_URI);
    expect(res.headers.get('content-security-policy-report-only')).toBeNull();
  });

  it('/registo: excepção do Turnstile no cabeçalho APLICADO, com as mesmas directivas de relatório', async () => {
    emProducao();
    const res = await pedir('/registo');
    const csp = res.headers.get('content-security-policy');
    expect(res.headers.get('content-security-policy-report-only')).toBeNull();
    expect(csp).toBeTruthy();
    const d = directivas(csp!);
    expect(d.get('script-src')).toContain('https://challenges.cloudflare.com');
    expect(d.get('frame-src')).toBe('https://challenges.cloudflare.com');
    expect(d.get('report-uri')).toBe('/api/csp-report');
    // As mesmas directivas de relatório da política geral, tal e qual.
    const geral = directivas((await pedir('/auth/login')).headers.get('content-security-policy')!);
    expect(d.get('report-to')).toBe(geral.get('report-to'));
    reportToCoerente(csp!, res.headers.get('reporting-endpoints'));
  });

  it('a excepção do Turnstile não vaza para as outras rotas públicas', async () => {
    emProducao();
    const res = await pedir('/auth/login');
    expect(res.headers.get('content-security-policy')).not.toContain('challenges.cloudflare.com');
  });

  it('sem CSP_ENFORCE (omissão) continua report-only — e mesmo assim com destino de relatórios', async () => {
    emProducao(null);
    const res = await pedir('/auth/login');
    expect(res.headers.get('content-security-policy')).toBeNull();
    const ro = res.headers.get('content-security-policy-report-only');
    expect(ro).toContain(REPORT_URI);
  });
});

// ---------------------------------------------------------------------------
// (b) Railway: CSP_ENFORCE="true" no serviço erp, lido do ficheiro avaliado
// ---------------------------------------------------------------------------

describe('(b) .railway/railway.ts', () => {
  it('o serviço erp tem CSP_ENFORCE: "true" no ambiente', async () => {
    // `railway/iac` não é dependência do ERP: dobra-se com construtores que só registam o
    // que recebem. O ficheiro corre como no `railway config plan`.
    const servicos: Array<{ nome: string; cfg: { env?: Record<string, unknown> } }> = [];
    vi.doMock('railway/iac', () => {
      const ref = (nome: string) => `\${{${nome}}}`;
      return {
        defineRailway: (fn: (ctx: unknown, project: unknown) => unknown) => {
          const ctx = { shared: new Proxy({}, { get: (_t, k) => ref(`shared.${String(k)}`) }) };
          return fn(ctx, (_nome: string, cfg: unknown) => cfg);
        },
        github: (...a: unknown[]) => ({ github: a }),
        image: (...a: unknown[]) => ({ image: a }),
        preserve: () => '<preserve>',
        postgres: (nome: string) => ({
          nome,
          env: new Proxy({}, { get: (_t, k) => ref(`${nome}.${String(k)}`) }),
        }),
        service: (nome: string, cfg: { env?: Record<string, unknown> }) => {
          servicos.push({ nome, cfg });
          return {
            nome,
            ...cfg,
            env: new Proxy({}, { get: (_t, k) => ref(`${nome}.${String(k)}`) }),
          };
        },
      };
    });
    // Caminho numa variável: o `tsc` (e o `next build`) não segue o import nem tenta
    // resolver `railway/iac`, que não é dependência do ERP.
    const ficheiroRailway = fileURLToPath(new URL('../../../../../../.railway/railway.ts', import.meta.url));
    await import(/* @vite-ignore */ ficheiroRailway);

    const erp = servicos.find((s) => s.nome === 'erp');
    expect(erp, 'serviço erp declarado').toBeDefined();
    expect(erp!.cfg.env?.CSP_ENFORCE).toBe('true');
    vi.doUnmock('railway/iac');
  });
});

// ---------------------------------------------------------------------------
// (d) O nonce no pedido e na resposta é o mesmo
// ---------------------------------------------------------------------------

describe('(d) a CSP vai no pedido e na resposta, com o mesmo nonce', () => {
  for (const enforce of ['true', 'false']) {
    const nome = enforce === 'true' ? 'content-security-policy' : 'content-security-policy-report-only';

    it(`rota pública (CSP_ENFORCE=${enforce})`, async () => {
      emProducao(enforce);
      const res = await pedir('/auth/login');
      const daResposta = res.headers.get(nome);
      const doPedidoCsp = doPedido(res, nome);
      expect(doPedidoCsp, 'CSP no pedido').toBeTruthy();
      const n = nonceDe(daResposta);
      expect(n).toBeTruthy();
      expect(nonceDe(doPedidoCsp)).toBe(n);
      expect(doPedido(res, 'x-nonce')).toBe(n);
      // O Next só lê um nome no pedido: não pode haver os dois.
      const outro = enforce === 'true' ? 'content-security-policy-report-only' : 'content-security-policy';
      expect(doPedido(res, outro)).toBeNull();
    });
  }

  it('rota autenticada (sessão de tenant)', async () => {
    emProducao();
    estado.token = { sub: 'u1', tenantId: 't1', permissions: ['dashboard:ver'], acesso: 'normal' };
    const res = await pedir('/dashboard');
    expect(res.headers.get('location')).toBeNull();
    const n = nonceDe(res.headers.get('content-security-policy'));
    expect(n).toBeTruthy();
    expect(nonceDe(doPedido(res, 'content-security-policy'))).toBe(n);
  });

  it('/registo: o pedido leva a política DA ROTA (com o Turnstile), não a geral', async () => {
    emProducao();
    const res = await pedir('/registo');
    const pedidoCsp = doPedido(res, 'content-security-policy');
    expect(pedidoCsp).toBe(res.headers.get('content-security-policy'));
  });

  it('cada pedido tem o seu nonce', async () => {
    emProducao();
    const a = nonceDe((await pedir('/auth/login')).headers.get('content-security-policy'));
    const b = nonceDe((await pedir('/auth/login')).headers.get('content-security-policy'));
    expect(a).toBeTruthy();
    expect(a).not.toBe(b);
  });
});

// ---------------------------------------------------------------------------
// (e) /api/csp-report é público
// ---------------------------------------------------------------------------

describe('(e) /api/csp-report está em PUBLIC_PATHS', () => {
  it('sem sessão o proxy deixa passar (sem 307 para o login)', async () => {
    emProducao();
    const res = await pedir('/api/csp-report');
    expect(res.status).not.toBe(307);
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });

  it('o controlo: uma API privada sem sessão leva 307', async () => {
    emProducao();
    const res = await pedir('/api/vendas');
    expect(res.status).toBe(307);
  });
});
