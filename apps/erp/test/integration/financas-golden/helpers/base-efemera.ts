// Importado PRIMEIRO por cada oráculo golden (#718): aponta o `prismaBase` ao Postgres
// efémero antes de `@/server/db/client` ser avaliado (ele lê DATABASE_URL no import).
// Os imports avaliam-se pela ordem em que aparecem, por isso este tem de ser o primeiro.
if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

/** Sem Docker/Testcontainers (só localmente — no CI o globalSetup rebenta), saltam. */
export const semBaseEfemera =
  process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;
