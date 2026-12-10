/**
 * Linha mínima válida de QUALQUER tabela, derivada do catálogo do Postgres (#749).
 *
 * Serve os testes que percorrem modelos por lista: um modelo novo entra sozinho, sem fixture à mão.
 * Preenche só as colunas obrigatórias sem omissão e cria, por SQL, as linhas-mãe das FKs obrigatórias.
 * (O `Prisma.dmmf` do runtime não diz o que é obrigatório nem traz as FKs — por isso o catálogo.)
 */
import { randomUUID } from 'node:crypto';

type Db = {
  $queryRawUnsafe<T = unknown>(sql: string, ...v: unknown[]): PromiseLike<T>;
  $executeRawUnsafe(sql: string, ...v: unknown[]): PromiseLike<number>;
};
export type Coluna = { nome: string; obrigatoria: boolean; udt: string; tipo: string; enumerado: string | null; mae: string | null };
export type Linha = Record<string, unknown>;

/** Colunas da tabela, com o primeiro valor do enum e a tabela-mãe da FK, quando os há. */
export async function colunas(db: Db, tabela: string): Promise<Coluna[]> {
  return db.$queryRawUnsafe<Coluna[]>(
    `SELECT a.attname::text AS nome,
            (a.attnotnull AND NOT a.atthasdef) AS obrigatoria,
            t.typname::text AS udt, t.typtype::text AS tipo,
            (SELECT e.enumlabel::text FROM pg_enum e WHERE e.enumtypid = t.oid ORDER BY e.enumsortorder LIMIT 1) AS enumerado,
            (SELECT c.confrelid::regclass::text FROM pg_constraint c
              WHERE c.conrelid = a.attrelid AND c.contype = 'f' AND c.conkey = ARRAY[a.attnum]
              ORDER BY c.oid LIMIT 1) AS mae
       FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid
      WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY a.attnum`,
    `"${tabela}"`,
  );
}

let seq = 0;

/** Um valor novo para a coluna: diferente a cada chamada, excepto em enums e booleanos. */
export function valorPara(c: Coluna): unknown {
  seq += 1;
  if (c.enumerado) return c.enumerado;
  switch (c.udt) {
    case 'text':
      return `v${seq}-${randomUUID()}`;
    case 'int4':
      return 3000 + seq;
    case 'numeric':
      return '1';
    case 'bool':
      return false;
    case 'timestamp':
      return new Date(Date.UTC(2031, 0, 1, 0, 0, seq));
    case 'jsonb':
      return {};
    default:
      throw new Error(`linha-minima: tipo sem valor (${c.nome}: ${c.udt})`);
  }
}

/** Os dados de uma linha de `tabela` no tenant, com as linhas-mãe já criadas. Não a insere. */
export async function dadosMinimos(db: Db, tabela: string, tenantId: string): Promise<Linha> {
  const linha: Linha = {};
  for (const c of await colunas(db, tabela)) {
    if (c.nome === 'tenantId') linha.tenantId = tenantId;
    else if (!c.obrigatoria) continue;
    else if (c.mae) linha[c.nome] = (await inserirLinha(db, c.mae.replaceAll('"', ''), tenantId)).id;
    else linha[c.nome] = valorPara(c);
  }
  return linha;
}

async function inserirLinha(db: Db, tabela: string, tenantId: string): Promise<Linha> {
  const linha = await dadosMinimos(db, tabela, tenantId);
  const nomes = Object.keys(linha).map((n) => `"${n}"`).join(', ');
  await db.$executeRawUnsafe(
    `INSERT INTO "${tabela}" (${nomes}) SELECT ${nomes} FROM jsonb_populate_record(NULL::"${tabela}", $1::jsonb)`,
    JSON.stringify(linha),
  );
  return linha;
}
