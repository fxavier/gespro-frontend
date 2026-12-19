/**
 * Issue #709 — `/definicoes/faturacao` dá a saída «Exportar todos os dados» a quem gere a
 * subscrição, em todos os estados (é a única página que abre com a Assinatura FECHADA, #99).
 *
 *   X1 com `assinatura:gerir`, em ATIVA, LEITURA e FECHADA → ligação para
 *      `/api/conta/exportacao-integral` (o ZIP; oráculo em `test/integration/exportacao-integral-709`);
 *   X2 sem a permissão (só `assinatura:ver`) → sem ligação: a rota responderia 403.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement, isValidElement, Fragment, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const h = vi.hoisted(() => ({
  estado: 'ATIVA',
  permissoes: new Set<string>(),
}));

vi.mock('@/server/auth/sessao-tenant', () => ({
  exigirSessaoDeTenant: async () => ({ session: { user: { id: 'user-1' } }, tenantId: 'tenant-1' }),
}));
vi.mock('@/server/modulos/permissoes-do-pedido', () => ({ permissoesDoPedido: async () => h.permissoes }));
vi.mock('@/server/db/tenant-extension', () => ({
  runWithTenantContext: (_ctx: unknown, fn: () => unknown) => fn(),
}));
vi.mock('@/server/billing/limites-plano', () => ({ excessosDoPlano: async () => [] }));
vi.mock('@/server/modulos/estado', () => ({ lerEntradasEstado: async () => [] }));
vi.mock('@/server/services/plataforma/plano.service', () => ({
  listarPlanosPublicos: async () => [],
  obterPlano: async () => ({ nome: 'Básico', arquivadoEm: null }),
  paraPublico: (p: unknown) => p,
}));
vi.mock('@/server/services/plataforma/assinatura.service', () => {
  const obterOuNulo = async () => {
    const agora = Date.now();
    return {
      estado: h.estado,
      planoAssinatura: 'BASICO',
      ciclo: 'MENSAL',
      stripeCustomerId: null,
      trialFim: new Date(agora - 40 * 86_400_000),
      leituraFim: h.estado === 'LEITURA' ? new Date(agora + 10 * 86_400_000) : null,
      dataCancelamento: null,
      diasRestantesTrial: 0,
      diasRestantesLeitura: h.estado === 'LEITURA' ? 10 : 0,
    };
  };
  return { assinaturaService: { obterOuNulo } };
});
// A folha cliente (Checkout/Portal/cancelar) tem oráculos próprios.
vi.mock('../faturacao-acoes', () => ({ FaturacaoAcoes: () => null }));

/** Resolve os Server Components assíncronos da árvore, para depois a renderizar. */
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

async function renderPagina(): Promise<string> {
  const mod: any = await import('../page');
  return renderToStaticMarkup(createElement(Fragment, null, await resolver(await mod.default())));
}

const LIGACAO = /<a[^>]*href="\/api\/conta\/exportacao-integral"[^>]*>[\s\S]*?Exportar todos os dados/;

beforeEach(() => {
  h.estado = 'ATIVA';
  h.permissoes = new Set(['assinatura:ver', 'assinatura:gerir']);
});

describe('#709 — exportação integral em /definicoes/faturacao', () => {
  it.each(['ATIVA', 'LEITURA', 'FECHADA'])('X1 — com assinatura:gerir, em %s, há a ligação ao ZIP', async (estado) => {
    h.estado = estado;
    expect(await renderPagina()).toMatch(LIGACAO);
  });

  it('X2 — sem assinatura:gerir não há ligação', async () => {
    h.permissoes = new Set(['assinatura:ver']);
    const html = await renderPagina();
    expect(html).toMatch(/Estado/); // a página renderizou
    expect(html).not.toMatch(/exportacao-integral/);
  });
});
