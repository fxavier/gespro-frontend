/**
 * ORÁCULO de completude da issue #46 — toda a rota dinâmica que passa pelo `withApi`
 * declara o seu molde, e o molde é o caminho do próprio ficheiro.
 * Escrito pelo verificador; o autor não o altera (doutrina §2).
 *
 * Sem `rota`, o `withApi` cai no `normalizeRoute`, que procura o VALOR do parâmetro no
 * caminho e troca o primeiro segmento igual — um id igual a um segmento estático
 * reparte a série e a quota de exportação. Este teste é o que impede uma rota dinâmica
 * nova de voltar a esse recurso sem ninguém dar por isso, e um molde copiado de outra
 * rota de etiquetar a série errada.
 *
 * Varre `src/app` pelo `git ls-files` (nunca a árvore de trabalho da raiz: `wt/`).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const RAIZ_ERP = path.resolve(__dirname, '../../../..');

const ficheirosRota = execFileSync('git', ['ls-files', '--', 'src/app'], { cwd: RAIZ_ERP, encoding: 'utf8' })
  .split('\n')
  .filter((f) => /(^|\/)route\.ts$/.test(f));

/** `src/app/(grupo)/api/x/[id]/route.ts` → `/api/x/[id]` (sem grupos `( )` nem slots `@`). */
function moldeDoFicheiro(rel: string): string {
  const segs = rel
    .replace(/^src\/app\//, '')
    .replace(/\/?route\.ts$/, '')
    .split('/')
    .filter((s) => s && !/^\(.*\)$/.test(s) && !s.startsWith('@'));
  return '/' + segs.join('/');
}

/** Tira comentários de linha e de bloco, respeitando strings e templates. */
function semComentarios(fonte: string): string {
  let out = '';
  let str: string | null = null;
  for (let i = 0; i < fonte.length; i++) {
    const c = fonte[i];
    const prox = fonte[i + 1];
    if (str) {
      out += c;
      if (c === '\\') out += fonte[++i] ?? '';
      else if (c === str) str = null;
    } else if (c === '/' && prox === '/') {
      const fim = fonte.indexOf('\n', i);
      i = (fim === -1 ? fonte.length : fim) - 1;
    } else if (c === '/' && prox === '*') {
      const fim = fonte.indexOf('*/', i + 2);
      i = (fim === -1 ? fonte.length : fim + 2) - 1;
    } else {
      if (c === '"' || c === "'" || c === '`') str = c;
      out += c;
    }
  }
  return out;
}

const RE_WITH_API = /\bwithApi\s*(?:<[^>]*>)?\s*\(/g;

/**
 * Texto de cada chamada `withApi( … )` no código (comentários fora), por
 * emparelhamento de parênteses que ignora os de dentro de strings e templates.
 */
function chamadasWithApi(fonte: string): string[] {
  const codigo = semComentarios(fonte);
  const out: string[] = [];
  for (const m of codigo.matchAll(RE_WITH_API)) {
    let i = m.index + m[0].length;
    let prof = 1;
    let str: string | null = null;
    while (i < codigo.length && prof > 0) {
      const c = codigo[i];
      if (str) {
        if (c === '\\') i++;
        else if (c === str) str = null;
      } else if (c === '"' || c === "'" || c === '`') str = c;
      else if (c === '(') prof++;
      else if (c === ')') prof--;
      i++;
    }
    out.push(codigo.slice(m.index, i));
  }
  return out;
}

const dinamicas = ficheirosRota.filter((f) => /\/\[[^/]+\]\//.test(f));
const dinamicasComWithApi = dinamicas.filter(
  (f) => chamadasWithApi(readFileSync(path.join(RAIZ_ERP, f), 'utf8')).length > 0,
);

describe('#46 — rotas dinâmicas declaram o molde', () => {
  it('a varredura encontra as rotas dinâmicas (não passa em vazio)', () => {
    expect(ficheirosRota.length).toBeGreaterThan(20);
    // As oito de 2026-12 (#46). Rotas novas somam-se; o mínimo impede um filtro partido.
    expect(dinamicasComWithApi.length).toBeGreaterThanOrEqual(8);
    expect(dinamicasComWithApi).toContain('src/app/api/export/[modulo]/route.ts');
    expect(dinamicasComWithApi).toContain('src/app/api/documentos/local/[...key]/route.ts');
  });

  it('o molde do caminho ignora grupos e mantém catch-all', () => {
    expect(moldeDoFicheiro('src/app/(dashboard)/api/x/[id]/route.ts')).toBe('/api/x/[id]');
    expect(moldeDoFicheiro('src/app/api/documentos/local/[...key]/route.ts')).toBe('/api/documentos/local/[...key]');
  });

  it.each(dinamicasComWithApi)('%s: cada withApi(…) declara rota igual ao caminho', (rel) => {
    const fonte = readFileSync(path.join(RAIZ_ERP, rel), 'utf8');
    const esperado = moldeDoFicheiro(rel);
    const chamadas = chamadasWithApi(fonte);
    expect(chamadas.length).toBeGreaterThan(0);
    for (const [n, chamada] of chamadas.entries()) {
      const declarados = [...chamada.matchAll(/\brota\s*:\s*(['"`])([^'"`]*)\1/g)].map((x) => x[2]);
      expect(declarados, `${rel}: a chamada n.º ${n + 1} de withApi não declara \`rota\``).not.toHaveLength(0);
      expect(declarados, `${rel}: chamada n.º ${n + 1}`).toEqual([esperado]);
    }
  });

  it('nenhuma rota dinâmica passa por um wrapper que não aceita `rota` (withCron)', () => {
    const comCron = dinamicas.filter((f) =>
      /\bwithCron\s*\(/.test(semComentarios(readFileSync(path.join(RAIZ_ERP, f), 'utf8'))),
    );
    expect(comCron, 'withCron não deixa declarar o molde; uma rota de cron dinâmica cai no normalizeRoute').toEqual([]);
  });
});
