/**
 * Oráculo do #705 (critério b) — os KPIs das listagens calculam-se por agregação na base e batem
 * com SUM/COUNT em SQL directo, mesmo acima de 1000 registos (o tecto do antigo `take: 1000`).
 *
 * Escrito pelo VERIFICADOR distinto; quem escreve os serviços não o altera (BLOCKER).
 *
 * Contrato verificado (o que as páginas mostravam com `take: 1000`, agora sem tecto).
 * O #799 MUDOU as regras de F, PC e CT (a semântica do #705 era a herdada, e estava errada):
 *   F  `kpisFaturas` (#799): totalFaturado = Σ total das EMITIDA, PARCIALMENTE_PAGA, VENCIDA e PAGA
 *      (RASCUNHO e CANCELADA não estão faturadas); totalPago = Σ total das PAGA;
 *      totalPendente = Σ (total − totalPago) das EMITIDA, PARCIALMENTE_PAGA e VENCIDA (o valor em
 *      dívida, não o total); vencidas = n.º VENCIDA. Um caso por estado em «um estado de cada vez».
 *   CP `kpisContasPagar`: total; vencidas = o MESMO conjunto que `listar({ vencidas: true })`;
 *      liquidadas = n.º PAGA; valorEmDivida = Σ valorRestante de ABERTA/PARCIALMENTE_PAGA/VENCIDA.
 *   PC `kpisPedidos`: contagem por estado + Σ valorTotal + (#799) emAndamento = n.º em ENVIADO,
 *      CONFIRMADO, EM_TRANSITO e RECEBIDO_PARCIAL — a constante partilhada ESTADOS_PEDIDO_EM_ANDAMENTO.
 *   CO `contarCotacoesPorStatus`: contagem por estado.
 *   FO `kpisFornecedores`: só não arquivados (deletedAt nulo); ativos, preferenciais, Σ totalCompras.
 *   SE `kpisServicos`: total, ativos, disponíveis, Σ totalVendas.
 *   AG `contarAgendamentosPorStatus`: contagem por estado.
 *   CT `kpisContratos(30)` (#799): aExpirar = ATIVO com dataFim ANTES do fim do dia civil de Maputo
 *      de hoje + 30 (dataFim < início do dia de hoje em Maputo + 31 dias) — o predicado de
 *      `contratosAExpirar`. Os ATIVO já expirados entram de propósito (rótulo «A expirar ou
 *      expirados»); PAUSADO/ENCERRADO/CANCELADO nunca; o 1.º instante do dia 31 nunca.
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
  /** #799: tenant dos casos «um estado de cada vez» e da fronteira do dia de Maputo. */
  const C = { tenantId: `tenant-kpi705-c-${sufixo}`, userId: `user-kpi705-c-${sufixo}` };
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
        // #799: PARCIALMENTE_PAGA e parte das VENCIDA com pagamento parcial — o pendente é o que falta.
        totalPago:
          estado === 'PAGA'
            ? mt(totalC)
            : estado === 'PARCIALMENTE_PAGA' || (estado === 'VENCIDA' && i % 2 === 0)
              ? mt(Math.floor(totalC / 3))
              : '0',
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

    for (const [ctx, slug] of [[A, `kpi705-a-${sufixo}`], [B, `kpi705-b-${sufixo}`], [C, `kpi705-c-${sufixo}`]] as const) {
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
        `SELECT COUNT(*)::int AS n,
                COALESCE(SUM(total) FILTER (WHERE status::text IN ('EMITIDA','PARCIALMENTE_PAGA','VENCIDA','PAGA')), 0)::text AS faturado,
                COALESCE(SUM(total - "totalPago") FILTER (WHERE status::text IN ('EMITIDA','PARCIALMENTE_PAGA','VENCIDA')), 0)::text AS pendente
           FROM "Fatura" WHERE "tenantId" = $1`,
        tenantId,
      );
      const por = (s: string) => grupos.find((g) => g.status === s);
      return {
        n: tudo.n as number,
        estados: grupos.length,
        totalFaturado: txt(tudo.faturado),
        totalPago: txt(por('PAGA')?.soma),
        totalPendente: txt(tudo.pendente),
        vencidas: (por('VENCIDA')?.n ?? 0) as number,
      };
    }

    it('o tenant A tem mais de 1000 facturas, em todos os estados, com pagamentos parciais', async () => {
      const e = await esperadoSql(A.tenantId);
      expect(e.n).toBe(N_FATURAS_A);
      expect(e.n).toBeGreaterThan(1000);
      expect(e.estados).toBe(ESTADOS_FATURA.length);
      const [p] = await q(
        `SELECT COUNT(*) FILTER (WHERE status = 'PARCIALMENTE_PAGA' AND "totalPago" > 0)::int AS parciais,
                COUNT(*) FILTER (WHERE status = 'VENCIDA' AND "totalPago" > 0)::int AS vencidas_com_pago
           FROM "Fatura" WHERE "tenantId" = $1`,
        A.tenantId,
      );
      expect(p.parciais).toBeGreaterThan(0);
      expect(p.vencidas_com_pago).toBeGreaterThan(0);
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
        `SELECT SUM(subtotal)::text AS sub, SUM(total)::text AS tot FROM "Fatura"
          WHERE "tenantId" = $1 AND status::text IN ('EMITIDA','PARCIALMENTE_PAGA','VENCIDA','PAGA')`,
        A.tenantId,
      );
      expect(txt(s.sub)).not.toBe(txt(s.tot));
      const k = await em(A, () => fat.kpisFaturas(A));
      expect(txt(k.totalFaturado)).toBe(txt(s.tot));
    });

    // #799 — um estado de cada vez: o tenant C tem UMA factura (1 000,00 MT) cujo estado e
    // totalPago se mudam caso a caso; os números esperados estão escritos à mão.
    describe('#799 — um estado de cada vez (tenant C, uma factura de 1000,00)', () => {
      let faturaId: string;
      beforeAll(async () => {
        const serie = await db.serieDocumento.findFirst({ where: { tenantId: C.tenantId, tipo: 'FATURA' } });
        const f = await db.fatura.create({
          data: {
            tenantId: C.tenantId, serieDocumentoId: serie.id, numero: `KPI799/C/000001`, clienteId: 'cli-c',
            subtotal: '862.07', baseIva: '862.07', ivaTotal: '137.93', total: '1000.00', totalPago: '0',
            status: 'RASCUNHO', dataEmissao: new Date(), dataVencimento: new Date(Date.now() + 30 * DIA),
            emitidoPorId: C.userId,
          },
        });
        faturaId = f.id;
      });

      const casos: Array<{ status: (typeof ESTADOS_FATURA)[number]; pago: string; faturado: string; pendente: string; totalPago: string; vencidas: number }> = [
        { status: 'RASCUNHO', pago: '0', faturado: '0.00', pendente: '0.00', totalPago: '0.00', vencidas: 0 },
        { status: 'EMITIDA', pago: '0', faturado: '1000.00', pendente: '1000.00', totalPago: '0.00', vencidas: 0 },
        { status: 'PARCIALMENTE_PAGA', pago: '350.25', faturado: '1000.00', pendente: '649.75', totalPago: '0.00', vencidas: 0 },
        { status: 'VENCIDA', pago: '0', faturado: '1000.00', pendente: '1000.00', totalPago: '0.00', vencidas: 1 },
        { status: 'VENCIDA', pago: '400.00', faturado: '1000.00', pendente: '600.00', totalPago: '0.00', vencidas: 1 },
        { status: 'PAGA', pago: '1000.00', faturado: '1000.00', pendente: '0.00', totalPago: '1000.00', vencidas: 0 },
        { status: 'CANCELADA', pago: '0', faturado: '0.00', pendente: '0.00', totalPago: '0.00', vencidas: 0 },
      ];
      for (const c of casos) {
        it(`${c.status} (pago ${c.pago}): faturado ${c.faturado}, pendente ${c.pendente}`, async () => {
          await db.fatura.update({ where: { id: faturaId }, data: { status: c.status, totalPago: c.pago } });
          const k = await em(C, () => fat.kpisFaturas(C));
          expect({
            totalFaturado: txt(k.totalFaturado),
            totalPendente: txt(k.totalPendente),
            totalPago: txt(k.totalPago),
            vencidas: k.vencidas,
          }).toEqual({ totalFaturado: c.faturado, totalPendente: c.pendente, totalPago: c.totalPago, vencidas: c.vencidas });
        });
      }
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
        const [and] = await q(
          `SELECT COUNT(*)::int AS n FROM "PedidoCompra" WHERE "tenantId" = $1
              AND status::text IN ('ENVIADO','CONFIRMADO','EM_TRANSITO','RECEBIDO_PARCIAL')`,
          ctx.tenantId,
        );
        expect(and.n).toBe(5); // ENVIADO ×2, CONFIRMADO, EM_TRANSITO, RECEBIDO_PARCIAL (A e B)
        expect({ total: k.total, porStatus: k.porStatus, valorTotal: txt(k.valorTotal), emAndamento: k.emAndamento }).toEqual({
          total: e.total,
          porStatus: e.porStatus,
          valorTotal: txt(e.soma),
          emAndamento: and.n,
        });
      });
    }

    it('#799: ESTADOS_PEDIDO_EM_ANDAMENTO é a constante partilhada, com os quatro estados', async () => {
      const mod = (await import('@/server/services/compras/compras.service.interface')) as any;
      expect([...(mod.ESTADOS_PEDIDO_EM_ANDAMENTO ?? [])].sort()).toEqual(
        ['CONFIRMADO', 'EM_TRANSITO', 'ENVIADO', 'RECEBIDO_PARCIAL'],
      );
    });

    // #799 — um estado de cada vez: o tenant C tem UM pedido cujo estado se muda caso a caso.
    describe('#799 — emAndamento, um estado de cada vez (tenant C)', () => {
      let pedidoId: string;
      beforeAll(async () => {
        const forn = await db.fornecedor.create({
          data: {
            tenantId: C.tenantId, codigo: 'FOR-C-0', nome: 'Fornecedor C', tipo: 'PESSOA_JURIDICA',
            nuit: '499000001', email: `fc-${sufixo}@test.mz`, status: 'ATIVO', classificacao: 'REGULAR',
          },
        });
        const p = await db.pedidoCompra.create({
          data: {
            tenantId: C.tenantId, numero: 'PC799-C-0', data: new Date(), fornecedorId: forn.id, status: 'RASCUNHO',
            valorSubtotal: '100', valorTotal: '116', condicoesPagamento: '30 dias', prazoEntregaDias: 10,
            dataEntregaPrevista: new Date(Date.now() + 10 * DIA), enderecoEntrega: 'Maputo',
          },
        });
        pedidoId = p.id;
      });

      const casos: Array<[string, number]> = [
        ['RASCUNHO', 0],
        ['ENVIADO', 1],
        ['CONFIRMADO', 1],
        ['EM_TRANSITO', 1],
        ['RECEBIDO_PARCIAL', 1],
        ['RECEBIDO_TOTAL', 0],
        ['FECHADO_EM_FALTA', 0],
        ['CANCELADO', 0],
      ];
      for (const [status, esperado] of casos) {
        it(`${status} → emAndamento ${esperado}`, async () => {
          await db.pedidoCompra.update({ where: { id: pedidoId }, data: { status } });
          const k = await em(C, () => compras.kpisPedidos(C));
          expect(k.total).toBe(1);
          expect(k.emAndamento).toBe(esperado);
        });
      }
    });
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
      it(`tenant ${rotulo}: aExpirar só ATIVO até ao fim do dia +30 de Maputo (inclui já expirados), = contratosAExpirar = SQL`, async () => {
        const k = await em(ctx, () => servicos.kpisContratos(30, ctx));
        const [e] = await q(
          `SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE status = 'ATIVO')::int AS ativos,
                  COUNT(*) FILTER (WHERE status = 'PAUSADO')::int AS pausados,
                  COUNT(*) FILTER (WHERE status = 'ATIVO'
                    AND "dataFim" < (((date_trunc('day', now() AT TIME ZONE 'Africa/Maputo') + interval '31 days')
                                      AT TIME ZONE 'Africa/Maputo') AT TIME ZONE 'UTC'))::int AS "aExpirar"
             FROM "ContratoServico" WHERE "tenantId" = $1`,
          ctx.tenantId,
        );
        const lista = await em(ctx, () => servicos.contratosAExpirar(30, ctx));
        expect(e.aExpirar).toBe(aExpirar);
        expect(lista).toHaveLength(aExpirar);
        expect(k).toEqual({ total: e.total, ativos: e.ativos, pausados: e.pausados, aExpirar: e.aExpirar });
      });
    }

    // #799 — fronteira do dia civil de Maputo (UTC+2, sem hora de verão). O início do dia de hoje
    // em Maputo calcula-se aqui por Intl, independente do serviço.
    describe('#799 — fronteira do dia civil de Maputo (tenant C)', () => {
      const HORA = 3_600_000;
      let inicioHoje: number;
      const contratosC: Array<{ codigo: string; status: string; fim: () => number; entra: boolean }> = [
        { codigo: 'CT799-ULTIMO-DIA-23H', status: 'ATIVO', fim: () => inicioHoje + 30 * DIA + 23 * HORA, entra: true },
        { codigo: 'CT799-ULTIMO-MS', status: 'ATIVO', fim: () => inicioHoje + 31 * DIA - 1, entra: true },
        { codigo: 'CT799-DIA-SEGUINTE-0H', status: 'ATIVO', fim: () => inicioHoje + 31 * DIA, entra: false },
        { codigo: 'CT799-EXPIRADO', status: 'ATIVO', fim: () => inicioHoje - 5 * DIA, entra: true },
        { codigo: 'CT799-PAUSADO', status: 'PAUSADO', fim: () => inicioHoje + 10 * DIA, entra: false },
        { codigo: 'CT799-PAUSADO-EXPIRADO', status: 'PAUSADO', fim: () => inicioHoje - 5 * DIA, entra: false },
        { codigo: 'CT799-ENCERRADO', status: 'ENCERRADO', fim: () => inicioHoje + 10 * DIA, entra: false },
        { codigo: 'CT799-CANCELADO', status: 'CANCELADO', fim: () => inicioHoje + 10 * DIA, entra: false },
      ];

      beforeAll(async () => {
        const [a, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Maputo', year: 'numeric', month: '2-digit', day: '2-digit' })
          .format(new Date())
          .split('-')
          .map(Number);
        inicioHoje = Date.UTC(a, m - 1, d) - 2 * HORA; // 00:00 de Maputo = 22:00 UTC da véspera
        await db.contratoServico.createMany({
          data: contratosC.map((c) => ({
            tenantId: C.tenantId, codigo: c.codigo, clienteId: 'cli', clienteNome: 'Cliente',
            dataInicio: new Date(inicioHoje - 300 * DIA), dataFim: new Date(c.fim()), valorMensal: '5000', status: c.status,
          })),
        });
      });

      it('23:00 e 23:59:59.999 de Maputo do dia +30 entram; 00:00 do dia +31 não; ATIVO expirado entra; não-ATIVO nunca', async () => {
        const esperados = contratosC.filter((c) => c.entra).map((c) => c.codigo).sort();
        const lista = await em(C, () => servicos.contratosAExpirar(30, C));
        expect(lista.map((c: { codigo: string }) => c.codigo).sort()).toEqual(esperados);
        const k = await em(C, () => servicos.kpisContratos(30, C));
        expect(k.aExpirar).toBe(esperados.length);
        expect(k.aExpirar).toBe(3);
      });
    });
  });
});
