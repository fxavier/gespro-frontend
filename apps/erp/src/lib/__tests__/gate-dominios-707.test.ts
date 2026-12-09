/**
 * Oráculo do gate `scripts/gate-dominios.mjs` (#707, ARQ-01; ADR-0024 §1): um ficheiro em
 * `src/server/services/<A>/` só importa de `src/server/services/<B>/` (B ≠ A) o `index.ts` do domínio,
 * um `*.interface.ts`, ou um dos quatro pontos de entrada dos contratos A e D — `inventario/stock.service`,
 * `financas/caixa.service`, `financas/faturacao.service`, `financas/contabilidade.service` —, presos ao
 * domínio dono.
 *
 * CAIXA PRETA: cada caso monta uma árvore temporária com a forma de `apps/erp/src/server/services/` e
 * corre a função pura `verificarFronteiraDominios(raiz, excecoes)` com `excecoes = {}` (ou as do caso),
 * e o script como processo (código de saída, linhas BLOCKER).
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
const CAMINHO_GATE = join(ERP, 'scripts/gate-dominios.mjs');

type Violacao = { ficheiro: string; linha: number; origem: string; destino: string; sentidoProibido?: true };
type Resultado = { violacoes: Violacao[]; mortas: string[]; proibidasNasExcecoes: string[]; analisados: number };
type ModuloGate = {
  verificarFronteiraDominios: (raiz: string, excecoes?: Record<string, string>) => Resultado;
  LISTA_BRANCA: string[];
  EXCECOES: Record<string, string>;
  SENTIDOS_PROIBIDOS: Record<string, string[]>;
};

let gate: ModuloGate;
beforeAll(async () => {
  gate = (await import(/* @vite-ignore */ CAMINHO_GATE)) as ModuloGate;
});

const criados: string[] = [];
afterAll(() => {
  for (const d of criados) rmSync(d, { recursive: true, force: true });
});

/** Ficheiros que existem em todas as árvores: dão corpo aos domínios de destino. */
const BASE: Record<string, string> = {
  'comercial/index.ts': 'export {};\n',
  'comercial/cliente.service.ts': 'export const c = 1;\n',
  'financas/index.ts': 'export {};\n',
  'financas/meio-pagamento.service.ts': 'export const resolverContaMeioPagamento = 1;\n',
  'financas/faturacao.service.ts': 'export const f = 1;\n',
  'financas/faturacao.service.interface.ts': 'export type F = 1;\n',
  'financas/caixa.service.ts': 'export const cx = 1;\n',
  'financas/contabilidade.service.ts': 'export const ct = 1;\n',
  'financas/stock.service.ts': 'export const falso = 1;\n',
  'inventario/stock.service.ts': 'export const s = 1;\n',
  'inventario/caixa.service.ts': 'export const falso = 1;\n',
  'inventario/sub/movimento.interface.ts': 'export type M = 1;\n',
  'compras/stock.service.ts': 'export const falso = 1;\n',
};

function arvore(ficheiros: Record<string, string>): string {
  const raiz = mkdtempSync(join(tmpdir(), 'gate-dominios-707-'));
  criados.push(raiz);
  for (const [rel, conteudo] of Object.entries({ ...BASE, ...ficheiros })) {
    const p = join(raiz, 'src/server/services', rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, conteudo);
  }
  return raiz;
}

/** Um único ficheiro `comercial/x.service.ts` com o corpo dado, sem excepções. */
function soX(corpo: string, excecoes: Record<string, string> = {}) {
  return gate.verificarFronteiraDominios(arvore({ 'comercial/x.service.ts': corpo }), excecoes);
}

const VIOLACAO_X = {
  ficheiro: 'src/server/services/comercial/x.service.ts',
  origem: 'comercial/x.service',
  destino: 'financas/meio-pagamento.service',
};

describe('gate-dominios (#707) — o que FALHA', () => {
  it.each([
    ['relativo', "import { resolverContaMeioPagamento } from '../financas/meio-pagamento.service';\n"],
    ['alias @/', "import { resolverContaMeioPagamento } from '@/server/services/financas/meio-pagamento.service';\n"],
    ['com extensão .ts', "import { a } from '../financas/meio-pagamento.service.ts';\n"],
    ['import type', "import type { X } from '../financas/meio-pagamento.service';\n"],
    ['import type por alias', "import type { X } from '@/server/services/financas/meio-pagamento.service';\n"],
    ['import { type X }', "import { type X } from '../financas/meio-pagamento.service';\n"],
    ['export { } from', "export { resolverContaMeioPagamento } from '../financas/meio-pagamento.service';\n"],
    ['export * from', "export * from '@/server/services/financas/meio-pagamento.service';\n"],
    ['export type { } from', "export type { X } from '../financas/meio-pagamento.service';\n"],
    ['import() dinâmico', "export async function f() { return import('../financas/meio-pagamento.service'); }\n"],
    ['import() de tipo', "type X = import('@/server/services/financas/meio-pagamento.service').Y;\n"],
    ['import só de efeito', "import '../financas/meio-pagamento.service';\n"],
    ['import multilinha', "import {\n  a,\n  b,\n} from '../financas/meio-pagamento.service';\n"],
  ])('%s → violação comercial/x.service → financas/meio-pagamento.service', (_nome, corpo) => {
    const r = soX(corpo);
    expect(r.mortas).toEqual([]);
    expect(r.violacoes.map(({ ficheiro, origem, destino }) => ({ ficheiro, origem, destino }))).toEqual([
      VIOLACAO_X,
    ]);
  });

  it('a linha reportada é a do import', () => {
    const r = soX("// cabeçalho\n\nimport { a } from './y';\nimport { b } from '../financas/meio-pagamento.service';\n");
    expect(r.violacoes).toHaveLength(1);
    expect(r.violacoes[0].linha).toBe(4);
  });

  it('a lista branca está presa ao domínio dono: o mesmo nome noutro domínio não conta', () => {
    const r = soX(
      [
        "import { a } from '../compras/stock.service';",
        "import { b } from '../financas/stock.service';",
        "import { c } from '@/server/services/inventario/caixa.service';",
        "import { d } from '../comercial/../financas/meio-pagamento.service';",
      ].join('\n') + '\n',
    );
    expect(r.violacoes.map((v) => v.destino).sort()).toEqual([
      'compras/stock.service',
      'financas/meio-pagamento.service',
      'financas/stock.service',
      'inventario/caixa.service',
    ]);
  });

  it('um service de outro domínio que não seja dos quatro falha mesmo sendo *.service', () => {
    const r = soX("import { c } from '@/server/services/financas/meio-pagamento.service';\n");
    expect(r.violacoes).toHaveLength(1);
  });

  it('subpasta do domínio de origem e caminho ../../ continuam vistos', () => {
    const r = gate.verificarFronteiraDominios(
      arvore({ 'comercial/pos/fecho.ts': "import { x } from '../../financas/meio-pagamento.service';\n" }),
      {},
    );
    expect(r.violacoes).toEqual([
      {
        ficheiro: 'src/server/services/comercial/pos/fecho.ts',
        linha: 1,
        origem: 'comercial/pos/fecho',
        destino: 'financas/meio-pagamento.service',
      },
    ]);
  });
});

describe('gate-dominios (#707) — o que PASSA', () => {
  it('a LISTA_BRANCA é exactamente a do ADR-0024 §1, cada uma no seu domínio dono', () => {
    expect([...gate.LISTA_BRANCA].sort()).toEqual([
      'financas/caixa.service',
      'financas/contabilidade.service',
      'financas/faturacao.service',
      'inventario/stock.service',
    ]);
  });

  it.each([
    ['index por alias (pasta)', "import { a } from '@/server/services/financas';\n"],
    ['index por alias (/index)', "import { a } from '@/server/services/financas/index';\n"],
    ['index relativo (pasta)', "import { a } from '../financas';\n"],
    ['index relativo (/index.ts)', "export * from '../financas/index.ts';\n"],
    ['*.interface.ts', "import type { F } from '../financas/faturacao.service.interface';\n"],
    ['*.interface em subpasta', "import type { M } from '@/server/services/inventario/sub/movimento.interface';\n"],
    ['lista branca: inventario/stock.service', "import { s } from '../inventario/stock.service';\n"],
    ['lista branca: financas/caixa.service', "import { cx } from '@/server/services/financas/caixa.service';\n"],
    ['lista branca: financas/faturacao.service', "import { f } from '../financas/faturacao.service';\n"],
    [
      'lista branca: financas/contabilidade.service',
      "import type { ct } from '@/server/services/financas/contabilidade.service';\n",
    ],
    ['mesmo domínio relativo', "import { c } from './cliente.service';\n"],
    ['mesmo domínio por alias', "import { c } from '@/server/services/comercial/cliente.service';\n"],
    ['fora de services', "import { e } from '@/lib/errors';\nimport { p } from '@/server/db/client';\n"],
    ['services/types.ts (não é domínio)', "import type { Ctx } from '../types';\n"],
    ['pacote', "import { z } from 'zod';\n"],
  ])('%s → 0 violações', (_nome, corpo) => {
    const r = soX(corpo);
    expect(r.violacoes).toEqual([]);
    expect(r.mortas).toEqual([]);
  });

  it('ficheiros em __tests__ e *.test.ts não contam', () => {
    const imp = "import { x } from '@/server/services/financas/meio-pagamento.service';\n";
    const r = gate.verificarFronteiraDominios(
      arvore({
        'comercial/__tests__/x.test.ts': imp,
        'comercial/__tests__/helper.ts': imp,
        'comercial/y.service.test.ts': imp,
        '__tests__/z.ts': imp,
      }),
      {},
    );
    expect(r.violacoes).toEqual([]);
  });
});

describe('gate-dominios (#707) — EXCECOES', () => {
  const CHAVE = 'comercial/x.service → financas/meio-pagamento.service';

  it('excepção declarada e presente → passa', () => {
    const r = soX("import { a } from '../financas/meio-pagamento.service';\n", { [CHAVE]: 'motivo' });
    expect(r.violacoes).toEqual([]);
    expect(r.mortas).toEqual([]);
  });

  it('a excepção cobre só o par exacto: outro destino do mesmo ficheiro continua a falhar', () => {
    const r = soX(
      "import { a } from '../financas/meio-pagamento.service';\nimport { c } from '../compras/stock.service';\n",
      { [CHAVE]: 'motivo' },
    );
    expect(r.violacoes.map((v) => v.destino)).toEqual(['compras/stock.service']);
  });

  it('excepção declarada mas ausente (lista morta) → mortas', () => {
    const r = soX("import { a } from './cliente.service';\n", { [CHAVE]: 'motivo' });
    expect(r.violacoes).toEqual([]);
    expect(r.mortas).toEqual([CHAVE]);
  });
});

describe('gate-dominios (#744) — SENTIDOS_PROIBIDOS: finanças não conhece o comercial', () => {
  const COMERCIAL = {
    'comercial/sessao-pos.interface.ts': 'export type S = 1;\n',
    'comercial/sub/historico.interface.ts': 'export type H = 1;\n',
  };
  function soF(corpo: string, excecoes: Record<string, string> = {}) {
    return gate.verificarFronteiraDominios(arvore({ ...COMERCIAL, 'financas/x.service.ts': corpo }), excecoes);
  }

  it('o sentido declarado é exactamente financas → comercial', () => {
    expect(gate.SENTIDOS_PROIBIDOS).toEqual({ financas: ['comercial'] });
  });

  it.each([
    ['index por alias (pasta)', "import { a } from '@/server/services/comercial';\n", 'comercial'],
    ['index por alias (/index)', "import { a } from '@/server/services/comercial/index';\n", 'comercial/index'],
    ['index relativo', "export * from '../comercial';\n", 'comercial'],
    ['*.interface', "import type { S } from '../comercial/sessao-pos.interface';\n", 'comercial/sessao-pos.interface'],
    [
      '*.interface em subpasta, por alias',
      "import type { H } from '@/server/services/comercial/sub/historico.interface';\n",
      'comercial/sub/historico.interface',
    ],
    ['service interno', "import { c } from '../comercial/cliente.service';\n", 'comercial/cliente.service'],
    ['import() de tipo', "type X = import('../comercial/sessao-pos.interface').S;\n", 'comercial/sessao-pos.interface'],
    ['import só de efeito', "import '@/server/services/comercial';\n", 'comercial'],
  ])('%s → violação com sentidoProibido', (_nome, corpo, destino) => {
    const r = soF(corpo);
    expect(r.violacoes).toEqual([
      { ficheiro: 'src/server/services/financas/x.service.ts', linha: 1, origem: 'financas/x.service', destino, sentidoProibido: true },
    ]);
    expect(r.mortas).toEqual([]);
    expect(r.proibidasNasExcecoes).toEqual([]);
  });

  it('nem a LISTA_BRANCA abre um sentido proibido (o sentido é verificado antes do contrato)', () => {
    // Não há entrada de comercial na LISTA_BRANCA; prova-se a ordem com um sentido proibido cujo
    // destino É lista branca. A função lê SENTIDOS_PROIBIDOS na chamada; repõe-se no fim.
    const antes = { ...gate.SENTIDOS_PROIBIDOS };
    gate.SENTIDOS_PROIBIDOS.comercial = ['inventario'];
    try {
      const r = soX("import { s } from '../inventario/stock.service';\nimport { ok } from '../financas/caixa.service';\n");
      expect(r.violacoes.map((v) => [v.destino, v.sentidoProibido])).toEqual([['inventario/stock.service', true]]);
    } finally {
      for (const k of Object.keys(gate.SENTIDOS_PROIBIDOS)) delete gate.SENTIDOS_PROIBIDOS[k];
      Object.assign(gate.SENTIDOS_PROIBIDOS, antes);
    }
  });

  it('uma excepção nesse sentido não desculpa o import e falha por si', () => {
    const CHAVE = 'financas/x.service → comercial/cliente.service';
    const r = soF("import { c } from '../comercial/cliente.service';\n", { [CHAVE]: 'motivo' });
    expect(r.violacoes.map((v) => v.destino)).toEqual(['comercial/cliente.service']);
    expect(r.proibidasNasExcecoes).toEqual([CHAVE]);
    expect(r.mortas).toEqual([]);
  });

  it('uma excepção nesse sentido falha mesmo sem o import existir (e não é dada como morta)', () => {
    const CHAVE = 'financas/caixa.service → comercial/sessao-pos-caixa';
    const r = soF("import { ok } from './faturacao.service';\n", { [CHAVE]: 'motivo' });
    expect(r.violacoes).toEqual([]);
    expect(r.proibidasNasExcecoes).toEqual([CHAVE]);
    expect(r.mortas).toEqual([]);
  });

  it('as EXCECOES reais não têm nenhuma entrada financas → comercial', () => {
    expect(Object.keys(gate.EXCECOES).filter((k) => /^financas\/.* → comercial\//.test(k))).toEqual([]);
    expect(gate.verificarFronteiraDominios(ERP).proibidasNasExcecoes).toEqual([]);
  });

  it.each([
    ['index de finanças', "import { a } from '@/server/services/financas';\n"],
    ['*.interface de finanças', "import type { F } from '../financas/faturacao.service.interface';\n"],
    ['lista branca: caixa.service', "import { cx } from '../financas/caixa.service';\n"],
    ['lista branca: faturacao.service', "import { f } from '@/server/services/financas/faturacao.service';\n"],
  ])('o sentido inverso comercial → financas continua aberto pelo contrato: %s', (_nome, corpo) => {
    const r = soX(corpo);
    expect(r.violacoes).toEqual([]);
    expect(r.proibidasNasExcecoes).toEqual([]);
  });

  it('o sentido inverso NÃO fica aberto para internos: comercial → financas/meio-pagamento continua a falhar sem sentidoProibido', () => {
    const r = soX("import { a } from '../financas/meio-pagamento.service';\n");
    expect(r.violacoes).toHaveLength(1);
    expect(r.violacoes[0].sentidoProibido).toBeUndefined();
  });
});

describe('gate-dominios (#707) — processo', () => {
  function correr(args: string[], env: Record<string, string> = {}) {
    const r = spawnSync(process.execPath, [CAMINHO_GATE, ...args], {
      cwd: ERP,
      encoding: 'utf8',
      env: { ...process.env, ...env },
    });
    const blockers = (r.stderr ?? '')
      .split('\n')
      .filter((l) => l.includes('BLOCKER'))
      .map((l) => l.trim());
    return { status: r.status, blockers, stdout: r.stdout, stderr: r.stderr };
  }

  it('o repositório real está verde', () => {
    const r = correr([]);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/OK \d+ ficheiros/);
  });

  it('as EXCECOES reais estão todas vivas no repositório real', () => {
    const r = gate.verificarFronteiraDominios(ERP);
    expect(r.violacoes).toEqual([]);
    expect(r.mortas).toEqual([]);
    expect(Object.keys(gate.EXCECOES)).toHaveLength(8);
  });

  it('violação numa árvore (raiz por argv) → 1 com BLOCKER ficheiro:linha', () => {
    const raiz = arvore({ 'comercial/x.service.ts': "import { a } from '../financas/meio-pagamento.service';\n" });
    const r = correr([raiz]);
    expect(r.status).toBe(1);
    expect(r.blockers).toContain(
      'BLOCKER src/server/services/comercial/x.service.ts:1  →  importa financas/meio-pagamento.service (domínio financas)',
    );
  });

  it('sentido proibido numa árvore → 1 com BLOCKER que diz «sentido proibido» (mesmo pelo index)', () => {
    const raiz = arvore({ 'financas/caixa.service.ts': "import { x } from '@/server/services/comercial';\n" });
    const r = correr([raiz]);
    expect(r.status).toBe(1);
    expect(r.blockers).toContain(
      'BLOCKER src/server/services/financas/caixa.service.ts:1  →  importa comercial (sentido proibido financas → comercial, sem excepção possível)',
    );
  });

  it('raiz por GATE_DOMINIOS_ROOT: as EXCECOES reais ficam mortas numa árvore que não as tem → 1', () => {
    const raiz = arvore({ 'comercial/x.service.ts': "import { c } from './cliente.service';\n" });
    const r = correr([], { GATE_DOMINIOS_ROOT: raiz });
    expect(r.status).toBe(1);
    expect(r.blockers.filter((l) => l.includes('excepção morta'))).toHaveLength(8);
  });
});
