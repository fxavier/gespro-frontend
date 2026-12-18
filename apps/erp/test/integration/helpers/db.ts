/**
 * O tipo do `db` das fixtures de integração (#896).
 *
 * Os testes criavam `ContaPGC`, `User`, `Tenant`… num `db` tipado como `any`: quando o schema ganhava um
 * campo obrigatório, o `tsc` não acusava e o teste só falhava a correr (foi a causa do #67). Com este tipo,
 * uma fixture que deixe de bater com o schema parte o `tsc --noEmit`.
 *
 * `DbIntegracao` é o `prismaBase` (ou um `PrismaClient` próprio sobre o adaptador do container) e
 * `TxIntegracao` o `tx` das suas transacções — o mesmo `Prisma.TransactionClient` que os serviços recebem.
 */
import type { Prisma, PrismaClient } from '@prisma/client';

export type DbIntegracao = PrismaClient;
export type TxIntegracao = Prisma.TransactionClient;

/** O que as contagens por modelo usam de um delegate escolhido pelo nome. */
export interface DelegateContavel {
  count(args: { where: object }): Promise<number>;
}

/**
 * O delegate de um modelo pelo nome que o `Prisma.dmmf` dá (`ContaPGC` → `db.contaPGC`). O nome só se conhece em
 * runtime, por isso o `tsc` não o resolve: fica tipada a única operação que os testes lhe pedem.
 */
export function delegateDe(db: DbIntegracao, modelo: string): DelegateContavel {
  return (db as unknown as Record<string, DelegateContavel>)[modelo.charAt(0).toLowerCase() + modelo.slice(1)];
}
