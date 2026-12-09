/**
 * Oráculo do gate `scripts/gate-take-1000.mjs` (#705, critério a): nenhuma `page.tsx` pede a um
 * serviço uma página de 1000 ou mais registos para calcular KPIs em JS.
 *
 * CAIXA PRETA, como `gate-rotas-717.test.ts`: cada caso monta uma árvore temporária com a forma de
 * `apps/erp/` (`src/app/**`), corre o gate como processo com esse `cwd` e afirma o código de saída
 * e as linhas BLOCKER.
 *
 * Escrito pelo VERIFICADOR distinto; quem escreve o gate não escreve isto.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const ERP = fileURLToPath(new URL('../../../', import.meta.url));
const CAMINHO_GATE = join(ERP, 'scripts/gate-take-1000.mjs');

const criados: string[] = [];
afterAll(() => {
  for (const d of criados) rmSync(d, { recursive: true, force: true });
});

/** Uma página inofensiva, presente em todos os casos (o gate tem de a atravessar sem acusar). */
const PAGINA_LIMPA = {
  'src/app/(dashboard)/faturacao/page.tsx':
    "const r = await svc.listarFaturas({ take: 25, orderBy: 'dataEmissao' }, ctx);\n",
};

function correrGate(ficheiros: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-take-1000-705-'));
  criados.push(dir);
  for (const [rel, conteudo] of Object.entries({ ...PAGINA_LIMPA, ...ficheiros })) {
    const p = join(dir, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, conteudo);
  }
  const r = spawnSync(process.execPath, [CAMINHO_GATE], { cwd: dir, encoding: 'utf8' });
  const blockers = (r.stderr ?? '')
    .split('\n')
    .filter((l) => l.includes('BLOCKER'))
    .map((l) => l.trim());
  return { status: r.status, blockers, stdout: r.stdout, stderr: r.stderr };
}

const PAGINA = 'src/app/(dashboard)/compras/pedidos/page.tsx';

describe('gate-take-1000 (#705)', () => {
  it('o repositório real está verde', () => {
    const r = spawnSync(process.execPath, [CAMINHO_GATE], { cwd: ERP, encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it('árvore só com take pequeno → 0', () => {
    const r = correrGate({});
    expect(r.blockers).toEqual([]);
    expect(r.status).toBe(0);
  });

  it('`take: 1000` numa page.tsx → 1, com ficheiro e linha', () => {
    const r = correrGate({
      [PAGINA]: "import x from 'y';\n\nconst t = await svc.listarPedidos({ take: 1000, orderBy: 'createdAt' }, ctx);\n",
    });
    expect(r.status).toBe(1);
    expect(r.blockers).toHaveLength(1);
    expect(r.blockers[0]).toContain(`${PAGINA}:3`);
  });

  it('`take: 1_000` (separador numérico) numa page.tsx → 1', () => {
    const r = correrGate({ [PAGINA]: 'const t = await svc.listar({ take: 1_000 }, ctx);\n' });
    expect(r.status).toBe(1);
    expect(r.blockers).toHaveLength(1);
    expect(r.blockers[0]).toContain(PAGINA);
  });

  it('acima do tecto (`take: 5000`), em grupo de rotas, @slot e interceptor → 1', () => {
    const r = correrGate({
      'src/app/(dashboard)/servicos/@panel/(.)[id]/page.tsx': 'svc.listar({take:5000}, ctx);\n',
    });
    expect(r.status).toBe(1);
    expect(r.blockers).toHaveLength(1);
    expect(r.blockers[0]).toContain('src/app/(dashboard)/servicos/@panel/(.)[id]/page.tsx:1');
  });

  it('`take: 50` numa page.tsx → 0', () => {
    const r = correrGate({ [PAGINA]: 'const t = await svc.listarPedidos({ take: 50 }, ctx);\n' });
    expect(r.blockers).toEqual([]);
    expect(r.status).toBe(0);
  });

  it('`take: 999` (abaixo do tecto) → 0', () => {
    const r = correrGate({ [PAGINA]: 'const t = await svc.listarPedidos({ take: 999 }, ctx);\n' });
    expect(r.blockers).toEqual([]);
    expect(r.status).toBe(0);
  });

  it('âmbito: `take: 1000` num ficheiro que não é page.tsx → 0', () => {
    const r = correrGate({
      'src/app/(dashboard)/compras/pedidos/_components/kpis.tsx': 'svc.listar({ take: 1000 }, ctx);\n',
      'src/app/(dashboard)/compras/pedidos/layout.tsx': 'svc.listar({ take: 1000 }, ctx);\n',
      'src/server/services/compras/compras.service.ts': 'db.x.findMany({ take: 1000 });\n',
    });
    expect(r.blockers).toEqual([]);
    expect(r.status).toBe(0);
  });

  it('várias ocorrências → todas acusadas', () => {
    const r = correrGate({
      [PAGINA]: 'a({ take: 1000 });\nb({ take: 2000 });\n',
      'src/app/(dashboard)/faturacao/dashboard/page.tsx': 'c({ take: 1000 } as any);\n',
    });
    expect(r.status).toBe(1);
    expect(r.blockers).toHaveLength(3);
  });
});
