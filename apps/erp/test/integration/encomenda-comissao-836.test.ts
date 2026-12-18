/**
 * Oráculo #836 — converter uma encomenda em venda gera a comissão do vendedor, como a venda POS
 * (spec 10 R4.2; decisão registada na issue).
 *
 * Contrato:
 *   1. Encomenda com vendedor ligado a um utilizador → `Venda.vendedorId` = esse `User.id` (nunca o
 *      id do `Vendedor`) e UMA `Comissao` PENDENTE com `vendaId` = a venda, `vendedorId` = o User,
 *      base = total da encomenda e valor pela regra activa.
 *   2. Encomenda sem vendedor → venda e comissão de quem converte (como o operador do POS).
 *   3. Vendedor sem utilizador → `Venda.vendedorId` = quem converte e NENHUMA comissão (não se paga
 *      a quem converte uma venda que é de outro).
 *   4. A comissão aparece em `vendedorService.listarComissoes` do vendedor.
 *
 * Requer: Docker em execução + @testcontainers/postgresql
 * Degrada graciosamente: SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({ auth: async () => ({ user: { emailVerificado: true } }) }));

describe.skipIf(skip)('encomenda: converter em venda gera a comissão do vendedor (#836)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let encomendaService: any;
  let vendedorService: any;
  let CreateEncomendaSchema: (typeof import('@/lib/validations/vendas'))['CreateEncomendaSchema'];

  const sufixo = Date.now();
  const TENANT = `tenant-enc-com-836-${sufixo}`;
  const OPERADOR = `cuenccom836op${sufixo}`;
  const VENDEDOR_USER = `cuenccom836vd${sufixo}`;
  const ctx = { tenantId: TENANT, userId: OPERADOR };

  let produtoId: string;
  let localizacaoId: string;
  let clienteId: string;
  let vendedorComUserId: string;
  let vendedorSemUserId: string;

  const fx = (v: unknown) => Number(String(v)).toFixed(2);

  /** Encomenda CONFIRMADA: 2 × 1000 + 16% → total 2320,00. */
  async function converterEncomenda(vendedorId?: string) {
    const input = CreateEncomendaSchema.parse({
      clienteId,
      ...(vendedorId && { vendedorId }),
      itens: [{ produtoId, nomeProduto: 'Artigo', quantidade: 2, precoUnitario: 1000, desconto: 0, taxaIva: 0.16 }],
    });
    const row: any = await runCtx(ctx, () => encomendaService.criar(input, ctx));
    await runCtx(ctx, () =>
      encomendaService.transitar({ encomendaId: row.id, paraStatus: 'CONFIRMADA', localizacaoId }, ctx),
    );
    const r: any = await runCtx(ctx, () =>
      encomendaService.converterEmVenda(row.id, [{ tipo: 'TRANSFERENCIA', valor: 2320 }], ctx, {}),
    );
    const venda = await db.venda.findFirst({ where: { id: r.vendaId, tenantId: TENANT } });
    const comissoes = await db.comissao.findMany({ where: { tenantId: TENANT, vendaId: r.vendaId } });
    return { venda, comissoes };
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ encomendaService, vendedorService } = (await import('@/server/services/comercial')) as any);
    ({ CreateEncomendaSchema } = await import('@/lib/validations/vendas'));
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({
      data: { id: TENANT, nome: 'Tenant encomenda comissão #836', slug: `enc-com-836-${sufixo}`, nuit: await nuitUnico(db) },
    });
    for (const [id, nome] of [
      [OPERADOR, 'Operador 836'],
      [VENDEDOR_USER, 'Vendedora 836'],
    ]) {
      await db.user.create({
        data: { id, tenantId: TENANT, email: `${id}@test.mz`, nome, keycloakSub: `kc-${id}` },
      });
    }
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    const cat = await db.categoriaProduto.create({ data: { tenantId: TENANT, nome: 'Mercadorias' } });
    const produto = await db.produto.create({
      data: {
        tenantId: TENANT,
        sku: `SKU-ENC-COM-836-${sufixo}`,
        nome: 'Artigo 836',
        categoriaId: cat.id,
        unidadeMedida: 'UN',
        precoVenda: 1000,
        precoCompra: 500,
        margemLucro: 0.3,
        taxaIva: 0.16,
      },
    });
    const loc = await db.localizacao.create({
      data: { tenantId: TENANT, codigo: `ARM-ENC-COM-836-${sufixo}`, nome: 'Armazém', tipo: 'ARMAZEM', ativa: true },
    });
    await db.saldoStock.create({
      data: { tenantId: TENANT, produtoId: produto.id, varianteProdutoId: '', localizacaoId: loc.id, saldo: 10_000, saldoReservado: 0 },
    });
    const cliente = await db.cliente.create({
      data: {
        tenantId: TENANT,
        nome: 'Cliente 836',
        tipo: 'JURIDICA',
        nuit: '400008361',
        email: `cli-enc-com-836-${sufixo}@test.mz`,
        telefone: '840008361',
        codigo: `CLI-ENC-COM-836-${sufixo}`,
      },
    });
    // Regra global de 5% sobre o valor da venda.
    await db.regraComissao.create({
      data: { tenantId: TENANT, nome: 'Geral 5%', tipo: 'FIXA', percentualBase: 5, descricao: 'geral', ativa: true, prioridade: 1 },
    });
    const vComUser = await db.vendedor.create({ data: { tenantId: TENANT, nome: 'Vendedora 836', userId: VENDEDOR_USER } });
    const vSemUser = await db.vendedor.create({ data: { tenantId: TENANT, nome: 'Vendedor sem conta 836' } });

    produtoId = produto.id;
    localizacaoId = loc.id;
    clienteId = cliente.id;
    vendedorComUserId = vComUser.id;
    vendedorSemUserId = vSemUser.id;
  }, 120_000);

  it('1: vendedor com utilizador → venda e comissão PENDENTE do User, pela regra activa', async () => {
    const { venda, comissoes } = await converterEncomenda(vendedorComUserId);

    expect(venda.vendedorId, 'Venda.vendedorId é o User, não o Vendedor').toBe(VENDEDOR_USER);
    expect(comissoes, 'uma comissão pela venda').toHaveLength(1);
    expect(comissoes[0].vendedorId).toBe(VENDEDOR_USER);
    expect(comissoes[0].status).toBe('PENDENTE');
    expect(fx(comissoes[0].valorBase)).toBe('2320.00');
    expect(fx(comissoes[0].valorComissao)).toBe('116.00');
  });

  it('2: encomenda sem vendedor → venda e comissão de quem converte', async () => {
    const { venda, comissoes } = await converterEncomenda();

    expect(venda.vendedorId).toBe(OPERADOR);
    expect(comissoes).toHaveLength(1);
    expect(comissoes[0].vendedorId).toBe(OPERADOR);
  });

  it('3: vendedor sem utilizador → venda de quem converte e nenhuma comissão', async () => {
    const { venda, comissoes } = await converterEncomenda(vendedorSemUserId);

    expect(venda.vendedorId).toBe(OPERADOR);
    expect(comissoes).toHaveLength(0);
  });

  it('4: a comissão aparece na lista de comissões do vendedor', async () => {
    const lista: any = await runCtx(ctx, () => vendedorService.listarComissoes(vendedorComUserId, { take: 50 }, ctx));
    expect(lista.items.length).toBeGreaterThanOrEqual(1);
    expect(lista.items.every((c: any) => c.vendedorId === VENDEDOR_USER)).toBe(true);
  });
});
