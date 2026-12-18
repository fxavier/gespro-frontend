/**
 * #954 — backfill do histórico do cliente para as notas de crédito anteriores ao #947 (PR #950).
 *
 * Oráculo: o que os caminhos vivos escrevem HOJE. O teste emite, liquida e cancela NC pelos
 * serviços (pós-#950, logo com entradas), guarda essas entradas, apaga-as para pôr a base no
 * estado anterior ao #950 e corre o SQL da migração `*_historico_nc_backfill`. O resultado tem de
 * ser o mesmo conjunto que os caminhos vivos escreveram (sem id/createdAt; o cancelamento, que não
 * tem coluna de data, com a do trilho de auditoria — a segundos do `new Date()` do caminho vivo).
 *
 * Cenários:
 *   A. NC emitida                                   → PENDENTE.
 *   B. COMPENSACAO na factura original              → PENDENTE + CONCLUIDO (NC) + CONCLUIDO na factura.
 *      (a CONCLUIDO da NC é mantida da corrida viva: o backfill não a duplica.)
 *   C. DEVOLUCAO                                    → PENDENTE + CONCLUIDO «devolvida»; nada na factura.
 *   D. troca (NC compensada no documento da troca)  → PENDENTE + CONCLUIDO; nada na factura.
 *   E. cancelada                                    → PENDENTE + CANCELADO.
 *   F. anulação POS pelos meios originais (a crédito) → como B.
 *   G. COMPENSACAO mista (parte devolvida em numerário, resto abatido à factura — a forma da anulação
 *      POS mista): a factura recebe só a parte abatida (total − débito 411 do lançamento de liquidação).
 *
 * Segunda corrida: zero linhas — idempotente.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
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

const MIGRATIONS = path.resolve(process.cwd(), 'prisma/migrations');

/** O SQL da migração `*_historico_nc_backfill`, partido em instruções (sem comentários). */
function instrucoesDaMigracao(): string[] {
  const dirs = readdirSync(MIGRATIONS).filter((d) => d.endsWith('_historico_nc_backfill'));
  expect(dirs, 'existe exactamente uma migração prisma/migrations/<ts>_historico_nc_backfill').toHaveLength(1);
  const sql = readFileSync(path.join(MIGRATIONS, dirs[0]!, 'migration.sql'), 'utf8');
  const instrucoes = sql
    .split('\n')
    .map((l) => l.replace(/--.*$/, ''))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  expect(instrucoes.length, 'a migração tem instruções').toBeGreaterThan(0);
  return instrucoes;
}

const dec = (v: unknown) => new Prisma.Decimal(String(v));

type Entrada = {
  clienteId: string;
  tipo: string;
  referencia: string;
  descricao: string;
  valor: string;
  currency: string;
  dataTransacao: Date;
  status: string;
  userId: string;
};

describe.skipIf(skip)('#954 — backfill do histórico do cliente para NC antigas (DB efémera)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let fat: typeof import('@/server/services/financas/faturacao.service');
  let val: typeof import('@/lib/validations/faturacao');

  const sufixo = Date.now();
  const TENANT = `tenant-nc-954-${sufixo}`;
  const USER = `user-nc-954-${sufixo}`;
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

  const entradas = async (where: Record<string, unknown> = {}): Promise<Entrada[]> =>
    (
      await db.historicoTransacao.findMany({
        where: { tenantId: TENANT, ...where },
        orderBy: [{ referencia: 'asc' }, { status: 'asc' }, { descricao: 'asc' }],
      })
    ).map((h: any) => ({
      clienteId: h.clienteId,
      tipo: h.tipo,
      referencia: h.referencia,
      descricao: h.descricao,
      valor: dec(h.valor).toFixed(2),
      currency: h.currency,
      dataTransacao: h.dataTransacao,
      status: h.status,
      userId: h.userId,
    }));

  async function correrMigracao(): Promise<number> {
    let linhas = 0;
    for (const sql of instrucoesDaMigracao()) linhas += await db.$executeRawUnsafe(sql);
    return linhas;
  }

  // Fixture
  let A: { id: string; numero: string };
  let B: { id: string; numero: string };
  let C: { id: string; numero: string };
  let D: { id: string; numero: string };
  let E: { id: string; numero: string };
  let F: { id: string; numero: string };
  let G: { id: string; numero: string };
  let fB: { id: string; numero: string };
  let fF: { id: string; numero: string };
  let fG: { id: string; numero: string };
  let vivas: Entrada[];
  let vendaAntes: Entrada[];

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    fat = await import('@/server/services/financas/faturacao.service');
    val = await import('@/lib/validations/faturacao');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant NC 954', slug: `nc-954-${sufixo}`, nuit: await nuitUnico(db) } });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `nc-954-${sufixo}@test.mz`, nome: 'Operador NC 954', keycloakSub: `kc-nc-954-${sufixo}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    const cliente = await db.cliente.create({
      data: {
        tenantId: TENANT,
        nome: 'Cliente NC 954',
        tipo: 'JURIDICA',
        nuit: '400000954',
        email: `cliente-nc-954-${sufixo}@test.mz`,
        telefone: '840000954',
        codigo: `CLI-NC-954-${sufixo}`,
      },
    });
    clienteId = cliente.id;

    const pgc123 = await db.contaPGC.findFirst({ where: { tenantId: TENANT, codigo: '123' } });
    const corrente = await db.contaBancaria.create({
      data: {
        tenantId: TENANT,
        banco: 'Banco NC 954',
        agencia: '0001',
        numeroConta: `CORRENTE-954-${sufixo}`,
        tipoConta: 'CORRENTE',
        contaContabilId: pgc123.id,
        ativo: true,
      },
    });
    contaCorrenteId = corrente.id;

    // A — emitida.
    A = await emitirNC((await emitirFatura()).id, 1);

    // B — compensada na factura original.
    fB = await emitirFatura();
    B = await emitirNC(fB.id, 10);
    await noCtx(() => fat.liquidarNotaCredito({ id: B.id, forma: 'COMPENSACAO', data: new Date() } as any, ctx));

    // C — devolvida por transferência.
    C = await emitirNC((await emitirFatura()).id, 1);
    await noCtx(() =>
      fat.liquidarNotaCredito(
        { id: C.id, forma: 'DEVOLUCAO', data: new Date(), formaPagamento: 'TRANSFERENCIA_BANCARIA', contaBancariaId: contaCorrenteId } as any,
        ctx,
      ),
    );

    // D — troca: compensada no documento da troca. O `troca.service` deixa a Devolução com a NC e a Troca.
    D = await emitirNC((await emitirFatura()).id, 1);
    await noCtx(() =>
      db.$transaction((tx: any) =>
        fat.liquidarNotaCreditoEmTx(
          tx,
          { notaCreditoId: D.id, data: new Date(), numerario: new Prisma.Decimal(0), compensado: new Prisma.Decimal('116') },
          ctx,
        ),
      ),
    );
    const devolucao = await db.devolucao.create({
      data: {
        tenantId: TENANT,
        numero: `NDV-954-${sufixo}`,
        clienteId,
        motivo: 'DEFEITO',
        status: 'PROCESSADA',
        valorTotal: new Prisma.Decimal('116'),
        notaCreditoId: D.id,
      },
    });
    await db.troca.create({
      data: {
        tenantId: TENANT,
        numero: `TRC-954-${sufixo}`,
        devolucaoId: devolucao.id,
        vendaSubstituicaoId: `venda-954-${sufixo}`,
        diferenca: new Prisma.Decimal(0),
      },
    });

    // E — cancelada.
    E = await emitirNC((await emitirFatura()).id, 1);
    await noCtx(() => fat.cancelarNotaCredito(E.id, 'Emitida por engano', ctx));

    // F — anulação pelos meios originais de uma factura a crédito (abate total à factura).
    fF = await emitirFatura();
    F = await emitirNC(fF.id, 10);
    await noCtx(() =>
      db.$transaction((tx: any) => fat.devolverNotaCreditoPelosMeiosOriginaisEmTx(tx, { notaCreditoId: F.id, data: new Date() }, ctx)),
    );

    // G — COMPENSACAO mista: 50 devolvidos (lançamento D 411 / C 111) e 66 abatidos à factura.
    fG = await emitirFatura();
    G = await emitirNC(fG.id, 1);
    await noCtx(() =>
      db.$transaction((tx: any) =>
        fat.liquidarNotaCreditoEmTx(
          tx,
          { notaCreditoId: G.id, data: new Date(), numerario: new Prisma.Decimal('50'), compensado: new Prisma.Decimal('66') },
          ctx,
        ),
      ),
    );

    // O que os caminhos vivos escreveram (G fica de fora: em produção a forma mista vem da anulação
    // POS, que abate à factura; aqui foi montada pela variante da troca e escreveu «documento da troca»).
    vivas = (await entradas({ tipo: 'NOTA_CREDITO' })).filter(
      (h) => h.referencia !== G.numero && h.referencia !== fG.numero,
    );
    vendaAntes = await entradas({ NOT: { tipo: 'NOTA_CREDITO' } });

    // Estado pré-#950: sem entradas de NC — excepto a CONCLUIDO de B, que prova que o backfill
    // não duplica uma entrada já existente.
    await db.historicoTransacao.deleteMany({
      where: { tenantId: TENANT, tipo: 'NOTA_CREDITO', NOT: { referencia: B.numero, status: 'CONCLUIDO' } },
    });
  }, 120_000);

  afterAll(async () => {
    if (db) await db.$disconnect();
  });

  it('reproduz as entradas dos caminhos vivos e só acrescenta (append-only)', async () => {
    expect(await entradas({ tipo: 'NOTA_CREDITO' }), 'pré-condição: só a CONCLUIDO de B').toHaveLength(1);

    await correrMigracao();

    const depois = await entradas({ tipo: 'NOTA_CREDITO' });
    const semG = depois.filter((h) => h.referencia !== G.numero && h.referencia !== fG.numero);

    // O cancelamento não tem coluna de data: vem do trilho (a segundos do `new Date()` vivo).
    const cancelVivo = vivas.find((h) => h.referencia === E.numero && h.status === 'CANCELADO')!;
    const cancelNovo = semG.find((h) => h.referencia === E.numero && h.status === 'CANCELADO')!;
    expect(cancelNovo).toBeDefined();
    expect(Math.abs(cancelNovo.dataTransacao.getTime() - cancelVivo.dataTransacao.getTime())).toBeLessThan(5_000);
    const semData = (h: Entrada) => (h === cancelVivo || h === cancelNovo ? { ...h, dataTransacao: null } : h);
    expect(semG.map(semData)).toEqual(vivas.map(semData));

    // As outras entradas do cliente (emissões das facturas) não se tocam.
    expect(await entradas({ NOT: { tipo: 'NOTA_CREDITO' } })).toEqual(vendaAntes);
  });

  it('cobre cada estado como o issue pede', async () => {
    const por = async (referencia: string) =>
      (await entradas({ tipo: 'NOTA_CREDITO', referencia })).map((h) => `${h.status}:${h.valor}`).sort();

    expect(await por(A.numero)).toEqual(['PENDENTE:116.00']);
    expect(await por(B.numero)).toEqual(['CONCLUIDO:1160.00', 'PENDENTE:1160.00']);
    expect(await por(fB.numero)).toEqual(['CONCLUIDO:1160.00']);
    expect(await por(C.numero)).toEqual(['CONCLUIDO:116.00', 'PENDENTE:116.00']);
    expect(await por(D.numero)).toEqual(['CONCLUIDO:116.00', 'PENDENTE:116.00']);
    expect(await por(E.numero)).toEqual(['CANCELADO:116.00', 'PENDENTE:116.00']);
    expect(await por(F.numero)).toEqual(['CONCLUIDO:1160.00', 'PENDENTE:1160.00']);
    expect(await por(fF.numero)).toEqual(['CONCLUIDO:1160.00']);

    // G: a factura recebe só a parte abatida, na data da liquidação.
    const [abate] = await entradas({ tipo: 'NOTA_CREDITO', referencia: fG.numero });
    const nc = await db.notaCredito.findFirst({ where: { id: G.id } });
    expect(abate).toMatchObject({
      clienteId,
      status: 'CONCLUIDO',
      valor: '66.00',
      descricao: `Compensação pela nota de crédito ${G.numero}`,
      dataTransacao: nc.dataLiquidacao,
    });
    const liqG = (await entradas({ tipo: 'NOTA_CREDITO', referencia: G.numero, status: 'CONCLUIDO' }))[0]!;
    expect(liqG.descricao).toBe(`Liquidação da nota de crédito ${G.numero} — compensada na factura ${fG.numero}`);
  });

  it('é idempotente: a segunda corrida não insere nada', async () => {
    const antes = await entradas();
    expect(await correrMigracao()).toBe(0);
    expect(await entradas()).toEqual(antes);
  });
});
