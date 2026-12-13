/**
 * Oráculo #861 — regras de comissão que se gravavam e nunca se aplicavam.
 *
 * Contrato (issue #861; contas feitas à mão):
 *   1. POR_CATEGORIA criada pela action real (`criarRegraComissao`, com a categoria escolhida por
 *      `procurarCategoriasProduto`) aplica-se a uma venda com um produto DESSA categoria: o percentual
 *      da regra sobre o subtotal do item. 1 × 1000,00 (+16% = 1160,00) a 20% → comissão 200,00.
 *      Um produto de OUTRA categoria não casa: fica a FIXA de 10% sobre o total → 116,00.
 *      Vale também para a comissão da venda de substituição de uma troca.
 *   2. ESCALONADA nunca fica sem `valorMinimo` na edição (`atualizarRegraComissao`): recusa com
 *      ESCALONADA_SEM_VALOR_MINIMO e nada muda. Mínimo > máximo, com um dos lados já gravado e o
 *      outro no pedido → VALOR_MINIMO_ACIMA_DO_MAXIMO, e nada muda.
 *   3. Activar uma ESCALONADA antiga sem mínimo é recusado (ESCALONADA_SEM_VALOR_MINIMO); com o mínimo
 *      indicado, activa.
 *   4. A migração `20261212130000_regras_escalonadas_sem_minimo` desactiva SÓ as ESCALONADA activas sem
 *      mínimo, com o motivo no início da descrição, e a descrição não passa de 500 caracteres.
 *
 * Duplos: só a sessão (`@/lib/auth`, mutável) e o `next/cache`. Tudo o resto é real.
 * Escrito pelo VERIFICADOR distinto do autor. Requer Docker; SKIP_INTEGRATION=true → saltado.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { carregar, criarMundo, type Modulos, type Mundo } from './helpers/mundo-comissoes';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

const h = vi.hoisted(() => ({
  sessao: { user: { emailVerificado: true } } as { user: Record<string, unknown> },
}));
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => h.sessao) }));
vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
  unstable_cache: (fn: unknown) => fn,
}));

type Resultado = { ok: boolean; data?: any; error?: { code: string; message: string } };
type Accao = (input: unknown) => Promise<Resultado>;

const MIGRACAO = join(process.cwd(), 'prisma/migrations/20261212130000_regras_escalonadas_sem_minimo/migration.sql');
const PREFIXO = '[Desactivada: escalonada sem valor mínimo, nunca se aplicava — #861] ';

describe.skipIf(skip)('#861 — regras de comissão POR_CATEGORIA e ESCALONADA (DB efémera, Testcontainers)', () => {
  let m: Modulos;
  let A: Record<string, Accao>;
  beforeAll(async () => {
    m = await carregar();
    A = {
      ...((await import('@/server/actions/comissoes.actions')) as unknown as Record<string, Accao>),
      ...((await import('@/server/actions/vendas.actions')) as unknown as Record<string, Accao>),
    };
  });

  /** Sessão do vendedor do mundo, com e-mail confirmado (a venda emite documento). */
  function sessao(w: Mundo, permissions: string[] = ['comissoes:gerir', 'produtos:ver']) {
    h.sessao = { user: { id: w.U, tenantId: w.T, permissions, acesso: 'aberto', emailVerificado: true } };
  }

  async function ok(nome: string, input: unknown) {
    const r = await A[nome](input);
    expect(r.ok, `${nome} falhou: ${JSON.stringify(r)}`).toBe(true);
    return r.data;
  }
  async function codigo(nome: string, input: unknown) {
    const r = await A[nome](input);
    return r.ok ? 'SEM_ERRO' : r.error!.code;
  }

  /** Categoria nova com um produto (com stock) dentro dela. */
  async function categoriaComProduto(w: Mundo, nome: string, sku: string) {
    const cat = await m.db.categoriaProduto.create({ data: { tenantId: w.T, nome } });
    const p = await m.db.produto.create({
      data: { tenantId: w.T, sku, nome: `Artigo ${sku}`, categoriaId: cat.id, unidadeMedida: 'UN', precoVenda: 1000, precoCompra: 700, margemLucro: 0.3, taxaIva: 0.16 },
    });
    await m.db.saldoStock.create({ data: { tenantId: w.T, produtoId: p.id, varianteProdutoId: '', localizacaoId: w.loc, saldo: 1000, saldoReservado: 0 } });
    return { categoriaId: cat.id as string, produtoId: p.id as string };
  }

  /** Venda POS de 1 × `produtoId` a 1000,00 + IVA (1160,00). */
  async function venderUm(w: Mundo, produtoId: string) {
    const input = m.validacoes.CreateVendaSchema.parse({
      origem: 'POS', vendedorId: w.U, sessaoPOSId: w.sessaoPOSId, sessaoCaixaId: w.sessaoCaixaId, localizacaoOrigemId: w.loc,
      itens: [{ produtoId, nomeProduto: 'Artigo', quantidade: 1, precoUnitario: 1000, desconto: 0, taxaIva: 0.16 }],
      pagamentos: [{ tipo: 'DINHEIRO', valor: 1160 }],
    });
    const r = await w.run(() => m.comercial.vendaService.criar(input, w.ctx));
    return m.db.venda.findFirst({ where: { id: r.id } });
  }

  /** A regra POR_CATEGORIA a 20%, criada como o formulário a cria: categoria escolhida pela pesquisa. */
  async function regraPorCategoriaPelaUI(w: Mundo, nomeCategoria: string) {
    sessao(w);
    const opcoes: Array<{ id: string; nome: string }> = await ok('procurarCategoriasProduto', { q: nomeCategoria.slice(0, 5) });
    const escolhida = opcoes.find((o) => o.nome === nomeCategoria);
    expect(escolhida, `a pesquisa não devolveu a categoria «${nomeCategoria}»: ${JSON.stringify(opcoes)}`).toBeTruthy();
    return ok('criarRegraComissao', {
      nome: 'Electrónica a 20%', tipo: 'POR_CATEGORIA', categoriaId: escolhida!.id, percentualBase: 20, prioridade: 2, descricao: 'Regra #861',
    });
  }

  const resumo = (c: any) => [c.percentualAplicado.toFixed(2), c.valorComissao.toFixed(2), c.valorBase.toFixed(2)];

  describe('POR_CATEGORIA pela categoria real do produto', () => {
    it('produto da categoria da regra → 20% sobre o subtotal do item (200,00); de outra categoria → FIXA 10% (116,00)', async () => {
      const w = await criarMundo(m);
      const electronica = await categoriaComProduto(w, 'Electrónica 861', 'C');
      const regra = await regraPorCategoriaPelaUI(w, 'Electrónica 861');
      expect([regra.tipo, regra.categoriaId, regra.ativa]).toEqual(['POR_CATEGORIA', electronica.categoriaId, true]);

      const daCategoria = await venderUm(w, electronica.produtoId);
      const c1 = await w.original(daCategoria.id);
      // #869: percentualAplicado é a taxa EFECTIVA (base × % = comissão): 200 × 100 / 1160 = 17,241379.
      expect(resumo(c1)).toEqual(['17.24', '200.00', '1160.00']);
      expect(c1.regrasAplicadas).toContain('Electrónica a 20%');

      const deOutra = await venderUm(w, w.artigoA); // «Mercadoria»
      const c2 = await w.original(deOutra.id);
      expect(resumo(c2)).toEqual(['10.00', '116.00', '1160.00']);
      expect(c2.regrasAplicadas).not.toContain('Electrónica a 20%');
    });

    it('a pesquisa de categorias não mostra as de outro tenant', async () => {
      const w = await criarMundo(m);
      const outro = await criarMundo(m);
      await m.db.categoriaProduto.create({ data: { tenantId: outro.T, nome: 'Alheia 861' } });
      sessao(w);
      const opcoes: Array<{ nome: string }> = await ok('procurarCategoriasProduto', { q: 'Alheia' });
      expect(opcoes).toEqual([]);
    });

    it('sem categoria, a action recusa a POR_CATEGORIA e não grava nada', async () => {
      const w = await criarMundo(m);
      sessao(w);
      const antes = await m.db.regraComissao.count({ where: { tenantId: w.T } });
      expect(await codigo('criarRegraComissao', { nome: 'Sem categoria', tipo: 'POR_CATEGORIA', percentualBase: 20, descricao: 'x' })).not.toBe('SEM_ERRO');
      expect(await m.db.regraComissao.count({ where: { tenantId: w.T } })).toBe(antes);
    });

    it('troca: a comissão da venda de substituição usa a categoria real do artigo novo', async () => {
      const w = await criarMundo(m);
      const cat = await m.db.categoriaProduto.create({ data: { tenantId: w.T, nome: 'Electrónica 861' } });
      await m.db.produto.update({ where: { id: w.artigoB }, data: { categoriaId: cat.id } });
      await regraPorCategoriaPelaUI(w, 'Electrónica 861');

      const v = await w.vender(1); // artigo A, «Mercadoria» → FIXA 10%
      expect(await w.foto(v.id)).toEqual(['116.00/PENDENTE']);
      const t = await w.trocar(await w.devolucaoAprovada(v, 1), 1000); // 1 × B a 1000,00 + IVA
      const sub = await w.original(t.vendaSubstituicaoId!);
      // #869: taxa efectiva sobre o total com IVA — 200 × 100 / 1160 = 17,241379.
      expect(resumo(sub)).toEqual(['17.24', '200.00', '1160.00']);
      expect(sub.regrasAplicadas).toContain('Electrónica a 20%');
    });
  });

  describe('ESCALONADA nunca sem mínimo na edição', () => {
    async function regraGravada(w: Mundo, data: Record<string, unknown>) {
      return m.db.regraComissao.create({
        data: { tenantId: w.T, nome: 'Regra 861', percentualBase: 7, descricao: 'antiga', prioridade: 3, ativa: true, ...data },
      });
    }
    const foto = async (id: string) => {
      const r = await m.db.regraComissao.findFirst({ where: { id } });
      return [r.nome, r.ativa, r.valorMinimo?.toFixed(2) ?? null, r.valorMaximo?.toFixed(2) ?? null, r.percentualBase.toFixed(2)];
    };

    it('ESCALONADA antiga sem mínimo: editar só o nome é recusado e nada muda; indicando o mínimo, passa', async () => {
      const w = await criarMundo(m);
      sessao(w);
      const r = await regraGravada(w, { tipo: 'ESCALONADA', valorMinimo: null });
      const antes = await foto(r.id);
      expect(await codigo('atualizarRegraComissao', { id: r.id, data: { nome: 'Renomeada' } })).toBe('ESCALONADA_SEM_VALOR_MINIMO');
      expect(await foto(r.id)).toEqual(antes);

      await ok('atualizarRegraComissao', { id: r.id, data: { nome: 'Renomeada', valorMinimo: 5000 } });
      expect(await foto(r.id)).toEqual(['Renomeada', true, '5000.00', null, '7.00']);
    });

    it('ESCALONADA com mínimo: limpar o mínimo (null) é recusado e nada muda', async () => {
      const w = await criarMundo(m);
      sessao(w);
      const r = await regraGravada(w, { tipo: 'ESCALONADA', valorMinimo: 5000 });
      const antes = await foto(r.id);
      expect(await codigo('atualizarRegraComissao', { id: r.id, data: { valorMinimo: null, percentualBase: 9 } })).toBe('ESCALONADA_SEM_VALOR_MINIMO');
      expect(await foto(r.id)).toEqual(antes);
    });

    it('mínimo no pedido acima do máximo gravado → VALOR_MINIMO_ACIMA_DO_MAXIMO, nada muda', async () => {
      const w = await criarMundo(m);
      sessao(w);
      const r = await regraGravada(w, { tipo: 'FIXA', valorMaximo: 1000 });
      const antes = await foto(r.id);
      expect(await codigo('atualizarRegraComissao', { id: r.id, data: { valorMinimo: 2000 } })).toBe('VALOR_MINIMO_ACIMA_DO_MAXIMO');
      expect(await foto(r.id)).toEqual(antes);
      // Igual ao máximo é aceite (limites inclusivos).
      await ok('atualizarRegraComissao', { id: r.id, data: { valorMinimo: 1000 } });
    });

    it('máximo no pedido abaixo do mínimo gravado → VALOR_MINIMO_ACIMA_DO_MAXIMO, nada muda', async () => {
      const w = await criarMundo(m);
      sessao(w);
      const r = await regraGravada(w, { tipo: 'ESCALONADA', valorMinimo: 5000 });
      const antes = await foto(r.id);
      expect(await codigo('atualizarRegraComissao', { id: r.id, data: { valorMaximo: 1000 } })).toBe('VALOR_MINIMO_ACIMA_DO_MAXIMO');
      expect(await foto(r.id)).toEqual(antes);
    });

    it('activar uma ESCALONADA antiga sem mínimo é recusado; desactivar passa; com mínimo, activa', async () => {
      const w = await criarMundo(m);
      sessao(w);
      const r = await regraGravada(w, { tipo: 'ESCALONADA', valorMinimo: null, ativa: false });
      expect(await codigo('ativarDesativarRegraComissao', { id: r.id, ativa: true })).toBe('ESCALONADA_SEM_VALOR_MINIMO');
      expect((await m.db.regraComissao.findFirst({ where: { id: r.id } })).ativa).toBe(false);
      await ok('ativarDesativarRegraComissao', { id: r.id, ativa: false });

      await ok('atualizarRegraComissao', { id: r.id, data: { valorMinimo: 5000 } });
      await ok('ativarDesativarRegraComissao', { id: r.id, ativa: true });
      expect((await m.db.regraComissao.findFirst({ where: { id: r.id } })).ativa).toBe(true);
    });
  });

  describe('migração de dados 20261212130000_regras_escalonadas_sem_minimo', () => {
    it('desactiva só as ESCALONADA activas sem mínimo, com o motivo no início, e a descrição fica ≤ 500', async () => {
      const sql = readFileSync(MIGRACAO, 'utf8');
      const w = await criarMundo(m);
      const T = w.T;
      const cria = (data: Record<string, unknown>) =>
        m.db.regraComissao.create({ data: { tenantId: T, percentualBase: 7, prioridade: 3, ativa: true, descricao: 'original', ...data } });
      const longa = 'x'.repeat(490);
      const alvo = await cria({ nome: 'Escalonada antiga', tipo: 'ESCALONADA', valorMinimo: null, descricao: 'antes do #815' });
      const alvoLonga = await cria({ nome: 'Escalonada longa', tipo: 'ESCALONADA', valorMinimo: null, descricao: longa });
      const comMinimo = await cria({ nome: 'Escalonada boa', tipo: 'ESCALONADA', valorMinimo: 5000 });
      const inactiva = await cria({ nome: 'Escalonada parada', tipo: 'ESCALONADA', valorMinimo: null, ativa: false, descricao: 'parada' });
      const categoria = await cria({ nome: 'Por categoria', tipo: 'POR_CATEGORIA', categoriaId: 'cat-x', valorMinimo: null });
      const fixa = await cria({ nome: 'Fixa', tipo: 'FIXA', valorMinimo: null });

      // A migração corre sobre a base inteira: faz-se numa tx que se desfaz no fim, para não mexer
      // nas regras de outros ficheiros da mesma corrida.
      const DESFAZER = new Error('desfazer-861');
      await expect(
        m.db.$transaction(async (tx: any) => {
          await tx.$executeRawUnsafe(sql);
          const depois = new Map(
            (await tx.regraComissao.findMany({ where: { tenantId: T } })).map((r: any) => [r.id, [r.ativa, r.descricao]]),
          );
          expect(depois.get(alvo.id)).toEqual([false, `${PREFIXO}antes do #815`]);
          const [ativaLonga, descLonga] = depois.get(alvoLonga.id) as [boolean, string];
          expect(ativaLonga).toBe(false);
          expect(descLonga.startsWith(PREFIXO)).toBe(true);
          expect(descLonga.length).toBe(500);
          expect(depois.get(comMinimo.id)).toEqual([true, 'original']);
          expect(depois.get(inactiva.id)).toEqual([false, 'parada']);
          expect(depois.get(categoria.id)).toEqual([true, 'original']);
          expect(depois.get(fixa.id)).toEqual([true, 'original']);
          // Idempotente: uma segunda passagem não prefixa outra vez.
          expect(await tx.$executeRawUnsafe(sql)).toBe(0);
          throw DESFAZER;
        }),
      ).rejects.toBe(DESFAZER);
    });
  });
});
