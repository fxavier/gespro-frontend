/**
 * Oráculo #734 (RES-05) — tectos de tempo do Postgres, com o cliente REAL de
 * `src/server/db/client.ts` e o handler REAL de `/api/ready`.
 *
 * Contrato:
 *   a. Com a base inalcançável ou pendurada, `GET /api/ready` devolve 503 em ≤ 3 s. Três formas:
 *      a1. porta fechada (ECONNREFUSED — falha logo, com ou sem tecto; caso de controlo);
 *      a2. servidor mudo: aceita TCP e nunca responde ao arranque do protocolo (rede/base
 *          pendurada antes da ligação) — sem o tecto, só o `connectionTimeoutMillis` (5 s) acaba;
 *      a3. Postgres efémero real PARADO A MEIO (`docker pause`) com a ligação já no pool: a
 *          instrução fica sem resposta para sempre (o `statement_timeout` é do servidor, que está
 *          congelado) — só o tecto do handler acaba com ela. É a forma mais fiel do critério.
 *   c. `statement_timeout` activo nas ligações da app: `SHOW statement_timeout` = `30s` por
 *      omissão; com `DATABASE_STATEMENT_TIMEOUT_MS=1000` um `pg_sleep` acima do tecto falha
 *      (57014); com `0` não há tecto.
 *
 * Cada caso recarrega o módulo do cliente (`vi.resetModules` + limpar o singleton em
 * `globalThis.prismaBase`) depois de mudar o ambiente — o cliente lê as variáveis ao importar.
 *
 * Escrito pelo VERIFICADOR distinto. NUNCA `vitest -u`; um agente autor que altere isto é BLOCKER.
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */
import { execFileSync } from 'node:child_process';
import net from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { PrismaClient } from '@prisma/client';

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => null) }));

const SKIP = process.env.SKIP_INTEGRATION === 'true';
const URL_TESTE = process.env.DATABASE_URL!;
const TECTO_CRITERIO_MS = 3_000;

type Global = { prismaBase?: PrismaClient };
const clientes: PrismaClient[] = [];

/** Importa de novo `client.ts` com o ambiente dado (o singleton de dev é descartado). */
async function clienteNovo(env: Record<string, string | undefined>): Promise<PrismaClient> {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  delete (globalThis as Global).prismaBase;
  vi.resetModules();
  const { prismaBase } = await import('@/server/db/client');
  clientes.push(prismaBase);
  return prismaBase;
}

/** Recarrega `client.ts` + a rota com o `DATABASE_URL` dado e devolve o `GET` real. */
async function readyCom(databaseUrl: string) {
  await clienteNovo({ DATABASE_URL: databaseUrl });
  const { GET } = await import('@/app/api/ready/route');
  return GET;
}

type Medida = { status: number | 'pendurado'; ms: number };

/** Chama o handler e mede; ao fim de `limiteMs` desiste e devolve `pendurado`. */
async function medirReady(
  GET: Awaited<ReturnType<typeof readyCom>>,
  limiteMs = 8_000,
): Promise<Medida> {
  const t0 = performance.now();
  const req = new NextRequest(new URL('/api/ready', 'http://localhost:3000'));
  let tm: NodeJS.Timeout | undefined;
  const r = await Promise.race([
    (GET as unknown as (r: NextRequest) => Promise<Response>)(req).then((res) => res.status),
    new Promise<'pendurado'>((ok) => {
      tm = setTimeout(() => ok('pendurado'), limiteMs);
    }),
  ]);
  clearTimeout(tm);
  return { status: r, ms: performance.now() - t0 };
}

async function portaLivre(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  const porta = (s.address() as net.AddressInfo).port;
  await new Promise<void>((ok) => s.close(() => ok()));
  return porta;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.allSettled(clientes.splice(0).map((c) => c.$disconnect()));
  delete (globalThis as Global).prismaBase;
});

describe.skipIf(SKIP)('#734 a — /api/ready com a base inalcançável devolve 503 em ≤ 3 s', () => {
  it('controlo: com a base de pé devolve 200', async () => {
    const GET = await readyCom(URL_TESTE);
    expect((await medirReady(GET)).status).toBe(200);
  });

  it('a1 — porta fechada', async () => {
    const porta = await portaLivre();
    const GET = await readyCom(`postgresql://u:p@127.0.0.1:${porta}/x`);
    const m = await medirReady(GET);
    expect(m.status).toBe(503);
    expect(m.ms).toBeLessThanOrEqual(TECTO_CRITERIO_MS);
  });

  it('a2 — servidor mudo (aceita TCP, nunca responde)', async () => {
    const sockets: net.Socket[] = [];
    const mudo = net.createServer((s) => sockets.push(s));
    await new Promise<void>((ok) => mudo.listen(0, '127.0.0.1', ok));
    const porta = (mudo.address() as net.AddressInfo).port;
    try {
      const GET = await readyCom(`postgresql://u:p@127.0.0.1:${porta}/x`);
      const m = await medirReady(GET);
      expect(m.status).toBe(503);
      expect(m.ms).toBeLessThanOrEqual(TECTO_CRITERIO_MS);
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise<void>((ok) => mudo.close(() => ok()));
    }
  });

  describe('a3 — Postgres efémero parado a meio (docker pause)', () => {
    let pg: any;
    let pausado = false;

    beforeAll(async () => {
      const nome: string = '@testcontainers/postgresql';
      const { PostgreSqlContainer } = await import(nome);
      pg = await new PostgreSqlContainer('postgres:17-alpine').start();
    });

    afterAll(async () => {
      if (pausado) execFileSync('docker', ['unpause', pg.getId()]);
      await pg?.stop();
    });

    it('a ligação já no pool fica sem resposta e a sonda responde 503 a tempo', async () => {
      const GET = await readyCom(pg.getConnectionUri());
      expect((await medirReady(GET)).status).toBe(200); // ligação aberta e devolvida ao pool

      execFileSync('docker', ['pause', pg.getId()]);
      pausado = true;
      const m = await medirReady(GET);
      expect(m.status).toBe(503);
      expect(m.ms).toBeLessThanOrEqual(TECTO_CRITERIO_MS);

      execFileSync('docker', ['unpause', pg.getId()]);
      pausado = false;
    }, 30_000);
  });
});

describe.skipIf(SKIP)('#734 c — statement_timeout nas ligações da app', () => {
  async function show(c: PrismaClient): Promise<string> {
    const [r] = await c.$queryRaw<{ statement_timeout: string }[]>`SHOW statement_timeout`;
    return r.statement_timeout;
  }

  it('por omissão é 30s', async () => {
    const c = await clienteNovo({ DATABASE_URL: URL_TESTE, DATABASE_STATEMENT_TIMEOUT_MS: undefined });
    expect(await show(c)).toBe('30s');
  });

  it('o mesmo no cliente estendido (`prisma`) e dentro de uma transacção interactiva', async () => {
    await clienteNovo({ DATABASE_URL: URL_TESTE, DATABASE_STATEMENT_TIMEOUT_MS: undefined });
    const { prisma } = await import('@/server/db/client');
    const emTx = await prisma.$transaction(
      async (tx) =>
        (await tx.$queryRaw<{ statement_timeout: string }[]>`SHOW statement_timeout`)[0]
          .statement_timeout,
    );
    expect(emTx).toBe('30s');
  });

  it('com DATABASE_STATEMENT_TIMEOUT_MS=1000, um pg_sleep de 2 s falha por tecto', async () => {
    const c = await clienteNovo({ DATABASE_URL: URL_TESTE, DATABASE_STATEMENT_TIMEOUT_MS: '1000' });
    expect(await show(c)).toBe('1s');
    const t0 = performance.now();
    await expect(c.$queryRaw`SELECT 1 AS ok FROM pg_sleep(2)`).rejects.toThrow(/statement timeout|57014/i);
    expect(performance.now() - t0).toBeLessThan(1_900);
    // A ligação sobrevive ao cancelamento: a seguinte instrução corre.
    expect(await show(c)).toBe('1s');
  });

  it('com DATABASE_STATEMENT_TIMEOUT_MS=0 não há tecto', async () => {
    const c = await clienteNovo({ DATABASE_URL: URL_TESTE, DATABASE_STATEMENT_TIMEOUT_MS: '0' });
    expect(await show(c)).toBe('0');
    await expect(c.$queryRaw`SELECT 1 AS ok FROM pg_sleep(1.2)`).resolves.toEqual([{ ok: 1 }]);
  });
});
