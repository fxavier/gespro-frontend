/**
 * Oráculo do gate `scripts/gate-modulos.mjs` (ADR-0051, «Consequências»; spec 26, Req 9.1).
 *
 * O gate é testado como CAIXA PRETA: cada caso monta uma árvore mínima com a forma de
 * `apps/erp/` num directório temporário, corre o gate com esse `cwd` e afirma o código de
 * saída e os códigos de violação. Cada violação é uma linha que começa por `[CODIGO]`.
 *
 * Nada de fixtures versionadas: a árvore base vive neste ficheiro, e cada caso só escreve a
 * diferença. Quem escreve este oráculo não escreve o gate (doutrina: verificador distinto).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const CAMINHO_GATE = fileURLToPath(new URL('../../../scripts/gate-modulos.mjs', import.meta.url));

// ---------------------------------------------------------------------------
// Árvore base — válida: o gate tem de sair com 0 sobre ela.
// ---------------------------------------------------------------------------

interface ModuloDeTeste {
  codigo: string;
  nome: string;
  nucleo: boolean;
  dependeDe: string[];
  prefixosPermissao: string[];
  prefixosRota: string[];
  preCondicoesDesligar?: string[];
  accoesDeEncerramento?: string[];
}

type Catalogo = Record<string, ModuloDeTeste>;

function catalogoBase(): Catalogo {
  return {
    NUCLEO: {
      codigo: 'NUCLEO',
      nome: 'Núcleo',
      nucleo: true,
      dependeDe: [],
      prefixosPermissao: ['core_tenancy', 'financas'],
      prefixosRota: ['/contabilidade'],
    },
    CAIXA: {
      codigo: 'CAIXA',
      nome: 'Caixa',
      nucleo: false,
      dependeDe: [],
      // 'financas:caixa' vence 'financas' (prefixo mais comprido).
      prefixosPermissao: ['caixa', 'financas:caixa'],
      prefixosRota: ['/caixa'],
      preCondicoesDesligar: ['SESSAO_CAIXA_ABERTA'],
      accoesDeEncerramento: ['fecharSessaoCaixa'],
    },
    VENDAS_POS: {
      codigo: 'VENDAS_POS',
      nome: 'Vendas e POS',
      nucleo: false,
      dependeDe: ['CAIXA'],
      prefixosPermissao: ['vendas'],
      prefixosRota: ['/vendas'],
    },
  };
}

function ficheiroCatalogo(catalogo: Catalogo): string {
  // Só sintaxe apagável (tipos), como o `src/lib/modulos.ts` real; nenhum import de runtime.
  return `export type CodigoModulo = ${Object.keys(catalogo)
    .map((c) => `'${c}'`)
    .join(' | ')};

export interface DefinicaoModulo {
  codigo: CodigoModulo;
  nome: string;
  nucleo: boolean;
  dependeDe: readonly CodigoModulo[];
  prefixosPermissao: readonly string[];
  prefixosRota: readonly string[];
  preCondicoesDesligar?: readonly string[];
  accoesDeEncerramento?: readonly string[];
}

export const MODULOS: Readonly<Record<CodigoModulo, DefinicaoModulo>> = ${JSON.stringify(catalogo, null, 2)};

export function moduloDaPermissao(code: string): CodigoModulo | null {
  return code ? null : null;
}
`;
}

const PERMISSOES_BASE = [
  'core_tenancy:configurar',
  'financas:ver',
  'financas:caixa:operar',
  'caixa:fecho',
  'vendas:ver',
  'vendas:cancelar',
];

function ficheiroRbac(codigos: string[]): string {
  return `import type { PrismaClient } from '@prisma/client';

export const PERMISSIONS: { code: string; descricao: string }[] = [
${codigos.map((c) => `  { code: '${c}', descricao: 'Permissão ${c}' },`).join('\n')}
];

export async function seedRbac(prisma: PrismaClient, tenantId: string) {
  return { prisma, tenantId };
}
`;
}

const ROTAS_BASE: Record<string, string> = {
  '/contabilidade': 'financas:ver',
  '/caixa': 'caixa:fecho',
  '/vendas': 'vendas:ver',
  '/vendas/encomendas': 'vendas:ver',
};

function ficheiroRotas(rotas: Record<string, string>): string {
  return `/** Prefixo de rota → permissão de consulta. */
export const PERMISSAO_POR_ROTA: Record<string, string> = ${JSON.stringify(rotas, null, 2)};

export const ROTAS_PUBLICAS: readonly string[] = ['/dashboard'];

export function permissaoDaRota(caminho: string): string | null {
  return PERMISSAO_POR_ROTA[caminho] ?? null;
}
`;
}

function ficheiroCron(declaracao: string | null): string {
  return `import { NextResponse } from 'next/server';
import { withCron } from '@/lib/api/with-cron';

export const runtime = 'nodejs';
${declaracao ?? ''}

export const GET = withCron(async () => NextResponse.json({ ok: true }));
`;
}

const ACTIONS_CAIXA = `'use server';
import { z } from 'zod';
import { createSafeAction } from '@/server/safe-action';

export const fecharSessaoCaixa = createSafeAction({
  permission: 'caixa:fecho',
  encerramento: true,
  schema: z.object({ id: z.string() }),
  revalidate: { paths: ['/caixa'] },
  handler: async () => null,
});
`;

const ACTIONS_VENDAS = `'use server';
import { z } from 'zod';
import { createSafeAction } from '@/server/safe-action';

export const cancelarVenda = createSafeAction({
  permission: 'vendas:cancelar',
  schema: z.object({ id: z.string() }),
  revalidate: { paths: ['/vendas'] },
  handler: async () => null,
});

// Sem permissão, mas declara o módulo — é válido.
export const obterResumoVendas = createSafeAction({
  modulo: 'VENDAS_POS',
  schema: z.object({}),
  permiteEmLeitura: true,
  handler: async () => null,
});
`;

/** `cancelarVenda` com a bandeira — para os casos que a declaram em `accoesDeEncerramento`. */
const ACTIONS_VENDAS_COM_ENCERRAMENTO = ACTIONS_VENDAS.replace(
  "permission: 'vendas:cancelar',",
  "permission: 'vendas:cancelar',\n  encerramento: true,",
);

const ACTIONS_PLATAFORMA = `'use server';
import { z } from 'zod';
import { createSafeAction } from '@/server/safe-action';

// De plataforma: não tem permissão de tenant nem módulo — é válido.
export const listarTenants = createSafeAction({
  plataforma: true,
  schema: z.object({}),
  handler: async () => null,
});
`;

function ficheiroPreCondicoes(chaves: string[], comTipo = false): string {
  const cabecalho = comTipo
    ? 'export const PRE_CONDICOES_DESLIGAR: Partial<Record<CodigoModulo, PreCondicao>> = {'
    : 'export const PRE_CONDICOES_DESLIGAR = {';
  return `import 'server-only';
import type { CodigoModulo } from '@/lib/modulos';

type PreCondicao = (tx: unknown, tenantId: string) => Promise<string | null>;

${cabecalho}
${chaves.map((c) => `  ${c}: async (_tx: unknown, _tenantId: string) => null,`).join('\n')}
};
`;
}

const LEITURA_SESSAO = `export function permissoesEfectivas(session: { user: { permissions: string[] } }) {
  return new Set(session.user.permissions);
}
`;

function arvoreBase(): Record<string, string> {
  return {
    'src/lib/modulos.ts': ficheiroCatalogo(catalogoBase()),
    'prisma/seed/rbac.ts': ficheiroRbac(PERMISSOES_BASE),
    'src/lib/permissoes-rotas.ts': ficheiroRotas(ROTAS_BASE),
    'src/app/api/cron/abrir-exercicio/route.ts': ficheiroCron("export const MODULO = 'NUCLEO';"),
    'src/app/api/cron/fecho-caixa/route.ts': ficheiroCron("export const MODULO = 'CAIXA';"),
    // Um directório de testes ao lado dos crons, como no repositório: não é cron.
    'src/app/api/cron/__tests__/abrir-exercicio.test.ts': "import { it } from 'vitest';\nit('x', () => {});\n",
    'src/server/actions/caixa.actions.ts': ACTIONS_CAIXA,
    'src/server/actions/vendas.actions.ts': ACTIONS_VENDAS,
    'src/server/actions/plataforma.actions.ts': ACTIONS_PLATAFORMA,
    'src/server/services/plataforma/modulos.service.ts': ficheiroPreCondicoes(['CAIXA']),
    // A excepção legítima à leitura directa da sessão.
    'src/server/modulos/permissoes-efectivas.ts': LEITURA_SESSAO,
    'src/app/(dashboard)/vendas/page.tsx':
      'export default function Pagina() {\n  return null;\n}\n',
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const dirsCriados: string[] = [];

afterAll(() => {
  for (const d of dirsCriados) rmSync(d, { recursive: true, force: true });
});

/** Monta a árvore base com as alterações (`null` apaga o ficheiro) e devolve a raiz. */
function montarArvore(alteracoes: Record<string, string | null> = {}): string {
  const raiz = mkdtempSync(join(tmpdir(), 'gate-modulos-'));
  dirsCriados.push(raiz);
  const ficheiros: Record<string, string | null> = { ...arvoreBase(), ...alteracoes };
  for (const [rel, conteudo] of Object.entries(ficheiros)) {
    if (conteudo === null) continue;
    const abs = join(raiz, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, conteudo, 'utf8');
  }
  return raiz;
}

/** Catálogo base com alterações por módulo (substituição superficial dos campos). */
function catalogoCom(alterar: (c: Catalogo) => void): string {
  const c = catalogoBase();
  alterar(c);
  return ficheiroCatalogo(c);
}

interface ResultadoGate {
  status: number | null;
  linhas: string[];
  saida: string;
}

function correrGate(cwd: string): ResultadoGate {
  const r = spawnSync(process.execPath, [CAMINHO_GATE], { cwd, encoding: 'utf8' });
  const saida = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  return { status: r.status, linhas: saida.split('\n').map((l) => l.trim()), saida };
}

/** Linhas de violação com um dado código (a linha COMEÇA por `[CODIGO]`). */
function violacoes(r: ResultadoGate, codigo: string): string[] {
  return r.linhas.filter((l) => l.startsWith(`[${codigo}]`));
}

function codigosVistos(r: ResultadoGate): string[] {
  return [...new Set(r.linhas.map((l) => /^\[([A-Z_]+)\]/.exec(l)?.[1]).filter(Boolean) as string[])];
}

function esperarSoViolacao(r: ResultadoGate, codigo: string, contendo?: string) {
  expect(r.status, r.saida).toBe(1);
  const v = violacoes(r, codigo);
  expect(v.length, r.saida).toBeGreaterThan(0);
  if (contendo) expect(v.some((l) => l.includes(contendo)), r.saida).toBe(true);
  // A árvore base é válida: a única alteração do caso só pode produzir este código.
  expect(codigosVistos(r), r.saida).toEqual([codigo]);
}

/** Exactamente estes códigos (e nenhum outro), com saída 1. */
function esperarViolacoes(r: ResultadoGate, codigos: string[]) {
  expect(r.status, r.saida).toBe(1);
  expect([...codigosVistos(r)].sort(), r.saida).toEqual([...codigos].sort());
}

function esperarLimpo(r: ResultadoGate) {
  expect(codigosVistos(r), r.saida).toEqual([]);
  expect(r.status, r.saida).toBe(0);
}

// ---------------------------------------------------------------------------
// Casos
// ---------------------------------------------------------------------------

describe('gate-modulos (ADR-0051, Req 9.1)', () => {
  it('o gate existe em scripts/gate-modulos.mjs', () => {
    expect(existsSync(CAMINHO_GATE), CAMINHO_GATE).toBe(true);
  });

  describe('árvore válida', () => {
    it('sai com 0 e sem linhas de violação', () => {
      esperarLimpo(correrGate(montarArvore()));
    });

    it('aceita PRE_CONDICOES_DESLIGAR com anotação de tipo (forma do design §3)', () => {
      const raiz = montarArvore({
        'src/server/services/plataforma/modulos.service.ts': ficheiroPreCondicoes(['CAIXA'], true),
      });
      esperarLimpo(correrGate(raiz));
    });
  });

  describe('permissões', () => {
    it('permissão que nenhum módulo reclama → PERMISSAO_SEM_MODULO', () => {
      const raiz = montarArvore({
        'prisma/seed/rbac.ts': ficheiroRbac([...PERMISSOES_BASE, 'relatorios:ver']),
      });
      esperarSoViolacao(correrGate(raiz), 'PERMISSAO_SEM_MODULO', 'relatorios:ver');
    });

    it('o prefixo casa por segmento: «financasx:ver» não pertence a «financas»', () => {
      const raiz = montarArvore({
        'prisma/seed/rbac.ts': ficheiroRbac([...PERMISSOES_BASE, 'financasx:ver']),
      });
      esperarSoViolacao(correrGate(raiz), 'PERMISSAO_SEM_MODULO', 'financasx:ver');
    });

    it('dois módulos com o mesmo prefixo exacto → PERMISSAO_EM_DOIS_MODULOS', () => {
      const raiz = montarArvore({
        'src/lib/modulos.ts': catalogoCom((c) => {
          c.CAIXA.prefixosPermissao = ['caixa', 'financas:caixa', 'vendas'];
        }),
      });
      esperarSoViolacao(correrGate(raiz), 'PERMISSAO_EM_DOIS_MODULOS', 'vendas');
    });
  });

  describe('rotas', () => {
    it('rota do mapa que nenhum módulo reclama → ROTA_SEM_MODULO', () => {
      const raiz = montarArvore({
        'src/lib/permissoes-rotas.ts': ficheiroRotas({ ...ROTAS_BASE, '/rh': 'vendas:ver' }),
      });
      esperarSoViolacao(correrGate(raiz), 'ROTA_SEM_MODULO', '/rh');
    });

    it('o prefixo de rota casa por segmento: «/vendasx» não pertence a «/vendas»', () => {
      const raiz = montarArvore({
        'src/lib/permissoes-rotas.ts': ficheiroRotas({ ...ROTAS_BASE, '/vendasx': 'vendas:ver' }),
      });
      esperarSoViolacao(correrGate(raiz), 'ROTA_SEM_MODULO', '/vendasx');
    });
  });

  describe('crons', () => {
    it('cron sem `export const MODULO` → CRON_SEM_MODULO', () => {
      const raiz = montarArvore({
        'src/app/api/cron/transporte-alertas/route.ts': ficheiroCron(null),
      });
      esperarSoViolacao(correrGate(raiz), 'CRON_SEM_MODULO', 'transporte-alertas');
    });

    it('cron com um código que não está no catálogo → CRON_SEM_MODULO', () => {
      const raiz = montarArvore({
        'src/app/api/cron/transporte-alertas/route.ts': ficheiroCron("export const MODULO = 'TRANSPORTE';"),
      });
      esperarSoViolacao(correrGate(raiz), 'CRON_SEM_MODULO', 'transporte-alertas');
    });
  });

  describe('leitura directa da sessão', () => {
    it('`session.user.permissions` num page.tsx → LEITURA_DIRECTA_SESSAO', () => {
      const raiz = montarArvore({
        'src/app/(dashboard)/rh/ferias/page.tsx': `export default async function Pagina({ session }: { session: { user: { permissions: string[] } } }) {
  const permissoes = session.user.permissions ?? [];
  return permissoes.length;
}
`,
      });
      esperarSoViolacao(correrGate(raiz), 'LEITURA_DIRECTA_SESSAO', 'rh/ferias/page.tsx');
    });

    it('`user.permissions` num componente .tsx → LEITURA_DIRECTA_SESSAO', () => {
      const raiz = montarArvore({
        'src/components/layout/menu.tsx': `export function Menu({ user }: { user: { permissions: string[] } }) {
  return user.permissions.length;
}
`,
      });
      esperarSoViolacao(correrGate(raiz), 'LEITURA_DIRECTA_SESSAO', 'menu.tsx');
    });

    it('a mesma leitura em __tests__/ ou num *.test.ts(x) NÃO conta', () => {
      const raiz = montarArvore({
        'src/app/(dashboard)/rh/__tests__/ferias.test.ts': LEITURA_SESSAO,
        'src/components/layout/menu.test.tsx': LEITURA_SESSAO,
        'src/server/qualquer.test.ts': LEITURA_SESSAO,
      });
      esperarLimpo(correrGate(raiz));
    });

    it('a mesma leitura em src/lib/auth.ts NÃO conta', () => {
      const raiz = montarArvore({ 'src/lib/auth.ts': LEITURA_SESSAO });
      esperarLimpo(correrGate(raiz));
    });

    // Nó 1.6: a excepção passa a ser o DIRECTÓRIO src/server/modulos/ (qualquer ficheiro sob ele),
    // não uma lista de ficheiros — o helper `permissoes-do-pedido.ts` lê a sessão para a intersectar.
    it('a mesma leitura em src/server/modulos/permissoes-do-pedido.ts NÃO conta (excepção por directório)', () => {
      const raiz = montarArvore({ 'src/server/modulos/permissoes-do-pedido.ts': LEITURA_SESSAO });
      esperarLimpo(correrGate(raiz));
    });

    it('a mesma leitura num subdirectório de src/server/modulos/ NÃO conta', () => {
      const raiz = montarArvore({ 'src/server/modulos/sessao/ler.ts': LEITURA_SESSAO });
      esperarLimpo(correrGate(raiz));
    });

    it('src/server/modulos-outro/x.ts → LEITURA_DIRECTA_SESSAO (prefixo por directório, não por string)', () => {
      const raiz = montarArvore({ 'src/server/modulos-outro/x.ts': LEITURA_SESSAO });
      esperarSoViolacao(correrGate(raiz), 'LEITURA_DIRECTA_SESSAO', 'modulos-outro');
    });

    it('src/server/modulos.ts (irmão do directório) → LEITURA_DIRECTA_SESSAO', () => {
      const raiz = montarArvore({ 'src/server/modulos.ts': LEITURA_SESSAO });
      esperarSoViolacao(correrGate(raiz), 'LEITURA_DIRECTA_SESSAO', 'modulos.ts');
    });
  });

  describe('actions', () => {
    it('action de tenant sem `permission` nem `modulo` → ACTION_SEM_PERMISSAO_NEM_MODULO', () => {
      const raiz = montarArvore({
        'src/server/actions/rh.actions.ts': `'use server';
import { z } from 'zod';
import { createSafeAction } from '@/server/safe-action';

export const obterResumoRh = createSafeAction({
  schema: z.object({}),
  permiteEmLeitura: true,
  handler: async () => null,
});
`,
      });
      esperarSoViolacao(correrGate(raiz), 'ACTION_SEM_PERMISSAO_NEM_MODULO', 'obterResumoRh');
    });

    it('action com `modulo` que não está no catálogo → ACTION_SEM_PERMISSAO_NEM_MODULO', () => {
      const raiz = montarArvore({
        'src/server/actions/rh.actions.ts': `'use server';
import { z } from 'zod';
import { createSafeAction } from '@/server/safe-action';

export const obterResumoRh = createSafeAction({
  modulo: 'XPTO',
  schema: z.object({}),
  permiteEmLeitura: true,
  handler: async () => null,
});
`,
      });
      esperarSoViolacao(correrGate(raiz), 'ACTION_SEM_PERMISSAO_NEM_MODULO', 'obterResumoRh');
    });

    it('action de plataforma (`plataforma: true`) sem permissão nem módulo NÃO conta', () => {
      const raiz = montarArvore({
        'src/server/actions/tenants.actions.ts': `'use server';
import { z } from 'zod';
import { createSafeAction } from '@/server/safe-action';

export const desactivarTenant = createSafeAction({
  plataforma: true,
  schema: z.object({ tenantId: z.string() }),
  revalidate: { paths: ['/plataforma/tenants'] },
  handler: async () => null,
});
`,
      });
      esperarLimpo(correrGate(raiz));
    });
  });

  describe('pré-condições e encerramento', () => {
    it('pré-condição sem acção de encerramento → PRECONDICAO_SEM_ENCERRAMENTO', () => {
      const raiz = montarArvore({
        'src/lib/modulos.ts': catalogoCom((c) => {
          c.CAIXA.accoesDeEncerramento = [];
        }),
      });
      // `fecharSessaoCaixa` continua com a bandeira e saiu do catálogo: é violação própria (it. 5).
      const r = correrGate(raiz);
      esperarViolacoes(r, ['BANDEIRA_ENCERRAMENTO_SEM_CATALOGO', 'PRECONDICAO_SEM_ENCERRAMENTO']);
      expect(violacoes(r, 'PRECONDICAO_SEM_ENCERRAMENTO').some((l) => l.includes('CAIXA')), r.saida).toBe(true);
      expect(
        violacoes(r, 'BANDEIRA_ENCERRAMENTO_SEM_CATALOGO').some((l) => l.includes('fecharSessaoCaixa')),
        r.saida,
      ).toBe(true);
    });

    it('acção de encerramento sem pré-condição → PRECONDICAO_SEM_ENCERRAMENTO', () => {
      const raiz = montarArvore({
        'src/lib/modulos.ts': catalogoCom((c) => {
          c.VENDAS_POS.accoesDeEncerramento = ['cancelarVenda'];
        }),
        'src/server/actions/vendas.actions.ts': ACTIONS_VENDAS_COM_ENCERRAMENTO,
      });
      esperarSoViolacao(correrGate(raiz), 'PRECONDICAO_SEM_ENCERRAMENTO', 'VENDAS_POS');
    });

    it('acção de encerramento que não existe → ENCERRAMENTO_INEXISTENTE', () => {
      const raiz = montarArvore({
        'src/lib/modulos.ts': catalogoCom((c) => {
          c.CAIXA.accoesDeEncerramento = ['fecharSessaoCaixa', 'cancelarSessaoCaixa'];
        }),
      });
      esperarSoViolacao(correrGate(raiz), 'ENCERRAMENTO_INEXISTENTE', 'cancelarSessaoCaixa');
    });

    it('nome exportado, mas não como createSafeAction → ENCERRAMENTO_INEXISTENTE', () => {
      const raiz = montarArvore({
        'src/lib/modulos.ts': catalogoCom((c) => {
          c.CAIXA.accoesDeEncerramento = ['fecharSessaoCaixa', 'cancelarSessaoCaixa'];
        }),
        'src/server/actions/caixa-extra.actions.ts': `'use server';
export async function cancelarSessaoCaixa() {
  return null;
}
`,
      });
      esperarSoViolacao(correrGate(raiz), 'ENCERRAMENTO_INEXISTENTE', 'cancelarSessaoCaixa');
    });

    it('modulos.service sem PRE_CONDICOES_DESLIGAR → uma PRECONDICAO_SEM_FUNCAO por módulo com pré-condição', () => {
      const raiz = montarArvore({
        'src/lib/modulos.ts': catalogoCom((c) => {
          c.VENDAS_POS.preCondicoesDesligar = ['RESERVAS_STOCK_ACTIVAS'];
          c.VENDAS_POS.accoesDeEncerramento = ['cancelarVenda'];
        }),
        'src/server/actions/vendas.actions.ts': ACTIONS_VENDAS_COM_ENCERRAMENTO,
        'src/server/services/plataforma/modulos.service.ts': null,
      });
      const r = correrGate(raiz);
      esperarSoViolacao(r, 'PRECONDICAO_SEM_FUNCAO');
      const v = violacoes(r, 'PRECONDICAO_SEM_FUNCAO');
      expect(v, r.saida).toHaveLength(2);
      expect(v.some((l) => l.includes('CAIXA')), r.saida).toBe(true);
      expect(v.some((l) => l.includes('VENDAS_POS')), r.saida).toBe(true);
    });

    it('PRE_CONDICOES_DESLIGAR com uma chave a mais → PRECONDICAO_SEM_FUNCAO', () => {
      const raiz = montarArvore({
        'src/server/services/plataforma/modulos.service.ts': ficheiroPreCondicoes(['CAIXA', 'VENDAS_POS']),
      });
      esperarSoViolacao(correrGate(raiz), 'PRECONDICAO_SEM_FUNCAO', 'VENDAS_POS');
    });

    it('PRE_CONDICOES_DESLIGAR com uma chave em falta → PRECONDICAO_SEM_FUNCAO', () => {
      const raiz = montarArvore({
        'src/server/services/plataforma/modulos.service.ts': ficheiroPreCondicoes([]),
      });
      esperarSoViolacao(correrGate(raiz), 'PRECONDICAO_SEM_FUNCAO', 'CAIXA');
    });
  });

  // -------------------------------------------------------------------------
  // Iteração 2 — falsos negativos encontrados na revisão do gate.
  // -------------------------------------------------------------------------

  describe('leitura directa da sessão — formas que fogem à string exacta', () => {
    const pagina = (corpo: string) => `type Sessao = { user: { permissions: string[] } } | null;
export default async function Pagina({ session }: { session: Sessao }) {
${corpo}
}
`;

    it.each([
      ['encadeamento opcional', '  return session?.user?.permissions ?? [];'],
      ['acesso por índice', "  return session!.user['permissions'];"],
      ['desestruturação de session.user', '  const { permissions } = session!.user;\n  return permissions;'],
      [
        'desestruturação aninhada de session',
        '  const { user: { permissions } } = session!;\n  return permissions;',
      ],
    ])('%s → LEITURA_DIRECTA_SESSAO', (_nome, corpo) => {
      const raiz = montarArvore({ 'src/app/(dashboard)/rh/ferias/page.tsx': pagina(corpo) });
      esperarSoViolacao(correrGate(raiz), 'LEITURA_DIRECTA_SESSAO', 'rh/ferias/page.tsx');
    });

    it('a expressão dentro de uma string literal NÃO conta', () => {
      const raiz = montarArvore({
        'src/app/(dashboard)/rh/ferias/page.tsx': `const AVISO = 'nunca ler session.user.permissions directamente';
export default function Pagina() {
  return AVISO;
}
`,
      });
      esperarLimpo(correrGate(raiz));
    });

    it('`ctx.permissions` (o conjunto efectivo do pipeline) NÃO conta', () => {
      const raiz = montarArvore({
        'src/server/services/caixa/numerario.ts': `export function podeOperar(ctx: { permissions: Set<string> }) {
  return ctx.permissions.has('caixa:operar');
}
`,
      });
      esperarLimpo(correrGate(raiz));
    });
  });

  describe('actions — só contam as opções do nível 1', () => {
    const ficheiroActions = (corpo: string) => `'use server';
import { z } from 'zod';
import { createSafeAction } from '@/server/safe-action';

const S = z.object({});
type T = null;

${corpo}
`;

    it.each([
      [
        '`permission:` só numa mensagem dentro do handler',
        `export const obterResumoRh = createSafeAction({
  schema: S,
  permiteEmLeitura: true,
  handler: async () => {
    throw new Error('falta permission: rh:ver');
  },
});`,
      ],
      [
        '`modulo:` só num argumento dentro do handler',
        `export const obterResumoRh = createSafeAction({
  schema: S,
  permiteEmLeitura: true,
  handler: async (_d, ctx) => svc.listar({ modulo: 'CAIXA' }, ctx),
});`,
      ],
      [
        '`plataforma: true` só num objecto aninhado',
        `export const obterResumoRh = createSafeAction({
  schema: S,
  permiteEmLeitura: true,
  handler: async () => ({ origem: { plataforma: true } }),
});`,
      ],
      [
        'createSafeAction com argumentos de tipo',
        `export const obterResumoRh = createSafeAction<typeof S, T>({
  schema: S,
  permiteEmLeitura: true,
  handler: async () => null,
});`,
      ],
    ])('%s → ACTION_SEM_PERMISSAO_NEM_MODULO', (_nome, corpo) => {
      const raiz = montarArvore({ 'src/server/actions/rh.actions.ts': ficheiroActions(corpo) });
      esperarSoViolacao(correrGate(raiz), 'ACTION_SEM_PERMISSAO_NEM_MODULO', 'obterResumoRh');
    });

    it('action numa só linha seguida de outra com permission → só a primeira dispara', () => {
      const raiz = montarArvore({
        'src/server/actions/rh.actions.ts': ficheiroActions(`export const obterResumoRh = createSafeAction({ schema: S, permiteEmLeitura: true, handler: async () => null });

export const listarFerias = createSafeAction({
  permission: 'vendas:ver',
  schema: S,
  permiteEmLeitura: true,
  handler: async () => null,
});`),
      });
      const r = correrGate(raiz);
      esperarSoViolacao(r, 'ACTION_SEM_PERMISSAO_NEM_MODULO', 'obterResumoRh');
      expect(
        violacoes(r, 'ACTION_SEM_PERMISSAO_NEM_MODULO').some((l) => l.includes('listarFerias')),
        r.saida,
      ).toBe(false);
    });

    it("`'/rh/*'` numa string não abre comentário: a action seguinte, sem nada, dispara", () => {
      const raiz = montarArvore({
        'src/server/actions/rh.actions.ts': ficheiroActions(`export const gravarFerias = createSafeAction({
  permission: 'vendas:ver',
  schema: S,
  revalidate: { paths: ['/rh/*'] },
  handler: async () => null,
});

/** Leitura do resumo. */
export const obterResumoRh = createSafeAction({
  schema: S,
  permiteEmLeitura: true,
  handler: async () => null,
});`),
      });
      const r = correrGate(raiz);
      esperarSoViolacao(r, 'ACTION_SEM_PERMISSAO_NEM_MODULO', 'obterResumoRh');
      expect(
        violacoes(r, 'ACTION_SEM_PERMISSAO_NEM_MODULO').some((l) => l.includes('gravarFerias')),
        r.saida,
      ).toBe(false);
    });
  });

  describe('crons — formas válidas da declaração', () => {
    it("`'https://x'` numa string não abre comentário de linha", () => {
      const raiz = montarArvore({
        'src/app/api/cron/abrir-exercicio/route.ts': ficheiroCron(
          "const DOC = 'https://x'; export const MODULO = 'NUCLEO';",
        ),
      });
      esperarLimpo(correrGate(raiz));
    });

    it('`MODULO` com anotação de tipo e com aspas duplas', () => {
      const raiz = montarArvore({
        'src/app/api/cron/abrir-exercicio/route.ts': ficheiroCron(
          "import type { CodigoModulo } from '@/lib/modulos';\nexport const MODULO: CodigoModulo = 'NUCLEO';",
        ),
        'src/app/api/cron/fecho-caixa/route.ts': ficheiroCron('export const MODULO = "CAIXA";'),
      });
      esperarLimpo(correrGate(raiz));
    });
  });

  describe('pré-condições — forma real do modulos.service', () => {
    it('tipo da função inline e corpo com chavetas aninhadas → sem violação', () => {
      const raiz = montarArvore({
        'src/lib/modulos.ts': catalogoCom((c) => {
          c.VENDAS_POS.preCondicoesDesligar = ['RESERVAS_STOCK_ACTIVAS'];
          c.VENDAS_POS.accoesDeEncerramento = ['cancelarVenda'];
        }),
        'src/server/actions/vendas.actions.ts': ACTIONS_VENDAS_COM_ENCERRAMENTO,
        'src/server/services/plataforma/modulos.service.ts': `import 'server-only';
import type { CodigoModulo } from '@/lib/modulos';

declare function contar(tx: unknown, filtro: { tenantId: string; tipo: string }): Promise<number>;

export const PRE_CONDICOES_DESLIGAR: Partial<Record<CodigoModulo, (tx: unknown, tenantId: string) => Promise<string | null>>> = {
  CAIXA: async (_tx, _tenantId) => null,
  VENDAS_POS: async (tx, tenantId) => {
    const n = await contar(tx, { tenantId, tipo: 'Venda' });
    return n > 0 ? 'RESERVAS_STOCK_ACTIVAS' : null;
  },
};
`,
      });
      esperarLimpo(correrGate(raiz));
    });
  });

  describe('encerramento — forma genérica', () => {
    it('`export const X = createSafeAction<…>({` conta como Server Action', () => {
      const raiz = montarArvore({
        'src/server/actions/caixa.actions.ts': ACTIONS_CAIXA.replace(
          'createSafeAction({',
          'createSafeAction<typeof S, null>({',
        ).replace(
          "import { createSafeAction } from '@/server/safe-action';",
          "import { createSafeAction } from '@/server/safe-action';\nconst S = z.object({ id: z.string() });",
        ),
      });
      esperarLimpo(correrGate(raiz));
    });
  });

  describe('falha fechada', () => {
    it('permissoes-rotas.ts que não se consegue importar → exit 1 com [ERRO_FATAL]', () => {
      const raiz = montarArvore({
        'src/lib/permissoes-rotas.ts': `import outro from '@/lib/outro';\n${ficheiroRotas(ROTAS_BASE)}\nexport const X = outro;\n`,
      });
      const r = correrGate(raiz);
      expect(r.status, r.saida).toBe(1);
      expect(violacoes(r, 'ERRO_FATAL').length, r.saida).toBeGreaterThan(0);
    });
  });

  // -------------------------------------------------------------------------
  // Iteração 3 — falsos positivos de LEITURA_DIRECTA_SESSAO vistos na árvore real.
  // -------------------------------------------------------------------------

  describe('leitura directa da sessão — o que NÃO é ler a sessão', () => {
    it.each([
      [
        'declaração de tipo da sessão (next-auth.d.ts)',
        'src/types/next-auth.d.ts',
        `declare module 'next-auth' {
  interface Session {
    user: { id: string; permissions: string[] };
  }
  interface User {
    permissions: string[];
  }
}
`,
      ],
      [
        'parâmetro chamado permissions num serviço',
        'src/server/services/caixa/numerario.ts',
        `type Ctx = { tenantId: string; userId: string };
export function f(permissions: ReadonlySet<string> | undefined) {
  return permissions?.has('x');
}
export function g(ctx: Ctx & { permissions?: ReadonlySet<string> }) {
  return ctx.permissions?.has('x') ?? false;
}
`,
      ],
      [
        'filtro Prisma aninhado por permissão',
        'src/server/services/plataforma/utilizadores.ts',
        `declare const prisma: { user: { findMany: (a: unknown) => Promise<unknown[]> } };
export function comPermissao() {
  return prisma.user.findMany({
    where: { roles: { some: { role: { permissions: { some: { permission: { code: 'x' } } } } } } },
  });
}
export function comInclude() {
  return prisma.user.findMany({
    include: { roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } } },
  });
}
`,
      ],
      [
        'permissões de um utilizador lido da base (flatMap)',
        'src/server/services/plataforma/papeis.ts',
        `type U = { roles: { role: { permissions: { permission: { code: string } }[] } }[] };
export function codigos(u: U) {
  return u.roles.flatMap((ur) => ur.role.permissions.map((rp) => rp.permission.code));
}
`,
      ],
    ])('%s NÃO conta', (_nome, caminho, conteudo) => {
      const raiz = montarArvore({ [caminho]: conteudo });
      esperarLimpo(correrGate(raiz));
    });
  });

  describe('leitura directa da sessão — formas vistas na árvore real que TÊM de contar', () => {
    const pagina = (corpo: string) => `type Sessao = { user: { tenantId: string; id: string; permissions: string[] } };
export default async function Pagina({ session }: { session: Sessao }) {
${corpo}
}
`;

    it.each([
      [
        'desestruturação com várias chaves',
        '  const { tenantId, id: userId, permissions } = session.user;\n  return [tenantId, userId, permissions];',
      ],
      ['`(session.user.permissions ?? []).includes(…)`', "  return (session.user.permissions ?? []).includes('x');"],
    ])('%s → LEITURA_DIRECTA_SESSAO', (_nome, corpo) => {
      const raiz = montarArvore({ 'src/app/(dashboard)/rh/ferias/page.tsx': pagina(corpo) });
      esperarSoViolacao(correrGate(raiz), 'LEITURA_DIRECTA_SESSAO', 'rh/ferias/page.tsx');
    });
  });

  // -------------------------------------------------------------------------
  // Iteração 4 — bandeira `encerramento: true` (decisão humana, checkpoint 3).
  // -------------------------------------------------------------------------

  describe('bandeira de encerramento', () => {
    const caixaSem = (opcoes: string, handler = 'async () => null') => `'use server';
import { z } from 'zod';
import { createSafeAction } from '@/server/safe-action';

export const fecharSessaoCaixa = createSafeAction({
  permission: 'caixa:fecho',
${opcoes}  schema: z.object({ id: z.string() }),
  revalidate: { paths: ['/caixa'] },
  handler: ${handler},
});
`;

    it('acção do catálogo sem `encerramento: true` → ENCERRAMENTO_SEM_BANDEIRA', () => {
      const raiz = montarArvore({ 'src/server/actions/caixa.actions.ts': caixaSem('') });
      esperarSoViolacao(correrGate(raiz), 'ENCERRAMENTO_SEM_BANDEIRA', 'fecharSessaoCaixa');
    });

    it('`encerramento: false` não é bandeira → ENCERRAMENTO_SEM_BANDEIRA', () => {
      const raiz = montarArvore({
        'src/server/actions/caixa.actions.ts': caixaSem('  encerramento: false,\n'),
      });
      esperarSoViolacao(correrGate(raiz), 'ENCERRAMENTO_SEM_BANDEIRA', 'fecharSessaoCaixa');
    });

    it('`encerramento: true` só dentro do handler não conta → ENCERRAMENTO_SEM_BANDEIRA', () => {
      const raiz = montarArvore({
        'src/server/actions/caixa.actions.ts': caixaSem('', 'async () => ({ encerramento: true })'),
      });
      esperarSoViolacao(correrGate(raiz), 'ENCERRAMENTO_SEM_BANDEIRA', 'fecharSessaoCaixa');
    });

    it('acção do catálogo na forma genérica `createSafeAction<…>({` com a bandeira → sem violação', () => {
      const raiz = montarArvore({
        'src/server/actions/caixa.actions.ts': caixaSem('  encerramento: true,\n').replace(
          'createSafeAction({',
          'createSafeAction<{ id: string }, null>({',
        ),
      });
      esperarLimpo(correrGate(raiz));
    });

    it('action com a bandeira fora do catálogo → BANDEIRA_ENCERRAMENTO_SEM_CATALOGO', () => {
      const raiz = montarArvore({ 'src/server/actions/vendas.actions.ts': ACTIONS_VENDAS_COM_ENCERRAMENTO });
      esperarSoViolacao(correrGate(raiz), 'BANDEIRA_ENCERRAMENTO_SEM_CATALOGO', 'cancelarVenda');
    });

    it('a bandeira fora do catálogo também se vê na forma genérica → BANDEIRA_ENCERRAMENTO_SEM_CATALOGO', () => {
      const raiz = montarArvore({
        'src/server/actions/vendas.actions.ts': ACTIONS_VENDAS_COM_ENCERRAMENTO.replace(
          'export const cancelarVenda = createSafeAction({',
          'export const cancelarVenda = createSafeAction<{ id: string }, null>({',
        ),
      });
      esperarSoViolacao(correrGate(raiz), 'BANDEIRA_ENCERRAMENTO_SEM_CATALOGO', 'cancelarVenda');
    });

    it('`encerramento: true` aninhado no handler de uma action fora do catálogo NÃO conta', () => {
      const raiz = montarArvore({
        'src/server/actions/vendas.actions.ts': ACTIONS_VENDAS.replace(
          "revalidate: { paths: ['/vendas'] },\n  handler: async () => null,",
          "revalidate: { paths: ['/vendas'] },\n  handler: async () => ({ encerramento: true }),",
        ),
      });
      esperarLimpo(correrGate(raiz));
    });
  });

  // -------------------------------------------------------------------------
  // Iteração 5 — a bandeira fora do catálogo é violação mesmo num módulo que
  // tem `accoesDeEncerramento` (senão qualquer action dele escreveria em LEITURA).
  // -------------------------------------------------------------------------

  describe('bandeira de encerramento num módulo com encerramentos declarados', () => {
    const abrirSessao = (declaracao: string) => `'use server';
import { z } from 'zod';
import { createSafeAction } from '@/server/safe-action';

export const abrirSessaoCaixa = createSafeAction({
  ${declaracao}
  encerramento: true,
  schema: z.object({ fundoInicial: z.string() }),
  revalidate: { paths: ['/caixa'] },
  handler: async () => null,
});
`;

    it.each([
      ["com `permission: 'caixa:abrir'`", "permission: 'caixa:abrir',"],
      ["sem permission, com `modulo: 'CAIXA'`", "modulo: 'CAIXA',"],
    ])('abrirSessaoCaixa %s e a bandeira → BANDEIRA_ENCERRAMENTO_SEM_CATALOGO', (_nome, declaracao) => {
      const raiz = montarArvore({ 'src/server/actions/caixa-abrir.actions.ts': abrirSessao(declaracao) });
      esperarSoViolacao(correrGate(raiz), 'BANDEIRA_ENCERRAMENTO_SEM_CATALOGO', 'abrirSessaoCaixa');
    });
  });
});
