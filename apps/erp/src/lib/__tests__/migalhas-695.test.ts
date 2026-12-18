/**
 * #695 / #594 — as migalhas só ligam a caminhos que têm `page.tsx`.
 *
 * Oráculo independente do gerador: este teste varre `src/app` por conta própria (com `git`-agnóstico
 * `readdirSync`) e prova (1) que `ROTAS_COM_PAGINA` está em dia com o sistema de ficheiros e (2) que,
 * para cada página real, nenhuma migalha aponta para um caminho sem página.
 */
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { construirArvoreRotas, construirMigalhas, temPagina } from '../migalhas';
import { ROTAS_COM_PAGINA } from '../rotas-com-pagina';

const APP = path.resolve(__dirname, '../../app');

/** Pastas de rota (com grupos) de cada `page.tsx` real, sem slots `@` nem intercepções `(.)`. */
function paginasReais(dir: string, segs: string[] = []): string[][] {
  const out: string[][] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isFile() && e.name === 'page.tsx') out.push(segs);
    if (!e.isDirectory() || e.name.startsWith('_') || e.name.startsWith('@') || e.name.startsWith('(.')) continue;
    out.push(...paginasReais(path.join(dir, e.name), [...segs, e.name]));
  }
  return out;
}

const semGrupos = (segs: string[]) => `/${segs.filter((s) => !/^\(.*\)$/.test(s)).join('/')}`;
const reais = [...new Set(paginasReais(APP).map(semGrupos))].sort();

/** Um caminho concreto por padrão: `[id]` → um cuid plausível. */
const concreto = (rota: string) => rota.replace(/\[[^\]]+\]/g, 'clx0000000000000000000001');

describe('ROTAS_COM_PAGINA (#695)', () => {
  it('está em dia com as page.tsx de src/app — senão: node scripts/gerar-rotas-com-pagina.mjs', () => {
    expect([...ROTAS_COM_PAGINA].sort()).toEqual(reais);
  });
});

describe('construirMigalhas (#695)', () => {
  const arvore = construirArvoreRotas(reais);

  it('nenhuma migalha de nenhuma página liga a um caminho sem page.tsx', () => {
    const pendentes: string[] = [];
    for (const rota of reais) {
      for (const m of construirMigalhas(concreto(rota), arvore)) {
        if (m.href && !temPagina(arvore, m.href)) pendentes.push(`${rota} → ${m.href}`);
      }
    }
    expect(pendentes).toEqual([]);
  });

  it('/definicoes não tem página: a migalha é texto, sem ligação', () => {
    expect(construirMigalhas('/definicoes/empresa')).toEqual([{ label: 'Definições' }, { label: 'Empresa' }]);
  });

  it('pai dinâmico sem página (/contabilidade/exercicios/[id]) também não liga', () => {
    const ms = construirMigalhas('/contabilidade/exercicios/clx0000000000000000000001/encerrar');
    expect(ms.map((m) => m.href)).toEqual(['/contabilidade', '/contabilidade/exercicios', undefined, undefined]);
  });

  it('pais com página continuam a ligar; a última migalha nunca é ligação', () => {
    const ms = construirMigalhas('/compras/requisicoes/novo');
    expect(ms).toEqual([
      { label: 'Compras', href: '/compras' },
      { label: 'Requisições', href: '/compras/requisicoes' },
      { label: 'Nova Requisição' },
    ]);
  });

  it('literal sem página ganha ao irmão dinâmico (como no router do Next)', () => {
    const a = construirArvoreRotas(['/x/[id]', '/x/lit/novo']);
    expect(temPagina(a, '/x/abc')).toBe(true);
    expect(temPagina(a, '/x/lit')).toBe(false);
    expect(temPagina(a, '/x/lit/novo')).toBe(true);
  });
});
