/**
 * Oráculo #730 (FUN-01) — a venda POS volta a verificar a sessão POS e a de caixa, sob tranca,
 * dentro da sua tx e antes de gastar número (ADR-0041 §6, spec 21 R4).
 *
 * Contra Postgres real (Testcontainers), pelo caminho real `vendaService.criar`, sempre com vendas
 * pagas SÓ a cartão: é o caso em que nada mais (o `registarMovimentoCaixa` só corre pela parte em
 * dinheiro) dava pela sessão fechada.
 *
 *   (a) SessaoPOS FECHADA (e SUSPENSA) → SESSAO_POS_FECHADA;
 *   (b) SessaoPOS de outro utilizador → SESSAO_POS_DE_OUTRO_UTILIZADOR; `sessaoCaixaId` que não é o
 *       da sessão POS → SESSAO_CAIXA_NAO_CORRESPONDE; sessão POS órfã sobre caixa FECHADA →
 *       SESSAO_CAIXA_FECHADA; caixa de outro → SESSAO_CAIXA_DE_OUTRO_UTILIZADOR.
 *       Em todas: nenhuma venda, documento, lançamento, movimento de stock ou de caixa, saldo intacto
 *       e as séries VENDA / FATURA_RECIBO / FATURA não avançam.
 *   (c) Corrida determinista fecho do caixa × venda a cartão (molde `helpers/corrida.ts`,
 *       `comLinhaSeguraEmFila`): o árbitro segura a `SessaoPOS` FOR UPDATE, lança os dois em fila
 *       (fixa quem ganha a linha), confirma-os bloqueados e liberta. Nas duas ordens, nunca fica uma
 *       venda confirmada depois de a sessão POS ter fechado: fecho primeiro → a venda recusa
 *       SESSAO_POS_FECHADA e nada fica; venda primeiro → a venda confirma-se com a sessão aberta e o
 *       fecho, que espera por ela, fecha a seguir.
 *
 * Os dados de partida que o produto já não deixa criar (sessão POS de um colega sobre o meu caixa,
 * sessão POS órfã) entram direitos na base — são o estado que a verificação tem de recusar.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { nuitUnico } from './helpers/nuit';
import { criarArbitro, comLinhaSeguraEmFila, codigo } from './helpers/corrida';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

const dec = (v: unknown) => new Prisma.Decimal(String(v));

describe.skipIf(skip)('#730 — venda POS verifica sessão POS e caixa sob tranca (DB efémera, Testcontainers)', () => {
  let db: any;
  let arbitro: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let vendaService: (typeof import('@/server/services/comercial'))['vendaService'];
  let sessaoPOSService: (typeof import('@/server/services/comercial'))['sessaoPOSService'];
  let CreateVendaSchema: (typeof import('@/lib/validations/vendas'))['CreateVendaSchema'];
  let caixa: typeof import('@/server/services/financas/caixa.service');

  const sufixo = Date.now();
  const TENANT = `tenant-pos-730-${sufixo}`;
  // CreateVendaSchema exige cuid em vendedorId: forma `c` + alfanuméricos.
  const EU = `cposeu${sufixo}`;
  const COLEGA = `cposcolega${sufixo}`;
  const ORFAO = `cposorfao${sufixo}`;
  const CORRIDA_FECHO_1 = `cposcfa${sufixo}`;
  const CORRIDA_VENDA_1 = `cposcva${sufixo}`;
  const USERS = [EU, COLEGA, ORFAO, CORRIDA_FECHO_1, CORRIDA_VENDA_1];
  const ctxDe = (userId: string) => ({ tenantId: TENANT, userId });

  let produtoId: string;
  let localizacaoId: string;
  let caixaEu: string;
  let caixaColega: string;

  // 1 × 100 @16% → 116, pago só a cartão.
  function inputVenda(userId: string, sessaoPOSId: string, sessaoCaixaId: string) {
    return CreateVendaSchema.parse({
      origem: 'POS',
      vendedorId: userId,
      sessaoPOSId,
      sessaoCaixaId,
      localizacaoOrigemId: localizacaoId,
      itens: [{ produtoId, nomeProduto: 'Artigo 100', quantidade: 1, precoUnitario: 100, desconto: 0, taxaIva: 0.16 }],
      pagamentos: [{ tipo: 'CARTAO', valor: 116 }],
    });
  }

  const vender = (userId: string, sessaoPOSId: string, sessaoCaixaId: string) =>
    runCtx(ctxDe(userId), () => vendaService.criar(inputVenda(userId, sessaoPOSId, sessaoCaixaId), ctxDe(userId)));

  async function capturarErro(fn: () => Promise<unknown>): Promise<any> {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    return undefined;
  }

  async function proximoNumeroDaSerie(tipo: string): Promise<number> {
    const series = await db.serieDocumento.findMany({ where: { tenantId: TENANT, tipo, ativo: true } });
    expect(series.length, `série activa ${tipo}`).toBeGreaterThan(0);
    return series.reduce((a: number, s: any) => a + s.proximoNumero, 0);
  }

  async function contagens() {
    const saldo = await db.saldoStock.findFirst({
      where: { tenantId: TENANT, produtoId, localizacaoId, varianteProdutoId: '' },
    });
    return {
      vendas: await db.venda.count({ where: { tenantId: TENANT } }),
      itensVenda: await db.itemVenda.count({ where: { tenantId: TENANT } }),
      pagamentosVenda: await db.pagamentoVenda.count({ where: { tenantId: TENANT } }),
      faturas: await db.fatura.count({ where: { tenantId: TENANT } }),
      lancamentos: await db.lancamento.count({ where: { tenantId: TENANT } }),
      movimentosStock: await db.movimentoStock.count({ where: { tenantId: TENANT } }),
      movimentosCaixa: await db.movimentoCaixa.count({ where: { tenantId: TENANT, tipo: { not: 'FECHAMENTO' } } }),
      saldo: dec(saldo.saldo).toString(),
      serieVenda: await proximoNumeroDaSerie('VENDA'),
      serieFR: await proximoNumeroDaSerie('FATURA_RECIBO'),
      serieFatura: await proximoNumeroDaSerie('FATURA'),
    };
  }

  /** A venda é recusada com `esperado` e nada fica — nem número de série consumido. */
  async function esperarRecusaSemRasto(fn: () => Promise<unknown>, esperado: string) {
    const antes = await contagens();
    const erro = await capturarErro(fn);
    expect(erro, 'a venda tinha de ser recusada').toBeDefined();
    expect(erro.code ?? String(erro.message)).toBe(esperado);
    expect(await contagens(), 'nenhuma escrita e nenhuma série avançada').toEqual(antes);
  }

  async function sessaoPOSDireita(vendedorId: string, sessaoCaixaId: string, status = 'ABERTA') {
    const s = await db.sessaoPOS.create({ data: { tenantId: TENANT, vendedorId, sessaoCaixaId, status } });
    return s.id as string;
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ vendaService, sessaoPOSService } = await import('@/server/services/comercial'));
    ({ CreateVendaSchema } = await import('@/lib/validations/vendas'));
    caixa = await import('@/server/services/financas/caixa.service');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
    arbitro = criarArbitro();

    await db.tenant.create({
      data: { id: TENANT, nome: 'Tenant POS sessão 730', slug: `pos-730-${sufixo}`, nuit: await nuitUnico(db) },
    });
    for (const id of USERS) {
      await db.user.create({
        data: { id, tenantId: TENANT, email: `${id}@test.mz`, nome: `Operador ${id}`, keycloakSub: `kc-${id}` },
      });
    }
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    const categoria = await db.categoriaProduto.create({ data: { tenantId: TENANT, nome: 'Mercadorias' } });
    const produto = await db.produto.create({
      data: {
        tenantId: TENANT,
        sku: `SKU-POS-730-${sufixo}`,
        nome: 'Artigo de balcão',
        categoriaId: categoria.id,
        unidadeMedida: 'UN',
        precoVenda: 100,
        precoCompra: 70,
        margemLucro: 0.3,
        taxaIva: 0.16,
      },
    });
    produtoId = produto.id;
    const loc = await db.localizacao.create({
      data: { tenantId: TENANT, codigo: `ARM-POS-730-${sufixo}`, nome: 'Armazém', tipo: 'ARMAZEM', ativa: true },
    });
    localizacaoId = loc.id;
    await db.saldoStock.create({
      data: { tenantId: TENANT, produtoId, varianteProdutoId: '', localizacaoId, saldo: 10_000, saldoReservado: 0 },
    });

    // Caixas abertos pelo serviço real, um por operador.
    caixaEu = ((await runCtx(ctxDe(EU), () => caixa.abrirSessao({ fundoInicial: 1000 } as any, ctxDe(EU)))) as any).id;
    caixaColega = ((await runCtx(ctxDe(COLEGA), () =>
      caixa.abrirSessao({ fundoInicial: 1000 } as any, ctxDe(COLEGA)),
    )) as any).id;
  }, 180_000);

  afterAll(async () => {
    if (arbitro) await arbitro.$disconnect();
  });

  // -------------------------------------------------------------------------
  // Controlo: a fixture vende quando tudo está certo (as recusas abaixo não são da fixture).
  // -------------------------------------------------------------------------

  it('controlo: sessão POS ABERTA, minha, sobre o meu caixa ABERTO → a venda a cartão passa', async () => {
    const pos: any = await runCtx(ctxDe(EU), () => sessaoPOSService.abrir({ sessaoCaixaId: caixaEu }, ctxDe(EU)));
    const antes = await contagens();
    const row: any = await vender(EU, pos.id, caixaEu);
    const venda = await db.venda.findFirst({ where: { id: row.id, tenantId: TENANT } });
    expect(venda.status).toBe('CONCLUIDA');
    expect(venda.faturaId).toBeTruthy();
    const depois = await contagens();
    expect(depois.vendas).toBe(antes.vendas + 1);
    expect(depois.serieVenda).toBe(antes.serieVenda + 1);
    expect(depois.serieFR).toBe(antes.serieFR + 1);

    // A sessão POS deste controlo fecha pelo serviço: é a FECHADA do caso (a).
    await runCtx(ctxDe(EU), () => sessaoPOSService.fechar({ sessaoPOSId: pos.id }, ctxDe(EU)));
  });

  // -------------------------------------------------------------------------
  // (a) sessão POS que já não está ABERTA
  // -------------------------------------------------------------------------

  it('(a) venda só a cartão numa SessaoPOS FECHADA → SESSAO_POS_FECHADA; nada fica, as séries não avançam', async () => {
    const fechada = await db.sessaoPOS.findFirst({
      where: { tenantId: TENANT, vendedorId: EU, sessaoCaixaId: caixaEu, status: 'FECHADA' },
    });
    expect(fechada, 'a sessão POS do controlo, fechada pelo serviço').not.toBeNull();
    await esperarRecusaSemRasto(() => vender(EU, fechada.id, caixaEu), 'SESSAO_POS_FECHADA');
  });

  it('(a) o mesmo numa SessaoPOS SUSPENSA → SESSAO_POS_FECHADA; nada fica', async () => {
    const pos: any = await runCtx(ctxDe(EU), () => sessaoPOSService.abrir({ sessaoCaixaId: caixaEu }, ctxDe(EU)));
    await runCtx(ctxDe(EU), () => sessaoPOSService.suspender(pos.id, ctxDe(EU)));
    await esperarRecusaSemRasto(() => vender(EU, pos.id, caixaEu), 'SESSAO_POS_FECHADA');
  });

  // -------------------------------------------------------------------------
  // (b) sessão alheia ou caixa que não é o da sessão
  // -------------------------------------------------------------------------

  it('(b) venda com a SessaoPOS de um colega (e o caixa dele) → SESSAO_POS_DE_OUTRO_UTILIZADOR; nada fica', async () => {
    const posColega: any = await runCtx(ctxDe(COLEGA), () =>
      sessaoPOSService.abrir({ sessaoCaixaId: caixaColega }, ctxDe(COLEGA)),
    );
    await esperarRecusaSemRasto(() => vender(EU, posColega.id, caixaColega), 'SESSAO_POS_DE_OUTRO_UTILIZADOR');
  });

  it('(b) a minha SessaoPOS com um sessaoCaixaId que não é o dela → SESSAO_CAIXA_NAO_CORRESPONDE; nada fica', async () => {
    // Sessão própria deste caso (não depende do anterior): ABERTA, minha, sobre o meu caixa ABERTO.
    const minha = await sessaoPOSDireita(EU, caixaEu);
    await esperarRecusaSemRasto(() => vender(EU, minha, caixaColega), 'SESSAO_CAIXA_NAO_CORRESPONDE');
  });

  it('(b) sessão POS órfã (ABERTA sobre um caixa já FECHADO) → SESSAO_CAIXA_FECHADA; nada fica', async () => {
    const cx: any = await runCtx(ctxDe(ORFAO), () => caixa.abrirSessao({ fundoInicial: 0 } as any, ctxDe(ORFAO)));
    await runCtx(ctxDe(ORFAO), () => caixa.fecharSessao({ sessaoCaixaId: cx.id, fundoFinal: 0 } as any, ctxDe(ORFAO)));
    const orfa = await sessaoPOSDireita(ORFAO, cx.id);
    await esperarRecusaSemRasto(() => vender(ORFAO, orfa, cx.id), 'SESSAO_CAIXA_FECHADA');
  });

  it('(b) a minha SessaoPOS sobre o caixa de um colega → SESSAO_CAIXA_DE_OUTRO_UTILIZADOR; nada fica', async () => {
    const sobreAlheio = await sessaoPOSDireita(EU, caixaColega);
    await esperarRecusaSemRasto(() => vender(EU, sobreAlheio, caixaColega), 'SESSAO_CAIXA_DE_OUTRO_UTILIZADOR');
  });

  // -------------------------------------------------------------------------
  // (c) corrida determinista fecho do caixa × venda a cartão
  // -------------------------------------------------------------------------

  async function terminal(userId: string) {
    const cx: any = await runCtx(ctxDe(userId), () => caixa.abrirSessao({ fundoInicial: 500 } as any, ctxDe(userId)));
    const pos: any = await runCtx(ctxDe(userId), () => sessaoPOSService.abrir({ sessaoCaixaId: cx.id }, ctxDe(userId)));
    return { caixaId: cx.id as string, posId: pos.id as string };
  }

  const fechar = (userId: string, caixaId: string) => () =>
    runCtx(ctxDe(userId), () => caixa.fecharSessao({ sessaoCaixaId: caixaId, fundoFinal: 500 } as any, ctxDe(userId)));
  const venderCorrida = (userId: string, posId: string, caixaId: string) => () => vender(userId, posId, caixaId);

  it('(c) fecho primeiro, venda a cartão a seguir (ambos bloqueados na SessaoPOS) → a venda recusa SESSAO_POS_FECHADA e nada fica', async () => {
    const { caixaId, posId } = await terminal(CORRIDA_FECHO_1);
    const antes = await contagens();

    const { resultados, bloqueados } = await comLinhaSeguraEmFila<unknown>(arbitro, 'SessaoPOS', posId, [
      fechar(CORRIDA_FECHO_1, caixaId),
      venderCorrida(CORRIDA_FECHO_1, posId, caixaId),
    ]);
    const [rFecho, rVenda] = resultados;

    expect(bloqueados, 'fecho e venda chegaram ambos a esperar pela SessaoPOS').toBe(2);
    expect(codigo(rFecho), 'o fecho cumpre').toBeUndefined();
    expect(codigo(rVenda)).toBe('SESSAO_POS_FECHADA');

    const pos = await db.sessaoPOS.findFirst({ where: { id: posId, tenantId: TENANT } });
    expect(pos.status).toBe('FECHADA');
    expect(
      await db.venda.count({ where: { tenantId: TENANT, sessaoPOSId: posId } }),
      'nenhuma venda confirmada numa sessão POS FECHADA',
    ).toBe(0);
    const depois = await contagens();
    expect(depois.serieVenda, 'série VENDA intacta').toBe(antes.serieVenda);
    expect(depois.serieFR, 'série FATURA_RECIBO intacta').toBe(antes.serieFR);
    expect(depois.faturas).toBe(antes.faturas);
    expect(depois.movimentosStock).toBe(antes.movimentosStock);
    expect(depois.saldo).toBe(antes.saldo);
  });

  it('(c) venda a cartão primeiro, fecho a seguir → a venda confirma-se com a sessão ABERTA e o fecho, que esperou por ela, fecha depois', async () => {
    const { caixaId, posId } = await terminal(CORRIDA_VENDA_1);

    const { resultados, bloqueados } = await comLinhaSeguraEmFila<unknown>(arbitro, 'SessaoPOS', posId, [
      venderCorrida(CORRIDA_VENDA_1, posId, caixaId),
      fechar(CORRIDA_VENDA_1, caixaId),
    ]);
    const [rVenda, rFecho] = resultados;

    expect(bloqueados, 'venda e fecho chegaram ambos a esperar pela SessaoPOS').toBe(2);
    expect(codigo(rVenda), 'a venda cumpre').toBeUndefined();
    expect(codigo(rFecho), 'o fecho cumpre').toBeUndefined();

    const vendas = await db.venda.findMany({ where: { tenantId: TENANT, sessaoPOSId: posId } });
    expect(vendas).toHaveLength(1);
    expect(vendas[0].status).toBe('CONCLUIDA');
    const pos = await db.sessaoPOS.findFirst({ where: { id: posId, tenantId: TENANT } });
    const cx = await db.sessaoCaixa.findFirst({ where: { id: caixaId, tenantId: TENANT } });
    expect(pos.status).toBe('FECHADA');
    expect(cx.status).toBe('FECHADA');
    // A venda segurou a SessaoPOS (FOR SHARE) até ao commit; o fecho (FOR UPDATE) só a fechou depois.
  });
});
