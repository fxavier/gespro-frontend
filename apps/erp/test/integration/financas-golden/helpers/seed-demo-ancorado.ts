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
// A primeira golden a correr semeia; as seguintes (mesmo container,
// `fileParallelism: false`) encontram o tenant e não voltam a semear.
//
// Escreve SÓ no container: o processo do seed recebe `INTEGRATION_DB_URL`
// explicitamente e `assegurarBaseEfemera` recusa qualquer outra base.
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

/** Nome da base que o globalSetup cria — a única onde estes oráculos escrevem. */
const BASE_EFEMERA = 'gespro_test';

export function urlBaseEfemera(): string {
  const url = process.env.INTEGRATION_DB_URL;
  if (!url) throw new Error('INTEGRATION_DB_URL ausente: os oráculos golden só correm no Postgres efémero.');
  return url;
}

/** Recusa correr se a ligação não for a da base efémera do Testcontainers. */
export async function assegurarBaseEfemera(url = urlBaseEfemera()): Promise<void> {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    const r = await c.query<{ db: string }>('SELECT current_database() AS db');
    if (r.rows[0]?.db !== BASE_EFEMERA) {
      throw new Error(`Base inesperada «${r.rows[0]?.db}»: as goldens só escrevem na ${BASE_EFEMERA} efémera.`);
    }
  } finally {
    await c.end();
  }
}

async function tenantDemoExiste(url: string): Promise<boolean> {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    const r = await c.query(`SELECT 1 FROM "Tenant" WHERE slug = 'demo'`);
    return (r.rowCount ?? 0) > 0;
  } finally {
    await c.end();
  }
}

/** Garante o tenant `demo` semeado com o relógio ancorado. Idempotente por run. */
export async function garantirSeedDemoAncorado(): Promise<void> {
  const url = urlBaseEfemera();
  await assegurarBaseEfemera(url);
  if (await tenantDemoExiste(url)) return;

  const raiz = process.cwd(); // apps/erp (onde o vitest corre)
  const preload = path.join(raiz, 'test/integration/financas-golden/helpers/relogio-ancorado.mjs');
  execFileSync(
    'npx',
    ['tsx', '-C', 'react-server', '--import', preload, 'prisma/seed/index.ts'],
    {
      cwd: raiz,
      env: {
        ...process.env,
        DATABASE_URL: url,
        DIRECT_URL: url,
        RELOGIO_ANCORA: ANCORA_SEED,
      },
      stdio: 'pipe',
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (!(await tenantDemoExiste(url))) throw new Error('O seed correu e o tenant demo não existe.');
}
