/**
 * Spec 26 / ADR-0051 §2–§6 — serviço de módulos por tenant (ORÁCULO do nó 1.4-v, escrito pelo
 * verificador; quem implementa `src/server/modulos/estado.ts`, `src/server/services/plataforma/
 * modulos.service.ts` e `cancelarOrdemProducao` não pode alterar este ficheiro — alterá-lo é BLOCKER).
 *
 * Contrato fixado pelo orquestrador (os módulos ainda não existem):
 *   estado.ts            lerEntradasEstado(tenantId) → { direito, desligados, jaUsados };
 *                        estadoDoTenant(tenantId) = estadoModulos(await lerEntradasEstado(tenantId)).
 *                        Direito: com Assinatura = módulos de PlanoModulo do plano dela; SEM Assinatura =
 *                        os 14 não-Núcleo (decisão humana, ADR-0051 §2 emendado — iteração 3 do 1.4-v).
 *   modulos.service.ts   listarModulosDoTenant(ctx) · desligarModulo(ctx, codigo, motivo?) ·
 *                        ligarModulo(ctx, codigo, motivo?) · marcarModuloUsado(tenantId, codigo) ·
 *                        PRE_CONDICOES_DESLIGAR { CAIXA, TESOURARIA, VENDAS_POS, PRODUCAO }.
 *   producao.actions.ts  cancelarOrdemProducao — `producao:anular`, só → CANCELADA, liberta reservas.
 *
 * Decisões do orquestrador (iteração 2 do 1.4-v), também contrato:
 *   - MODULO_COM_DEPENDENTES é avaliado ANTES das pré-condições e lista os dependentes TRANSITIVOS
 *     com estado ACTIVO, ordenados;
 *   - desligar já DESLIGADO e ligar já ACTIVO → sem erro e sem nova entrada de AuditLog; ligar NUCLEO
 *     → sem erro, sem efeito; código fora do catálogo → BusinessRuleError 'MODULO_DESCONHECIDO';
 *   - desligar um módulo sem direito é permitido (ligado=false), e o estado nunca é DESLIGADO;
 *   - o `motivo` está fora da Fase 1: nada se afirma sobre ele.
 *   - (iteração 3, decisão humana) tenant SEM Assinatura tem direito a TODOS os módulos não-Núcleo:
 *     todos ACTIVO, salvo os desligados.
 *
 * Estado-com-escritor: toda a transição de ligação passa pelo serviço real (desligar/ligar) e lê-se
 * pelo `estadoDoTenant`, nos dois sentidos. As ÚNICAS escritas directas são preparação de dados que
 * têm outro escritor em produção e estão fora deste nó:
 *   - `Plano` / `PlanoModulo` (direito pelo plano): escritor = administrador de plataforma
 *     (`plano-admin.service`). Apagar uma linha `PlanoModulo` aqui simula «o administrador retirou o
 *     módulo do plano» (ADR-0051 §6);
 *   - `Assinatura` (o plano do Tenant): escritor = registo/checkout/webhook;
 *   - uma linha com um código fora do catálogo, para provar que é ignorada (lixo, não estado).
 *
 * Fora de âmbito (fica para o 1.5-v, que é do pipeline): I10 — as acções de encerramento passam em
 * LEITURA do módulo e são recusadas na Leitura do Tenant (ADR-0032). Também fora: `configurarModulo`
 * (action) e `MODULO_*` no `createSafeAction`/`withApi`.
 *
 * Sessão (`@/lib/auth`) e `next/cache` são os únicos duplos — só para chamar `cancelarOrdemProducao`
 * pelo `createSafeAction` real. Tudo o resto é real: Postgres efémero, `bootstrapContabilidade`,
 * serviços de caixa, reconciliação, produção e o contrato de stock.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

const h = vi.hoisted(() => ({
  sessao: null as null | {
    user: { id: string; tenantId: string; permissions: string[]; acesso: 'aberto' | 'leitura' | 'fechado' };
  },
}));
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => h.sessao) }));
vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
  unstable_cache: (fn: unknown) => fn,
}));

type Ctx = { tenantId: string; userId: string };
type Codigo = import('@/lib/modulos').CodigoModulo;
type Estado = import('@/lib/modulos').EstadoModulo;
type Resultado = { ok: boolean; data?: unknown; error?: { code: string; message: string } };

const NAO_NUCLEO: Codigo[] = [
  'FATURACAO', 'INVENTARIO', 'ATIVOS', 'CAIXA', 'VENDAS_POS', 'COMPRAS', 'SERVICOS',
  'TESOURARIA', 'RH', 'PROJETOS', 'PRODUCAO', 'TRANSPORTE', 'TICKETS', 'ANALYTICS',
];

describe.skipIf(skip)('Spec 26 — modulos.service e estado do tenant (DB efémera, Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let MODULOS: (typeof import('@/lib/modulos'))['MODULOS'];
  let estadoModulos: (typeof import('@/lib/modulos'))['estadoModulos'];
  let est: typeof import('@/server/modulos/estado');
  let svc: typeof import('@/server/services/plataforma/modulos.service');
  let caixa: typeof import('@/server/services/financas/caixa.service');
  let recon: typeof import('@/server/services/reconciliacao/reconciliacao.service');
  let stock: typeof import('@/server/services/inventario/stock.service');
  let producao: typeof import('@/server/services/pessoas-projetos/producao.service');
  let accoesProducao: Record<string, (input: unknown) => Promise<Resultado>>;
  let bootstrapContabilidade: (tx: any, tenantId: string) => Promise<unknown>;

  const sufixo = Date.now();
  const s6 = String(sufixo).slice(-6);
  let seq = 0;

  /** Plano com todos os módulos não-Núcleo — o estado da Fase 1 (migração). */
  let PLENO: string;

  // ─── preparação: direito (escritor real = administrador de plataforma) ─────────────────────

  async function novoPlano(rotulo: string, modulos: readonly string[]): Promise<string> {
    seq += 1;
    const codigo = `M26_${rotulo}_${s6}${seq}`;
    await db.plano.create({
      data: {
        codigo,
        nome: `Plano ${rotulo} ${s6}`,
        descricao: `Plano de teste spec 26 ${rotulo}`,
        precoMensalUsd: '10.00',
        precoAnualUsd: '100.00',
        limiteUtilizadores: -1,
        limiteArmazens: -1,
        suporte: 'Email',
        funcionalidades: [],
        ordem: 90,
      },
    });
    if (modulos.length) {
      await db.planoModulo.createMany({ data: modulos.map((modulo) => ({ planoCodigo: codigo, modulo })) });
    }
    return codigo;
  }

  /** «O administrador retirou o módulo do plano» (ADR-0051 §6) — preparação do direito. */
  async function retirarDoPlano(plano: string, ...modulos: string[]) {
    await db.planoModulo.deleteMany({ where: { planoCodigo: plano, modulo: { in: modulos } } });
  }

  async function novoTenant(
    rotulo: string,
    opcoes: { plano?: string | null; bootstrap?: boolean } = {},
  ): Promise<Ctx> {
    seq += 1;
    const tenantId = `tenant-m26-${rotulo}-${sufixo}-${seq}`;
    const userId = `user-m26-${rotulo}-${sufixo}-${seq}`;
    await db.tenant.create({
      data: {
        id: tenantId,
        nome: `M26 ${rotulo} ${seq}`,
        slug: `m26-${rotulo}-${sufixo}-${seq}`.toLowerCase(),
        nuit: await nuitUnico(db),
      },
    });
    await db.user.create({
      data: {
        id: userId,
        tenantId,
        email: `m26-${rotulo}-${sufixo}-${seq}@test.mz`.toLowerCase(),
        nome: `Admin M26 ${rotulo}`,
        keycloakSub: `kc-m26-${rotulo}-${sufixo}-${seq}`,
      },
    });
    const plano = opcoes.plano === undefined ? PLENO : opcoes.plano;
    if (plano) {
      await db.assinatura.create({
        data: {
          tenantId,
          planoAssinatura: plano,
          estado: 'ATIVA',
          trialFim: new Date(Date.now() + 14 * 86_400_000),
        },
      });
    }
    if (opcoes.bootstrap) {
      await db.$transaction((tx: any) => bootstrapContabilidade(tx, tenantId), { timeout: 60_000 });
    }
    return { tenantId, userId };
  }

  // ─── chamadas ao serviço real ──────────────────────────────────────────────────────────────

  const desligar = (ctx: Ctx, codigo: string, motivo?: string) =>
    runCtx(ctx, () => svc.desligarModulo(ctx, codigo as Codigo, motivo));
  const ligar = (ctx: Ctx, codigo: string, motivo?: string) =>
    runCtx(ctx, () => svc.ligarModulo(ctx, codigo as Codigo, motivo));
  const marcar = (ctx: Ctx, codigo: string) => svc.marcarModuloUsado(ctx.tenantId, codigo as Codigo);
  const estados = (ctx: Ctx): Promise<Record<Codigo, Estado>> => est.estadoDoTenant(ctx.tenantId);

  /** Código da rejeição (BusinessRuleError/AppError) — `undefined` se resolveu. */
  async function recusa(p: Promise<unknown>): Promise<{ code?: string; details?: any }> {
    try {
      await p;
      return {};
    } catch (e) {
      return { code: (e as { code?: string }).code, details: (e as { details?: unknown }).details };
    }
  }

  const linha = (ctx: Ctx, modulo: string) =>
    db.moduloTenant.findFirst({ where: { tenantId: ctx.tenantId, modulo } });
  const linhas = (ctx: Ctx) =>
    db.moduloTenant.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { modulo: 'asc' } });

  /** Fecho transitivo das dependências de m (inclui m), sem o NUCLEO — calculado AQUI do catálogo. */
  function fecho(m: Codigo): Set<Codigo> {
    const r = new Set<Codigo>();
    const visitar = (x: Codigo) => {
      if (r.has(x) || MODULOS[x].nucleo) return;
      r.add(x);
      for (const d of MODULOS[x].dependeDe) visitar(d);
    };
    visitar(m);
    return r;
  }

  /** Dependentes directos de m no catálogo. */
  const dependentesDe = (m: Codigo) =>
    (Object.keys(MODULOS) as Codigo[]).filter((c) => MODULOS[c].dependeDe.includes(m)).sort();

  /** Dependentes transitivos de m no catálogo (decisão 7 do orquestrador), ordenados. */
  function dependentesTransitivosDe(m: Codigo): Codigo[] {
    const r = new Set<Codigo>();
    const visitar = (x: Codigo) => {
      for (const d of dependentesDe(x)) if (!r.has(d)) { r.add(d); visitar(d); }
    };
    visitar(m);
    return [...r].sort();
  }

  /** Retrato dos registos dos módulos com estado — para provar que desligar não mexe em nada. */
  async function retrato(tenantId: string) {
    const q = async (tabela: string, col: string | null) => {
      const sql = col
        ? `SELECT "${col}"::text AS k, count(*)::int AS n FROM "${tabela}" WHERE "tenantId" = $1 GROUP BY 1 ORDER BY 1`
        : `SELECT 'total' AS k, count(*)::int AS n FROM "${tabela}" WHERE "tenantId" = $1`;
      return db.$queryRawUnsafe(sql, tenantId);
    };
    return {
      sessaoCaixa: await q('SessaoCaixa', 'status'),
      movimentoCaixa: await q('MovimentoCaixa', null),
      reservaStock: await q('ReservaStock', 'status'),
      saldoStock: await db.$queryRawUnsafe(
        `SELECT coalesce(sum(saldo),0)::text AS s, coalesce(sum("saldoReservado"),0)::text AS r FROM "SaldoStock" WHERE "tenantId" = $1`,
        tenantId,
      ),
      ordemProducao: await q('OrdemProducao', 'status'),
      periodoReconciliacao: await q('PeriodoReconciliacao', 'estado'),
      lancamento: await q('Lancamento', null),
      fatura: await q('Fatura', null),
    };
  }

  /** Espera pelas linhas de AuditLog (a audit-extension escreve fora do caminho crítico). */
  async function auditoria(ctx: Ctx, minimo: number) {
    let r: any[] = [];
    for (let i = 0; i < 60; i++) {
      r = await db.auditLog.findMany({
        where: { tenantId: ctx.tenantId, entity: 'ModuloTenant' },
        orderBy: { createdAt: 'asc' },
      });
      if (r.length >= minimo) break;
      await new Promise((res) => setTimeout(res, 50));
    }
    return r;
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ MODULOS, estadoModulos } = await import('@/lib/modulos'));
    ({ bootstrapContabilidade } = (await import('@/server/provisioning/tenant-bootstrap')) as any);
    est = await import('@/server/modulos/estado');
    svc = await import('@/server/services/plataforma/modulos.service');
    caixa = await import('@/server/services/financas/caixa.service');
    recon = await import('@/server/services/reconciliacao/reconciliacao.service');
    stock = await import('@/server/services/inventario/stock.service');
    producao = await import('@/server/services/pessoas-projetos/producao.service');
    accoesProducao = (await import('@/server/actions/producao.actions')) as unknown as typeof accoesProducao;

    PLENO = await novoPlano('PLENO', NAO_NUCLEO);
  }, 120_000);

  afterAll(async () => {
    if (db) await db.$disconnect();
  });

  // ═══ estado.ts ══════════════════════════════════════════════════════════════════════════════

  describe('lerEntradasEstado / estadoDoTenant', () => {
    it('tenant novo, sem linhas ModuloTenant, num plano com tudo → todos ACTIVO', async () => {
      const ctx = await novoTenant('novo');
      expect(await linhas(ctx)).toHaveLength(0);

      const e = await est.lerEntradasEstado(ctx.tenantId);
      expect([...e.direito].sort()).toEqual([...NAO_NUCLEO].sort());
      expect([...e.desligados]).toEqual([]);
      expect([...e.jaUsados]).toEqual([]);

      const s = await estados(ctx);
      for (const c of Object.keys(MODULOS) as Codigo[]) expect(s[c], c).toBe('ACTIVO');
      expect(s).toEqual(estadoModulos(e));
    });

    it('sem Assinatura → direito a todos os não-Núcleo: todos ACTIVO (ADR-0051 §2 emendado)', async () => {
      const ctx = await novoTenant('sem-assinatura', { plano: null });
      const e = await est.lerEntradasEstado(ctx.tenantId);
      expect([...e.direito].sort()).toEqual([...NAO_NUCLEO].sort());
      expect([...e.direito]).not.toContain('NUCLEO');
      const s = await estados(ctx);
      for (const c of Object.keys(MODULOS) as Codigo[]) expect(s[c], c).toBe('ACTIVO');
      expect(s).toEqual(estadoModulos(e));
    });

    it('sem Assinatura, salvo os desligados: desligar → DESLIGADO (tem direito), religar → ACTIVO', async () => {
      const ctx = await novoTenant('sem-assinatura-desliga', { plano: null });
      await desligar(ctx, 'TICKETS');
      let s = await estados(ctx);
      expect(s.TICKETS).toBe('DESLIGADO');
      for (const c of Object.keys(MODULOS) as Codigo[]) if (c !== 'TICKETS') expect(s[c], c).toBe('ACTIVO');
      // Com direito, ligar não pode dar MODULO_SEM_DIREITO.
      await ligar(ctx, 'TICKETS');
      s = await estados(ctx);
      expect(s.TICKETS).toBe('ACTIVO');
    });

    it('o direito é o do plano da Assinatura do tenant, não o de outro plano', async () => {
      const so = await novoPlano('SO_RH', ['RH', 'TICKETS']);
      const ctx = await novoTenant('so-rh', { plano: so });
      const e = await est.lerEntradasEstado(ctx.tenantId);
      expect([...e.direito].sort()).toEqual(['RH', 'TICKETS']);
      const s = await estados(ctx);
      expect(s.RH).toBe('ACTIVO');
      expect(s.TICKETS).toBe('ACTIVO');
      expect(s.FATURACAO).toBe('INDISPONIVEL');
    });

    it('códigos na base fora do catálogo são ignorados (PlanoModulo e ModuloTenant)', async () => {
      const plano = await novoPlano('FANTASMA', [...NAO_NUCLEO, 'FANTASMA']);
      const ctx = await novoTenant('fantasma', { plano });
      // Lixo: linha com código que o catálogo não conhece (não há escritor que a produza).
      await db.moduloTenant.create({
        data: { tenantId: ctx.tenantId, modulo: 'FANTASMA', ligado: false, primeiraActivacaoEm: new Date() },
      });
      const e = await est.lerEntradasEstado(ctx.tenantId);
      expect([...e.direito]).not.toContain('FANTASMA');
      expect([...e.desligados]).not.toContain('FANTASMA');
      expect([...e.jaUsados]).not.toContain('FANTASMA');
      expect(Object.keys(await estados(ctx)).sort()).toEqual(Object.keys(MODULOS).sort());
    });
  });

  // ═══ listarModulosDoTenant ════════════════════════════════════════════════════════════════

  it('listarModulosDoTenant devolve os 15 módulos com nome, dependeDe do catálogo e o estado efectivo', async () => {
    const ctx = await novoTenant('listar');
    await desligar(ctx, 'TICKETS');
    const lista: any[] = await runCtx(ctx, () => svc.listarModulosDoTenant(ctx));
    const s = await estados(ctx);

    expect(lista).toHaveLength(15);
    expect(lista.map((x) => x.codigo).sort()).toEqual(Object.keys(MODULOS).sort());
    for (const x of lista) {
      const c = x.codigo as Codigo;
      expect(x.nome, c).toBe(MODULOS[c].nome);
      expect([...x.dependeDe], c).toEqual([...MODULOS[c].dependeDe]);
      expect(x.estado, c).toBe(s[c]);
    }
    expect(lista.find((x) => x.codigo === 'TICKETS').estado).toBe('DESLIGADO');
  });

  // ═══ desligar / ligar — transição nos dois sentidos ═══════════════════════════════════════

  describe('desligar e religar', () => {
    it('desligar → DESLIGADO; ligar → ACTIVO (pelo serviço, lido pelo estadoDoTenant)', async () => {
      const ctx = await novoTenant('ida-volta');
      expect((await estados(ctx)).TICKETS).toBe('ACTIVO');

      await desligar(ctx, 'TICKETS', 'não usamos suporte');
      expect((await estados(ctx)).TICKETS).toBe('DESLIGADO');
      const l = await linha(ctx, 'TICKETS');
      expect(l.ligado).toBe(false);
      expect(l.alteradoPorUserId).toBe(ctx.userId);
      expect(l.primeiraActivacaoEm, 'tenant novo: desligar cria a linha com primeiraActivacaoEm NULL').toBeNull();

      await ligar(ctx, 'TICKETS');
      expect((await estados(ctx)).TICKETS).toBe('ACTIVO');
      const l2 = await linha(ctx, 'TICKETS');
      expect(l2.ligado).toBe(true);
      expect(l2.primeiraActivacaoEm, 'ligar não conta como uso').toBeNull();
      expect(await db.moduloTenant.count({ where: { tenantId: ctx.tenantId, modulo: 'TICKETS' } })).toBe(1);
    });

    it('ligar/desligar nunca escrevem nem apagam primeiraActivacaoEm já preenchida', async () => {
      const ctx = await novoTenant('preserva-data');
      await marcar(ctx, 'TRANSPORTE');
      const d0 = (await linha(ctx, 'TRANSPORTE')).primeiraActivacaoEm as Date;
      expect(d0).toBeInstanceOf(Date);

      await desligar(ctx, 'TRANSPORTE');
      expect(((await linha(ctx, 'TRANSPORTE')).primeiraActivacaoEm as Date).getTime()).toBe(d0.getTime());
      await ligar(ctx, 'TRANSPORTE');
      expect(((await linha(ctx, 'TRANSPORTE')).primeiraActivacaoEm as Date).getTime()).toBe(d0.getTime());
    });

    it('desligar um módulo não cria linha para nenhum outro módulo nem os marca como usados', async () => {
      const ctx = await novoTenant('uma-linha');
      await desligar(ctx, 'ANALYTICS');
      const ls = await linhas(ctx);
      expect(ls.map((x: any) => x.modulo)).toEqual(['ANALYTICS']);
      expect((await est.lerEntradasEstado(ctx.tenantId)).jaUsados.size).toBe(0);
    });
  });

  // ═══ recusas ═════════════════════════════════════════════════════════════════════════════

  describe('recusas de desligar e ligar', () => {
    it('NUCLEO → MODULO_NUCLEO, sem linha nenhuma', async () => {
      const ctx = await novoTenant('nucleo');
      expect((await recusa(desligar(ctx, 'NUCLEO'))).code).toBe('MODULO_NUCLEO');
      expect(await linhas(ctx)).toHaveLength(0);
      expect((await estados(ctx)).NUCLEO).toBe('ACTIVO');
    });

    it('INVENTARIO com dependentes ACTIVO → MODULO_COM_DEPENDENTES com a lista; nada muda', async () => {
      const ctx = await novoTenant('dependentes');
      const esperados = ['ATIVOS', 'COMPRAS', 'PRODUCAO', 'VENDAS_POS'];
      expect(dependentesDe('INVENTARIO'), 'o catálogo diverge da tabela do ADR §1').toEqual(esperados);
      expect(dependentesTransitivosDe('INVENTARIO')).toEqual(esperados);

      const r = await recusa(desligar(ctx, 'INVENTARIO'));
      expect(r.code).toBe('MODULO_COM_DEPENDENTES');
      // Transitivos com estado ACTIVO, já ordenados (decisão 7) — sem .sort() do lado do teste.
      expect([...(r.details?.dependentes ?? [])]).toEqual(esperados);
      expect(await linhas(ctx)).toHaveLength(0);
      expect((await estados(ctx)).INVENTARIO).toBe('ACTIVO');

      // Só os que continuam ACTIVO contam.
      for (const d of ['ATIVOS', 'COMPRAS', 'PRODUCAO']) await desligar(ctx, d);
      const r2 = await recusa(desligar(ctx, 'INVENTARIO'));
      expect(r2.code).toBe('MODULO_COM_DEPENDENTES');
      expect([...(r2.details?.dependentes ?? [])]).toEqual(['VENDAS_POS']);

      await desligar(ctx, 'VENDAS_POS');
      await desligar(ctx, 'INVENTARIO');
      expect((await estados(ctx)).INVENTARIO).toBe('DESLIGADO');
    });

    it('CAIXA e FATURACAO com VENDAS_POS ACTIVO → MODULO_COM_DEPENDENTES [VENDAS_POS]', async () => {
      const ctx = await novoTenant('dep-caixa');
      for (const m of ['CAIXA', 'FATURACAO']) {
        const r = await recusa(desligar(ctx, m));
        expect(r.code, m).toBe('MODULO_COM_DEPENDENTES');
        expect([...(r.details?.dependentes ?? [])], m).toEqual(['VENDAS_POS']);
        expect(dependentesTransitivosDe(m as Codigo), m).toEqual(['VENDAS_POS']);
      }
    });

    it('código fora do catálogo → MODULO_DESCONHECIDO, ao ligar e ao desligar; nada escrito', async () => {
      const ctx = await novoTenant('desconhecido');
      expect((await recusa(desligar(ctx, 'FANTASMA'))).code).toBe('MODULO_DESCONHECIDO');
      expect((await recusa(ligar(ctx, 'FANTASMA'))).code).toBe('MODULO_DESCONHECIDO');
      expect(await linhas(ctx)).toHaveLength(0);
    });

    it('desligar um módulo sem direito é permitido: grava ligado=false e o estado nunca é DESLIGADO', async () => {
      const plano = await novoPlano('SEM_TICKETS_RH', NAO_NUCLEO);
      await retirarDoPlano(plano, 'TICKETS', 'RH');
      const ctx = await novoTenant('desligar-sem-direito', { plano });
      await marcar(ctx, 'RH'); // RH já usado → LEITURA; TICKETS nunca usado → INDISPONIVEL
      let s = await estados(ctx);
      expect(s.RH).toBe('LEITURA');
      expect(s.TICKETS).toBe('INDISPONIVEL');

      await desligar(ctx, 'TICKETS');
      await desligar(ctx, 'RH');
      expect((await linha(ctx, 'TICKETS')).ligado).toBe(false);
      expect((await linha(ctx, 'RH')).ligado).toBe(false);
      s = await estados(ctx);
      expect(s.TICKETS).toBe('INDISPONIVEL');
      expect(s.RH).toBe('LEITURA');
    });

    it('dependente sem direito (INDISPONIVEL) não impede desligar a dependência', async () => {
      const plano = await novoPlano('SEM_DEPENDENTES_INV', NAO_NUCLEO.filter((m) => !['ATIVOS', 'COMPRAS', 'PRODUCAO', 'VENDAS_POS'].includes(m)));
      const ctx = await novoTenant('dep-sem-direito', { plano });
      const s = await estados(ctx);
      for (const m of ['ATIVOS', 'COMPRAS', 'PRODUCAO', 'VENDAS_POS'] as Codigo[]) expect(s[m], m).toBe('INDISPONIVEL');
      await desligar(ctx, 'INVENTARIO');
      expect((await estados(ctx)).INVENTARIO).toBe('DESLIGADO');
    });

    it('ligar sem direito → MODULO_SEM_DIREITO; nada muda', async () => {
      // Preparação do direito: o administrador retirou PRODUCAO deste plano (escritor fora deste nó).
      const plano = await novoPlano('SEM_PRODUCAO', NAO_NUCLEO);
      await retirarDoPlano(plano, 'PRODUCAO');
      const ctx = await novoTenant('sem-direito', { plano });
      expect((await estados(ctx)).PRODUCAO).toBe('INDISPONIVEL');

      expect((await recusa(ligar(ctx, 'PRODUCAO'))).code).toBe('MODULO_SEM_DIREITO');
      expect((await estados(ctx)).PRODUCAO).toBe('INDISPONIVEL');
      const l = await linha(ctx, 'PRODUCAO');
      expect(l === null || l.primeiraActivacaoEm === null).toBe(true);
    });

    it('ligar com dependência não ACTIVO → MODULO_DEPENDENCIA_INACTIVA com details.dependencias', async () => {
      const ctx = await novoTenant('dep-inactiva');
      await desligar(ctx, 'VENDAS_POS');
      await desligar(ctx, 'CAIXA');

      const r = await recusa(ligar(ctx, 'VENDAS_POS'));
      expect(r.code).toBe('MODULO_DEPENDENCIA_INACTIVA');
      expect([...(r.details?.dependencias ?? [])]).toEqual(['CAIXA']);
      expect((await estados(ctx)).VENDAS_POS).toBe('DESLIGADO');

      await ligar(ctx, 'CAIXA');
      await ligar(ctx, 'VENDAS_POS');
      const s = await estados(ctx);
      expect(s.CAIXA).toBe('ACTIVO');
      expect(s.VENDAS_POS).toBe('ACTIVO');
    });

    it('dependência sem direito também é «não ACTIVO» ao ligar', async () => {
      const plano = await novoPlano('SEM_INVENTARIO', NAO_NUCLEO);
      await retirarDoPlano(plano, 'INVENTARIO');
      const ctx = await novoTenant('dep-sem-direito-ligar', { plano });
      const s = await estados(ctx);
      expect(s.ATIVOS).toBe('INDISPONIVEL');

      const r = await recusa(ligar(ctx, 'ATIVOS'));
      expect(r.code).toBe('MODULO_DEPENDENCIA_INACTIVA');
      expect([...(r.details?.dependencias ?? [])]).toEqual(['INVENTARIO']);
    });
  });

  // ═══ marcarModuloUsado — I9 ══════════════════════════════════════════════════════════════

  describe('marcarModuloUsado (I9: jaUsado(m) ⇒ jaUsado(d))', () => {
    it('VENDAS_POS marca VENDAS_POS, FATURACAO, INVENTARIO e CAIXA; não marca ATIVOS, COMPRAS nem NUCLEO', async () => {
      const ctx = await novoTenant('marca-pos');
      await marcar(ctx, 'VENDAS_POS');
      const ls = await linhas(ctx);
      const marcados = ls.filter((x: any) => x.primeiraActivacaoEm !== null).map((x: any) => x.modulo).sort();
      expect(marcados).toEqual(['CAIXA', 'FATURACAO', 'INVENTARIO', 'VENDAS_POS']);
      for (const x of ls) expect(x.ligado, `${x.modulo}: linhas criadas pela marcação nascem ligadas`).toBe(true);
      expect(ls.some((x: any) => x.modulo === 'NUCLEO')).toBe(false);
      const jaUsados = (await est.lerEntradasEstado(ctx.tenantId)).jaUsados;
      expect(jaUsados.has('ATIVOS')).toBe(false);
      expect(jaUsados.has('COMPRAS')).toBe(false);
      // Marcar não muda o estado efectivo de quem estava ACTIVO.
      for (const [c, e] of Object.entries(await estados(ctx))) expect(e, c).toBe('ACTIVO');
    });

    it('idempotente: segunda marcação não muda datas nem número de linhas', async () => {
      const ctx = await novoTenant('marca-idem');
      await marcar(ctx, 'VENDAS_POS');
      const antes = await linhas(ctx);
      await new Promise((res) => setTimeout(res, 20));
      await marcar(ctx, 'VENDAS_POS');
      await marcar(ctx, 'CAIXA');
      const depois = await linhas(ctx);
      expect(depois).toHaveLength(antes.length);
      for (let i = 0; i < antes.length; i++) {
        expect(depois[i].modulo).toBe(antes[i].modulo);
        expect((depois[i].primeiraActivacaoEm as Date).getTime(), antes[i].modulo).toBe(
          (antes[i].primeiraActivacaoEm as Date).getTime(),
        );
      }
    });

    it('não toca em linhas que já têm data, e não muda o «ligado» de linhas existentes', async () => {
      const ctx = await novoTenant('marca-existentes');
      await marcar(ctx, 'CAIXA');
      const dCaixa = (await linha(ctx, 'CAIXA')).primeiraActivacaoEm as Date;
      // FATURACAO desligada pelo ADMIN (primeiro tira-se o dependente VENDAS_POS).
      await desligar(ctx, 'VENDAS_POS');
      await desligar(ctx, 'FATURACAO');
      await new Promise((res) => setTimeout(res, 20));

      await marcar(ctx, 'VENDAS_POS');
      expect(((await linha(ctx, 'CAIXA')).primeiraActivacaoEm as Date).getTime()).toBe(dCaixa.getTime());
      const fat = await linha(ctx, 'FATURACAO');
      expect(fat.primeiraActivacaoEm).not.toBeNull();
      expect(fat.ligado, 'marcar não religa').toBe(false);
      const pos = await linha(ctx, 'VENDAS_POS');
      expect(pos.primeiraActivacaoEm).not.toBeNull();
      expect(pos.ligado).toBe(false);
      const s = await estados(ctx);
      expect(s.FATURACAO).toBe('DESLIGADO');
      expect(s.VENDAS_POS).toBe('DESLIGADO');
    });

    it('para cada módulo não-Núcleo, os marcados são exactamente o fecho das suas dependências', async () => {
      for (const m of NAO_NUCLEO) {
        const ctx = await novoTenant(`fecho-${m.toLowerCase()}`);
        await marcar(ctx, m);
        const jaUsados = (await est.lerEntradasEstado(ctx.tenantId)).jaUsados;
        expect([...jaUsados].sort(), m).toEqual([...fecho(m)].sort());
        // I9 sobre o resultado: jaUsado(x) ⇒ jaUsado(d) para toda a dependência não-Núcleo.
        for (const x of jaUsados as Set<Codigo>) {
          for (const d of MODULOS[x].dependeDe) if (!MODULOS[d].nucleo) expect(jaUsados.has(d), `${m}: ${x}→${d}`).toBe(true);
        }
      }
    });
  });

  // ═══ perda de direito (ADR-0051 §6, Req 6) ═══════════════════════════════════════════════

  describe('perda de direito', () => {
    it('LEITURA se já usado, INDISPONIVEL se nunca — nunca DESLIGADO; nada se apaga', async () => {
      const plano = await novoPlano('PERDA', NAO_NUCLEO);
      const ctx = await novoTenant('perda', { plano });
      await marcar(ctx, 'ATIVOS'); // marca ATIVOS e INVENTARIO
      await desligar(ctx, 'TRANSPORTE'); // desligado e nunca usado
      await desligar(ctx, 'RH');
      await marcar(ctx, 'RH'); // desligado e já usado (ex.: migração)
      const nLinhas = (await linhas(ctx)).length;

      await retirarDoPlano(plano, 'ATIVOS', 'TICKETS', 'TRANSPORTE', 'RH');
      let s = await estados(ctx);
      expect(s.ATIVOS).toBe('LEITURA');
      expect(s.TICKETS).toBe('INDISPONIVEL');
      expect(s.TRANSPORTE, 'desligado sem direito não é DESLIGADO').toBe('INDISPONIVEL');
      expect(s.RH, 'desligado, já usado, sem direito').toBe('LEITURA');

      // Perder uma dependência arrasta os dependentes.
      await retirarDoPlano(plano, 'INVENTARIO');
      s = await estados(ctx);
      expect(s.INVENTARIO).toBe('LEITURA');
      expect(s.COMPRAS).toBe('INDISPONIVEL');
      expect(s.PRODUCAO).toBe('INDISPONIVEL');
      expect(s.VENDAS_POS).toBe('INDISPONIVEL');
      for (const [c, e] of Object.entries(s)) expect(e, c).not.toBe('DESLIGADO');
      expect((await linhas(ctx)).length, 'perda de direito não apaga linhas').toBe(nLinhas);
    });

    it('mudança de plano da Assinatura: o módulo usado que sai do plano fica em LEITURA', async () => {
      const semProducao = await novoPlano('DESCE', NAO_NUCLEO);
      await retirarDoPlano(semProducao, 'PRODUCAO');
      const ctx = await novoTenant('desce');
      await marcar(ctx, 'PRODUCAO');
      expect((await estados(ctx)).PRODUCAO).toBe('ACTIVO');

      await db.assinatura.update({ where: { tenantId: ctx.tenantId }, data: { planoAssinatura: semProducao } });
      expect((await estados(ctx)).PRODUCAO).toBe('LEITURA');
    });
  });

  // ═══ auditoria (ADR-0051 §5) ════════════════════════════════════════════════════════════

  it('ligar e desligar gravam uma entrada de AuditLog cada, com autor; recusas não gravam', async () => {
    const ctx = await novoTenant('auditoria');
    await desligar(ctx, 'TICKETS');
    await ligar(ctx, 'TICKETS');

    const r = await auditoria(ctx, 2);
    expect(r).toHaveLength(2);
    for (const x of r) expect(x.userId).toBe(ctx.userId);
    const depois = r.map((x) => (x.data as any)?.after?.ligado).sort();
    expect(depois).toEqual([false, true]);
    for (const x of r) expect((x.data as any)?.after?.modulo).toBe('TICKETS');

    await recusa(desligar(ctx, 'NUCLEO'));
    await recusa(desligar(ctx, 'INVENTARIO'));
    await new Promise((res) => setTimeout(res, 400));
    expect(await db.auditLog.count({ where: { tenantId: ctx.tenantId, entity: 'ModuloTenant' } })).toBe(2);
  });

  it('idempotência: desligar já DESLIGADO, ligar já ACTIVO e ligar NUCLEO → sem erro e sem AuditLog novo', async () => {
    const ctx = await novoTenant('idempotencia');

    // ligar já ACTIVO (tenant novo, sem linha) e ligar NUCLEO: sem efeito nenhum.
    expect((await recusa(ligar(ctx, 'TICKETS'))).code).toBeUndefined();
    expect((await recusa(ligar(ctx, 'NUCLEO'))).code).toBeUndefined();
    await new Promise((res) => setTimeout(res, 400));
    expect(await db.auditLog.count({ where: { tenantId: ctx.tenantId, entity: 'ModuloTenant' } })).toBe(0);
    expect(await linhas(ctx), 'sem efeito: nenhuma linha criada').toHaveLength(0);
    let s = await estados(ctx);
    expect(s.TICKETS).toBe('ACTIVO');
    expect(s.NUCLEO).toBe('ACTIVO');

    // desligar duas vezes: uma só entrada.
    await desligar(ctx, 'TICKETS');
    expect(await auditoria(ctx, 1)).toHaveLength(1);
    const l1 = await linha(ctx, 'TICKETS');
    expect((await recusa(desligar(ctx, 'TICKETS'))).code).toBeUndefined();
    await new Promise((res) => setTimeout(res, 400));
    expect(await db.auditLog.count({ where: { tenantId: ctx.tenantId, entity: 'ModuloTenant' } })).toBe(1);
    expect((await estados(ctx)).TICKETS).toBe('DESLIGADO');
    expect((await linha(ctx, 'TICKETS')).updatedAt.getTime(), 'desligar repetido não reescreve a linha').toBe(l1.updatedAt.getTime());

    // ligar duas vezes: mais uma só entrada.
    await ligar(ctx, 'TICKETS');
    expect(await auditoria(ctx, 2)).toHaveLength(2);
    expect((await recusa(ligar(ctx, 'TICKETS'))).code).toBeUndefined();
    await new Promise((res) => setTimeout(res, 400));
    expect(await db.auditLog.count({ where: { tenantId: ctx.tenantId, entity: 'ModuloTenant' } })).toBe(2);
    s = await estados(ctx);
    expect(s.TICKETS).toBe('ACTIVO');
  });

  // ═══ isolamento entre tenants ═══════════════════════════════════════════════════════════

  it('desligar no tenant A não afecta o B, nem a linha do B com o mesmo módulo', async () => {
    const a = await novoTenant('iso-a');
    const b = await novoTenant('iso-b');
    await marcar(b, 'TRANSPORTE');
    const linhaB = await linha(b, 'TRANSPORTE');

    await desligar(a, 'TRANSPORTE');
    expect((await estados(a)).TRANSPORTE).toBe('DESLIGADO');
    expect((await estados(b)).TRANSPORTE).toBe('ACTIVO');
    const linhaB2 = await linha(b, 'TRANSPORTE');
    expect(linhaB2.ligado).toBe(true);
    expect(linhaB2.alteradoPorUserId).toBe(linhaB.alteradoPorUserId);
    expect(linhaB2.updatedAt.getTime()).toBe(linhaB.updatedAt.getTime());
    expect((await linha(a, 'TRANSPORTE')).tenantId).toBe(a.tenantId);

    await marcar(a, 'TICKETS');
    expect((await est.lerEntradasEstado(b.tenantId)).jaUsados.has('TICKETS')).toBe(false);
  });

  // ═══ PRE_CONDICOES_DESLIGAR ═════════════════════════════════════════════════════════════

  it('PRE_CONDICOES_DESLIGAR tem exactamente as funções dos códigos declarados no catálogo', () => {
    const declarados = (Object.keys(MODULOS) as Codigo[]).filter((c) => (MODULOS[c].preCondicoesDesligar ?? []).length > 0).sort();
    expect(declarados).toEqual(['CAIXA', 'PRODUCAO', 'TESOURARIA', 'VENDAS_POS']);
    expect(Object.keys(svc.PRE_CONDICOES_DESLIGAR).sort()).toEqual(declarados);
    for (const c of declarados) expect(typeof (svc.PRE_CONDICOES_DESLIGAR as any)[c], c).toBe('function');
  });

  const pre = (c: 'CAIXA' | 'TESOURARIA' | 'VENDAS_POS' | 'PRODUCAO', tenantId: string): Promise<string | null> =>
    db.$transaction((tx: any) => (svc.PRE_CONDICOES_DESLIGAR as any)[c](tx, tenantId));

  describe('pré-condição CAIXA — SESSAO_CAIXA_ABERTA', () => {
    it('sessão aberta recusa; fechada pelo serviço, desliga; desligar não mexe em sessões nem movimentos', async () => {
      const ctx = await novoTenant('pre-caixa', { bootstrap: true });
      const outro = await novoTenant('pre-caixa-outro');
      expect(await pre('CAIXA', ctx.tenantId)).toBeNull();

      const sessao: any = await runCtx(ctx, () => caixa.abrirSessao({ fundoInicial: 500 } as any, ctx));
      expect(await pre('CAIXA', ctx.tenantId)).toBe('SESSAO_CAIXA_ABERTA');
      expect(await pre('CAIXA', outro.tenantId), 'a sessão de outro tenant não conta').toBeNull();

      // Ordem (decisão 5): com sessão aberta E VENDAS_POS ligado, os dependentes vêm primeiro.
      const r = await recusa(desligar(ctx, 'CAIXA'));
      expect(r.code).toBe('MODULO_COM_DEPENDENTES');
      expect([...(r.details?.dependentes ?? [])]).toEqual(['VENDAS_POS']);

      await desligar(ctx, 'VENDAS_POS'); // tira o dependente, isola a pré-condição

      const r0 = await retrato(ctx.tenantId);
      expect((await recusa(desligar(ctx, 'CAIXA'))).code).toBe('SESSAO_CAIXA_ABERTA');
      expect((await estados(ctx)).CAIXA).toBe('ACTIVO');
      expect(await retrato(ctx.tenantId)).toEqual(r0);

      await runCtx(ctx, () => caixa.fecharSessao({ sessaoCaixaId: sessao.id, fundoFinal: 500 } as any, ctx));
      expect(await pre('CAIXA', ctx.tenantId)).toBeNull();
      const r1 = await retrato(ctx.tenantId);
      await desligar(ctx, 'CAIXA');
      expect((await estados(ctx)).CAIXA).toBe('DESLIGADO');
      expect(await retrato(ctx.tenantId), 'desligar não apaga, não anula, não fecha').toEqual(r1);
      expect((await db.sessaoCaixa.findFirst({ where: { id: sessao.id } })).status).toBe('FECHADA');
    });
  });

  describe('pré-condição TESOURARIA — RECONCILIACAO_EM_ANDAMENTO', () => {
    it('ABERTO e EM_RECONCILIACAO recusam; cancelado pelo serviço, desliga', async () => {
      const ctx = await novoTenant('pre-tes', { bootstrap: true });
      const conta = await db.contaPGC.create({
        data: {
          tenantId: ctx.tenantId,
          codigo: '12-M26',
          nome: 'Depósitos à ordem M26',
          nivel: 2,
          classe: 'CLASSE_1',
          natureza: 'DEVEDORA',
          tipo: 'ATIVO',
          aceitaLancamento: true,
          ativo: true,
        },
      });
      const cb = await db.contaBancaria.create({
        data: {
          tenantId: ctx.tenantId,
          banco: 'Banco M26',
          agencia: '0001',
          numeroConta: `M26-${sufixo}`,
          tipoConta: 'CORRENTE',
          contaContabilId: conta.id,
        },
      });
      expect(await pre('TESOURARIA', ctx.tenantId)).toBeNull();

      const periodo: any = await runCtx(ctx, () =>
        recon.abrirPeriodo(
          {
            contaBancariaId: cb.id,
            dataInicio: new Date(2026, 9, 1, 12),
            dataFim: new Date(2026, 9, 31, 12),
            saldoInicialBanco: new Prisma.Decimal('0'),
            saldoFinalBanco: new Prisma.Decimal('0'),
          },
          ctx,
        ),
      );
      expect(periodo.estado).toBe('ABERTO');
      expect(await pre('TESOURARIA', ctx.tenantId)).toBe('RECONCILIACAO_EM_ANDAMENTO');
      expect((await recusa(desligar(ctx, 'TESOURARIA'))).code).toBe('RECONCILIACAO_EM_ANDAMENTO');

      await runCtx(ctx, () => recon.executarReconciliacao(cb.id, ctx));
      expect((await db.periodoReconciliacao.findFirst({ where: { id: periodo.id } })).estado).toBe('EM_RECONCILIACAO');
      expect(await pre('TESOURARIA', ctx.tenantId)).toBe('RECONCILIACAO_EM_ANDAMENTO');
      const r0 = await retrato(ctx.tenantId);
      expect((await recusa(desligar(ctx, 'TESOURARIA'))).code).toBe('RECONCILIACAO_EM_ANDAMENTO');
      expect((await estados(ctx)).TESOURARIA).toBe('ACTIVO');
      expect(await retrato(ctx.tenantId)).toEqual(r0);

      await runCtx(ctx, () => recon.cancelarPeriodoReconciliacao(periodo.id, ctx));
      expect(await pre('TESOURARIA', ctx.tenantId)).toBeNull();
      const r1 = await retrato(ctx.tenantId);
      await desligar(ctx, 'TESOURARIA');
      expect((await estados(ctx)).TESOURARIA).toBe('DESLIGADO');
      expect(await retrato(ctx.tenantId)).toEqual(r1);
    });
  });

  describe('pré-condições de stock — VENDAS_POS e PRODUCAO (RESERVAS_STOCK_ACTIVAS)', () => {
    let ctx: Ctx;
    let mp: string;
    let pa: string;
    let categoriaId: string;

    const stockContrato = () => ({
      reservarStock: stock.reservarStock,
      confirmarConsumoStock: stock.confirmarConsumoStock,
      libertarStock: stock.libertarStock,
      entradaStock: stock.entradaStock,
    });

    async function produto(nome: string) {
      seq += 1;
      return db.produto.create({
        data: {
          tenantId: ctx.tenantId,
          sku: `M26-${seq}-${sufixo}`,
          nome: `${nome} ${seq}`,
          categoriaId,
          unidadeMedida: 'UN',
          precoVenda: '100.00',
          precoCompra: '40.00',
          margemLucro: '0.60',
          stockMinimo: '0',
        },
        select: { id: true, sku: true, nome: true },
      });
    }

    async function darEntrada(produtoId: string, quantidade: number) {
      await runCtx(ctx, () =>
        db.$transaction((tx: any) =>
          stock.entradaStock(tx, { produtoId, localizacaoDestinoId: mp, quantidade, documentoReferenciaTipo: 'SetupM26' } as any, ctx),
        ),
      );
    }

    function sessao(permissions: string[]) {
      h.sessao = { user: { id: ctx.userId, tenantId: ctx.tenantId, permissions, acesso: 'aberto' } };
    }

    function accao(nome: string) {
      const fn = accoesProducao[nome];
      expect(typeof fn, `${nome} não está exportada de producao.actions.ts`).toBe('function');
      return fn;
    }

    /** Ordem LIBERADA pelo serviço real: reserva os materiais da BOM (documentoReferenciaTipo 'OrdemProducao'). */
    async function ordemLiberada(): Promise<{ id: string; reservas: any[] }> {
      const acabado = await produto('Mesa');
      const madeira = await produto('Tábua');
      await darEntrada(madeira.id, 50);
      seq += 1;
      await db.estruturaProduto.create({
        data: {
          tenantId: ctx.tenantId,
          produtoId: acabado.id,
          codigo: `BOM-M26-${seq}-${sufixo}`,
          nome: `BOM ${acabado.nome}`,
          versao: '1',
          status: 'ATIVO',
          unidadeProducao: 'UN',
          componentes: {
            create: [
              {
                tenantId: ctx.tenantId,
                componenteProdutoId: madeira.id,
                codigoComponente: madeira.sku,
                nomeComponente: madeira.nome,
                categoria: 'MATERIA_PRIMA',
                quantidade: '2',
                unidadeMedida: 'UN',
                custoUnitario: '40.00',
              },
            ],
          },
        },
      });
      const { id } = await runCtx(ctx, () =>
        db.$transaction((tx: any) =>
          producao.OrdemProducaoService.criar(
            tx,
            {
              produtoId: acabado.id,
              codigoProduto: acabado.sku,
              nomeProduto: acabado.nome,
              quantidade: 3,
              unidadeMedida: 'UN',
              prioridade: 'MEDIA',
              dataPrevisaoInicio: new Date(Date.UTC(2026, 9, 1, 10)),
              dataPrevisaoFim: new Date(Date.UTC(2026, 9, 10, 10)),
            } as any,
            ctx,
          ),
        ),
      );
      await runCtx(ctx, () =>
        db.$transaction((tx: any) => producao.OrdemProducaoService.transitarStatus(tx, id, 'LIBERADA', stockContrato() as any, ctx)),
      );
      const reservas = await db.reservaStock.findMany({
        where: { tenantId: ctx.tenantId, documentoReferenciaId: id, documentoReferenciaTipo: 'OrdemProducao' },
      });
      expect(reservas.length).toBeGreaterThan(0);
      for (const r of reservas) expect(r.status).toBe('ATIVA');
      return { id, reservas };
    }

    beforeAll(async () => {
      ctx = await novoTenant('pre-stock', { bootstrap: true });
      const cat = await db.categoriaProduto.create({ data: { tenantId: ctx.tenantId, nome: `Cat M26 ${sufixo}` } });
      categoriaId = cat.id;
      for (const codigo of ['MP', 'PA'] as const) {
        const l = await db.localizacao.create({
          data: { tenantId: ctx.tenantId, codigo, nome: `Armazém ${codigo}`, tipo: 'ARMAZEM' },
          select: { id: true },
        });
        if (codigo === 'MP') mp = l.id;
        else pa = l.id;
      }
      expect(pa).toBeTruthy();
    }, 120_000);

    it('VENDAS_POS: reserva ATIVA de \'Venda\' recusa; a de \'OrdemProducao\' não; libertada, desliga', async () => {
      const p = await produto('Cadeira POS');
      await darEntrada(p.id, 10);
      expect(await pre('VENDAS_POS', ctx.tenantId)).toBeNull();

      // Reserva de venda pelo contrato de stock (o caminho das encomendas e das vendas com origem ENCOMENDA).
      const { reservaId } = await runCtx(ctx, () =>
        db.$transaction((tx: any) =>
          stock.reservarStock(
            tx,
            { produtoId: p.id, localizacaoId: mp, quantidade: 4, documentoReferenciaId: `venda-m26-${sufixo}`, documentoReferenciaTipo: 'Venda' } as any,
            ctx,
          ),
        ),
      );
      expect(await pre('VENDAS_POS', ctx.tenantId)).toBe('RESERVAS_STOCK_ACTIVAS');
      expect(await pre('PRODUCAO', ctx.tenantId), 'reserva de Venda não prende a PRODUCAO').toBeNull();

      const r0 = await retrato(ctx.tenantId);
      expect((await recusa(desligar(ctx, 'VENDAS_POS'))).code).toBe('RESERVAS_STOCK_ACTIVAS');
      expect((await estados(ctx)).VENDAS_POS).toBe('ACTIVO');
      expect(await retrato(ctx.tenantId), 'a recusa não liberta reservas').toEqual(r0);

      // PRODUCAO desliga-se e religa-se apesar da reserva de venda.
      await desligar(ctx, 'PRODUCAO');
      expect((await estados(ctx)).PRODUCAO).toBe('DESLIGADO');
      await ligar(ctx, 'PRODUCAO');
      expect((await estados(ctx)).PRODUCAO).toBe('ACTIVO');

      await runCtx(ctx, () => db.$transaction((tx: any) => stock.libertarStock(tx, reservaId, ctx)));
      expect(await pre('VENDAS_POS', ctx.tenantId)).toBeNull();
      const r1 = await retrato(ctx.tenantId);
      await desligar(ctx, 'VENDAS_POS');
      expect((await estados(ctx)).VENDAS_POS).toBe('DESLIGADO');
      expect(await retrato(ctx.tenantId)).toEqual(r1);
      await ligar(ctx, 'VENDAS_POS');
      expect((await estados(ctx)).VENDAS_POS).toBe('ACTIVO');
    });

    it('PRODUCAO: ordem LIBERADA recusa; cancelarOrdemProducao liberta a reserva e o desligar passa', async () => {
      if ((await estados(ctx)).PRODUCAO !== 'ACTIVO') await ligar(ctx, 'PRODUCAO');
      const { id, reservas } = await ordemLiberada();
      expect(await pre('PRODUCAO', ctx.tenantId)).toBe('RESERVAS_STOCK_ACTIVAS');
      expect(await pre('VENDAS_POS', ctx.tenantId), 'reserva de OrdemProducao não prende o VENDAS_POS').toBeNull();

      const r0 = await retrato(ctx.tenantId);
      expect((await recusa(desligar(ctx, 'PRODUCAO'))).code).toBe('RESERVAS_STOCK_ACTIVAS');
      expect((await estados(ctx)).PRODUCAO).toBe('ACTIVO');
      expect(await retrato(ctx.tenantId)).toEqual(r0);

      // Sem `producao:anular` (só a permissão genérica de actualizar) → recusa, nada muda.
      sessao(['producao:ordens:update', 'producao:ordens:read']);
      const semPerm = await accao('cancelarOrdemProducao')({ id });
      expect(semPerm.ok).toBe(false);
      expect(semPerm.error?.code).toBe('SEM_PERMISSAO');
      expect((await db.ordemProducao.findFirst({ where: { id } })).status).toBe('LIBERADA');

      sessao(['producao:anular', 'producao:ver']);
      const r = await accao('cancelarOrdemProducao')({ id });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect((await db.ordemProducao.findFirst({ where: { id } })).status).toBe('CANCELADA');
      for (const x of reservas) {
        expect((await db.reservaStock.findFirst({ where: { id: x.id } })).status, 'reserva libertada').toBe('LIBERADA');
      }
      const reservado = await db.saldoStock.findMany({ where: { tenantId: ctx.tenantId, produtoId: reservas[0].produtoId } });
      expect(reservado.reduce((a: number, s: any) => a + Number(s.saldoReservado), 0)).toBe(0);
      expect(await pre('PRODUCAO', ctx.tenantId)).toBeNull();

      // Cancelar outra vez: transição inválida (CANCELADA é terminal).
      const outraVez = await accao('cancelarOrdemProducao')({ id });
      expect(outraVez.ok).toBe(false);
      expect(outraVez.error?.code).toBe('TRANSICAO_INVALIDA');

      const r1 = await retrato(ctx.tenantId);
      await desligar(ctx, 'PRODUCAO');
      expect((await estados(ctx)).PRODUCAO).toBe('DESLIGADO');
      expect(await retrato(ctx.tenantId)).toEqual(r1);
      await ligar(ctx, 'PRODUCAO');
    });

    it('cancelarOrdemProducao só leva a CANCELADA: um destino pedido no input nunca é aplicado', async () => {
      if ((await estados(ctx)).PRODUCAO !== 'ACTIVO') await ligar(ctx, 'PRODUCAO');
      const { id } = await ordemLiberada();
      sessao(['producao:anular', 'producao:ver']);
      await accao('cancelarOrdemProducao')({ id, novoStatus: 'EM_PRODUCAO' });
      expect(['LIBERADA', 'CANCELADA']).toContain((await db.ordemProducao.findFirst({ where: { id } })).status);
      // Arruma: a ordem não pode ficar a prender stock.
      if ((await db.ordemProducao.findFirst({ where: { id } })).status === 'LIBERADA') {
        const r = await accao('cancelarOrdemProducao')({ id });
        expect(r.ok, JSON.stringify(r)).toBe(true);
      }
      expect(await pre('PRODUCAO', ctx.tenantId)).toBeNull();
    });
  });

  // ═══ iteração 4 — tranca, protótipo e atomicidade da marcação ════════════════════════════
  //
  // Contrato (orquestrador, iteração 4): ligar e desligar tomam, como PRIMEIRO passo de uma única
  // $transaction, `pg_advisory_xact_lock(hashtext('modulos:' || tenantId))`. As corridas são
  // deterministas (molde caixa-fecho-tranca-558): a tx do teste toma a mesma advisory lock, lança as
  // duas chamadas, espera em pg_stat_activity até as ver à espera de tranca e só então liberta.

  describe('concorrência (advisory lock por tenant)', () => {
    /** Espera até haver `n` ligações à espera de tranca (advisory incluída: wait_event_type 'Lock'). */
    async function esperarPorTranca(n: number): Promise<number> {
      let visto = 0;
      for (let i = 0; i < 100; i++) {
        const [{ c }] = await db.$queryRaw<{ c: number }[]>`
          SELECT count(*)::int AS c FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND datname = current_database()`;
        visto = c;
        if (c >= n) break;
        await new Promise((res) => setTimeout(res, 50));
      }
      return visto;
    }

    /** Segura a advisory lock do tenant enquanto `concorrentes` arrancam; devolve os resultados. */
    async function comTrancaDoTenant<T>(tenantId: string, esperados: number, concorrentes: () => Promise<T>[]) {
      let corridas!: Promise<PromiseSettledResult<T>[]>;
      let vistos = 0;
      await db.$transaction(
        async (tx: any) => {
          const chave = `modulos:${tenantId}`;
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${chave}::text))`;
          corridas = Promise.allSettled(concorrentes());
          vistos = await esperarPorTranca(esperados);
        },
        { timeout: 30_000 },
      );
      return { resultados: await corridas, vistos };
    }

    const codigoDe = (r: PromiseSettledResult<unknown>) =>
      r.status === 'rejected' ? (r.reason as { code?: string }).code : undefined;

    it('desligar INVENTARIO ∥ ligar COMPRAS → um só vence; nunca INVENTARIO desligado com COMPRAS ligado', async () => {
      // COMPRAS é o ÚNICO dependente possível de INVENTARIO: os outros (ATIVOS, PRODUCAO, VENDAS_POS)
      // ficam desligados, senão o desligar falharia sempre e não haveria corrida a ganhar.
      const ctx = await novoTenant('corrida-inv-compras');
      for (const m of ['ATIVOS', 'PRODUCAO', 'VENDAS_POS', 'COMPRAS']) await desligar(ctx, m);
      const s0 = await estados(ctx);
      expect(s0.INVENTARIO).toBe('ACTIVO');
      expect(s0.COMPRAS).toBe('DESLIGADO');

      const { resultados, vistos } = await comTrancaDoTenant(ctx.tenantId, 2, () => [
        desligar(ctx, 'INVENTARIO'),
        ligar(ctx, 'COMPRAS'),
      ]);
      expect(vistos, 'as duas chamadas têm de esperar pela advisory lock do tenant').toBeGreaterThanOrEqual(2);

      expect(resultados.filter((x) => x.status === 'fulfilled'), JSON.stringify(resultados.map(codigoDe))).toHaveLength(1);
      const recusas = resultados.map(codigoDe).filter(Boolean);
      expect(recusas).toHaveLength(1);
      expect(['MODULO_COM_DEPENDENTES', 'MODULO_DEPENDENCIA_INACTIVA']).toContain(recusas[0]);

      // Estado final = um dos dois estados seriais.
      const s = await estados(ctx);
      const inv = await linha(ctx, 'INVENTARIO');
      const compras = await linha(ctx, 'COMPRAS');
      const invDesligado = inv?.ligado === false;
      const comprasLigado = compras?.ligado === true;
      expect(invDesligado && comprasLigado, 'estado não serial: INVENTARIO desligado com COMPRAS ligado').toBe(false);
      if (resultados[0].status === 'fulfilled') {
        // desligar venceu → ligar recusou por dependência inactiva
        expect(recusas[0]).toBe('MODULO_DEPENDENCIA_INACTIVA');
        expect(s.INVENTARIO).toBe('DESLIGADO');
        expect(s.COMPRAS).toBe('DESLIGADO');
      } else {
        expect(recusas[0]).toBe('MODULO_COM_DEPENDENTES');
        expect(s.INVENTARIO).toBe('ACTIVO');
        expect(s.COMPRAS).toBe('ACTIVO');
      }
    });

    it('dois desligar TICKETS concorrentes num tenant sem linha → ambos resolvem, 1 linha, 1 AuditLog', async () => {
      const ctx = await novoTenant('corrida-tickets');
      expect(await linhas(ctx)).toHaveLength(0);

      const { resultados, vistos } = await comTrancaDoTenant(ctx.tenantId, 2, () => [
        desligar(ctx, 'TICKETS'),
        desligar(ctx, 'TICKETS'),
      ]);
      expect(vistos).toBeGreaterThanOrEqual(2);
      for (const r of resultados) {
        expect(r.status, r.status === 'rejected' ? String((r.reason as Error)?.message) : '').toBe('fulfilled');
      }
      expect(await db.moduloTenant.count({ where: { tenantId: ctx.tenantId, modulo: 'TICKETS' } })).toBe(1);
      expect((await estados(ctx)).TICKETS).toBe('DESLIGADO');
      await auditoria(ctx, 1);
      await new Promise((res) => setTimeout(res, 400));
      expect(await db.auditLog.count({ where: { tenantId: ctx.tenantId, entity: 'ModuloTenant' } })).toBe(1);
    });
  });

  it('nomes do protótipo de Object (constructor, toString, hasOwnProperty) → MODULO_DESCONHECIDO, nada escrito', async () => {
    const ctx = await novoTenant('prototipo');
    for (const c of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
      expect((await recusa(desligar(ctx, c))).code, `desligar ${c}`).toBe('MODULO_DESCONHECIDO');
      expect((await recusa(ligar(ctx, c))).code, `ligar ${c}`).toBe('MODULO_DESCONHECIDO');
    }
    expect(await linhas(ctx)).toHaveLength(0);
    await new Promise((res) => setTimeout(res, 200));
    expect(await db.auditLog.count({ where: { tenantId: ctx.tenantId, entity: 'ModuloTenant' } })).toBe(0);
  });

  describe('marcarModuloUsado é atómico', () => {
    it('o fecho de VENDAS_POS fica com o MESMO primeiraActivacaoEm nas 4 linhas', async () => {
      // Assinatura de uma única escrita (ou de uma só tx com now()). A coluna é timestamp(3), por isso
      // a comparação é ao milissegundo, lida em SQL (to_char) e não por Date do JS.
      const ctx = await novoTenant('marca-atomica');
      await marcar(ctx, 'VENDAS_POS');
      const r: { t: string; n: number }[] = await db.$queryRaw`
        SELECT to_char("primeiraActivacaoEm", 'YYYY-MM-DD HH24:MI:SS.US') AS t, count(*)::int AS n
        FROM "ModuloTenant" WHERE "tenantId" = ${ctx.tenantId} AND "primeiraActivacaoEm" IS NOT NULL
        GROUP BY 1`;
      expect(r, JSON.stringify(r)).toHaveLength(1);
      expect(r[0].n).toBe(4);
    });

    it('tudo ou nada: se a escrita de uma linha do fecho falhar, nenhuma fica marcada', async () => {
      // Injecção de falha na BASE (não no código): um trigger, só para este tenant, recusa a linha CAIXA.
      // Sem ele não há forma de distinguir «uma instrução/uma tx» de «N escritas soltas».
      const ctx = await novoTenant('marca-tudo-ou-nada');
      const fn = `m26_falha_${s6}`;
      await db.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $f$
        BEGIN
          IF NEW."tenantId" = '${ctx.tenantId}' AND NEW."modulo" = 'CAIXA' THEN
            RAISE EXCEPTION 'falha injectada m26';
          END IF;
          RETURN NEW;
        END $f$`);
      await db.$executeRawUnsafe(
        `CREATE TRIGGER ${fn}_t BEFORE INSERT OR UPDATE ON "ModuloTenant" FOR EACH ROW EXECUTE FUNCTION ${fn}()`,
      );
      try {
        await recusa(marcar(ctx, 'VENDAS_POS')); // lançar ou engolir: o que se afirma é o estado
      } finally {
        await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${fn}_t ON "ModuloTenant"`);
        await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${fn}()`);
      }
      const marcadas = await db.moduloTenant.count({
        where: { tenantId: ctx.tenantId, primeiraActivacaoEm: { not: null } },
      });
      expect(marcadas, 'marcação parcial: jaUsado(VENDAS_POS) sem jaUsado(CAIXA) viola o I9').toBe(0);
      expect(await linhas(ctx)).toHaveLength(0);
    });
  });
});
