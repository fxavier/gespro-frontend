/**
 * Regressões da revisão do PR #982 (ADR-0057, integração diferida das vendas POS).
 *
 *   C (conta) — uma conta usada só por partidas congeladas (venda POR_SESSAO por integrar) não se
 *       desactiva nem se renumera: o fecho da sessão resolve a conta activa pelo código e falhava 404.
 *   R (retomar × fechar) — `retomar` decidia por uma leitura sem tranca: lia SUSPENSA, o `fechar`
 *       integrava e fechava, e o `retomar` reabria a sessão já integrada (FECHADA → ABERTA).
 *   D (deadlock) — fecho do caixa com duas sessões POR_SESSAO: integrar A tranca o diário VENDAS e
 *       só depois tranca as facturas de B; a anulação de uma venda de B tranca Fatura → diário.
 *   S (seed) — `seedDemoContabilidade` voltava a lançar a emissão (D 411 / C 711 / C 44331) e o
 *       recebimento das vendas diferidas, integradas ou não.
 *
 * Corridas deterministas pelo molde `caixa-fecho-tranca-558.test.ts` (`helpers/corrida.ts`).
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { criarArbitro, comLinhaSeguraEmFila, codigo } from './helpers/corrida';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

type Ctx = { tenantId: string; userId: string };

describe.skipIf(skip)('PR #982 — regressões da integração diferida POS — DB efémera (Testcontainers)', () => {
  let db: any;
  let arbitro: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let comercial: typeof import('@/server/services/comercial');
  let validacoes: typeof import('@/lib/validations/vendas');
  let caixa: typeof import('@/server/services/financas/caixa.service');
  let contab: typeof import('@/server/services/financas/contabilidade.service');

  const sufixo = Date.now();
  const TENANT = `tenant-pos982-${sufixo}`;
  let admin: Ctx;
  let seq = 0;
  let produtoId: string;
  let localizacaoId: string;

  const noCtx = <T>(ctx: Ctx, fn: () => Promise<T>) => runCtx(ctx, fn);

  async function novoUtilizador(): Promise<Ctx> {
    seq += 1;
    const userId = `cpos982${sufixo}u${seq}`;
    await db.user.create({
      data: { id: userId, tenantId: TENANT, email: `pos982-${sufixo}-${seq}@test.mz`, nome: `Vendedor ${seq}`, keycloakSub: `kc-pos982-${sufixo}-${seq}` },
    });
    return { tenantId: TENANT, userId };
  }

  async function abrirPOS(ctx: Ctx, sessaoCaixaId: string): Promise<string> {
    const pos: any = await noCtx(ctx, () => comercial.sessaoPOSService.abrir({ sessaoCaixaId }, ctx));
    expect((await db.sessaoPOS.findFirst({ where: { id: pos.id } })).integracao, 'pré-condição: POR_SESSAO').toBe('POR_SESSAO');
    return pos.id;
  }

  async function novoOperador() {
    const ctx = await novoUtilizador();
    const sc: any = await noCtx(ctx, () => caixa.abrirSessao({ fundoInicial: 1000 } as any, ctx));
    return { ctx, sessaoCaixaId: sc.id as string, sessaoPOSId: await abrirPOS(ctx, sc.id) };
  }

  /** 1 × 1000 @16% = 1160; devolve a venda e a factura gravadas (documento diferido). */
  async function vender(ctx: Ctx, sessaoCaixaId: string, sessaoPOSId: string, tipo: 'DINHEIRO' | 'CARTAO') {
    const input = validacoes.CreateVendaSchema.parse({
      origem: 'POS',
      vendedorId: ctx.userId,
      sessaoPOSId,
      sessaoCaixaId,
      localizacaoOrigemId: localizacaoId,
      itens: [{ produtoId, nomeProduto: 'Artigo 1000', quantidade: 1, precoUnitario: 1000, desconto: 0, taxaIva: 0.16 }],
      pagamentos: [{ tipo, valor: 1160 }],
    });
    const row: any = await noCtx(ctx, () => comercial.vendaService.criar(input, ctx));
    const venda = await db.venda.findFirst({ where: { id: row.id, tenantId: TENANT } });
    const fatura = await db.fatura.findFirst({ where: { id: venda.faturaId } });
    expect(fatura.lancamentoId, 'pré-condição: documento diferido').toBeNull();
    return { venda, fatura };
  }

  const eDeadlock = (r: PromiseSettledResult<unknown>) => {
    if (r.status !== 'rejected') return false;
    const e = r.reason as any;
    return /40P01|deadlock|Transaction already closed|timeout/i.test(`${e?.code ?? ''} ${e?.meta?.code ?? ''} ${e?.message ?? ''}`);
  };

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    comercial = await import('@/server/services/comercial');
    validacoes = await import('@/lib/validations/vendas');
    caixa = await import('@/server/services/financas/caixa.service');
    contab = await import('@/server/services/financas/contabilidade.service');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
    arbitro = criarArbitro();

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant #982', slug: `pos982-${sufixo}`, nuit: await nuitUnico(db) } });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });
    admin = await novoUtilizador();

    const categoria = await db.categoriaProduto.create({ data: { tenantId: TENANT, nome: 'Mercadorias' } });
    produtoId = (
      await db.produto.create({
        data: {
          tenantId: TENANT, sku: `SKU-982-${sufixo}`, nome: 'Artigo 1000', categoriaId: categoria.id, unidadeMedida: 'UN',
          precoVenda: 1000, precoCompra: 500, margemLucro: 0.5, taxaIva: 0.16,
        },
      })
    ).id;
    localizacaoId = (
      await db.localizacao.create({ data: { tenantId: TENANT, codigo: `ARM-982-${sufixo}`, nome: 'Armazém', tipo: 'ARMAZEM', ativa: true } })
    ).id;
    await db.saldoStock.create({ data: { tenantId: TENANT, produtoId, varianteProdutoId: '', localizacaoId, saldo: 10_000, saldoReservado: 0 } });

    const ip: any = await import('@/server/services/financas/integracao-pos');
    await noCtx(admin, () => ip.definirIntegracaoVendasPOS({ modo: 'POR_SESSAO' }, admin));
  }, 180_000);

  afterAll(async () => {
    if (arbitro) await arbitro.$disconnect();
  });

  it('C: conta só com partidas congeladas não se desactiva nem se renumera; o fecho da sessão integra', async () => {
    const op = await novoOperador();
    await vender(op.ctx, op.sessaoCaixaId, op.sessaoPOSId, 'CARTAO');
    const congelada = await db.partidaVendaPOSDiferida.findFirst({ where: { tenantId: TENANT, tipo: 'DEBITO' } });
    const conta = await db.contaPGC.findFirst({ where: { id: congelada.contaId } });
    expect(await db.partidaLancamento.count({ where: { tenantId: TENANT, contaId: conta.id } }), 'pré-condição: só partidas congeladas').toBe(0);

    try {
      await expect(noCtx(admin, () => contab.desativarConta(conta.id, admin))).rejects.toMatchObject({ code: 'CONTA_COM_LANCAMENTOS' });
      await expect(
        noCtx(admin, () => contab.atualizarConta({ id: conta.id, codigo: `${conta.codigo}9` } as any, admin)),
      ).rejects.toMatchObject({ code: 'CONTA_COM_LANCAMENTOS' });
      expect((await db.contaPGC.findFirst({ where: { id: conta.id } })).ativo).toBe(true);
    } finally {
      // Sem a correcção a conta fica desactivada/renumerada: repor, para não arrastar os casos seguintes.
      await db.contaPGC.update({ where: { id: conta.id }, data: { ativo: true, codigo: conta.codigo } });
    }

    await noCtx(op.ctx, () => comercial.sessaoPOSService.fechar({ sessaoPOSId: op.sessaoPOSId } as any, op.ctx));
    expect(await db.integracaoSessaoPOS.count({ where: { tenantId: TENANT, sessaoPOSId: op.sessaoPOSId } })).toBe(1);
  });

  it('R: fechar chega primeiro à SessaoPOS suspensa, retomar a seguir → retomar recusa e a sessão fica FECHADA e integrada uma vez', async () => {
    const op = await novoOperador();
    await vender(op.ctx, op.sessaoCaixaId, op.sessaoPOSId, 'CARTAO');
    await noCtx(op.ctx, () => comercial.sessaoPOSService.suspender(op.sessaoPOSId, op.ctx));

    const { resultados, bloqueados } = await comLinhaSeguraEmFila(arbitro, 'SessaoPOS', op.sessaoPOSId, [
      () => noCtx(op.ctx, () => comercial.sessaoPOSService.fechar({ sessaoPOSId: op.sessaoPOSId } as any, op.ctx)),
      () => noCtx(op.ctx, () => comercial.sessaoPOSService.retomar(op.sessaoPOSId, op.ctx)),
    ]);
    const [rFechar, rRetomar] = resultados;
    expect(bloqueados, 'os dois esperaram pela SessaoPOS').toBeGreaterThanOrEqual(2);
    expect(codigo(rFechar), 'o fecho cumpre').toBeUndefined();
    expect(codigo(rRetomar), 'retomar vê a sessão já fechada').toBe('TRANSICAO_INVALIDA');
    expect((await db.sessaoPOS.findFirst({ where: { id: op.sessaoPOSId } })).status, 'uma sessão integrada não reabre').toBe('FECHADA');
    expect(await db.integracaoSessaoPOS.count({ where: { tenantId: TENANT, sessaoPOSId: op.sessaoPOSId } })).toBe(1);
  });

  it('D: anulação de uma venda da sessão B × fecho do caixa com A (suspensa) e B → sem deadlock, as duas cumprem', async () => {
    const ctx = await novoUtilizador();
    const sc: any = await noCtx(ctx, () => caixa.abrirSessao({ fundoInicial: 1000 } as any, ctx));
    const sessaoA = await abrirPOS(ctx, sc.id);
    await vender(ctx, sc.id, sessaoA, 'CARTAO');
    await noCtx(ctx, () => comercial.sessaoPOSService.suspender(sessaoA, ctx));
    const sessaoB = await abrirPOS(ctx, sc.id);
    const { venda: vB, fatura: fB } = await vender(ctx, sc.id, sessaoB, 'DINHEIRO');
    expect(sessaoA < sessaoB, 'pré-condição: o fecho integra A antes de B').toBe(true);

    const { resultados, bloqueados } = await comLinhaSeguraEmFila(arbitro, 'Fatura', fB.id, [
      () => noCtx(ctx, () => (comercial.vendaService as any).anular(vB.id, { motivo: 'Corrida #982' }, ctx)),
      () => noCtx(ctx, () => caixa.fecharSessao({ sessaoCaixaId: sc.id, fundoFinal: 0 } as any, ctx)),
    ]);
    const [rAnular, rFecho] = resultados;
    expect(resultados.some(eDeadlock), `deadlock/timeout: ${resultados.map((r) => codigo(r) ?? 'ok').join(' · ')}`).toBe(false);
    expect(bloqueados, 'os dois esperaram pela factura de B').toBeGreaterThanOrEqual(2);
    expect(codigo(rAnular), 'a anulação cumpre').toBeUndefined();
    expect(codigo(rFecho), 'o fecho do caixa cumpre').toBeUndefined();

    expect((await db.sessaoCaixa.findFirst({ where: { id: sc.id } })).status).toBe('FECHADA');
    for (const id of [sessaoA, sessaoB]) {
      expect((await db.sessaoPOS.findFirst({ where: { id } })).status).toBe('FECHADA');
      expect(await db.integracaoSessaoPOS.count({ where: { tenantId: TENANT, sessaoPOSId: id } }), `integração de ${id}`).toBe(1);
    }
    expect(await db.notaCredito.count({ where: { tenantId: TENANT, faturaOriginalId: fB.id } })).toBe(1);
  });

  it('S: o seed de demonstração não volta a lançar as vendas diferidas (integradas ou não)', async () => {
    // Uma sessão por integrar, ao lado das já integradas pelos casos acima.
    const op = await novoOperador();
    await vender(op.ctx, op.sessaoCaixaId, op.sessaoPOSId, 'DINHEIRO');

    const { seedDemoContabilidade } = (await import('../../prisma/seed/demo-contabilidade')) as any;
    const antes = await db.lancamento.count({ where: { tenantId: TENANT } });
    await seedDemoContabilidade(db, TENANT, admin.userId);
    await seedDemoContabilidade(db, TENANT, admin.userId);
    expect(await db.lancamento.count({ where: { tenantId: TENANT } }), 'nenhum lançamento novo do seed').toBe(antes);
  });
});
