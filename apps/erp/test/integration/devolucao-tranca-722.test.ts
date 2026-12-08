/**
 * Oráculo #722 — transições da devolução sob concorrência, deterministas.
 *
 * `lerDevolucaoTrancada` tranca a `Devolucao` (`FOR UPDATE`) antes de a ler: é dessa leitura que
 * vem o estado que decide `aprovar`, `rejeitar` e `processar`. Sem a tranca, um «Rejeitar»
 * atrasado carimba REJEITADA por cima de uma devolução já APROVADA, e dois «Processar» passam
 * ambos (cada um a emitir a sua NC e a reentrar o stock).
 *
 * Contrato:
 *   a. `aprovar` e `rejeitar` concorrentes numa PENDENTE → um vence; o outro TRANSICAO_INVALIDA.
 *   b. dois `processar` concorrentes numa APROVADA → um PROCESSADA; o outro TRANSICAO_INVALIDA.
 *
 * A corrida é determinista (molde `caixa-fecho-tranca-558.test.ts`): o árbitro segura a linha da
 * devolução, lança os pedidos, espera em `pg_stat_activity` até os ver bloqueados e só então
 * liberta. Sem a tranca, os dois leem o estado antes de bloquear (no `update` da devolução).
 *
 * As devoluções são fixtures sem factura nem reembolso: o que se prova é a transição; a NC de (b)
 * é a consequência que a tranca evita duplicar, não o que aqui se mede.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { comLinhaSegura, criarArbitro } from './helpers/corrida';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

// A sessão é fronteira, não domínio — o módulo de faturação importa-a.
vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

describe.skipIf(skip)('#722 — devolução com tranca (DB efémera, Testcontainers)', () => {
  let db: any;
  let arbitro: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let svc: (typeof import('@/server/services/comercial'))['devolucaoService'];

  const TS = Date.now();
  const TENANT = `tenant-dev-722-${TS}`;
  const USER = `user-dev-722-${TS}`;
  const ctx = { tenantId: TENANT, userId: USER };
  let clienteId: string;
  let seq = 0;

  async function devolucao(status: 'PENDENTE' | 'APROVADA'): Promise<string> {
    seq += 1;
    const d = await db.devolucao.create({
      data: {
        tenantId: TENANT,
        numero: `DEV-722-${TS}-${seq}`, // fixture fora da série: nenhum documento da UI a usa
        clienteId,
        motivo: 'DEFEITO',
        status,
        valorTotal: '100',
        reembolso: false,
        ...(status === 'APROVADA' ? { aprovadoPorId: USER, aprovadoEm: new Date() } : {}),
      },
    });
    return d.id;
  }

  const recusas = (rs: PromiseSettledResult<unknown>[]) =>
    rs
      .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      .map((r) => r.reason?.code ?? r.reason?.message);

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ devolucaoService: svc } = await import('@/server/services/comercial'));
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
    arbitro = criarArbitro();

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant devolução 722', slug: `dev-722-${TS}`, nuit: await nuitUnico(db) } });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `dev-722-${TS}@test.mz`, nome: 'Gestor', keycloakSub: `kc-dev-722-${TS}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });
    const cliente = await db.cliente.create({
      data: {
        tenantId: TENANT, nome: 'Cliente Devolução', tipo: 'JURIDICA', nuit: await nuitUnico(db),
        email: `cli-dev-722-${TS}@test.mz`, telefone: '840000722', codigo: `CLI-DEV-722-${TS}`,
      },
    });
    clienteId = cliente.id;
  }, 180_000);

  afterAll(async () => {
    if (arbitro) await arbitro.$disconnect();
  });

  it('a: aprovar e rejeitar concorrentes numa PENDENTE → um vence, o outro TRANSICAO_INVALIDA', async () => {
    const id = await devolucao('PENDENTE');

    const { resultados, bloqueados } = await comLinhaSegura(arbitro, 'Devolucao', id, 2, () => [
      runCtx(ctx, () => svc.aprovar(id, ctx)),
      runCtx(ctx, () => svc.rejeitar(id, ctx)),
    ]);

    expect(resultados.filter((r) => r.status === 'fulfilled'), 'pedidos que passaram').toHaveLength(1);
    expect(recusas(resultados)).toEqual(['TRANSICAO_INVALIDA']);
    const vencedor = resultados[0].status === 'fulfilled' ? 'APROVADA' : 'REJEITADA';
    const d = await db.devolucao.findFirst({ where: { id, tenantId: TENANT } });
    expect(d.status, 'o estado final é o do pedido que venceu').toBe(vencedor);
    expect(bloqueados, 'pedidos bloqueados pelo árbitro').toBeGreaterThanOrEqual(2);
  });

  it('b: dois processar concorrentes numa APROVADA → um PROCESSADA, o outro TRANSICAO_INVALIDA', async () => {
    const id = await devolucao('APROVADA');

    const { resultados, bloqueados } = await comLinhaSegura(arbitro, 'Devolucao', id, 2, () => [
      runCtx(ctx, () => svc.processar(id, ctx)),
      runCtx(ctx, () => svc.processar(id, ctx)),
    ]);

    expect(resultados.filter((r) => r.status === 'fulfilled'), 'processamentos que passaram').toHaveLength(1);
    expect(recusas(resultados)).toEqual(['TRANSICAO_INVALIDA']);
    const d = await db.devolucao.findFirst({ where: { id, tenantId: TENANT } });
    expect(d.status).toBe('PROCESSADA');
    expect(bloqueados, 'pedidos bloqueados pelo árbitro').toBeGreaterThanOrEqual(2);
  });
});
