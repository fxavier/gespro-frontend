/**
 * Oráculo da issue #736 — uma rota de cron nunca corre duas vezes ao mesmo tempo.
 *
 * Contrato (critério (a) da issue): duas chamadas concorrentes e autenticadas à MESMA
 * rota `/api/cron/*` dão 200 + 409 `CRON_EM_CURSO`, e o trabalho corre UMA vez. A
 * tranca é por rota (rotas diferentes correm em paralelo), é libertada quando a corrida
 * acaba — com sucesso ou a lançar — e não deixa ligações penduradas. Sem autenticação
 * a resposta é 401 e não se toca na base (nem ligação, nem tranca).
 *
 * Usa o `withCron` REAL contra o Postgres efémero (Testcontainers), com um handler de
 * teste que espera por uma promessa controlada pelo próprio teste.
 *
 * Determinismo: a segunda chamada só é lançada depois de o teste ver, em `pg_locks`
 * (`locktype = 'advisory'`, `granted`), a tranca da rota segura por outra sessão — nunca
 * por `setTimeout` nem por `Promise.all` à sorte.
 *
 * Requer: Docker em execução + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo verificador; um agente de implementação que o altere é BLOCKER.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Conta as ligações que o `withCron` abre (o `pg.Client` que ele importa). O pool do Prisma
// não passa por aqui, e o observador do teste usa o `Client` original.
const contagem = vi.hoisted(() => ({
  ligacoes: 0,
  /** Se definido, o `end()` da ligação do withCron espera por esta promessa antes de desligar. */
  segurarEnd: null as Promise<void> | null,
  endChamado: 0,
}));
vi.mock('pg', async (importOriginal) => {
  const real: any = await importOriginal();
  const Original = real.Client ?? real.default?.Client;
  class ClienteContado extends Original {
    constructor(...args: any[]) {
      super(...args);
      contagem.ligacoes += 1;
    }
    async end(...args: any[]) {
      contagem.endChamado += 1;
      if (contagem.segurarEnd) await contagem.segurarEnd;
      return super.end(...args);
    }
  }
  return {
    ...real,
    Client: ClienteContado,
    ClienteOriginal: Original,
    default: { ...(real.default ?? real), Client: ClienteContado, ClienteOriginal: Original },
  };
});

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

const SEGREDO = `segredo-cron-tranca-736-${Date.now()}`;
const BASE = 'http://localhost:3000';

function pedido(caminho: string, comAuth = true): NextRequest {
  const headers = new Headers();
  if (comAuth) headers.set('authorization', `Bearer ${SEGREDO}`);
  return new NextRequest(new URL(caminho, BASE), { method: 'GET', headers });
}

/** Promessa que o teste resolve quando quer que o handler acabe. */
function diferida() {
  let soltar!: () => void;
  const promessa = new Promise<void>((r) => {
    soltar = r;
  });
  return { promessa, soltar };
}

describe.skipIf(skip)('#736 — tranca por rota no withCron (DB efémera)', () => {
  let observador: any;
  let withCron: typeof import('@/lib/api/with-cron').withCron;
  let pidObservador: number;

  /** Sessões (≠ observador) que seguram a tranca advisory da rota. */
  async function sessoesComTranca(rota: string): Promise<number> {
    const { rows } = await observador.query(
      `SELECT count(*)::int AS n
         FROM pg_locks
        WHERE locktype = 'advisory' AND granted AND pid <> $2
          AND ((classid::bigint << 32) | objid::bigint) = hashtext('cron:' || $1)::bigint`,
      [rota, pidObservador],
    );
    return rows[0].n;
  }

  async function trancasAdvisory(): Promise<number> {
    const { rows } = await observador.query(
      `SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND pid <> $1`,
      [pidObservador],
    );
    return rows[0].n;
  }

  async function ligacoesNaBase(): Promise<number> {
    const { rows } = await observador.query(
      `SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND backend_type = 'client backend' AND pid <> $1`,
      [pidObservador],
    );
    return rows[0].n;
  }

  async function esperar(cond: () => Promise<boolean>, descricao: string, ms = 10_000) {
    const ate = Date.now() + ms;
    while (Date.now() < ate) {
      if (await cond()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`Esgotou à espera de: ${descricao}`);
  }

  const esperarTranca = (rota: string) =>
    esperar(async () => (await sessoesComTranca(rota)) === 1, `tranca de ${rota} segura por uma sessão`);

  beforeAll(async () => {
    // A tranca tem de cair no contentor, nunca na base local partilhada.
    process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
    const pg: any = await import('pg');
    observador = new pg.ClienteOriginal({ connectionString: process.env.INTEGRATION_DB_URL });
    await observador.connect();
    pidObservador = (await observador.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    ({ withCron } = await import('@/lib/api/with-cron'));
  });

  afterAll(async () => {
    await observador?.end();
  });

  beforeEach(() => {
    process.env.CRON_SECRET = SEGREDO;
    contagem.ligacoes = 0;
    contagem.segurarEnd = null;
    contagem.endChamado = 0;
    vi.spyOn(process.stdout, 'write').mockImplementation((() => true) as any);
    vi.spyOn(process.stderr, 'write').mockImplementation((() => true) as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.CRON_SECRET;
  });

  it('duas chamadas concorrentes à mesma rota: 200 + 409 CRON_EM_CURSO, o handler corre UMA vez; depois a tranca está livre', async () => {
    const rota = '/api/cron/teste-736-mesma';
    const fim = diferida();
    let corridas = 0;
    const GET = withCron(async () => {
      corridas += 1;
      await fim.promessa;
      return Response.json({ data: { ok: true } });
    });

    const ligacoesAntes = await ligacoesNaBase();
    const primeira = GET(pedido(rota));
    await esperarTranca(rota);

    const segunda = await GET(pedido(rota));
    expect(segunda.status).toBe(409);
    expect((await segunda.json())?.error?.code).toBe('CRON_EM_CURSO');
    expect(corridas).toBe(1);
    // A tranca continua com a primeira.
    expect(await sessoesComTranca(rota)).toBe(1);

    fim.soltar();
    const r1 = await primeira;
    expect(r1.status).toBe(200);
    expect(corridas).toBe(1);

    // Libertada: ninguém a segura e uma terceira chamada corre.
    expect(await sessoesComTranca(rota)).toBe(0);
    const terceira = await withCron(async () => {
      corridas += 1;
      return Response.json({ data: { ok: true } });
    })(pedido(rota));
    expect(terceira.status).toBe(200);
    expect(corridas).toBe(2);

    // 200, 409 e 200: três ligações abertas, todas fechadas no fim.
    expect(contagem.ligacoes).toBe(3);
    await esperar(async () => (await ligacoesNaBase()) <= ligacoesAntes, 'ligações do withCron fechadas');
  });

  it('rotas diferentes em simultâneo: 200 + 200 (a tranca é por rota)', async () => {
    const rotaA = '/api/cron/teste-736-a';
    const rotaB = '/api/cron/teste-736-b';
    const fimA = diferida();
    const fimB = diferida();
    let corridas = 0;
    const handler = withCron(async (req) => {
      corridas += 1;
      await (req.nextUrl.pathname === rotaA ? fimA.promessa : fimB.promessa);
      return Response.json({ data: { rota: req.nextUrl.pathname } });
    });

    const a = handler(pedido(rotaA));
    await esperarTranca(rotaA);
    const b = handler(pedido(rotaB));
    await esperarTranca(rotaB);
    // As duas seguras ao mesmo tempo, cada uma pela sua sessão.
    expect(await sessoesComTranca(rotaA)).toBe(1);
    expect(await sessoesComTranca(rotaB)).toBe(1);
    expect(corridas).toBe(2);

    fimA.soltar();
    fimB.soltar();
    expect((await a).status).toBe(200);
    expect((await b).status).toBe(200);
    expect(await sessoesComTranca(rotaA)).toBe(0);
    expect(await sessoesComTranca(rotaB)).toBe(0);
  });

  it('handler que lança: a tranca é libertada, a ligação fecha, e a chamada seguinte dá 200', async () => {
    const rota = '/api/cron/teste-736-lanca';
    const ligacoesAntes = await ligacoesNaBase();

    const falha = await withCron(async () => {
      throw new Error('rebentou-736');
    })(pedido(rota));
    expect(falha.status).toBe(500);
    expect(await sessoesComTranca(rota)).toBe(0);
    await esperar(async () => (await ligacoesNaBase()) <= ligacoesAntes, 'ligação fechada depois do erro');

    // Repetido: o pg_stat_activity não acumula ligações.
    for (let i = 0; i < 5; i += 1) {
      const r = await withCron(async () => {
        throw new Error('rebentou-736');
      })(pedido(rota));
      expect(r.status).toBe(500);
    }
    await esperar(async () => (await ligacoesNaBase()) <= ligacoesAntes, 'nenhuma ligação acumulada');

    let corridas = 0;
    const seguinte = await withCron(async () => {
      corridas += 1;
      return Response.json({ data: { ok: true } });
    })(pedido(rota));
    expect(seguinte.status).toBe(200);
    expect(corridas).toBe(1);
    expect(await sessoesComTranca(rota)).toBe(0);
  });

  it('a chamada recusada com 409 também fecha a sua ligação', async () => {
    const rota = '/api/cron/teste-736-409';
    const fim = diferida();
    const GET = withCron(async () => {
      await fim.promessa;
      return Response.json({ data: { ok: true } });
    });
    const primeira = GET(pedido(rota));
    await esperarTranca(rota);
    const comPrimeira = await ligacoesNaBase();

    for (let i = 0; i < 3; i += 1) {
      expect((await GET(pedido(rota))).status).toBe(409);
    }
    await esperar(async () => (await ligacoesNaBase()) <= comPrimeira, 'ligações das recusas fechadas');

    fim.soltar();
    expect((await primeira).status).toBe(200);
  });

  it.each([
    ['com sucesso', 200, async () => Response.json({ data: { ok: true } })],
    [
      'a lançar',
      500,
      async () => {
        throw new Error('rebentou-736');
      },
    ],
  ] as const)(
    'a tranca é libertada explicitamente, antes de a ligação fechar (%s)',
    async (_caso, estado, handler) => {
      // Com um pooler (PgBouncer em modo sessão, proxy do fornecedor) o «desligar» do cliente
      // não termina a sessão no servidor: só o pg_advisory_unlock no finally liberta a rota.
      const rota = '/api/cron/teste-736-unlock';
      const fimEnd = diferida();
      contagem.segurarEnd = fimEnd.promessa;

      const chamada = withCron(handler)(pedido(rota));
      await esperar(async () => contagem.endChamado === 1, 'end() da ligação chamado');
      // A ligação continua aberta (end() retido) e a rota já tem de estar livre.
      expect(await sessoesComTranca(rota)).toBe(0);

      fimEnd.soltar();
      expect((await chamada).status).toBe(estado);
      expect(await sessoesComTranca(rota)).toBe(0);
    },
  );

  it('sem autenticação: 401, não abre ligação nenhuma nem tranca', async () => {
    const rota = '/api/cron/teste-736-401';
    let corridas = 0;
    const GET = withCron(async () => {
      corridas += 1;
      return Response.json({ data: { ok: true } });
    });
    const trancasAntes = await trancasAdvisory();

    const semHeader = await GET(pedido(rota, false));
    expect(semHeader.status).toBe(401);
    expect((await semHeader.json())?.error?.code).toBe('NAO_AUTENTICADO');

    const errado = new NextRequest(new URL(rota, BASE), {
      method: 'GET',
      headers: { authorization: 'Bearer outro' },
    });
    expect((await GET(errado)).status).toBe(401);

    delete process.env.CRON_SECRET;
    expect((await GET(pedido(rota))).status).toBe(401);

    expect(corridas).toBe(0);
    expect(contagem.ligacoes).toBe(0);
    expect(await trancasAdvisory()).toBe(trancasAntes);
  });
});
