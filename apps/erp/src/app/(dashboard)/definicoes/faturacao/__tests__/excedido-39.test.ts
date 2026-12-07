/**
 * Oráculo da issue #39 (ADR-0027 §4) — o Tenant Excedido vê quanto está acima, de que limite, e
 * as duas saídas (subir de plano / desactivar). Escrito pelo VERIFICADOR; alterá-lo do lado de
 * quem implementa é BLOCKER.
 *
 * Renderiza `/definicoes/faturacao` com `excessosDoPlano` dobrado:
 *   E1 Sem excessos (`[]`) não há aviso de excesso nenhum.
 *   E2 Um excesso de utilizadores (Básico, limite 3, activos 5, acima 2) dá UM aviso que diz o
 *      plano, o limite (3), os activos (5), quanto está acima (2) e as duas saídas: subir de plano
 *      e desactivar utilizadores.
 *   E3 Um excesso de armazéns diz o mesmo para armazéns; dois excessos dão dois avisos.
 *   E4 A página pede os excessos do tenant da sessão.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement, isValidElement, Fragment, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const h = vi.hoisted(() => ({
  assinatura: null as Record<string, unknown> | null,
  excessos: [] as unknown[],
}));

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({
    user: { id: 'user-1', tenantId: 'tenant-1', email: 'admin@demo.mz', acesso: 'total' },
  })),
}));

vi.mock('next/navigation', () => ({
  redirect: vi.fn(() => {
    throw new Error('redirect inesperado');
  }),
  notFound: vi.fn(() => {
    throw new Error('notFound inesperado');
  }),
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
  usePathname: () => '/definicoes/faturacao',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/server/db/tenant-extension', () => ({
  runWithTenantContext: (_ctx: unknown, fn: () => unknown) => fn(),
}));

// O que está sob prova: a página mostra o que `excessosDoPlano` lhe dá (o cálculo tem oráculo
// próprio na integração, `test/integration/excedido-39.test.ts`).
const excessosDoPlano = vi.hoisted(() => vi.fn(async (_tenantId: string) => h.excessos));
vi.mock('@/server/billing/limites-plano', () => ({ excessosDoPlano }));

vi.mock('@/server/services/plataforma/assinatura.service', () => {
  const obterOuNulo = vi.fn(async () => h.assinatura);
  const obter = vi.fn(async () => h.assinatura);
  return { obterOuNulo, obter, assinaturaService: { obterOuNulo, obter } };
});

// Desde o #524 / ADR-0049 o catálogo vem da tabela global `Plano` (serviço server-only, lido
// pelo Server Component e passado à folha cliente por props). Dobra-se com os três planos do
// seed, para que a página tenha planos para «Subscrever» como tinha com a constante.
vi.mock('@/server/services/plataforma/plano.service', () => {
  const plano = (
    id: string,
    nome: string,
    utilizadores: number,
    armazens: number,
    mensal: number,
    destaque = false,
  ) => ({
    id,
    nome,
    descricao: `Plano ${nome}`,
    limites: { utilizadores, armazens, suporte: 'Email' },
    precoMensal: { valor: mensal, moeda: 'USD' },
    precoAnual: { valor: mensal * 10, moeda: 'USD' },
    destaque,
    funcionalidades: [],
  });
  const planos = [
    plano('BASICO', 'Básico', 3, 1, 29),
    plano('PROFISSIONAL', 'Profissional', 15, 5, 79, true),
    plano('EMPRESARIAL', 'Empresarial', -1, -1, 199),
  ];
  // #527: linha com a forma do Prisma e as mesmas funções do serviço real (`listarPlanos`,
  // `paraPublico`), para que a página possa ler o catálogo por qualquer uma delas.
  const paraLinha = (p: (typeof planos)[number]) => ({
    codigo: p.id,
    nome: p.nome,
    descricao: p.descricao,
    limiteUtilizadores: p.limites.utilizadores,
    limiteArmazens: p.limites.armazens,
    suporte: p.limites.suporte,
    precoMensalUsd: { toString: () => String(p.precoMensal.valor) },
    precoAnualUsd: { toString: () => String(p.precoAnual.valor) },
    destaque: p.destaque,
    funcionalidades: p.funcionalidades,
    arquivadoEm: null,
  });
  const paraPublico = (l: ReturnType<typeof paraLinha>) => planos.find((p) => p.id === l.codigo)!;
  const listarPlanosPublicos = vi.fn(async () => planos);
  const listarPlanos = vi.fn(async () => planos.map(paraLinha));
  const obterPlano = vi.fn(async (codigo: string) => {
    const p = planos.find((x) => x.id === codigo);
    return p ? paraLinha(p) : null;
  });
  return {
    listarPlanosPublicos,
    listarPlanos,
    obterPlano,
    paraPublico,
    planoService: { listarPlanosPublicos, listarPlanos, obterPlano },
  };
});

vi.mock('@/server/actions/onboarding.actions', () => ({
  abrirPortalCliente: vi.fn(),
  cancelarSubscricao: vi.fn(),
  iniciarCheckout: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// O AlertDialog do Radix não renderiza o conteúdo fechado: aqui tudo renderiza inline, para que o
// texto da confirmação fique no HTML e possa ser lido.
vi.mock('@/components/ui/alert-dialog', async () => {
  const React: any = await vi.importActual('react');
  const passa = (tag: string, marca?: string) => {
    const Passa = ({ children, asChild: _a, ...resto }: any) =>
      React.createElement(
        tag,
        marca ? { 'data-oraculo': marca } : { className: resto.className },
        children,
      );
    Passa.displayName = `Oraculo(${tag})`;
    return Passa;
  };
  return {
    AlertDialog: passa('div'),
    AlertDialogTrigger: passa('div'),
    AlertDialogPortal: passa('div'),
    AlertDialogOverlay: passa('div'),
    AlertDialogContent: passa('section', 'alert-dialog-content'),
    AlertDialogHeader: passa('div'),
    AlertDialogFooter: passa('div'),
    AlertDialogTitle: passa('h2'),
    AlertDialogDescription: passa('div'),
    AlertDialogAction: passa('button'),
    AlertDialogCancel: passa('button'),
  };
});

/** Resolve os componentes assíncronos (Server Components) da árvore, para depois a renderizar. */
async function resolver(n: ReactNode): Promise<ReactNode> {
  if (n == null || typeof n !== 'object') return n;
  if (Array.isArray(n)) return Promise.all(n.map(resolver));
  if (!isValidElement(n)) return n;
  const el: any = n;
  if (typeof el.type === 'function' && el.type.constructor?.name === 'AsyncFunction') {
    return resolver(await el.type(el.props));
  }
  if (el.props && 'children' in el.props) {
    const filhos = await resolver(el.props.children);
    return createElement(el.type, { ...el.props, key: el.key }, filhos);
  }
  return n;
}


function assinatura() {
  const agora = Date.now();
  return {
    id: 'ass-1',
    tenantId: 'tenant-1',
    planoAssinatura: 'BASICO',
    ciclo: 'MENSAL',
    estado: 'ATIVA',
    stripeCustomerId: 'cus_1',
    stripeSubscriptionId: 'sub_1',
    trialInicio: new Date(agora - 40 * 86_400_000),
    trialFim: new Date(agora - 26 * 86_400_000),
    leituraFim: null,
    dataAtivacao: new Date(agora - 26 * 86_400_000),
    dataCancelamento: null,
    motivoCancelamento: null,
    tentativasFalhadas: 0,
    diasRestantesTrial: 0,
    diasRestantesLeitura: 0,
    acesso: 'total',
  };
}

async function renderPagina(excessos: unknown[]): Promise<string> {
  h.assinatura = assinatura();
  h.excessos = excessos;
  const mod: any = await import('../page');
  const arvore = await resolver(await mod.default({}));
  return renderToStaticMarkup(createElement(Fragment, null, arvore));
}

const texto = (html: string) =>
  html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, ' ');

/** Os avisos de excesso: cada bloco `role="alert"` cujo título diz «Acima do limite». */
function avisosDeExcesso(html: string): string[] {
  return [...html.matchAll(/<div[^>]*role="alert"[^>]*>([\s\S]*?)<\/div><\/div>/g)]
    .map((m) => texto(m[1]))
    .filter((t) => /acima do limite/i.test(t));
}

const UTILIZADORES = { recurso: 'utilizadores', planoNome: 'Básico', limite: 3, activos: 5, acima: 2 };
const ARMAZENS = { recurso: 'armazens', planoNome: 'Básico', limite: 1, activos: 4, acima: 3 };

beforeEach(() => {
  h.assinatura = null;
  h.excessos = [];
  excessosDoPlano.mockClear();
});

describe('#39 — aviso de Excedido em /definicoes/faturacao', () => {
  it('E1 — sem excessos não há aviso nenhum de limite', async () => {
    const html = await renderPagina([]);
    expect(html).toMatch(/Subscrever|Renovar/); // a página renderizou mesmo
    expect(avisosDeExcesso(html)).toEqual([]);
    expect(texto(html)).not.toMatch(/acima do limite/i);
  });

  it('E2 — excesso de utilizadores: quanto acima, de que limite, e as duas saídas', async () => {
    const avisos = avisosDeExcesso(await renderPagina([UTILIZADORES]));

    expect(avisos, 'tem de haver exactamente um aviso de excesso').toHaveLength(1);
    const a = avisos[0];
    expect(a).toMatch(/utilizadores/i);
    expect(a).not.toMatch(/armaz[ée]ns/i);
    expect(a, 'nomeia o plano').toMatch(/Básico/);
    expect(a, 'diz o limite (3)').toMatch(/\b3\b[^.]{0,40}utilizadores/);
    expect(a, 'diz quantos tem (5)').toMatch(/\b5\b/);
    expect(a, 'diz quanto está acima (2)').toMatch(/\b2\b[^.]{0,20}acima/i);
    expect(a, 'saída 1: subir de plano').toMatch(/sub(a|ir) de plano/i);
    expect(a, 'saída 2: desactivar utilizadores').toMatch(/desactiv\w* utilizadores/i);
  });

  it('E3 — excesso de armazéns diz o mesmo para armazéns', async () => {
    const avisos = avisosDeExcesso(await renderPagina([ARMAZENS]));

    expect(avisos).toHaveLength(1);
    const a = avisos[0];
    expect(a).toMatch(/armaz[ée]ns/i);
    expect(a).toMatch(/Básico/);
    expect(a).toMatch(/\b1\b[^.]{0,40}armaz[ée]ns/);
    expect(a).toMatch(/\b4\b/);
    expect(a).toMatch(/\b3\b[^.]{0,20}acima/i);
    expect(a).toMatch(/sub(a|ir) de plano/i);
    expect(a).toMatch(/desactiv\w* armaz[ée]ns/i);
  });

  it('E3 — dois excessos dão dois avisos, um por limite', async () => {
    const avisos = avisosDeExcesso(await renderPagina([UTILIZADORES, ARMAZENS]));
    expect(avisos).toHaveLength(2);
    expect(avisos.filter((a) => /utilizadores/i.test(a))).toHaveLength(1);
    expect(avisos.filter((a) => /armaz[ée]ns/i.test(a))).toHaveLength(1);
  });

  it('E4 — os excessos pedidos são os do tenant da sessão', async () => {
    await renderPagina([]);
    expect(excessosDoPlano).toHaveBeenCalledWith('tenant-1');
  });
});
