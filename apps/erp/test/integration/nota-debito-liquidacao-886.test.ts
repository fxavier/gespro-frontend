/**
 * #886 — nota de débito: concorrência da liquidação e histórico do cliente.
 *
 * Contrato:
 *   a. Duas liquidações concorrentes da mesma ND → uma só vence; a outra recusa com
 *      TRANSICAO_INVALIDA; um só lançamento de recebimento e uma só entrada PAGAMENTO no histórico.
 *   b. Liquidar e cancelar em paralelo → um só vence; o estado final bate com o que ficou escrito
 *      (recebimento XOR estorno).
 *   c. Emitir a ND escreve UMA entrada no histórico do cliente (AJUSTE, PENDENTE, pelo total,
 *      referência = número da ND), como a factura faz na emissão.
 *   d. Liquidar a ND escreve uma entrada NOVA (PAGAMENTO, CONCLUIDO, pelo total); a da emissão
 *      não se altera (append-only).
 *   e. (#936) Cancelar a ND escreve uma entrada NOVA (AJUSTE, CANCELADO, pelo total, mesma
 *      referência) que neutraliza a PENDENTE da emissão; a da emissão não se altera.
 *
 * Recebimento parcial: decidido NÃO suportar (comentário na #886) — liquidar recebe sempre o total.
 *
 * As corridas são deterministas (molde `caixa-fecho-tranca-558`): uma tx do teste segura a linha
 * da ND, espera em `pg_stat_activity` até ver as duas chamadas à espera de tranca, e só então liberta.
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

describe.skipIf(skip)('#886 — liquidação da nota de débito: tranca e histórico (DB efémera)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let fat: any;
  let val: typeof import('@/lib/validations/faturacao');

  const sufixo = Date.now();
  const TENANT = `tenant-nd-886-${sufixo}`;
  const USER = `user-nd-886-${sufixo}`;
  const ctx = { tenantId: TENANT, userId: USER, permissions: new Set(['faturacao:nd:liquidar', 'financas:banca:escrita']) };
  const noCtx = <T>(fn: () => Promise<T>) => runCtx(ctx, fn);

  let clienteId: string;
  let contaCorrenteId: string;

  /** ND de 1 × 100 a 16% → total 116. */
  async function emitirND(): Promise<{ id: string; numero: string }> {
    const input = val.EmitirNotaDebitoSchema.parse({
      clienteId,
      motivo: 'Juros de mora',
      dataEmissao: new Date(),
      linhas: [{ descricao: 'Juros', quantidade: 1, precoUnitario: 100, taxaIva: 0.16 }],
    });
    const r: any = await noCtx(() => fat.emitirNotaDebito(input, ctx));
    return { id: r.id, numero: r.numero };
  }

  const liquidar = (id: string) =>
    noCtx(() =>
      fat.liquidarNotaDebito(
        { id, dataPagamento: new Date(), formaPagamento: 'TRANSFERENCIA_BANCARIA', contaBancariaId: contaCorrenteId },
        ctx,
      ),
    );
  const cancelar = (id: string) => noCtx(() => fat.cancelarNotaDebito(id, 'Emitida por engano', ctx));

  async function esperarPorTranca(n: number): Promise<number> {
    let visto = 0;
    for (let i = 0; i < 100; i++) {
      const [{ c }] = await db.$queryRaw<{ c: number }[]>`
        SELECT count(*)::int AS c FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND datname = current_database()`;
      visto = c;
      if (c >= n) break;
      await new Promise((res) => setTimeout(res, 50));
    }
    return visto;
  }

  /** Segura a linha da ND (FOR UPDATE) enquanto os concorrentes arrancam, e liberta-a. */
  async function comLinhaSegura<T>(ndId: string, concorrentes: () => Promise<T>[]) {
    let corridas!: Promise<PromiseSettledResult<T>[]>;
    let vistos = 0;
    await db.$transaction(
      async (tx: any) => {
        await tx.$queryRaw`SELECT id FROM "NotaDebito" WHERE id = ${ndId} FOR UPDATE`;
        corridas = Promise.allSettled(concorrentes());
        vistos = await esperarPorTranca(2);
      },
      { timeout: 30_000 },
    );
    expect(vistos, 'as duas chamadas tinham de estar à espera da tranca').toBeGreaterThanOrEqual(2);
    return corridas;
  }

  const codigo = (r: PromiseSettledResult<unknown>) =>
    r.status === 'rejected' ? (r.reason as { code?: string }).code : undefined;

  const recebimentos = (ndId: string) =>
    db.lancamento.findMany({ where: { tenantId: TENANT, documentoOrigemId: ndId, origem: 'PAGAMENTO' } });
  const historico = (numero: string) =>
    db.historicoTransacao.findMany({ where: { tenantId: TENANT, clienteId, referencia: numero }, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    fat = await import('@/server/services/financas/faturacao.service');
    val = await import('@/lib/validations/faturacao');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant ND 886', slug: `nd-886-${sufixo}`, nuit: await nuitUnico(db) } });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `nd-886-${sufixo}@test.mz`, nome: 'Operador ND 886', keycloakSub: `kc-nd-886-${sufixo}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    const cliente = await db.cliente.create({
      data: {
        tenantId: TENANT,
        nome: 'Cliente ND 886',
        tipo: 'JURIDICA',
        nuit: '400000886',
        email: `cliente-nd-886-${sufixo}@test.mz`,
        telefone: '840000886',
        codigo: `CLI-ND-886-${sufixo}`,
      },
    });
    clienteId = cliente.id;

    const pgc123 = await db.contaPGC.findFirst({ where: { tenantId: TENANT, codigo: '123' } });
    const corrente = await db.contaBancaria.create({
      data: {
        tenantId: TENANT,
        banco: 'Banco ND 886',
        agencia: '0001',
        numeroConta: `CORRENTE-886-${sufixo}`,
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

  it('a: liquidar × 2 em paralelo → uma vence, a outra TRANSICAO_INVALIDA; um só recebimento', async () => {
    const nd = await emitirND();

    const r = await comLinhaSegura(nd.id, () => [liquidar(nd.id), liquidar(nd.id)]);

    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(r.map(codigo).filter(Boolean)).toEqual(['TRANSICAO_INVALIDA']);
    expect((await db.notaDebito.findFirst({ where: { id: nd.id } })).status).toBe('LIQUIDADA');
    expect(await recebimentos(nd.id)).toHaveLength(1);
    expect((await historico(nd.numero)).filter((h: any) => h.tipo === 'PAGAMENTO')).toHaveLength(1);
  });

  it('b: liquidar × cancelar em paralelo → um só vence e o que ficou escrito bate com o estado', async () => {
    const nd = await emitirND();

    const r = await comLinhaSegura(nd.id, () => [liquidar(nd.id), cancelar(nd.id)]);

    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(r.map(codigo).filter(Boolean)).toEqual(['TRANSICAO_INVALIDA']);
    const gravada = await db.notaDebito.findFirst({ where: { id: nd.id } });
    const estornos = await db.lancamento.count({ where: { tenantId: TENANT, lancamentoEstornoId: gravada.lancamentoId } });
    if (gravada.status === 'LIQUIDADA') {
      expect(await recebimentos(nd.id)).toHaveLength(1);
      expect(estornos).toBe(0);
    } else {
      expect(gravada.status).toBe('CANCELADA');
      expect(await recebimentos(nd.id)).toHaveLength(0);
      expect(estornos).toBe(1);
    }
  });

  it('c: emitir a ND escreve uma entrada AJUSTE/PENDENTE pelo total no histórico do cliente', async () => {
    const nd = await emitirND();

    const h = await historico(nd.numero);
    expect(h).toHaveLength(1);
    expect(h[0].tipo).toBe('AJUSTE');
    expect(h[0].status).toBe('PENDENTE');
    expect(dec(h[0].valor).toFixed(2)).toBe('116.00');
    expect(h[0].descricao).toContain(`Nota de débito ${nd.numero}`);
    expect(h[0].userId).toBe(USER);
  });

  it('d: liquidar acrescenta PAGAMENTO/CONCLUIDO pelo total; a entrada da emissão fica como estava', async () => {
    const nd = await emitirND();
    const [daEmissao] = await historico(nd.numero);

    await liquidar(nd.id);

    const h = await historico(nd.numero);
    expect(h).toHaveLength(2);
    expect(h[0]).toEqual(daEmissao);
    expect(h[1].tipo).toBe('PAGAMENTO');
    expect(h[1].status).toBe('CONCLUIDO');
    expect(dec(h[1].valor).toFixed(2)).toBe('116.00');
    expect(h[1].descricao).toBe(`Recebimento da nota de débito ${nd.numero}`);
  });

  it('e (#936): cancelar acrescenta AJUSTE/CANCELADO pelo total; a entrada da emissão fica como estava', async () => {
    const nd = await emitirND();
    const [daEmissao] = await historico(nd.numero);

    await cancelar(nd.id);

    const h = await historico(nd.numero);
    expect(h).toHaveLength(2);
    expect(h[0]).toEqual(daEmissao);
    expect(h[1].tipo).toBe('AJUSTE');
    expect(h[1].status).toBe('CANCELADO');
    expect(dec(h[1].valor).toFixed(2)).toBe('116.00');
    expect(h[1].descricao).toBe(`Cancelamento da nota de débito ${nd.numero} — Emitida por engano`);
    expect(h[1].userId).toBe(USER);
  });

  it('e (#936): um cancelamento recusado não deixa entrada no histórico', async () => {
    const nd = await emitirND();
    await liquidar(nd.id);

    await expect(cancelar(nd.id)).rejects.toMatchObject({ code: 'TRANSICAO_INVALIDA' });

    expect((await historico(nd.numero)).filter((x: any) => x.status === 'CANCELADO')).toHaveLength(0);
  });
});
