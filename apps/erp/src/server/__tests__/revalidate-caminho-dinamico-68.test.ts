/**
 * #68 — `createSafeAction` chama `revalidatePath(p)` sem `type`, e o Next só casa
 * um padrão com segmento dinâmico (`/x/[id]`) quando recebe `type: 'page'`. Um
 * `revalidate.paths` com `[` passa no `tsc` e nos gates e não revalida nada.
 *
 * Decisão (opção recomendada na issue, 1 + 3): recusar a forma ao construir a
 * action — rebenta no carregamento do módulo, não em silêncio no pedido — e
 * varrer as declarações do repositório para que a recusa apareça no `pnpm check`,
 * antes de qualquer página importar o módulo.
 */
import { describe, it, expect, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('@/lib/auth', () => ({ auth: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }));

import { createSafeAction } from '@/server/safe-action';

const handler = async () => null;

describe('revalidate.paths com segmento dinâmico (#68)', () => {
  it('recusa um padrão dinâmico ao construir a action de tenant', () => {
    expect(() =>
      createSafeAction({
        permission: 'modulo:escrever',
        revalidate: { paths: ['/compras/requisicoes/[id]'] },
        handler,
      }),
    ).toThrow(/segmento dinâmico/);
  });

  it('recusa um padrão dinâmico ao construir a action de plataforma', () => {
    expect(() =>
      createSafeAction({
        plataforma: true,
        revalidate: { paths: ['/plataforma/planos/[codigo]'] },
        handler,
      }),
    ).toThrow(/segmento dinâmico/);
  });

  it('aceita caminhos concretos e tags', () => {
    expect(() =>
      createSafeAction({
        permission: 'modulo:escrever',
        revalidate: {
          paths: ['/compras/requisicoes', '/compras/requisicoes/abc123'],
          tags: ['compras:requisicoes'],
        },
        handler,
      }),
    ).not.toThrow();
  });

  it('nenhuma action do repositório declara um caminho dinâmico em revalidate.paths', () => {
    const dir = join(__dirname, '..', 'actions');
    const achadas: string[] = [];
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
      const fonte = readFileSync(join(dir, f), 'utf8');
      // O conteúdo do array até ao `]` que o fecha, admitindo `[...]` aninhados.
      for (const m of fonte.matchAll(/paths:\s*\[((?:[^[\]]|\[[^\]]*\])*)\]/g)) {
        if (m[1].includes('[')) achadas.push(`${f}: ${m[0]}`);
      }
    }
    expect(achadas).toEqual([]);
  });

  it('o varrimento apanha a forma que a issue descreve', () => {
    const fonte = "revalidate: { paths: ['/x', '/x/[id]'], tags: ['x'] }";
    const m = [...fonte.matchAll(/paths:\s*\[((?:[^[\]]|\[[^\]]*\])*)\]/g)];
    expect(m).toHaveLength(1);
    expect(m[0][1]).toContain('[id]');
  });
});
