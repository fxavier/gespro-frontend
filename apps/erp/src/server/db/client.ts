import 'server-only';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { tenantExtension } from './tenant-extension';
import { createAuditExtension } from './audit-extension';

// #734: tectos do Postgres. Sem eles, com o pool esgotado ou a base lenta, cada pedido (o
// `/api/ready` incluído) espera indefinidamente.
// - `max`: ligações por RÉPLICA — o total é max × réplicas e tem de caber no `max_connections` da
//   base, com folga para migrações e consola (dimensionamento em `.env.example`, DATABASE_POOL_MAX).
// - `connectionTimeoutMillis`: quanto se espera por uma ligação livre antes de falhar.
// - `statement_timeout`: nenhuma instrução da app corre mais de 30 s (0 desliga — scripts longos).
const statementTimeout = Number(process.env.DATABASE_STATEMENT_TIMEOUT_MS ?? 30_000);
const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.DATABASE_POOL_MAX) || 10,
  connectionTimeoutMillis: 5_000,
  ...(statementTimeout > 0 ? { statement_timeout: statementTimeout } : {}),
});

const globalForPrisma = globalThis as unknown as {
  prismaBase?: PrismaClient;
};

// Cliente base (sem isolamento) — só para autenticação, reset de password e
// seed, onde o tenant ainda não está resolvido. Tudo o resto usa `prisma`.
export const prismaBase = globalForPrisma.prismaBase ?? new PrismaClient({ adapter });

// Cliente estendido: multi-tenant + auditoria.
// A ordem importa: tenantExtension injeta tenantId → auditExtension lê o contexto.
const prismaEstendido = prismaBase
  .$extends(tenantExtension)
  .$extends(createAuditExtension(prismaBase));

/**
 * O tipo do cliente estendido: o do `PrismaClient`, menos o `$on`, que o `$extends` retira.
 * O `tx` dos dois clientes passa a ser o mesmo `Prisma.TransactionClient` (`TxClient`).
 */
export type ClienteEstendido = Omit<PrismaClient, '$on'>;

// Cast necessário e único (#748): as duas extensões só têm `query` — não acrescentam modelos,
// campos nem métodos, e cada operação devolve o mesmo que no cliente base. O Prisma, porém,
// tipa o cliente estendido com outros genéricos (`Exact` em vez de `SelectSubset`), e o TypeScript
// não os relaciona em nenhum sentido; sem isto, cada `$transaction` precisava do seu cast.
// Uma extensão com `result`, `model` ou `client` deixa de caber neste tipo: revê-o nessa altura.
export const prisma = prismaEstendido as unknown as ClienteEstendido;

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prismaBase = prismaBase;
}
