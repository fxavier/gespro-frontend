// ---------------------------------------------------------------------------
// Seed de demonstração de inventário, activos, produção e recepção
// (`prisma/seed/demo-inventario-extra.ts`).
//
// Corre o `prisma/seed/index.ts` REAL duas vezes numa base própria do container efémero
// (`gespro_seed_inventario`, nunca a local), com o relógio verdadeiro — as goldens já o
// correm com o relógio de 2026-09-23 e provam que isto não mexe na contabilidade. Aqui:
//   1. cada tabela que o seed promete encher fica com linhas no tenant `demo`;
//   2. nada disso gera lançamentos, contas a pagar ou partidas (a recepção é uma entrega
//      rejeitada; a amortização só calcula);
//   3. a segunda corrida não acrescenta uma linha que seja a essas tabelas.
// ---------------------------------------------------------------------------
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const BASE = 'gespro_seed_inventario';
/** Sem Docker/Testcontainers (só localmente — no CI o globalSetup rebenta), salta. */
const semBaseEfemera = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

/** Tabelas que o seed enche — e quanto, no mínimo. */
const TABELAS: Record<string, number> = {
  ContagemInventario: 4,
  MembroEquipeInventario: 3,
  ItemContagemStock: 3,
  DocumentoAtivo: 5,
  MovimentacaoAtivo: 3,
  AmortizacaoCalculo: 100,
  ConsumoProducao: 10,
  RegistoQualidade: 4,
  RecebimentoCompra: 1,
  ItemRecebimento: 1,
  DocumentoFornecedor: 5,
};

function urlDaBase(): string | null {
  const url = process.env.INTEGRATION_DB_URL;
  if (!url) return null;
  const u = new URL(url);
  u.pathname = `/${BASE}`;
  return u.toString();
}

async function comCliente<T>(url: string, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

async function contagens(url: string): Promise<Record<string, number>> {
  return comCliente(url, async (c) => {
    const t = await c.query<{ id: string }>(`SELECT id FROM "Tenant" WHERE slug = 'demo'`);
    const tenantId = t.rows[0]?.id;
    if (!tenantId) throw new Error('tenant demo em falta');
    const r: Record<string, number> = {};
    for (const tabela of [...Object.keys(TABELAS), 'Lancamento', 'ContaPagar', 'MovimentoStock', 'RegularizacaoInventario']) {
      const q = await c.query<{ n: string }>(`SELECT count(*)::text AS n FROM "${tabela}" WHERE "tenantId" = $1`, [tenantId]);
      r[tabela] = Number(q.rows[0].n);
    }
    return r;
  });
}

describe.skipIf(semBaseEfemera)('seed demo — inventário, activos, produção e recepção', () => {
  const url = urlDaBase()!;
  const raiz = process.cwd();
  const uploads = mkdtempSync(path.join(tmpdir(), 'seed-inventario-'));
  const semear = () => {
    const saida = execFileSync('npx', ['tsx', '-C', 'react-server', 'prisma/seed/index.ts'], {
      cwd: raiz,
      env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url, STORAGE_DRIVER: 'local', STORAGE_LOCAL_DIR: uploads },
      stdio: 'pipe',
      maxBuffer: 64 * 1024 * 1024,
    }).toString();
    // O que o seed disse que fez (ou porque saltou uma secção) — para ler quando uma tabela vem vazia.
    console.log(saida.split('\n').filter((l) => l.includes('[seed:demo-inventario-extra]')).join('\n'));
  };
  let primeira: Record<string, number>;
  let segunda: Record<string, number>;

  beforeAll(async () => {
    await comCliente(process.env.INTEGRATION_DB_URL!, async (c) => {
      await c.query(`DROP DATABASE IF EXISTS "${BASE}"`);
      await c.query(`CREATE DATABASE "${BASE}"`);
    });
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: raiz, env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, stdio: 'pipe',
    });
    semear();
    primeira = await contagens(url);
    console.log(`[seed-demo-inventario] linhas no demo: ${JSON.stringify(primeira)}`);
    semear();
    segunda = await contagens(url);
  }, 1_200_000);

  afterAll(() => rmSync(uploads, { recursive: true, force: true }));

  it.each(Object.entries(TABELAS))('%s tem linhas no demo', (tabela, minimo) => {
    expect(primeira[tabela], tabela).toBeGreaterThanOrEqual(minimo);
  });

  it('a segunda corrida não acrescenta nada', () => {
    for (const tabela of [...Object.keys(TABELAS), 'Lancamento', 'ContaPagar', 'MovimentoStock']) {
      expect(segunda[tabela], tabela).toBe(primeira[tabela]);
    }
  });

  // Antes as goldens (relógio em 2026-09) apanhariam as regularizações em 2026-01; agora o helper
  // delas corre o seed com SEED_PARA_GOLDENS=1, que as salta. O `pnpm db:seed` regulariza.
  it('regulariza os meses terminados, sem CMV negativo, e a segunda corrida não acrescenta nenhuma', async () => {
    expect(primeira.RegularizacaoInventario).toBeGreaterThan(0);
    expect(segunda.RegularizacaoInventario).toBe(primeira.RegularizacaoInventario);
    const r = await comCliente(url, (c) =>
      c.query<{ codigo: string; cmv: string }>(`
        SELECT p.codigo, r.cmv::text AS cmv FROM "RegularizacaoInventario" r
        JOIN "PeriodoContabil" p ON p.id = r."periodoId"
        WHERE r.estado = 'REGULARIZADA' AND r.cmv < 0 ORDER BY p."dataInicio"`),
    );
    expect(r.rows, 'meses com CMV negativo (mercadoria sem compra no período)').toEqual([]);
  });

  it('a recepção semeada não abriu conta a pagar nem lançou', async () => {
    const r = await comCliente(url, (c) =>
      c.query<{ cp: string; mov: string }>(`
        SELECT (SELECT count(*) FROM "ContaPagar" cp WHERE cp."recebimentoCompraId" IS NOT NULL)::text AS cp,
               (SELECT count(*) FROM "MovimentoStock" m WHERE m."documentoReferenciaTipo" = 'RecebimentoCompra')::text AS mov`),
    );
    expect(Number(r.rows[0].cp)).toBe(0);
    expect(Number(r.rows[0].mov)).toBe(0);
  });
});
