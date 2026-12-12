/**
 * Oráculo #811 — um tenant `perf-*` do seed de volume consegue vender no POS.
 *
 * O cenário k6 `perf/k6/scenarios/pos-venda.js` chama a action `criarVenda` sem `clienteId`
 * contra os tenants do seed de volume. Desde o ADR-0041 §2 a venda anónima factura contra o
 * Consumidor Final do tenant; um tenant sem ele recusa TODAS as vendas (`ok:false` com 200,
 * que o `http_req_failed` do k6 não vê) e a «linha de base» mede recusas.
 *
 * Contra Postgres real (Testcontainers):
 *   - corre o seed de volume REAL para um tenant — `seedTenantBase` + `seedTenantBulk`, o que
 *     `prisma/seed/volume/index.ts` faz por tenant (volumes mínimos; o catálogo, o stock e o
 *     exercício/períodos de que a venda depende vêm do bulk);
 *   - faz a MESMA venda do cenário k6 (ids derivados como o k6 os deriva, `cuidLike(chave(…))`,
 *     o mesmo input) pelo caminho da action: `CreateVendaSchema` → `vendaService.criar` dentro
 *     de `runWithTenantContext`. Só `@/lib/auth` é dobrado.
 *
 * Requer: Docker em execução + @testcontainers/postgresql
 * Degrada graciosamente: SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { Prisma } from '@prisma/client';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

const dec = (v: unknown) => new Prisma.Decimal(String(v));

// Índice fora dos que os perfis usam (1..50) e dos slugs que outros testes reservam.
const INDICE = 811;

describe.skipIf(skip)('#811 — venda POS do cenário k6 num tenant do seed de volume (Testcontainers)', () => {
  let db: any;
  let base: import('../../prisma/seed/volume/base').TenantBase;
  let cuidLike: (typeof import('../../prisma/seed/volume/id'))['cuidLike'];
  let chave: (typeof import('../../prisma/seed/volume/id'))['chave'];

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ cuidLike, chave } = await import('../../prisma/seed/volume/id'));
    const { seedTenantBase } = await import('../../prisma/seed/volume/base');
    const { seedTenantBulk } = await import('../../prisma/seed/volume/bulk');
    const { volumesEscalados } = await import('../../prisma/seed/volume/config');

    // Volumes mínimos: o cenário usa os produtos 1..49 (`41 + iter % 9`), logo 50 produtos.
    const volumes = { ...volumesEscalados(0.001), produtos: 50 };
    base = await seedTenantBase(db, INDICE, volumes.colaboradores);
    await seedTenantBulk(db, base, volumes);
  }, 300_000);

  it('o tenant tem o Consumidor Final', async () => {
    const { CLIENTE_CONSUMIDOR_FINAL } = await import('@/lib/consumidor-final');
    expect(CLIENTE_CONSUMIDOR_FINAL.codigo).toBe('CF-000000');
    const cf = await db.cliente.findMany({ where: { tenantId: base.tenantId, codigo: 'CF-000000' } });
    expect(cf, 'Consumidor Final do tenant perf').toHaveLength(1);
  });

  it('a venda do cenário k6 (sem cliente) passa e sai Factura-Recibo contra o Consumidor Final', async () => {
    const { runWithTenantContext } = await import('@/server/db/tenant-extension');
    const { vendaService } = await import('@/server/services/comercial');
    const { CreateVendaSchema } = await import('@/lib/validations/vendas');

    const slug = base.slug;
    const iter = 0; // `__ITER` da primeira iteração do VU
    const p1 = cuidLike(chave(slug, 'produto', 1 + (iter % 40)));
    const p2 = cuidLike(chave(slug, 'produto', 41 + (iter % 9)));
    // Input literal de perf/k6/scenarios/pos-venda.js (com os ids do manifesto).
    const input = {
      origem: 'POS',
      vendedorId: base.adminUserId,
      sessaoPOSId: base.sessaoPOSId,
      sessaoCaixaId: base.sessaoCaixaId,
      localizacaoOrigemId: base.localizacaoLojaId,
      itens: [
        { produtoId: p1, nomeProduto: 'Produto Perf A', quantidade: 1, precoUnitario: 100.0, desconto: 0, taxaIva: 0.16 },
        { produtoId: p2, nomeProduto: 'Produto Perf B', quantidade: 2, precoUnitario: 250.0, desconto: 0, taxaIva: 0.16 },
      ],
      pagamentos: [{ tipo: 'DINHEIRO', valor: 696.0 }],
    };

    const ctx = { tenantId: base.tenantId, userId: base.adminUserId };
    const antes = await db.venda.count({ where: { tenantId: base.tenantId } });

    const parsed = CreateVendaSchema.parse(input);
    const row: { id: string } = await runWithTenantContext(ctx, () => vendaService.criar(parsed, ctx));

    expect(await db.venda.count({ where: { tenantId: base.tenantId } })).toBe(antes + 1);

    const venda = await db.venda.findFirst({ where: { id: row.id, tenantId: base.tenantId } });
    expect(venda, 'venda gravada').not.toBeNull();
    expect(dec(venda.total).equals(dec('696.00'))).toBe(true);

    const cf = await db.cliente.findFirst({ where: { tenantId: base.tenantId, codigo: 'CF-000000' } });
    expect(cf, 'Consumidor Final').not.toBeNull();
    // A venda fica anónima; quem leva o Consumidor Final é o documento (ADR-0041 §2).
    expect(venda.clienteId).toBeNull();

    expect(venda.faturaId, 'Venda.faturaId').toBeTruthy();
    const fatura = await db.fatura.findFirst({
      where: { id: venda.faturaId, tenantId: base.tenantId },
      include: { serieDocumento: true },
    });
    expect(fatura, 'documento da venda').not.toBeNull();
    expect(fatura.vendaId).toBe(venda.id);
    expect(fatura.clienteId).toBe(cf.id);
    expect(fatura.serieDocumento.tipo).toBe('FATURA_RECIBO');
    expect(fatura.status).toBe('PAGA');
    expect(dec(fatura.total).equals(dec('696.00'))).toBe(true);
    expect(fatura.lancamentoId, 'Fatura.lancamentoId').toBeTruthy();
  });
});
