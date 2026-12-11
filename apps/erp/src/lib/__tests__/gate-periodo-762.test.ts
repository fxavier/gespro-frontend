/**
 * Oráculo do gate `scripts/gate-periodo.mjs` na parte dos TESTES (#762, TST-06): um teste não
 * fabrica lançamentos por escrita directa — `test/` só aceita escrita em `Lancamento`/
 * `PartidaLancamento` com a marca de excepção (motivo ≥ 10 caracteres, na linha ou até 3 acima);
 * uma marca sem escrita por baixo é excepção morta; em `src/**\/__tests__` só conta a escrita
 * pelos clientes reais (`prisma`/`prismaBase`), não pelos duplos.
 *
 * CAIXA PRETA: o gate lê a raiz do `process.cwd()`. Cada caso monta uma raiz temporária com
 * `src/`, `prisma/` e `test/`, corre o gate lá e afirma o código de saída e a linha denunciada.
 *
 * As fixtures montam os textos por concatenação: este ficheiro vive em `src/**\/__tests__` e o
 * próprio gate varre-o — uma marca ou escrita literal aqui seria denunciada no repositório.
 *
 * Escrito pelo VERIFICADOR distinto; quem escreve o gate não escreve isto.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const ERP = fileURLToPath(new URL('../../../', import.meta.url));
const CAMINHO_GATE = join(ERP, 'scripts/gate-periodo.mjs');

const MARCA = '// gate-periodo: ' + 'excepção — ';
const MOTIVO = 'estado legado que nenhum escritor produz';
const CLIENTE_REAL = 'prisma' + 'Base.';

const criados: string[] = [];
afterAll(() => {
  for (const d of criados) rmSync(d, { recursive: true, force: true });
});

function correrGate(ficheiros: Record<string, string>) {
  const raiz = mkdtempSync(join(tmpdir(), 'gate-periodo-762-'));
  criados.push(raiz);
  for (const d of ['src', 'prisma', 'test']) mkdirSync(join(raiz, d), { recursive: true });
  for (const [rel, texto] of Object.entries(ficheiros)) {
    mkdirSync(dirname(join(raiz, rel)), { recursive: true });
    writeFileSync(join(raiz, rel), texto);
  }
  const r = spawnSync(process.execPath, [CAMINHO_GATE], { cwd: raiz, encoding: 'utf8' });
  return { codigo: r.status, saida: `${r.stdout}\n${r.stderr}` };
}

const T = 'test/integration/x.test.ts';
const U = 'src/lib/__tests__/x.test.ts';

describe('gate-periodo — testes (#762)', () => {
  it('raiz vazia passa (controlo)', () => {
    expect(correrGate({}).codigo).toBe(0);
  });

  it('escrita Prisma sem marca em test/ falha e aponta a linha', () => {
    const r = correrGate({ [T]: 'const a = 1;\nawait db.lancamento.create({ data: {} });\n' });
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain(`${T}:2`);
  });

  it.each(['createMany', 'createManyAndReturn', 'upsert', 'update', 'updateMany'])(
    'partidaLancamento.%s sem marca em test/ falha',
    (metodo) => {
      expect(correrGate({ 'test/helpers/h.ts': `await db.partidaLancamento.${metodo}({});\n` }).codigo).toBe(1);
    },
  );

  it('INSERT INTO "PartidaLancamento" com a lista de colunas na linha seguinte falha', () => {
    const r = correrGate({ [T]: 'await c.query(`INSERT INTO "PartidaLancamento"\n  (id, valor) VALUES ($1, $2)`);\n' });
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain(`${T}:1`);
  });

  it('limpeza (delete/deleteMany) em test/ não conta', () => {
    expect(
      correrGate({ [T]: 'await db.partidaLancamento.deleteMany({});\nawait db.lancamento.delete({ where: { id } });\n' })
        .codigo,
    ).toBe(0);
  });

  it('marca com motivo, na linha ou até 3 linhas acima, cobre a escrita', () => {
    expect(correrGate({ [T]: `${MARCA}${MOTIVO}\n\n\nawait db.lancamento.update({});\n` }).codigo).toBe(0);
    expect(correrGate({ [T]: `await db.lancamento.update({}); ${MARCA}${MOTIVO}\n` }).codigo).toBe(0);
  });

  it('marca a 4 linhas não cobre: a escrita e a marca morta são denunciadas', () => {
    const r = correrGate({ [T]: `${MARCA}${MOTIVO}\n\n\n\nawait db.lancamento.update({});\n` });
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain(`${T}:5`);
    expect(r.saida).toContain(`${T}:1`);
  });

  it('marca com motivo curto (< 10 caracteres) falha', () => {
    const r = correrGate({ [T]: `${MARCA}curto\nawait db.lancamento.update({});\n` });
    expect(r.codigo).toBe(1);
    expect(r.saida).toMatch(/sem motivo/);
  });

  it('marca morta (sem escrita por baixo) falha', () => {
    const r = correrGate({ [T]: `${MARCA}${MOTIVO}\nconst x = 1;\n` });
    expect(r.codigo).toBe(1);
    expect(r.saida).toMatch(/morta/);
  });

  it('src/**/__tests__: escrita pelo cliente real falha', () => {
    const r = correrGate({ [U]: `await ${CLIENTE_REAL}lancamento.update({});\n` });
    expect(r.codigo).toBe(1);
    expect(r.saida).toContain(`${U}:1`);
  });

  it('src/**/__tests__: escrita num duplo (tx à mão) não conta', () => {
    expect(
      correrGate({ [U]: 'await tx.lancamento.create({});\nawait duplo.partidaLancamento.createMany({});\n' }).codigo,
    ).toBe(0);
  });
});
