/**
 * ORÁCULO — spec 26, nó 1.11 (ADR-0051 §6, Req 5.5): `/definicoes/faturacao` mostra, em cada plano
 * que o tenant pode escolher, que módulos passam a Leitura (e quais deixam de estar disponíveis)
 * se mudar para ele. Escrito pelo VERIFICADOR; alterá-lo do lado de quem implementa é BLOCKER.
 *
 * Molde: `grelha-planos-535.test.ts` (mesmos duplos), mais:
 *   - os planos trazem `modulos` (forma `PlanoPublico`, pela ordem do catálogo);
 *   - o estado do tenant vem de `lerEntradasEstado` (`@/server/modulos/estado`) — a única leitura
 *     que devolve `direito`, `desligados` e `jaUsados` (o `contextoModulos` não traz os desligados).
 *
 * Cenário: plano actual PROFISSIONAL (os 14 módulos); TICKETS desligado; já usados INVENTARIO,
 * VENDAS_POS e RH. Planos disponíveis:
 *   BASICO  (FATURACAO, CAIXA)        → Passam a Leitura: Inventário, Vendas e POS, Recursos Humanos
 *                                       Deixam de estar disponíveis: Activos, Compras, Serviços,
 *                                       Tesouraria, Projectos, Produção, Transporte, Tickets, Analytics
 *   SEMINV  (todos menos INVENTARIO)  → Passam a Leitura: Inventário, Vendas e POS   (dependente arrastado)
 *                                       Deixam de estar disponíveis: Activos, Compras, Produção
 *   TOTAL   (os 14)                   → nada (nem «Passam a Leitura» nem «Deixam de estar disponíveis»)
 *   PROFISSIONAL (o actual)           → nada
 * Os nomes são os do catálogo, pela ordem do catálogo, separados por «, ».
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement, isValidElement, Fragment, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const h = vi.hoisted(() => ({ assinatura: null as Record<string, unknown> | null }));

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

// #39: a página lê os excessos do plano (importa o client do Prisma) — aqui, nenhum.
vi.mock('@/server/billing/limites-plano', () => ({ excessosDoPlano: vi.fn(async () => []) }));

vi.mock('@/server/services/plataforma/assinatura.service', () => {
  const obterOuNulo = vi.fn(async () => h.assinatura);
  const obter = vi.fn(async () => h.assinatura);
  return { obterOuNulo, obter, assinaturaService: { obterOuNulo, obter } };
});

// Estado do tenant (substitui o duplo «tudo ACTIVO» do setupFile para este ficheiro).
vi.mock('@/server/modulos/estado', async () => {
  const { MODULOS, estadoModulos } = await import('@/lib/modulos');
  type Codigo = import('@/lib/modulos').CodigoModulo;
  const naoNucleo = (Object.keys(MODULOS) as Codigo[]).filter((c) => !MODULOS[c].nucleo);
  const entradas = () => ({
    direito: new Set<Codigo>(naoNucleo),
    desligados: new Set<Codigo>(['TICKETS']),
    jaUsados: new Set<Codigo>(['NUCLEO', 'INVENTARIO', 'VENDAS_POS', 'RH']),
  });
  return {
    lerEntradasEstado: vi.fn(async () => entradas()),
    contextoModulos: vi.fn(async () => ({ estados: estadoModulos(entradas()), jaUsados: entradas().jaUsados })),
    estadoDoTenant: vi.fn(async () => estadoModulos(entradas())),
  };
});

vi.mock('@/server/services/plataforma/plano.service', async () => {
  const { MODULOS } = await import('@/lib/modulos');
  type Codigo = import('@/lib/modulos').CodigoModulo;
  const naoNucleo = (Object.keys(MODULOS) as Codigo[]).filter((c) => !MODULOS[c].nucleo);
  const dec = (n: number) => ({ toString: () => String(n), toNumber: () => n, valueOf: () => n });
  const linha = (ordem: number, codigo: string, nome: string, modulos: string[]) => ({
    id: `plano-${codigo}`,
    codigo,
    nome,
    descricao: `Descrição ${nome}`,
    precoMensalUsd: dec(10 * (ordem + 1)),
    precoAnualUsd: dec(100 * (ordem + 1)),
    stripePriceIdMensal: null,
    stripePriceIdAnual: null,
    limiteUtilizadores: 5,
    limiteArmazens: 1,
    suporte: 'Suporte-oráculo',
    funcionalidades: [`Funcionalidade-oráculo ${codigo}`],
    ordem,
    destaque: false,
    arquivadoEm: null as Date | null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    modulos,
  });
  const linhas = [
    linha(0, 'BASICO', 'Plano-Básico-Oráculo', ['FATURACAO', 'CAIXA']),
    linha(1, 'PROFISSIONAL', 'Plano-Actual-Oráculo', [...naoNucleo]),
    linha(2, 'SEMINV', 'Plano-SemInventário-Oráculo', naoNucleo.filter((c) => c !== 'INVENTARIO')),
    linha(3, 'TOTAL', 'Plano-Total-Oráculo', [...naoNucleo]),
  ];
  const paraPublico = (p: (typeof linhas)[number], modulos: readonly string[] = p.modulos) => ({
    id: p.codigo,
    nome: p.nome,
    descricao: p.descricao,
    limites: { utilizadores: p.limiteUtilizadores, armazens: p.limiteArmazens, suporte: p.suporte },
    precoMensal: { valor: Number(p.precoMensalUsd.toString()), moeda: 'USD' },
    precoAnual: { valor: Number(p.precoAnualUsd.toString()), moeda: 'USD' },
    destaque: p.destaque,
    funcionalidades: [...p.funcionalidades],
    modulos: naoNucleo.filter((c) => modulos.includes(c)),
  });
  const obterPlano = vi.fn(async (codigo: string) => linhas.find((l) => l.codigo === codigo) ?? null);
  const obterPlanoComModulos = vi.fn(async (codigo: string) => {
    const l = linhas.find((x) => x.codigo === codigo);
    return l ? paraPublico(l) : null;
  });
  const listarPlanos = vi.fn(async () => [...linhas]);
  const listarPlanosPublicos = vi.fn(async () => linhas.filter((l) => !l.arquivadoEm).map((l) => paraPublico(l)));
  const exigirPlanoDisponivel = vi.fn(async (codigo: string) => {
    const p = linhas.find((l) => l.codigo === codigo);
    if (!p || p.arquivadoEm) throw new Error('PLANO_INDISPONIVEL');
    return p;
  });
  return {
    obterPlano,
    obterPlanoComModulos,
    listarPlanos,
    listarPlanosPublicos,
    paraPublico,
    exigirPlanoDisponivel,
    planoService: { obterPlano, obterPlanoComModulos, listarPlanos, listarPlanosPublicos, exigirPlanoDisponivel },
  };
});

vi.mock('@/server/actions/onboarding.actions', () => ({
  abrirPortalCliente: vi.fn(),
  cancelarSubscricao: vi.fn(),
  iniciarCheckout: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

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

const DIA = 86_400_000;

function assinatura(planoAssinatura: string) {
  const agora = Date.now();
  return {
    id: 'ass-1',
    tenantId: 'tenant-1',
    planoAssinatura,
    ciclo: 'MENSAL',
    estado: 'ATIVA',
    stripeCustomerId: 'cus_1',
    stripeSubscriptionId: 'sub_1',
    trialInicio: new Date(agora - 40 * DIA),
    trialFim: new Date(agora - 26 * DIA),
    leituraFim: null,
    dataAtivacao: new Date(agora - 26 * DIA),
    dataCancelamento: null,
    motivoCancelamento: null,
    tentativasFalhadas: 0,
    diasRestantesTrial: 0,
    diasRestantesLeitura: 0,
    acesso: 'total',
  };
}

/** Texto limpo, com «Nome ,» → «Nome,» e «X :» → «X:» (o JSX pode partir os nomes em elementos). */
function texto(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,:])/g, '$1');
}

async function renderTexto(): Promise<string> {
  h.assinatura = assinatura('PROFISSIONAL');
  const mod: any = await import('../page');
  const arvore = await resolver(await mod.default({}));
  return texto(renderToStaticMarkup(createElement(Fragment, null, arvore)));
}

const NOMES = ['Plano-Básico-Oráculo', 'Plano-Actual-Oráculo', 'Plano-SemInventário-Oráculo', 'Plano-Total-Oráculo'];
const ANCORA_CARTOES = 'Funcionalidade-oráculo';

/** O texto do cartão de um plano: do seu nome (dentro da grelha) até ao nome do cartão seguinte. */
function cartao(t: string, nome: string): string {
  const inicioGrelha = t.indexOf(ANCORA_CARTOES) >= 0 ? t.lastIndexOf(NOMES[0]!, t.indexOf(ANCORA_CARTOES)) : -1;
  expect(inicioGrelha, 'grelha de planos não encontrada').toBeGreaterThanOrEqual(0);
  const i = t.indexOf(nome, inicioGrelha);
  expect(i, `cartão «${nome}» não encontrado`).toBeGreaterThanOrEqual(0);
  const seguintes = NOMES.filter((n) => n !== nome)
    .map((n) => t.indexOf(n, i + nome.length))
    .filter((j) => j > i);
  return t.slice(i, seguintes.length ? Math.min(...seguintes) : undefined);
}

const LEITURA = 'Passam a Leitura';
const INDISP = 'Deixam de estar disponíveis';

beforeEach(() => {
  h.assinatura = null;
});

describe('spec 26 / 1.11 — mudança de plano mostra os módulos que passam a Leitura', () => {
  it('plano com menos módulos: lista os que passam a Leitura e os que deixam de estar disponíveis', async () => {
    const c = cartao(await renderTexto(), 'Plano-Básico-Oráculo');
    expect(c).toContain(`${LEITURA}: Inventário, Vendas e POS, Recursos Humanos`);
    expect(c).toContain(
      `${INDISP}: Activos, Compras, Serviços, Tesouraria, Projectos, Produção, Transporte, Tickets, Analytics`,
    );
  });

  it('tirar INVENTARIO arrasta os dependentes (VENDAS_POS usado → Leitura; ATIVOS/COMPRAS/PRODUCAO → indisponíveis)', async () => {
    const c = cartao(await renderTexto(), 'Plano-SemInventário-Oráculo');
    expect(c).toContain(`${LEITURA}: Inventário, Vendas e POS`);
    expect(c).not.toContain(`${LEITURA}: Inventário, Vendas e POS, `);
    expect(c).not.toContain('Recursos Humanos');
    expect(c).toContain(`${INDISP}: Activos, Compras, Produção`);
    expect(c).not.toContain(`${INDISP}: Activos, Compras, Produção, `);
  });

  it('plano com os mesmos módulos que o actual: sem nenhuma das duas mensagens', async () => {
    const c = cartao(await renderTexto(), 'Plano-Total-Oráculo');
    expect(c).not.toContain(LEITURA);
    expect(c).not.toContain(INDISP);
  });

  it('o cartão do plano actual não mostra a mensagem; só os dois planos que perdem módulos a mostram', async () => {
    const t = await renderTexto();
    expect(cartao(t, 'Plano-Actual-Oráculo')).not.toContain(LEITURA);
    expect(t.split(LEITURA).length - 1).toBe(2);
    expect(t.split(INDISP).length - 1).toBe(2);
  });

  it('o desligado (TICKETS) não aparece como «passa a Leitura» — nunca usado, fica indisponível', async () => {
    const c = cartao(await renderTexto(), 'Plano-Básico-Oráculo');
    const leitura = c.slice(c.indexOf(LEITURA), c.indexOf(INDISP) > c.indexOf(LEITURA) ? c.indexOf(INDISP) : undefined);
    expect(leitura).not.toContain('Tickets');
  });
});
