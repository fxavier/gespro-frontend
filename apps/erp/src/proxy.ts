import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { buildSecurityHeaders } from '@/lib/security/headers';
import { cspRegisto } from '@/app/registo/csp';
import { ROTA_REGULARIZAR_SUBSCRICAO } from '@/lib/state-machines';
import { destinoSeguro } from '@/lib/destino-seguro';
import { permissaoDaRota } from '@/lib/permissoes-rotas';
import { permissoesEfectivas } from '@/server/modulos/permissoes-efectivas';

// ---------------------------------------------------------------------------
// Rotas públicas — não exigem autenticação.
// ---------------------------------------------------------------------------
const PUBLIC_PATHS = [
  // '/auth/' cobre /auth/login (redireccionamento para o Keycloak — ADR-0012
  // §8) e /auth/erro (recusas explícitas do callbacks.signIn — ADR-0011).
  '/auth/',
  // Rotas do Auth.js (signin/callback/session/csrf). Sem isto, o regresso do
  // Keycloak recebe 307 e o login nunca fecha.
  '/api/auth/',
  // Probes de saúde/observabilidade (spec 14): acessíveis sem sessão para o
  // HEALTHCHECK do Docker e o health check do App Runner. /api/metrics tem
  // protecção própria por METRICS_SECRET no handler.
  '/api/health',
  '/api/ready',
  '/api/metrics',
  // Destino dos relatórios de violação da CSP (#739): quem os envia é o
  // browser, sem sessão — e também nas páginas públicas. Protecção própria no
  // handler: limite por IP, tecto de 16 KB, Content-Type fechado, sem escrita.
  '/api/csp-report',
  // Fronteiras públicas do onboarding self-service (spec 19). Sem estes, o site
  // de marketing e o Stripe recebem 307 → /auth/login em vez de 2xx.
  // A protecção destes endpoints é própria: rate-limit + captcha no registo,
  // verificação da assinatura HMAC no webhook e na ligação de verificação.
  //
  // O ADR-0013 §4 tinha removido /api/publico/verificar-email (a verificação
  // era do Keycloak); o ADR-0031 §5 inverteu-o — a ligação volta a ser nossa,
  // assinada com EMAIL_VERIFY_SECRET e sem estado. /auth/registo-callback
  // continua removido: o handoff não voltou (ADR-0031, alternativas).
  '/api/publico/registo',
  '/api/publico/planos',
  '/api/publico/verificar-email',
  '/api/webhooks/stripe',
  // Ecrã de registo servido pelo ERP (ADR-0031): é o formulário público que
  // emite o cookie na origem que lhe pertence. Sem sessão, por definição.
  '/registo',
  // Crons: cada rota impõe `Authorization: Bearer <CRON_SECRET>` e devolve 401
  // sem ele. Sem esta entrada, o agendador recebia 307 → /auth/login antes de
  // a credencial própria ser sequer lida (defeito latente que afectava também
  // o cron de transporte).
  '/api/cron/',
  // Página pública de contacto/suporte, ligada a partir do ecrã de login.
  '/contactos',
  '/_next/',
  '/favicon.ico',
];

function isPublic(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname.startsWith(p));
}

/**
 * Sessão em `pagamento` (Assinatura FECHADA, issue #99): só a página da
 * subscrição — que é também o regresso do Stripe Checkout/Portal. A API passa
 * (os pipelines recusam a escrita como na Leitura) e os ficheiros estáticos
 * de `public/` também, senão a própria página ficava sem imagens.
 *
 * Aqui e não no layout: um layout partilhado não volta a correr numa
 * navegação client-side, e o proxy corre em todos os pedidos.
 */
function permitidoEmPagamento(pathname: string): boolean {
  return (
    pathname === ROTA_REGULARIZAR_SUBSCRICAO ||
    pathname.startsWith(`${ROTA_REGULARIZAR_SUBSCRICAO}/`) ||
    pathname.startsWith('/api/') ||
    /\.[a-z0-9]+$/i.test(pathname)
  );
}

/**
 * Sessão SEM tenant — o administrador geral do sistema sem `User` de tenant
 * (ADR-0011 §5, #525): só a área `/plataforma`. A API passa (os pipelines
 * recusam a sessão sem tenant) e os ficheiros estáticos também. É também
 * assim que o login, cujo destino por omissão é `/dashboard`, a leva para
 * `/plataforma`. Aqui e não num layout, pela mesma razão do `pagamento`.
 *
 * O 404 a quem não tem o papel decide-se no layout da área
 * (`exigirPlataformaAdmin`), não aqui.
 */
const ROTA_PLATAFORMA = '/plataforma';

function permitidoSemTenant(pathname: string): boolean {
  return (
    pathname === ROTA_PLATAFORMA ||
    pathname.startsWith(`${ROTA_PLATAFORMA}/`) ||
    pathname.startsWith('/api/') ||
    /\.[a-z0-9]+$/i.test(pathname)
  );
}

// ---------------------------------------------------------------------------
// Gerador de nonce CSP (Web Crypto + btoa: globais no runtime Node do proxy)
// ---------------------------------------------------------------------------
/**
 * Guarda de página por rota (#717, SEC-02). A guarda do `layout.tsx` não chega: num pedido RSC
 * o servidor só renderiza os segmentos que o `Next-Router-State-Tree` do cliente diz faltarem,
 * e um pedido forjado que declare o layout presente recebe a página sem a guarda correr. O
 * proxy corre em todos os pedidos — decide aqui, pela MESMA regra da barra lateral
 * (`permissaoDaRota`) e com as permissões efectivas (papel ∩ módulos, ADR-0051 §4, estado lido
 * da base por pedido). Recusado ⇒ reescreve para `/sem-acesso`, que mostra o mesmo ecrã da
 * guarda do layout (SemPermissao ou ModuloNaoActivo) sem renderizar a página pedida.
 *
 * Só páginas (a API tem os seus pipelines) e só rotas do mapa (fora dele, a página decide).
 */
export const ROTA_SEM_ACESSO = '/sem-acesso';

async function podeAbrirPagina(pathname: string, tenantId: string, permissoes: readonly string[]): Promise<boolean> {
  const permissao = permissaoDaRota(pathname);
  if (permissao === null) return true;
  if (!permissoes.includes(permissao)) return false;
  const { estadoDoTenant } = await import('@/server/modulos/estado');
  return permissoesEfectivas(permissoes, await estadoDoTenant(tenantId)).has(permissao);
}

function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

// ---------------------------------------------------------------------------
// Proxy principal
// ---------------------------------------------------------------------------

/**
 * Proxy do Next 16 (antiga convenção `middleware`, #533). Corre SEMPRE em
 * runtime Node — o `config` abaixo não pode declarar `runtime` (o `next build`
 * recusa). Vive em `src/` porque a app está em `src/app`: é o único sítio que o
 * `next dev` e o `next build` procuram os dois.
 *
 * 1. Aplica cabeçalhos de segurança HTTP em todas as respostas (via buildSecurityHeaders).
 * 2. Verifica JWT (via jose internamente no next-auth/jwt) para rotas privadas.
 *    O JWT decide sessão, tenant e pagamento sem base; só a guarda de página (#717) lê o
 *    estado dos módulos, e só para rotas do mapa.
 * 3. Gera nonce CSP por pedido e propaga via cabeçalho `x-nonce` para o layout RSC.
 *
 * A lógica de construção de headers vive em src/lib/security/headers.ts (client-safe,
 * testável em Vitest puro) e é importada aqui e nos testes — garantia de paridade.
 */
export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isDev = process.env.NODE_ENV === 'development';
  const enforceCSP = process.env.CSP_ENFORCE === 'true';

  // Gerar nonce por pedido (crypto é global no Node 18+)
  const nonce = generateNonce();

  // Construir todos os cabeçalhos de segurança (mesma lógica que nos testes)
  const securityHeaders = buildSecurityHeaders({ nonce, isDev, enforceCSP });

  // `/registo` é a única rota que carrega o Turnstile, e o widget precisa do
  // script e do <iframe> da Cloudflare que a política geral proíbe. A excepção
  // é DA ROTA: abrir `challenges.cloudflare.com` nas rotas autenticadas para
  // servir um ecrã anónimo seria pagar em toda a aplicação o preço de uma
  // página. Tem de ser aqui e não no `next.config.ts` — o proxy escreve o
  // mesmo nome de cabeçalho por último e um CSP substitui-se, não se acrescenta
  // (medido; ver o cabeçalho de `src/app/registo/csp.ts`).
  if (pathname === '/registo') {
    const nome = enforceCSP
      ? 'Content-Security-Policy'
      : 'Content-Security-Policy-Report-Only';
    securityHeaders[nome] = cspRegisto(nonce, isDev);
  }

  // --- Autenticação (rotas privadas) ----------------------------------------
  let token: Awaited<ReturnType<typeof getToken>> = null;
  if (!isPublic(pathname)) {
    token = await getToken({
      req,
      secret: process.env.AUTH_SECRET,
    });

    if (!token) {
      const loginUrl = new URL('/auth/login', req.url);
      loginUrl.searchParams.set(
        'callbackUrl',
        destinoSeguro(req.nextUrl.pathname + req.nextUrl.search, req.nextUrl.origin),
      );
      const redirectResponse = NextResponse.redirect(loginUrl);
      applyHeaders(redirectResponse, securityHeaders);
      return redirectResponse;
    }

    if (!token.tenantId && !permitidoSemTenant(pathname)) {
      const redirectResponse = NextResponse.redirect(new URL(ROTA_PLATAFORMA, req.url));
      applyHeaders(redirectResponse, securityHeaders);
      return redirectResponse;
    }

    if (token.acesso === 'pagamento' && !permitidoEmPagamento(pathname)) {
      const redirectResponse = NextResponse.redirect(new URL(ROTA_REGULARIZAR_SUBSCRICAO, req.url));
      applyHeaders(redirectResponse, securityHeaders);
      return redirectResponse;
    }
  }

  // --- Resposta com cabeçalhos de segurança -----------------------------------
  const request = {
    headers: new Headers({
      ...Object.fromEntries(req.headers.entries()),
      // Propaga o nonce ao layout RSC para uso em <Script nonce={nonce}>
      'x-nonce': nonce,
      // O Next lê o nonce dos SEUS scripts (bootstrap, RSC inline) do
      // cabeçalho CSP do PEDIDO (`getScriptNonceFromHeaders`). No Next 16.4.6
      // os scripts já saem com nonce sem esta linha (medido no #739: 22/22);
      // fica como o padrão documentado do Next, para não depender disso.
      ...cabecalhoCsp(securityHeaders),
    }),
  };

  // --- Guarda de página (#717) -------------------------------------------------
  // Sem excepção para «ficheiros»: um caminho com ponto só escapa se estiver fora do mapa.
  const tenantDaSessao = typeof token?.tenantId === 'string' ? token.tenantId : null;
  if (tenantDaSessao && !pathname.startsWith('/api/')) {
    if (!(await podeAbrirPagina(pathname, tenantDaSessao, (token?.permissions as string[] | undefined) ?? []))) {
      const destino = new URL(ROTA_SEM_ACESSO, req.url);
      destino.searchParams.set('rota', pathname);
      const rewrite = NextResponse.rewrite(destino, { request });
      applyHeaders(rewrite, securityHeaders);
      return rewrite;
    }
  }

  const response = NextResponse.next({ request });

  applyHeaders(response, securityHeaders);
  return response;
}

/** Só o cabeçalho CSP (aplicado ou report-only) do conjunto, para o pedido. */
function cabecalhoCsp(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter(([nome]) => nome.toLowerCase().startsWith('content-security-policy')),
  );
}

/**
 * Aplica um Record<string, string> de headers à resposta NextResponse.
 */
function applyHeaders(response: NextResponse, headers: Record<string, string>): void {
  for (const [name, value] of Object.entries(headers)) {
    response.headers.set(name, value);
  }
  // Remove header de fingerprinting do servidor
  response.headers.delete('X-Powered-By');
}

export const config = {
  // Protege tudo excepto: ficheiros estáticos do Next e imagens optimizadas.
  matcher: ['/((?!_next/static|_next/image|favicon\\.ico).*)'],
};
