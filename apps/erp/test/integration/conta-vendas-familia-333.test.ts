/**
 * Oráculo #333 — conta de vendas por família de produtos (modelo PHC, omissão 711).
 *
 * Contra Postgres real (Testcontainers), pelos caminhos reais:
 *   - `emitirFatura` com duas famílias (A mapeada para 712, B sem conta) → C 712 = subtotal das linhas
 *     de A, C 711 = subtotal das linhas de B, C 44331 = IVA, D 411 = total; Σ D = Σ C;
 *   - venda POS (`vendaService.criar`) com as mesmas duas famílias → o mesmo repartir da receita,
 *     D 111 = total;
 *   - nota de crédito sobre a factura → estorno D 712 / D 711 pela mesma regra;
 *   - sem mapeamento (retirado) → toda a receita em 711, como antes do #333;
 *   - a configuração só aceita contas de movimento activas do grupo 71, e famílias do tenant.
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

describe.skipIf(skip)('#333 — conta de vendas por família de produtos — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let fat: any;
  let val: any;
  let vendas: any;
  let comercial: any;
  let contaVendas: any;

  const sufixo = Date.now();
  const TENANT = `tenant-cv333-${sufixo}`;
  const OUTRO = `tenant-cv333-outro-${sufixo}`;
  const USER = `ccvf${sufixo}`;
  const ctx = { tenantId: TENANT, userId: USER };
  const noCtx = <T>(fn: () => Promise<T>) => runCtx(ctx, fn);

  let categoriaA: string;
  let categoriaB: string;
  let categoriaOutro: string;
  let produtoA: string;
  let produtoB: string;
  let clienteId: string;
  let localizacaoId: string;
  let sessaoCaixaId: string;
  let sessaoPOSId: string;
  const conta: Record<string, string> = {};

  async function capturarErro(fn: () => Promise<unknown>): Promise<any> {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    return undefined;
  }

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

  async function venderPOS() {
    const input = vendas.CreateVendaSchema.parse({
      origem: 'POS',
      vendedorId: USER,
      sessaoPOSId,
      sessaoCaixaId,
      localizacaoOrigemId: localizacaoId,
      itens: [
        { produtoId: produtoA, nomeProduto: 'Artigo família A', quantidade: 2, precoUnitario: 500, desconto: 0, taxaIva: 0.16 },
        { produtoId: produtoB, nomeProduto: 'Artigo família B', quantidade: 1, precoUnitario: 300, desconto: 0, taxaIva: 0.16 },
      ],
      pagamentos: [{ tipo: 'DINHEIRO', valor: 1508 }],
    });
    const row: any = await noCtx(() => comercial.vendaService.criar(input, ctx));
    const venda = await db.venda.findFirst({ where: { id: row.id, tenantId: TENANT } });
    expect(venda?.faturaId, 'venda POS com documento').toBeTruthy();
    return db.fatura.findFirst({ where: { id: venda.faturaId, tenantId: TENANT } });
  }

  const definir = (categoriaProdutoId: string, contaId: string | null) =>
    noCtx(() => contaVendas.definirContaVendasCategoria({ categoriaProdutoId, contaId }, ctx));

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    fat = await import('@/server/services/financas/faturacao.service');
    val = await import('@/lib/validations/faturacao');
    vendas = await import('@/lib/validations/vendas');
    comercial = await import('@/server/services/comercial');
    contaVendas = await import('@/server/services/financas/conta-vendas.service');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
    const caixa = await import('@/server/services/financas/caixa.service');

    for (const [id, slug] of [[TENANT, `cv333-${sufixo}`], [OUTRO, `cv333-o-${sufixo}`]]) {
      await db.tenant.create({ data: { id, nome: `Tenant #333 ${slug}`, slug, nuit: await nuitUnico(db) } });
    }
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `cv333-${sufixo}@test.mz`, nome: 'Vendedor #333', keycloakSub: `kc-cv333-${sufixo}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    for (const codigo of ['711', '712', '781']) {
      const c = await db.contaPGC.findFirst({ where: { tenantId: TENANT, codigo } });
      expect(c, `conta ${codigo} no plano`).not.toBeNull();
      conta[codigo] = c.id;
    }

    categoriaA = (await db.categoriaProduto.create({ data: { tenantId: TENANT, nome: 'Produtos acabados' } })).id;
    categoriaB = (await db.categoriaProduto.create({ data: { tenantId: TENANT, nome: 'Mercadorias' } })).id;
    categoriaOutro = (await db.categoriaProduto.create({ data: { tenantId: OUTRO, nome: 'Alheia' } })).id;
    const produto = (sku: string, categoriaId: string, preco: number) =>
      db.produto.create({
        data: {
          tenantId: TENANT, sku: `${sku}-${sufixo}`, nome: sku, categoriaId, unidadeMedida: 'UN',
          precoVenda: preco, precoCompra: preco / 2, margemLucro: 0.5, taxaIva: 0.16,
        },
      });
    produtoA = (await produto('ART-A', categoriaA, 500)).id;
    produtoB = (await produto('ART-B', categoriaB, 300)).id;

    const loc = await db.localizacao.create({
      data: { tenantId: TENANT, codigo: `ARM-CV333-${sufixo}`, nome: 'Armazém', tipo: 'ARMAZEM', ativa: true },
    });
    localizacaoId = loc.id;
    for (const produtoId of [produtoA, produtoB]) {
      await db.saldoStock.create({
        data: { tenantId: TENANT, produtoId, varianteProdutoId: '', localizacaoId, saldo: 1000, saldoReservado: 0 },
      });
    }

    clienteId = (
      await db.cliente.create({
        data: {
          tenantId: TENANT, nome: 'Cliente #333', tipo: 'JURIDICA', nuit: '400000333',
          email: `cliente-cv333-${sufixo}@test.mz`, telefone: '840000333', codigo: `CLI-CV333-${sufixo}`,
        },
      })
    ).id;

    const sc: any = await noCtx(() => caixa.abrirSessao({ fundoInicial: 1000 }, ctx));
    sessaoCaixaId = sc.id;
    sessaoPOSId = (await db.sessaoPOS.create({ data: { tenantId: TENANT, vendedorId: USER, sessaoCaixaId, status: 'ABERTA' } })).id;
  });

  // ── configuração ───────────────────────────────────────────────────────────

  it('recusa conta fora do grupo 71 (781) com CONTA_VENDAS_INVALIDA e família de outro tenant com 404', async () => {
    const e1 = await capturarErro(() => definir(categoriaA, conta['781']));
    expect(e1?.code, e1?.message).toBe('CONTA_VENDAS_INVALIDA');
    const e2 = await capturarErro(() => definir(categoriaOutro, conta['712']));
    expect(e2?.code, e2?.message).toBe('NAO_ENCONTRADO');
    expect(await db.contaVendasCategoria.count({ where: { tenantId: TENANT } })).toBe(0);
  });

  it('lista uma linha por família do tenant, com a conta escolhida ou sem conta (711)', async () => {
    await definir(categoriaA, conta['712']);
    const linhas: any[] = await noCtx(() => contaVendas.listarContasVendasCategoria(ctx));
    expect(linhas.map((l) => l.categoriaProdutoId).sort()).toEqual([categoriaA, categoriaB].sort());
    expect(linhas.find((l) => l.categoriaProdutoId === categoriaA).codigo).toBe('712');
    expect(linhas.find((l) => l.categoriaProdutoId === categoriaB).contaId).toBeNull();
  });

  // ── lançamentos ────────────────────────────────────────────────────────────

  it('factura com duas famílias: C 712 = 1000 (A, mapeada), C 711 = 300 (B, sem conta), C 44331 = 208, D 411 = 1508', async () => {
    await definir(categoriaA, conta['712']);
    const f = await emitirFatura();
    const ps = await partidasDe(f.lancamentoId);
    expect(somar(ps, 'CREDITO', '712').toFixed(2)).toBe('1000.00');
    expect(somar(ps, 'CREDITO', '711').toFixed(2)).toBe('300.00');
    expect(somar(ps, 'CREDITO', '44331').toFixed(2)).toBe('208.00');
    expect(somar(ps, 'DEBITO', '411').toFixed(2)).toBe('1508.00');
    esperarEquilibrado(ps, dec(f.total));
  });

  it('nota de crédito sobre essa factura estorna pela mesma regra: D 712 / D 711', async () => {
    await definir(categoriaA, conta['712']);
    const f = await emitirFatura();
    const input = val.EmitirNotaCreditoSchema.parse({
      faturaOriginalId: f.id,
      motivo: 'Devolução #333',
      dataEmissao: new Date(),
      linhas: LINHAS_FATURA(),
    });
    const nc: any = await noCtx(() => fat.emitirNotaCredito(input, ctx));
    const lida = await db.notaCredito.findFirst({ where: { id: nc.id, tenantId: TENANT } });
    const ps = await partidasDe(lida.lancamentoId);
    expect(somar(ps, 'DEBITO', '712').toFixed(2)).toBe('1000.00');
    expect(somar(ps, 'DEBITO', '711').toFixed(2)).toBe('300.00');
    esperarEquilibrado(ps, dec(lida.total));
  });

  it('venda POS com duas famílias: C 712 = 1000, C 711 = 300, D 111 = 1508', async () => {
    await definir(categoriaA, conta['712']);
    const f = await venderPOS();
    const ps = await partidasDe(f.lancamentoId);
    expect(somar(ps, 'CREDITO', '712').toFixed(2)).toBe('1000.00');
    expect(somar(ps, 'CREDITO', '711').toFixed(2)).toBe('300.00');
    expect(somar(ps, 'DEBITO', '111').toFixed(2)).toBe('1508.00');
    esperarEquilibrado(ps, dec(f.total));
  });

  it('sem mapeamento (retirado): factura e venda POS creditam toda a receita em 711, como antes', async () => {
    await definir(categoriaA, null);
    expect(await db.contaVendasCategoria.count({ where: { tenantId: TENANT } })).toBe(0);
    for (const f of [await emitirFatura(), await venderPOS()]) {
      const ps = await partidasDe(f.lancamentoId);
      expect(somar(ps, 'CREDITO', '711').toFixed(2)).toBe('1300.00');
      expect(somar(ps, 'CREDITO', '712').isZero()).toBe(true);
      esperarEquilibrado(ps, dec(f.total));
    }
  });
});
