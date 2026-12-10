/**
 * Oráculo — issue #746 (ARQ-05): a abertura da `$transaction` saiu das actions de produção e de
 * inventário para seis funções de serviço.
 *
 *   OrdemProducaoService.criarEmTransaccao / transitarStatusEmTransaccao /
 *   avaliarQualidadeEmTransaccao / registarConsumoEmTransaccao   — cliente `prismaBase`
 *   registarEntradaStockDirecta / registarBaixaStockDirecta      — cliente `prisma` (estendido)
 *
 * O que os efeitos têm de ser, pelas actions de produção, já está em `producao-ordens-164`,
 * `producao-qualidade-166` e `ordem-producao-tranca-557`. Aqui fica o que nenhum deles prova:
 *   1. ATOMICIDADE: uma falha DEPOIS da última escrita desfaz tudo (número da série incluído) — sem
 *      tx, ou com a tx fechada cedo de mais, as escritas ficavam.
 *   2. TRANCAS: a linha da ordem continua trancada até ao fim da tx, e na ordem
 *      `OrdemProducao → SaldoStock`.
 *   3. Entrada e baixa directas pelas actions, que não tinham teste de integração: saldo,
 *      movimento, permissão, recusa por falta de stock e trilho de auditoria (só o cliente
 *      estendido o escreve).
 *   4. `cancelarOrdemProducao`, a acção de encerramento do módulo, que chama a mesma tx.
 *
 * Como se força a falha: na produção envolve-se o núcleo (`criar`, `transitarStatus`, …) com o
 * original seguido de um erro; no stock, onde o núcleo é local ao módulo, um trigger na base
 * efémera recusa a SEGUNDA escrita de um produto sentinela.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo VERIFICADOR; um agente de implementação que o altere é BLOCKER.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { esperarPorTranca } from './helpers/corrida';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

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

type Resultado = { ok: boolean; data?: any; error?: { code: string; message: string } };
type Accoes = Record<string, (input: unknown) => Promise<Resultado>>;
type Produto = { id: string; sku: string; nome: string };

describe.skipIf(skip)('Transacções movidas das actions para os serviços (#746) — DB efémera', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let Ordem: any;
  let stock: any;
  let producao: Accoes;
  let inventario: Accoes;

  const sufixo = Date.now();
  const TENANT = `tenant-tx-746-${sufixo}`;
  const USER = `user-tx-746-${sufixo}`;
  const ctx = { tenantId: TENANT, userId: USER };
  const FALHA = 'falha forçada depois da última escrita';

  let categoriaId = '';
  let MP = '';
  let seq = 0;

  const sessao = (...permissions: string[]) => {
    h.sessao = { user: { id: USER, tenantId: TENANT, permissions, acesso: 'aberto' } };
  };
  const noTenant = <T,>(fn: () => Promise<T>): Promise<T> => runCtx(ctx, fn) as Promise<T>;

  async function produto(nome: string): Promise<Produto> {
    seq += 1;
    return db.produto.create({
      data: {
        tenantId: TENANT,
        sku: `TX746-${seq}-${sufixo}`,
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

  const darEntrada = (produtoId: string, quantidade: number) =>
    db.$transaction((tx: any) => stock.entradaStock(tx, { produtoId, localizacaoDestinoId: MP, quantidade }, ctx));

  async function saldo(produtoId: string) {
    const s = await db.saldoStock.findFirst({ where: { tenantId: TENANT, produtoId, localizacaoId: MP } });
    return s ? { saldo: Number(s.saldo), reservado: Number(s.saldoReservado) } : null;
  }

  const movimentos = (produtoId: string) => db.movimentoStock.findMany({ where: { tenantId: TENANT, produtoId } });
  const lerOrdem = (id: string) => db.ordemProducao.findUnique({ where: { id } });

  const entradaOrdem = (p: Produto, quantidade = 5) => ({
    produtoId: p.id,
    codigoProduto: p.sku,
    nomeProduto: p.nome,
    quantidade,
    unidadeMedida: 'UN',
    prioridade: 'MEDIA',
    dataPrevisaoInicio: new Date(Date.UTC(2026, 9, 1, 10)),
    dataPrevisaoFim: new Date(Date.UTC(2026, 9, 10, 10)),
  });

  const consumo = (ordemProducaoId: string, p: Produto, quantidade: number) => ({
    ordemProducaoId,
    produtoId: p.id,
    codigoProduto: p.sku,
    nomeProduto: p.nome,
    quantidadePrevista: quantidade,
    quantidadeReal: quantidade,
    unidadeMedida: 'UN',
    custoUnitario: 40,
  });

  /** Ordem PLANEADA de 5 cadeiras, com BOM de 2 × madeira e 100 de madeira em MP. */
  async function ordemComBom() {
    const acabado = await produto('Cadeira');
    const madeira = await produto('Madeira');
    await db.estruturaProduto.create({
      data: {
        tenantId: TENANT,
        produtoId: acabado.id,
        codigo: `BOM-TX746-${seq}-${sufixo}`,
        nome: `BOM ${acabado.nome}`,
        versao: '1',
        status: 'ATIVO',
        unidadeProducao: 'UN',
        componentes: {
          create: [
            {
              tenantId: TENANT,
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
    await darEntrada(madeira.id, 100);
    const { id } = await Ordem.criarEmTransaccao(entradaOrdem(acabado), ctx);
    return { id: id as string, acabado, madeira };
  }

  const transitar = (id: string, novo: string, contrato: unknown = stock.stockService) =>
    Ordem.transitarStatusEmTransaccao(id, novo, contrato, ctx);

  /** Outra ligação consegue trancar a linha? (`SKIP LOCKED`: vazio = está trancada por alguém.) */
  const ordemTrancada = async (id: string) =>
    (await db.$queryRaw`SELECT id FROM "OrdemProducao" WHERE id = ${id} FOR UPDATE SKIP LOCKED`).length === 0;
  const saldoTrancado = async (produtoId: string) =>
    (await db.$queryRaw`SELECT id FROM "SaldoStock" WHERE "produtoId" = ${produtoId} FOR UPDATE SKIP LOCKED`).length === 0;

  /** O núcleo corre inteiro, corre `antesDeFalhar` ainda dentro da tx e depois falha. */
  function falharNoFim(nucleo: string, antesDeFalhar: () => Promise<void> = async () => {}) {
    const original = Ordem[nucleo];
    return vi.spyOn(Ordem, nucleo).mockImplementationOnce(async (...args: unknown[]) => {
      await original.apply(Ordem, args);
      await antesDeFalhar();
      throw new Error(FALHA);
    });
  }

  const PREFIXO = `oraculo_746_${sufixo}`;
  const gatilhos: Array<[string, string]> = [];
  /** Recusa INSERT/UPDATE de `tabela` para o produto dado. */
  async function recusarEscrita(tabela: 'SaldoStock' | 'MovimentoStock', produtoId: string) {
    const nome = `${PREFIXO}_${gatilhos.length}`;
    await db.$executeRawUnsafe(
      `CREATE FUNCTION ${nome}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
         IF NEW."produtoId" = '${produtoId}' THEN RAISE EXCEPTION 'oraculo 746'; END IF;
         RETURN NEW; END $f$`,
    );
    await db.$executeRawUnsafe(
      `CREATE TRIGGER ${nome} BEFORE INSERT OR UPDATE ON "${tabela}" FOR EACH ROW EXECUTE FUNCTION ${nome}()`,
    );
    gatilhos.push([nome, tabela]);
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ OrdemProducaoService: Ordem } = await import('@/server/services/pessoas-projetos/producao.service'));
    stock = await import('@/server/services/inventario/stock.service');
    producao = (await import('@/server/actions/producao.actions')) as unknown as Accoes;
    inventario = (await import('@/server/actions/inventario.actions')) as unknown as Accoes;
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant 746', slug: `tx-746-${sufixo}`, nuit: await nuitUnico(db) } });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `tx-746-${sufixo}@test.mz`, nome: 'Gestor', keycloakSub: `kc-tx-746-${sufixo}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });
    categoriaId = (await db.categoriaProduto.create({ data: { tenantId: TENANT, nome: 'Mobiliário 746' } })).id;
    for (const codigo of ['MP', 'PA'] as const) {
      const l = await db.localizacao.create({
        data: { tenantId: TENANT, codigo, nome: `Armazém ${codigo}`, tipo: 'ARMAZEM' },
        select: { id: true },
      });
      if (codigo === 'MP') MP = l.id;
    }
  }, 120_000);

  beforeEach(() => sessao('inventario:write'));

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const [nome, tabela] of gatilhos.splice(0)) {
      await db.$executeRawUnsafe(`DROP TRIGGER ${nome} ON "${tabela}"`);
      await db.$executeRawUnsafe(`DROP FUNCTION ${nome}()`);
    }
  });

  afterAll(() => {
    h.sessao = null;
  });

  // ─── produção ──────────────────────────────────────────────────────────────

  describe('OrdemProducaoService.*EmTransaccao', () => {
    const proximoNumero = async () =>
      (await db.serieDocumento.findFirst({ where: { tenantId: TENANT, tipo: 'ORDEM_PRODUCAO', ativo: true } })).proximoNumero;

    it('criar: grava a ordem PLANEADA e avança a série de um', async () => {
      const antes = await proximoNumero();
      const r = await Ordem.criarEmTransaccao(entradaOrdem(await produto('Banco')), ctx);
      expect(await lerOrdem(r.id)).toMatchObject({ tenantId: TENANT, numero: r.numero, status: 'PLANEADA', criadoPorId: USER });
      expect(await proximoNumero()).toBe(antes + 1);
    });

    it('criar: falha no fim → nem ordem nem número gasto (a série não fica com lacuna)', async () => {
      const p = await produto('Banco');
      const antes = await proximoNumero();
      falharNoFim('criar');
      await expect(Ordem.criarEmTransaccao(entradaOrdem(p), ctx)).rejects.toThrow(FALHA);
      expect(await db.ordemProducao.count({ where: { tenantId: TENANT, produtoId: p.id } })).toBe(0);
      expect(await proximoNumero()).toBe(antes);
    });

    it('transitar → LIBERADA: tranca a ordem antes do saldo, e reserva a BOM', async () => {
      const { id, madeira } = await ordemComBom();
      const visto: Record<string, boolean> = {};
      let corrida!: Promise<unknown>;
      await db.$transaction(
        async (tx: any) => {
          await tx.$queryRaw`SELECT id FROM "OrdemProducao" WHERE id = ${id} FOR UPDATE`;
          corrida = transitar(id, 'LIBERADA', {
            ...stock.stockService,
            reservarStock: async (...a: any[]) => {
              visto.ordemNaReserva = await ordemTrancada(id);
              visto.saldoNaReserva = await saldoTrancado(madeira.id);
              return stock.reservarStock(...a);
            },
          });
          expect(await esperarPorTranca(db, 1)).toBe(1);
          visto.saldoAEsperaDaOrdem = await saldoTrancado(madeira.id);
        },
        { timeout: 30_000 },
      );
      await corrida;
      // #835: quem reserva já traz os saldos todos trancados (`trancarSaldosStock`), mas só depois da ordem.
      expect(visto).toEqual({ saldoAEsperaDaOrdem: false, ordemNaReserva: true, saldoNaReserva: true });
      expect((await lerOrdem(id)).status).toBe('LIBERADA');
      expect(await saldo(madeira.id)).toEqual({ saldo: 100, reservado: 10 });
    });

    it('transitar → LIBERADA: falha no fim → estado, reserva, consumo e saldo como antes', async () => {
      const { id, madeira } = await ordemComBom();
      falharNoFim('transitarStatus');
      await expect(transitar(id, 'LIBERADA')).rejects.toThrow(FALHA);
      expect((await lerOrdem(id)).status).toBe('PLANEADA');
      expect(await db.reservaStock.count({ where: { documentoReferenciaId: id } })).toBe(0);
      expect(await db.consumoProducao.count({ where: { ordemProducaoId: id } })).toBe(0);
      expect(await saldo(madeira.id)).toEqual({ saldo: 100, reservado: 0 });
    });

    it.each([true, false])('avaliar qualidade (aprovada=%s): tranca até ao fim, e a falha no fim desfaz', async (aprovada) => {
      const { id } = await ordemComBom();
      await transitar(id, 'LIBERADA');
      await transitar(id, 'EM_PRODUCAO');
      const antes = await lerOrdem(id);

      let trancada = false;
      falharNoFim('avaliarQualidade', async () => {
        trancada = await ordemTrancada(id);
      });
      const avaliacao = { aprovada, observacoes: 'Verniz' };
      await expect(Ordem.avaliarQualidadeEmTransaccao(id, avaliacao, ctx)).rejects.toThrow(FALHA);
      expect(trancada).toBe(true);
      expect(await lerOrdem(id)).toEqual(antes);

      await Ordem.avaliarQualidadeEmTransaccao(id, avaliacao, ctx);
      expect(await lerOrdem(id)).toMatchObject({
        status: 'EM_PRODUCAO',
        qualidadeAprovada: aprovada,
        qualidadeObservacoes: 'Verniz',
        qualidadeAvaliadaPorId: USER,
      });
    });

    it('registar consumo: tranca a ordem antes do saldo; grava consumo e movimento ligados', async () => {
      const { id, madeira } = await ordemComBom();
      await transitar(id, 'LIBERADA');
      const visto: Record<string, boolean> = {};
      const r = await Ordem.registarConsumoEmTransaccao(
        consumo(id, madeira, 3),
        {
          baixarStock: async (...a: any[]) => {
            visto.ordemAntes = await ordemTrancada(id);
            visto.saldoAntes = await saldoTrancado(madeira.id);
            const m = await stock.baixarStock(...a);
            visto.saldoDepois = await saldoTrancado(madeira.id);
            return m;
          },
        },
        ctx,
      );
      expect(visto).toEqual({ ordemAntes: true, saldoAntes: false, saldoDepois: true });
      expect(await saldo(madeira.id)).toEqual({ saldo: 97, reservado: 10 });
      const c = await db.consumoProducao.findUnique({ where: { id: r.id } });
      expect(c.reservaId).toBeNull();
      const m = await db.movimentoStock.findUnique({ where: { id: c.movimentoStockId } });
      expect(m).toMatchObject({ tipo: 'SAIDA', documentoReferenciaId: id, localizacaoOrigemId: MP });
      expect(Number(m.quantidade)).toBe(3);
    });

    it('registar consumo: falha no fim → nem consumo, nem movimento, nem baixa do saldo', async () => {
      const { id, madeira } = await ordemComBom();
      await transitar(id, 'LIBERADA');
      falharNoFim('registarConsumo');
      await expect(
        Ordem.registarConsumoEmTransaccao(consumo(id, madeira, 3), { baixarStock: stock.baixarStock }, ctx),
      ).rejects.toThrow(FALHA);
      expect(await saldo(madeira.id)).toEqual({ saldo: 100, reservado: 10 });
      expect(await db.movimentoStock.count({ where: { documentoReferenciaId: id } })).toBe(0);
      expect(await db.consumoProducao.count({ where: { ordemProducaoId: id, reservaId: null } })).toBe(0);
    });

    it('cancelarOrdemProducao (encerramento): exige producao:anular; cancela e liberta a reserva', async () => {
      const { id, madeira } = await ordemComBom();
      await transitar(id, 'LIBERADA');

      sessao('producao:ordens:update');
      expect((await producao.cancelarOrdemProducao({ id })).error?.code).toBe('SEM_PERMISSAO');
      expect((await lerOrdem(id)).status).toBe('LIBERADA');

      sessao('producao:anular');
      const r = await producao.cancelarOrdemProducao({ id });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect((await lerOrdem(id)).status).toBe('CANCELADA');
      expect(await saldo(madeira.id)).toEqual({ saldo: 100, reservado: 0 });
      expect(await db.reservaStock.count({ where: { documentoReferenciaId: id, status: 'ATIVA' } })).toBe(0);
    });
  });

  // ─── inventário ────────────────────────────────────────────────────────────

  describe('entrada e baixa directas de stock', () => {
    /** O trilho do stock vai na tx do movimento (#749): existe quando a action responde. */
    const umTrilho = async (movimentoId: string) =>
      expect(
        await db.auditLog.count({
          where: { tenantId: TENANT, userId: USER, entity: 'MovimentoStock', entityId: movimentoId },
        }),
      ).toBe(1);

    it('entrada e baixa pelas actions: saldo, movimentos com autor e motivo, e trilho de auditoria', async () => {
      const p = await produto('Prego');
      const e = await inventario.registarEntradaStockAction({
        produtoId: p.id, localizacaoDestinoId: MP, quantidade: 10, documentoReferenciaTipo: 'Manual', motivo: 'Acerto',
      });
      expect(e.ok, JSON.stringify(e)).toBe(true);
      expect(await saldo(p.id)).toEqual({ saldo: 10, reservado: 0 });

      const b = await inventario.registarBaixaStockAction({
        produtoId: p.id, localizacaoOrigemId: MP, quantidade: 4, documentoReferenciaTipo: 'Perda', motivo: 'Quebra',
      });
      expect(b.ok, JSON.stringify(b)).toBe(true);
      expect(await saldo(p.id)).toEqual({ saldo: 6, reservado: 0 });

      const ms = await movimentos(p.id);
      expect(ms).toHaveLength(2);
      const entrada = ms.find((m: any) => m.id === e.data.id);
      const saida = ms.find((m: any) => m.id === b.data.id);
      expect(entrada).toMatchObject({
        tipo: 'ENTRADA', localizacaoDestinoId: MP, documentoReferenciaTipo: 'Manual', motivo: 'Acerto', criadoPor: USER,
      });
      expect(saida).toMatchObject({
        tipo: 'SAIDA', localizacaoOrigemId: MP, documentoReferenciaTipo: 'Perda', motivo: 'Quebra', criadoPor: USER,
      });
      expect([Number(entrada.quantidade), Number(saida.quantidade)]).toEqual([10, 4]);

      await umTrilho(e.data.id);
      await umTrilho(b.data.id);
    });

    it('baixa acima do saldo → STOCK_INSUFICIENTE e nada muda', async () => {
      const p = await produto('Prego');
      await darEntrada(p.id, 2);
      const r = await inventario.registarBaixaStockAction({ produtoId: p.id, localizacaoOrigemId: MP, quantidade: 3 });
      expect(r.error?.code).toBe('STOCK_INSUFICIENTE');
      expect(await saldo(p.id)).toEqual({ saldo: 2, reservado: 0 });
      expect(await movimentos(p.id)).toHaveLength(1);
    });

    it('sem inventario:write → SEM_PERMISSAO nas duas e nada muda', async () => {
      const p = await produto('Prego');
      await darEntrada(p.id, 2);
      sessao('inventario:read');
      const e = await inventario.registarEntradaStockAction({ produtoId: p.id, localizacaoDestinoId: MP, quantidade: 1 });
      const b = await inventario.registarBaixaStockAction({ produtoId: p.id, localizacaoOrigemId: MP, quantidade: 1 });
      expect([e.error?.code, b.error?.code]).toEqual(['SEM_PERMISSAO', 'SEM_PERMISSAO']);
      expect(await saldo(p.id)).toEqual({ saldo: 2, reservado: 0 });
    });

    it('entrada: o saldo falha depois de gravado o movimento → o movimento não fica', async () => {
      const p = await produto('Sentinela');
      await recusarEscrita('SaldoStock', p.id);
      await expect(
        noTenant(() => stock.registarEntradaStockDirecta({ produtoId: p.id, localizacaoDestinoId: MP, quantidade: 5 }, ctx)),
      ).rejects.toThrow(/oraculo 746/);
      expect(await movimentos(p.id)).toEqual([]);
      expect(await saldo(p.id)).toBeNull();
    });

    it('baixa: o movimento falha depois de descontado o saldo → o saldo volta atrás', async () => {
      const p = await produto('Sentinela');
      await darEntrada(p.id, 8);
      await recusarEscrita('MovimentoStock', p.id);
      await expect(
        noTenant(() => stock.registarBaixaStockDirecta({ produtoId: p.id, localizacaoOrigemId: MP, quantidade: 5 }, ctx)),
      ).rejects.toThrow(/oraculo 746/);
      expect(await saldo(p.id)).toEqual({ saldo: 8, reservado: 0 });
      expect(await movimentos(p.id)).toHaveLength(1);
    });
  });
});
