// ---------------------------------------------------------------------------
// Tenant `demo` próprio dos oráculos golden da spec 22 e do ADR-0040 (#718).
//
// Até ao #718 as goldens corriam contra a BASE LOCAL partilhada: dependiam do dia
// civil em que alguém correu `pnpm db:seed` e de ninguém ter deixado resíduos — e
// no CI saltavam (`noCI`). Agora o tenant é semeado no Postgres EFÉMERO do
// Testcontainers, pelo MESMO `prisma/seed/index.ts` do `pnpm db:seed` (nenhum seed
// paralelo, que pudesse divergir do real), com o relógio do processo do seed
// ancorado em `ANCORA_SEED` — o dia em que o seed das fixtures foi corrido.
//
// Base PRÓPRIA (`gespro_golden`) no mesmo container, não a `gespro_test` dos outros
// testes, e nos dois sentidos: (1) o tenant ancorado nasce «em 2026-09» e nunca
// entrou — na base partilhada seria um tenant anterior ao run (tenant-isolation),
// elegível para expurgo (#42) e dono do slug `demo` que o #373 cria; (2) nada do
// que os outros testes escrevem entra nos números das goldens.
//
// A primeira golden do run cria a base, aplica as migrations e semeia; as
// seguintes (`fileParallelism: false`) encontram o tenant e não repetem.
// Escreve SÓ no container: o URL deriva de `INTEGRATION_DB_URL` (o do globalSetup)
// trocando o nome da base, e `assegurarBaseGolden` recusa qualquer outra.
// ---------------------------------------------------------------------------
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { Client } from 'pg';

/**
 * Instante (UTC) em que o relógio do seed começa: 2026-09-23 10:00 em Maputo.
 * As fixtures foram apuradas sobre `base limpa + pnpm db:seed` corrido no dia
 * civil 2026-09-23 (cabeçalhos de `fixtures/*.json`). A hora fica ANTES do
 * `instanteReferencia` da projecção (16:30Z), como estava na derivação: o seed
 * correu antes da leitura.
 */
export const ANCORA_SEED = '2026-09-23T08:00:00.000Z';

/** A base do globalSetup (só para criar a nossa) e a das goldens. */
const BASE_TESTES = 'gespro_test';
export const BASE_GOLDEN = 'gespro_golden';

function comBase(url: string, base: string): string {
  const u = new URL(url);
  u.pathname = `/${base}`;
  return u.toString();
}

/** URL da base das goldens, no container do globalSetup; null fora da integração. */
export function urlBaseGolden(): string | null {
  const url = process.env.INTEGRATION_DB_URL;
  return url ? comBase(url, BASE_GOLDEN) : null;
}

function exigirUrlBaseGolden(): string {
  const url = urlBaseGolden();
  if (!url) throw new Error('INTEGRATION_DB_URL ausente: os oráculos golden só correm no Postgres efémero.');
  return url;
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

/** Recusa correr se a ligação não for a da base golden do container. */
export async function assegurarBaseGolden(url = exigirUrlBaseGolden()): Promise<void> {
  const db = await comCliente(url, async (c) => (await c.query<{ db: string }>('SELECT current_database() AS db')).rows[0]?.db);
  if (db !== BASE_GOLDEN) {
    throw new Error(`Base inesperada «${db}»: as goldens só escrevem na ${BASE_GOLDEN} do container efémero.`);
  }
}

async function criarBaseSeFaltar(): Promise<boolean> {
  const admin = process.env.INTEGRATION_DB_URL!;
  return comCliente(admin, async (c) => {
    const r = await c.query<{ db: string }>('SELECT current_database() AS db');
    if (r.rows[0]?.db !== BASE_TESTES) throw new Error(`INTEGRATION_DB_URL não aponta à ${BASE_TESTES} efémera.`);
    const existe = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [BASE_GOLDEN]);
    if ((existe.rowCount ?? 0) > 0) return false;
    await c.query(`CREATE DATABASE "${BASE_GOLDEN}"`);
    return true;
  });
}

async function tenantDemoExiste(url: string): Promise<boolean> {
  return comCliente(url, async (c) => {
    const r = await c.query(`SELECT 1 FROM "Tenant" WHERE slug = 'demo'`);
    return (r.rowCount ?? 0) > 0;
  });
}

/** Garante a base golden migrada e o tenant `demo` semeado com o relógio ancorado. Idempotente por run. */
export async function garantirSeedDemoAncorado(): Promise<void> {
  const url = exigirUrlBaseGolden();
  const raiz = process.cwd(); // apps/erp (onde o vitest corre)
  const env = { ...process.env, DATABASE_URL: url, DIRECT_URL: url };

  if (await criarBaseSeFaltar()) {
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { cwd: raiz, env, stdio: 'pipe' });
  }
  await assegurarBaseGolden(url);
  if (await tenantDemoExiste(url)) return;

  const preload = path.join(raiz, 'test/integration/financas-golden/helpers/relogio-ancorado.mjs');
  execFileSync('npx', ['tsx', '-C', 'react-server', '--import', preload, 'prisma/seed/index.ts'], {
    cwd: raiz,
    // Sem compromissos de tesouraria nem regularizações de inventário: as goldens exigem zero
    // compromissos e nenhum lançamento além dos que derivaram (demo-financas-extra.ts).
    env: { ...env, RELOGIO_ANCORA: ANCORA_SEED, SEED_PARA_GOLDENS: '1' },
    stdio: 'pipe',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (!(await tenantDemoExiste(url))) throw new Error('O seed correu e o tenant demo não existe.');
}
