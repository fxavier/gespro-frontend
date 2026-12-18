/**
 * #947 — a nota de crédito chega ao histórico de transacções do cliente.
 *
 * Contrato (append-only, como #134/#886/#936; nenhuma entrada existente se altera):
 *   a. Emitir a NC escreve UMA entrada NOTA_CREDITO/PENDENTE pelo total, referência = número da NC,
 *      no cliente da factura original.
 *   b. Liquidar por COMPENSACAO acrescenta NOTA_CREDITO/CONCLUIDO pelo total na referência da NC e,
 *      na referência da FACTURA, NOTA_CREDITO/CONCLUIDO pelo valor abatido — a factura saldada pela
 *      NC deixa de ter só a entrada PENDENTE da emissão. As entradas anteriores ficam como estavam.
 *   c. Liquidar por DEVOLUCAO acrescenta NOTA_CREDITO/CONCLUIDO na referência da NC e não escreve
 *      nada na referência da factura (não lhe abate nada).
 *   d. A liquidação em tx da devolução/troca (`liquidarNotaCreditoEmTx`, abate ao documento da troca)
 *      passa pelo mesmo núcleo: NOTA_CREDITO/CONCLUIDO na referência da NC, nada na factura original.
 *   e. Cancelar a NC acrescenta NOTA_CREDITO/CANCELADO pelo total, mesma referência; um cancelamento
 *      recusado não escreve nada.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

const dec = (v: unknown) => new Prisma.Decimal(String(v));

describe.skipIf(skip)('#947 — notas de crédito no histórico do cliente (DB efémera)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let fat: typeof import('@/server/services/financas/faturacao.service');
  let val: typeof import('@/lib/validations/faturacao');

  const sufixo = Date.now();
  const TENANT = `tenant-nc-947-${sufixo}`;
  const USER = `user-nc-947-${sufixo}`;
  const ctx = { tenantId: TENANT, userId: USER, permissions: new Set(['financas:banca:escrita']) };
  const noCtx = <T>(fn: () => Promise<T>) => runCtx(ctx, fn);

  let clienteId: string;
  let contaCorrenteId: string;

  /** Factura a crédito de 10 × 100 + 16% = 1160. */
  async function emitirFatura(): Promise<{ id: string; numero: string }> {
    const hoje = new Date();
    const input = val.EmitirFaturaSchema.parse({
      clienteId,
      dataEmissao: hoje,
      dataVencimento: new Date(hoje.getTime() + 30 * 86_400_000),
      linhas: [{ descricao: 'Mercadoria', quantidade: 10, precoUnitario: 100, taxaIva: 0.16 }],
    });
    const f: any = await noCtx(() => fat.emitirFatura(input, ctx));
    return { id: f.id, numero: f.numero };
  }

  /** NC de `quantidade` × 100 + 16% sobre a factura. */
  async function emitirNC(faturaOriginalId: string, quantidade: number): Promise<{ id: string; numero: string }> {
    const input = val.EmitirNotaCreditoSchema.parse({
      faturaOriginalId,
      motivo: 'Mercadoria devolvida',
      dataEmissao: new Date(),
      linhas: [{ descricao: 'Artigo devolvido', quantidade, precoUnitario: 100, taxaIva: 0.16 }],
    });
    const nc: any = await noCtx(() => fat.emitirNotaCredito(input, ctx));
    return { id: nc.id, numero: nc.numero };
  }

  const historico = (referencia: string) =>
    db.historicoTransacao.findMany({ where: { tenantId: TENANT, clienteId, referencia }, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    fat = await import('@/server/services/financas/faturacao.service');
    val = await import('@/lib/validations/faturacao');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant NC 947', slug: `nc-947-${sufixo}`, nuit: await nuitUnico(db) } });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `nc-947-${sufixo}@test.mz`, nome: 'Operador NC 947', keycloakSub: `kc-nc-947-${sufixo}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    const cliente = await db.cliente.create({
      data: {
        tenantId: TENANT,
        nome: 'Cliente NC 947',
        tipo: 'JURIDICA',
        nuit: '400000947',
        email: `cliente-nc-947-${sufixo}@test.mz`,
        telefone: '840000947',
        codigo: `CLI-NC-947-${sufixo}`,
      },
    });
    clienteId = cliente.id;

    const pgc123 = await db.contaPGC.findFirst({ where: { tenantId: TENANT, codigo: '123' } });
    const corrente = await db.contaBancaria.create({
      data: {
        tenantId: TENANT,
        banco: 'Banco NC 947',
        agencia: '0001',
        numeroConta: `CORRENTE-947-${sufixo}`,
        tipoConta: 'CORRENTE',
        contaContabilId: pgc123.id,
        ativo: true,
      },
    });
    contaCorrenteId = corrente.id;
  });

  afterAll(async () => {
    if (db) await db.$disconnect();
  });

  it('a: emitir a NC escreve NOTA_CREDITO/PENDENTE pelo total no cliente da factura', async () => {
    const f = await emitirFatura();
    const nc = await emitirNC(f.id, 2);

    const h = await historico(nc.numero);
    expect(h).toHaveLength(1);
    expect(h[0].tipo).toBe('NOTA_CREDITO');
    expect(h[0].status).toBe('PENDENTE');
    expect(dec(h[0].valor).toFixed(2)).toBe('232.00');
    expect(h[0].descricao).toContain(`Nota de crédito ${nc.numero}`);
    expect(h[0].descricao).toContain(f.numero);
    expect(h[0].userId).toBe(USER);
  });

  it('b: COMPENSACAO salda a factura — CONCLUIDO na NC e na factura; as anteriores ficam como estavam', async () => {
    const f = await emitirFatura();
    const [daFatura] = await historico(f.numero);
    expect(daFatura.status, 'pré-condição: factura a crédito nasce PENDENTE').toBe('PENDENTE');
    const nc = await emitirNC(f.id, 10);
    const [daNC] = await historico(nc.numero);

    await noCtx(() => fat.liquidarNotaCredito({ id: nc.id, forma: 'COMPENSACAO', data: new Date() } as any, ctx));

    expect((await db.fatura.findFirst({ where: { id: f.id } })).status).toBe('PAGA');
    const hNC = await historico(nc.numero);
    expect(hNC).toHaveLength(2);
    expect(hNC[0]).toEqual(daNC);
    expect(hNC[1].tipo).toBe('NOTA_CREDITO');
    expect(hNC[1].status).toBe('CONCLUIDO');
    expect(dec(hNC[1].valor).toFixed(2)).toBe('1160.00');

    const hF = await historico(f.numero);
    expect(hF).toHaveLength(2);
    expect(hF[0]).toEqual(daFatura);
    expect(hF[1].tipo).toBe('NOTA_CREDITO');
    expect(hF[1].status).toBe('CONCLUIDO');
    expect(dec(hF[1].valor).toFixed(2)).toBe('1160.00');
    expect(hF[1].descricao).toContain(nc.numero);
  });

  it('c: DEVOLUCAO conclui a NC e não escreve na factura', async () => {
    const f = await emitirFatura();
    const nc = await emitirNC(f.id, 1);

    await noCtx(() =>
      fat.liquidarNotaCredito(
        { id: nc.id, forma: 'DEVOLUCAO', data: new Date(), formaPagamento: 'TRANSFERENCIA_BANCARIA', contaBancariaId: contaCorrenteId } as any,
        ctx,
      ),
    );

    const hNC = await historico(nc.numero);
    expect(hNC.map((h: any) => `${h.tipo}/${h.status}`)).toEqual(['NOTA_CREDITO/PENDENTE', 'NOTA_CREDITO/CONCLUIDO']);
    expect(dec(hNC[1].valor).toFixed(2)).toBe('116.00');
    expect(await historico(f.numero)).toHaveLength(1);
  });

  it('d: liquidarNotaCreditoEmTx (troca) conclui a NC pelo núcleo e não toca na factura original', async () => {
    const f = await emitirFatura();
    const nc = await emitirNC(f.id, 1);

    await noCtx(() =>
      db.$transaction((tx: any) =>
        fat.liquidarNotaCreditoEmTx(
          tx,
          { notaCreditoId: nc.id, data: new Date(), numerario: new Prisma.Decimal(0), compensado: new Prisma.Decimal('116') },
          ctx,
        ),
      ),
    );

    const hNC = await historico(nc.numero);
    expect(hNC.map((h: any) => `${h.tipo}/${h.status}`)).toEqual(['NOTA_CREDITO/PENDENTE', 'NOTA_CREDITO/CONCLUIDO']);
    expect(await historico(f.numero)).toHaveLength(1);
  });

  it('e: cancelar acrescenta NOTA_CREDITO/CANCELADO pelo total; recusado não escreve nada', async () => {
    const f = await emitirFatura();
    const nc = await emitirNC(f.id, 1);
    const [daEmissao] = await historico(nc.numero);

    await noCtx(() => fat.cancelarNotaCredito(nc.id, 'Emitida por engano', ctx));

    const h = await historico(nc.numero);
    expect(h).toHaveLength(2);
    expect(h[0]).toEqual(daEmissao);
    expect(h[1].tipo).toBe('NOTA_CREDITO');
    expect(h[1].status).toBe('CANCELADO');
    expect(dec(h[1].valor).toFixed(2)).toBe('116.00');
    expect(h[1].descricao).toBe(`Cancelamento da nota de crédito ${nc.numero} — Emitida por engano`);

    await expect(noCtx(() => fat.cancelarNotaCredito(nc.id, 'Outra vez', ctx))).rejects.toMatchObject({
      code: 'TRANSICAO_INVALIDA',
    });
    expect(await historico(nc.numero)).toHaveLength(2);
  });
});
