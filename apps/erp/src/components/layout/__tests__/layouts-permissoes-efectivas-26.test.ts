/**
 * Oráculo estrutural do nó 1.7 (spec 26, ADR-0051 §4) — escrito pelo VERIFICADOR; alterá-lo do lado
 * de quem implementa é BLOCKER.
 *
 * Contrato:
 * 1. Os dois layouts com barra lateral (`(dashboard)/layout.tsx` e `dashboard/layout.tsx`) passam à
 *    `AppSidebar` (e ao cliente, via `PermissoesEfectivasProvider`) as permissões EFECTIVAS, obtidas
 *    por `permissoesDoPedido()` — nunca `session.user.permissions` (papel sem módulos).
 * 2. `usePermissions` não lê as permissões da sessão; o provider novo é um módulo `'use client'`.
 *    (O shim `lib/auth-context.tsx` foi apagado no #724.)
 * 3. O /dashboard e o /analytics obtêm o estado por `contextoModulos(tenantId)` e decidem cada secção
 *    de KPI por `seccaoDeKpiVisivel` (o comportamento da função prova-se em `lib/__tests__/modulos-kpi`).
 *
 * Por leitura de ficheiro: os layouts são Server Components async com `auth()` e cookies, que não se
 * renderizam num unitário.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';

const SRC = path.resolve(__dirname, '../../..');
const ler = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');

/** Código sem comentários — um comentário que cite o nome antigo não conta como uso. */
function codigo(rel: string): string {
  return ler(rel)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** Qualquer leitura de `.permissions` a partir de uma sessão (`session.user.permissions`, `session?.user?.permissions`…). */
const LEITURA_SESSAO = /session\??\.user\??\.permissions/;

const LAYOUTS = ['app/(dashboard)/layout.tsx', 'app/dashboard/layout.tsx'];

describe('layouts — permissões efectivas para a barra lateral e o cliente', () => {
  for (const rel of LAYOUTS) {
    describe(rel, () => {
      it('não lê session.user.permissions', () => {
        expect(codigo(rel)).not.toMatch(LEITURA_SESSAO);
      });

      it('chama permissoesDoPedido()', () => {
        const c = codigo(rel);
        expect(c).toMatch(/import\s*\{[^}]*\bpermissoesDoPedido\b[^}]*\}\s*from\s*['"]@\/server\/modulos\/permissoes-do-pedido['"]/);
        expect(c).toMatch(/await\s+permissoesDoPedido\(\s*\)/);
      });

      it('AppSidebar recebe userPermissions que não vem da sessão', () => {
        const c = codigo(rel);
        const m = c.match(/<AppSidebar[\s\S]*?userPermissions=\{([^}]*)\}/);
        expect(m, 'AppSidebar com userPermissions').not.toBeNull();
        expect(m![1]).not.toMatch(/session/);
      });

      it('alimenta o PermissoesEfectivasProvider com permissoes={…}', () => {
        const c = codigo(rel);
        expect(c).toMatch(/<PermissoesEfectivasProvider[\s\S]*?permissoes=\{/);
        expect(c).toMatch(/from\s*['"]@\/components\/providers\/permissoes-efectivas-provider['"]/);
      });
    });
  }
});

describe('cliente — nenhum hook lê as permissões da sessão', () => {
  for (const rel of ['hooks/usePermissions.ts']) {
    it(`${rel} não lê session.user.permissions`, () => {
      expect(codigo(rel)).not.toMatch(LEITURA_SESSAO);
    });
  }

  it(`${'components/providers/permissoes-efectivas-provider.tsx'} é 'use client'`, () => {
    const rel = 'components/providers/permissoes-efectivas-provider.tsx';
    expect(fs.existsSync(path.join(SRC, rel)), `${rel} existe`).toBe(true);
    expect(ler(rel).trimStart()).toMatch(/^['"]use client['"]/);
  });
});

describe('/dashboard e /analytics — secções de KPI pelo estado do módulo-fonte', () => {
  for (const rel of ['app/dashboard/page.tsx', 'app/(dashboard)/analytics/page.tsx']) {
    it(`${rel} usa contextoModulos e seccaoDeKpiVisivel`, () => {
      const c = codigo(rel);
      expect(c).toMatch(/\bcontextoModulos\s*\(/);
      expect(c).toMatch(/\bseccaoDeKpiVisivel\s*\(/);
    });
  }
});
