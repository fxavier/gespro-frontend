/**
 * Oráculo ADR-0057 teste 6 (#334) — trancas da integração diferida da venda POS.
 *
 * Ordem de trancas do contrato (ADR-0057 §5), dentro da tx que fecha a sessão POS:
 *   SessaoPOS (FOR UPDATE) → Fatura dos documentos a integrar (ORDER BY id FOR UPDATE) → período
 *   (FOR SHARE) → e só depois, no fecho do caixa, SessaoCaixa (FOR UPDATE).
 * A venda tranca SessaoPOS FOR SHARE → SessaoCaixa FOR SHARE (#730); a anulação
 * Venda → Comissao → Fatura → SessaoCaixa e nunca a SessaoPOS da venda original.
 *
 * Casos (corridas deterministas, molde `caixa-fecho-tranca-558.test.ts` / `helpers/corrida.ts`: o
 * árbitro segura a linha disputada, os concorrentes arrancam EM FILA — cada um só depois de o anterior
 * estar bloqueado em `pg_stat_activity` — e o Postgres serve-os pela ordem de chegada):
 *   (a) venda × `sessaoPOSService.fechar`, nas duas ordens de chegada à SessaoPOS:
 *       venda primeiro → o fecho espera por ela e a venda fica DENTRO do agregado;
 *       fecho primeiro → a venda vê a sessão FECHADA e recusa SESSAO_POS_FECHADA.
 *       Invariante: nenhuma factura com partidas diferidas de uma sessão FECHADA fica com
 *       `lancamentoId` NULL.
 *   (b) anulação × `caixa.fecharSessao`, disputando a Fatura da venda, nas duas ordens: nenhum deadlock
 *       (40P01) nem timeout; desfechos coerentes (anulada ⇔ NC emitida; a factura anulada continua no
 *       agregado — a NC corrige-a, nunca a exclui).
 *   (c) duplo `sessaoPOSService.fechar` → um cumpre, o outro TRANSICAO_INVALIDA; exactamente uma
 *       IntegracaoSessaoPOS e um lançamento agregado.
 *
 * Escrito pelo verificador ANTES da implementação. NUNCA `vitest -u`; um agente de implementação que
 * altere este ficheiro é BLOCKER.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { criarArbitro, comLinhaSegura, comLinhaSeguraEmFila, codigo } from './helpers/corrida';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

const dec = (v: unknown) => new Prisma.Decimal(String(v));
const ZERO = new Prisma.Decimal(0);

type Ctx = { tenantId: string; userId: string };
type Operador = { ctx: Ctx; sessaoCaixaId: string; sessaoPOSId: string };

describe.skipIf(skip)('ADR-0057 teste 6 — trancas da integração diferida (#334) — DB efémera (Testcontainers)', () => {
  let db: any;
  let arbitro: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let comercial: typeof import('@/server/services/comercial');
  let validacoes: typeof import('@/lib/validations/vendas');
  let caixa: typeof import('@/server/services/financas/caixa.service');

  const sufixo = Date.now();
  const TENANT = `tenant-pos334-trancas-${sufixo}`;
  let admin: Ctx;
  let seq = 0;
  let produtoId: string;
  let localizacaoId: string;

  const noCtx = <T>(ctx: Ctx, fn: () => Promise<T>) => runCtx(ctx, fn);

  async function novoUtilizador(): Promise<Ctx> {
    seq += 1;
    const userId = `cpos334t${sufixo}u${seq}`;
    await db.user.create({
      data: { id: userId, tenantId: TENANT, email: `pos334t-${sufixo}-${seq}@test.mz`, nome: `Vendedor ${seq}`, keycloakSub: `kc-pos334t-${sufixo}-${seq}` },
    });
    return { tenantId: TENANT, userId };
  }

  /** Operador com caixa e sessão POS abertas pelos serviços de produção (modo POR_SESSAO já definido). */
  async function novoOperador(): Promise<Operador> {
    const ctx = await novoUtilizador();
    const sc: any = await noCtx(ctx, () => caixa.abrirSessao({ fundoInicial: 1000 } as any, ctx));
    const pos: any = await noCtx(ctx, () => comercial.sessaoPOSService.abrir({ sessaoCaixaId: sc.id }, ctx));
    const gravada = await db.sessaoPOS.findFirst({ where: { id: pos.id } });
    expect(gravada.integracao, 'pré-condição: sessão POR_SESSAO').toBe('POR_SESSAO');
    return { ctx, sessaoCaixaId: sc.id, sessaoPOSId: pos.id };
  }

  /** 1 × 1000 @16% = 1160, pelo meio pedido. */
  function venda(op: Operador, tipo: 'DINHEIRO' | 'CARTAO') {
    const input = validacoes.CreateVendaSchema.parse({
      origem: 'POS',
      vendedorId: op.ctx.userId,
      sessaoPOSId: op.sessaoPOSId,
      sessaoCaixaId: op.sessaoCaixaId,
      localizacaoOrigemId: localizacaoId,
      itens: [{ produtoId, nomeProduto: 'Artigo 1000', quantidade: 1, precoUnitario: 1000, desconto: 0, taxaIva: 0.16 }],
      pagamentos: [{ tipo, valor: 1160 }],
    });
    return noCtx(op.ctx, () => comercial.vendaService.criar(input, op.ctx)) as Promise<any>;
  }

  async function venderJa(op: Operador, tipo: 'DINHEIRO' | 'CARTAO') {
    const row = await venda(op, tipo);
    const v = await db.venda.findFirst({ where: { id: row.id, tenantId: TENANT } });
    expect(v?.faturaId, 'venda com documento').toBeTruthy();
    const f = await db.fatura.findFirst({ where: { id: v.faturaId } });
    expect(f.lancamentoId, 'pré-condição: documento diferido').toBeNull();
    return { venda: v, fatura: f };
  }

  const fecharPOS = (op: Operador) =>
    noCtx(op.ctx, () => comercial.sessaoPOSService.fechar({ sessaoPOSId: op.sessaoPOSId } as any, op.ctx));
  const fecharCaixa = (op: Operador) =>
    noCtx(op.ctx, () => caixa.fecharSessao({ sessaoCaixaId: op.sessaoCaixaId, fundoFinal: 0 } as any, op.ctx));
  const anular = (op: Operador, vendaId: string) =>
    noCtx(op.ctx, () => (comercial.vendaService as any).anular(vendaId, { motivo: 'Corrida #334' }, op.ctx));

  async function agregados(sessaoPOSId: string) {
    return db.lancamento.findMany({ where: { tenantId: TENANT, documentoOrigemTipo: 'SessaoPOS', documentoOrigemId: sessaoPOSId } });
  }

  /** Invariante do ADR: nenhuma factura com partidas diferidas de uma sessão FECHADA fica sem lançamento. */
  async function faturasDiferidasPorIntegrarEmSessoesFechadas(): Promise<string[]> {
    const partidas = await db.partidaVendaPOSDiferida.findMany({ where: { tenantId: TENANT }, select: { faturaId: true, sessaoPOSId: true } });
    const fechadas = new Set(
      (
        await db.sessaoPOS.findMany({
          where: { tenantId: TENANT, id: { in: [...new Set(partidas.map((p: any) => p.sessaoPOSId))] }, status: 'FECHADA' },
          select: { id: true },
        })
      ).map((s: any) => s.id),
    );
    const faturaIds = [...new Set(partidas.filter((p: any) => fechadas.has(p.sessaoPOSId)).map((p: any) => p.faturaId))];
    const orfas = await db.fatura.findMany({ where: { tenantId: TENANT, id: { in: faturaIds }, lancamentoId: null }, select: { numero: true } });
    return orfas.map((f: any) => f.numero);
  }

  /** O agregado de uma sessão soma exactamente os totais das suas facturas (Σ D = Σ C = Σ totais). */
  async function esperarAgregadoCoerente(sessaoPOSId: string) {
    const lancs = await agregados(sessaoPOSId);
    expect(lancs, 'um lançamento agregado').toHaveLength(1);
    const partidas = await db.partidaLancamento.findMany({ where: { lancamentoId: lancs[0].id, tenantId: TENANT } });
    const sD = partidas.filter((p: any) => p.tipo === 'DEBITO').reduce((a: Prisma.Decimal, p: any) => a.plus(dec(p.valor)), ZERO);
    const sC = partidas.filter((p: any) => p.tipo === 'CREDITO').reduce((a: Prisma.Decimal, p: any) => a.plus(dec(p.valor)), ZERO);
    const faturaIds = [
      ...new Set(
        (await db.partidaVendaPOSDiferida.findMany({ where: { tenantId: TENANT, sessaoPOSId }, select: { faturaId: true } })).map(
          (p: any) => p.faturaId,
        ),
      ),
    ];
    const faturas = await db.fatura.findMany({ where: { tenantId: TENANT, id: { in: faturaIds } } });
    const soma = faturas.reduce((a: Prisma.Decimal, f: any) => a.plus(dec(f.total)), ZERO);
    expect(sD.toFixed(2), 'Σ D do agregado = Σ totais das facturas da sessão').toBe(soma.toFixed(2));
    expect(sC.toFixed(2), 'Σ C do agregado = Σ totais das facturas da sessão').toBe(soma.toFixed(2));
    for (const f of faturas) expect(f.lancamentoId, `${f.numero} ligada ao agregado`).toBe(lancs[0].id);
    return lancs[0];
  }

  const eDeadlock = (r: PromiseSettledResult<unknown>) => {
    if (r.status !== 'rejected') return false;
    const e = r.reason as any;
    const texto = `${e?.code ?? ''} ${e?.meta?.code ?? ''} ${e?.message ?? ''}`;
    return /40P01|deadlock|Transaction already closed|timeout/i.test(texto);
  };

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    comercial = await import('@/server/services/comercial');
    validacoes = await import('@/lib/validations/vendas');
    caixa = await import('@/server/services/financas/caixa.service');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
    arbitro = criarArbitro();

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant #334 trancas', slug: `pos334-trancas-${sufixo}`, nuit: await nuitUnico(db) } });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });
    admin = await novoUtilizador();

    const categoria = await db.categoriaProduto.create({ data: { tenantId: TENANT, nome: 'Mercadorias' } });
    produtoId = (
      await db.produto.create({
        data: {
          tenantId: TENANT, sku: `SKU-334T-${sufixo}`, nome: 'Artigo 1000', categoriaId: categoria.id, unidadeMedida: 'UN',
          precoVenda: 1000, precoCompra: 500, margemLucro: 0.5, taxaIva: 0.16,
        },
      })
    ).id;
    localizacaoId = (
      await db.localizacao.create({ data: { tenantId: TENANT, codigo: `ARM-334T-${sufixo}`, nome: 'Armazém', tipo: 'ARMAZEM', ativa: true } })
    ).id;
    await db.saldoStock.create({ data: { tenantId: TENANT, produtoId, varianteProdutoId: '', localizacaoId, saldo: 10_000, saldoReservado: 0 } });

    // Modo POR_SESSAO pelo escritor de produção.
    const ip: any = await import('@/server/services/financas/integracao-pos');
    await noCtx(admin, () => ip.definirIntegracaoVendasPOS({ modo: 'POR_SESSAO' }, admin));
  }, 180_000);

  afterAll(async () => {
    if (arbitro) await arbitro.$disconnect();
  });

  // ---------------------------------------------------------------------------
  // (a) venda × fecho da sessão POS
  // ---------------------------------------------------------------------------

  it('a1: venda chega primeiro à SessaoPOS, fecho a seguir → o fecho espera e a venda fica dentro do agregado', async () => {
    const op = await novoOperador();
    await venderJa(op, 'CARTAO'); // a sessão já tem um documento diferido

    const { resultados, bloqueados } = await comLinhaSeguraEmFila(arbitro, 'SessaoPOS', op.sessaoPOSId, [
      () => venda(op, 'CARTAO'),
      () => fecharPOS(op),
    ]);
    const [rVenda, rFecho] = resultados;
    expect(bloqueados, 'os dois concorrentes chegaram a esperar pela SessaoPOS').toBeGreaterThanOrEqual(2);
    expect(codigo(rVenda), 'a venda que chegou primeiro cumpre').toBeUndefined();
    expect(codigo(rFecho), 'o fecho cumpre').toBeUndefined();

    const vendaId = (rVenda as PromiseFulfilledResult<any>).value.id;
    const v = await db.venda.findFirst({ where: { id: vendaId } });
    const agg = await esperarAgregadoCoerente(op.sessaoPOSId);
    expect((await db.fatura.findFirst({ where: { id: v.faturaId } })).lancamentoId, 'a venda concorrente está no agregado').toBe(agg.id);
    expect(await faturasDiferidasPorIntegrarEmSessoesFechadas(), 'nenhuma factura diferida fora do agregado').toEqual([]);
  });

  it('a2: fecho chega primeiro à SessaoPOS, venda a seguir → a venda recusa SESSAO_POS_FECHADA e nada fica fora do agregado', async () => {
    const op = await novoOperador();
    await venderJa(op, 'CARTAO');
    const faturasAntes = await db.fatura.count({ where: { tenantId: TENANT } });

    const { resultados, bloqueados } = await comLinhaSeguraEmFila(arbitro, 'SessaoPOS', op.sessaoPOSId, [
      () => fecharPOS(op),
      () => venda(op, 'CARTAO'),
    ]);
    const [rFecho, rVenda] = resultados;
    expect(bloqueados, 'os dois concorrentes chegaram a esperar pela SessaoPOS').toBeGreaterThanOrEqual(2);
    expect(codigo(rFecho), 'o fecho cumpre').toBeUndefined();
    expect(codigo(rVenda), 'a venda vê a sessão fechada').toBe('SESSAO_POS_FECHADA');
    expect(await db.fatura.count({ where: { tenantId: TENANT } }), 'a venda recusada não emitiu documento').toBe(faturasAntes);

    await esperarAgregadoCoerente(op.sessaoPOSId);
    expect(await faturasDiferidasPorIntegrarEmSessoesFechadas()).toEqual([]);
  });

  // ---------------------------------------------------------------------------
  // (b) anulação × fecho do caixa — disputam a Fatura da venda
  // ---------------------------------------------------------------------------

  it('b1: anulação chega primeiro à Fatura, fecho do caixa a seguir → sem deadlock; as duas cumprem; a anulada entra no agregado', async () => {
    const op = await novoOperador();
    const { venda: v, fatura } = await venderJa(op, 'DINHEIRO');

    const { resultados } = await comLinhaSeguraEmFila(arbitro, 'Fatura', fatura.id, [
      () => anular(op, v.id),
      () => fecharCaixa(op),
    ]);
    const [rAnular, rFecho] = resultados;
    expect(resultados.some(eDeadlock), `deadlock/timeout: ${resultados.map((r) => codigo(r) ?? 'ok').join(' · ')}`).toBe(false);
    expect(codigo(rAnular), 'a anulação cumpre').toBeUndefined();
    expect(codigo(rFecho), 'o fecho do caixa cumpre').toBeUndefined();

    expect((await db.venda.findFirst({ where: { id: v.id } })).status).toBe('CANCELADA');
    expect(await db.notaCredito.count({ where: { tenantId: TENANT, faturaOriginalId: fatura.id } }), 'uma NC').toBe(1);
    expect((await db.sessaoCaixa.findFirst({ where: { id: op.sessaoCaixaId } })).status).toBe('FECHADA');
    expect((await db.sessaoPOS.findFirst({ where: { id: op.sessaoPOSId } })).status).toBe('FECHADA');
    await esperarAgregadoCoerente(op.sessaoPOSId);
    expect(await faturasDiferidasPorIntegrarEmSessoesFechadas()).toEqual([]);
  });

  it('b2: fecho do caixa chega primeiro à Fatura, anulação a seguir → sem deadlock; fecho cumpre; anulação coerente (anulada ⇔ NC)', async () => {
    const op = await novoOperador();
    const { venda: v, fatura } = await venderJa(op, 'DINHEIRO');

    const { resultados, bloqueados } = await comLinhaSeguraEmFila(arbitro, 'Fatura', fatura.id, [
      () => fecharCaixa(op),
      () => anular(op, v.id),
    ]);
    const [rFecho, rAnular] = resultados;
    expect(resultados.some(eDeadlock), `deadlock/timeout: ${resultados.map((r) => codigo(r) ?? 'ok').join(' · ')}`).toBe(false);
    expect(bloqueados, 'o fecho do caixa esperou pela Fatura (integração antes da SessaoCaixa)').toBeGreaterThanOrEqual(2);
    expect(codigo(rFecho), 'o fecho do caixa cumpre').toBeUndefined();

    const vendaDepois = await db.venda.findFirst({ where: { id: v.id } });
    const ncs = await db.notaCredito.count({ where: { tenantId: TENANT, faturaOriginalId: fatura.id } });
    if (codigo(rAnular) === undefined) {
      expect(vendaDepois.status).toBe('CANCELADA');
      expect(ncs).toBe(1);
    } else {
      // O caixa de quem anula fechou: não há gaveta de onde devolver o numerário (#327).
      expect(vendaDepois.status, `anulação recusada (${codigo(rAnular)}) não escreve`).not.toBe('CANCELADA');
      expect(ncs).toBe(0);
    }
    await esperarAgregadoCoerente(op.sessaoPOSId);
    expect(await faturasDiferidasPorIntegrarEmSessoesFechadas()).toEqual([]);
  });

  // ---------------------------------------------------------------------------
  // (c) duplo fecho da sessão POS
  // ---------------------------------------------------------------------------

  it('c: duplo fecho da sessão POS → um cumpre, o outro TRANSICAO_INVALIDA; uma IntegracaoSessaoPOS e um agregado', async () => {
    const op = await novoOperador();
    await venderJa(op, 'CARTAO');
    await venderJa(op, 'DINHEIRO');

    const { resultados, bloqueados } = await comLinhaSegura(arbitro, 'SessaoPOS', op.sessaoPOSId, 2, () => [fecharPOS(op), fecharPOS(op)]);
    expect(bloqueados, 'os dois fechos esperaram pela tranca da SessaoPOS').toBeGreaterThanOrEqual(2);
    expect(resultados.filter((r) => r.status === 'fulfilled'), 'um só fecho cumpre').toHaveLength(1);
    expect(resultados.map(codigo).filter(Boolean)).toEqual(['TRANSICAO_INVALIDA']);

    expect(await db.integracaoSessaoPOS.count({ where: { tenantId: TENANT, sessaoPOSId: op.sessaoPOSId } }), 'uma integração').toBe(1);
    const agg = await esperarAgregadoCoerente(op.sessaoPOSId);
    // 2 × 1160 = 2320.
    expect(dec(agg.valorTotal).toFixed(2)).toBe('2320.00');
    expect(await faturasDiferidasPorIntegrarEmSessoesFechadas()).toEqual([]);
  });
});
