/**
 * NUIT único para o `Tenant` de um teste de integração (#783).
 *
 * `Tenant.nuit` é `@unique` na base INTEIRA, e o container do Testcontainers é partilhado por todos os
 * ficheiros de uma corrida. Inventar o NUIT a partir da hora (`${Date.now()}`.slice(-9), `${TS}${seq}`…)
 * dava intervalos que se cruzavam entre ficheiros e a suite falhava ao acaso com `P2002 Tenant_nuit_key`.
 *
 * A garantia vem da própria base: uma sequência do Postgres, criada sob demanda na primeira chamada.
 * O `nextval` é atómico e nunca devolve o mesmo valor duas vezes, entre ficheiros, workers e transacções.
 *
 * Intervalo: 100000001–199999999 (9 dígitos, começa por 1). Fica de fora o 111111111, que o `validarNUIT`
 * recusa (dígitos todos iguais). Um NUIT FIXO de tenant num teste — só quando o próprio valor é o objecto
 * da asserção (ex.: um NUIT inválido) — tem de ficar FORA deste intervalo para não colidir com ele.
 */

/** O mínimo de um cliente Prisma de que o helper precisa (o `prismaBase`, um `PrismaClient` próprio ou um `tx`). */
export interface ClienteComSql {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): PromiseLike<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): PromiseLike<number>;
}

const SEQUENCIA = 'test_nuit_seq';
export const NUIT_TESTE_MIN = 100_000_001;
export const NUIT_TESTE_MAX = 199_999_999;

const criadas = new WeakSet<object>();

async function garantirSequencia(db: ClienteComSql): Promise<void> {
  if (criadas.has(db)) return;
  try {
    await db.$executeRawUnsafe(
      `CREATE SEQUENCE IF NOT EXISTS "${SEQUENCIA}" START ${NUIT_TESTE_MIN} MINVALUE ${NUIT_TESTE_MIN} MAXVALUE ${NUIT_TESTE_MAX} NO CYCLE`,
    );
  } catch (e) {
    // Duas criações concorrentes com `IF NOT EXISTS` podem colidir no catálogo (23505/42P07): a outra ganhou.
    const msg = e instanceof Error ? e.message : String(e);
    if (!/already exists|duplicate key|23505|42P07/.test(msg)) throw e;
  }
  criadas.add(db);
}

/** Devolve um NUIT de 9 dígitos, válido para `validarNUIT`, que nenhum outro teste da corrida recebe. */
export async function nuitUnico(db: ClienteComSql): Promise<string> {
  await garantirSequencia(db);
  for (;;) {
    const [linha] = await db.$queryRawUnsafe<Array<{ n: bigint | number | string }>>(
      `SELECT nextval('"${SEQUENCIA}"') AS n`,
    );
    const nuit = String(linha.n);
    if (!/^(\d)\1{8}$/.test(nuit)) return nuit;
  }
}
