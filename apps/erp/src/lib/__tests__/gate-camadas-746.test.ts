/**
 * Oráculo do gate `scripts/gate-camadas.mjs` (#746, ARQ-05).
 *
 * Duas regras:
 *   CLIENTE    — nada em `src/app/(dashboard)/**` nem em `src/components/**` importa
 *                `src/server/db/client` (alias `@/`, caminho relativo, `import type`, `export … from`,
 *                `import('…')`, `import '…'`).
 *   TRANSACCAO — nada em `src/server/actions/**` abre `<cliente>.$transaction(` — seja `prisma`,
 *                `prismaBase`, `tx` ou outro nome. A tx abre-se no serviço.
 * Ficam de fora os testes (`__tests__/`, `*.test.*`, `*.spec.*`) e os comentários. Uma excepção
 * declarada que já não acontece (morta) falha.
 *
 * CAIXA PRETA: cada caso monta uma árvore temporária com a forma de `apps/erp/src/` e corre a
 * função pura `verificarCamadas(raiz, excecoes)`; o script corre também como processo (código de
 * saída, linhas BLOCKER) contra uma árvore e contra o repositório real.
 *
 * Escrito pelo VERIFICADOR distinto; quem escreve o gate não escreve isto.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ERP = fileURLToPath(new URL('../../../', import.meta.url));
const CAMINHO_GATE = join(ERP, 'scripts/gate-camadas.mjs');

type Violacao = { regra: 'CLIENTE' | 'TRANSACCAO'; ficheiro: string; linha: number; trecho: string };
type Resultado = { violacoes: Violacao[]; mortas: string[]; analisados: number };
type ModuloGate = {
  verificarCamadas: (raiz: string, excecoes?: Record<string, string>) => Resultado;
  EXCECOES: Record<string, string>;
};

let gate: ModuloGate;
beforeAll(async () => {
  gate = (await import(/* @vite-ignore */ CAMINHO_GATE)) as ModuloGate;
});

const criados: string[] = [];
afterAll(() => {
  for (const d of criados) rmSync(d, { recursive: true, force: true });
});

/** O cliente existe na árvore, para que caminhos relativos resolvam para um ficheiro real. */
const BASE: Record<string, string> = {
  'server/db/client.ts': 'export const prisma = {}; export const prismaBase = {};\n',
  'server/services/x/x.service.ts': "import { prisma } from '@/server/db/client';\nexport const s = prisma;\n",
};

/** Ficheiros relativos a `src/`. */
function arvore(ficheiros: Record<string, string>): string {
  const raiz = mkdtempSync(join(tmpdir(), 'gate-camadas-746-'));
  criados.push(raiz);
  for (const [rel, conteudo] of Object.entries({ ...BASE, ...ficheiros })) {
    const p = join(raiz, 'src', rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, conteudo);
  }
  return raiz;
}

const verificar = (ficheiros: Record<string, string>, excecoes: Record<string, string> = {}) =>
  gate.verificarCamadas(arvore(ficheiros), excecoes);

const PAGINA = 'app/(dashboard)/rh/page.tsx';
const COMPONENTE = 'components/onboarding/checklist.tsx';
const ACTION = 'server/actions/producao.actions.ts';

// ─── CLIENTE ────────────────────────────────────────────────────────────────────────────────

describe('CLIENTE — páginas do dashboard e componentes não importam o cliente Prisma', () => {
  const formas: Array<[string, (rel: string) => string]> = [
    ['import com alias', () => "import { prisma } from '@/server/db/client';\n"],
    ['import com alias e aspas duplas', () => 'import { prismaBase } from "@/server/db/client";\n'],
    ['import multi-linha', () => "import {\n  prisma,\n  prismaBase,\n} from '@/server/db/client';\n"],
    ['import type', () => "import type { prisma } from '@/server/db/client';\n"],
    ['import { type … }', () => "import { type prisma } from '@/server/db/client';\n"],
    ['namespace', () => "import * as db from '@/server/db/client';\n"],
    ['import de efeito', () => "import '@/server/db/client';\n"],
    ['re-export nomeado', () => "export { prisma } from '@/server/db/client';\n"],
    ['re-export *', () => "export * from '@/server/db/client';\n"],
    ['re-export type', () => "export type { prisma } from '@/server/db/client';\n"],
    ['import() dinâmico', () => "export async function f() { const m = await import('@/server/db/client'); return m; }\n"],
    ['com extensão', () => "import { prisma } from '@/server/db/client.ts';\n"],
  ];

  for (const [alvo, rel] of [
    ['(dashboard)', PAGINA],
    ['components', COMPONENTE],
  ] as const) {
    it.each(formas)(`${alvo}: %s → violação`, (_nome, corpo) => {
      const r = verificar({ [rel]: `// cabeçalho\n${corpo(rel)}` });
      expect(r.violacoes).toHaveLength(1);
      expect(r.violacoes[0]).toMatchObject({ regra: 'CLIENTE', ficheiro: `src/${rel}`, linha: 2 });
    });
  }

  it('import relativo que resolve para src/server/db/client → violação (página e componente)', () => {
    const r = verificar({
      'app/(dashboard)/rh/ferias/page.tsx': "import { prisma } from '../../../../server/db/client';\n",
      'components/a/b.tsx': "import { prisma } from '../../server/db/client';\n",
    });
    expect(r.violacoes.map((v) => [v.regra, v.ficheiro]).sort()).toEqual([
      ['CLIENTE', 'src/app/(dashboard)/rh/ferias/page.tsx'],
      ['CLIENTE', 'src/components/a/b.tsx'],
    ]);
  });

  it('ficheiros que não são page.tsx também contam (.ts em _lib, .tsx em _components)', () => {
    const r = verificar({
      'app/(dashboard)/rh/_lib/ler.ts': "import { prisma } from '@/server/db/client';\n",
      'app/(dashboard)/rh/_components/tabela.tsx': "import { prisma } from '@/server/db/client';\n",
    });
    expect(r.violacoes).toHaveLength(2);
  });

  it('serviços, tenant-extension e outros módulos de server/db não contam', () => {
    const r = verificar({
      [PAGINA]:
        "import { runWithTenantContext } from '@/server/db/tenant-extension';\n" +
        "import { paginate } from '@/server/db/paginate';\n" +
        "import { listar } from '@/server/services/x/x.service';\n" +
        "import { Prisma } from '@prisma/client';\n" +
        "import { client } from '@/lib/client';\n",
    });
    expect(r.violacoes).toEqual([]);
  });

  it('fora de (dashboard) e de components não é desta regra (ex.: app/api, app/(auth))', () => {
    const r = verificar({
      'app/api/x/route.ts': "import { prisma } from '@/server/db/client';\n",
      'app/(auth)/login/page.tsx': "import { prisma } from '@/server/db/client';\n",
    });
    expect(r.violacoes).toEqual([]);
  });

  it('testes ficam de fora: __tests__/, *.test.*, *.spec.*', () => {
    const r = verificar({
      'app/(dashboard)/__tests__/x.test.ts': "vi.mock('@/server/db/client', () => ({}));\nimport { prisma } from '@/server/db/client';\n",
      'app/(dashboard)/rh/page.test.tsx': "import { prisma } from '@/server/db/client';\n",
      'components/onboarding/__tests__/c.test.tsx': "import { prisma } from '@/server/db/client';\n",
      'components/x.spec.tsx': "import { prisma } from '@/server/db/client';\n",
    });
    expect(r.violacoes).toEqual([]);
  });

  it('comentários não contam (linha e bloco)', () => {
    const r = verificar({
      [PAGINA]:
        "// import { prisma } from '@/server/db/client';\n" +
        "/* antes: import { prisma } from '@/server/db/client';\n   import('@/server/db/client') */\n" +
        "/**\n * export * from '@/server/db/client';\n */\n" +
        'export default function P() { return null; }\n',
    });
    expect(r.violacoes).toEqual([]);
  });

  it('um comentário antes do import não o esconde, e a linha reportada é a do import', () => {
    const r = verificar({
      [PAGINA]: "/* bloco\n de três\n linhas */\nimport { prisma } from '@/server/db/client'; // agora\n",
    });
    expect(r.violacoes).toHaveLength(1);
    expect(r.violacoes[0].linha).toBe(4);
  });
});

// ─── TRANSACCAO ─────────────────────────────────────────────────────────────────────────────

describe('TRANSACCAO — actions não abrem $transaction', () => {
  it.each([
    ['prisma', 'prisma.$transaction((tx) => f(tx))'],
    ['prismaBase', 'prismaBase.$transaction((tx) => f(tx))'],
    ['tx aninhado', 'tx.$transaction(async (t) => f(t))'],
    ['forma de array', 'prismaBase.$transaction([a, b])'],
    ['com espaços', 'prismaBase . $transaction (async (tx) => f(tx))'],
    ['outro nome', 'db.$transaction(async (tx) => f(tx))'],
  ])('%s → violação', (_nome, chamada) => {
    const r = verificar({
      [ACTION]: `'use server';\nexport const a = createSafeAction({\n  handler: () => ${chamada},\n});\n`,
    });
    expect(r.violacoes).toHaveLength(1);
    expect(r.violacoes[0]).toMatchObject({ regra: 'TRANSACCAO', ficheiro: `src/${ACTION}`, linha: 3 });
  });

  it('subpastas de server/actions também contam', () => {
    const r = verificar({ 'server/actions/sub/x.actions.ts': 'export const f = () => prisma.$transaction(g);\n' });
    expect(r.violacoes.map((v) => v.regra)).toEqual(['TRANSACCAO']);
  });

  it('a action que chama a função do serviço que abre a tx passa', () => {
    const r = verificar({
      [ACTION]:
        "'use server';\nimport { OrdemProducaoService } from '@/server/services/x/x.service';\n" +
        'export const a = createSafeAction({ handler: (i, ctx) => OrdemProducaoService.criarEmTransaccao(i, ctx) });\n',
    });
    expect(r.violacoes).toEqual([]);
  });

  it('$transaction nos serviços não é desta regra', () => {
    const r = verificar({ 'server/services/x/y.service.ts': 'export const f = () => prismaBase.$transaction(g);\n' });
    expect(r.violacoes).toEqual([]);
  });

  it('testes e comentários das actions ficam de fora', () => {
    const r = verificar({
      'server/actions/__tests__/x.test.ts': 'prismaBase.$transaction(g);\n',
      'server/actions/x.actions.test.ts': 'prisma.$transaction(g);\n',
      [ACTION]: '// antes: prismaBase.$transaction((tx) => f(tx))\n/* prisma.$transaction(g) */\nexport const a = 1;\n',
    });
    expect(r.violacoes).toEqual([]);
  });
});

// ─── EXCECOES ───────────────────────────────────────────────────────────────────────────────

describe('EXCECOES', () => {
  it('uma excepção viva cala a violação e não é morta', () => {
    const r = verificar(
      { [PAGINA]: "import { prisma } from '@/server/db/client';\n" },
      { [`CLIENTE src/${PAGINA}`]: 'motivo' },
    );
    expect(r.violacoes).toEqual([]);
    expect(r.mortas).toEqual([]);
  });

  it('uma excepção que já não acontece é morta', () => {
    const r = verificar({ [PAGINA]: 'export default 1;\n' }, { [`CLIENTE src/${PAGINA}`]: 'motivo' });
    expect(r.violacoes).toEqual([]);
    expect(r.mortas).toEqual([`CLIENTE src/${PAGINA}`]);
  });

  it('a excepção é por regra: CLIENTE não cala TRANSACCAO no mesmo ficheiro', () => {
    const r = verificar(
      { [ACTION]: 'export const a = () => prismaBase.$transaction(g);\n' },
      { [`CLIENTE src/${ACTION}`]: 'motivo' },
    );
    expect(r.violacoes.map((v) => v.regra)).toEqual(['TRANSACCAO']);
    expect(r.mortas).toEqual([`CLIENTE src/${ACTION}`]);
  });

  it('as EXCECOES reais estão vazias', () => {
    expect(gate.EXCECOES).toEqual({});
  });
});

// ─── Processo ───────────────────────────────────────────────────────────────────────────────

describe('gate-camadas como processo', () => {
  function correr(args: string[]) {
    const r = spawnSync(process.execPath, [CAMINHO_GATE, ...args], { cwd: ERP, encoding: 'utf8' });
    const blockers = (r.stderr ?? '')
      .split('\n')
      .filter((l) => l.includes('BLOCKER'))
      .map((l) => l.trim());
    return { status: r.status, blockers, stdout: r.stdout, stderr: r.stderr };
  }

  it('o repositório real está verde (0 violações, 0 mortas)', () => {
    const r = correr([]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/OK \d+ ficheiros/);
    const v = gate.verificarCamadas(ERP);
    expect(v.violacoes).toEqual([]);
    expect(v.mortas).toEqual([]);
    expect(v.analisados).toBeGreaterThan(100);
  });

  it('árvore com violações das duas regras → 1, uma linha BLOCKER por violação com ficheiro:linha', () => {
    const raiz = arvore({
      [PAGINA]: "\nimport { prisma } from '@/server/db/client';\n",
      [ACTION]: 'export const a = () => prismaBase.$transaction(g);\n',
    });
    const r = correr([raiz]);
    expect(r.status).toBe(1);
    expect(r.blockers).toHaveLength(2);
    expect(r.blockers.some((l) => l.includes('[CLIENTE]') && l.includes(`src/${PAGINA}:2`))).toBe(true);
    expect(r.blockers.some((l) => l.includes('[TRANSACCAO]') && l.includes(`src/${ACTION}:1`))).toBe(true);
  });

  it('árvore limpa → 0', () => {
    const r = correr([arvore({ [PAGINA]: 'export default 1;\n' })]);
    expect(r.status).toBe(0);
  });

  it('está ligado ao pnpm gates (gates.mjs)', async () => {
    const { readFileSync } = await import('node:fs');
    const gates = readFileSync(join(ERP, 'scripts/gates.mjs'), 'utf8');
    expect(gates).toMatch(/gate-camadas\.mjs/);
  });
});
