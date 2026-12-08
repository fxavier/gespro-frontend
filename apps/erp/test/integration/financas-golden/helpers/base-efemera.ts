// Importado PRIMEIRO por cada oráculo golden (#718): aponta o `prismaBase` à base
// `gespro_golden` do container efémero antes de `@/server/db/client` ser avaliado (ele lê
// DATABASE_URL no import; a ligação só abre na primeira query, depois do beforeAll que
// cria a base). Os imports avaliam-se pela ordem em que aparecem: este tem de ser o primeiro.
import { urlBaseGolden } from './seed-demo-ancorado';

const url = urlBaseGolden();
if (url) {
  process.env.DATABASE_URL = url;
  process.env.DIRECT_URL = url;
}

/** Sem Docker/Testcontainers (só localmente — no CI o globalSetup rebenta), saltam. */
export const semBaseEfemera = process.env.SKIP_INTEGRATION === 'true' || !url;
