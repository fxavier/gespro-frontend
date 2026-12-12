/**
 * Oráculo #788 — abrir a sessão POS sem tranca.
 *
 * Defeito: `SessaoPOSService.abrir` lia «já há SessaoPOS ABERTA deste vendedor neste terminal» e
 * fazia o `create` fora de qualquer tx e sem tranca: um duplo clique passava a verificação duas vezes
 * e ficavam duas `SessaoPOS` ABERTA para o mesmo vendedor sobre o mesmo caixa.
 *
 * Contrato: duas aberturas concorrentes do mesmo vendedor para o mesmo caixa → uma cumpre, a outra
 * recusa com `SESSAO_JA_ABERTA`, e na base fica exactamente UMA `SessaoPOS` ABERTA desse vendedor.
 *
 * Corrida determinista (molde `helpers/corrida.ts`, `comLinhaSeguraEmFila`). O árbitro NÃO segura a
 * advisory do serviço: sem a correcção nada a pede, os concorrentes não esperariam por ela e o
 * teste dependeria do entrelaçamento. Também não serve uma tranca na `SessaoCaixa`: `SessaoPOS.
 * sessaoCaixaId` é FK escalar (sem constraint na base), logo o `INSERT` não toma `FOR KEY SHARE`
 * em linha nenhuma. O árbitro segura então `LOCK TABLE "SessaoPOS" IN SHARE MODE`: deixa ler a
 * tabela (ACCESS SHARE não conflitua) e bloqueia qualquer `INSERT` (ROW EXCLUSIVE conflitua).
 *
 * As duas aberturas arrancam em fila: a segunda só depois de o árbitro ver a primeira bloqueada.
 *   - Sem a correcção: a primeira lê «nenhuma aberta» e bloqueia no `INSERT`; a segunda lê
 *     «nenhuma aberta» (a primeira ainda não escreveu) e bloqueia também no `INSERT`, já com a
 *     leitura desactualizada na mão; o árbitro vê 2 à espera e liberta; as duas inserem → duas
 *     ABERTA. Falha em todas as corridas, não só nas de azar.
 *   - Com a correcção: a primeira toma a advisory do vendedor, lê e bloqueia no `INSERT`; a
 *     segunda bloqueia na advisory ANTES de ler; o árbitro vê 2 à espera e liberta; a primeira
 *     insere e faz commit, só então a segunda lê — vê a da primeira → `SESSAO_JA_ABERTA`.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';
import { criarArbitro, esperarPorTranca, codigo } from './helpers/corrida';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

// Travão de e-mail confirmado (`exigirEmailConfirmadoParaEmitir`) satisfeito.
vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

describe.skipIf(skip)('#788 — abertura da sessão POS serializada por vendedor (DB efémera, Testcontainers)', () => {
  let db: any;
  let arbitro: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let sessaoPOSService: (typeof import('@/server/services/comercial'))['sessaoPOSService'];
  let caixa: typeof import('@/server/services/financas/caixa.service');

  const sufixo = Date.now();
  const TENANT = `tenant-pos-788-${sufixo}`;
  const CONTROLO = `cpos788ctl${sufixo}`;
  const DUPLO = `cpos788dup${sufixo}`;
  const USERS = [CONTROLO, DUPLO];
  const ctxDe = (userId: string) => ({ tenantId: TENANT, userId });

  const abrir = (userId: string, sessaoCaixaId: string) =>
    runCtx(ctxDe(userId), () => sessaoPOSService.abrir({ sessaoCaixaId }, ctxDe(userId)));

  const abrirCaixa = async (userId: string) =>
    ((await runCtx(ctxDe(userId), () => caixa.abrirSessao({ fundoInicial: 500 } as any, ctxDe(userId)))) as any)
      .id as string;

  /**
   * O árbitro segura `LOCK TABLE "SessaoPOS" IN SHARE MODE` e lança as aberturas EM FILA: cada uma
   * só arranca depois de a anterior estar bloqueada (`comLinhaSeguraEmFila`, com a tranca de tabela).
   * A fila não enfraquece a corrida — sem a correcção a segunda lê antes de a primeira escrever, tal
   * como num duplo clique — e evita uma corrida do vitest: duas `await import('@/lib/auth')`
   * simultâneas (no `exigirEmailConfirmadoParaEmitir`) fazem a segunda cair no módulo real em vez
   * do `vi.mock`, e rebentar com ERR_MODULE_NOT_FOUND antes de tocar na base.
   */
  async function comTabelaSeguraEmFila<T>(concorrentes: Array<() => Promise<T>>) {
    const corridas: Promise<PromiseSettledResult<T>>[] = [];
    let bloqueados = 0;
    await arbitro.$transaction(
      async (tx: any) => {
        await tx.$executeRawUnsafe('LOCK TABLE "SessaoPOS" IN SHARE MODE');
        for (const [i, arrancar] of concorrentes.entries()) {
          let terminou = false;
          const p = arrancar().then(
            (value) => ({ status: 'fulfilled', value }) as PromiseFulfilledResult<T>,
            (reason) => ({ status: 'rejected', reason }) as PromiseRejectedResult,
          );
          p.then(() => {
            terminou = true;
          });
          corridas.push(p);
          bloqueados = await esperarPorTranca(arbitro, i + 1, () => terminou);
        }
      },
      { timeout: 60_000 },
    );
    return { resultados: await Promise.all(corridas), bloqueados };
  }

  const abertasDe = (vendedorId: string) =>
    db.sessaoPOS.count({ where: { tenantId: TENANT, vendedorId, status: 'ABERTA' } });

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ sessaoPOSService } = await import('@/server/services/comercial'));
    caixa = await import('@/server/services/financas/caixa.service');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
    arbitro = criarArbitro();

    await db.tenant.create({
      data: { id: TENANT, nome: 'Tenant POS abertura 788', slug: `pos-788-${sufixo}`, nuit: await nuitUnico(db) },
    });
    for (const id of USERS) {
      await db.user.create({
        data: { id, tenantId: TENANT, email: `${id}@test.mz`, nome: `Operador ${id}`, keycloakSub: `kc-${id}` },
      });
    }
    // Plano, séries, diários e o exercício/período corrente que `exigirPeriodoAbertoEm` pede.
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });
  }, 180_000);

  afterAll(async () => {
    if (arbitro) await arbitro.$disconnect();
  });

  it('controlo: em sequência, a segunda abertura no mesmo caixa recusa SESSAO_JA_ABERTA', async () => {
    const caixaId = await abrirCaixa(CONTROLO);
    await abrir(CONTROLO, caixaId);
    await expect(abrir(CONTROLO, caixaId)).rejects.toMatchObject({ code: 'SESSAO_JA_ABERTA' });
    expect(await abertasDe(CONTROLO)).toBe(1);
  });

  it('duplo clique: duas aberturas concorrentes (bloqueadas pelo árbitro) → uma cumpre, a outra SESSAO_JA_ABERTA, uma só ABERTA', async () => {
    const caixaId = await abrirCaixa(DUPLO);
    expect(await abertasDe(DUPLO)).toBe(0);

    const { resultados, bloqueados } = await comTabelaSeguraEmFila([
      () => abrir(DUPLO, caixaId),
      () => abrir(DUPLO, caixaId),
    ]);

    expect(bloqueados, 'as duas aberturas chegaram a esperar (no INSERT ou na advisory)').toBe(2);
    expect(await abertasDe(DUPLO), 'uma só SessaoPOS ABERTA do vendedor').toBe(1);
    const codigos = resultados.map(codigo);
    expect(codigos.filter((c) => c === undefined), 'exactamente uma abertura cumpre').toHaveLength(1);
    expect(codigos.filter((c) => c !== undefined), 'a outra é recusada').toEqual(['SESSAO_JA_ABERTA']);
  });
});
