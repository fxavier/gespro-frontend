/**
 * #933 — chamadas concorrentes aos travões de sessão carregavam o next-auth real em vez do
 * `vi.mock('@/lib/auth')`.
 *
 * Causa: no Vitest 4.1.x, os `import()` dinâmicos feitos a partir do mesmo módulo partilham a pilha
 * de chamadas do carregador; enquanto o primeiro espera pela fábrica do mock, o id do mock está
 * nessa pilha e o segundo toma-se por auto-import da fábrica → carrega o módulo real
 * (`ERR_MODULE_NOT_FOUND` em `next/server`). Correcção: `carregarAuth` faz um só `import()` por
 * instância de módulo e as chamadas concorrentes esperam pela mesma promessa.
 *
 * O caso de controlo (import cru) mostra que o defeito do carregador existe neste ambiente — sem
 * ele, um verde nos outros dois não provaria nada.
 */
import { describe, it, expect, vi } from 'vitest';
// Estáticos: o grafo da facturação demora segundos a carregar numa máquina carregada e não deve
// contar para o tecto do caso.
import { carregarAuth } from '@/lib/auth-tardio';
import { exigirEmailConfirmadoParaEmitir } from '@/server/services/financas/faturacao.service';

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

const N = 5;

function falhas(r: PromiseSettledResult<unknown>[]) {
  return r.filter((x): x is PromiseRejectedResult => x.status === 'rejected').map((x) => String(x.reason));
}

describe('#933 — import tardio de @/lib/auth sob concorrência', () => {
  it('controlo: N `import()` crus no mesmo tick deixam passar o módulo real (defeito do Vitest)', async () => {
    const r = await Promise.allSettled(
      Array.from({ length: N }, () => import('@/lib/auth').then((m) => m.auth())),
    );
    // Se isto deixar de falhar, o Vitest corrigiu a corrida — o `carregarAuth` continua correcto,
    // mas este controlo deixa de ter razão de ser e pode sair.
    expect(falhas(r).length, 'o controlo já não reproduz a corrida do Vitest').toBeGreaterThan(0);
  });

  it(`carregarAuth: ${N} chamadas no mesmo tick recebem todas o mock`, async () => {
    const r = await Promise.allSettled(Array.from({ length: N }, () => carregarAuth().then((m) => m.auth())));
    expect(falhas(r)).toEqual([]);
  });

  it(`exigirEmailConfirmadoParaEmitir: ${N} chamadas no mesmo tick passam o travão dobrado`, async () => {
    const r = await Promise.allSettled(Array.from({ length: N }, () => exigirEmailConfirmadoParaEmitir()));
    expect(falhas(r)).toEqual([]);
  });
});
