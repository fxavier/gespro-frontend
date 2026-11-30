/**
 * ORÁCULO — spec 26, nó 1.10-UI (ADR-0051 §6/§7, Req 5.1 e 5.3): o administrador de plataforma
 * escolhe os módulos incluídos num plano em `/plataforma/planos/[id]/editar`.
 *
 * Escrito pelo VERIFICADOR antes da implementação. NUNCA `vitest -u`; alterar do lado de quem
 * implementa é BLOCKER.
 *
 * Contrato (sítio fixado pelo verificador: a página de EDIÇÃO — é lá que se escreve; o detalhe
 * só mostra):
 *   M1 A página `[id]/editar` tem uma secção «Módulos incluídos», FORA do `PlanoForm` (grava pela
 *      sua própria action, não pelo `actualizarPlano`).
 *   M2 Um checkbox por módulo não-Núcleo do catálogo — 14, nem mais nem menos (o Núcleo não é
 *      opção) — com o nome do catálogo (`MODULOS[c].nome`). Marcados exactamente os do plano.
 *   M3 Antes de gravar, mostra «Assinaturas afectadas» com o número de `contarAssinaturasDoPlano`
 *      (Assinaturas TRIAL/ATIVA/LEITURA) — NÃO o total de `obterPlanoAdmin().assinaturas`, que
 *      conta também as fechadas. Nunca uma lista de tenants.
 *   M4 A gravação é um componente `'use client'` que chama `definirModulosDoPlano` (de
 *      `@/server/actions/plataforma-planos.actions`) e trata o código `PLANO_DEPENDENCIA_EM_FALTA`
 *      (mostra o erro ao administrador).
 *   M5 Sem cores fixas nos ficheiros novos/alterados (só tokens).
 *
 * Render no servidor (`react-dom/server`), sem browser: serviços, db, action, router e toast
 * dobrados. Os duplos expõem as mesmas leituras pelos vários caminhos possíveis
 * (`obterPlanoComModulos`, `prismaBase.plano.findUnique({ include: { modulos } })`,
 * `prismaBase.planoModulo.findMany`) com os MESMOS dados.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createElement, isValidElement, Fragment, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { MODULOS, type CodigoModulo } from '@/lib/modulos';

const COD = 'TPRF_MOD26';
const DO_PLANO: CodigoModulo[] = ['FATURACAO', 'INVENTARIO', 'CAIXA'];
const ACTIVAS = 7; // contarAssinaturasDoPlano
const TOTAL = 9; // obterPlanoAdmin().assinaturas (inclui fechadas) — não é este o número a mostrar

const h = vi.hoisted(() => ({ plano: null as Record<string, unknown> | null, modulos: [] as string[], activas: 0 }));

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { id: 'kc-1', plataformaAdmin: true } })),
}));
vi.mock('@/server/auth/plataforma-admin', () => ({
  exigirPlataformaAdmin: vi.fn(async () => ({ user: { id: 'kc-1', plataformaAdmin: true } })),
}));
vi.mock('next/navigation', () => ({
  redirect: vi.fn(() => {
    throw new Error('redirect inesperado');
  }),
  notFound: vi.fn(() => {
    throw new Error('notFound inesperado');
  }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/plataforma/planos/p-26/editar',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/server/actions/plataforma-planos.actions', () => ({
  listarPlanosAdmin: vi.fn(),
  criarPlano: vi.fn(),
  actualizarPlano: vi.fn(),
  arquivarPlano: vi.fn(),
  desarquivarPlano: vi.fn(),
  apagarPlano: vi.fn(),
  definirModulosDoPlano: vi.fn(async () => ({ ok: true, data: { modulos: [], assinaturasAfectadas: 0 } })),
}));
vi.mock('@/server/services/plataforma/plano-admin.service', () => {
  const obterPlanoAdmin = vi.fn(async () => h.plano);
  const listarPlanosAdmin = vi.fn(async () => (h.plano ? [h.plano] : []));
  const contarAssinaturasDoPlano = vi.fn(async () => h.activas);
  const definirModulosDoPlano = vi.fn();
  return {
    obterPlanoAdmin,
    listarPlanosAdmin,
    contarAssinaturasDoPlano,
    definirModulosDoPlano,
    planoAdminService: { obterPlanoAdmin, listarPlanosAdmin, contarAssinaturasDoPlano, definirModulosDoPlano },
  };
});
vi.mock('@/server/services/plataforma/plano.service', () => {
  const publico = () =>
    h.plano
      ? {
          id: h.plano.codigo,
          nome: h.plano.nome,
          descricao: h.plano.descricao,
          limites: { utilizadores: 5, armazens: -1, suporte: 'Email (48h)' },
          precoMensal: { valor: 29, moeda: 'USD' },
          precoAnual: { valor: 290, moeda: 'USD' },
          destaque: false,
          funcionalidades: [],
          modulos: [...h.modulos],
        }
      : null;
  const obterPlanoComModulos = vi.fn(async (codigo: string) => (h.plano?.codigo === codigo ? publico() : null));
  const obterPlano = vi.fn(async (codigo: string) => (h.plano?.codigo === codigo ? h.plano : null));
  return { obterPlanoComModulos, obterPlano, planoService: { obterPlanoComModulos, obterPlano } };
});
vi.mock('@/server/db/client', () => {
  const pega = async ({ where, include }: any = {}) => {
    const p = h.plano;
    if (!p) return null;
    if (where?.codigo && where.codigo !== p.codigo) return null;
    if (where?.id && where.id !== p.id) return null;
    return include?.modulos ? { ...p, modulos: h.modulos.map((modulo) => ({ modulo, planoCodigo: p.codigo })) } : p;
  };
  const prismaBase = {
    plano: { findUnique: vi.fn(pega), findFirst: vi.fn(pega), findMany: vi.fn(async () => (h.plano ? [h.plano] : [])) },
    planoModulo: {
      findMany: vi.fn(async () => h.modulos.map((modulo) => ({ modulo, planoCodigo: h.plano?.codigo }))),
    },
    assinatura: { count: vi.fn(async () => h.activas) },
  };
  return { prismaBase, prisma: prismaBase };
});

function plano() {
  return {
    id: 'p-26',
    codigo: COD,
    nome: 'Plano módulos',
    descricao: 'Plano de teste dos módulos',
    precoMensalUsd: '29',
    precoAnualUsd: '290',
    stripePriceIdMensal: 'price_m_26',
    stripePriceIdAnual: 'price_a_26',
    limiteUtilizadores: 5,
    limiteArmazens: -1,
    suporte: 'Email (48h)',
    funcionalidades: ['Facturação'],
    ordem: 1,
    destaque: false,
    arquivadoEm: null,
    createdAt: new Date('2026-10-01T10:00:00Z'),
    updatedAt: new Date('2026-10-01T10:00:00Z'),
    assinaturas: TOTAL,
  };
}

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

async function renderEditar(): Promise<string> {
  const mod: any = await import('../[id]/editar/page');
  const arvore = await resolver(await mod.default({ params: Promise.resolve({ id: 'p-26' }) }));
  return renderToStaticMarkup(createElement(Fragment, null, arvore));
}

function texto(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

/** Checkboxes visíveis: `role="checkbox"` (Radix) ou `<input type="checkbox">` que não seja o espelho escondido. */
function checkboxes(html: string): { total: number; marcados: number } {
  let total = 0;
  let marcados = 0;
  for (const [tag] of html.matchAll(/<(?:button|input|div|span)\b[^>]*>/g)) {
    const radix = /\brole="checkbox"/.test(tag);
    const nativo = /\btype="checkbox"/.test(tag) && !/aria-hidden="true"/.test(tag) && !radix;
    if (!radix && !nativo) continue;
    total++;
    if (radix ? /aria-checked="true"/.test(tag) : /\schecked(=""|\s|>)/.test(tag)) marcados++;
  }
  return { total, marcados };
}

const NAO_NUCLEO = (Object.keys(MODULOS) as CodigoModulo[]).filter((c) => !MODULOS[c].nucleo);
const TITULO = 'Módulos incluídos';
const DIR_PLANOS = path.resolve(__dirname, '..');

/** Todos os .tsx sob /plataforma/planos (menos testes). */
function fontes(dir = DIR_PLANOS): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) return n === '__tests__' ? [] : fontes(p);
    return p.endsWith('.tsx') ? [p] : [];
  });
}

beforeEach(() => {
  h.plano = plano();
  h.modulos = [...DO_PLANO];
  h.activas = ACTIVAS;
});

describe('spec 26 / 1.10-UI — módulos incluídos no plano (/plataforma/planos/[id]/editar)', () => {
  it('M1 — a página de edição tem a secção «Módulos incluídos»', async () => {
    const t = texto(await renderEditar());
    expect(t).toContain(TITULO);
  });

  it('M1 — a secção não vive dentro do PlanoForm (grava pela sua própria action)', async () => {
    const mod: any = await import('../_components/plano-form');
    const { serializarPlano } = await import('../_components/plano-serializado');
    const t = texto(renderToStaticMarkup(createElement(mod.PlanoForm, { plano: serializarPlano(plano() as any) })));
    expect(t).not.toContain(TITULO);
  });

  it('M2 — 14 checkboxes, um por módulo não-Núcleo, com o nome do catálogo', async () => {
    expect(NAO_NUCLEO).toHaveLength(14);
    const html = await renderEditar();
    const t = texto(html);
    const depois = t.slice(t.indexOf(TITULO));
    for (const c of NAO_NUCLEO) expect(depois, `falta o módulo «${MODULOS[c].nome}»`).toContain(MODULOS[c].nome);
    expect(checkboxes(html).total).toBe(14);
  });

  it('M2 — marcados exactamente os módulos do plano', async () => {
    expect(checkboxes(await renderEditar()).marcados).toBe(DO_PLANO.length);
    h.modulos = [];
    expect(checkboxes(await renderEditar()).marcados).toBe(0);
    h.modulos = [...NAO_NUCLEO];
    expect(checkboxes(await renderEditar()).marcados).toBe(14);
  });

  it('M3 — mostra «Assinaturas afectadas» com o COUNT de contarAssinaturasDoPlano, não o total', async () => {
    const t = texto(await renderEditar());
    const i = t.toLowerCase().indexOf('assinaturas afectadas');
    expect(i, 'texto «Assinaturas afectadas» em falta').toBeGreaterThanOrEqual(0);
    // O número aparece junto ao texto (até 60 caracteres antes ou depois).
    const janela = t.slice(Math.max(0, i - 60), i + 'assinaturas afectadas'.length + 60);
    expect(janela).toMatch(new RegExp(`(?<!\\d)${ACTIVAS}(?!\\d)`));
    expect(janela).not.toMatch(new RegExp(`(?<!\\d)${TOTAL}(?!\\d)`));

    h.activas = 0;
    const t0 = texto(await renderEditar());
    const i0 = t0.toLowerCase().indexOf('assinaturas afectadas');
    expect(t0.slice(Math.max(0, i0 - 60), i0 + 81)).toMatch(/(?<!\d)0(?!\d)/);
  });

  it('M4 — um componente cliente grava por definirModulosDoPlano e trata PLANO_DEPENDENCIA_EM_FALTA', () => {
    const candidatos = fontes().filter((f) => {
      const src = readFileSync(f, 'utf8');
      return (
        // Directiva no topo (comentários antes dela são permitidos).
        /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*['"]use client['"]/.test(src) &&
        /import\s*\{[^}]*\bdefinirModulosDoPlano\b[^}]*\}\s*from\s*['"]@\/server\/actions\/plataforma-planos\.actions['"]/.test(
          src,
        )
      );
    });
    expect(candidatos.length, 'nenhum componente cliente importa definirModulosDoPlano').toBeGreaterThan(0);
    const src = candidatos.map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(src).toMatch(/definirModulosDoPlano\s*\(/);
    expect(src).toMatch(/PLANO_DEPENDENCIA_EM_FALTA/);
  });

  it('M5 — sem cores fixas nas fontes de /plataforma/planos', () => {
    for (const f of fontes()) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(
        /\b(bg|text|border|ring)-(red|amber|yellow|orange|green|emerald|rose|slate|gray|zinc|neutral|stone|blue|sky)-\d{2,3}\b/,
      );
      expect(src, f).not.toMatch(/\[#[0-9a-fA-F]{3,8}\]|['"]#[0-9a-fA-F]{3,8}['"]/);
    }
  });
});
