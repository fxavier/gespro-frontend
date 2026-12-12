/**
 * Oráculo #815 — ponta a ponta contra a base (Testcontainers), pelo caminho real do serviço:
 *
 *   1. Uma regra FIXA global (`vendedorId` null, «todos os vendedores») gravada na base é a base
 *      de quem não tem FIXA própria; a FIXA própria ganha-lhe seja qual for a prioridade.
 *   2. A meta mensal (`calcularComissao` com POR_META) e os KPI do mês (`dashboard`) contam desde
 *      as 00:00 de Maputo do dia 1 do mês civil de MAPUTO — não do mês do relógio do servidor.
 *
 * O servidor corre em UTC: o ficheiro fixa `TZ=UTC` enquanto corre (e repõe no fim), para que o
 * resultado não dependa do fuso da máquina que corre a suite. Só o `Date` é dobrado
 * (`toFake: ['Date']`); as comissões têm `createdAt` escrito à mão — só a data, nunca o valor.
 *
 * Meta padrão do serviço: 100 000 MT/mês (Σ valorBase do mês ÷ 100 000 × 100).
 *
 * Escrito pelo verificador; um agente de implementação que o altere é BLOCKER.
 *
 * Requer: Docker em execução + @testcontainers/postgresql
 * Degrada graciosamente: SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { Prisma } from '@prisma/client';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

describe.skipIf(skip)('#815 comissões: FIXA global e mês civil de Maputo — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let comissaoService: any;

  const tzAntes = process.env.TZ;
  const sufixo = Date.now();
  let seq = 0;
  const tenants: string[] = [];

  function novoMundo() {
    seq += 1;
    const tenantId = `tenant-comissao-815-${sufixo}-${seq}`;
    tenants.push(tenantId);
    return { ctx: { tenantId, userId: `cu815${sufixo}x${seq}` }, vendedor: `cvend815${sufixo}x${seq}` };
  }

  beforeAll(async () => {
    process.env.TZ = 'UTC';
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ comissaoService } = await import('@/server/services/comercial/comissao.service'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    if (tzAntes === undefined) delete process.env.TZ;
    else process.env.TZ = tzAntes;
    if (!db || !tenants.length) return;
    await db.comissao.deleteMany({ where: { tenantId: { in: tenants } } });
    await db.venda.deleteMany({ where: { tenantId: { in: tenants } } });
    await db.regraComissao.deleteMany({ where: { tenantId: { in: tenants } } });
  });

  async function regra(tenantId: string, dados: Record<string, unknown>) {
    return db.regraComissao.create({
      data: { tenantId, descricao: 'Regra #815', ativa: true, prioridade: 1, ...dados },
    });
  }

  /** Uma comissão PENDENTE do vendedor, com a venda que a FK exige, criada no instante dado. */
  async function comissaoEm(
    w: ReturnType<typeof novoMundo>,
    criadaEm: string,
    valorBase: string,
    valorComissao: string,
  ) {
    const venda = await db.venda.create({
      data: {
        tenantId: w.ctx.tenantId,
        numero: `T815-${w.ctx.tenantId}-${criadaEm}`,
        vendedorId: w.vendedor,
        subtotal: valorBase,
        total: valorBase,
      },
    });
    await db.comissao.create({
      data: {
        tenantId: w.ctx.tenantId,
        vendaId: venda.id,
        vendedorId: w.vendedor,
        percentualAplicado: '5',
        valorBase,
        valorComissao,
        regrasAplicadas: ['Comissão Base Padrão'],
        createdAt: new Date(criadaEm),
      },
    });
  }

  async function asHoras<R>(relogio: string, f: () => Promise<R>): Promise<R> {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(relogio));
    try {
      return await f();
    } finally {
      vi.useRealTimers();
    }
  }

  const calcular = (w: ReturnType<typeof novoMundo>, relogio: string, valor = '1000') =>
    asHoras(relogio, () =>
      runCtx(w.ctx, () => comissaoService.calcularComissao(w.vendedor, 'venda-815', valor, undefined, w.ctx)),
    );
  const dashboard = (w: ReturnType<typeof novoMundo>, relogio: string) =>
    asHoras(relogio, () => runCtx(w.ctx, () => comissaoService.dashboard(w.vendedor, w.ctx)));

  // -------------------------------------------------------------------------
  // 1. FIXA global
  // -------------------------------------------------------------------------

  it('FIXA global de 7 % na base, vendedor sem FIXA própria → 1000 dá 70', async () => {
    const w = novoMundo();
    await regra(w.ctx.tenantId, { nome: 'Global 7%', tipo: 'FIXA', vendedorId: null, percentualBase: new Prisma.Decimal(7) });
    const r = await calcular(w, '2026-06-15T10:00:00.000Z');
    expect(new Prisma.Decimal(r.percentualAplicado).equals(7)).toBe(true);
    expect(new Prisma.Decimal(r.valorComissao).toFixed(2)).toBe('70.00');
    expect(r.regrasAplicadas).toEqual(['Global 7%']);
  });

  it('a FIXA própria ganha à global, mesmo com a global à frente na prioridade', async () => {
    const w = novoMundo();
    await regra(w.ctx.tenantId, { nome: 'Global 7%', tipo: 'FIXA', vendedorId: null, percentualBase: new Prisma.Decimal(7), prioridade: 1 });
    await regra(w.ctx.tenantId, { nome: 'Própria 6%', tipo: 'FIXA', vendedorId: w.vendedor, percentualBase: new Prisma.Decimal(6), prioridade: 2 });
    const r = await calcular(w, '2026-06-15T10:00:00.000Z');
    expect(new Prisma.Decimal(r.valorComissao).toFixed(2)).toBe('60.00');
    expect(r.regrasAplicadas).toEqual(['Própria 6%']);
  });

  it('a FIXA de outro vendedor não é base; sem global → 5 %', async () => {
    const w = novoMundo();
    await regra(w.ctx.tenantId, { nome: 'Alheia 9%', tipo: 'FIXA', vendedorId: 'coutro815', percentualBase: new Prisma.Decimal(9) });
    const r = await calcular(w, '2026-06-15T10:00:00.000Z');
    expect(new Prisma.Decimal(r.valorComissao).toFixed(2)).toBe('50.00');
    expect(r.regrasAplicadas).toEqual(['Comissão Base Padrão']);
  });

  // -------------------------------------------------------------------------
  // 2. Mês civil de Maputo
  // -------------------------------------------------------------------------

  /** Bónus de 2 % a partir de 100 % da meta, para todos os vendedores. */
  const comBonusDeMeta = (tenantId: string) =>
    regra(tenantId, {
      nome: 'Bónus meta', tipo: 'POR_META', vendedorId: null,
      percentualBase: new Prisma.Decimal(0), percentualBonus: new Prisma.Decimal(2), metaPercentual: new Prisma.Decimal(100),
    });

  it('00h30 de Maputo de 01/04 (31/03 em UTC): a venda das 23h30 de Maputo de 31/03 já não conta para a meta de Abril', async () => {
    const w = novoMundo();
    await comBonusDeMeta(w.ctx.tenantId);
    // 23h30 de Maputo de 31/03 — Março nos dois fusos.
    await comissaoEm(w, '2026-03-31T21:30:00.000Z', '60000', '3000');
    // 00h15 de Maputo de 01/04 — Abril em Maputo, Março em UTC.
    await comissaoEm(w, '2026-03-31T22:15:00.000Z', '50000', '2500');

    const relogio = '2026-03-31T22:30:00.000Z';
    const r = await calcular(w, relogio);
    // Meta de Abril = 50 000 / 100 000 = 50 % → sem bónus. (Com o mês de UTC seriam 110 % e 7 %.)
    expect(r.regrasAplicadas).not.toContain('Bónus meta');
    expect(new Prisma.Decimal(r.percentualAplicado).equals(5)).toBe(true);

    const d = await dashboard(w, relogio);
    expect(d.percentualMeta).toBe(50);
    expect(new Prisma.Decimal(d.totalMes).toFixed(2)).toBe('2500.00');
    expect(d.numeroVendas).toBe(1);
  });

  it('23h30 de Maputo de 31/03: a venda das 00h30 de Maputo de 01/03 (28/02 em UTC) conta para a meta de Março', async () => {
    const w = novoMundo();
    await comBonusDeMeta(w.ctx.tenantId);
    // 23h30 de Maputo de 28/02 — Fevereiro nos dois fusos: não conta.
    await comissaoEm(w, '2026-02-28T21:30:00.000Z', '100000', '5000');
    // 00h30 de Maputo de 01/03 — Março em Maputo, Fevereiro em UTC: conta.
    await comissaoEm(w, '2026-02-28T22:30:00.000Z', '100000', '5000');

    const relogio = '2026-03-31T21:30:00.000Z';
    const r = await calcular(w, relogio);
    // Meta de Março = 100 % → bónus de 2 %: 7 % de 1000. (Com o mês de UTC seria 0 % e 5 %.)
    expect(r.regrasAplicadas).toContain('Bónus meta');
    expect(new Prisma.Decimal(r.percentualAplicado).equals(7)).toBe(true);
    expect(new Prisma.Decimal(r.valorComissao).toFixed(2)).toBe('70.00');

    const d = await dashboard(w, relogio);
    expect(d.percentualMeta).toBe(100);
    expect(new Prisma.Decimal(d.totalMes).toFixed(2)).toBe('5000.00');
    expect(d.numeroVendas).toBe(1);
  });

  it('00h00 de Maputo de 01/01/2027 (31/12 em UTC): o ano novo começa vazio', async () => {
    const w = novoMundo();
    await comBonusDeMeta(w.ctx.tenantId);
    // 21h59 UTC = 23h59 de Maputo de 31/12/2026.
    await comissaoEm(w, '2026-12-31T21:59:00.000Z', '100000', '5000');

    const d = await dashboard(w, '2026-12-31T22:00:00.000Z');
    expect(d.percentualMeta).toBe(0);
    expect(new Prisma.Decimal(d.totalMes).toFixed(2)).toBe('0.00');
    expect(d.numeroVendas).toBe(0);

    // Um minuto antes, ainda Dezembro: conta.
    const antes = await dashboard(w, '2026-12-31T21:59:30.000Z');
    expect(antes.percentualMeta).toBe(100);
    expect(antes.numeroVendas).toBe(1);
  });
});
