/**
 * Oráculo do gate `scripts/gate-auditoria.mjs` (#708, ADR-0015 §2): todo o modelo com dinheiro está
 * em `AUDIT_MODELS` ou numa excepção declarada, com a razão escrita.
 *
 * CAIXA PRETA, como `gate-rotas-717.test.ts`: cada caso monta uma árvore temporária com a forma de
 * `apps/erp/` — `prisma/schema/*.prisma` e `src/server/db/audit-extension.ts` REAIS, copiados, com
 * uma alteração — corre o gate (CLI, `GATE_AUDITORIA_RAIZ`) e afirma o código de saída e as linhas
 * BLOCKER. As `EXCECOES` vivem no próprio script: para o caso da excepção órfã corre-se uma CÓPIA
 * do script real com uma entrada a mais (o resto do script é o real, byte a byte).
 *
 * Escrito pelo VERIFICADOR distinto; quem escreve o gate não escreve isto.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const ERP = fileURLToPath(new URL('../../../', import.meta.url));
const CAMINHO_GATE = join(ERP, 'scripts/gate-auditoria.mjs');
const EXTENSAO_REAL = readFileSync(join(ERP, 'src/server/db/audit-extension.ts'), 'utf8');

const criados: string[] = [];
afterAll(() => {
  for (const d of criados) rmSync(d, { recursive: true, force: true });
});

/** Modelo novo com dinheiro — o caso que o gate existe para apanhar. */
const MODELO_NOVO = `
model Adiantamento708 {
  id        String  @id @default(cuid())
  tenantId  String
  descricao String
  valor     Decimal @db.Decimal(18, 2)
}
`;

/** Acrescenta nomes ao `new Set<string>([` do conjunto `nome` (primeira linha do corpo). */
function acrescentarAoConjunto(fonte: string, nome: string, ...modelos: string[]): string {
  const marca = `export const ${nome} = new Set<string>([`;
  expect(fonte.includes(marca), `${nome} no audit-extension.ts`).toBe(true);
  return fonte.replace(marca, `${marca}\n  ${modelos.map((m) => `'${m}'`).join(', ')},`);
}

function correrGate(opcoes: { schemaExtra?: string; extensao?: string; excecaoExtra?: [string, string] } = {}) {
  // `realpathSync`: no macOS o tmpdir é um symlink (/var → /private/var) e o gate só corre o `main`
  // quando `import.meta.url` (resolvido) bate com o `argv[1]` (não resolvido) — a cópia nunca correria.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gate-auditoria-708-')));
  criados.push(dir);
  cpSync(join(ERP, 'prisma/schema'), join(dir, 'prisma/schema'), { recursive: true });
  if (opcoes.schemaExtra) writeFileSync(join(dir, 'prisma/schema/extra-708.prisma'), opcoes.schemaExtra);
  mkdirSync(join(dir, 'src/server/db'), { recursive: true });
  cpSync(join(ERP, 'src/server/db/audit-extension.ts'), join(dir, 'src/server/db/audit-extension.ts'));
  if (opcoes.extensao) writeFileSync(join(dir, 'src/server/db/audit-extension.ts'), opcoes.extensao);

  let gate = CAMINHO_GATE;
  if (opcoes.excecaoExtra) {
    const [modelo, motivo] = opcoes.excecaoExtra;
    const fonte = readFileSync(CAMINHO_GATE, 'utf8');
    const marca = 'export const EXCECOES = {';
    expect(fonte.includes(marca), 'EXCECOES no gate').toBe(true);
    gate = join(dir, 'gate-auditoria.mjs');
    writeFileSync(gate, fonte.replace(marca, `${marca}\n  ${modelo}: ${JSON.stringify(motivo)},`));
  }

  const r = spawnSync(process.execPath, [gate], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, GATE_AUDITORIA_RAIZ: dir },
  });
  const blockers = (r.stderr ?? '').split('\n').filter((l) => l.includes('BLOCKER')).map((l) => l.trim());
  return { status: r.status, blockers, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

describe('gate-auditoria (#708) — caixa preta', () => {
  it('a árvore copiada sem alterações passa (controlo do molde)', () => {
    const r = correrGate();
    expect(r.blockers, r.stderr).toEqual([]);
    expect(r.status).toBe(0);
  });

  it('modelo novo com Decimal(18,2) fora de AUDIT_MODELS → falha e nomeia o modelo', () => {
    const r = correrGate({ schemaExtra: MODELO_NOVO });
    expect(r.status).toBe(1);
    expect(r.blockers).toEqual([
      'BLOCKER Adiantamento708: modelo com dinheiro fora de AUDIT_MODELS e sem excepção declarada',
    ]);
  });

  it('o mesmo modelo, depois de entrar em AUDIT_MODELS → passa', () => {
    const r = correrGate({
      schemaExtra: MODELO_NOVO,
      extensao: acrescentarAoConjunto(EXTENSAO_REAL, 'AUDIT_MODELS', 'Adiantamento708'),
    });
    expect(r.blockers, r.stderr).toEqual([]);
    expect(r.status).toBe(0);
  });

  it('Decimal sem @db.Decimal também é dinheiro', () => {
    const r = correrGate({
      schemaExtra: 'model Caucao708 {\n  id       String  @id\n  montante Decimal\n}\n',
    });
    expect(r.status).toBe(1);
    expect(r.blockers.some((l) => l.startsWith('BLOCKER Caucao708:'))).toBe(true);
  });

  it('uma excepção a um modelo que não existe → falha', () => {
    const r = correrGate({ excecaoExtra: ['Fantasma708', 'motivo qualquer'] });
    expect(r.status).toBe(1);
    expect(r.blockers).toEqual(['BLOCKER Fantasma708: excepção a um modelo que não existe no schema']);
  });

  it('uma excepção a um modelo que já está em AUDIT_MODELS → falha', () => {
    // `Cliente` está nas EXCECOES reais; pô-lo também em AUDIT_MODELS tem de ser recusado.
    const r = correrGate({ extensao: acrescentarAoConjunto(EXTENSAO_REAL, 'AUDIT_MODELS', 'Cliente') });
    expect(r.status).toBe(1);
    expect(r.blockers).toEqual([
      'BLOCKER Cliente: está em AUDIT_MODELS e na lista de excepções — retire a excepção',
    ]);
  });

  it('um modelo em AUDITORIA_EXPLICITA que não está em AUDIT_MODELS → falha', () => {
    // `ContaPagar` é monetário e está nas EXCECOES: só a contenção pode falhar aqui.
    const r = correrGate({ extensao: acrescentarAoConjunto(EXTENSAO_REAL, 'AUDITORIA_EXPLICITA', 'ContaPagar') });
    expect(r.status).toBe(1);
    expect(r.blockers).toEqual(['BLOCKER ContaPagar: está em AUDITORIA_EXPLICITA mas não em AUDIT_MODELS']);
  });

  it('o repositório real → verde', () => {
    const r = spawnSync(process.execPath, [CAMINHO_GATE], {
      cwd: ERP,
      encoding: 'utf8',
      env: { ...process.env, GATE_AUDITORIA_RAIZ: ERP },
    });
    expect(r.stderr).not.toContain('BLOCKER');
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/OK \d+ modelos com dinheiro/);
  });
});
