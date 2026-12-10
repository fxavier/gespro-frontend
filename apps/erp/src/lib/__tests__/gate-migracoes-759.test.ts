/**
 * Oráculo do gate `scripts/gate-migracoes.mjs` (#759, RES-09): uma migração nova com DDL de
 * *contract* (parte a versão anterior, que continua a servir durante o deploy) tem de declarar
 * `-- contract: #<n>`; sem ele, o gate falha o merge.
 *
 * CAIXA PRETA: cada caso monta um directório de migrações temporário (o gate aceita-o como
 * `argv[2]`), corre o gate e afirma o código de saída e o nome da migração denunciada.
 * A data de corte é lida do próprio gate (`ATE`) para as fixtures caírem dos dois lados dela.
 *
 * Escrito pelo VERIFICADOR distinto; quem escreve o gate não escreve isto.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const ERP = fileURLToPath(new URL('../../../', import.meta.url));
const CAMINHO_GATE = join(ERP, 'scripts/gate-migracoes.mjs');
const MIGRACOES_REAIS = join(ERP, 'prisma/migrations');
const ATE = /const ATE = '(\d{14})'/.exec(readFileSync(CAMINHO_GATE, 'utf8'))?.[1];

/** Carimbo 14 dígitos deslocado `dias` em relação ao corte (mesma hora do corte). */
function carimbo(dias: number): string {
  const a = ATE!;
  const d = new Date(
    Date.UTC(+a.slice(0, 4), +a.slice(4, 6) - 1, +a.slice(6, 8) + dias, +a.slice(8, 10), +a.slice(10, 12), +a.slice(12, 14)),
  );
  return d.toISOString().replace(/\D/g, '').slice(0, 14);
}
/** Um segundo depois do corte. */
function logoDepois(): string {
  const a = ATE!;
  const d = new Date(
    Date.UTC(+a.slice(0, 4), +a.slice(4, 6) - 1, +a.slice(6, 8), +a.slice(8, 10), +a.slice(10, 12), +a.slice(12, 14) + 1),
  );
  return d.toISOString().replace(/\D/g, '').slice(0, 14);
}
const ANTES = carimbo(-1);
const DEPOIS = carimbo(1);

const criados: string[] = [];
afterAll(() => {
  for (const d of criados) rmSync(d, { recursive: true, force: true });
});

function correrGate(migracoes: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-migracoes-759-'));
  criados.push(dir);
  for (const [nome, sql] of Object.entries(migracoes)) {
    mkdirSync(join(dir, nome), { recursive: true });
    writeFileSync(join(dir, nome, 'migration.sql'), sql);
  }
  writeFileSync(join(dir, 'migration_lock.toml'), 'provider = "postgresql"\n');
  const r = spawnSync(process.execPath, [CAMINHO_GATE, dir], { encoding: 'utf8' });
  return { codigo: r.status, saida: `${r.stdout}\n${r.stderr}` };
}

function correrReal() {
  const r = spawnSync(process.execPath, [CAMINHO_GATE], { encoding: 'utf8' });
  return { codigo: r.status, saida: `${r.stdout}\n${r.stderr}` };
}

const LT = "SET lock_timeout = '5s';\n";

/** Cada padrão de contract, como o Prisma (ou um humano) o escreveria. */
const CONTRACTS: Record<string, string> = {
  drop_column: 'ALTER TABLE "Venda" DROP COLUMN "nota";',
  drop_sem_column: 'ALTER TABLE "Venda" DROP "nota";',
  drop_column_if_exists: 'ALTER TABLE "Venda" DROP COLUMN IF EXISTS "nota";',
  rename_column: 'ALTER TABLE "Venda" RENAME COLUMN "nota" TO "observacao";',
  rename_sem_column: 'ALTER TABLE "Venda" RENAME "nota" TO "observacao";',
  rename_tabela: 'ALTER TABLE "Venda" RENAME TO "VendaPOS";',
  set_not_null: 'ALTER TABLE "Venda" ALTER COLUMN "nota" SET NOT NULL;',
  set_not_null_sem_column: 'ALTER TABLE "Venda" ALTER "nota" SET NOT NULL;',
  set_data_type: 'ALTER TABLE "Venda" ALTER COLUMN "total" SET DATA TYPE DECIMAL(65,30);',
  type: 'ALTER TABLE "Venda" ALTER COLUMN "total" TYPE INTEGER USING ("total"::integer);',
  add_not_null: 'ALTER TABLE "Venda" ADD COLUMN "nota" TEXT NOT NULL;',
  add_not_null_sem_column: 'ALTER TABLE "Venda" ADD "nota" TEXT NOT NULL;',
  drop_table: 'DROP TABLE "Venda";',
  drop_table_if_exists: 'DROP TABLE IF EXISTS "Venda";',
  enum_rename_value: `ALTER TYPE "EstadoVenda" RENAME VALUE 'ABERTA' TO 'EM_CURSO';`,
  enum_rename_to: 'ALTER TYPE "EstadoVenda" RENAME TO "EstadoVenda_old";',
  // Formas que o Prisma ou um humano produzem e que o gate tem de ver na mesma.
  alter_only: 'ALTER TABLE ONLY "Venda" DROP COLUMN "nota";',
  alter_if_exists: 'ALTER TABLE IF EXISTS "Venda" DROP COLUMN "nota";',
  alter_if_exists_only: 'ALTER TABLE IF EXISTS ONLY "Venda" DROP COLUMN "nota";',
  schema_qualificado: 'ALTER TABLE "public"."Venda" DROP COLUMN "nota";',
  schema_sem_aspas: 'ALTER TABLE public.venda DROP COLUMN nota;',
  minusculas: 'alter table "Venda" drop column "nota";',
  tabs_e_linhas: 'ALTER\tTABLE\n  "Venda"\n\tDROP\n  COLUMN "nota"\n;',
  crlf: 'ALTER TABLE "Venda"\r\n  ALTER COLUMN "nota" SET NOT NULL;\r\n',
  comentario_no_meio: 'ALTER /* x */ TABLE "Venda" -- y\n DROP COLUMN "nota";',
  meio_do_alter: 'ALTER TABLE "Venda" ADD COLUMN "a" TEXT, DROP COLUMN "nota", ADD COLUMN "b" INTEGER;',
  depois_de_drop_constraint: 'ALTER TABLE "Venda" DROP CONSTRAINT "Venda_x_fkey", DROP COLUMN "nota";',
  sem_ponto_e_virgula_final: 'ALTER TABLE "Venda" DROP COLUMN "nota"',
  depois_de_funcao:
    'CREATE FUNCTION f() RETURNS trigger AS $$ BEGIN RETURN NEW; END; $$ LANGUAGE plpgsql;\nALTER TABLE "Venda" DROP COLUMN "nota";',
  // Padrão do Prisma para tirar um valor de enum.
  prisma_enum_recreate: [
    'BEGIN;',
    `CREATE TYPE "EstadoVenda_new" AS ENUM ('ABERTA', 'FECHADA');`,
    'ALTER TABLE "Venda" ALTER COLUMN "estado" DROP DEFAULT;',
    'ALTER TABLE "Venda" ALTER COLUMN "estado" TYPE "EstadoVenda_new" USING ("estado"::text::"EstadoVenda_new");',
    'ALTER TYPE "EstadoVenda" RENAME TO "EstadoVenda_old";',
    'ALTER TYPE "EstadoVenda_new" RENAME TO "EstadoVenda";',
    'DROP TYPE "EstadoVenda_old";',
    `ALTER TABLE "Venda" ALTER COLUMN "estado" SET DEFAULT 'ABERTA';`,
    'COMMIT;',
  ].join('\n'),
  // Padrão do Prisma para mudar o tipo de uma coluna sem cast: drop + add.
  prisma_drop_add: [
    '/*',
    '  Warnings:',
    '  - You are about to drop the column `nota` on the `Venda` table. All the data in the column will be lost.',
    '*/',
    '-- AlterTable',
    'ALTER TABLE "Venda" DROP COLUMN "nota",',
    'ADD COLUMN     "nota" INTEGER;',
  ].join('\n'),
};

/** DDL inofensivo para a versão anterior — tem de passar sem marcador. */
const EXPANDS: Record<string, string> = {
  add_nullable: 'ALTER TABLE "Venda" ADD COLUMN "nota" TEXT;',
  add_not_null_default: `ALTER TABLE "Venda" ADD COLUMN "nota" TEXT NOT NULL DEFAULT '';`,
  add_not_null_default_ts: 'ALTER TABLE "Venda" ADD COLUMN "em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;',
  add_generated: 'ALTER TABLE "Venda" ADD COLUMN "n" INTEGER NOT NULL GENERATED ALWAYS AS IDENTITY;',
  add_serial: 'ALTER TABLE "Venda" ADD COLUMN "n" SERIAL NOT NULL;',
  add_if_not_exists: 'ALTER TABLE "Venda" ADD COLUMN IF NOT EXISTS "nota" TEXT;',
  drop_not_null: 'ALTER TABLE "Venda" ALTER COLUMN "nota" DROP NOT NULL;',
  drop_default: 'ALTER TABLE "Venda" ALTER COLUMN "nota" DROP DEFAULT;',
  set_default: `ALTER TABLE "Venda" ALTER COLUMN "nota" SET DEFAULT 'x';`,
  add_value: `ALTER TYPE "EstadoVenda" ADD VALUE 'EM_CURSO';`,
  drop_constraint: 'ALTER TABLE "Venda" DROP CONSTRAINT "Venda_clienteId_fkey";',
  drop_constraint_if_exists: 'ALTER TABLE "Venda" DROP CONSTRAINT IF EXISTS "Venda_clienteId_fkey";',
  add_constraint:
    'ALTER TABLE "Venda" ADD CONSTRAINT "Venda_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "Cliente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;',
  rename_constraint: 'ALTER TABLE "Venda" RENAME CONSTRAINT "Venda_a_fkey" TO "Venda_b_fkey";',
  drop_index: 'DROP INDEX "Venda_nota_idx";',
  drop_index_if_exists: 'DROP INDEX IF EXISTS "Venda_nota_idx";',
  alter_index_rename: 'ALTER INDEX "Venda_a_idx" RENAME TO "Venda_b_idx";',
  drop_type: 'DROP TYPE "EstadoVenda_old";',
  create_index: 'CREATE INDEX "Venda_nota_idx" ON "Venda"("nota");',
  create_table: 'CREATE TABLE "X" ("id" TEXT NOT NULL, "v" DECIMAL(65,30) NOT NULL, CONSTRAINT "X_pkey" PRIMARY KEY ("id"));',
  dados: `UPDATE "Venda" SET "nota" = 'x' WHERE "nota" IS NULL;`,
  // Falsos positivos que a limpeza tem de evitar.
  comentario_linha: '-- ALTER TABLE "Venda" DROP COLUMN "nota";\nALTER TABLE "Venda" ADD COLUMN "nota" TEXT;',
  comentario_fim_linha: 'ALTER TABLE "Venda" ADD COLUMN "nota" TEXT; -- DROP TABLE "Venda";',
  comentario_bloco: '/*\nDROP TABLE "Venda";\nALTER TABLE "Venda" DROP COLUMN "x";\n*/\nSELECT 1;',
  literal_com_escape: `UPDATE "Venda" SET "nota" = 'it''s; DROP TABLE "Venda"; ALTER TABLE "Venda" DROP COLUMN "x"';`,
  literal_vazio_seguido: `UPDATE "Venda" SET "a" = '', "b" = 'DROP TABLE x';`,
  dollar_body: 'CREATE FUNCTION f() RETURNS void AS $$ BEGIN PERFORM 1; DROP TABLE "Venda"; ALTER TABLE "Venda" DROP COLUMN "x"; END; $$ LANGUAGE plpgsql;',
  dollar_tag_body:
    'CREATE FUNCTION f() RETURNS void AS $corpo$ BEGIN EXECUTE \'ALTER TABLE x DROP COLUMN y\'; DROP TABLE "Venda"; END; $corpo$ LANGUAGE plpgsql;',
  identificador_com_palavras: 'ALTER TABLE "Venda" ADD COLUMN "DROP COLUMN x; SET NOT NULL, RENAME TO" TEXT;',
  identificador_com_virgula_e_aspas: 'ALTER TABLE "a ""b"", DROP x" ADD COLUMN "c" TEXT;',
  decimal_multi_accao:
    'ALTER TABLE "Venda" ADD COLUMN "total" DECIMAL(65,30), ADD COLUMN "nota" TEXT NOT NULL DEFAULT \'\', ALTER COLUMN "x" DROP NOT NULL;',
  prisma_add_fk_e_index: [
    '-- AlterTable',
    'ALTER TABLE "Venda" ADD COLUMN     "clienteId" TEXT;',
    '-- CreateIndex',
    'CREATE INDEX "Venda_clienteId_idx" ON "Venda"("clienteId");',
  ].join('\n'),
};

describe('gate-migracoes (#759)', () => {
  it('lê a data de corte do gate', () => {
    expect(ATE).toMatch(/^\d{14}$/);
    expect(ANTES < ATE!).toBe(true);
    expect(DEPOIS > ATE!).toBe(true);
  });

  it('está registado em scripts/gates.mjs', () => {
    const gates = readFileSync(join(ERP, 'scripts/gates.mjs'), 'utf8');
    expect(gates).toMatch(/script:\s*join\(__dirname,\s*'gate-migracoes\.mjs'\)/);
  });

  it('passa sobre as migrações reais de hoje', () => {
    const r = correrReal();
    expect(r.codigo, r.saida).toBe(0);
  });

  describe('recusa cada DDL de contract sem marcador, e denuncia a migração', () => {
    for (const [caso, sql] of Object.entries(CONTRACTS)) {
      it(caso, () => {
        const nome = `${DEPOIS}_${caso}`;
        const r = correrGate({ [nome]: `${LT}${sql}\n` });
        expect(r.codigo, r.saida).toBe(1);
        expect(r.saida).toContain(nome);
      });
    }
  });

  describe('aceita cada um com `-- contract: #<n>`', () => {
    for (const [caso, sql] of Object.entries(CONTRACTS)) {
      it(caso, () => {
        const r = correrGate({ [`${DEPOIS}_${caso}`]: `-- contract: #812\n${LT}${sql}\n` });
        expect(r.codigo, r.saida).toBe(0);
      });
    }
  });

  it('o marcador vale em qualquer linha do ficheiro e em qualquer caixa', () => {
    const r = correrGate({
      [`${DEPOIS}_fim`]: `${LT}${CONTRACTS.drop_column}\n-- contract: #9\n`,
      [`${carimbo(2)}_caixa`]: `--Contract:#77\n${CONTRACTS.drop_table}\n`,
    });
    expect(r.codigo, r.saida).toBe(0);
  });

  it('marcador sem número, sem `#` ou fora de comentário continua vermelho', () => {
    const casos = {
      [`${DEPOIS}_sem_numero`]: `-- contract: #\n${CONTRACTS.drop_column}\n`,
      [`${carimbo(2)}_sem_cardinal`]: `-- contract: 812\n${CONTRACTS.drop_column}\n`,
      [`${carimbo(3)}_texto`]: `-- contract: #abc\n${CONTRACTS.drop_column}\n`,
      [`${carimbo(4)}_vazio`]: `-- contract:\n${CONTRACTS.drop_column}\n`,
      [`${carimbo(5)}_palavra`]: `-- contracto #812\n${CONTRACTS.drop_column}\n`,
    };
    const r = correrGate(casos);
    expect(r.codigo).toBe(1);
    for (const nome of Object.keys(casos)) expect(r.saida).toContain(nome);
  });

  it('o marcador de outra migração não cobre esta', () => {
    const r = correrGate({
      [`${DEPOIS}_com_marcador`]: `-- contract: #1\n${CONTRACTS.drop_column}\n`,
      [`${carimbo(2)}_sem_marcador`]: `${CONTRACTS.rename_column}\n`,
    });
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain(`${carimbo(2)}_sem_marcador`);
    expect(r.saida).not.toContain(`${DEPOIS}_com_marcador`);
  });

  describe('não acusa DDL de expand nem texto em comentários, literais e identificadores', () => {
    for (const [caso, sql] of Object.entries(EXPANDS)) {
      it(caso, () => {
        const r = correrGate({ [`${DEPOIS}_${caso}`]: `${LT}${sql}\n` });
        expect(r.codigo, r.saida).toBe(0);
      });
    }
  });

  it('corte: a migração com carimbo igual a ATE é ignorada; um segundo depois é verificada', () => {
    const noCorte = correrGate({ [`${ATE}_no_corte`]: CONTRACTS.drop_column });
    expect(noCorte.codigo, noCorte.saida).toBe(0);
    const antes = correrGate({ [`${ANTES}_antes`]: CONTRACTS.drop_column });
    expect(antes.codigo, antes.saida).toBe(0);
    const depois = correrGate({ [`${logoDepois()}_depois`]: CONTRACTS.drop_column });
    expect(depois.codigo).toBe(1);
    expect(depois.saida).toContain(`${logoDepois()}_depois`);
  });

  it('denuncia só a nova quando convivem antiga, nova conforme e nova em falta', () => {
    const r = correrGate({
      [`${ANTES}_antiga`]: CONTRACTS.drop_column,
      [`${DEPOIS}_conforme`]: `-- contract: #3\n${CONTRACTS.drop_column}`,
      [`${carimbo(2)}_expand`]: EXPANDS.add_nullable,
      [`${carimbo(3)}_em_falta`]: CONTRACTS.set_not_null,
    });
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain(`${carimbo(3)}_em_falta`);
    expect(r.saida).not.toContain(`${DEPOIS}_conforme`);
    expect(r.saida).not.toContain(`${carimbo(2)}_expand`);
    expect(r.saida).not.toContain(`${ANTES}_antiga`);
  });

  /**
   * Auditoria histórica: os contracts reais que motivaram a issue, se tivessem nascido depois do
   * corte, teriam sido recusados. São os exemplos de aceitação do #759.
   */
  describe('auditoria histórica: os contracts reais seriam recusados depois do corte', () => {
    const REAIS = {
      '20261013150000_catalogo_planos': 'DROP COLUMN',
      '20260914094238_renomear_conta_pai_para_conta_mae': 'RENAME',
      '20260919014129_exercicio_e_periodo_contabilistico': 'SET NOT NULL',
    };
    for (const [real, achado] of Object.entries(REAIS)) {
      it(`${real} → ${achado}`, () => {
        const sql = readFileSync(join(MIGRACOES_REAIS, real, 'migration.sql'), 'utf8');
        const nome = `${DEPOIS}_${real.slice(15)}`;
        const r = correrGate({ [nome]: sql });
        expect(r.codigo, r.saida).toBe(1);
        expect(r.saida).toContain(nome);
        expect(r.saida).toContain(achado);
        // E com o marcador passa.
        const ok = correrGate({ [nome]: `-- contract: #759\n${sql}` });
        expect(ok.codigo, ok.saida).toBe(0);
      });
    }
  });
});
