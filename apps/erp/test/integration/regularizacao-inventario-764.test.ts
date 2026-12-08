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
import { nuitUnico } from './helpers/nuit';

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

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant 764', slug: `reg-764-${sufixo}`, nuit: await nuitUnico(db) } });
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
  it('sistema de inventário: recusa o permanente e sair do periódico com regularizações activas; a previsão não escreve', async () => {
    const permanente = await capturarErro(() => noCtx(() => reg.definirSistemaInventario({ sistema: 'PERMANENTE' }, ctx)));
    expect(permanente?.code).toBe('SISTEMA_INVENTARIO_INDISPONIVEL');
    const sair = await capturarErro(() => noCtx(() => reg.definirSistemaInventario({ sistema: 'NAO_APLICAVEL' }, ctx)));
    expect(sair?.code).toBe('SISTEMA_COM_REGULARIZACOES');

    const antes = await db.regularizacaoInventario.count({ where: { tenantId: TENANT } });
    const abrilId = (await periodo('2026-04')).id;
    const previsao = await noCtx(() => reg.preverRegularizacao({ periodoId: abrilId }, ctx));
    expect(previsao.impedimentos).toContain('PERIODO_JA_REGULARIZADO');
    expect(await db.regularizacaoInventario.count({ where: { tenantId: TENANT } })).toBe(antes);
  });

  // -------------------------------------------------------------------------
  // Revisão G5 (B1, M1a, M1b, m1) — oráculos do verificador, escritos a partir das regras e não
  // do código. Estado à entrada: Abril regularizado (versão 2), Maio por regularizar, sistema
  // PERIODICO, Janeiro–Março fechados. Razão: 211 = 0 · 223 = 1 560 · 6112 = 2 540.
  // -------------------------------------------------------------------------

  const activaDe = async (codigo: string) =>
    db.regularizacaoInventario.findFirst({
      where: { tenantId: TENANT, periodoId: (await periodo(codigo)).id, estado: 'REGULARIZADA' },
    });

  const INVENTARIO = ['INVENTARIO_NAO_REGULARIZADO', 'INVENTARIO_REGULARIZACAO_DESACTUALIZADA', 'SISTEMA_INVENTARIO_POR_ESCOLHER'];
  const impedimentosDeInventario = async (codigo: string) =>
    (await impedimentosDoFecho(codigo)).filter((i) => INVENTARIO.includes(i));

  it('B1 — TEM de lançar: o lançamento da regularização não se estorna pelo estorno genérico; a regularização e o razão ficam como estavam', async () => {
    const abril = await activaDe('2026-04');
    expect(abril.lancamentoId, 'pré-condição: a regularização de Abril tem lançamento').toBeTruthy();

    const generico = await capturarErro(() =>
      noCtx(() => conta.estornarLancamento({ lancamentoId: abril.lancamentoId, motivo: 'Estorno pelo razão' }, ctx)),
    );
    expect(generico?.code).toBe('LANCAMENTO_DE_REGULARIZACAO');

    // O núcleo em tx, sem a opção que só o serviço da regularização passa, recusa igual.
    const emTx = await capturarErro(() =>
      noCtx(() =>
        db.$transaction((tx: any) =>
          conta.estornarLancamentoEmTx(tx, { lancamentoId: abril.lancamentoId, motivo: 'Estorno em tx alheia' }, ctx),
        ),
      ),
    );
    expect(emTx?.code).toBe('LANCAMENTO_DE_REGULARIZACAO');

    const depois = await db.regularizacaoInventario.findFirst({ where: { id: abril.id } });
    expect(depois.estado).toBe('REGULARIZADA');
    expect(depois.estornadoEm).toBeNull();
    expect((await db.lancamento.findFirst({ where: { id: abril.lancamentoId } })).status).toBe('LANCADO');
    expect(await saldo('211')).toBe('0.00');
    expect(await saldo('223')).toBe('1560.00');
    expect(await saldo('6112')).toBe('2540.00');
    expect(await impedimentosDeInventario('2026-04')).toEqual([]);
  });

  it('M1b — a 211 mexida no período depois de regularizar desactualiza a regularização; estornar e regularizar de novo repõe', async () => {
    // Acabada de fazer, a regularização não se desactualiza a si própria (o lançamento dela credita a 211).
    expect(await impedimentosDeInventario('2026-04')).toEqual([]);

    // Um lançamento do período que não toca na 211 não a desactualiza.
    await noCtx(() =>
      db.$transaction((tx: any) =>
        conta.registarLancamentoContabilistico(
          tx,
          {
            data: new Date('2026-04-24T10:00:00Z'),
            diarioTipo: 'OPERACOES',
            origem: 'AJUSTE',
            documentoOrigemId: 'teste-g5-sem-211',
            documentoOrigemTipo: 'Teste',
            historico: 'Rendimento de Abril lançado tarde (teste)',
            partidas: [
              { contaCodigo: '121', tipo: 'DEBITO', valor: '100' },
              { contaCodigo: '711', tipo: 'CREDITO', valor: '100' },
            ],
          },
          ctx,
        ),
      ),
    );
    expect(await impedimentosDeInventario('2026-04')).toEqual([]);

    // Uma compra com data de Abril, lançada agora: a 211 que a regularização zerou volta a ter saldo.
    await compra211('300', '2026-04-25T10:00:00Z');
    expect(await saldo('211')).toBe('300.00');
    expect(await impedimentosDeInventario('2026-04')).toEqual(['INVENTARIO_REGULARIZACAO_DESACTUALIZADA']);
    // Maio não tem regularização nenhuma: continua «por regularizar», não «desactualizada».
    expect(await impedimentosDeInventario('2026-05')).toEqual(['INVENTARIO_NAO_REGULARIZADO']);

    // Sai-se pelo caminho normal: estornar a regularização e regularizar de novo.
    const antiga = await activaDe('2026-04');
    await noCtx(() => reg.estornarRegularizacaoInventario({ regularizacaoId: antiga.id, motivo: 'Compra lançada depois' }, ctx));
    expect(await impedimentosDeInventario('2026-04')).toEqual(['INVENTARIO_NAO_REGULARIZADO']);
    const nova: any = await noCtx(() =>
      reg.regularizarInventario(
        { periodoId: antiga.periodoId, custosIniciais: { [produtoA]: '100' }, custosDeclarados: { [produtoB]: '40' } },
        ctx,
      ),
    );
    expect(nova.versao).toBe(3);
    expect(await saldo('211')).toBe('0.00');
    expect(await impedimentosDeInventario('2026-04')).toEqual([]);
  });

  it('m1 — TEM de lançar: regularização de um período fechado não se estorna (mesmo sem lançamento); reaberto, estorna', async () => {
    const maioId = (await periodo('2026-05')).id;
    const junhoId = (await periodo('2026-06')).id;
    await noCtx(() => reg.regularizarInventario({ periodoId: maioId }, ctx));
    const junho: any = await noCtx(() => reg.regularizarInventario({ periodoId: junhoId }, ctx));
    // Junho não tem compras nem saídas: Ei = Ef, sem partidas. É o caso que nenhum lançamento protege.
    expect(junho.cmv.toString()).toBe('0');
    expect(junho.lancamentoId, 'pré-condição: a regularização de Junho não tem lançamento').toBeNull();

    await db.periodoContabil.updateMany({ where: { tenantId: TENANT, codigo: '2026-06' }, data: { estado: 'FECHADO' } });
    const erro = await capturarErro(() =>
      noCtx(() => reg.estornarRegularizacaoInventario({ regularizacaoId: junho.id, motivo: 'Depois do fecho' }, ctx)),
    );
    expect(erro?.code).toBe('PERIODO_FECHADO');
    const intacta = await db.regularizacaoInventario.findFirst({ where: { id: junho.id } });
    expect(intacta.estado).toBe('REGULARIZADA');
    expect(intacta.estornadoEm).toBeNull();

    await db.periodoContabil.updateMany({ where: { tenantId: TENANT, codigo: '2026-06' }, data: { estado: 'ABERTO' } });
    const estornada: any = await noCtx(() =>
      reg.estornarRegularizacaoInventario({ regularizacaoId: junho.id, motivo: 'Período reaberto' }, ctx),
    );
    expect(estornada.estado).toBe('ESTORNADA');
  });

  it('M1a — TEM de lançar: o período que contém hoje ainda não terminou e não se regulariza; um período terminado não leva esse impedimento', async () => {
    const agora = new Date();
    const corrente: { id: string; codigo: string } = await noCtx(() =>
      db.$transaction((tx: any) => conta.resolverPeriodo(tx, agora, TENANT, USER), { timeout: 60_000 }),
    );
    expect(corrente.codigo).toBe(conta.periodoFiscalDe(agora));
    const antes = await db.regularizacaoInventario.count({ where: { tenantId: TENANT } });
    const lancamentosAntes = await db.lancamento.count({ where: { tenantId: TENANT } });

    const previsao = await noCtx(() => reg.preverRegularizacao({ periodoId: corrente.id }, ctx));
    expect(previsao.impedimentos).toContain('PERIODO_POR_TERMINAR');

    const erro = await capturarErro(() => noCtx(() => reg.regularizarInventario({ periodoId: corrente.id }, ctx)));
    expect(erro, 'regularizar o período corrente tem de lançar').toBeDefined();
    expect(erro.details?.impedimentos).toContain('PERIODO_POR_TERMINAR');
    expect(await db.regularizacaoInventario.count({ where: { tenantId: TENANT } })).toBe(antes);
    expect(await db.lancamento.count({ where: { tenantId: TENANT } })).toBe(lancamentosAntes);

    // Junho terminou há muito (e ficou sem regularização activa no caso anterior): o impedimento não aparece.
    const junhoId = (await periodo('2026-06')).id;
    const junho = await noCtx(() => reg.preverRegularizacao({ periodoId: junhoId }, ctx));
    expect(junho.impedimentos).toEqual([]);
  });
});
