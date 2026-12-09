/**
 * Oráculo do gate `scripts/gate-indices-fk.mjs` (#711, PERF-01): toda a `@relation(fields: [fk])`
 * tem um índice cujos PRIMEIROS campos são os da FK (por qualquer ordem entre eles, mas sem nenhum
 * campo alheio antes), ou está declarada em `EXCECOES`; uma excepção morta também falha.
 *
 * O cerne da issue: o `include` do Prisma filtra `WHERE fk IN (...)` sem `tenantId`, e o PG17 não
 * faz skip scan — um `@@index([tenantId, fk])` NÃO cobre a relação.
 *
 * Duas camadas: a função pura (`relacoesSemIndice`/`avaliar`) sobre schemas sintéticos, e o
 * PROCESSO (exit code + linhas BLOCKER) sobre árvores temporárias = schema real + um ficheiro a
 * mais (o gate real tem as suas EXCECOES; um schema só sintético dá-as todas como mortas).
 *
 * Escrito pelo VERIFICADOR distinto; quem escreve o gate não escreve isto.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ERP = fileURLToPath(new URL('../../../', import.meta.url));
const CAMINHO_GATE = join(ERP, 'scripts/gate-indices-fk.mjs');
const SCHEMA_REAL = join(ERP, 'prisma/schema');

type Gate = {
  EXCECOES: Record<string, string>;
  relacoesSemIndice: (textos: string[]) => string[];
  avaliar: (
    textos: string[],
    excecoes?: Record<string, string>,
  ) => { novas: string[]; mortas: string[]; total: number };
};
let gate: Gate;
beforeAll(async () => {
  gate = (await import(/* @vite-ignore */ CAMINHO_GATE)) as Gate;
});

const criados: string[] = [];
afterAll(() => {
  for (const d of criados) rmSync(d, { recursive: true, force: true });
});

function textosReais(): string[] {
  return readdirSync(SCHEMA_REAL)
    .filter((f) => f.endsWith('.prisma'))
    .sort()
    .map((f) => readFileSync(join(SCHEMA_REAL, f), 'utf8'));
}

/** Copia o schema real para uma árvore temporária, aplica `alterar` e acrescenta `extra`. */
function arvore(opcoes: { extra?: string; alterar?: (nome: string, texto: string) => string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-indices-fk-711-'));
  criados.push(dir);
  cpSync(SCHEMA_REAL, dir, { recursive: true });
  if (opcoes.alterar) {
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.prisma'))) {
      const p = join(dir, f);
      writeFileSync(p, opcoes.alterar(f, readFileSync(p, 'utf8')));
    }
  }
  if (opcoes.extra) writeFileSync(join(dir, 'zz-oraculo-711.prisma'), opcoes.extra);
  return dir;
}

function semDirDoAmbiente() {
  const { GATE_SCHEMA_DIR: _fora, ...resto } = process.env;
  return resto;
}

function correr(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [CAMINHO_GATE, ...args], {
    encoding: 'utf8',
    env: { ...semDirDoAmbiente(), ...env },
  });
  return { codigo: r.status, saida: `${r.stdout}\n${r.stderr}` };
}

/** Par Pai/Filho com uma FK simples `paiId` e a linha de índice dada. */
function filho(indice: string, nome = 'FilhoOraculo') {
  return `
model PaiOraculo${nome} {
  id    String @id @default(cuid())
  filhos ${nome}[]
}

model ${nome} {
  id       String @id @default(cuid())
  tenantId String
  outro    String
  paiId    String
  pai      PaiOraculo${nome} @relation(fields: [paiId], references: [id], onDelete: Cascade)
  ${indice}
}
`;
}

const semIndice = (schema: string) => gate.relacoesSemIndice([schema]);

describe('gate-indices-fk (#711) — função pura', () => {
  it('relação sem índice nenhum → denunciada', () => {
    expect(semIndice(filho(''))).toEqual(['FilhoOraculo.paiId']);
  });

  it('@@index([fk]) cobre', () => {
    expect(semIndice(filho('@@index([paiId])'))).toEqual([]);
  });

  it('@@index([fk, outro]) cobre (FK é o prefixo)', () => {
    expect(semIndice(filho('@@index([paiId, outro])'))).toEqual([]);
  });

  it('@@index([outro, fk]) NÃO cobre (campo alheio antes da FK)', () => {
    expect(semIndice(filho('@@index([outro, paiId])'))).toEqual(['FilhoOraculo.paiId']);
  });

  it('@@index([tenantId, fk]) NÃO cobre — o PG17 não faz skip scan (cerne da issue)', () => {
    expect(semIndice(filho('@@index([tenantId, paiId])'))).toEqual(['FilhoOraculo.paiId']);
  });

  it('@@unique([fk]) e @@unique([fk, outro]) cobrem', () => {
    expect(semIndice(filho('@@unique([paiId])'))).toEqual([]);
    expect(semIndice(filho('@@unique([paiId, outro])'))).toEqual([]);
  });

  it('@@unique([tenantId, fk]) NÃO cobre', () => {
    expect(semIndice(filho('@@unique([tenantId, paiId])'))).toEqual(['FilhoOraculo.paiId']);
  });

  it('@@id([fk, outro]) cobre', () => {
    const s = filho('@@id([paiId, outro])').replace('id       String @id @default(cuid())', 'id String');
    expect(semIndice(s)).toEqual([]);
  });

  it('@unique no próprio campo cobre (relação 1-1)', () => {
    const s = filho('').replace('paiId    String', 'paiId    String @unique');
    expect(semIndice(s)).toEqual([]);
  });

  it('@id no próprio campo cobre', () => {
    const s = filho('')
      .replace('id       String @id @default(cuid())', 'id String')
      .replace('paiId    String', 'paiId    String @id');
    expect(semIndice(s)).toEqual([]);
  });

  it('índice com argumentos (sort, map) continua a cobrir', () => {
    expect(semIndice(filho('@@index([paiId(sort: Desc), outro], map: "x_idx")'))).toEqual([]);
  });

  it('um @@index só num comentário NÃO conta', () => {
    expect(semIndice(filho('// @@index([paiId])'))).toEqual(['FilhoOraculo.paiId']);
  });

  describe('FK composta fields: [a, b]', () => {
    const composta = (indice: string) => `
model PaiComposto {
  a String
  b String
  filhos FilhoComposto[]
  @@id([a, b])
}

model FilhoComposto {
  id       String @id @default(cuid())
  tenantId String
  a        String
  b        String
  c        String
  pai      PaiComposto @relation(fields: [a, b], references: [a, b])
  ${indice}
}
`;
    it('sem índice → denunciada com os dois campos', () => {
      expect(semIndice(composta(''))).toEqual(['FilhoComposto.a,b']);
    });
    it('@@index([a, b]) e @@index([b, a, c]) cobrem (ordem livre ENTRE os campos da FK)', () => {
      expect(semIndice(composta('@@index([a, b])'))).toEqual([]);
      expect(semIndice(composta('@@index([b, a, c])'))).toEqual([]);
    });
    it('@@index([a]) só com parte da FK NÃO cobre', () => {
      expect(semIndice(composta('@@index([a])'))).toEqual(['FilhoComposto.a,b']);
    });
    it('@@index([a, c, b]) NÃO cobre (campo alheio no meio)', () => {
      expect(semIndice(composta('@@index([a, c, b])'))).toEqual(['FilhoComposto.a,b']);
    });
    it('@@index([tenantId, a, b]) NÃO cobre', () => {
      expect(semIndice(composta('@@index([tenantId, a, b])'))).toEqual(['FilhoComposto.a,b']);
    });
  });

  it('avaliar: relação nova fora das excepções → novas; excepção sem relação → mortas', () => {
    const r = gate.avaliar([filho('')], { 'Fantasma.xId': 'motivo' });
    expect(r.novas).toEqual(['FilhoOraculo.paiId']);
    expect(r.mortas).toEqual(['Fantasma.xId']);
    expect(r.total).toBe(1);
  });

  it('avaliar: relação declarada nas excepções → nem nova nem morta', () => {
    const r = gate.avaliar([filho('')], { 'FilhoOraculo.paiId': 'motivo' });
    expect(r).toEqual({ novas: [], mortas: [], total: 1 });
  });

  it('o schema real: zero novas, zero mortas, e as excepções são exactamente as sem índice', () => {
    const r = gate.avaliar(textosReais());
    expect(r.novas).toEqual([]);
    expect(r.mortas).toEqual([]);
    expect(r.total).toBe(Object.keys(gate.EXCECOES).length);
    for (const motivo of Object.values(gate.EXCECOES)) expect(motivo.trim().length).toBeGreaterThan(20);
  });

  it('as relações dos caminhos quentes da issue estão cobertas no schema real', () => {
    const sem = new Set(gate.relacoesSemIndice(textosReais()));
    for (const r of [
      'ItemVenda.vendaId',
      'PagamentoVenda.vendaId',
      'LinhaFatura.faturaId',
      'PartidaLancamento.lancamentoId',
    ]) {
      expect(sem.has(r), r).toBe(false);
      expect(r in gate.EXCECOES, r).toBe(false);
    }
  });
});

describe('gate-indices-fk (#711) — processo', () => {
  it('schema real (por omissão) → exit 0', () => {
    const r = correr([]);
    expect(r.codigo, r.saida).toBe(0);
  });

  it('schema real por argv[2] e por GATE_SCHEMA_DIR → exit 0', () => {
    expect(correr([arvore()]).codigo).toBe(0);
    expect(correr([], { GATE_SCHEMA_DIR: arvore() }).codigo).toBe(0);
  });

  it('relação nova sem índice → exit 1 e BLOCKER com o nome', () => {
    const r = correr([arvore({ extra: filho('') })]);
    expect(r.codigo).toBe(1);
    expect(r.saida).toMatch(/BLOCKER FilhoOraculo\.paiId/);
  });

  it('relação nova com @@index([fk]) → exit 0', () => {
    const r = correr([arvore({ extra: filho('@@index([paiId])') })]);
    expect(r.codigo, r.saida).toBe(0);
  });

  it('relação nova com @@index([tenantId, fk]) → exit 1', () => {
    const r = correr([arvore({ extra: filho('@@index([tenantId, paiId])') })]);
    expect(r.codigo).toBe(1);
    expect(r.saida).toMatch(/BLOCKER FilhoOraculo\.paiId/);
  });

  it('retirar um dos índices novos do schema real → exit 1 (ItemVenda.vendaId)', () => {
    let tirados = 0;
    const dir = arvore({
      alterar: (_f, t) =>
        t.replace(/^(model ItemVenda \{[\s\S]*?)^\s*@@index\(\[vendaId\]\).*$/m, (_m, antes: string) => {
          tirados++;
          return antes;
        }),
    });
    expect(tirados).toBe(1);
    const r = correr([dir]);
    expect(r.codigo).toBe(1);
    expect(r.saida).toMatch(/BLOCKER ItemVenda\.vendaId/);
  });

  it('excepção morta (a relação ganhou índice) → exit 1 e BLOCKER de excepção morta', () => {
    let mudados = 0;
    const dir = arvore({
      alterar: (_f, t) =>
        t.replace(/^model ContactoCliente \{\n/m, (m) => {
          mudados++;
          return `${m}  @@index([clienteId])\n`;
        }),
    });
    expect(mudados).toBe(1);
    const r = correr([dir]);
    expect(r.codigo).toBe(1);
    expect(r.saida).toMatch(/excepção morta: ContactoCliente\.clienteId/);
  });
});
