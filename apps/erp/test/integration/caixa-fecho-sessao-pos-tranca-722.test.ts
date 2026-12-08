/**
 * Oráculo #722 — fecho do caixa contra uma venda a entrar numa sessão POS, determinista.
 *
 * `fecharSessoesPOSDoCaixaEmTx` (`comercial/sessao-pos-caixa.ts`, contrato do #270) tranca as
 * `SessaoPOS` vivas do caixa (`FOR UPDATE`) antes de contar as vendas PENDENTE: uma venda que está
 * a ser gravada nessa sessão segura a linha (`FOR KEY SHARE`, pela FK `Venda.sessaoPOSId`), e o fecho
 * espera pelo commit dela e conta-a. Sem a tranca, o fecho conta zero pendentes (a venda ainda não
 * está confirmada), fecha a sessão POS e o caixa, e a venda confirma-se a seguir numa sessão FECHADA.
 *
 * Contrato: com uma venda PENDENTE por confirmar na sessão POS, o fecho do caixa recusa com
 * `SESSAO_COM_VENDAS_PENDENTES` e nada muda — caixa ABERTA, sessão POS ABERTA, sem FECHAMENTO.
 *
 * A corrida é determinista (molde `caixa-fecho-tranca-558.test.ts`, caso b): o árbitro é a «venda»
 * — grava a Venda PENDENTE (número pela série VENDA real) e, antes de confirmar, lança o fecho e
 * espera em `pg_stat_activity` até o ver bloqueado; só então confirma.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { criarArbitro, esperarPorTranca } from './helpers/corrida';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

describe.skipIf(skip)('#722 — fecho do caixa tranca as sessões POS (DB efémera, Testcontainers)', () => {
  let db: any;
  let arbitro: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let caixa: typeof import('@/server/services/financas/caixa.service');
  let sessaoPOSService: (typeof import('@/server/services/comercial'))['sessaoPOSService'];
  let proximoNumeroSerie: (typeof import('@/server/services/financas/faturacao.service'))['proximoNumeroSerie'];

  const TS = Date.now();
  const TENANT = `tenant-cx-pos-722-${TS}`;
  const USER = `user-cx-pos-722-${TS}`;
  const ctx = { tenantId: TENANT, userId: USER };

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    caixa = await import('@/server/services/financas/caixa.service');
    ({ sessaoPOSService } = await import('@/server/services/comercial'));
    ({ proximoNumeroSerie } = await import('@/server/services/financas/faturacao.service'));
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
    arbitro = criarArbitro();

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant caixa POS 722', slug: `cx-pos-722-${TS}`, nuit: await nuitUnico(db) } });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `cx-pos-722-${TS}@test.mz`, nome: 'Operador', keycloakSub: `kc-cx-pos-722-${TS}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });
  }, 180_000);

  afterAll(async () => {
    if (arbitro) await arbitro.$disconnect();
  });

  it('venda PENDENTE por confirmar na sessão POS → o fecho espera, conta-a e recusa; nada muda', async () => {
    const sc: any = await runCtx(ctx, () => caixa.abrirSessao({ fundoInicial: 1000 } as any, ctx));
    const pos: any = await runCtx(ctx, () => sessaoPOSService.abrir({ sessaoCaixaId: sc.id }, ctx));

    let fecho!: Promise<PromiseSettledResult<unknown>[]>;
    let terminou = false;
    let bloqueados = 0;
    await arbitro.$transaction(
      async (tx: any) => {
        const numero = await proximoNumeroSerie(tx, 'VENDA' as any, ctx, new Date());
        await tx.venda.create({
          data: {
            tenantId: TENANT,
            numero,
            origem: 'POS',
            status: 'PENDENTE',
            vendedorId: USER,
            sessaoPOSId: pos.id,
            sessaoCaixaId: sc.id,
            subtotal: new Prisma.Decimal('100'),
            ivaTotal: new Prisma.Decimal('16'),
            total: new Prisma.Decimal('116'),
          },
        });
        fecho = Promise.allSettled([
          runCtx(ctx, () => caixa.fecharSessao({ sessaoCaixaId: sc.id, fundoFinal: 1000 } as any, ctx)),
        ]);
        fecho.then(() => {
          terminou = true;
        });
        bloqueados = await esperarPorTranca(arbitro, 1, () => terminou);
      },
      { timeout: 60_000 },
    );
    const [r] = await fecho;

    const caixaDepois = await db.sessaoCaixa.findFirst({ where: { id: sc.id, tenantId: TENANT } });
    const posDepois = await db.sessaoPOS.findFirst({ where: { id: pos.id, tenantId: TENANT } });
    expect(caixaDepois.status, 'o caixa não fecha com uma venda pendente lá dentro').toBe('ABERTA');
    expect(posDepois.status, 'a sessão POS não fecha com uma venda pendente lá dentro').toBe('ABERTA');
    expect(await db.movimentoCaixa.count({ where: { sessaoCaixaId: sc.id, tipo: 'FECHAMENTO' } })).toBe(0);
    expect(r.status === 'rejected' ? (r.reason as { code?: string }).code : 'cumpriu').toBe('SESSAO_COM_VENDAS_PENDENTES');
    expect(bloqueados, 'o fecho chegou a esperar pela venda').toBeGreaterThanOrEqual(1);
  });
});
