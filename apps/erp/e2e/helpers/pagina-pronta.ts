/**
 * «A página está pronta para interagir» — o substituto de `waitForLoadState('networkidle')` (#594, #763).
 *
 * O `networkidle` servia duas coisas: esperar a HIDRATAÇÃO antes de escrever num campo (preencher antes
 * dela muda o DOM e não o estado do React) e esperar que um pedido em curso — navegação RSC, Server
 * Action — acabe antes de ler a página. Contra o build de produção (`next start`, standalone), o
 * router faz prefetch de segmentos, incluindo os de pais sem `page.tsx` (#695: as migalhas ligam a
 * `/definicoes`); o servidor responde 404 e o pedido fica pendurado no browser — a rede nunca fica
 * quieta e o `networkidle` estoura o tecto do teste.
 *
 * Aqui as duas coisas provam-se à parte:
 *   1. rede quieta durante {@link QUIETO_MS}, CONTANDO os pedidos da app (frame principal, mesma
 *      origem) EXCEPTO os de prefetch do router (cabeçalhos `next-router-prefetch`/
 *      `next-router-segment-prefetch`) — os únicos que penduram, e os únicos de que nenhum teste
 *      depende. Terceiros (o iframe do Turnstile) não contam;
 *   2. hidratação: o `<body>` e todos os controlos de formulário visíveis ao utilizador (`input` que não
 *      seja `hidden`, `textarea`, `select`, `button`) têm a fibra do React (`__reactFiber$…`) — o mesmo critério do `producao.smoke.ts`.
 *
 * Os pedidos contam-se a partir da primeira chamada para cada página (os ouvintes instalam-se aí). Um
 * pedido que já ia a meio nesse instante não entra na conta — na prática a primeira chamada vem logo
 * a seguir a um `page.goto`, que já esperou pelo `load`.
 *
 * Proibido `networkidle` na suite: o ESLint recusa-o em `e2e/` (eslint.config.mjs).
 */
import { expect, type Page, type Request } from '@playwright/test';

const QUIETO_MS = 500;

type Rede = { emVoo: Set<Request>; ultimaActividade: number };
const redes = new WeakMap<Page, Rede>();

function ehPrefetchDoRouter(req: Request): boolean {
  const h = req.headers();
  return 'next-router-prefetch' in h || 'next-router-segment-prefetch' in h;
}

/**
 * Só a rede da APP conta: pedidos do frame principal à mesma origem da página. O widget do Turnstile
 * (`/registo`) carrega um iframe da Cloudflare que nunca fica quieto, e nada nos testes espera por ele.
 */
function ehDaApp(page: Page, req: Request): boolean {
  if (req.frame() !== page.mainFrame()) return false;
  try {
    return new URL(req.url()).origin === new URL(page.url()).origin;
  } catch {
    return false;
  }
}

function rede(page: Page): Rede {
  let r = redes.get(page);
  if (r) return r;
  const nova: Rede = { emVoo: new Set(), ultimaActividade: Date.now() };
  const fim = (req: Request) => {
    if (nova.emVoo.delete(req)) nova.ultimaActividade = Date.now();
  };
  page.on('request', (req) => {
    // Documento novo no frame principal (`page.goto`, `location.assign`, reload): os pedidos do
    // documento anterior morrem com ele, mas o Playwright nem sempre emite `requestfinished`/
    // `requestfailed` para eles — um pedido RSC em voo no instante do `goto` ficava no conjunto
    // para sempre e a página «nunca» ficava pronta (#763: 30 s estourados em 21, 23, 40 e 41).
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) nova.emVoo.clear();
    if (ehPrefetchDoRouter(req) || !ehDaApp(page, req)) return;
    nova.emVoo.add(req);
    nova.ultimaActividade = Date.now();
  });
  page.on('requestfinished', fim);
  page.on('requestfailed', fim);
  redes.set(page, nova);
  return nova;
}

/** `true` quando o body e todos os controlos de formulário já têm fibra do React. */
function hidratada(): boolean {
  const temFibra = (el: Element) => Object.keys(el).some((k) => k.startsWith('__reactFiber$'));
  if (!document.body || !temFibra(document.body)) return false;
  // Sem `input[type=hidden]`: os `$ACTION_…` que o SSR põe nos `<form action={…}>` o React salta na
  // hidratação — nunca chegam a ter fibra.
  const controlos = document.querySelectorAll('input:not([type="hidden"]), textarea, select, button');
  return Array.from(controlos).every(temFibra);
}

/**
 * O mesmo critério de {@link hidratada}, a contar: quantos elementos (body incluído) ainda não têm
 * fibra. 0 = hidratada. Corre no browser — tem de ser auto-contida.
 */
function controlosPorHidratar(): number {
  const temFibra = (el: Element) => Object.keys(el).some((k) => k.startsWith('__reactFiber$'));
  if (!document.body || !temFibra(document.body)) return document.querySelectorAll('*').length || 1;
  const controlos = document.querySelectorAll('input:not([type="hidden"]), textarea, select, button');
  return Array.from(controlos).filter((el) => !temFibra(el)).length;
}

/**
 * Só a metade «hidratada» de {@link esperarPaginaPronta}, sem a rede quieta. Para o caso raro em que
 * o teste RETÉM pedidos da página de propósito (#782: os `GET /api/auth/session` atrasados até depois
 * do login) — aí a rede nunca fica quieta por construção, mas escrever nos campos continua a exigir
 * a hidratação. Fora disso, usa {@link esperarPaginaPronta}.
 */
export async function esperarHidratada(page: Page, opcoes: { timeout?: number } = {}): Promise<void> {
  const timeout = opcoes.timeout ?? 30_000;
  await page.waitForLoadState('load', { timeout });
  await expect
    .poll(() => page.evaluate(hidratada).catch(() => false), {
      timeout,
      intervals: [100],
      message: 'a página não hidratou',
    })
    .toBe(true);
}

/**
 * Espera que a página esteja pronta: `load`, rede quieta (sem contar prefetch do router) e hidratada.
 * Substitui `page.waitForLoadState('networkidle')` — usa-o antes de escrever em campos e depois de
 * uma acção que navega ou chama uma Server Action, antes de ler a página.
 */
export async function esperarPaginaPronta(page: Page, opcoes: { timeout?: number } = {}): Promise<void> {
  const timeout = opcoes.timeout ?? 30_000;
  const r = rede(page);
  await page.waitForLoadState('load', { timeout });
  // A mensagem diz PORQUÊ (#763): sem trace da primeira tentativa, «não ficou pronta» sozinho não
  // distingue um pedido pendurado de controlos sem fibra.
  let motivo = '';
  await expect
    .poll(
      async () => {
        if (r.emVoo.size > 0) {
          motivo = `pedidos em voo: ${[...r.emVoo].map((q) => `${q.method()} ${q.url()}`).join(', ')}`;
          return false;
        }
        if (Date.now() - r.ultimaActividade < QUIETO_MS) return false;
        // Uma navegação a meio destrói o contexto de execução: ainda não está pronta.
        const semFibra = await page.evaluate(controlosPorHidratar).catch(() => -1);
        motivo = semFibra < 0 ? 'navegação a meio' : `${semFibra} elemento(s) sem fibra do React`;
        return semFibra === 0;
      },
      {
        timeout,
        intervals: [100],
        message: `a página não ficou pronta (rede quieta sem prefetch + hidratada) — ${page.url()}`,
      },
    )
    .toBe(true)
    .catch((e: Error) => {
      e.message = `[último motivo: ${motivo}] ${e.message}`;
      throw e;
    });
}
