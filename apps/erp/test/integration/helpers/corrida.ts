/**
 * Corridas deterministas contra Postgres real (#722) — molde de `caixa-fecho-tranca-558.test.ts`.
 *
 * Um teste de corrida com `Promise.all` sozinho é sorte: passa mesmo sem tranca, se o
 * entrelaçamento calhar bem. Aqui a tx do «árbitro» segura a linha disputada (`FOR UPDATE`),
 * lança os concorrentes, espera em `pg_stat_activity` até os ver bloqueados e só então liberta.
 *
 * Com a tranca do serviço, os concorrentes bloqueiam nela e, libertados, serializam-se.
 * Sem ela, leem o estado antigo sem esperar e bloqueiam mais à frente — na escrita da linha
 * segura ou na FK que a referencia — já com a leitura desactualizada na mão: o defeito
 * manifesta-se em todas as corridas, não só nas de azar.
 *
 * O árbitro tem um cliente (e um pool) próprio: os concorrentes podem ocupar o pool do serviço
 * inteiro, e o árbitro não pode ficar à espera de uma ligação para observar ou libertar.
 */
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { randomInt } from 'node:crypto';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Arbitro = any;

/** Cliente próprio do árbitro, ligado à base efémera da suite. */
export function criarArbitro(): Arbitro {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.INTEGRATION_DB_URL! }) });
}

/** NUIT de 9 dígitos aleatório (#783): derivado da hora colide entre ficheiros da mesma corrida. */
export function nuitAleatorio(): string {
  return String(randomInt(100_000_000, 1_000_000_000));
}

/** Espera até haver `n` ligações à espera de tranca (ou até `parar()`); devolve quantas viu. */
export async function esperarPorTranca(arbitro: Arbitro, n: number, parar: () => boolean = () => false): Promise<number> {
  let visto = 0;
  for (let i = 0; i < 100 && !parar(); i++) {
    const [{ c }] = await arbitro.$queryRaw<{ c: number }[]>`
      SELECT count(*)::int AS c FROM pg_stat_activity
      WHERE wait_event_type = 'Lock' AND datname = current_database()`;
    visto = c;
    if (c >= n) break;
    await new Promise((res) => setTimeout(res, 50));
  }
  return visto;
}

/**
 * Segura a linha `id` de `tabela` (`FOR UPDATE`) enquanto `concorrentes()` arrancam; espera até
 * ver `esperados` ligações bloqueadas (ou até todos os concorrentes terminarem) e liberta.
 * `tabela` é sempre um literal do teste, nunca input.
 */
export function comLinhaSegura<T>(
  arbitro: Arbitro,
  tabela: string,
  id: string,
  esperados: number,
  concorrentes: () => Promise<T>[],
): Promise<{ resultados: PromiseSettledResult<T>[]; bloqueados: number }> {
  return comTrancaSegura(
    arbitro,
    (tx) => tx.$queryRawUnsafe(`SELECT id FROM "${tabela}" WHERE id = $1 FOR UPDATE`, id),
    esperados,
    concorrentes,
  );
}

/** Como `comLinhaSegura`, com a tranca do árbitro à escolha (ex.: a advisory de um serviço). */
export async function comTrancaSegura<T>(
  arbitro: Arbitro,
  trancar: (tx: Arbitro) => Promise<unknown>,
  esperados: number,
  concorrentes: () => Promise<T>[],
): Promise<{ resultados: PromiseSettledResult<T>[]; bloqueados: number }> {
  let corridas!: Promise<PromiseSettledResult<T>[]>;
  let terminados = false;
  let bloqueados = 0;
  await arbitro.$transaction(
    async (tx: Arbitro) => {
      await trancar(tx);
      corridas = Promise.allSettled(concorrentes());
      corridas.then(() => {
        terminados = true;
      });
      bloqueados = await esperarPorTranca(arbitro, esperados, () => terminados);
    },
    { timeout: 60_000 },
  );
  return { resultados: await corridas, bloqueados };
}

/**
 * Como `comLinhaSegura`, mas lança os concorrentes EM FILA: cada um só arranca depois de o
 * anterior estar bloqueado. Fixa quem ganha a linha à saída — Postgres serve as trancas de
 * linha pela ordem de chegada —, para as corridas em que o defeito só se vê com uma ordem
 * (ex.: pagar antes de cancelar: sem tranca, o cancelar leu o estado anterior ao pagamento).
 */
export async function comLinhaSeguraEmFila<T>(
  arbitro: Arbitro,
  tabela: string,
  id: string,
  concorrentes: Array<() => Promise<T>>,
): Promise<{ resultados: PromiseSettledResult<T>[]; bloqueados: number }> {
  const corridas: Promise<PromiseSettledResult<T>>[] = [];
  let bloqueados = 0;
  await arbitro.$transaction(
    async (tx: Arbitro) => {
      await tx.$queryRawUnsafe(`SELECT id FROM "${tabela}" WHERE id = $1 FOR UPDATE`, id);
      for (const [i, arrancar] of concorrentes.entries()) {
        let terminou = false;
        const p = arrancar().then(
          (value) => ({ status: 'fulfilled', value }) as PromiseFulfilledResult<T>,
          (reason) => ({ status: 'rejected', reason }) as PromiseRejectedResult,
        );
        p.then(() => {
          terminou = true;
        });
        corridas.push(p);
        bloqueados = await esperarPorTranca(arbitro, i + 1, () => terminou);
      }
    },
    { timeout: 60_000 },
  );
  return { resultados: await Promise.all(corridas), bloqueados };
}

/** Código estável de uma recusa (`BusinessRuleError.code`), ou `undefined` se cumpriu. */
export const codigo = (r: PromiseSettledResult<unknown>): string | undefined =>
  r.status === 'rejected' ? (r.reason as { code?: string }).code ?? String((r.reason as Error)?.message) : undefined;
