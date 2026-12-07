/**
 * ORÁCULO da issue #46 — a etiqueta `route` das métricas e a chave do limite de
 * exportação usam o MOLDE da rota, não uma procura do valor do parâmetro no caminho.
 * Escrito pelo verificador; o autor não o altera (doutrina §2).
 *
 * O defeito: `normalizeRoute` troca o PRIMEIRO segmento igual ao valor do parâmetro.
 * Um pedido a `/api/export/export` (params `{ modulo: 'export' }`) dava a etiqueta
 * `/api/[modulo]/export` — a mesma rota repartida por séries, sem aviso, e a quota de
 * exportação repartida com ela.
 *
 * Passa pelo `withApi` verdadeiro; só a sessão, o contexto de tenant, o limitador e o
 * registo Prometheus são dobrados (os dois últimos como espiões — é o que se observa).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  consume: vi.fn(async () => ({ limited: false, remaining: 9, retryAfterSec: 0 })),
  recordHttpRequest: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ auth: mocks.auth }));
vi.mock('@/server/db/tenant-extension', () => ({
  runWithTenantContext: (_ctx: unknown, fn: () => unknown) => fn(),
}));
vi.mock('@/server/security/rate-limiter', () => ({
  exportLimiter: { consume: mocks.consume },
  rateLimitedResponse: vi.fn(() => new Response(null, { status: 429 })),
}));
vi.mock('@/server/observability/prom-registry', () => ({
  recordHttpRequest: mocks.recordHttpRequest,
}));

import { withApi } from '@/lib/api/with-api';
import { normalizeRoute } from '@/lib/api/route-utils';
import { AppError } from '@/lib/errors';

type Params = Record<string, string | string[]>;

const pedido = (path: string) => new NextRequest(new URL(path, 'http://localhost:3000'));
const seg = (params: Params) => ({ params: Promise.resolve(params) });

/** Rota da etiqueta registada no último `recordHttpRequest`. */
function rotaRegistada(): string {
  const chamadas = mocks.recordHttpRequest.mock.calls;
  expect(chamadas.length, 'recordHttpRequest não foi chamado').toBeGreaterThan(0);
  return (chamadas.at(-1)![0] as { route: string }).route;
}

beforeEach(() => {
  mocks.recordHttpRequest.mockClear();
  mocks.consume.mockClear();
  mocks.auth.mockResolvedValue({ user: { id: 'u1', tenantId: 't1', permissions: [] } });
});

describe('#46 — a etiqueta `route` é o molde declarado', () => {
  it('controlo: sem molde, normalizeRoute troca o segmento estático coincidente (o defeito)', () => {
    // Fixa o que o oráculo abaixo distingue: se isto deixar de ser verdade, o recurso foi
    // corrigido pela posição — o oráculo de withApi continua válido.
    expect(normalizeRoute('/api/export/export', { modulo: 'export' })).toBe('/api/[modulo]/export');
  });

  it('valor igual a um segmento estático anterior: /api/export/export → /api/export/[modulo]', async () => {
    const rota = withApi(async () => NextResponse.json({ ok: true }), { rota: '/api/export/[modulo]' });
    const res = await rota(pedido('/api/export/export'), seg({ modulo: 'export' }));
    expect(res.status).toBe(200);
    expect(rotaRegistada()).toBe('/api/export/[modulo]');
  });

  it('o mesmo molde para qualquer valor — uma série só', async () => {
    const rota = withApi(async () => NextResponse.json({ ok: true }), { rota: '/api/export/[modulo]' });
    const rotas: string[] = [];
    for (const modulo of ['export', 'api', 'vendas', 'clientes']) {
      await rota(pedido(`/api/export/${modulo}`), seg({ modulo }));
      rotas.push(rotaRegistada());
    }
    expect(new Set(rotas)).toEqual(new Set(['/api/export/[modulo]']));
  });

  it('vários parâmetros com valores iguais a estáticos: todos na posição certa', async () => {
    const molde = '/api/contabilidade/exercicios/[id]/encerramento/[documento]';
    const rota = withApi(async () => NextResponse.json({ ok: true }), { rota: molde });
    const casos: Array<[string, Params]> = [
      ['/api/contabilidade/exercicios/encerramento/encerramento/contabilidade', { id: 'encerramento', documento: 'contabilidade' }],
      ['/api/contabilidade/exercicios/exercicios/encerramento/exercicios', { id: 'exercicios', documento: 'exercicios' }],
      ['/api/contabilidade/exercicios/api/encerramento/api', { id: 'api', documento: 'api' }],
    ];
    for (const [caminho, params] of casos) {
      await rota(pedido(caminho), seg(params));
      expect(rotaRegistada(), caminho).toBe(molde);
    }
  });

  it('catch-all continua a dar /api/documentos/local/[...key] (também com segmentos coincidentes)', async () => {
    const molde = '/api/documentos/local/[...key]';
    const rota = withApi(async () => NextResponse.json({ ok: true }), { rota: molde });

    await rota(pedido('/api/documentos/local/a/b/c'), seg({ key: ['a', 'b', 'c'] }));
    expect(rotaRegistada()).toBe(molde);

    await rota(pedido('/api/documentos/local/documentos/local'), seg({ key: ['documentos', 'local'] }));
    expect(rotaRegistada()).toBe(molde);
  });

  it('no caminho de erro (AppError do handler) a métrica também leva o molde', async () => {
    const rota = withApi(
      async () => {
        throw new AppError('QUALQUER', 'recusado', 409);
      },
      { rota: '/api/export/[modulo]' },
    );
    const res = await rota(pedido('/api/export/export'), seg({ modulo: 'export' }));
    expect(res.status).toBe(409);
    expect(rotaRegistada()).toBe('/api/export/[modulo]');
  });
});

describe('#46 — a chave do limite de exportação é o molde', () => {
  it('dois ids diferentes (um igual a um estático) partilham a quota da rota', async () => {
    const molde = '/api/faturacao/[id]/pdf';
    const rota = withApi(async () => NextResponse.json({ ok: true }), {
      rota: molde,
      limitarExportacao: true,
    });

    await rota(pedido('/api/faturacao/clj123/pdf'), seg({ id: 'clj123' }));
    await rota(pedido('/api/faturacao/faturacao/pdf'), seg({ id: 'faturacao' }));
    await rota(pedido('/api/faturacao/pdf/pdf'), seg({ id: 'pdf' }));

    const chaves = mocks.consume.mock.calls.map((c) => (c as unknown[])[0]);
    expect(chaves).toEqual([
      `u1::export::${molde}`,
      `u1::export::${molde}`,
      `u1::export::${molde}`,
    ]);
  });
});
