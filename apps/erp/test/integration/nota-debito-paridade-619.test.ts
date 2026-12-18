/**
 * #619 — a nota de débito guarda os lançamentos que cria, como a nota de crédito:
 *
 *   (a) cancelar grava `NotaDebito.lancamentoEstornoId` = o estorno do lançamento da emissão;
 *   (b) cancelar uma ND cujo lançamento já foi estornado à mão na contabilidade ADOPTA esse
 *       estorno (não estorna outra vez) e grava-o na coluna;
 *   (c) liquidar grava `NotaDebito.lancamentoLiquidacaoId` = o lançamento do recebimento
 *       (D conta do meio / C 411, origem PAGAMENTO).
 *
 * Antes do #619 estes lançamentos só se achavam por `Lancamento.lancamentoEstornoId` e por
 * `documentoOrigemId` + origem — o detalhe da ND não ligava ao recebimento.
 *
 * O tenant é montado pelos serviços reais (`bootstrapContabilidade`, `emitirNotaDebito`).
 * Requer: Docker em execução + @testcontainers/postgresql
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

describe.skipIf(skip)('#619 — ND guarda o estorno e a liquidação — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let fat: any;
  let cont: any;
  let val: typeof import('@/lib/validations/faturacao');

  const sufixo = Date.now();
  const TENANT = `tenant-nd-619-${sufixo}`;
  const USER = `user-nd-619-${sufixo}`;
  const ctx = { tenantId: TENANT, userId: USER, permissions: new Set(['faturacao:nd:liquidar', 'financas:banca:escrita']) };
  const noCtx = <T>(fn: () => Promise<T>) => runCtx(ctx, fn);

  let clienteId: string;
  let contaCorrenteId: string;

  async function emitirND(): Promise<{ id: string; lancamentoId: string }> {
    const input = val.EmitirNotaDebitoSchema.parse({
      clienteId,
      motivo: 'Acerto de preço',
      dataEmissao: new Date(),
      linhas: [{ descricao: 'Acerto', quantidade: 1, precoUnitario: 100, taxaIva: 0.16 }],
    });
    const r: any = await noCtx(() => fat.emitirNotaDebito(input, ctx));
    const nd = await db.notaDebito.findFirst({ where: { id: r.id, tenantId: TENANT } });
    return { id: nd.id, lancamentoId: nd.lancamentoId };
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    fat = await import('@/server/services/financas/faturacao.service');
    cont = await import('@/server/services/financas/contabilidade.service');
    val = await import('@/lib/validations/faturacao');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant ND 619', slug: `nd-619-${sufixo}`, nuit: await nuitUnico(db) } });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `nd-619-${sufixo}@test.mz`, nome: 'Operador ND', keycloakSub: `kc-nd-619-${sufixo}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    const cliente = await db.cliente.create({
      data: {
        tenantId: TENANT,
        nome: 'Cliente ND 619',
        tipo: 'JURIDICA',
        nuit: '400000619',
        email: `cliente-nd-619-${sufixo}@test.mz`,
        telefone: '840000619',
        codigo: `CLI-ND-619-${sufixo}`,
      },
    });
    clienteId = cliente.id;

    const pgc123 = await db.contaPGC.findFirst({ where: { tenantId: TENANT, codigo: '123' } });
    const corrente = await db.contaBancaria.create({
      data: {
        tenantId: TENANT,
        banco: 'Banco ND',
        agencia: '0001',
        numeroConta: `CORRENTE-619-${sufixo}`,
        tipoConta: 'CORRENTE',
        contaContabilId: pgc123.id,
        ativo: true,
      },
    });
    contaCorrenteId = corrente.id;
  });

  it('(a) cancelar grava lancamentoEstornoId com o estorno do lançamento da emissão', async () => {
    const nd = await emitirND();
    await noCtx(() => fat.cancelarNotaDebito(nd.id, 'Emitida por engano', ctx));

    const estorno = await db.lancamento.findFirst({ where: { tenantId: TENANT, lancamentoEstornoId: nd.lancamentoId } });
    expect(estorno, 'lançamento de estorno').not.toBeNull();
    const gravada = await db.notaDebito.findFirst({ where: { id: nd.id } });
    expect(gravada.lancamentoEstornoId).toBe(estorno.id);
    expect(gravada.lancamentoLiquidacaoId).toBeNull();
  });

  it('(b) lançamento já estornado à mão: o cancelamento adopta esse estorno e não estorna outra vez', async () => {
    const nd = await emitirND();
    await noCtx(() => cont.estornarLancamento({ lancamentoId: nd.lancamentoId, motivo: 'Estorno manual (#619)' }, ctx));
    const manual = await db.lancamento.findFirst({ where: { tenantId: TENANT, lancamentoEstornoId: nd.lancamentoId } });

    await noCtx(() => fat.cancelarNotaDebito(nd.id, 'Já estornada', ctx));

    expect(await db.lancamento.count({ where: { tenantId: TENANT, lancamentoEstornoId: nd.lancamentoId } })).toBe(1);
    expect((await db.notaDebito.findFirst({ where: { id: nd.id } })).lancamentoEstornoId).toBe(manual.id);
  });

  it('(c) liquidar grava lancamentoLiquidacaoId com o lançamento do recebimento', async () => {
    const nd = await emitirND();
    await noCtx(() =>
      fat.liquidarNotaDebito(
        { id: nd.id, dataPagamento: new Date(), formaPagamento: 'TRANSFERENCIA_BANCARIA', contaBancariaId: contaCorrenteId },
        ctx,
      ),
    );

    const recebimento = await db.lancamento.findFirst({
      where: { tenantId: TENANT, documentoOrigemId: nd.id, origem: 'PAGAMENTO' },
    });
    expect(recebimento, 'lançamento do recebimento').not.toBeNull();
    const gravada = await db.notaDebito.findFirst({ where: { id: nd.id } });
    expect(gravada.lancamentoLiquidacaoId).toBe(recebimento.id);
    expect(gravada.lancamentoEstornoId).toBeNull();
  });
});
