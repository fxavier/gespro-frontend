// ---------------------------------------------------------------------------
// Seed `demo-comercial-extra` — corre o `prisma/seed/index.ts` REAL (o do `pnpm db:seed`), com o
// relógio verdadeiro, numa base PRÓPRIA do container efémero, DUAS vezes, e verifica:
//  1. as tabelas comerciais/facturação/POS/caixa que o seed tem de preencher ficam com linhas;
//  2. as técnicas ficam vazias (idempotência de pedidos, integração diferida do POS);
//  3. a segunda execução não acrescenta nada (idempotência);
//  4. as notas emitidas ficam ligadas ao lançamento e nenhum caixa fica aberto além do do funil.
//
// Base própria (`gespro_seed_comercial`) e não a `gespro_test`: um tenant `demo` lá partia o
// tenant-isolation, o expurgo (#42) e o slug do #373 — o mesmo motivo da base das goldens.
// Requer o relógio depois de 2026-10-08 (as correcções com lançamento não se datam antes do piso,
// ver o cabeçalho do seed) — verdade em qualquer corrida daqui em diante.
// ---------------------------------------------------------------------------
import { execFileSync } from 'node:child_process';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const BASE = 'gespro_seed_comercial';
const adminUrl = process.env.INTEGRATION_DB_URL;
const sem = process.env.SKIP_INTEGRATION === 'true' || !adminUrl;

const PREENCHIDAS = [
  'Proforma', 'LinhaProforma', 'NotaCredito', 'LinhaNotaCredito', 'NotaDebito', 'LinhaNotaDebito',
  'Devolucao', 'ItemDevolucao', 'Troca', 'ContaVendasCategoria', 'ContaMeioPagamentoPOS', 'TerminalPOS',
  'MovimentoCaixa', 'ReservaStock', 'VarianteProduto',
] as const;
const VAZIAS = ['ChaveIdempotencia', 'IntegracaoSessaoPOS', 'PartidaVendaPOSDiferida'] as const;
/** Também contadas entre execuções: as que o seed escreve de lado (documentos, livros, caixa). */
const LADO = ['Fatura', 'Venda', 'Lancamento', 'SessaoCaixa', 'Encomenda', 'MovimentoStock'] as const;

function comBase(url: string, base: string): string {
  const u = new URL(url);
  u.pathname = `/${base}`;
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

async function contar(url: string): Promise<Record<string, number>> {
  return comCliente(url, async (c) => {
    const t = (await c.query<{ id: string }>(`SELECT id FROM "Tenant" WHERE slug = 'demo'`)).rows[0]?.id;
    if (!t) throw new Error('tenant demo em falta');
    const out: Record<string, number> = {};
    for (const tabela of [...PREENCHIDAS, ...VAZIAS, ...LADO]) {
      const r = await c.query<{ n: string }>(`SELECT count(*)::text AS n FROM "${tabela}" WHERE "tenantId" = $1`, [t]);
      out[tabela] = Number(r.rows[0]!.n);
    }
    return out;
  });
}

describe.skipIf(sem)('seed demo — comercial/facturação/POS/caixa', () => {
  const url = sem ? '' : comBase(adminUrl!, BASE);
  let primeira: Record<string, number>;
  let segunda: Record<string, number>;

  const semear = () =>
    execFileSync('npx', ['tsx', '-C', 'react-server', 'prisma/seed/index.ts'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
      stdio: 'pipe',
      maxBuffer: 64 * 1024 * 1024,
    });

  beforeAll(async () => {
    await comCliente(adminUrl!, async (c) => {
      await c.query(`DROP DATABASE IF EXISTS "${BASE}"`);
      await c.query(`CREATE DATABASE "${BASE}"`);
    });
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
      stdio: 'pipe',
    });
    semear();
    primeira = await contar(url);
    semear();
    segunda = await contar(url);
  }, 1_200_000);

  afterAll(async () => {
    if (sem) return;
    await comCliente(adminUrl!, (c) => c.query(`DROP DATABASE IF EXISTS "${BASE}" WITH (FORCE)`));
  });

  it.each(PREENCHIDAS)('%s fica com linhas', (tabela) => {
    expect(primeira[tabela], `${tabela} vazia depois do seed`).toBeGreaterThan(0);
  });

  it.each(VAZIAS)('%s fica vazia (tabela técnica)', (tabela) => {
    expect(primeira[tabela]).toBe(0);
  });

  it('a segunda execução não acrescenta nada', () => {
    expect(segunda).toEqual(primeira);
  });

  it('cada nota emitida está ligada ao seu lançamento; nenhum caixa novo fica aberto', async () => {
    await comCliente(url, async (c) => {
      const semLanc = await c.query(
        `SELECT numero FROM "NotaCredito" WHERE "lancamentoId" IS NULL
          UNION ALL SELECT numero FROM "NotaDebito" WHERE "lancamentoId" IS NULL`,
      );
      expect(semLanc.rows).toEqual([]);
      const abertas = await c.query(`SELECT count(*)::int AS n FROM "SessaoCaixa" WHERE status = 'ABERTA'`);
      expect(abertas.rows[0].n).toBe(1); // a do funil (demo-vendas)
      const estados = await c.query<{ s: string }>(`SELECT DISTINCT status::text AS s FROM "NotaCredito" ORDER BY 1`);
      expect(estados.rows.map((r) => r.s)).toEqual(['CANCELADA', 'EMITIDA', 'LIQUIDADA']);
      const devs = await c.query<{ s: string }>(`SELECT DISTINCT status::text AS s FROM "Devolucao" ORDER BY 1`);
      expect(devs.rows.map((r) => r.s)).toEqual(['APROVADA', 'PENDENTE', 'PROCESSADA', 'REJEITADA']);
      const semNc = await c.query(`SELECT 1 FROM "Devolucao" WHERE status = 'PROCESSADA' AND "notaCreditoId" IS NULL`);
      expect(semNc.rowCount, 'devolução processada sem factura (só stock)').toBe(1);
      const reservas = await c.query<{ s: string }>(`SELECT DISTINCT status::text AS s FROM "ReservaStock" ORDER BY 1`);
      expect(reservas.rows.length).toBeGreaterThanOrEqual(2);
    });
  });
});
