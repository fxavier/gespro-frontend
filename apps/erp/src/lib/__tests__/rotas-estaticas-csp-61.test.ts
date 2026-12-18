/**
 * Oráculo do verificador `scripts/verificar-rotas-estaticas-61.mjs` (#61): com a CSP aplicada
 * (nonce por pedido, #739), uma página HTML prerendered no build sai com os scripts do Next SEM
 * nonce — e o browser bloqueia-os. Foi assim que o ecrã de login deixou de hidratar. O
 * verificador lê o `prerender-manifest.json` do `next build` e falha se houver uma página
 * estática fora da lista de excepções.
 *
 * CAIXA PRETA: cada caso escreve um manifesto temporário (o verificador aceita-o como
 * `argv[2]`), corre-o e afirma o código de saída e a rota denunciada. As formas dos manifestos
 * são as do Next 16 (`version: 4`, `routeType`), copiadas de um build real.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const ERP = fileURLToPath(new URL('../../../', import.meta.url));
const VERIFICADOR = join(ERP, 'scripts/verificar-rotas-estaticas-61.mjs');

const criados: string[] = [];
afterAll(() => {
  for (const d of criados) rmSync(d, { recursive: true, force: true });
});

function pagina(rota: string) {
  return {
    routeType: 'page',
    response: 'complete',
    compute: 'static',
    htmlSize: 9106,
    initialRevalidateSeconds: false,
    srcRoute: rota,
    dataRoute: `${rota}.rsc`,
  };
}

function handler(rota: string) {
  return {
    routeType: 'route',
    initialHeaders: { 'content-type': 'text/plain' },
    initialRevalidateSeconds: false,
    srcRoute: rota,
    dataRoute: null,
  };
}

function correr(manifesto: unknown | null) {
  const dir = mkdtempSync(join(tmpdir(), 'rotas-estaticas-61-'));
  criados.push(dir);
  const caminho = join(dir, 'prerender-manifest.json');
  if (manifesto !== null) writeFileSync(caminho, JSON.stringify(manifesto));
  const r = spawnSync(process.execPath, [VERIFICADOR, caminho], { encoding: 'utf8' });
  return { codigo: r.status, saida: `${r.stdout}\n${r.stderr}` };
}

function manifesto(routes: Record<string, unknown>, dynamicRoutes: Record<string, unknown> = {}) {
  return { version: 4, routes, dynamicRoutes, notFoundRoutes: [], preview: {} };
}

describe('#61 — nenhuma página HTML prerendered (a CSP com nonce partia-a)', () => {
  it('o estado do #61: /auth/login e /contactos estáticas → falha e denuncia as duas', () => {
    const r = correr(
      manifesto({
        '/_global-error': pagina('/_global-error'),
        '/auth/login': pagina('/auth/login'),
        '/contactos': pagina('/contactos'),
      }),
    );
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain('/auth/login');
    expect(r.saida).toContain('/contactos');
  });

  it('só a página de erro global do Next (excepção documentada) → passa', () => {
    const r = correr(manifesto({ '/_global-error': pagina('/_global-error') }));
    expect(r.codigo, r.saida).toBe(0);
  });

  it('route handlers estáticos (sem HTML, sem scripts) → passa', () => {
    const r = correr(manifesto({ '/robots.txt': handler('/robots.txt'), '/icon.png': handler('/icon.png') }));
    expect(r.codigo, r.saida).toBe(0);
  });

  it('rota dinâmica com páginas pré-geradas (generateStaticParams) → falha', () => {
    const r = correr(
      manifesto(
        { '/ajuda/primeiros-passos': pagina('/ajuda/[slug]') },
        { '/ajuda/[slug]': { routeType: 'page', fallback: null, dataRoute: '/ajuda/[slug].rsc' } },
      ),
    );
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain('/ajuda/');
  });

  it('sem manifesto (build não correu) → falha, nunca passa em silêncio', () => {
    const r = correr(null);
    expect(r.codigo).toBe(1);
    expect(r.saida).toMatch(/next build/);
  });
});
