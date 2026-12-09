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
export const prisma = prismaBase
  .$extends(tenantExtension)
  .$extends(createAuditExtension(prismaBase));

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prismaBase = prismaBase;
}
