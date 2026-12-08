/**
 * Issue #727 — a versão gravada como aceite é a dos Termos publicados.
 *
 * `TERMOS_VERSAO` (ERP) e a `data` do frontmatter de `apps/site/content/legal/termos.mdx`
 * (site) vivem em apps diferentes. Publicar Termos novos sem mudar a constante gravaria nos
 * tenants novos uma versão que já não é a que leram — a prova da aceitação passava a ser falsa.
 *
 * Como confirmar que vale: mudar a `data` do termos.mdx (ou a constante). Acende.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { TERMOS_VERSAO } from '@/lib/termos';

const TERMOS_MDX = path.resolve(__dirname, '../../../../site/content/legal/termos.mdx');

function dataDoFrontmatter(fonte: string): string | undefined {
  const bloco = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fonte)?.[1];
  if (!bloco) return undefined;
  const linha = /^data:\s*['"]?([^'"\r\n]+?)['"]?\s*$/m.exec(bloco);
  return linha?.[1];
}

describe('TERMOS_VERSAO (#727)', () => {
  it('é igual à `data` do frontmatter dos Termos publicados no site', () => {
    const data = dataDoFrontmatter(readFileSync(TERMOS_MDX, 'utf8'));
    expect(data, `sem \`data\` no frontmatter de ${TERMOS_MDX}`).toBeDefined();
    expect(TERMOS_VERSAO).toBe(data);
  });

  it('tem a forma de uma data civil aaaa-mm-dd', () => {
    expect(TERMOS_VERSAO).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
