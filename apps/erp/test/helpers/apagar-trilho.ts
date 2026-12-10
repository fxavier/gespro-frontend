/**
 * Limpeza do `AuditLog` nos testes (#749) — o ÚNICO sítio dos testes que abre a passagem do trigger.
 *
 * A tabela é append-only na base: um `deleteMany` simples falha. A passagem
 * (`gespro.apagar_trilho_do_tenant`) vale para UM tenant e só até ao fim da transacção. Aqui abre-se na
 * mesma instrução do DELETE, que é uma transacção por si: serve o `prismaBase`, o `tx` e o cliente `pg`
 * dos E2E, e nada fica aberto na ligação devolvida ao pool.
 */
type ClientePrisma = { $executeRawUnsafe(sql: string, ...valores: unknown[]): Promise<number> };
type ClientePg = { query(sql: string, valores: unknown[]): Promise<{ rowCount: number | null }> };

const SQL = `
  WITH passagem AS MATERIALIZED (SELECT set_config('gespro.apagar_trilho_do_tenant', $1, true) AS tenant)
  DELETE FROM "AuditLog" a USING passagem p
   WHERE a."tenantId" = p.tenant AND ($2::text IS NULL OR a."entityId" = $2::text)`;

/** Apaga o trilho dos tenants (ou só o de uma entidade deles). Devolve o número de linhas apagadas. */
export async function apagarTrilho(
  db: ClientePrisma | ClientePg,
  tenantIds: string | readonly string[],
  entidadeId: string | null = null,
): Promise<number> {
  let apagadas = 0;
  for (const tenantId of typeof tenantIds === 'string' ? [tenantIds] : tenantIds) {
    apagadas +=
      '$executeRawUnsafe' in db
        ? await db.$executeRawUnsafe(SQL, tenantId, entidadeId)
        : ((await db.query(SQL, [tenantId, entidadeId])).rowCount ?? 0);
  }
  return apagadas;
}
