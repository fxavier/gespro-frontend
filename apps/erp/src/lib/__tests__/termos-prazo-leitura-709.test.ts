/**
 * Issue #709 (CMP-04) — os Termos dizem o prazo que o produto aplica.
 *
 * Os Termos §3 prometiam «pelo menos, 60 (sessenta) dias» enquanto `LEITURA_DIAS` (ADR-0027 §6)
 * fecha o acesso ao fim de 30. O contrato público e o relógio do produto vivem em apps
 * diferentes; este teste prende-os.
 *
 * Como confirmar que vale: mudar o número de dias no §3 do termos.mdx, ou `LEITURA_DIAS`. Acende.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { LEITURA_DIAS } from '@/lib/state-machines';
import { TRIAL_DIAS } from '@/lib/planos';

const TERMOS_MDX = path.resolve(__dirname, '../../../../site/content/legal/termos.mdx');

function seccao(fonte: string, numero: number): string {
  const inicio = fonte.indexOf(`## ${numero}.`);
  expect(inicio, `secção ${numero} dos Termos`).toBeGreaterThanOrEqual(0);
  const fim = fonte.indexOf('\n## ', inicio + 1);
  return fonte.slice(inicio, fim === -1 ? undefined : fim).replace(/\s+/g, ' ');
}

/** «30 (trinta) dias» → [30]. */
function prazos(texto: string): number[] {
  return [...texto.matchAll(/(\d+) \([^)]+\) dias/g)].map((m) => Number(m[1]));
}

describe('Termos §3 ↔ LEITURA_DIAS (#709)', () => {
  const s3 = seccao(readFileSync(TERMOS_MDX, 'utf8'), 3);

  it('o período experimental é TRIAL_DIAS e a leitura é LEITURA_DIAS — e não há outro prazo', () => {
    expect(prazos(s3)).toEqual([TRIAL_DIAS, LEITURA_DIAS]);
  });

  it('promete a exportação também depois de o acesso fechar (rota /api/conta/exportacao-integral)', () => {
    expect(s3).toMatch(/leitura/i);
    expect(s3).toMatch(/fecha/i);
    expect(s3).toMatch(/exportar/i);
  });
});
