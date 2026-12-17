/**
 * Oráculo — issue #616: contagem de inventário abaixo do reservado.
 *
 * Depois do #611 (#556) a baixa directa não toca no reservado (`saldo - saldoReservado >= qtd`).
 * Uma contagem que encontra menos do que está reservado (saldo 10, reservado 10, contado 6) chegava a
 * `baixarStock(4)` e falhava com «Stock insuficiente. Disponível: 0, solicitado: 4» — a
 * reconciliação inteira fazia rollback sem dizer que o que falta é libertar reservas.
 *
 * Contrato:
 *   - contado < reservado → `BusinessRuleError('CONTAGEM_ABAIXO_DO_RESERVADO')`, mensagem pt-PT que
 *     diz o que fazer (libertar/cancelar as reservas), com o reservado e as reservas em `details`;
 *   - todos os itens em falta são devolvidos de uma vez (não um por volta);
 *   - nada é escrito: contagem continua EM_CONTAGEM, saldos e reservas intactos, sem movimentos;
 *   - contado = reservado continua a passar (a baixa leva o saldo até ao reservado).
 *
 * Sessão (`@/lib/auth`) é o único duplo; o resto é real (Postgres efémero, `bootstrapContabilidade`,
 * `createSafeAction`, `abrirContagem`, `registarContagemItem`, `baixarStock`).
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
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

type Resultado = {
  ok: boolean;
  data?: { ajustesGerados: number; totalSaidas: string };
  error?: { code: string; message: string; details?: any };
};

const RECONCILIAR = 'inventario:contagens:reconciliar';
const APROVAR = 'inventario:contagens:aprovar-discrepancia';

describe.skipIf(skip)('Contagem abaixo do reservado (#616) — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let svc: typeof import('@/server/services/inventario/contagem-stock.service');
  let actions: Record<string, (input: unknown) => Promise<Resultado>>;

  const sufixo = Date.now();
  const TENANT = `tenant-ctg-616-${sufixo}`;
  const USER = `cuser616${sufixo}a`;
  const ctx = { tenantId: TENANT, userId: USER };
  const noCtx = <T>(fn: () => Promise<T>) => runCtx(ctx, fn);

  let categoriaId: string;
  let produtoA: string;
  let produtoB: string;
  let produtoC: string;
  let seqLoc = 0;

  async function prepararContagem(
    linhas: Array<{ produtoId: string; saldo: number; reservado: number; contado: number }>,
  ): Promise<{ contagemId: string; localizacaoId: string; reservas: Record<string, string> }> {
    seqLoc++;
    const loc = await db.localizacao.create({
      data: { tenantId: TENANT, codigo: `ARM-CTG-616-${sufixo}-${seqLoc}`, nome: `Armazém ${seqLoc}`, tipo: 'ARMAZEM', ativa: true },
    });
    const reservas: Record<string, string> = {};
    for (const l of linhas) {
      await db.saldoStock.create({
        data: { tenantId: TENANT, produtoId: l.produtoId, varianteProdutoId: '', localizacaoId: loc.id, saldo: l.saldo, saldoReservado: l.reservado },
      });
      if (l.reservado > 0) {
        const r = await db.reservaStock.create({
          data: {
            tenantId: TENANT, produtoId: l.produtoId, localizacaoId: loc.id, quantidade: l.reservado,
            status: 'ATIVA', documentoReferenciaTipo: 'Encomenda', documentoReferenciaId: `enc-${seqLoc}`,
          },
        });
        reservas[l.produtoId] = r.id;
      }
    }

    const { id: contagemId } = await noCtx(() =>
      svc.abrirContagem({ localizacaoId: loc.id, cega: false, responsavelId: USER } as never, ctx),
    );
    const itensDb: any[] = await db.itemContagemStock.findMany({ where: { tenantId: TENANT, contagemId } });
    expect(itensDb).toHaveLength(linhas.length);
    for (const l of linhas) {
      const item = itensDb.find((i) => i.produtoId === l.produtoId);
      await noCtx(() =>
        svc.registarContagemItem({ contagemId, itemId: item.id, quantidadeContada: String(l.contado) } as never, ctx),
      );
    }
    return { contagemId, localizacaoId: loc.id, reservas };
  }

  const lerSaldo = (produtoId: string, localizacaoId: string) =>
    db.saldoStock.findFirst({ where: { tenantId: TENANT, produtoId, localizacaoId, varianteProdutoId: '' } });
  const movimentos = (contagemId: string) =>
    db.movimentoStock.findMany({
      where: { tenantId: TENANT, documentoReferenciaId: contagemId, documentoReferenciaTipo: 'AjusteInventario' },
    });

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    svc = await import('@/server/services/inventario/contagem-stock.service');
    actions = (await import('@/server/actions/inventario.actions')) as unknown as typeof actions;
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({
      data: { id: TENANT, nome: 'Tenant contagem #616', slug: `ctg-616-${sufixo}`, nuit: await nuitUnico(db) },
    });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `ctg-616-${sufixo}@test.mz`, nome: 'Utilizador', keycloakSub: `kc-ctg-616-${sufixo}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    const categoria = await db.categoriaProduto.create({ data: { tenantId: TENANT, nome: 'Mercadorias' } });
    categoriaId = categoria.id;
    const criarProduto = async (tag: string) =>
      (
        await db.produto.create({
          data: {
            tenantId: TENANT, sku: `SKU-CTG-616-${tag}-${sufixo}`, nome: `Artigo ${tag}`, categoriaId,
            unidadeMedida: 'UN', precoVenda: 1000, precoCompra: 700, margemLucro: 0.3, taxaIva: 0.16,
          },
        })
      ).id;
    produtoA = await criarProduto('A');
    produtoB = await criarProduto('B');
    produtoC = await criarProduto('C');
  }, 120_000);

  beforeEach(() => {
    // Com a permissão de aprovar: a discrepância grande não é o que se está a testar.
    h.sessao = { user: { id: USER, tenantId: TENANT, permissions: [RECONCILIAR, APROVAR], acesso: 'aberto' } };
  });

  it('saldo 10, reservado 10, contado 6 → CONTAGEM_ABAIXO_DO_RESERVADO, mensagem acionável, nada escrito', async () => {
    const { contagemId, localizacaoId, reservas } = await prepararContagem([
      { produtoId: produtoA, saldo: 10, reservado: 10, contado: 6 },
    ]);

    const r = await actions.reconciliarContagemAction({ contagemId });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.error?.code).toBe('CONTAGEM_ABAIXO_DO_RESERVADO');
    expect(r.error?.message).not.toMatch(/Stock insuficiente/);
    expect(r.error?.message).toMatch(/reserv/i);
    expect(r.error?.message).toMatch(/Artigo A/);
    expect(r.error?.message).toMatch(/liberte|cancele/i);

    const itens = r.error?.details?.itens;
    expect(itens).toHaveLength(1);
    expect(itens[0]).toMatchObject({ produtoId: produtoA, localizacaoId, contado: '6', reservado: '10' });
    expect(itens[0].reservas).toEqual([
      expect.objectContaining({ id: reservas[produtoA], quantidade: '10', documentoReferenciaTipo: 'Encomenda' }),
    ]);

    // Nada escrito.
    expect((await db.contagemStock.findUnique({ where: { id: contagemId } })).status).toBe('EM_CONTAGEM');
    const s = await lerSaldo(produtoA, localizacaoId);
    expect(Number(s.saldo)).toBe(10);
    expect(Number(s.saldoReservado)).toBe(10);
    expect(await movimentos(contagemId)).toHaveLength(0);
    expect((await db.reservaStock.findUnique({ where: { id: reservas[produtoA] } })).status).toBe('ATIVA');
  });

  it('dois itens abaixo do reservado são devolvidos de uma vez; o item normal ao lado também não é ajustado', async () => {
    const { contagemId, localizacaoId } = await prepararContagem([
      { produtoId: produtoA, saldo: 10, reservado: 8, contado: 5 },
      { produtoId: produtoB, saldo: 20, reservado: 20, contado: 0 },
      { produtoId: produtoC, saldo: 10, reservado: 0, contado: 9 },
    ]);

    const r = await actions.reconciliarContagemAction({ contagemId });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.error?.code).toBe('CONTAGEM_ABAIXO_DO_RESERVADO');
    const ids = (r.error?.details?.itens ?? []).map((i: any) => i.produtoId).sort();
    expect(ids).toEqual([produtoA, produtoB].sort());
    expect(r.error?.message).toMatch(/Artigo A/);
    expect(r.error?.message).toMatch(/Artigo B/);

    expect(Number((await lerSaldo(produtoC, localizacaoId)).saldo)).toBe(10);
    expect(await movimentos(contagemId)).toHaveLength(0);
  });

  it('contado = reservado continua a reconciliar (a baixa leva o saldo até ao reservado)', async () => {
    const { contagemId, localizacaoId } = await prepararContagem([
      { produtoId: produtoA, saldo: 10, reservado: 6, contado: 6 },
    ]);

    const r = await actions.reconciliarContagemAction({ contagemId });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data!.ajustesGerados).toBe(1);
    const s = await lerSaldo(produtoA, localizacaoId);
    expect(Number(s.saldo)).toBe(6);
    expect(Number(s.saldoReservado)).toBe(6);
  });
});
