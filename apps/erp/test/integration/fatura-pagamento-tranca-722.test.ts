/**
 * Oráculo #722 — recebimento de factura (`registarPagamento`) sob concorrência, determinista.
 *
 * `registarPagamento` tranca a `Fatura` (`FOR UPDATE`, `trancarLinha`) antes de a ler: o saldo em
 * aberto e o `totalPago` que decidem vêm dessa leitura. Sem a tranca, dois recebimentos
 * simultâneos leem o mesmo `totalPago` e escrevem ambos `totalPago = lido + valor`: o segundo
 * apaga o primeiro (actualização perdida) e a factura fica com dois lançamentos D banco / C 411 e
 * um `totalPago` que só conta um deles — ou recebe duas vezes o total.
 *
 * Contrato:
 *   a. dois recebimentos do total → um passa; o outro recusa (`FATURA_NAO_PAGAVEL`, a factura já
 *      está PAGA); um só lançamento de recebimento.
 *   b. dois recebimentos parciais que cabem no saldo → os dois passam e o `totalPago` é a soma
 *      (nenhuma actualização perdida); dois lançamentos, Σ = totalPago.
 *
 * A corrida é determinista (molde `caixa-fecho-tranca-558.test.ts`): o árbitro segura a factura,
 * lança os dois recebimentos, espera em `pg_stat_activity` até os ver bloqueados e só então
 * liberta. Sem a tranca do serviço, os dois leem a factura antes de bloquear (na numeração do
 * diário e no `update` da factura).
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { comLinhaSegura, criarArbitro } from './helpers/corrida';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

// A sessão é fronteira, não domínio — o módulo de faturação importa-a para o travão de emissão.
vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

const dec = (v: unknown) => new Prisma.Decimal(String(v));

describe.skipIf(skip)('#722 — recebimento de factura com tranca (DB efémera, Testcontainers)', () => {
  let db: any;
  let arbitro: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let fat: typeof import('@/server/services/financas/faturacao.service');
  let val: typeof import('@/lib/validations/faturacao');

  const TS = Date.now();
  const TENANT = `tenant-fat-722-${TS}`;
  const USER = `user-fat-722-${TS}`;
  const ctx = {
    tenantId: TENANT,
    userId: USER,
    permissions: new Set(['faturacao:fatura:pagar', 'caixa:operar', 'financas:banca:escrita']),
  };
  let clienteId: string;
  let contaBancariaId: string;

  /** Factura de 10 × 100 a 16% → 1160,00. */
  async function emitir(): Promise<string> {
    const agora = new Date();
    const input = val.EmitirFaturaSchema.parse({
      clienteId,
      dataEmissao: agora,
      dataVencimento: new Date(agora.getTime() + 30 * 86_400_000),
      linhas: [{ descricao: 'Mercadoria', quantidade: 10, precoUnitario: 100, taxaIva: 0.16 }],
    });
    const f: any = await runCtx(ctx, () => fat.emitirFatura(input, ctx));
    return f.id;
  }

  const receber = (faturaId: string, valor: number) =>
    runCtx(ctx, () =>
      fat.registarPagamento(
        { faturaId, valor, dataPagamento: new Date(), formaPagamento: 'TRANSFERENCIA_BANCARIA', contaBancariaId } as any,
        ctx,
      ),
    );

  const recebimentos = (faturaId: string) =>
    db.lancamento.findMany({ where: { tenantId: TENANT, documentoOrigemId: faturaId, origem: 'PAGAMENTO' } });

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    fat = await import('@/server/services/financas/faturacao.service');
    val = await import('@/lib/validations/faturacao');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
    arbitro = criarArbitro();

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant factura 722', slug: `fat-722-${TS}`, nuit: await nuitUnico(db) } });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `fat-722-${TS}@test.mz`, nome: 'Financeiro', keycloakSub: `kc-fat-722-${TS}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });
    const cliente = await db.cliente.create({
      data: {
        tenantId: TENANT, nome: 'Cliente Pagador 722', tipo: 'JURIDICA', nuit: await nuitUnico(db),
        email: `cli-fat-722-${TS}@test.mz`, telefone: '840000722', codigo: `CLI-FAT-722-${TS}`,
      },
    });
    clienteId = cliente.id;
    const pgc123 = await db.contaPGC.findFirst({ where: { tenantId: TENANT, codigo: '123' } });
    expect(pgc123, 'ContaPGC 123 no bootstrap').not.toBeNull();
    const cb = await db.contaBancaria.create({
      data: {
        tenantId: TENANT, banco: 'Banco 722', agencia: '0001', numeroConta: `FAT-722-${TS}`,
        tipoConta: 'CORRENTE', contaContabilId: pgc123.id, ativo: true,
      },
    });
    contaBancariaId = cb.id;
  }, 180_000);

  afterAll(async () => {
    if (arbitro) await arbitro.$disconnect();
  });

  it('a: dois recebimentos do total → um passa, o outro FATURA_NAO_PAGAVEL; um só lançamento', async () => {
    const id = await emitir();

    const { resultados, bloqueados } = await comLinhaSegura(arbitro, 'Fatura', id, 2, () => [
      receber(id, 1160),
      receber(id, 1160),
    ]);

    expect(await recebimentos(id), 'lançamentos de recebimento').toHaveLength(1);
    const f = await db.fatura.findFirst({ where: { id, tenantId: TENANT } });
    expect(f.status).toBe('PAGA');
    expect(dec(f.totalPago).toFixed(2)).toBe('1160.00');
    const ko = resultados.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(ko.map((r) => r.reason?.code ?? r.reason?.message)).toEqual(['FATURA_NAO_PAGAVEL']);
    expect(bloqueados, 'recebimentos bloqueados pelo árbitro').toBeGreaterThanOrEqual(2);
  });

  it('b: dois recebimentos parciais concorrentes → os dois contam no totalPago (nenhum se perde)', async () => {
    const id = await emitir();

    const { resultados, bloqueados } = await comLinhaSegura(arbitro, 'Fatura', id, 2, () => [
      receber(id, 500),
      receber(id, 300),
    ]);

    expect(
      resultados.map((r) => (r.status === 'fulfilled' ? 'ok' : (r.reason?.code ?? r.reason?.message))),
    ).toEqual(['ok', 'ok']);
    const ls = await recebimentos(id);
    expect(ls, 'lançamentos de recebimento').toHaveLength(2);
    const f = await db.fatura.findFirst({ where: { id, tenantId: TENANT } });
    expect(dec(f.totalPago).toFixed(2), 'totalPago = 500 + 300').toBe('800.00');
    expect(f.status).toBe('PARCIALMENTE_PAGA');
    expect(bloqueados, 'recebimentos bloqueados pelo árbitro').toBeGreaterThanOrEqual(2);
  });
});
