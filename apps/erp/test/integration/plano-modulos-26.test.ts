/**
 * ORÁCULO — spec 26, nó 1.10-v (ADR-0051 §6 «Editar PlanoModulo é retroactivo…», §7 Fase 1,
 * «Consequências» — endpoint público; requirements.md Req 5.1, 5.3, 5.4).
 *
 * Escrito pelo VERIFICADOR antes da implementação. NUNCA `vitest -u`; um agente de implementação
 * que altere este ficheiro é BLOCKER.
 *
 * Contrato (fixado pelo orquestrador):
 *
 *   A `plano-admin.service` ganha
 *       definirModulosDoPlano(ctx, codigoPlano, modulos: string[])
 *         → { modulos: string[] (ordenados), assinaturasAfectadas: number }
 *     - SUBSTITUI o conjunto de PlanoModulo do plano (o que não vem no pedido sai); duplicados no
 *       pedido deduplicam-se; o conjunto vazio é aceite (plano só com o Núcleo);
 *     - recusa NUCLEO e códigos fora do catálogo MODULOS com BusinessRuleError('MODULO_INVALIDO'),
 *       sem escrever nada (nem trilho);
 *     - recusa um módulo cujo `dependeDe` não-Núcleo não venha no pedido com
 *       BusinessRuleError('PLANO_DEPENDENCIA_EM_FALTA'), `details` a listar os códigos em falta;
 *       nada escrito;
 *     - plano inexistente → NotFoundError (404);
 *     - grava UMA linha em AuditoriaPlataforma (acao 'ACTUALIZAR', entidade 'Plano',
 *       codigo = Plano.codigo, keycloakSub de ctx) com antes/depois = `{ modulos: [...] }`;
 *     - assinaturasAfectadas = COUNT agregado das Assinaturas do plano com estado ∈ {TRIAL, ATIVA,
 *       LEITURA} (uma FECHADA não conta) — nunca lista de clientes (ADR-0049 §5);
 *     - a tx tranca a linha do Plano (`SELECT … FROM "Plano" WHERE codigo = … FOR UPDATE`) como
 *       primeira instrução: dois pedidos concorrentes no mesmo plano serializam (iteração 3).
 *       contarAssinaturasDoPlano(codigoPlano) → Promise<number>  (o formulário mostra-o antes de gravar)
 *     - retroactivo: um Tenant com Assinatura nesse plano perde o direito no próprio pedido seguinte.
 *   B `GET /api/publico/planos` inclui em cada plano `modulos: string[]` — os códigos não-Núcleo do
 *     plano que existem no catálogo, pela ordem do catálogo MODULOS. Aditivo: os campos de hoje não
 *     mudam.
 *   «Ordenados» = ordem do catálogo MODULOS em todo o lado (retorno, trilho, endpoint) — iteração 2,
 *   decisão do orquestrador.
 *
 * Os planos de teste usam códigos `TPM26_*` próprios; os planos de origem só são LIDOS.
 *
 * Requer: Docker em execução + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * ESTADO ESPERADO antes da implementação: RED (função inexistente; campo `modulos` ausente).
 * Iteração 2: decisões do orquestrador sobre ordem, trilho, vazio, duplicados, dependências e XPTO.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { MODULOS } from '@/lib/modulos';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => null) }));

const SUB = 'kc-sub-plataforma-26-modulos';

/** Os 14 códigos não-Núcleo, pela ordem do catálogo. */
const ORDEM_CATALOGO = (Object.keys(MODULOS) as Array<keyof typeof MODULOS>).filter(
  (c) => !MODULOS[c].nucleo,
) as string[];

describe.skipIf(skip)('spec 26 — módulos por plano (PlanoModulo) — DB efémera', () => {
  let db: any;
  let runReq: (ctx: { requestId: string; userId?: string }, fn: () => unknown) => Promise<any>;

  const sufixo = Date.now();
  const s6 = `${sufixo}`.slice(-6);
  let seq = 0;
  const planosCriados: string[] = [];
  const tenantsFalsos: string[] = [];

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithRequestContext: runReq } = (await import('@/server/observability/context')) as any);
  });

  afterAll(async () => {
    if (!db) return;
    try {
      await db.assinatura.deleteMany({ where: { tenantId: { in: tenantsFalsos } } });
      await db.planoModulo.deleteMany({ where: { planoCodigo: { in: planosCriados } } });
      await db.plano.deleteMany({ where: { codigo: { in: planosCriados } } });
    } catch {
      // limpeza de melhor esforço
    }
    await db.$disconnect();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ─── utilitários ────────────────────────────────────────────────────────────

  type Svc = {
    definir: (ctx: any, codigo: string, modulos: string[]) => Promise<any>;
    contar: (codigo: string) => Promise<number>;
  };

  /** Import dinâmico com caminho em variável: na fase vermelha falha o caso, não o ficheiro. */
  async function svc(): Promise<Svc> {
    const caminho: string = '@/server/services/plataforma/plano-admin.service';
    const mod: any = await import(/* @vite-ignore */ caminho);
    const f = mod.planoAdminService ?? mod;
    const req = (nome: string) => {
      const fn = f[nome] ?? mod[nome];
      expect(typeof fn, `plano-admin.service tem de exportar ${nome}`).toBe('function');
      return fn;
    };
    return {
      definir: (c, codigo, m) => req('definirModulosDoPlano')(c, codigo, m),
      contar: (codigo) => req('contarAssinaturasDoPlano')(codigo),
    };
  }

  function novoCtx() {
    seq += 1;
    return { keycloakSub: SUB, requestId: `req-26-mod-${sufixo}-${seq}` };
  }

  /** Corre como o pipeline de plataforma: com contexto de pedido, SEM contexto de tenant. */
  async function comoPlataforma<R>(ctx: { requestId: string }, fn: () => Promise<R>): Promise<R> {
    return runReq({ requestId: ctx.requestId, userId: SUB }, fn);
  }

  /** Plano de teste global, não arquivado, com o conjunto inicial de PlanoModulo pedido. */
  async function planoComModulos(rotulo: string, modulos: string[] = []): Promise<string> {
    seq += 1;
    const codigo = `TPM26_${rotulo}_${s6}${seq}`;
    planosCriados.push(codigo);
    await db.plano.create({
      data: {
        codigo,
        nome: `Plano ${rotulo} ${s6}`,
        descricao: `Plano de teste ${rotulo}`,
        precoMensalUsd: '12.50',
        precoAnualUsd: '125.00',
        limiteUtilizadores: 5,
        limiteArmazens: -1,
        suporte: 'Email (48h)',
        funcionalidades: ['Facturação', 'Stock'],
        ordem: 900 + seq,
        destaque: false,
      },
    });
    if (modulos.length) {
      await db.planoModulo.createMany({ data: modulos.map((modulo) => ({ planoCodigo: codigo, modulo })) });
    }
    return codigo;
  }

  async function modulosNaTabela(codigo: string): Promise<string[]> {
    const linhas = await db.planoModulo.findMany({ where: { planoCodigo: codigo }, select: { modulo: true } });
    return linhas.map((l: any) => l.modulo).sort();
  }

  async function assinaturaFalsa(plano: string, estado = 'ATIVA'): Promise<string> {
    seq += 1;
    const tenantId = `tenant-tpm26-${sufixo}-${seq}`;
    tenantsFalsos.push(tenantId);
    await db.assinatura.create({
      data: {
        tenantId,
        planoAssinatura: plano,
        estado,
        trialFim: new Date(Date.now() + 14 * 86_400_000),
      },
    });
    return tenantId;
  }

  async function trilho(codigo: string): Promise<any[]> {
    return db.auditoriaPlataforma.findMany({ where: { codigo }, orderBy: { createdAt: 'asc' } });
  }

  /** Lista de códigos em `details` de um BusinessRuleError: o array nu ou o 1.º array do objecto. */
  function listaDe(details: unknown): string[] | undefined {
    if (Array.isArray(details)) return [...details].sort();
    if (details && typeof details === 'object') {
      const arr = Object.values(details as Record<string, unknown>).find(Array.isArray);
      if (arr) return [...(arr as string[])].sort();
    }
    return undefined;
  }

  async function erroDe(p: () => unknown): Promise<any> {
    try {
      await p();
    } catch (e) {
      return e;
    }
    return null;
  }

  async function getPlanos(): Promise<{ status: number; corpo: any }> {
    const { NextRequest } = await import('next/server');
    const { GET } = await import('@/app/api/publico/planos/route');
    const res = await (GET as any)(
      new NextRequest('http://localhost:3000/api/publico/planos', {
        headers: { origin: 'https://www.gespro.mz' },
      }),
    );
    return { status: res.status, corpo: JSON.parse(await res.text()) };
  }

  // ─── A — definirModulosDoPlano ──────────────────────────────────────────────

  describe('A1 — substituição do conjunto', () => {
    it('substitui o conjunto: o que não vem no pedido sai, o que vem entra; devolve-o ordenado', async () => {
      const s = await svc();
      const codigo = await planoComModulos('SUBST', ['TICKETS', 'FATURACAO', 'INVENTARIO']);
      const ctx = novoCtx();

      const r = await comoPlataforma(ctx, () => s.definir(ctx, codigo, ['RH', 'FATURACAO', 'INVENTARIO']));

      expect(await modulosNaTabela(codigo)).toEqual(['FATURACAO', 'INVENTARIO', 'RH']);
      expect(r.modulos).toEqual(['FATURACAO', 'INVENTARIO', 'RH']);
    });

    it('num plano sem linhas, cria as pedidas; a ordem do pedido não importa', async () => {
      const s = await svc();
      const codigo = await planoComModulos('VAZIO');
      const ctx = novoCtx();

      const r = await comoPlataforma(ctx, () =>
        s.definir(ctx, codigo, ['TICKETS', 'FATURACAO', 'RH', 'INVENTARIO']),
      );

      expect(await modulosNaTabela(codigo)).toEqual(['FATURACAO', 'INVENTARIO', 'RH', 'TICKETS']);
      expect(r.modulos).toEqual(['FATURACAO', 'INVENTARIO', 'RH', 'TICKETS']);
    });

    it('não toca nos PlanoModulo de outros planos', async () => {
      const s = await svc();
      const alvo = await planoComModulos('ALVO', ['FATURACAO', 'RH']);
      const vizinho = await planoComModulos('VIZ', ['FATURACAO', 'RH', 'TICKETS']);
      const ctx = novoCtx();

      await comoPlataforma(ctx, () => s.definir(ctx, alvo, ['TICKETS']));

      expect(await modulosNaTabela(alvo)).toEqual(['TICKETS']);
      expect(await modulosNaTabela(vizinho)).toEqual(['FATURACAO', 'RH', 'TICKETS']);
    });

    it('o retorno vem pela ordem do catálogo MODULOS, não pela alfabética nem pela do pedido', async () => {
      const s = await svc();
      const codigo = await planoComModulos('ORDA');
      const ctx = novoCtx();

      const r = await comoPlataforma(ctx, () =>
        s.definir(ctx, codigo, ['ANALYTICS', 'TESOURARIA', 'CAIXA', 'FATURACAO']),
      );

      expect(r.modulos).toEqual(['FATURACAO', 'CAIXA', 'TESOURARIA', 'ANALYTICS']);
      expect(await modulosNaTabela(codigo)).toEqual(['ANALYTICS', 'CAIXA', 'FATURACAO', 'TESOURARIA']);
    });

    it('o conjunto vazio é aceite: o plano fica só com o Núcleo', async () => {
      const s = await svc();
      const codigo = await planoComModulos('ESVAZIA', ['FATURACAO', 'RH']);
      const ctx = novoCtx();

      const r = await comoPlataforma(ctx, () => s.definir(ctx, codigo, []));

      expect(r.modulos).toEqual([]);
      expect(await modulosNaTabela(codigo)).toEqual([]);
      const [l] = await trilho(codigo);
      expect(l.antes).toEqual({ modulos: ['FATURACAO', 'RH'] });
      expect(l.depois).toEqual({ modulos: [] });
    });

    it('duplicados no pedido deduplicam-se (sem erro de chave)', async () => {
      const s = await svc();
      const codigo = await planoComModulos('DUP', ['TICKETS']);
      const ctx = novoCtx();

      const r = await comoPlataforma(ctx, () => s.definir(ctx, codigo, ['RH', 'FATURACAO', 'RH', 'FATURACAO']));

      expect(r.modulos).toEqual(['FATURACAO', 'RH']);
      expect(await modulosNaTabela(codigo)).toEqual(['FATURACAO', 'RH']);
      const [l] = await trilho(codigo);
      expect(l.depois).toEqual({ modulos: ['FATURACAO', 'RH'] });
    });
  });

  describe('A2 — MODULO_INVALIDO (NUCLEO e códigos fora do catálogo)', () => {
    it.each([
      ['NUCLEO sozinho', ['NUCLEO']],
      ['NUCLEO com válidos', ['FATURACAO', 'NUCLEO']],
      ['código desconhecido', ['XPTO']],
      ['minúsculas', ['faturacao']],
      ['válido + desconhecido', ['FATURACAO', 'RH', 'XPTO']],
      ['vazio como código', ['']],
    ])('%s → BusinessRuleError MODULO_INVALIDO; conjunto e trilho intactos', async (_r, pedido) => {
      const s = await svc();
      const codigo = await planoComModulos('INV', ['FATURACAO', 'INVENTARIO']);
      const trilhoAntes = (await trilho(codigo)).length;
      const ctx = novoCtx();

      const e = await erroDe(() => comoPlataforma(ctx, () => s.definir(ctx, codigo, pedido as string[])));

      expect(e, 'passou e devia ter sido recusado').not.toBeNull();
      expect(e.name, `${e?.name}: ${e?.message}`).toBe('BusinessRuleError');
      expect(e.code).toBe('MODULO_INVALIDO');
      expect(await modulosNaTabela(codigo)).toEqual(['FATURACAO', 'INVENTARIO']);
      expect((await trilho(codigo)).length, 'uma escrita recusada não deixa trilho').toBe(trilhoAntes);
    });
  });

  describe('A2b — PLANO_DEPENDENCIA_EM_FALTA (dependeDe não-Núcleo fora do pedido)', () => {
    it.each([
      ['VENDAS_POS sem INVENTARIO', ['VENDAS_POS', 'CAIXA', 'FATURACAO'], ['INVENTARIO']],
      ['VENDAS_POS sozinho', ['VENDAS_POS'], ['CAIXA', 'FATURACAO', 'INVENTARIO']],
      ['ATIVOS sem INVENTARIO', ['ATIVOS', 'RH'], ['INVENTARIO']],
      ['COMPRAS e PRODUCAO sem INVENTARIO', ['COMPRAS', 'PRODUCAO'], ['INVENTARIO']],
    ])('%s → BusinessRuleError com os códigos em falta; nada escrito', async (_r, pedido, emFalta) => {
      const s = await svc();
      const codigo = await planoComModulos('DEP', ['FATURACAO', 'TICKETS']);
      const trilhoAntes = (await trilho(codigo)).length;
      const ctx = novoCtx();

      const e = await erroDe(() => comoPlataforma(ctx, () => s.definir(ctx, codigo, pedido as string[])));

      expect(e, 'passou e devia ter sido recusado').not.toBeNull();
      expect(e.name, `${e?.name}: ${e?.message}`).toBe('BusinessRuleError');
      expect(e.code).toBe('PLANO_DEPENDENCIA_EM_FALTA');
      expect(listaDe(e.details), `details: ${JSON.stringify(e.details)}`).toEqual(emFalta);
      expect(await modulosNaTabela(codigo)).toEqual(['FATURACAO', 'TICKETS']);
      expect((await trilho(codigo)).length, 'uma escrita recusada não deixa trilho').toBe(trilhoAntes);
    });

    it('com as dependências todas no pedido, passa (VENDAS_POS + CAIXA + FATURACAO + INVENTARIO + ATIVOS)', async () => {
      const s = await svc();
      const codigo = await planoComModulos('DEPOK');
      const ctx = novoCtx();

      const r = await comoPlataforma(ctx, () =>
        s.definir(ctx, codigo, ['ATIVOS', 'VENDAS_POS', 'INVENTARIO', 'CAIXA', 'FATURACAO']),
      );

      expect(r.modulos).toEqual(['FATURACAO', 'INVENTARIO', 'ATIVOS', 'CAIXA', 'VENDAS_POS']);
    });
  });

  describe('A3 — plano inexistente', () => {
    it('→ NotFoundError (404), nada escrito', async () => {
      const s = await svc();
      const fantasma = `TPM26_FANTASMA_${s6}`;
      const ctx = novoCtx();

      const e = await erroDe(() => comoPlataforma(ctx, () => s.definir(ctx, fantasma, ['FATURACAO'])));

      expect(e, 'passou com um plano que não existe').not.toBeNull();
      expect(e.name, `${e?.name}: ${e?.message}`).toBe('NotFoundError');
      expect(e.status).toBe(404);
      expect(await db.planoModulo.count({ where: { planoCodigo: fantasma } })).toBe(0);
      expect(await trilho(fantasma)).toHaveLength(0);
    });
  });

  describe('A4 — trilho em AuditoriaPlataforma', () => {
    it('grava UMA linha com o autor, o código do plano, e antes/depois ordenados', async () => {
      const s = await svc();
      const codigo = await planoComModulos('TRILHO', ['TICKETS', 'FATURACAO', 'INVENTARIO']);
      const ctx = novoCtx();

      await comoPlataforma(ctx, () => s.definir(ctx, codigo, ['RH', 'INVENTARIO', 'FATURACAO']));

      const linhas = await trilho(codigo);
      expect(linhas).toHaveLength(1);
      const l = linhas[0];
      expect(l.keycloakSub).toBe(SUB);
      expect(l.codigo).toBe(codigo);
      expect(l.acao).toBe('ACTUALIZAR');
      expect(l.entidade).toBe('Plano');
      expect(l.antes).toEqual({ modulos: ['FATURACAO', 'INVENTARIO', 'TICKETS'] });
      expect(l.depois).toEqual({ modulos: ['FATURACAO', 'INVENTARIO', 'RH'] });
    });

    it('antes/depois vêm pela ordem do catálogo, não pela alfabética', async () => {
      const s = await svc();
      const codigo = await planoComModulos('TRORD', ['ANALYTICS', 'CAIXA', 'FATURACAO']);
      const ctx = novoCtx();

      await comoPlataforma(ctx, () => s.definir(ctx, codigo, ['TESOURARIA', 'CAIXA', 'ANALYTICS']));

      const [l] = await trilho(codigo);
      expect(l.antes).toEqual({ modulos: ['FATURACAO', 'CAIXA', 'ANALYTICS'] });
      expect(l.depois).toEqual({ modulos: ['CAIXA', 'TESOURARIA', 'ANALYTICS'] });
    });

    it('a linha do trilho não lista clientes (nenhum tenantId das Assinaturas do plano)', async () => {
      const s = await svc();
      const codigo = await planoComModulos('TRPII', ['FATURACAO', 'RH']);
      const t1 = await assinaturaFalsa(codigo);
      const t2 = await assinaturaFalsa(codigo);
      const ctx = novoCtx();

      await comoPlataforma(ctx, () => s.definir(ctx, codigo, ['FATURACAO']));

      const texto = JSON.stringify(await trilho(codigo));
      expect(texto).not.toContain(t1);
      expect(texto).not.toContain(t2);
    });
  });

  describe('A5 — Assinaturas afectadas (COUNT agregado, ADR-0049 §5)', () => {
    it('contarAssinaturasDoPlano devolve 0 sem Assinaturas e o número exacto com elas', async () => {
      const s = await svc();
      const codigo = await planoComModulos('CONTA', ['FATURACAO']);
      expect(await s.contar(codigo)).toBe(0);

      await assinaturaFalsa(codigo);
      await assinaturaFalsa(codigo);
      await assinaturaFalsa(codigo);
      // Uma Assinatura de outro plano não conta.
      const outro = await planoComModulos('OUTRO', ['FATURACAO']);
      await assinaturaFalsa(outro);

      expect(await s.contar(codigo)).toBe(3);
    });

    it('definirModulosDoPlano devolve assinaturasAfectadas = COUNT, e nada que liste clientes', async () => {
      const s = await svc();
      const codigo = await planoComModulos('AFECT', ['FATURACAO', 'RH']);
      const t1 = await assinaturaFalsa(codigo);
      const t2 = await assinaturaFalsa(codigo);
      const ctx = novoCtx();

      const r = await comoPlataforma(ctx, () => s.definir(ctx, codigo, ['FATURACAO']));

      expect(r.assinaturasAfectadas).toBe(2);
      expect(Object.keys(r).sort()).toEqual(['assinaturasAfectadas', 'modulos']);
      const texto = JSON.stringify(r);
      expect(texto).not.toContain(t1);
      expect(texto).not.toContain(t2);
    });

    it('só contam Assinaturas TRIAL, ATIVA e LEITURA — uma FECHADA no mesmo plano não conta', async () => {
      const s = await svc();
      const codigo = await planoComModulos('ESTADOS', ['FATURACAO']);
      await assinaturaFalsa(codigo, 'TRIAL');
      await assinaturaFalsa(codigo, 'ATIVA');
      await assinaturaFalsa(codigo, 'LEITURA');
      await assinaturaFalsa(codigo, 'FECHADA');
      const ctx = novoCtx();

      expect(await s.contar(codigo)).toBe(3);
      const r = await comoPlataforma(ctx, () => s.definir(ctx, codigo, ['FATURACAO', 'RH']));
      expect(r.assinaturasAfectadas).toBe(3);
    });

    it('sem Assinaturas, assinaturasAfectadas é 0', async () => {
      const s = await svc();
      const codigo = await planoComModulos('AFECT0', ['FATURACAO']);
      const ctx = novoCtx();

      const r = await comoPlataforma(ctx, () => s.definir(ctx, codigo, ['FATURACAO', 'RH']));

      expect(r.assinaturasAfectadas).toBe(0);
    });
  });

  describe('A7 — dois pedidos concorrentes no mesmo plano (tranca FOR UPDATE do Plano)', () => {
    /** Espera até haver `n` ligações à espera de tranca. Molde: caixa-fecho-tranca-558. */
    async function esperarPorTranca(n: number): Promise<number> {
      let visto = 0;
      for (let i = 0; i < 100; i++) {
        const [{ c }] = await db.$queryRaw`
          SELECT count(*)::int AS c FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND datname = current_database()`;
        visto = c;
        if (c >= n) break;
        await new Promise((res) => setTimeout(res, 50));
      }
      return visto;
    }

    /** Segura a linha do Plano enquanto os dois pedidos arrancam; liberta quando os vê bloqueados. */
    async function corrida(codigo: string, a: string[], b: string[]) {
      const s = await svc();
      const ctxA = novoCtx();
      const ctxB = novoCtx();
      let corridas!: Promise<PromiseSettledResult<any>[]>;
      let vistos = 0;
      await db.$transaction(
        async (tx: any) => {
          await tx.$queryRaw`SELECT id FROM "Plano" WHERE codigo = ${codigo} FOR UPDATE`;
          corridas = Promise.allSettled([
            comoPlataforma(ctxA, () => s.definir(ctxA, codigo, a)),
            comoPlataforma(ctxB, () => s.definir(ctxB, codigo, b)),
          ]);
          vistos = await esperarPorTranca(2);
        },
        { timeout: 30_000 },
      );
      return { resultados: await corridas, vistos };
    }

    function ordenarPeloCatalogo(xs: string[]): string[] {
      return [...xs].sort((x, y) => ORDEM_CATALOGO.indexOf(x) - ORDEM_CATALOGO.indexOf(y));
    }

    async function afirmarSerializado(rotulo: string, inicial: string[], a: string[], b: string[]) {
      const codigo = await planoComModulos(rotulo, inicial);
      const { resultados, vistos } = await corrida(codigo, a, b);

      expect(vistos, 'os dois pedidos tinham de ficar à espera da tranca do Plano').toBeGreaterThanOrEqual(2);
      for (const r of resultados) {
        const motivo = r.status === 'rejected' ? `${(r.reason as any)?.name} ${(r.reason as any)?.code} ${(r.reason as any)?.message}` : '';
        expect(r.status, `um dos pedidos rebentou: ${motivo}`).toBe('fulfilled');
      }

      const final = await modulosNaTabela(codigo);
      const conjA = [...a].sort();
      const conjB = [...b].sort();
      const uniao = [...new Set([...a, ...b])].sort();
      expect([conjA, conjB], `estado final ${JSON.stringify(final)} não é o de nenhum dos pedidos`).toContainEqual(final);
      expect(final, 'o estado final nunca é a união').not.toEqual(uniao);

      // Trilho encadeado: um parte do conjunto inicial, o outro parte do `depois` do primeiro.
      const linhas = await trilho(codigo);
      expect(linhas).toHaveLength(2);
      const ini = { modulos: ordenarPeloCatalogo(inicial) };
      const primeiro = linhas.find((l: any) => JSON.stringify(l.antes) === JSON.stringify(ini));
      expect(primeiro, `nenhuma linha parte do conjunto inicial: ${JSON.stringify(linhas.map((l: any) => l.antes))}`).toBeDefined();
      const segundo = linhas.find((l: any) => l !== primeiro);
      expect(segundo.antes, 'o `antes` da segunda tem de ser o `depois` da primeira').toEqual(primeiro.depois);
      expect(segundo.depois).toEqual({ modulos: ordenarPeloCatalogo(final) });
    }

    it('(a) conjuntos disjuntos: um ganha inteiro, nunca a união; trilho encadeado', async () => {
      await afirmarSerializado('CORDIS', ['TICKETS'], ['FATURACAO', 'RH'], ['CAIXA', 'ANALYTICS']);
    });

    it('(b) conjuntos com um módulo comum: nenhum P2002, um ganha inteiro; trilho encadeado', async () => {
      await afirmarSerializado('CORCOM', ['TICKETS'], ['FATURACAO', 'RH'], ['FATURACAO', 'CAIXA']);
    });
  });

  describe('A6 — retroactivo (ADR-0051 §6, Req 5.3)', () => {
    it('o direito do plano de uma Assinatura existente muda logo: o módulo retirado sai da tabela', async () => {
      const s = await svc();
      const codigo = await planoComModulos('RETRO', ['FATURACAO', 'RH', 'TICKETS']);
      const tenantId = await assinaturaFalsa(codigo);
      const ctx = novoCtx();

      await comoPlataforma(ctx, () => s.definir(ctx, codigo, ['FATURACAO', 'TICKETS']));

      // O direito do Tenant é o PlanoModulo do plano da sua Assinatura — sem cópia por Tenant.
      const ass = await db.assinatura.findUnique({ where: { tenantId } });
      expect(ass.planoAssinatura).toBe(codigo);
      const direito = await modulosNaTabela(ass.planoAssinatura);
      expect(direito).not.toContain('RH');
      expect(direito).toEqual(['FATURACAO', 'TICKETS']);
    });

    // `@/server/modulos/estado` (estadoDoTenant) ainda não existe neste branch: o efeito no
    // estado efectivo (RH passa de ACTIVO a LEITURA se já usado / INDISPONIVEL se nunca usado,
    // Req 6.1) fica por provar quando o leitor por pedido existir.
    it.todo('estadoDoTenant: o Tenant com Assinatura no plano vê o módulo retirado deixar de estar ACTIVO');
  });

  // ─── B — GET /api/publico/planos ────────────────────────────────────────────

  describe('B — GET /api/publico/planos inclui `modulos`', () => {
    it('cada plano traz `modulos: string[]`, sem NUCLEO, só códigos do catálogo', async () => {
      const { status, corpo } = await getPlanos();
      expect(status).toBe(200);
      expect(corpo.data.planos.length).toBeGreaterThan(0);
      for (const p of corpo.data.planos) {
        expect(Array.isArray(p.modulos), `o plano ${p.id} não traz modulos[]`).toBe(true);
        expect(p.modulos).not.toContain('NUCLEO');
        for (const m of p.modulos) expect(ORDEM_CATALOGO, `código fora do catálogo em ${p.id}`).toContain(m);
      }
    });

    it('os planos de origem trazem os 14 módulos não-Núcleo, pela ordem do catálogo (migração Fase 1)', async () => {
      const { corpo } = await getPlanos();
      const basico = corpo.data.planos.find((p: any) => p.id === 'BASICO');
      expect(basico, 'BASICO não está no catálogo público').toBeDefined();
      expect(basico.modulos).toEqual(ORDEM_CATALOGO);
    });

    it('a ordem é a do catálogo MODULOS, não a alfabética nem a de inserção', async () => {
      const codigo = await planoComModulos('ORDEM', ['ANALYTICS', 'CAIXA', 'FATURACAO']);
      const { corpo } = await getPlanos();
      const p = corpo.data.planos.find((x: any) => x.id === codigo);
      expect(p, 'o plano de teste não aparece no catálogo público').toBeDefined();
      expect(p.modulos).toEqual(['FATURACAO', 'CAIXA', 'ANALYTICS']);
    });

    it('uma linha NUCLEO na tabela (dado sujo) não chega ao público', async () => {
      const codigo = await planoComModulos('SUJO', ['RH', 'NUCLEO']);
      const { corpo } = await getPlanos();
      const p = corpo.data.planos.find((x: any) => x.id === codigo);
      expect(p.modulos).toEqual(['RH']);
    });

    it('uma linha com código fora do catálogo (XPTO, dado sujo) não chega ao público', async () => {
      const codigo = await planoComModulos('XPTO', ['XPTO', 'TICKETS', 'FATURACAO']);
      const { corpo } = await getPlanos();
      const p = corpo.data.planos.find((x: any) => x.id === codigo);
      expect(p.modulos).toEqual(['FATURACAO', 'TICKETS']);
    });

    it('um plano sem PlanoModulo traz `modulos: []` (só Núcleo)', async () => {
      const codigo = await planoComModulos('SONUCLEO');
      const { corpo } = await getPlanos();
      const p = corpo.data.planos.find((x: any) => x.id === codigo);
      expect(p.modulos).toEqual([]);
    });

    it('aditivo: os campos de hoje continuam iguais', async () => {
      const codigo = await planoComModulos('ADIT', ['FATURACAO']);
      const { corpo } = await getPlanos();
      expect(corpo.data.trialDias).toBe(14);
      const p = corpo.data.planos.find((x: any) => x.id === codigo);
      const { modulos, ...resto } = p;
      expect(modulos).toEqual(['FATURACAO']);
      expect(resto).toEqual({
        id: codigo,
        nome: expect.stringContaining('Plano ADIT'),
        descricao: 'Plano de teste ADIT',
        limites: { utilizadores: 5, armazens: -1, suporte: 'Email (48h)' },
        precoMensal: { valor: 12.5, moeda: 'USD' },
        precoAnual: { valor: 125, moeda: 'USD' },
        destaque: false,
        funcionalidades: ['Facturação', 'Stock'],
      });
    });

    it('A→B: depois de definirModulosDoPlano, o endpoint mostra o conjunto novo', async () => {
      const s = await svc();
      const codigo = await planoComModulos('AB', ['FATURACAO', 'RH', 'TICKETS']);
      const ctx = novoCtx();

      await comoPlataforma(ctx, () => s.definir(ctx, codigo, ['TICKETS', 'CAIXA']));

      const { corpo } = await getPlanos();
      const p = corpo.data.planos.find((x: any) => x.id === codigo);
      expect(p.modulos).toEqual(['CAIXA', 'TICKETS']);
    });
  });
});
