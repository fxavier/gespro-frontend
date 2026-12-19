/**
 * Oráculo #917 — a nota de crédito estorna a receita nas contas 71x em que a factura ORIGINAL a
 * creditou, não pelo mapeamento família→conta em vigor no acto da NC (#333).
 *
 * Contra Postgres real (Testcontainers), pelos caminhos reais (`emitirFatura`, `emitirNotaCredito`):
 *   - factura emitida com a família A → 712; o mapeamento passa a A → 713; NC total → D 712 / D 711,
 *     nada em 713; cada linha da factura guarda a conta que creditou;
 *   - NC parcial (só 1 unidade de A) → D 712 = 500, nada em 711 nem 713;
 *   - NC manual com uma linha sem produto → D 711 (a conta de qualquer linha sem produto);
 *   - linha da NC com um produto que a factura não tem → a regra em vigor (713).
 *
 * O tenant é montado pelo `bootstrapContabilidade` real; a sessão (auth) é o único duplo.
 *
 * Requer: Docker em execução + @testcontainers/postgresql
 * Degrada graciosamente: SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

const dec = (v: unknown) => new Prisma.Decimal(String(v));
const ZERO = new Prisma.Decimal(0);

type Partida = { codigo: string; tipo: string; valor: Prisma.Decimal };

describe.skipIf(skip)('#917 — a NC estorna a receita nas contas da factura original — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let fat: any;
  let val: any;
  let contaVendas: any;

  const sufixo = Date.now();
  const TENANT = `tenant-nc917-${sufixo}`;
  const USER = `cnc917f${sufixo}`;
  const ctx = { tenantId: TENANT, userId: USER };
  const noCtx = <T>(fn: () => Promise<T>) => runCtx(ctx, fn);

  let categoriaA: string;
  let categoriaB: string;
  let produtoA: string;
  let produtoB: string;
  let clienteId: string;
  const conta: Record<string, string> = {};

  async function partidasDe(lancamentoId: string): Promise<Partida[]> {
    const partidas = await db.partidaLancamento.findMany({
      where: { lancamentoId, tenantId: TENANT },
      include: { conta: { select: { codigo: true } } },
    });
    return partidas.map((p: any) => ({ codigo: p.conta.codigo, tipo: p.tipo, valor: dec(p.valor) }));
  }

  const somar = (ps: Partida[], tipo: string, codigo?: string) =>
    ps.filter((p) => p.tipo === tipo && (codigo === undefined || p.codigo === codigo)).reduce((a, p) => a.plus(p.valor), ZERO);

  function esperarEquilibrado(ps: Partida[], total: Prisma.Decimal) {
    expect(somar(ps, 'DEBITO').equals(somar(ps, 'CREDITO')), 'Σ D = Σ C').toBe(true);
    expect(somar(ps, 'DEBITO').equals(total), 'Σ D = total do documento').toBe(true);
  }

  // 2 × 500 (família A) + 1 × 300 (família B), tudo a 16%:
  //   A: subtotal 1000, IVA 160 · B: subtotal 300, IVA 48 · total 1508
  const LINHAS_FATURA = () => [
    { produtoId: produtoA, descricao: 'Artigo família A', quantidade: 2, precoUnitario: 500, taxaIva: 0.16 },
    { produtoId: produtoB, descricao: 'Artigo família B', quantidade: 1, precoUnitario: 300, taxaIva: 0.16 },
  ];

  async function emitirFatura() {
    const hoje = new Date();
    const input = val.EmitirFaturaSchema.parse({
      clienteId,
      dataEmissao: hoje,
      dataVencimento: new Date(hoje.getTime() + 30 * 86_400_000),
      linhas: LINHAS_FATURA(),
    });
    const f: any = await noCtx(() => fat.emitirFatura(input, ctx));
    return db.fatura.findFirst({ where: { id: f.id, tenantId: TENANT } });
  }

  const definir = (categoriaProdutoId: string, contaId: string | null) =>
    noCtx(() => contaVendas.definirContaVendasCategoria({ categoriaProdutoId, contaId }, ctx));

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    fat = await import('@/server/services/financas/faturacao.service');
    val = await import('@/lib/validations/faturacao');
    contaVendas = await import('@/server/services/financas/conta-vendas.service');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({
      data: { id: TENANT, nome: `Tenant #917 ${sufixo}`, slug: `nc917-${sufixo}`, nuit: await nuitUnico(db) },
    });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `nc917-${sufixo}@test.mz`, nome: 'Vendedor #917', keycloakSub: `kc-nc917-${sufixo}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    for (const codigo of ['711', '712', '713']) {
      const c = await db.contaPGC.findFirst({ where: { tenantId: TENANT, codigo } });
      expect(c, `conta ${codigo} no plano`).not.toBeNull();
      conta[codigo] = c.id;
    }

    categoriaA = (await db.categoriaProduto.create({ data: { tenantId: TENANT, nome: 'Produtos acabados' } })).id;
    categoriaB = (await db.categoriaProduto.create({ data: { tenantId: TENANT, nome: 'Mercadorias' } })).id;
    const produto = (sku: string, categoriaId: string, preco: number) =>
      db.produto.create({
        data: {
          tenantId: TENANT, sku: `${sku}-${sufixo}`, nome: sku, categoriaId, unidadeMedida: 'UN',
          precoVenda: preco, precoCompra: preco / 2, margemLucro: 0.5, taxaIva: 0.16,
        },
      });
    produtoA = (await produto('ART-A', categoriaA, 500)).id;
    produtoB = (await produto('ART-B', categoriaB, 300)).id;

    clienteId = (
      await db.cliente.create({
        data: {
          tenantId: TENANT, nome: 'Cliente #917', tipo: 'JURIDICA', nuit: '400000917',
          email: `cliente-nc917-${sufixo}@test.mz`, telefone: '840000917', codigo: `CLI-NC917-${sufixo}`,
        },
      })
    ).id;
  });

  async function emitirNC(faturaOriginalId: string, linhas: unknown[]) {
    const input = val.EmitirNotaCreditoSchema.parse({
      faturaOriginalId,
      motivo: 'Devolução #917',
      dataEmissao: new Date(),
      linhas,
    });
    const nc: any = await noCtx(() => fat.emitirNotaCredito(input, ctx));
    const lida = await db.notaCredito.findFirst({ where: { id: nc.id, tenantId: TENANT } });
    return { lida, ps: await partidasDe(lida.lancamentoId) };
  }

  /** Factura emitida com A → 712; depois o mapeamento muda para A → 713. */
  async function faturaAntesDaMudanca() {
    await definir(categoriaA, conta['712']);
    const f = await emitirFatura();
    await definir(categoriaA, conta['713']);
    return f;
  }

  it('cada linha da factura guarda a conta de vendas que creditou (A → 712, B → 711)', async () => {
    const f = await faturaAntesDaMudanca();
    const linhas = await db.linhaFatura.findMany({ where: { faturaId: f.id, tenantId: TENANT } });
    const porProduto = Object.fromEntries(linhas.map((l: any) => [l.produtoId, l.contaVendasCodigo]));
    expect(porProduto[produtoA]).toBe('712');
    expect(porProduto[produtoB]).toBe('711');
  });

  it('NC total depois de A passar a 713: D 712 = 1000, D 711 = 300, nada em 713', async () => {
    const f = await faturaAntesDaMudanca();
    const { lida, ps } = await emitirNC(f.id, LINHAS_FATURA());
    expect(somar(ps, 'DEBITO', '712').toFixed(2)).toBe('1000.00');
    expect(somar(ps, 'DEBITO', '711').toFixed(2)).toBe('300.00');
    expect(somar(ps, 'DEBITO', '713').isZero(), 'nada estornado em 713').toBe(true);
    esperarEquilibrado(ps, dec(lida.total));
  });

  it('NC parcial (1 unidade de A): D 712 = 500, nada em 711 nem em 713', async () => {
    const f = await faturaAntesDaMudanca();
    const { lida, ps } = await emitirNC(f.id, [
      { produtoId: produtoA, descricao: 'Artigo família A', quantidade: 1, precoUnitario: 500, taxaIva: 0.16 },
    ]);
    expect(somar(ps, 'DEBITO', '712').toFixed(2)).toBe('500.00');
    expect(somar(ps, 'DEBITO', '711').isZero()).toBe(true);
    expect(somar(ps, 'DEBITO', '713').isZero()).toBe(true);
    esperarEquilibrado(ps, dec(lida.total));
  });

  it('NC manual com linha sem produto: D 711', async () => {
    const f = await faturaAntesDaMudanca();
    const { lida, ps } = await emitirNC(f.id, [
      { descricao: 'Acerto de preço', quantidade: 1, precoUnitario: 100, taxaIva: 0.16 },
    ]);
    expect(somar(ps, 'DEBITO', '711').toFixed(2)).toBe('100.00');
    expect(somar(ps, 'DEBITO', '712').isZero()).toBe(true);
    expect(somar(ps, 'DEBITO', '713').isZero()).toBe(true);
    esperarEquilibrado(ps, dec(lida.total));
  });

  it('linha da NC com produto que a factura não tem: a regra em vigor (A → 713)', async () => {
    await definir(categoriaA, conta['712']);
    const hoje = new Date();
    const input = val.EmitirFaturaSchema.parse({
      clienteId,
      dataEmissao: hoje,
      dataVencimento: new Date(hoje.getTime() + 30 * 86_400_000),
      linhas: [{ produtoId: produtoB, descricao: 'Artigo família B', quantidade: 2, precoUnitario: 300, taxaIva: 0.16 }],
    });
    const f: any = await noCtx(() => fat.emitirFatura(input, ctx));
    await definir(categoriaA, conta['713']);
    const { lida, ps } = await emitirNC(f.id, [
      { produtoId: produtoA, descricao: 'Artigo família A', quantidade: 1, precoUnitario: 500, taxaIva: 0.16 },
    ]);
    expect(somar(ps, 'DEBITO', '713').toFixed(2)).toBe('500.00');
    esperarEquilibrado(ps, dec(lida.total));
  });
});
