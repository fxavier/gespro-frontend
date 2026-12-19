/**
 * #977 — o `UnsavedChangesGuard` desarma-se sozinho durante e depois de uma submissão válida.
 *
 * O defeito (#973/#977): o guarda é um `beforeunload`; quando o pedido RSC do `router.push` falha,
 * o Next faz um carregamento completo e o browser pergunta «sair da página?» por um registo JÁ
 * gravado. O #976 corrigiu cinco chamadores à mão; ~67 continuavam a passar só `isDirty`. Agora o
 * guarda lê o react-hook-form (do contexto `<Form>` ou do `control`) e decide sozinho.
 *
 * Prova no browser: `e2e/75-emissao-navegacao-completa-973.spec.ts` (casos #977).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { guardaArmada } from '../unsaved-changes-guard';

const base = { isDirty: true, isSubmitting: false, isSubmitSuccessful: false, editadoDepois: false };

describe('guardaArmada', () => {
  it('arma com alterações por guardar e nenhuma submissão', () => {
    expect(guardaArmada(base)).toBe(true);
  });

  it('não arma sem alterações', () => {
    expect(guardaArmada({ ...base, isDirty: false })).toBe(false);
  });

  it('desarma enquanto submete', () => {
    expect(guardaArmada({ ...base, isSubmitting: true })).toBe(false);
  });

  it('desarma depois de uma submissão válida — o router.push pode cair num carregamento completo', () => {
    expect(guardaArmada({ ...base, isSubmitSuccessful: true })).toBe(false);
  });

  it('volta a armar quando o utilizador edita depois da submissão (gravação falhou, formulário fica)', () => {
    expect(guardaArmada({ ...base, isSubmitSuccessful: true, editadoDepois: true })).toBe(true);
  });
});

describe('chamadores do UnsavedChangesGuard', () => {
  // Raiz de apps/erp (o vitest corre de lá).
  const ficheiros = execFileSync('git', ['grep', '-l', '<UnsavedChangesGuard', '--', 'src'], { encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);

  it('há chamadores (o grep não está partido)', () => {
    expect(ficheiros.length).toBeGreaterThan(50);
  });

  /*
   * O guarda só se desarma sozinho se chegar ao react-hook-form: renderizado DENTRO de `<Form>`
   * (FormProvider) ou com `control`. Um formulário sem nenhum dos dois tem de o desarmar à mão
   * (`isDirty={… && !…}`), senão volta o #977.
   */
  it.each(ficheiros)('%s: o guarda chega ao formulário ou é desarmado à mão', (f) => {
    const fonte = fs.readFileSync(path.resolve(f), 'utf8');
    for (const m of fonte.matchAll(/<UnsavedChangesGuard\b[^>]*\/>/g)) {
      const tag = m[0];
      const antes = fonte.slice(0, m.index);
      const dentroDeForm = antes.lastIndexOf('<Form ') > antes.lastIndexOf('</Form>');
      const desarmadoAMao = /isDirty=\{[^}]*&&\s*!/.test(tag);
      expect(tag.includes('control=') || dentroDeForm || desarmadoAMao, tag).toBe(true);
    }
  });
});
