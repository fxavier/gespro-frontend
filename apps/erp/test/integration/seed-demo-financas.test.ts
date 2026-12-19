/**
 * Seed demo — finanças além dos livros (`prisma/seed/demo-financas-extra.ts`): centros de custo,
 * extractos bancários importados e um período de reconciliação em curso.
 *
 * Corre o `prisma/seed/index.ts` REAL (relógio real, não o ancorado das goldens) DUAS vezes numa
 * base própria do container efémero (`gespro_seed_financas`) e prova:
 *  1. as tabelas ficam com linhas, pelos serviços (período EM_RECONCILIACAO, extractos com os
 *     movimentos, um centro encerrado);
 *  2. a segunda corrida não acrescenta nada (idempotência — `pnpm db:seed` corre-se muitas vezes).
 * Base própria, e não a `gespro_test` nem a `gespro_golden`: um tenant `demo` na primeira parte o
 * `tenant-isolation` e o slug do #373; semear duas vezes a segunda mexeria nas goldens.
 *
 * Requer: Docker + @testcontainers/postgresql. Degrada graciosamente (SKIP_INTEGRATION=true).
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';

const BASE = 'gespro_seed_financas';
const admin = process.env.INTEGRATION_DB_URL;
const skip = process.env.SKIP_INTEGRATION === 'true' || !admin;

function urlDaBase(): string {
  const u = new URL(admin!);
  u.pathname = `/${BASE}`;
  return u.toString();
}

const TABELAS = [
  'CentroCusto',
  'ImportacaoExtracto',
  'MovimentoBancario',
  'PeriodoReconciliacao',
] as const;

describe.skipIf(skip)('seed demo — centros de custo e reconciliação bancária', () => {
  let c: Client;
  let tenantId: string;
  const primeira: Record<string, number> = {};

  async function contar(tabela: string): Promise<number> {
    const r = await c.query<{ n: string }>(`SELECT count(*) AS n FROM "${tabela}" WHERE "tenantId" = $1`, [tenantId]);
    return Number(r.rows[0]!.n);
  }

  function semear(): void {
    const url = urlDaBase();
    execFileSync('npx', ['tsx', '-C', 'react-server', 'prisma/seed/index.ts'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
      stdio: 'pipe',
      maxBuffer: 64 * 1024 * 1024,
    });
  }

  beforeAll(async () => {
    const a = new Client({ connectionString: admin });
    await a.connect();
    try {
      await a.query(`DROP DATABASE IF EXISTS "${BASE}"`);
      await a.query(`CREATE DATABASE "${BASE}"`);
    } finally {
      await a.end();
    }
    const url = urlDaBase();
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
      stdio: 'pipe',
    });

    semear();
    c = new Client({ connectionString: url });
    await c.connect();
    const t = await c.query<{ id: string }>(`SELECT id FROM "Tenant" WHERE slug = 'demo'`);
    tenantId = t.rows[0]!.id;
    for (const tabela of TABELAS) primeira[tabela] = await contar(tabela);  }, 900_000);

  afterAll(async () => {
    await c?.end();
  });

  it('cada tabela tem linhas depois do seed', () => {
    for (const tabela of TABELAS) expect(primeira[tabela], tabela).toBeGreaterThan(0);
  });

  it('dez centros de custo, um deles encerrado', async () => {
    expect(primeira.CentroCusto).toBe(10);
    const r = await c.query(`SELECT codigo FROM "CentroCusto" WHERE "tenantId" = $1 AND NOT ativo`, [tenantId]);
    expect(r.rows.map((x) => x.codigo)).toEqual(['CC-BEI']);
  });

  it('extractos do Millennium bim e do Standard Bank, cada um com os seus movimentos', async () => {
    const r = await c.query<{ banco: string; criados: number; movimentos: string }>(
      `SELECT cb.banco, i.criados,
              (SELECT count(*) FROM "MovimentoBancario" m WHERE m."importacaoId" = i.id) AS movimentos
         FROM "ImportacaoExtracto" i JOIN "ContaBancaria" cb ON cb.id = i."contaBancariaId"
        WHERE i."tenantId" = $1 ORDER BY cb.banco`,
      [tenantId],
    );
    expect(r.rows.map((x) => x.banco)).toEqual(['Millennium bim', 'Standard Bank']);
    for (const x of r.rows) {
      expect(x.criados, x.banco).toBeGreaterThan(0);
      expect(Number(x.movimentos), x.banco).toBe(x.criados);
    }
  });

  it('o Standard Bank tem um período em reconciliação, com o saldo final do extracto', async () => {
    const r = await c.query<{ estado: string; saldo: string; ultimo: string }>(
      `SELECT p.estado::text AS estado, p."saldoFinalBanco"::text AS saldo,
              (SELECT m."saldoAposMovimento"::text FROM "MovimentoBancario" m
                WHERE m."contaBancariaId" = p."contaBancariaId"
                ORDER BY m."dataMovimento" DESC, m."saldoAposMovimento" ASC LIMIT 1) AS ultimo
         FROM "PeriodoReconciliacao" p JOIN "ContaBancaria" cb ON cb.id = p."contaBancariaId"
        WHERE p."tenantId" = $1 AND cb.banco = 'Standard Bank'`,
      [tenantId],
    );
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.estado).toBe('EM_RECONCILIACAO');
    expect(r.rows[0]!.saldo).toBe(r.rows[0]!.ultimo);
  });

  it('a segunda corrida do seed não acrescenta nada', async () => {
    semear();
    for (const tabela of TABELAS) expect(await contar(tabela), tabela).toBe(primeira[tabela]);
  }, 900_000);
});
