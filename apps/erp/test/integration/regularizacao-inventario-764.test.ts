/**
 * #764 / ADR-0042 passo 1 — regularização de inventário (sistema periódico) contra Postgres real.
 *
 * Calendário (2026), números à mão:
 *   - Março (fechado depois): compra lançada D 211 1 500 e 10 un. de A em stock → B = 1 500.
 *   - Abril — PRIMEIRA regularização (primeiro período aberto):
 *       Ei declarado: A 10 × 100 = 1 000. Recepção A 20 × 130 = 2 600 (D 211 2 600). Venda 18 de A.
 *       Entrada de 3 un. de B sem compra (custo declarado 40).
 *       Ef: A 12 × ((1 000 + 2 600) / 30 = 120) = 1 440; B 3 × 40 = 120 → Ef = 1 560.
 *       CMV = 1 000 + 2 600 − 1 560 = 2 040; Δ = B − Ei = 500 → 6112 (sem exercícios encerrados).
 *       Razão depois: 211 = 0 · 223 = 1 560 · 6112 = 2 540.
 *   - Maio — regularização corrente: venda 2 de A → Ef 1 320, CMV 240 (2 × 120).
 *
 * Os `MovimentoStock` entram pelo serviço de stock e o teste fixa-lhes o `createdAt` no instante
 * do cenário (o stock não tem data de negócio — ADR-0042 §3).
 *
 * Requer: Docker em execução + @testcontainers/postgresql
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

describe.skipIf(skip)('#764 — regularização de inventário (ADR-0042) — DB efémera', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let reg: typeof import('@/server/services/financas/regularizacao-inventario.service');
  let conta: typeof import('@/server/services/financas/contabilidade.service');
  let stock: typeof import('@/server/services/inventario/stock.service');

  const sufixo = Date.now();
  const TENANT = `tenant-reg-764-${sufixo}`;
  const USER = `user-reg-764-${sufixo}`;
  const ctx = { tenantId: TENANT, userId: USER, permissions: new Set<string>() };
  const noCtx = <T>(fn: () => Promise<T>) => runCtx(ctx, fn);

  let produtoA: string;
  let produtoB: string;
  let loc: string;
  let fornecedorId: string;

  const periodo = (codigo: string) => db.periodoContabil.findFirst({ where: { tenantId: TENANT, codigo } });

  async function capturarErro(fn: () => Promise<unknown>): Promise<any> {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    return undefined;
  }

  async function movimento(tipo: 'entrada' | 'baixa', produtoId: string, quantidade: number, quando: string) {
    const mov: any = await noCtx(() =>
      db.$transaction((tx: any) =>
        tipo === 'entrada'
          ? stock.entradaStock(tx, { produtoId, localizacaoDestinoId: loc, quantidade }, ctx)
          : stock.baixarStock(tx, { produtoId, localizacaoOrigemId: loc, quantidade }, ctx),
      ),
    );
    await db.movimentoStock.update({ where: { id: mov.id }, data: { createdAt: new Date(quando) } });
  }

  async function compra211(valor: string, quando: string) {
    await noCtx(() =>
      db.$transaction((tx: any) =>
        conta.registarLancamentoContabilistico(
          tx,
          {
            data: new Date(quando),
            diarioTipo: 'COMPRAS',
            origem: 'COMPRA',
            documentoOrigemId: `teste-${quando}`,
            documentoOrigemTipo: 'RecebimentoCompra',
            historico: 'Compra de mercadoria (teste)',
            partidas: [
              { contaCodigo: '211', tipo: 'DEBITO', valor },
              { contaCodigo: '421', tipo: 'CREDITO', valor },
            ],
          },
          ctx,
        ),
      ),
    );
  }

  async function recepcao(produtoId: string, quantidade: number, preco: number, quando: string) {
    const total = quantidade * preco;
    const pedido = await db.pedidoCompra.create({
      data: {
        tenantId: TENANT, numero: `PC-764-${quando}-${sufixo}`, data: new Date(quando), fornecedorId,
        status: 'RECEBIDO_TOTAL', valorSubtotal: total, valorTotal: total, condicoesPagamento: '30 dias',
        prazoEntregaDias: 0, dataEntregaPrevista: new Date(quando), enderecoEntrega: 'Maputo',
        itens: {
          create: [{
            tenantId: TENANT, produtoId, descricao: 'Mercadoria', quantidade, quantidadeRecebida: quantidade,
            unidadeMedida: 'UN', precoUnitario: preco, subtotal: total,
          }],
        },
      },
      include: { itens: true },
    });
    await db.recebimentoCompra.create({
      data: {
        tenantId: TENANT, pedidoCompraId: pedido.id, data: new Date(quando), responsavelId: USER,
        responsavelNome: 'Fiel de armazém', status: 'COMPLETO',
        itens: {
          create: [{
            tenantId: TENANT, itemPedidoCompraId: pedido.itens[0].id, quantidadeRecebida: quantidade,
            quantidadeAceita: quantidade, quantidadeRejeitada: 0,
          }],
        },
      },
    });
    await movimento('entrada', produtoId, quantidade, quando);
    await compra211(String(total), quando);
  }

  async function saldo(codigo: string): Promise<string> {
    const ag = await db.partidaLancamento.groupBy({
      by: ['tipo'],
      where: { tenantId: TENANT, conta: { codigo }, lancamento: { status: { in: ['LANCADO', 'ESTORNADO'] } } },
      _sum: { valor: true },
    });
    const d = Number(ag.find((a: any) => a.tipo === 'DEBITO')?._sum.valor ?? 0);
    const c = Number(ag.find((a: any) => a.tipo === 'CREDITO')?._sum.valor ?? 0);
    return (d - c).toFixed(2);
  }

  const impedimentosDoFecho = async (codigo: string): Promise<string[]> => {
    const p = await periodo(codigo);
    const r: any = await noCtx(() => conta.fecharPeriodo({ id: p.id }, ctx));
    return r.ok ? [] : r.impedimentos;
  };

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    reg = await import('@/server/services/financas/regularizacao-inventario.service');
    conta = await import('@/server/services/financas/contabilidade.service');
    stock = await import('@/server/services/inventario/stock.service');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant 764', slug: `reg-764-${sufixo}`, nuit: `${sufixo}`.slice(-9) } });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `reg-764-${sufixo}@test.mz`, nome: 'Contabilista', keycloakSub: `kc-${USER}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });
    if (!(await db.configuracaoFiscal.findFirst({ where: { tenantId: TENANT } }))) {
      await db.configuracaoFiscal.create({ data: { tenantId: TENANT } });
    }

    const cat = await db.categoriaProduto.create({ data: { tenantId: TENANT, nome: `Cat 764 ${sufixo}` } });
    const novoProduto = (sku: string) =>
      db.produto.create({
        data: {
          tenantId: TENANT, sku: `${sku}-${sufixo}`, nome: `Produto ${sku}`, categoriaId: cat.id,
          unidadeMedida: 'UN', precoVenda: '200', precoCompra: '90', margemLucro: '0.5',
        },
      });
    produtoA = (await novoProduto('A')).id;
    produtoB = (await novoProduto('B')).id;
    loc = (await db.localizacao.create({ data: { tenantId: TENANT, codigo: `ARM-764-${sufixo}`, nome: 'Armazém', tipo: 'ARMAZEM' } })).id;
    fornecedorId = (
      await db.fornecedor.create({
        data: {
          tenantId: TENANT, codigo: `FOR-764-${sufixo}`, nome: 'Grossista', tipo: 'PESSOA_JURIDICA',
          nuit: `4${String(sufixo).slice(-8)}`, email: `for-764-${sufixo}@test.mz`,
        },
      })
    ).id;

    // Março: compra lançada e stock de A antes do primeiro período regularizado.
    await movimento('entrada', produtoA, 10, '2026-03-10T10:00:00Z');
    await compra211('1500', '2026-03-10T10:00:00Z');
    // Abril
    await recepcao(produtoA, 20, 130, '2026-04-10T10:00:00Z');
    await movimento('baixa', produtoA, 18, '2026-04-20T10:00:00Z');
    await movimento('entrada', produtoB, 3, '2026-04-22T10:00:00Z');
    // Maio
    await movimento('baixa', produtoA, 2, '2026-05-05T10:00:00Z');
  }, 180_000);

  it('a quantidade reconstruída dos movimentos «até agora» é a do SaldoStock', async () => {
    const q = await noCtx(() => reg.quantidadesReconstruidas(ctx, new Date()));
    const saldos = await db.saldoStock.groupBy({ by: ['produtoId'], where: { tenantId: TENANT }, _sum: { saldo: true } });
    for (const s of saldos) expect(q.get(s.produtoId)?.toString(), s.produtoId).toBe(String(Number(s._sum.saldo)));
  });

  it('sem sistema escolhido: o fecho de um período com stock movimentado pede a escolha', async () => {
    expect(await impedimentosDoFecho('2026-04')).toContain('SISTEMA_INVENTARIO_POR_ESCOLHER');
    expect(await impedimentosDoFecho('2026-07')).not.toContain('SISTEMA_INVENTARIO_POR_ESCOLHER');
  });

  it('sistema periódico: o fecho pede a regularização; Janeiro–Março fecham-se para a primeira cair em Abril', async () => {
    await noCtx(() => reg.definirSistemaInventario({ sistema: 'PERIODICO' }, ctx));
    expect(await impedimentosDoFecho('2026-04')).toContain('INVENTARIO_NAO_REGULARIZADO');
    for (const c of ['2026-01', '2026-02', '2026-03']) {
      await db.periodoContabil.updateMany({ where: { tenantId: TENANT, codigo: c }, data: { estado: 'FECHADO' } });
    }
  });

  it('recusas de ordem: sem Abril, Maio não se regulariza', async () => {
    const maio = await periodo('2026-05');
    const erro = await capturarErro(() => noCtx(() => reg.regularizarInventario({ periodoId: maio.id }, ctx)));
    expect(erro?.code).toBe('PRIMEIRA_REGULARIZACAO_FORA_DO_PRIMEIRO_PERIODO_ABERTO');
  });

  it('primeira regularização: recusa sem custos e devolve todos os produtos em falta', async () => {
    const abril = await periodo('2026-04');
    const erro = await capturarErro(() => noCtx(() => reg.regularizarInventario({ periodoId: abril.id }, ctx)));
    expect(erro?.code).toBe('INVENTARIO_INICIAL_EM_FALTA');
    expect(erro.details.inicialEmFalta.map((p: any) => p.produtoId)).toEqual([produtoA]);
    expect(erro.details.semCusto.map((p: any) => p.produtoId)).toEqual([produtoB]);
    expect(await db.regularizacaoInventario.count({ where: { tenantId: TENANT } })).toBe(0);
  });

  it('primeira regularização (Abril): golden do lançamento e do razão', async () => {
    const abril = await periodo('2026-04');
    const r: any = await noCtx(() =>
      reg.regularizarInventario(
        { periodoId: abril.id, custosIniciais: { [produtoA]: '100' }, custosDeclarados: { [produtoB]: '40' } },
        ctx,
      ),
    );
    expect(r.inicial).toBe(true);
    expect(r.valorEi.toString()).toBe('1000');
    expect(r.valorCompras.toString()).toBe('2600');
    expect(r.valorEf.toString()).toBe('1560');
    expect(r.cmv.toString()).toBe('2040');
    expect(r.ajusteCusto.toString()).toBe('500');
    expect(r.ajusteResultadosTransitados.toString()).toBe('0');

    expect(await saldo('211')).toBe('0.00');
    expect(await saldo('223')).toBe('1560.00');
    expect(await saldo('6112')).toBe('2540.00');

    const linhas = await db.linhaRegularizacaoInventario.findMany({ where: { regularizacaoId: r.id } });
    const a = linhas.find((l: any) => l.produtoId === produtoA);
    expect(a.custoUnitario.toString()).toBe('120');
    expect(a.quantidadeEf.toString()).toBe('12');
    expect(linhas.find((l: any) => l.produtoId === produtoB).origemCusto).toBe('DECLARADO');

    expect(await impedimentosDoFecho('2026-04')).not.toContain('INVENTARIO_NAO_REGULARIZADO');
    const outra = await capturarErro(() => noCtx(() => reg.regularizarInventario({ periodoId: abril.id }, ctx)));
    expect(outra?.code).toBe('PERIODO_JA_REGULARIZADO');
  });

  it('Junho sem Maio é recusado; Maio usa o Ef de Abril como Ei (CMV = 2 × 120)', async () => {
    const junho = await periodo('2026-06');
    const erro = await capturarErro(() => noCtx(() => reg.regularizarInventario({ periodoId: junho.id }, ctx)));
    expect(erro?.code).toBe('REGULARIZACAO_ANTERIOR_EM_FALTA');

    const maio = await periodo('2026-05');
    const r: any = await noCtx(() => reg.regularizarInventario({ periodoId: maio.id }, ctx));
    expect(r.inicial).toBe(false);
    expect(r.valorEi.toString()).toBe('1560');
    expect(r.valorEf.toString()).toBe('1320');
    expect(r.cmv.toString()).toBe('240');
    expect(await saldo('223')).toBe('1320.00');
    expect(await saldo('6112')).toBe('2780.00');
  });

  it('estorno: só a mais recente; desfeitas as duas, o razão volta ao de antes', async () => {
    const abril = await reg.obterRegularizacaoDoPeriodo((await periodo('2026-04')).id, ctx);
    const maio = await reg.obterRegularizacaoDoPeriodo((await periodo('2026-05')).id, ctx);
    const erro = await capturarErro(() =>
      noCtx(() => reg.estornarRegularizacaoInventario({ regularizacaoId: abril!.id, motivo: 'teste' }, ctx)),
    );
    expect(erro?.code).toBe('REGULARIZACAO_POSTERIOR_ACTIVA');

    await noCtx(() => reg.estornarRegularizacaoInventario({ regularizacaoId: maio!.id, motivo: 'Custo errado' }, ctx));
    await noCtx(() => reg.estornarRegularizacaoInventario({ regularizacaoId: abril!.id, motivo: 'Custo errado' }, ctx));
    expect(await saldo('211')).toBe('4100.00');
    expect(await saldo('223')).toBe('0.00');
    expect(await saldo('6112')).toBe('0.00');
    expect(await impedimentosDoFecho('2026-04')).toContain('INVENTARIO_NAO_REGULARIZADO');

    // Nova versão depois do estorno.
    const abrilId = (await periodo('2026-04')).id;
    const nova: any = await noCtx(() =>
      reg.regularizarInventario(
        { periodoId: abrilId, custosIniciais: { [produtoA]: '100' }, custosDeclarados: { [produtoB]: '40' } },
        ctx,
      ),
    );
    expect(nova.versao).toBe(2);
  });
});
