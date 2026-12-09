import 'server-only';
import type { Prisma } from '@prisma/client';

/**
 * Apaga um tenant e TUDO o que é dele, na transacção do chamador (#42).
 *
 * Os modelos de domínio têm `tenantId` escalar, sem FK para `Tenant` — um `tenant.delete` não os
 * leva, e as FKs de `auth.prisma` (RESTRICT) recusam-no enquanto houver `User`/`Role`. Por isso:
 * as duas junções sem `tenantId` (`UserRole`, `RolePermission`), depois toda a tabela com coluna
 * `tenantId` (lida do `information_schema`: um modelo novo entra sozinho), e por fim o `Tenant`.
 * A ordem das FKs entre tabelas não está escrita: cada passagem apaga o que puder, e as tabelas
 * ainda referenciadas (23503) ficam para a seguinte, dentro de um SAVEPOINT. Sem progresso numa
 * passagem inteira ⇒ lança, e o chamador desfaz tudo.
 *
 * O trilho (`AuditLog`) é append-only na base (#749): abre-se aqui a única passagem de produção para o
 * apagar — só DELETE, só deste tenant, só nesta transacção — e fecha-se logo a seguir.
 *
 * Mesmo algoritmo do `limparTenant` dos E2E (`e2e/helpers/db.ts`, oráculo #373), que corre por
 * `pg` fora da app e não pode importar isto.
 *
 * Devolve o número de linhas apagadas por tabela (só as > 0), `Tenant` incluído.
 */
export async function apagarTenantEmTx(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<Record<string, number>> {
  const apagadas: Record<string, number> = {};
  const somar = (tabela: string, n: number) => {
    if (n > 0) apagadas[tabela] = (apagadas[tabela] ?? 0) + n;
  };

  await tx.$executeRaw`SELECT set_config('gespro.apagar_trilho_do_tenant', ${tenantId}, true)`;

  somar(
    'UserRole',
    await tx.$executeRaw`DELETE FROM "UserRole" WHERE "userId" IN (SELECT id FROM "User" WHERE "tenantId" = ${tenantId})`,
  );
  somar(
    'RolePermission',
    await tx.$executeRaw`DELETE FROM "RolePermission" WHERE "roleId" IN (SELECT id FROM "Role" WHERE "tenantId" = ${tenantId})`,
  );

  const tabelas = await tx.$queryRaw<{ table_name: string }[]>`
    SELECT c.table_name FROM information_schema.columns c
      JOIN information_schema.tables t
        ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
     WHERE c.table_schema = current_schema() AND c.column_name = 'tenantId'
     ORDER BY c.table_name`;
  let pendentes = tabelas.map((t) => t.table_name);

  while (pendentes.length > 0) {
    const bloqueadas: string[] = [];
    let ultimoErro: unknown = null;
    for (const tabela of pendentes) {
      await tx.$executeRawUnsafe('SAVEPOINT apagar_tenant');
      try {
        // Nome de tabela vem do information_schema (nunca do utilizador); o valor vai por parâmetro.
        somar(tabela, await tx.$executeRawUnsafe(`DELETE FROM "${tabela}" WHERE "tenantId" = $1`, tenantId));
        await tx.$executeRawUnsafe('RELEASE SAVEPOINT apagar_tenant');
      } catch (e) {
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT apagar_tenant');
        if (!violacaoDeFk(e)) throw e;
        bloqueadas.push(tabela);
        ultimoErro = e;
      }
    }
    if (bloqueadas.length === pendentes.length) {
      throw new Error(
        `apagarTenant sem progresso — ainda referenciadas: ${bloqueadas.join(', ')} (${(ultimoErro as Error)?.message})`,
      );
    }
    pendentes = bloqueadas;
  }
  await tx.$executeRaw`SELECT set_config('gespro.apagar_trilho_do_tenant', '', true)`;

  somar('Tenant', await tx.$executeRaw`DELETE FROM "Tenant" WHERE id = ${tenantId}`);
  return apagadas;
}

/** 23503 (foreign_key_violation). Forma real (Prisma 7 + adapter-pg, raw): P2010 com
 *  `meta.driverAdapterError.cause.originalCode = '23503'` — provado em expurgo-tenant-42. */
function violacaoDeFk(e: unknown): boolean {
  const causa = (e as { meta?: { driverAdapterError?: { cause?: { originalCode?: string } } } })?.meta
    ?.driverAdapterError?.cause;
  return causa?.originalCode === '23503';
}
