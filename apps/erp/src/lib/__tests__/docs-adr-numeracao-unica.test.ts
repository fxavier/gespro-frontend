/**
 * Oráculo da numeração dos ADRs (ADR-0023): cada número em `docs/decisions/` pertence a um só
 * ficheiro. A única excepção é a colisão histórica do 0005 (`-a/-b/-c`), que o ADR-0023 proíbe
 * renumerar. Três PRs em paralelo deram o 0054 a decisões distintas (#923, #930 e #931) sem que
 * nada acusasse — este teste acusa.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const DECISOES = path.join(RAIZ, 'docs/decisions');
const EXCEPCOES_HISTORICAS = new Set(['0005']);

function numerosPorFicheiro(): Map<string, string[]> {
  const porNumero = new Map<string, string[]>();
  for (const f of readdirSync(DECISOES)) {
    const m = /^(?:ADR-)?(\d{4})-.*\.md$/.exec(f);
    if (!m) continue;
    porNumero.set(m[1], [...(porNumero.get(m[1]) ?? []), f]);
  }
  return porNumero;
}

describe('ADR-0023 — numeração única dos ADRs', () => {
  it('nenhum número de ADR é partilhado por dois ficheiros (excepto o 0005 histórico)', () => {
    const porNumero = numerosPorFicheiro();
    expect(porNumero.size).toBeGreaterThan(50);
    const colisoes = [...porNumero]
      .filter(([n, fs]) => fs.length > 1 && !EXCEPCOES_HISTORICAS.has(n))
      .map(([n, fs]) => `${n}: ${fs.join(', ')}`);
    expect(colisoes).toEqual([]);
  });

  it('o próximo número livre do índice é o seguinte ao maior ADR existente', () => {
    const maior = Math.max(...[...numerosPorFicheiro().keys()].map(Number));
    const indice = readFileSync(path.join(DECISOES, 'README.md'), 'utf8');
    const m = /próximo número livre é \*\*(\d{4})\*\*/.exec(indice);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBe(maior + 1);
  });
});
