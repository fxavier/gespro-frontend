/**
 * Oráculo — issue #659 (segunda parte): as escritas do inventário gravavam chaves estrangeiras
 * vindas do cliente sem confirmar que pertencem ao tenant da sessão. As FKs entre domínios são
 * escalares (sem `@relation`) e as relações dentro do domínio só exigem que a linha exista — em
 * nenhum dos casos a base sabe de tenants.
 *
 * Contrato, para cada escrita: o tenant A (sessão) que aponta para um registo do tenant B recebe
 * `NAO_ENCONTRADO` (404, nunca 403) e nada muda — nenhuma linha nasce em A e a linha que A tentou
 * editar fica como estava. O controlo positivo (FKs do próprio tenant) continua a passar.
 *
 * Sessão (`@/lib/auth`) e `next/cache` são os únicos duplos; actions, serviços e Postgres são reais.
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

type Resultado<T = any> = { ok: boolean; data?: T; error?: { code: string; message: string } };
type Action = (input: unknown) => Promise<Resultado>;

describe.skipIf(skip)('Inventário — FKs de outro tenant (#659)', () => {
  let db: any;
  let actions: Record<string, Action>;

  const sufixo = Date.now();
  const A = `tenant-ref-659-a-${sufixo}`;
  const B = `tenant-ref-659-b-${sufixo}`;
  let seq = 0;

  /** Um registo de cada tipo referenciável, por tenant. */
  type Mundo = {
    user: string; fornecedor: string; departamento: string; projeto: string;
    localizacao: string; categoriaAtivo: string; categoriaProduto: string; produto: string; ativo: string;
  };
  const m: Record<string, Mundo> = {};

  const action = (nome: string): Action => {
    const fn = actions[nome];
    expect(typeof fn, `${nome} não está exportada`).toBe('function');
    return fn;
  };

  async function recusa(nome: string, input: unknown) {
    const r = await action(nome)(input);
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.error?.code, JSON.stringify(r)).toBe('NAO_ENCONTRADO');
  }

  async function aceita(nome: string, input: unknown) {
    const r = await action(nome)(input);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.data;
  }

  async function semearTenant(tenantId: string, tag: string): Promise<Mundo> {
    await db.tenant.create({
      data: { id: tenantId, nome: `Tenant #659 ref ${tag}`, slug: `ref-659-${tag}-${sufixo}`, nuit: await nuitUnico(db) },
    });
    const user = (
      await db.user.create({
        data: {
          tenantId, email: `ref-659-${tag}-${sufixo}@test.mz`, nome: `Utilizador ${tag}`,
          keycloakSub: `kc-ref-659-${tag}-${sufixo}`,
        },
      })
    ).id;
    const fornecedor = (
      await db.fornecedor.create({
        data: {
          tenantId, codigo: `F-659-${tag}`, nome: `Fornecedor ${tag}`, tipo: 'PESSOA_JURIDICA',
          nuit: await nuitUnico(db), email: `forn-659-${tag}-${sufixo}@test.mz`,
        },
      })
    ).id;
    const departamento = (
      await db.departamento.create({ data: { tenantId, codigo: `D-659-${tag}`, nome: `Departamento ${tag}` } })
    ).id;
    const projeto = (
      await db.projeto.create({
        data: {
          tenantId, codigo: `P-659-${tag}`, nome: `Projecto ${tag}`, tipo: 'INTERNO', status: 'PLANEAMENTO',
          prioridade: 'MEDIA', dataInicio: new Date('2026-01-01T10:00:00Z'), dataFimPrevista: new Date('2026-12-01T10:00:00Z'),
        },
      })
    ).id;
    const localizacao = (
      await db.localizacao.create({ data: { tenantId, codigo: `L-659-${tag}`, nome: `Sala ${tag}`, tipo: 'SALA', ativa: true } })
    ).id;
    const categoriaAtivo = (
      await db.categoriaAtivo.create({ data: { tenantId, codigo: `CA-659-${tag}`, nome: `Equipamento ${tag}`, vidaUtilAnos: 4 } })
    ).id;
    const categoriaProduto = (await db.categoriaProduto.create({ data: { tenantId, nome: `Categoria 659 ${tag}` } })).id;
    const produto = (
      await db.produto.create({
        data: {
          tenantId, sku: `SKU-659-${tag}-${sufixo}`, nome: `Produto ${tag}`, categoriaId: categoriaProduto,
          unidadeMedida: 'UN', precoVenda: 100, precoCompra: 50, margemLucro: 1,
        },
      })
    ).id;
    const ativo = (
      await db.ativo.create({
        data: {
          tenantId, codigoInterno: `AT-659-${tag}-${sufixo}`, nome: `Activo ${tag}`, categoriaId: categoriaAtivo,
          localizacaoId: localizacao, dataAquisicao: new Date('2025-01-10T10:00:00Z'), valorCompra: 10000,
          vidaUtilAnos: 4, metodoAmortizacao: 'LINEAR', estado: 'EM_USO', criadoPor: user,
        },
      })
    ).id;
    return { user, fornecedor, departamento, projeto, localizacao, categoriaAtivo, categoriaProduto, produto, ativo };
  }

  const manutencaoBase = () => ({
    ativoId: m[A].ativo,
    tipo: 'PREVENTIVA',
    dataAgendada: '2026-12-20',
    titulo: `Revisão #659 ${++seq}`,
    descricao: 'Revisão periódica',
  });

  const ativoBase = () => ({
    codigoInterno: `AT-659-novo-${sufixo}-${++seq}`,
    nome: `Activo novo ${seq}`,
    categoriaId: m[A].categoriaAtivo,
    localizacaoId: m[A].localizacao,
    dataAquisicao: '2026-01-15',
    valorCompra: 5000,
    vidaUtilAnos: 3,
  });

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    actions = (await import('@/server/actions/inventario.actions')) as unknown as typeof actions;
    m[A] = await semearTenant(A, 'a');
    m[B] = await semearTenant(B, 'b');
  }, 120_000);

  beforeEach(() => {
    h.sessao = {
      user: {
        id: m[A].user,
        tenantId: A,
        permissions: [
          'inventario:read', 'inventario:write', 'inventario:admin', 'inventario:contagens:abrir',
          'ativos:read', 'ativos:write', 'ativos:admin', 'produtos:read', 'produtos:write',
        ],
        acesso: 'aberto',
      },
    };
  });

  // ─── Manutenção ──────────────────────────────────────────────────────────────

  describe('manutenção de activo', () => {
    it.each([
      ['fornecedorId', 'fornecedor'],
      ['tecnicoId', 'user'],
      ['responsavelId', 'user'],
    ] as const)('criar com %s de outro tenant → NAO_ENCONTRADO, nada é criado', async (campo, tipo) => {
      const antes = await db.manutencaoAtivo.count({ where: { tenantId: A } });
      await recusa('criarManutencaoAction', { ...manutencaoBase(), [campo]: m[B][tipo] });
      expect(await db.manutencaoAtivo.count({ where: { tenantId: A } })).toBe(antes);
    });

    it.each([
      ['fornecedorId', 'fornecedor'],
      ['tecnicoId', 'user'],
      ['responsavelId', 'user'],
    ] as const)('actualizar com %s de outro tenant → NAO_ENCONTRADO, linha inalterada', async (campo, tipo) => {
      const criada = await aceita('criarManutencaoAction', manutencaoBase());
      await recusa('actualizarManutencaoAction', { id: criada.id, data: { [campo]: m[B][tipo], titulo: 'Mudado' } });
      const depois = await db.manutencaoAtivo.findUnique({ where: { id: criada.id } });
      expect(depois[campo]).toBeNull();
      expect(depois.titulo).toBe(criada.titulo);
    });

    it('controlo: FKs do próprio tenant são aceites', async () => {
      const criada = await aceita('criarManutencaoAction', {
        ...manutencaoBase(), fornecedorId: m[A].fornecedor, tecnicoId: m[A].user, responsavelId: m[A].user,
      });
      expect(criada.fornecedorId).toBe(m[A].fornecedor);
      const actualizada = await aceita('actualizarManutencaoAction', { id: criada.id, data: { tecnicoId: m[A].user } });
      expect(actualizada.tecnicoId).toBe(m[A].user);
    });
  });

  // ─── Activos ─────────────────────────────────────────────────────────────────

  describe('activo', () => {
    const casos = [
      ['categoriaId', 'categoriaAtivo'],
      ['localizacaoId', 'localizacao'],
      ['fornecedorId', 'fornecedor'],
      ['responsavelId', 'user'],
      ['departamentoId', 'departamento'],
      ['projetoId', 'projeto'],
    ] as const;

    it.each(casos)('criar com %s de outro tenant → NAO_ENCONTRADO, nada é criado', async (campo, tipo) => {
      const antes = await db.ativo.count({ where: { tenantId: A } });
      await recusa('criarAtivoAction', { ...ativoBase(), [campo]: m[B][tipo] });
      expect(await db.ativo.count({ where: { tenantId: A } })).toBe(antes);
    });

    it.each(casos)('actualizar com %s de outro tenant → NAO_ENCONTRADO, linha inalterada', async (campo, tipo) => {
      const antes = await db.ativo.findUnique({ where: { id: m[A].ativo } });
      await recusa('actualizarAtivoAction', { id: m[A].ativo, data: { [campo]: m[B][tipo], nome: 'Mudado' } });
      const depois = await db.ativo.findUnique({ where: { id: m[A].ativo } });
      expect(depois[campo]).toBe(antes[campo]);
      expect(depois.nome).toBe(antes.nome);
    });

    it('controlo: criar com todas as FKs do próprio tenant é aceite', async () => {
      const criado = await aceita('criarAtivoAction', {
        ...ativoBase(), fornecedorId: m[A].fornecedor, responsavelId: m[A].user,
        departamentoId: m[A].departamento, projetoId: m[A].projeto,
      });
      expect(criado.projetoId).toBe(m[A].projeto);
    });

    it('categoria de activo com categoria-mãe de outro tenant → NAO_ENCONTRADO', async () => {
      const antes = await db.categoriaAtivo.count({ where: { tenantId: A } });
      await recusa('criarCategoriaAtivoAction', {
        codigo: `CA-659-f-${++seq}`, nome: 'Filha', vidaUtilAnos: 3, categoriaPaiId: m[B].categoriaAtivo,
      });
      expect(await db.categoriaAtivo.count({ where: { tenantId: A } })).toBe(antes);
      await recusa('actualizarCategoriaAtivoAction', { id: m[A].categoriaAtivo, data: { categoriaPaiId: m[B].categoriaAtivo } });
      expect((await db.categoriaAtivo.findUnique({ where: { id: m[A].categoriaAtivo } })).categoriaPaiId).toBeNull();
    });

    it('confirmar movimentação com «confirmada por» de outro tenant → NAO_ENCONTRADO, por confirmar', async () => {
      const mov = await db.movimentacaoAtivo.create({
        data: {
          tenantId: A, ativoId: m[A].ativo, tipo: 'AJUSTE', dataMovimentacao: new Date(),
          motivo: '#659', criadoPor: m[A].user,
        },
      });
      await recusa('confirmarMovimentacaoAtivoAction', { movimentacaoId: mov.id, confirmadaPor: m[B].user });
      expect((await db.movimentacaoAtivo.findUnique({ where: { id: mov.id } })).confirmada).toBe(false);
    });
  });

  // ─── Catálogo e stock ────────────────────────────────────────────────────────

  describe('catálogo e stock', () => {
    it('produto com categoria de outro tenant → NAO_ENCONTRADO (criar e actualizar)', async () => {
      const antes = await db.produto.count({ where: { tenantId: A } });
      await recusa('criarProdutoAction', {
        sku: `SKU-659-novo-${sufixo}-${++seq}`, nome: 'Novo', categoriaId: m[B].categoriaProduto,
        unidadeMedida: 'UN', precoVenda: 10, precoCompra: 5, taxaIva: 0.16,
      });
      expect(await db.produto.count({ where: { tenantId: A } })).toBe(antes);
      await recusa('actualizarProdutoAction', { id: m[A].produto, data: { categoriaId: m[B].categoriaProduto } });
      expect((await db.produto.findUnique({ where: { id: m[A].produto } })).categoriaId).toBe(m[A].categoriaProduto);
    });

    it.each([
      ['localizacaoPaiId', 'localizacao'],
      ['responsavelId', 'user'],
    ] as const)('localização com %s de outro tenant → NAO_ENCONTRADO (criar e actualizar)', async (campo, tipo) => {
      const antes = await db.localizacao.count({ where: { tenantId: A } });
      await recusa('criarLocalizacaoAction', { codigo: `L-659-n${++seq}`, nome: 'Nova', tipo: 'SALA', [campo]: m[B][tipo] });
      expect(await db.localizacao.count({ where: { tenantId: A } })).toBe(antes);
      await recusa('actualizarLocalizacaoAction', { id: m[A].localizacao, data: { [campo]: m[B][tipo] } });
      expect((await db.localizacao.findUnique({ where: { id: m[A].localizacao } }))[campo]).toBeNull();
    });

    it.each([
      ['produtoId', 'produto'],
      ['localizacaoDestinoId', 'localizacao'],
    ] as const)('entrada de stock com %s de outro tenant → NAO_ENCONTRADO, sem saldo nem movimento', async (campo, tipo) => {
      const input = { produtoId: m[A].produto, localizacaoDestinoId: m[A].localizacao, quantidade: 5, [campo]: m[B][tipo] };
      await recusa('registarEntradaStockAction', input);
      expect(await db.saldoStock.count({ where: { tenantId: A } })).toBe(0);
      expect(await db.movimentoStock.count({ where: { tenantId: A } })).toBe(0);
    });
  });

  // ─── Contagens e inventário físico ───────────────────────────────────────────

  describe('contagem de stock e inventário físico', () => {
    it.each([
      ['localizacaoId', 'localizacao'],
      ['categoriaId', 'categoriaProduto'],
      ['responsavelId', 'user'],
    ] as const)('abrir contagem com %s de outro tenant → NAO_ENCONTRADO, nada é criado', async (campo, tipo) => {
      await recusa('abrirContagemAction', { responsavelId: m[A].user, [campo]: m[B][tipo] });
      expect(await db.contagemStock.count({ where: { tenantId: A } })).toBe(0);
    });

    it.each([
      ['localizacaoId', 'localizacao', false],
      ['responsavelId', 'user', false],
      ['localizacoesIncluidas', 'localizacao', true],
      ['categoriasIncluidas', 'categoriaAtivo', true],
    ] as const)('criar inventário físico com %s de outro tenant → NAO_ENCONTRADO', async (campo, tipo, lista) => {
      const antes = await db.inventarioFisico.count({ where: { tenantId: A } });
      await recusa('criarInventarioFisicoAction', {
        codigo: `INV-659-${++seq}`, titulo: 'Inventário', dataInicio: '2026-12-01', responsavelId: m[A].user,
        [campo]: lista ? [m[B][tipo]] : m[B][tipo],
      });
      expect(await db.inventarioFisico.count({ where: { tenantId: A } })).toBe(antes);
    });

    it('adicionar à equipa um utilizador ou local de outro tenant → NAO_ENCONTRADO, equipa vazia', async () => {
      const inv = await aceita('criarInventarioFisicoAction', {
        codigo: `INV-659-${++seq}`, titulo: 'Inventário', dataInicio: '2026-12-01', responsavelId: m[A].user,
        localizacoesIncluidas: [m[A].localizacao], categoriasIncluidas: [m[A].categoriaAtivo],
      });
      await recusa('adicionarMembroInventarioAction', { inventarioId: inv.id, userId: m[B].user });
      await recusa('adicionarMembroInventarioAction', {
        inventarioId: inv.id, userId: m[A].user, localizacoesAtribuidas: [m[B].localizacao],
      });
      expect(await db.membroEquipeInventario.count({ where: { inventarioId: inv.id } })).toBe(0);
      await aceita('adicionarMembroInventarioAction', {
        inventarioId: inv.id, userId: m[A].user, localizacoesAtribuidas: [m[A].localizacao],
      });
      expect(await db.membroEquipeInventario.count({ where: { inventarioId: inv.id } })).toBe(1);
    });
  });
});
