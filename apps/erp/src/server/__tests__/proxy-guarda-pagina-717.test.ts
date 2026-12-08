/**
 * ORÁCULO — issue #717 (SEC-02): a guarda de página corre no proxy, não só no layout.
 *
 * Escrito pelo VERIFICADOR distinto (doutrina docs/agentic/00-doutrina-loop-e-grafo.md).
 * NUNCA `vitest -u`; um agente de implementação que altere este ficheiro é BLOCKER.
 *
 * Contrato:
 *   - Página de rota do mapa (`permissaoDaRota`) que a sessão de tenant não pode abrir — porque o
 *     papel não tem a permissão, ou porque o módulo da permissão está DESLIGADO/INDISPONIVEL —
 *     ⇒ `rewrite` para `/sem-acesso?rota=<caminho>` (cabeçalho `x-middleware-rewrite`), também
 *     num pedido RSC forjado (`RSC: 1` + `Next-Router-State-Tree`).
 *   - Com a permissão e o módulo ACTIVO (ou LEITURA com permissão de leitura) ⇒ segue (sem rewrite).
 *   - Rotas fora do mapa ⇒ seguem sem consultar o estado dos módulos.
 *   - `/api/*` ⇒ nunca rewrite. Um caminho com ponto («ficheiro») NÃO escapa se cair numa rota do
 *     mapa (ceded0aa); fora do mapa (`/logo.png`) segue como qualquer rota fora do mapa.
 *   - `/stock` está no mapa sob `inventario:ver` e no módulo INVENTARIO (ceded0aa).
 *   - Sessão de plataforma (sem tenantId) ⇒ comportamento antigo (redirect para /plataforma, ou
 *     passa em /plataforma), sem consultar módulos.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { CodigoModulo, EstadoModulo } from '@/lib/modulos';

const estado = vi.hoisted(() => ({
  token: null as Record<string, unknown> | null,
  modulos: {} as Partial<Record<string, string>>,
  consultas: 0,
}));

vi.mock('next-auth/jwt', () => ({ getToken: async () => estado.token }));

vi.mock('@/server/modulos/estado', async () => {
  const { MODULOS } = await import('@/lib/modulos');
  const codigos = Object.keys(MODULOS) as CodigoModulo[];
  const estados = () =>
    Object.fromEntries(
      codigos.map((c) => [c, (estado.modulos[c] as EstadoModulo | undefined) ?? 'ACTIVO']),
    ) as Record<CodigoModulo, EstadoModulo>;
  return {
    lerEntradasEstado: async () => ({ direito: new Set(codigos), desligados: new Set(), jaUsados: new Set(codigos) }),
    contextoModulos: async () => {
      estado.consultas++;
      return { estados: estados(), jaUsados: new Set(codigos) };
    },
    estadoDoTenant: async () => {
      estado.consultas++;
      return estados();
    },
  };
});

import { NextRequest } from 'next/server';
import { proxy } from '../../proxy';

const BASE = 'http://localhost:3000';

/** Árvore de estado do router que declara o layout do dashboard e o da rota como já presentes. */
function arvore(segmentos: string[]): string {
  let no: unknown = ['__PAGE__', {}];
  for (const s of [...segmentos].reverse()) no = [s, { children: no }];
  return encodeURIComponent(JSON.stringify(['', { children: ['(dashboard)', { children: no }] }]));
}

async function pedir(caminho: string, rsc = false): Promise<Response> {
  const headers: Record<string, string> = {};
  if (rsc) {
    const segs = caminho.split('?')[0].split('/').filter(Boolean);
    headers.RSC = '1';
    headers['Next-Router-State-Tree'] = arvore(segs);
  }
  return proxy(new NextRequest(`${BASE}${caminho}`, { headers }));
}

function reescrita(res: Response): URL | null {
  const r = res.headers.get('x-middleware-rewrite');
  return r ? new URL(r, BASE) : null;
}

function destinoRedirect(res: Response): string | null {
  const loc = res.headers.get('location');
  return loc ? new URL(loc, BASE).pathname : null;
}

function tokenTenant(permissions: string[]) {
  return { sub: 'kc-op', uid: 'u-op', tenantId: 'tenant-717', permissions, acesso: 'aberto' };
}

// Papel do OPERADOR, no que interessa: vê o tenant, transporte e tickets; não vê auditoria nem utilizadores.
const OPERADOR = ['core_tenancy:ver', 'transporte:ver', 'tickets:ver', 'vendas:ver', 'assinatura:ver'];

beforeEach(() => {
  estado.token = null;
  estado.modulos = {};
  estado.consultas = 0;
});

describe('#717 — sem a permissão da rota, o proxy reescreve para /sem-acesso', () => {
  it.each([
    ['/core-tenancy/auditoria', false],
    ['/core-tenancy/auditoria', true],
    ['/core-tenancy/utilizadores', false],
    ['/core-tenancy/utilizadores', true],
    ['/core-tenancy/utilizadores/abc123/editar', true],
    ['/stock/reposicao', true],
    ['/stock/dashboard', false],
    // caminhos com ponto sob uma rota do mapa não escapam à guarda
    ['/core-tenancy/auditoria/x.svg', true],
    ['/core-tenancy/utilizadores/a.b', true],
    ['/core-tenancy/auditoria/a.json', false],
    ['/stock/reposicao.png', true],
  ])('%s (RSC forjado: %s) → rewrite /sem-acesso?rota=…', async (caminho, rsc) => {
    estado.token = tokenTenant(OPERADOR);
    const res = await pedir(caminho, rsc);
    const r = reescrita(res);
    expect(r, `${caminho} não foi reescrito`).not.toBeNull();
    expect(r!.pathname).toBe('/sem-acesso');
    expect(r!.searchParams.get('rota')).toBe(caminho);
    expect(destinoRedirect(res)).toBeNull();
    // os cabeçalhos de segurança seguem na reescrita
    expect(res.headers.get('Content-Security-Policy-Report-Only') ?? res.headers.get('Content-Security-Policy')).toMatch(
      /'nonce-[^']+'/,
    );
  });

  it('a query do pedido não entra no `rota` (só o caminho)', async () => {
    estado.token = tokenTenant(OPERADOR);
    const r = reescrita(await pedir('/core-tenancy/auditoria?entity=User', true));
    expect(r?.pathname).toBe('/sem-acesso');
    expect(r?.searchParams.get('rota')).toBe('/core-tenancy/auditoria');
  });

  it('com a permissão e o módulo ACTIVO → segue, sem rewrite', async () => {
    estado.token = tokenTenant([...OPERADOR, 'admin:ver_auditoria']);
    for (const rsc of [false, true]) {
      const res = await pedir('/core-tenancy/auditoria', rsc);
      expect(reescrita(res)).toBeNull();
      expect(destinoRedirect(res)).toBeNull();
      expect(res.headers.get('x-middleware-next')).toBe('1');
    }
  });
});

describe('#717 — módulos (ADR-0051): permissão do papel ∩ estado do módulo', () => {
  it.each(['DESLIGADO', 'INDISPONIVEL'])('módulo %s com a permissão → rewrite (também em RSC)', async (e) => {
    estado.token = tokenTenant(OPERADOR);
    estado.modulos = { TICKETS: e, TRANSPORTE: e };
    for (const caminho of ['/tickets', '/tickets/lista', '/transporte/veiculos']) {
      for (const rsc of [false, true]) {
        const r = reescrita(await pedir(caminho, rsc));
        expect(r?.pathname, `${caminho} (rsc ${rsc}) não foi reescrito com ${e}`).toBe('/sem-acesso');
        expect(r?.searchParams.get('rota')).toBe(caminho);
      }
    }
    expect(estado.consultas).toBeGreaterThan(0);
  });

  it('/stock com `inventario:ver` e INVENTARIO DESLIGADO → rewrite; ACTIVO → segue', async () => {
    estado.token = tokenTenant([...OPERADOR, 'inventario:ver']);
    expect(reescrita(await pedir('/stock/reposicao', true))).toBeNull();
    estado.modulos = { INVENTARIO: 'DESLIGADO' };
    const r = reescrita(await pedir('/stock/reposicao', true));
    expect(r?.pathname).toBe('/sem-acesso');
    expect(r?.searchParams.get('rota')).toBe('/stock/reposicao');
  });

  it('módulo LEITURA com permissão de leitura (`tickets:ver`) → segue', async () => {
    estado.token = tokenTenant(OPERADOR);
    estado.modulos = { TICKETS: 'LEITURA' };
    const res = await pedir('/tickets', true);
    expect(reescrita(res)).toBeNull();
  });

  it('outro módulo desligado não afecta a rota pedida', async () => {
    estado.token = tokenTenant(OPERADOR);
    estado.modulos = { TRANSPORTE: 'DESLIGADO' };
    expect(reescrita(await pedir('/tickets', true))).toBeNull();
  });

  it('sem a permissão do papel, recusa sem precisar do estado dos módulos', async () => {
    estado.token = tokenTenant(['core_tenancy:ver']);
    expect(reescrita(await pedir('/tickets'))?.pathname).toBe('/sem-acesso');
  });
});

describe('#717 — o que a guarda não toca', () => {
  it.each(['/dashboard', '/sem-acesso', '/notificacoes', '/definicoes', '/logo.png', '/notificacoes/x.json'])(
    'rota fora do mapa %s → segue sem consultar módulos',
    async (caminho) => {
      estado.token = tokenTenant([]);
      estado.modulos = { TICKETS: 'DESLIGADO' };
      const res = await pedir(caminho, true);
      expect(reescrita(res)).toBeNull();
      expect(destinoRedirect(res)).toBeNull();
      expect(estado.consultas).toBe(0);
    },
  );

  it.each(['/api/auditoria', '/api/core-tenancy/utilizadores', '/api/tickets/export', '/api/stock/x.csv'])(
    '%s → nunca rewrite, mesmo sem permissões e com módulos desligados',
    async (caminho) => {
      estado.token = tokenTenant([]);
      estado.modulos = { TICKETS: 'DESLIGADO', TRANSPORTE: 'DESLIGADO' };
      const res = await pedir(caminho, true);
      expect(reescrita(res)).toBeNull();
      expect(estado.consultas).toBe(0);
    },
  );

  it('sessão de plataforma (sem tenantId): rota de tenant → redirect para /plataforma, sem rewrite', async () => {
    estado.token = { sub: 'kc-plat', uid: null, permissions: [], plataformaAdmin: true, acesso: 'aberto' };
    const res = await pedir('/core-tenancy/auditoria', true);
    expect(reescrita(res)).toBeNull();
    expect(destinoRedirect(res)).toBe('/plataforma');
    expect(estado.consultas).toBe(0);
  });

  it('sessão de plataforma em /plataforma → segue, sem consultar módulos', async () => {
    estado.token = { sub: 'kc-plat', uid: null, permissions: [], plataformaAdmin: true, acesso: 'aberto' };
    const res = await pedir('/plataforma/planos', true);
    expect(reescrita(res)).toBeNull();
    expect(destinoRedirect(res)).toBeNull();
    expect(estado.consultas).toBe(0);
  });

  it('sem sessão → login (a guarda não substitui a autenticação)', async () => {
    const res = await pedir('/core-tenancy/auditoria', true);
    expect(reescrita(res)).toBeNull();
    expect(destinoRedirect(res)).toBe('/auth/login');
  });
});
