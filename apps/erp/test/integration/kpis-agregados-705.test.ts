/**
 * Oráculo do #705 (critério b) — os KPIs das listagens calculam-se por agregação na base e batem
 * com SUM/COUNT em SQL directo, mesmo acima de 1000 registos (o tecto do antigo `take: 1000`).
 *
 * Escrito pelo VERIFICADOR distinto; quem escreve os serviços não o altera (BLOCKER).
 *
 * Contrato verificado (o que as páginas mostravam com `take: 1000`, agora sem tecto):
 *   F  `kpisFaturas`: totalFaturado = Σ total de TODAS as facturas do tenant (qualquer estado);
 *      totalPago = Σ total das PAGA; totalPendente = Σ total das EMITIDA; vencidas = n.º VENCIDA.
 *   CP `kpisContasPagar`: total; vencidas = o MESMO conjunto que `listar({ vencidas: true })`;
 *      liquidadas = n.º PAGA; valorEmDivida = Σ valorRestante de ABERTA/PARCIALMENTE_PAGA/VENCIDA.
 *   PC `kpisPedidos`: contagem por estado + Σ valorTotal.
 *   CO `contarCotacoesPorStatus`: contagem por estado.
 *   FO `kpisFornecedores`: só não arquivados (deletedAt nulo); ativos, preferenciais, Σ totalCompras.
 *   SE `kpisServicos`: total, ativos, disponíveis, Σ totalVendas.
 *   AG `contarAgendamentosPorStatus`: contagem por estado.
 *   CT `kpisContratos(30)`: aExpirar = ATIVO com dataFim ≤ agora + 30 dias (o predicado de
 *      `contratosAExpirar`), PAUSADO nunca, a 60 dias nunca.
 * Em todos: um segundo tenant com dados próprios que nunca entram nos números do primeiro.
 * Dinheiro compara-se como texto com 2 casas (Decimal), nunca como float.
 *
 * Requer: Docker em execução + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => null) }));

const DIA = 86_400_000;
const N_FATURAS_A = 1100;
const N_FATURAS_B = 57;
const ESTADOS_FATURA = ['RASCUNHO', 'EMITIDA', 'PAGA', 'VENCIDA', 'PARCIALMENTE_PAGA', 'CANCELADA'] as const;

/** Cêntimos → texto com 2 casas («1234.05»). */
function mt(c: number): string {
  return `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;
}

/** Texto canónico de um Decimal/número/texto monetário com 2 casas, sem passar por float. */
function txt(v: unknown): string {
  if (v === null || v === undefined) return '0.00';
  const s = typeof v === 'object' && v !== null && 'toFixed' in v ? (v as { toFixed: (n: number) => string }).toFixed(2) : String(v);
  const [i, d = ''] = s.split('.');
  return `${i}.${(d + '00').slice(0, 2)}`;
}

describe.skipIf(skip)('#705 — KPIs por agregação batem com SQL (DB efémera)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let fat: typeof import('@/server/services/financas/faturacao.service');
  let compras: any;
  let contasPagar: any;
  let fornecedores: any;
  let servicos: any;

  const sufixo = Date.now();
  const A = { tenantId: `tenant-kpi705-a-${sufixo}`, userId: `user-kpi705-a-${sufixo}` };
  const B = { tenantId: `tenant-kpi705-b-${sufixo}`, userId: `user-kpi705-b-${sufixo}` };
  const fornecedorDe: Record<string, string> = {};

  const em = (ctx: typeof A, fn: () => Promise<any>): Promise<any> => runCtx(ctx, fn);

  async function q(sql: string, ...params: unknown[]): Promise<any[]> {
    return db.$queryRawUnsafe(sql, ...params);
  }

  async function semearFaturas(ctx: typeof A, n: number, semente: number) {
    const serie = await db.serieDocumento.findFirst({ where: { tenantId: ctx.tenantId, tipo: 'FATURA' } });
    expect(serie, 'o bootstrap não criou a série FATURA').toBeTruthy();
    const linhas = Array.from({ length: n }, (_, i) => {
      const totalC = 100 + ((i + 1) * 7919 * semente) % 2_500_000; // 1,00 a ~25 000,00 MT, com cêntimos
      const subC = Math.round(totalC / 1.16);
      // Distribuição desigual pelos estados (não é i % 6), para que nenhuma soma coincida por simetria.
      const estado = ESTADOS_FATURA[(i + Math.floor(i / 7) + Math.floor(i / 50) + semente) % ESTADOS_FATURA.length];
      return {
        tenantId: ctx.tenantId,
        serieDocumentoId: serie.id,
        numero: `KPI705/${semente}/${String(i).padStart(6, '0')}`,
        clienteId: `cli-${semente}`,
        subtotal: mt(subC),
        baseIva: mt(subC),
        ivaTotal: mt(totalC - subC),
        total: mt(totalC),
        totalPago: estado === 'PAGA' ? mt(totalC) : '0',
        status: estado,
        dataEmissao: new Date(Date.now() - (i % 400) * DIA),
        dataVencimento: new Date(Date.now() + ((i % 60) - 30) * DIA),
        emitidoPorId: ctx.userId,
      };
    });
    await db.fatura.createMany({ data: linhas });
  }

  async function semearCompras(ctx: typeof A, k: number) {
    // Fornecedores: 1 arquivado (ATIVO, PREFERENCIAL, com compras) que nunca pode contar.
    const forn = [
      { status: 'ATIVO', classificacao: 'PREFERENCIAL', totalCompras: mt(1_234_567 * k) },
      { status: 'ATIVO', classificacao: 'REGULAR', totalCompras: mt(99_901 * k) },
      { status: 'INATIVO', classificacao: 'PREFERENCIAL', totalCompras: mt(5_005 * k) },
      { status: 'SUSPENSO', classificacao: 'NOVO', totalCompras: '0' },
      ...(k === 1 ? [{ status: 'ATIVO', classificacao: 'REGULAR', totalCompras: mt(777_777) }] : []),
      { status: 'ATIVO', classificacao: 'PREFERENCIAL', totalCompras: mt(9_999_999), deletedAt: new Date() },
    ];
    for (const [i, f] of forn.entries()) {
      const criado = await db.fornecedor.create({
        data: {
          tenantId: ctx.tenantId,
          codigo: `FOR-${k}-${i}`,
          nome: `Fornecedor ${k}-${i}`,
          tipo: 'PESSOA_JURIDICA',
          nuit: `4${String(k).padStart(2, '0')}0000${String(i).padStart(2, '0')}`,
          email: `f${k}-${i}-${sufixo}@test.mz`,
          ...f,
        },
      });
      if (i === 0) fornecedorDe[ctx.tenantId] = criado.id;
    }
    const fornecedorId = fornecedorDe[ctx.tenantId];

    // Pedidos de compra em vários estados.
    const estadosPedido = ['RASCUNHO', 'ENVIADO', 'ENVIADO', 'CONFIRMADO', 'EM_TRANSITO', 'RECEBIDO_PARCIAL',
      'RECEBIDO_TOTAL', 'RECEBIDO_TOTAL', 'FECHADO_EM_FALTA', 'CANCELADO'];
    await db.pedidoCompra.createMany({
      data: estadosPedido.slice(0, estadosPedido.length - (k === 1 ? 0 : 3)).map((status, i) => ({
        tenantId: ctx.tenantId,
        numero: `PC705-${k}-${i}`,
        data: new Date(),
        fornecedorId,
        status,
        valorSubtotal: mt(10_000 * (i + 1) * k + 37),
        valorTotal: mt(11_600 * (i + 1) * k + 43),
        condicoesPagamento: '30 dias',
        prazoEntregaDias: 10,
        dataEntregaPrevista: new Date(Date.now() + 10 * DIA),
        enderecoEntrega: 'Maputo',
      })),
    });

    // Cotações.
    const estadosCotacao = ['RASCUNHO', 'ENVIADA', 'ENVIADA', 'ENVIADA', 'RESPONDIDA', 'ADJUDICADA', 'VENCIDA', 'CANCELADA'];
    await db.cotacao.createMany({
      data: estadosCotacao.slice(k === 1 ? 0 : 2).map((status, i) => ({
        tenantId: ctx.tenantId,
        numero: `COT705-${k}-${i}`,
        data: new Date(),
        dataValidade: new Date(Date.now() + 15 * DIA),
        status,
      })),
    });

    // Contas a pagar — vencidas derivadas pelo dia (datas longe de qualquer fronteira de dia).
    const cps: Array<{ status: string; venc: number; restante: number }> = [
      { status: 'ABERTA', venc: -10, restante: 150_050 }, // vencida (derivada)
      { status: 'ABERTA', venc: +10, restante: 20_001 }, // no prazo
      { status: 'PARCIALMENTE_PAGA', venc: -4, restante: 3_333 }, // vencida
      { status: 'PARCIALMENTE_PAGA', venc: +4, restante: 4_444 }, // no prazo
      { status: 'VENCIDA', venc: -20, restante: 98_765 }, // vencida marcada
      { status: 'PAGA', venc: -10, restante: 0 }, // nunca vencida
      { status: 'PAGA', venc: +10, restante: 0 },
      { status: 'CANCELADA', venc: -10, restante: 55_500 }, // nunca vencida, nunca em dívida
    ];
    await db.contaPagar.createMany({
      data: cps.slice(0, k === 1 ? cps.length : 5).map((c, i) => ({
        tenantId: ctx.tenantId,
        numero: `CP705-${k}-${i}`,
        fornecedorId,
        descricao: `Conta ${i}`,
        valorOriginal: mt(c.restante * k + 100_000),
        valorPago: mt(100_000),
        valorRestante: mt(c.restante * k),
        dataEmissao: new Date(Date.now() - 40 * DIA),
        dataVencimento: new Date(Date.now() + c.venc * DIA),
        status: c.status,
      })),
    });
  }

  async function semearServicos(ctx: typeof A, k: number) {
    const srv = [
      { ativo: true, disponivel: true, totalVendas: 12 * k },
      { ativo: true, disponivel: false, totalVendas: 7 },
      { ativo: false, disponivel: true, totalVendas: 3 * k },
      { ativo: false, disponivel: false, totalVendas: 0 },
      ...(k === 1 ? [{ ativo: true, disponivel: true, totalVendas: 101 }] : []),
    ];
    const criados = [];
    for (const [i, s] of srv.entries()) {
      criados.push(
        await db.servico.create({
          data: { tenantId: ctx.tenantId, codigo: `SRV705-${k}-${i}`, nome: `Serviço ${i}`, preco: '1000', duracaoEstimada: 60, ...s },
        }),
      );
    }
    const base = {
      tenantId: ctx.tenantId, servicoId: criados[0].id, clienteId: 'cli', clienteNome: 'Cliente',
      clienteEmail: 'c@test.mz', clienteTelefone: '840000000', dataAgendamento: new Date(), horaInicio: '09:00',
      horaFim: '10:00', duracaoEstimada: 60, local: 'Escritório', endereco: 'Av. 24 de Julho', cidade: 'Maputo',
      provincia: 'Maputo', precoServico: '1000', total: '1160',
    };
    const estadosAg = ['PENDENTE', 'PENDENTE', 'PENDENTE', 'CONFIRMADO', 'EM_ANDAMENTO', 'CONCLUIDO', 'CONCLUIDO',
      'CANCELADO', 'NAO_COMPARECEU'];
    await db.agendamentoServico.createMany({
      data: estadosAg.slice(k === 1 ? 0 : 3).map((status, i) => ({ ...base, codigo: `AG705-${k}-${i}`, status })),
    });

    const contratos: Array<{ status: string; fim: number }> = [
      { status: 'ATIVO', fim: +10 }, // a expirar
      { status: 'ATIVO', fim: +60 }, // fora da janela de 30 dias
      { status: 'PAUSADO', fim: +10 }, // não ATIVO → nunca «a expirar»
      { status: 'ATIVO', fim: -5 }, // já passou a data e continua ATIVO → entra (predicado de contratosAExpirar)
      { status: 'ENCERRADO', fim: -100 },
      { status: 'CANCELADO', fim: +5 },
    ];
    await db.contratoServico.createMany({
      data: contratos.slice(0, k === 1 ? contratos.length : 3).map((c, i) => ({
        tenantId: ctx.tenantId, codigo: `CT705-${k}-${i}`, clienteId: 'cli', clienteNome: 'Cliente',
        dataInicio: new Date(Date.now() - 300 * DIA), dataFim: new Date(Date.now() + c.fim * DIA),
        valorMensal: '5000', status: c.status,
      })),
    });
  }

  beforeAll(async () => {
    ({ prismaBase: db } = (await import('@/server/db/client')) as any);
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    fat = await import('@/server/services/financas/faturacao.service');
    ({ comprasService: compras } = (await import('@/server/services/compras/compras.service')) as any);
    ({ contaPagarService: contasPagar } = (await import('@/server/services/compras/conta-pagar.service')) as any);
    ({ fornecedorService: fornecedores } = (await import('@/server/services/compras/fornecedor.service')) as any);
    ({ servicoService: servicos } = (await import('@/server/services/compras/servico.service')) as any);
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    for (const [ctx, slug] of [[A, `kpi705-a-${sufixo}`], [B, `kpi705-b-${sufixo}`]] as const) {
      await db.tenant.create({ data: { id: ctx.tenantId, nome: `Tenant ${slug}`, slug, nuit: await nuitUnico(db) } });
      await db.user.create({
        data: { id: ctx.userId, tenantId: ctx.tenantId, email: `${ctx.userId}@test.mz`, nome: 'Gestor', keycloakSub: `kc-${ctx.userId}` },
      });
      await db.$transaction((tx: any) => bootstrapContabilidade(tx, ctx.tenantId), { timeout: 60_000 });
    }
    await semearFaturas(A, N_FATURAS_A, 1);
    await semearFaturas(B, N_FATURAS_B, 3);
    await semearCompras(A, 1);
    await semearCompras(B, 2);
    await semearServicos(A, 1);
    await semearServicos(B, 2);
  }, 240_000);

  // ───────────────────────────────────────────────────────────────────────────
  // Facturas — mais de 1000
  // ───────────────────────────────────────────────────────────────────────────

  describe('kpisFaturas', () => {
    async function esperadoSql(tenantId: string) {
      const grupos = await q(
        `SELECT status::text AS status, COUNT(*)::int AS n, SUM(total)::text AS soma
           FROM "Fatura" WHERE "tenantId" = $1 GROUP BY status`,
        tenantId,
      );
      const [tudo] = await q(
        `SELECT COUNT(*)::int AS n, COALESCE(SUM(total), 0)::text AS soma FROM "Fatura" WHERE "tenantId" = $1`,
        tenantId,
      );
      const por = (s: string) => grupos.find((g) => g.status === s);
      return {
        n: tudo.n as number,
        estados: grupos.length,
        totalFaturado: txt(tudo.soma),
        totalPago: txt(por('PAGA')?.soma),
        totalPendente: txt(por('EMITIDA')?.soma),
        vencidas: (por('VENCIDA')?.n ?? 0) as number,
      };
    }

    it('o tenant A tem mais de 1000 facturas, em todos os estados', async () => {
      const e = await esperadoSql(A.tenantId);
      expect(e.n).toBe(N_FATURAS_A);
      expect(e.n).toBeGreaterThan(1000);
      expect(e.estados).toBe(ESTADOS_FATURA.length);
    });

    it('tenant A: os quatro KPIs batem com SUM/COUNT em SQL (Decimal, ao cêntimo)', async () => {
      const k = await em(A, () => fat.kpisFaturas(A));
      const e = await esperadoSql(A.tenantId);
      expect({
        totalFaturado: txt(k.totalFaturado),
        totalPago: txt(k.totalPago),
        totalPendente: txt(k.totalPendente),
        vencidas: k.vencidas,
      }).toEqual({
        totalFaturado: e.totalFaturado,
        totalPago: e.totalPago,
        totalPendente: e.totalPendente,
        vencidas: e.vencidas,
      });
    });

    it('tenant A: o total acima do tecto não é o das primeiras 1000 (o defeito do take: 1000)', async () => {
      const k = await em(A, () => fat.kpisFaturas(A));
      const [primeiras] = await q(
        `SELECT SUM(total)::text AS soma FROM (SELECT total FROM "Fatura" WHERE "tenantId" = $1
           ORDER BY "dataEmissao" DESC, id LIMIT 1000) t`,
        A.tenantId,
      );
      expect(txt(k.totalFaturado)).not.toBe(txt(primeiras.soma));
    });

    it('tenant B: isolado — só as suas facturas', async () => {
      const k = await em(B, () => fat.kpisFaturas(B));
      const e = await esperadoSql(B.tenantId);
      expect(e.n).toBe(N_FATURAS_B);
      expect({
        totalFaturado: txt(k.totalFaturado),
        totalPago: txt(k.totalPago),
        totalPendente: txt(k.totalPendente),
        vencidas: k.vencidas,
      }).toEqual({
        totalFaturado: e.totalFaturado,
        totalPago: e.totalPago,
        totalPendente: e.totalPendente,
        vencidas: e.vencidas,
      });
    });

    it('o KPI usa `total`, não `subtotal` (os dois diferem nos dados)', async () => {
      const [s] = await q(
        `SELECT SUM(subtotal)::text AS sub, SUM(total)::text AS tot FROM "Fatura" WHERE "tenantId" = $1`,
        A.tenantId,
      );
      expect(txt(s.sub)).not.toBe(txt(s.tot));
      const k = await em(A, () => fat.kpisFaturas(A));
      expect(txt(k.totalFaturado)).toBe(txt(s.tot));
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Contas a pagar
  // ───────────────────────────────────────────────────────────────────────────

  describe('kpisContasPagar', () => {
    const PREDICADO_VENCIDA = `status::text IN ('ABERTA','PARCIALMENTE_PAGA','VENCIDA')
      AND "dataVencimento" < ((date_trunc('day', now() AT TIME ZONE 'Africa/Maputo') AT TIME ZONE 'Africa/Maputo') AT TIME ZONE 'UTC')`;

    for (const [rotulo, ctx, esperadoVencidas] of [['A', A, 3], ['B', B, 3]] as const) {
      it(`tenant ${rotulo}: total, vencidas (= listar({vencidas:true}) = SQL), liquidadas, valor em dívida`, async () => {
        const k = await em(ctx, () => contasPagar.kpisContasPagar(ctx));
        const [e] = await q(
          `SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE ${PREDICADO_VENCIDA})::int AS vencidas,
                  COUNT(*) FILTER (WHERE status = 'PAGA')::int AS liquidadas,
                  COALESCE(SUM("valorRestante") FILTER (WHERE status::text IN ('ABERTA','PARCIALMENTE_PAGA','VENCIDA')), 0)::text AS divida
             FROM "ContaPagar" WHERE "tenantId" = $1`,
          ctx.tenantId,
        );
        const lista = await em(ctx, () => contasPagar.listar({ vencidas: true, take: 100 }, ctx));
        expect(e.vencidas).toBe(esperadoVencidas);
        expect(lista.items).toHaveLength(esperadoVencidas);
        expect(k.vencidas).toBe(lista.items.length);
        expect({ total: k.total, vencidas: k.vencidas, liquidadas: k.liquidadas, divida: txt(k.valorEmDivida) }).toEqual({
          total: e.total,
          vencidas: e.vencidas,
          liquidadas: e.liquidadas,
          divida: txt(e.divida),
        });
      });
    }
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Pedidos e cotações
  // ───────────────────────────────────────────────────────────────────────────

  async function contagemSql(tabela: string, tenantId: string, somar?: string) {
    const linhas = await q(
      `SELECT status::text AS status, COUNT(*)::int AS n${somar ? `, SUM("${somar}")::text AS soma` : ''}
         FROM "${tabela}" WHERE "tenantId" = $1 GROUP BY status`,
      tenantId,
    );
    const porStatus: Record<string, number> = {};
    let total = 0;
    for (const l of linhas) {
      porStatus[l.status] = l.n;
      total += l.n;
    }
    const [s] = somar
      ? await q(`SELECT COALESCE(SUM("${somar}"), 0)::text AS soma FROM "${tabela}" WHERE "tenantId" = $1`, tenantId)
      : [{ soma: null }];
    return { total, porStatus, soma: s.soma };
  }

  describe('kpisPedidos', () => {
    for (const [rotulo, ctx] of [['A', A], ['B', B]] as const) {
      it(`tenant ${rotulo}: contagem por estado e Σ valorTotal batem com SQL`, async () => {
        const k = await em(ctx, () => compras.kpisPedidos(ctx));
        const e = await contagemSql('PedidoCompra', ctx.tenantId, 'valorTotal');
        expect(e.total).toBeGreaterThan(0);
        expect({ total: k.total, porStatus: k.porStatus, valorTotal: txt(k.valorTotal) }).toEqual({
          total: e.total,
          porStatus: e.porStatus,
          valorTotal: txt(e.soma),
        });
      });
    }
  });

  describe('contarCotacoesPorStatus', () => {
    for (const [rotulo, ctx] of [['A', A], ['B', B]] as const) {
      it(`tenant ${rotulo}: contagem por estado bate com SQL`, async () => {
        const k = await em(ctx, () => compras.contarCotacoesPorStatus(ctx));
        const e = await contagemSql('Cotacao', ctx.tenantId);
        expect(e.total).toBeGreaterThan(0);
        expect(k).toEqual({ total: e.total, porStatus: e.porStatus });
      });
    }
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Fornecedores (soft delete)
  // ───────────────────────────────────────────────────────────────────────────

  describe('kpisFornecedores', () => {
    for (const [rotulo, ctx, esperado] of [
      ['A', A, { total: 5, ativos: 3, preferenciais: 2 }],
      ['B', B, { total: 4, ativos: 2, preferenciais: 2 }],
    ] as const) {
      it(`tenant ${rotulo}: o arquivado não conta; batem com SQL`, async () => {
        const k = await em(ctx, () => fornecedores.kpisFornecedores(ctx));
        const [e] = await q(
          `SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE status = 'ATIVO')::int AS ativos,
                  COUNT(*) FILTER (WHERE classificacao = 'PREFERENCIAL')::int AS preferenciais,
                  COALESCE(SUM("totalCompras"), 0)::text AS compras
             FROM "Fornecedor" WHERE "tenantId" = $1 AND "deletedAt" IS NULL`,
          ctx.tenantId,
        );
        expect({ total: e.total, ativos: e.ativos, preferenciais: e.preferenciais }).toEqual(esperado);
        expect({ total: k.total, ativos: k.ativos, preferenciais: k.preferenciais, compras: txt(k.totalCompras) }).toEqual({
          total: e.total,
          ativos: e.ativos,
          preferenciais: e.preferenciais,
          compras: txt(e.compras),
        });
      });
    }
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Serviços, agendamentos, contratos
  // ───────────────────────────────────────────────────────────────────────────

  describe('kpisServicos', () => {
    for (const [rotulo, ctx] of [['A', A], ['B', B]] as const) {
      it(`tenant ${rotulo}: total, ativos, disponíveis e Σ totalVendas batem com SQL`, async () => {
        const k = await em(ctx, () => servicos.kpisServicos(ctx));
        const [e] = await q(
          `SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE ativo)::int AS ativos,
                  COUNT(*) FILTER (WHERE disponivel)::int AS disponiveis,
                  COALESCE(SUM("totalVendas"), 0)::int AS vendas
             FROM "Servico" WHERE "tenantId" = $1`,
          ctx.tenantId,
        );
        expect(e.total).toBeGreaterThan(0);
        expect(k).toEqual({ total: e.total, ativos: e.ativos, disponiveis: e.disponiveis, totalVendas: e.vendas });
      });
    }
  });

  describe('contarAgendamentosPorStatus', () => {
    for (const [rotulo, ctx] of [['A', A], ['B', B]] as const) {
      it(`tenant ${rotulo}: contagem por estado bate com SQL`, async () => {
        const k = await em(ctx, () => servicos.contarAgendamentosPorStatus(ctx));
        const e = await contagemSql('AgendamentoServico', ctx.tenantId);
        expect(e.total).toBeGreaterThan(0);
        expect(k).toEqual({ total: e.total, porStatus: e.porStatus });
      });
    }
  });

  describe('kpisContratos(30)', () => {
    for (const [rotulo, ctx, aExpirar] of [['A', A, 2], ['B', B, 1]] as const) {
      it(`tenant ${rotulo}: aExpirar só ATIVO até +30 dias (inclui já passados), = contratosAExpirar = SQL`, async () => {
        const k = await em(ctx, () => servicos.kpisContratos(30, ctx));
        const [e] = await q(
          `SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE status = 'ATIVO')::int AS ativos,
                  COUNT(*) FILTER (WHERE status = 'PAUSADO')::int AS pausados,
                  COUNT(*) FILTER (WHERE status = 'ATIVO'
                    AND "dataFim" <= (now() AT TIME ZONE 'UTC') + interval '30 days')::int AS "aExpirar"
             FROM "ContratoServico" WHERE "tenantId" = $1`,
          ctx.tenantId,
        );
        const lista = await em(ctx, () => servicos.contratosAExpirar(30, ctx));
        expect(e.aExpirar).toBe(aExpirar);
        expect(lista).toHaveLength(aExpirar);
        expect(k).toEqual({ total: e.total, ativos: e.ativos, pausados: e.pausados, aExpirar: e.aExpirar });
      });
    }
  });
});
