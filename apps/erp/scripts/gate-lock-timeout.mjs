#!/usr/bin/env node
/**
 * Gate CI (#734): migração com DDL que tranca tabelas sem `SET lock_timeout`.
 *
 * Um `ALTER TABLE` à espera de tranca bloqueia a tabela inteira enquanto espera — com a versão
 * anterior ainda a servir, é indisponibilidade até ao `preDeployTimeoutSeconds`. Com
 * `SET lock_timeout = '5s';` no topo, a migração falha depressa e o deploy repete-se.
 *
 * Só as migrações a partir de `DESDE` (as anteriores já foram aplicadas e não se reescrevem).
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DESDE = '20261209000000';
const DDL = /\b(ALTER\s+TABLE|ALTER\s+TYPE|DROP\s+TABLE|CREATE\s+(UNIQUE\s+)?INDEX|DROP\s+INDEX|TRUNCATE)\b/i;
const LOCK = /\bSET\s+(LOCAL\s+)?lock_timeout\b/i;

const dir = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'prisma', 'migrations');
const violacoes = readdirSync(dir)
  .filter((m) => m >= DESDE && existsSync(join(dir, m, 'migration.sql')))
  .filter((m) => {
    const sql = readFileSync(join(dir, m, 'migration.sql'), 'utf8').replace(/--.*$/gm, '');
    return DDL.test(sql) && !LOCK.test(sql);
  });

console.log('Gate: migrações com DDL sem lock_timeout');
if (violacoes.length === 0) {
  console.log('✓ Nenhuma violação.');
} else {
  console.error(`✗ ${violacoes.length} migração(ões) sem \`SET lock_timeout\`:`);
  for (const m of violacoes) console.error(`  - ${m}/migration.sql`);
  console.error("\nRESOLUÇÃO: primeira linha da migração: SET lock_timeout = '5s';");
  process.exit(1);
}
