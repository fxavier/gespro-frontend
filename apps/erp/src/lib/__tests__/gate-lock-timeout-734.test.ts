/**
 * Oráculo do gate `scripts/gate-lock-timeout.mjs` (#734, RES-05): uma migração nova com DDL que
 * tranca tabelas tem de trazer `SET lock_timeout`; sem ele, o gate falha o merge.
 *
 * CAIXA PRETA: cada caso monta um directório de migrações temporário (o gate aceita-o como
 * `argv[2]`), corre o gate e afirma o código de saída e o nome da migração denunciada.
 * A data de corte é lida do próprio gate (`DESDE`) para os nomes das fixtures caírem dos dois
 * lados dela sem depender de um literal que pode mudar.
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
const CAMINHO_GATE = join(ERP, 'scripts/gate-lock-timeout.mjs');
const DESDE = /const DESDE = '(\d{14})'/.exec(readFileSync(CAMINHO_GATE, 'utf8'))?.[1];

/** Carimbo 14 dígitos deslocado `dias` em relação ao corte. */
function carimbo(dias: number): string {
  const d = new Date(
    Date.UTC(+DESDE!.slice(0, 4), +DESDE!.slice(4, 6) - 1, +DESDE!.slice(6, 8) + dias, 12),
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
  const dir = mkdtempSync(join(tmpdir(), 'gate-lock-timeout-734-'));
  criados.push(dir);
  for (const [nome, sql] of Object.entries(migracoes)) {
    mkdirSync(join(dir, nome), { recursive: true });
    writeFileSync(join(dir, nome, 'migration.sql'), sql);
  }
  writeFileSync(join(dir, 'migration_lock.toml'), 'provider = "postgresql"\n');
  const r = spawnSync(process.execPath, [CAMINHO_GATE, dir], { encoding: 'utf8' });
  return { codigo: r.status, saida: `${r.stdout}\n${r.stderr}` };
}

const ALTER = 'ALTER TABLE "Venda" ADD COLUMN "nota" TEXT;\n';

describe('gate-lock-timeout (#734)', () => {
  it('lê a data de corte do gate', () => {
    expect(DESDE).toMatch(/^\d{14}$/);
    expect(ANTES < DESDE!).toBe(true);
    expect(DEPOIS >= DESDE!).toBe(true);
  });

  it('recusa uma migração nova com ALTER TABLE sem lock_timeout', () => {
    const r = correrGate({ [`${DEPOIS}_coluna_nota`]: ALTER });
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain(`${DEPOIS}_coluna_nota`);
  });

  it("aceita-a com `SET lock_timeout = '5s';` no topo", () => {
    const r = correrGate({ [`${DEPOIS}_coluna_nota`]: `SET lock_timeout = '5s';\n${ALTER}` });
    expect(r.codigo, r.saida).toBe(0);
  });

  it('aceita `SET LOCAL lock_timeout`', () => {
    const r = correrGate({
      [`${DEPOIS}_coluna_nota`]: `SET LOCAL lock_timeout = '5s';\n${ALTER}`,
    });
    expect(r.codigo, r.saida).toBe(0);
  });

  it('ignora migrações anteriores ao corte (já aplicadas, não se reescrevem)', () => {
    const r = correrGate({ [`${ANTES}_antiga`]: ALTER });
    expect(r.codigo, r.saida).toBe(0);
    expect(r.saida).not.toContain(`${ANTES}_antiga`);
  });

  it('um lock_timeout só num comentário `--` NÃO conta', () => {
    const r = correrGate({
      [`${DEPOIS}_comentada`]: `-- SET lock_timeout = '5s';\n${ALTER}`,
      [`${DEPOIS}_comentario_fim_linha`]: `${ALTER.trim()} -- SET lock_timeout = '5s';\n`,
    });
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain(`${DEPOIS}_comentada`);
    expect(r.saida).toContain(`${DEPOIS}_comentario_fim_linha`);
  });

  it('denuncia só a nova quando convivem antiga, nova conforme e nova em falta', () => {
    const r = correrGate({
      [`${ANTES}_antiga`]: ALTER,
      [`${DEPOIS}_conforme`]: `SET lock_timeout = '5s';\n${ALTER}`,
      [`${carimbo(2)}_em_falta`]: 'CREATE INDEX "Venda_nota_idx" ON "Venda"("nota");\n',
    });
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain(`${carimbo(2)}_em_falta`);
    expect(r.saida).not.toContain(`${DEPOIS}_conforme`);
    expect(r.saida).not.toContain(`${ANTES}_antiga`);
  });

  it('uma migração só de dados (sem DDL) não precisa de lock_timeout', () => {
    const r = correrGate({
      [`${DEPOIS}_dados`]: `INSERT INTO "Permissao" ("id", "codigo") VALUES ('x', 'y');\n`,
    });
    expect(r.codigo, r.saida).toBe(0);
  });
});
