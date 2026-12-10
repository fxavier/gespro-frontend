import 'server-only';
import { PrismaClient, type Prisma } from '@prisma/client';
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
const comTenant = prismaBase.$extends(tenantExtension);
const solto = comTenant.$extends(createAuditExtension({ solta: prismaBase }));

/**
 * `prisma.$transaction` (#749). Uma query extension não sabe, por API pública, se corre dentro de
 * uma transacção. Em vez de ler o `__internalParams` do Prisma, cada transacção abre-se num cliente
 * com a SUA `audit-extension`, ligada ao `tx` dela: o trilho e o `before` usam a mesma ligação da
 * escrita, e o rollback leva os dois.
 *
 * Só a forma de callback. Na de lista, a escrita auditada abriria a sua própria transacção e saía
 * do lote sem erro nenhum — por isso recusa-se.
 */
function transaccaoAuditada(corpo: unknown, opcoes?: Parameters<typeof prismaBase.$transaction>[1]): Promise<unknown> {
  if (typeof corpo !== 'function') {
    throw new Error('prisma.$transaction([...]) não é suportado no cliente estendido: usa a forma de callback');
  }
  let txActual: Prisma.TransactionClient | undefined;
  const cliente = comTenant.$extends(
    createAuditExtension({
      tx: () => {
        if (!txActual) throw new Error('auditoria: escrita antes de a transacção abrir');
        return txActual;
      },
    }),
  );
  return cliente.$transaction(async (tx) => {
    txActual = tx as unknown as Prisma.TransactionClient;
    return corpo(tx);
  }, opcoes);
}

/**
 * O tipo do cliente estendido: o do `PrismaClient`, menos o `$on`, que o `$extends` retira.
 * O `tx` dos dois clientes é o mesmo `Prisma.TransactionClient` (`TxClient`). A forma de lista do
 * `$transaction` continua no tipo — o `TransactionClient` exige-a — e é recusada em runtime (acima).
 */
export type ClienteEstendido = Omit<PrismaClient, '$on'>;

// Cast necessário (#748): as extensões de tenant e de auditoria só têm `query` — não acrescentam
// modelos, campos nem métodos, e cada operação devolve o mesmo que no cliente base — e a terceira só
// substitui o `$transaction`, com a mesma assinatura. O Prisma, porém, tipa o cliente estendido com outros
// genéricos (`Exact` em vez de `SelectSubset`), e o TypeScript não os relaciona em nenhum sentido;
// sem isto, cada `$transaction` precisava do seu cast.
// Outra extensão com `result`, `model` ou `client` deixa de caber neste tipo: revê-o nessa altura.
export const prisma = solto.$extends({
  name: 'transaccao-auditada',
  client: { $transaction: transaccaoAuditada as () => unknown },
}) as unknown as ClienteEstendido;

// Se o Prisma deixar de honrar a substituição, as escritas auditadas dentro de uma transacção
// passariam a correr fora dela. O processo não arranca nesse estado.
if ((prisma.$transaction as unknown) !== transaccaoAuditada) {
  throw new Error('client.ts: o Prisma não aplicou o $transaction auditado (#749)');
}

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prismaBase = prismaBase;
}
