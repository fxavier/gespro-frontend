/**
 * Limpeza do `AuditLog` (#749) e da evidência do ciclo (#838) nos testes — o ÚNICO sítio dos testes que
 * abre a passagem do trigger.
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

/**
 * A mesma passagem guarda a evidência do ciclo contabilístico (#838): `FechoPeriodo`,
 * `ReaberturaPeriodo` e `EncerramentoExercicio` também só se apagam com ela aberta.
 */
const TABELAS_EVIDENCIA = ['EncerramentoExercicio', 'FechoPeriodo', 'ReaberturaPeriodo'] as const;

const sqlEvidencia = (tabela: (typeof TABELAS_EVIDENCIA)[number]) => `
  WITH passagem AS MATERIALIZED (SELECT set_config('gespro.apagar_trilho_do_tenant', $1, true) AS tenant)
  DELETE FROM "${tabela}" e USING passagem p WHERE e."tenantId" = p.tenant`;

/** Apaga a evidência do ciclo (fechos, reaberturas de período, encerramentos) dos tenants. */
export async function apagarEvidenciaDoCiclo(
  db: ClientePrisma | ClientePg,
  tenantIds: string | readonly string[],
): Promise<number> {
  let apagadas = 0;
  for (const tenantId of typeof tenantIds === 'string' ? [tenantIds] : tenantIds) {
    for (const tabela of TABELAS_EVIDENCIA) {
      apagadas +=
        '$executeRawUnsafe' in db
          ? await db.$executeRawUnsafe(sqlEvidencia(tabela), tenantId)
          : ((await db.query(sqlEvidencia(tabela), [tenantId])).rowCount ?? 0);
    }
  }
  return apagadas;
}

/**
 * Abre a passagem para o resto da transacção JÁ ABERTA pelo chamador (`BEGIN` no `pg`) — para uma
 * limpeza genérica de todas as tabelas do tenant (`limparTenant` dos E2E). Fecha-se sozinha no
 * COMMIT/ROLLBACK; fora de uma transacção não serviria de nada (vale só para a própria instrução).
 */
export async function abrirPassagemNaTx(db: ClientePg, tenantId: string): Promise<void> {
  await db.query(`SELECT set_config('gespro.apagar_trilho_do_tenant', $1, true)`, [tenantId]);
}
