/**
 * Oráculo do gate `scripts/gate-casts.mjs` (#748, ARQ-11; tecto: ADR-0024 §4).
 *
 * Conta, em `src/` e fora de testes, as conversões que desligam o compilador: a dupla por `unknown`
 * e a conversão para `never`. O número tem de ser IGUAL ao tecto: acima falha, abaixo também (a
 * folga deixaria entrar casts novos).
 *
 * CAIXA PRETA: `contarCasts` sobre trechos, `verificarCasts` sobre árvores temporárias com a forma
 * de `apps/erp/src/`, e o script como processo (código de saída e mensagem) contra árvores com
 * tecto − 1, tecto e tecto + 1 casts e contra o repositório real.
 *
 * Escrito pelo VERIFICADOR distinto; quem escreve o gate não escreve isto.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ERP = fileURLToPath(new URL('../../../', import.meta.url));
const CAMINHO_GATE = join(ERP, 'scripts/gate-casts.mjs');

type Cast = { regra: 'DUPLO' | 'NEVER'; linha: number };
type Resultado = {
  estado: 'IGUAL' | 'ACIMA' | 'ABAIXO';
  total: number;
  tecto: number;
  analisados: number;
  ficheiros: { ficheiro: string; linhas: number[] }[];
};
type ModuloGate = {
  TECTO: number;
  contarCasts: (codigo: string, nome?: string) => Cast[];
  verificarCasts: (raiz: string, tecto?: number) => Resultado;
};

/** Arrancar o Node e ler ~1400 ficheiros passa dos 5 s por omissão com a máquina carregada. */
const TEMPO_PROCESSO = 60_000;

let gate: ModuloGate;
beforeAll(async () => {
  gate = (await import(/* @vite-ignore */ CAMINHO_GATE)) as ModuloGate;
});

const criados: string[] = [];
afterAll(() => {
  for (const d of criados) rmSync(d, { recursive: true, force: true });
});

/** Ficheiros relativos a `src/`. */
function arvore(ficheiros: Record<string, string>): string {
  const raiz = mkdtempSync(join(tmpdir(), 'gate-casts-748-'));
  criados.push(raiz);
  for (const [rel, conteudo] of Object.entries(ficheiros)) {
    const p = join(raiz, 'src', rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, conteudo);
  }
  return raiz;
}

const DUPLO = 'export const a = x as unknown as T;\n';

// ─── O que conta ────────────────────────────────────────────────────────────────────────────

describe('contam', () => {
  it.each<[string, string, Cast['regra']]>([
    ['x as unknown as T', 'const a = x as unknown as T;', 'DUPLO'],
    ['(x as unknown) as T', 'const a = (x as unknown) as T;', 'DUPLO'],
    ['<T><unknown>x', 'const a = <T><unknown>x;', 'DUPLO'],
    ['<T>(x as unknown)', 'const a = <T>(x as unknown);', 'DUPLO'],
    ['destino com genéricos', 'const a = x as unknown as Promise<Pagina<T>>;', 'DUPLO'],
    ['operando com chamada e await', 'const a = (await f(x)) as unknown as T;', 'DUPLO'],
    ['x as never', 'f(x as never);', 'NEVER'],
    ['x as never[]', 'f(x as never[]);', 'NEVER'],
    ['<never>x', 'f(<never>x);', 'NEVER'],
    ['dentro de ${…}', 'const s = `a ${(x as unknown as T).b} c`;', 'DUPLO'],
    ['dentro de ${…} aninhado', 'const s = `a ${`b ${f(x as never)}`}`;', 'NEVER'],
    ['comentário no meio do cast', 'const a = x as /* porquê */ unknown as T;', 'DUPLO'],
  ])('%s → 1', (_nome, codigo, regra) => {
    expect(gate.contarCasts(codigo)).toEqual([{ regra, linha: 1 }]);
  });

  it('partido por linha depois do `as` → 1, na linha do tipo de destino', () => {
    expect(gate.contarCasts('const a = x as\n  unknown as\n  T;\n')).toEqual([{ regra: 'DUPLO', linha: 3 }]);
    expect(gate.contarCasts('f(x as\n  never);\n')).toEqual([{ regra: 'NEVER', linha: 2 }]);
  });

  it('x as unknown as never → uma vez, não duas', () => {
    expect(gate.contarCasts('const a = x as unknown as never;')).toEqual([{ regra: 'NEVER', linha: 1 }]);
  });

  it('casts aninhados e na mesma linha contam cada um', () => {
    expect(gate.contarCasts('f(x as never, y as never); g(h(x as never) as unknown as T);')).toHaveLength(4);
  });

  it('em JSX: atributo e filho `{…}` contam', () => {
    const codigo = 'export const P = () => <A b={x as never}>{(y as unknown as T).z}</A>;';
    expect(gate.contarCasts(codigo, 'p.tsx').map((c) => c.regra)).toEqual(['NEVER', 'DUPLO']);
  });
});

// ─── O que não conta ────────────────────────────────────────────────────────────────────────

describe('não contam', () => {
  // Cada trecho traz `as never` ou `as unknown as T` em texto: sem árvore sintáctica, contaria.
  it.each([
    ['comentário de linha', '// antes: x as unknown as T; y as never\nconst a = 1;', 'a.ts'],
    ['comentário de bloco', '/* x as unknown as T\n   y as never */ const a = 1;', 'a.ts'],
    ['comentário dentro de ${…}', 'const s = `${/* x as never */ a}`;', 'a.ts'],
    ['string simples', "const s = 'x as unknown as T';", 'a.ts'],
    ['string dupla', 'const s = "x as never";', 'a.ts'],
    ['texto de um template', 'const s = `x as unknown as T ${a} y as never`;', 'a.ts'],
    ['regex', 'const r = /x as unknown as T|y as never/;', 'a.ts'],
    ['texto JSX', 'export const P = () => <p>x as unknown as T, y as never</p>;', 'p.tsx'],
    ['comentário JSX', 'export const P = () => <p>{/* x as never */}</p>;', 'p.tsx'],
    ['atributo JSX em texto', 'export const P = () => <p title="x as never" />;', 'p.tsx'],
    ['x as unknown sozinho', 'const a = x as unknown;', 'a.ts'],
    ['conversão simples', 'const a: unknown = x as T;', 'a.ts'],
    ['anotações never/unknown', 'function f(a: unknown): never { throw a; }', 'a.ts'],
    ['as const e satisfies', 'const a = { b: 1 } as const satisfies Record<string, unknown>;', 'a.ts'],
    ['renomeação num import', "import { unknown as never } from 'm';", 'a.ts'],
  ])('%s → 0', (_nome, codigo, ficheiro) => {
    expect(gate.contarCasts(codigo, ficheiro)).toEqual([]);
  });

  it('ficheiros de teste ficam de fora; os outros .ts/.tsx de src contam', () => {
    const r = gate.verificarCasts(
      arvore({
        '__tests__/a.ts': DUPLO,
        'server/x/__tests__/helpers/duplo.ts': DUPLO,
        'server/x/b.test.ts': DUPLO,
        'app/c.test.tsx': DUPLO,
        'app/d.spec.ts': DUPLO,
        'server/x/e.service.ts': `\n${DUPLO}${DUPLO.replace(' a ', ' b ')}`,
        'app/(dashboard)/f/page.tsx': 'export default () => <A b={x as never} />;\n',
      }),
      3,
    );
    expect(r).toEqual({
      estado: 'IGUAL',
      total: 3,
      tecto: 3,
      analisados: 2,
      ficheiros: [
        { ficheiro: 'src/server/x/e.service.ts', linhas: [2, 3] },
        { ficheiro: 'src/app/(dashboard)/f/page.tsx', linhas: [1] },
      ],
    });
  });
});

// ─── Processo ───────────────────────────────────────────────────────────────────────────────

describe('gate-casts como processo', { timeout: TEMPO_PROCESSO }, () => {
  function correr(args: string[]) {
    const env = { ...process.env };
    delete env.GATE_CASTS_ROOT;
    const r = spawnSync(process.execPath, [CAMINHO_GATE, ...args], { cwd: ERP, encoding: 'utf8', env });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  }
  /** Uma só leitura do repositório em processo, partilhada pelos testes. */
  let lido: Resultado | undefined;
  const repositorio = () => (lido ??= gate.verificarCasts(ERP));
  const comCasts = (n: number) => arvore({ 'server/muitos.ts': 'f(x as never);\n'.repeat(n) });

  it('igual ao tecto → 0', () => {
    const r = correr([comCasts(gate.TECTO)]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(`${gate.TECTO} casts`);
  });

  it('um acima → 1, com o total, o tecto e o ficheiro', () => {
    const r = correr([comCasts(gate.TECTO + 1)]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`BLOCKER ${gate.TECTO + 1} casts`);
    expect(r.stderr).toContain(`o tecto é ${gate.TECTO}`);
    expect(r.stderr).toContain('src/server/muitos.ts:1,2,3');
  });

  it('um abaixo → 1, a pedir que se baixe o tecto para o número contado', () => {
    const r = correr([comCasts(gate.TECTO - 1)]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`BLOCKER ${gate.TECTO - 1} casts`);
    expect(r.stderr).toMatch(new RegExp(`baixe o TECTO .* para ${gate.TECTO - 1}\\b`));
  });

  it('raiz sem src (cwd errado) → 1, não passa por «zero casts»', () => {
    expect(correr([arvore({})]).status).toBe(1);
  });

  it('um ficheiro ilegível falha com o nome dele, mesmo com o resto igual ao tecto', () => {
    const raiz = comCasts(gate.TECTO);
    writeFileSync(join(raiz, 'src/server/partido.ts'), 'const a = (x as never;\n');
    const r = correr([raiz]);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/não consegui ler .*src\/server\/partido\.ts/);
  });

  it('o repositório real está igual ao tecto', () => {
    const v = repositorio();
    expect({ total: v.total, estado: v.estado }).toEqual({ total: gate.TECTO, estado: 'IGUAL' });
    expect(v.analisados).toBeGreaterThan(1000);
    const r = correr([]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it('o tecto não sobe acima do valor da #748', () => {
    expect(gate.TECTO).toBeLessThanOrEqual(256);
  });

  it('facturação e contabilidade têm menos de 5 casts cada (critério de aceitação)', () => {
    const linhas = new Map(repositorio().ficheiros.map((f) => [f.ficheiro, f.linhas]));
    for (const nome of ['faturacao', 'contabilidade']) {
      expect((linhas.get(`src/server/services/financas/${nome}.service.ts`) ?? []).length).toBeLessThan(5);
    }
  });

  it('está ligado ao pnpm gates (gates.mjs)', () => {
    expect(readFileSync(join(ERP, 'scripts/gates.mjs'), 'utf8')).toMatch(/script: join\(__dirname, 'gate-casts\.mjs'\)/);
  });
});
