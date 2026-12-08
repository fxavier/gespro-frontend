/**
 * Oráculo do gate `scripts/gate-rotas.mjs` (#717, SEC-02): toda a `page.tsx` do dashboard cai num
 * prefixo de `PERMISSAO_POR_ROTA` ou numa excepção declarada no gate.
 *
 * CAIXA PRETA, como `gate-modulos.test.ts`: cada caso monta um repositório git temporário com a
 * forma de `apps/erp/` (o gate lê `src/lib/permissoes-rotas.ts` e as páginas por `git ls-files`),
 * corre o gate com esse `cwd` e afirma o código de saída e as linhas BLOCKER. O mapa é o REAL,
 * copiado — ou o real com uma entrada retirada, para a mutação.
 *
 * Escrito pelo VERIFICADOR distinto; quem escreve o gate não escreve isto.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const ERP = fileURLToPath(new URL('../../../', import.meta.url));
const CAMINHO_GATE = join(ERP, 'scripts/gate-rotas.mjs');
const MAPA_REAL = readFileSync(join(ERP, 'src/lib/permissoes-rotas.ts'), 'utf8');

const criados: string[] = [];
afterAll(() => {
  for (const d of criados) rmSync(d, { recursive: true, force: true });
});

/** Páginas que existem de facto e cobrem as formas que o gate tem de normalizar. */
const PAGINAS_BASE = [
  'dashboard/page.tsx',
  'notificacoes/page.tsx',
  'sem-acesso/page.tsx',
  'compras/requisicoes/page.tsx',
  'compras/requisicoes/@panel/(.)[id]/page.tsx',
  'compras/requisicoes/[id]/editar/page.tsx',
  'stock/reposicao/page.tsx',
  'stock/dashboard/page.tsx',
  'core-tenancy/auditoria/page.tsx',
  'procurement/pedidos/page.tsx',
];

function correrGate(opcoes: { mapa?: string; paginas?: string[] }) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-rotas-717-'));
  criados.push(dir);
  const escrever = (rel: string, conteudo: string) => {
    const p = join(dir, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, conteudo);
  };
  escrever('src/lib/permissoes-rotas.ts', opcoes.mapa ?? MAPA_REAL);
  for (const pg of opcoes.paginas ?? PAGINAS_BASE) {
    escrever(`src/app/(dashboard)/${pg}`, 'export default function P() { return null; }\n');
  }
  const git = (...a: string[]) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q');
  git('add', '-A');
  const r = spawnSync(process.execPath, [CAMINHO_GATE], { cwd: dir, encoding: 'utf8' });
  const blockers = (r.stderr ?? '')
    .split('\n')
    .filter((l) => l.includes('BLOCKER'))
    .map((l) => l.trim());
  return { status: r.status, blockers, stdout: r.stdout, stderr: r.stderr };
}

describe('gate-rotas (#717)', () => {
  it('o repositório real está verde', () => {
    const r = spawnSync(process.execPath, [CAMINHO_GATE], { cwd: ERP, encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it('árvore base (mapa real; grupos, @slot, interceptor, [id], excepções) → 0', () => {
    const r = correrGate({});
    expect(r.blockers).toEqual([]);
    expect(r.status).toBe(0);
  });

  it('página fora do mapa e das excepções → 1, com o ficheiro e a rota', () => {
    const r = correrGate({ paginas: [...PAGINAS_BASE, 'zzz/lista/page.tsx'] });
    expect(r.status).toBe(1);
    expect(r.blockers).toEqual(['BLOCKER src/app/(dashboard)/zzz/lista/page.tsx  →  /zzz/lista']);
  });

  it('o prefixo conta por segmento: /stockx não é coberto por /stock', () => {
    const r = correrGate({ paginas: [...PAGINAS_BASE, 'stockx/page.tsx'] });
    expect(r.status).toBe(1);
    expect(r.blockers).toEqual(['BLOCKER src/app/(dashboard)/stockx/page.tsx  →  /stockx']);
  });

  it('dentro de um grupo de rotas e de um @slot a página continua a ser vista', () => {
    const r = correrGate({ paginas: [...PAGINAS_BASE, '(grupo)/zzz/@painel/page.tsx'] });
    expect(r.status).toBe(1);
    expect(r.blockers).toEqual(['BLOCKER src/app/(dashboard)/(grupo)/zzz/@painel/page.tsx  →  /zzz']);
  });

  it('MUTAÇÃO: tirar /stock do mapa real ⇒ as páginas de /stock ficam BLOCKER', () => {
    const semStock = MAPA_REAL.replace(/^\s*'\/stock':.*\n/m, '');
    expect(semStock, 'a entrada /stock não está no mapa real').not.toBe(MAPA_REAL);
    const r = correrGate({ mapa: semStock });
    expect(r.status).toBe(1);
    expect(r.blockers.sort()).toEqual([
      'BLOCKER src/app/(dashboard)/stock/dashboard/page.tsx  →  /stock/dashboard',
      'BLOCKER src/app/(dashboard)/stock/reposicao/page.tsx  →  /stock/reposicao',
    ]);
  });

  it('mapa ilegível → 1 (não passa em silêncio)', () => {
    const r = correrGate({ mapa: 'export const OUTRA = {};\n' });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/PERMISSAO_POR_ROTA/);
  });
});
