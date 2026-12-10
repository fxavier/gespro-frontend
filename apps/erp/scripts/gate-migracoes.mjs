#!/usr/bin/env node
/**
 * Gate CI (#759, RES-09): migração de *contract* sem o marcador do *expand*.
 *
 * O `preDeploy` migra com a versão anterior ainda a servir (#574, `.railway/railway.ts`), e não
 * há migrações de reversão: durante a troca, as réplicas antigas correm sobre o schema novo. Uma
 * coluna removida ou renomeada dá 500 até a troca acabar, e o único rollback é um restauro.
 * Por isso o DDL que parte a versão anterior só entra numa migração que declare
 * `-- contract: #<n>` — o PR/issue do *expand* que já deixou de usar o que esta remove, e que já
 * está em produção (regra expand/contract, `docker-entrypoint.sh`; runbook `deploy-railway.md`).
 *
 * Contam como contract (partem o código anterior):
 *   - `ALTER TABLE … DROP [COLUMN]`            — SELECT/INSERT antigos nomeiam a coluna
 *   - `ALTER TABLE … RENAME [COLUMN] a TO b`   — idem
 *   - `ALTER TABLE … RENAME TO t`              — a tabela muda de nome
 *   - `ALTER TABLE … ALTER [COLUMN] … SET NOT NULL` — INSERT antigos não a preenchem
 *   - `ALTER TABLE … ALTER [COLUMN] … [SET DATA] TYPE` — o cliente antigo lê/escreve o tipo velho
 *   - `ALTER TABLE … ADD [COLUMN] … NOT NULL` sem `DEFAULT` (nem `GENERATED`/serial) — idem
 *   - `DROP TABLE`
 *   - `ALTER TYPE … RENAME VALUE` e `ALTER TYPE … RENAME TO` — o Prisma faz cast para o enum
 *     pelo nome (`::"Tipo"`) e lê os valores pelo nome
 *
 * Ficam de fora, de propósito (o código anterior continua a funcionar):
 *   - `DROP INDEX`, `ALTER INDEX … RENAME`, `RENAME CONSTRAINT`, `DROP CONSTRAINT` — o cliente
 *     não nomeia índices nem restrições; tirar uma restrição só alarga o que a base aceita.
 *   - `DROP TYPE` — só passa com nenhuma coluna a usar o tipo, logo vem depois de um
 *     `DROP COLUMN`/`TYPE`, que já é apanhado (e o padrão do Prisma para tirar um valor de enum
 *     começa por `ALTER TYPE … RENAME TO "…_old"`, também apanhado).
 *   - `ALTER TYPE … ADD VALUE` — é *expand*.
 *   - `ALTER COLUMN … DROP DEFAULT`, `ADD CONSTRAINT`/`UNIQUE`/`FOREIGN KEY`, `TRUNCATE`, `DROP
 *     FUNCTION/VIEW` — partem o código antigo só em casos raros e o `migrate diff` gera os dois
 *     primeiros em mudanças inofensivas; o gate quer ruído zero, não cobertura total.
 *
 * Comentários (`--`, `/* *\/`), literais (`'…'`, `$tag$…$tag$` — corpos de funções) e o
 * conteúdo de identificadores entre aspas são ignorados; uma instrução pode ocupar várias
 * linhas; um `ALTER TABLE` com várias acções separadas por vírgulas é visto acção a acção.
 * O marcador vale para o ficheiro inteiro.
 *
 * Só as migrações POSTERIORES a `ATE` (inclusive: a última no `origin/main` quando o gate
 * nasceu, 2026-12-10). As anteriores já foram aplicadas e não se reescrevem — entre elas os
 * contracts que motivaram a issue (`20261013150000_catalogo_planos`, `…_renomear_conta_pai_…`,
 * `…_exercicio_e_periodo_contabilistico`).
 *
 * Uso: node scripts/gate-migracoes.mjs [dir-de-migracoes]
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ATE = '20261210130000';
const MARCADOR = /^[ \t]*--[ \t]*contract:[ \t]*#\d+\b/im;

/**
 * Tira comentários e literais e esvazia identificadores entre aspas (ficam `""`), para que
 * palavras-chave dentro deles não contem e `;`/`,` dentro deles não partam nada.
 */
function limpar(sql) {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const n = sql[i + 1];
    if (c === '-' && n === '-') {
      const fim = sql.indexOf('\n', i);
      i = fim === -1 ? sql.length : fim;
    } else if (c === '/' && n === '*') {
      const fim = sql.indexOf('*/', i + 2);
      i = fim === -1 ? sql.length : fim + 2;
      out += ' ';
    } else if (c === "'") {
      i++;
      while (i < sql.length && !(sql[i] === "'" && sql[i + 1] !== "'")) i += sql[i] === "'" ? 2 : 1;
      i++;
      out += "''";
    } else if (c === '"') {
      i++;
      while (i < sql.length && !(sql[i] === '"' && sql[i + 1] !== '"')) i += sql[i] === '"' ? 2 : 1;
      i++;
      out += '""';
    } else if (c === '$') {
      const tag = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (tag) {
        const fim = sql.indexOf(tag[0], i + tag[0].length);
        i = fim === -1 ? sql.length : fim + tag[0].length;
        out += "''";
      } else {
        out += c;
        i++;
      }
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Parte por `sep` ao nível zero de parênteses (literais e aspas já estão vazios). */
function partir(texto, sep) {
  const partes = [];
  let nivel = 0;
  let atual = '';
  for (const c of texto) {
    if (c === '(') nivel++;
    else if (c === ')') nivel--;
    if (c === sep && nivel === 0) {
      partes.push(atual);
      atual = '';
    } else atual += c;
  }
  partes.push(atual);
  return partes.map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

const NOME = String.raw`(?:""|[A-Za-z_][\w$]*)(?:\s*\.\s*(?:""|[A-Za-z_][\w$]*))?`;
const ALTER_TABLE = new RegExp(String.raw`^ALTER TABLE (?:IF EXISTS )?(?:ONLY )?${NOME} ?\*? (.*)$`, 'i');

/** Devolve a descrição de cada acção destrutiva numa instrução já limpa. */
function destrutivas(instr) {
  const achados = [];
  if (/^DROP TABLE\b/i.test(instr)) achados.push('DROP TABLE');
  if (/^ALTER TYPE\b.*\bRENAME VALUE\b/i.test(instr)) achados.push('ALTER TYPE … RENAME VALUE');
  if (/^ALTER TYPE (?:IF EXISTS )?\S+ RENAME TO\b/i.test(instr)) achados.push('ALTER TYPE … RENAME TO');
  const m = ALTER_TABLE.exec(instr);
  if (!m) return achados;
  for (const accao of partir(m[1], ',')) {
    if (/^DROP (?!CONSTRAINT\b)/i.test(accao)) achados.push('DROP COLUMN');
    else if (/^RENAME TO\b/i.test(accao)) achados.push('RENAME TO (tabela)');
    else if (/^RENAME (?!CONSTRAINT\b)/i.test(accao)) achados.push('RENAME COLUMN');
    else if (/^ALTER (?:COLUMN )?\S+ SET NOT NULL\b/i.test(accao)) achados.push('ALTER COLUMN … SET NOT NULL');
    else if (/^ALTER (?:COLUMN )?\S+ (?:SET DATA )?TYPE\b/i.test(accao)) achados.push('ALTER COLUMN … TYPE');
    else if (
      /^ADD (?:COLUMN )?(?!CONSTRAINT\b|PRIMARY\b|UNIQUE\b|FOREIGN\b|CHECK\b|EXCLUDE\b)/i.test(accao) &&
      /\bNOT NULL\b/i.test(accao) &&
      !/\b(?:DEFAULT|GENERATED|(?:SMALL|BIG)?SERIAL\d?)\b/i.test(accao)
    )
      achados.push('ADD COLUMN … NOT NULL sem DEFAULT');
  }
  return achados;
}

const dir = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'prisma', 'migrations');
const violacoes = [];
for (const m of readdirSync(dir).sort()) {
  const ficheiro = join(dir, m, 'migration.sql');
  if (!(m.slice(0, 14) > ATE) || !existsSync(ficheiro)) continue;
  const sql = readFileSync(ficheiro, 'utf8');
  if (MARCADOR.test(sql)) continue;
  const achados = partir(limpar(sql), ';').flatMap(destrutivas);
  if (achados.length > 0) violacoes.push({ m, achados: [...new Set(achados)] });
}

console.log('Gate: migrações de contract sem `-- contract: #<n>` (#759)');
if (violacoes.length === 0) {
  console.log('✓ Nenhuma violação.');
} else {
  console.error(`✗ ${violacoes.length} migração(ões) com DDL que parte a versão anterior, sem marcador:`);
  for (const { m, achados } of violacoes) console.error(`  - ${m}/migration.sql: ${achados.join(', ')}`);
  console.error(
    '\nRESOLUÇÃO: durante o deploy a versão anterior serve sobre o schema novo. Faz primeiro o' +
      '\n*expand* (código que já não usa o que vais remover, ou coluna nova com DEFAULT), põe-o em' +
      '\nprodução, e só depois o *contract* — com `-- contract: #<PR do expand>` na migração.' +
      '\nVer docs/runbooks/deploy-railway.md §Migrações: expand/contract e reversão.',
  );
  process.exit(1);
}
