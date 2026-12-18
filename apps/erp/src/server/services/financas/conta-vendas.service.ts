import 'server-only';
import { Prisma, type ContaVendasCategoria } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import type { Ctx } from '../types';

// ---------------------------------------------------------------------------
// Conta de vendas por família de produtos (#333, modelo PHC; adenda ao ADR-0041 §9).
//
// Estado lido por um predicado de decisão (a conta 71x que a receita de cada linha
// credita), com escritor em produção (`definirContaVendasCategoria`, ecrã
// /contabilidade/configuracoes/contas-vendas-familia). A omissão é a AUSÊNCIA de
// linha: a família credita 711. Quem lê é `resolverContasVendas`, o único
// resolvedor — chamado pela emissão de factura/venda POS (`emitirDocumentoEmTx`), que
// grava a conta de cada linha em `LinhaFatura.contaVendasCodigo`, e pela nota de crédito
// (`emitirNotaCreditoEmTx`), que estorna cada produto na conta gravada na factura
// original (`contasVendasDaFatura`, #917) e só resolve pela regra o que a factura não tem.
// Não o dupliques.
// ---------------------------------------------------------------------------

/** 7.1.1 — Vendas: Mercadorias. A conta de uma família sem configuração (e de linhas sem produto). */
export const CONTA_VENDAS_OMISSAO = '711' as const;

/** Grupo PGC-NIRF que uma família pode creditar (71 — Vendas). */
export const GRUPO_CONTAS_VENDAS = '71';

export interface LinhaContaVendasCategoria {
  categoriaProdutoId: string;
  categoriaNome: string;
  contaId: string | null;
  codigo: string | null;
  nome: string | null;
}

/** Uma linha por família (activas e inactivas, sem as eliminadas), por nome. */
export async function listarContasVendasCategoria(ctx: Ctx): Promise<LinhaContaVendasCategoria[]> {
  const [categorias, mapeamentos] = await Promise.all([
    prisma.categoriaProduto.findMany({
      where: { tenantId: ctx.tenantId, deletedAt: null },
      select: { id: true, nome: true },
      orderBy: { nome: 'asc' },
    }),
    prisma.contaVendasCategoria.findMany({
      where: { tenantId: ctx.tenantId },
      select: { categoriaProdutoId: true, contaId: true },
    }),
  ]);
  const contas = mapeamentos.length
    ? await prisma.contaPGC.findMany({
        where: { tenantId: ctx.tenantId, id: { in: mapeamentos.map((m) => m.contaId) } },
        select: { id: true, codigo: true, nome: true },
      })
    : [];
  const contaPorId = new Map(contas.map((c) => [c.id, c]));
  const contaPorCategoria = new Map(mapeamentos.map((m) => [m.categoriaProdutoId, contaPorId.get(m.contaId)]));

  return categorias.map((c) => {
    const conta = contaPorCategoria.get(c.id);
    return {
      categoriaProdutoId: c.id,
      categoriaNome: c.nome,
      contaId: conta?.id ?? null,
      codigo: conta?.codigo ?? null,
      nome: conta?.nome ?? null,
    };
  });
}

/** Pesquisa para o `ComboboxRemoto`: contas de movimento activas do grupo 71. */
export async function procurarContasVendas(
  q: string,
  ctx: Ctx,
): Promise<Array<{ id: string; codigo: string; nome: string }>> {
  return prisma.contaPGC.findMany({
    where: {
      tenantId: ctx.tenantId,
      codigo: { startsWith: GRUPO_CONTAS_VENDAS },
      aceitaLancamento: true,
      ativo: true,
      ...(q ? { OR: [{ nome: { contains: q, mode: 'insensitive' } }, { codigo: { contains: q } }] } : {}),
    },
    select: { id: true, codigo: true, nome: true },
    orderBy: { codigo: 'asc' },
    take: 30,
  });
}

/**
 * Define (ou, com `contaId: null`, retira — a família volta a 711) a conta de vendas
 * de uma família. A família tem de ser do tenant; a conta, de movimento, activa e do grupo 71.
 */
export async function definirContaVendasCategoria(
  input: { categoriaProdutoId: string; contaId: string | null },
  ctx: Ctx,
): Promise<ContaVendasCategoria | null> {
  const categoria = await prisma.categoriaProduto.findFirst({
    where: { id: input.categoriaProdutoId, tenantId: ctx.tenantId, deletedAt: null },
    select: { id: true },
  });
  if (!categoria) throw new NotFoundError('Família de produtos não encontrada');

  // Escritas SINGULARES de propósito: a audit-extension não vê upsert nem deleteMany.
  const actual = await prisma.contaVendasCategoria.findFirst({
    where: { tenantId: ctx.tenantId, categoriaProdutoId: categoria.id },
    select: { id: true },
  });

  if (input.contaId === null) {
    if (actual) await prisma.contaVendasCategoria.delete({ where: { id: actual.id } });
    return null;
  }

  const conta = await prisma.contaPGC.findFirst({
    where: { id: input.contaId, tenantId: ctx.tenantId },
    select: { id: true, codigo: true, aceitaLancamento: true, ativo: true },
  });
  if (!conta) throw new NotFoundError('Conta PGC não encontrada');
  if (!conta.ativo || !conta.aceitaLancamento || !conta.codigo.startsWith(GRUPO_CONTAS_VENDAS)) {
    throw new BusinessRuleError(
      'CONTA_VENDAS_INVALIDA',
      `A conta ${conta.codigo} não serve de conta de vendas: tem de ser uma conta de movimento activa do grupo ` +
        `${GRUPO_CONTAS_VENDAS} (Vendas).`,
    );
  }

  // ponytail: dois pedidos concorrentes à mesma família sem linha → o segundo create colide no
  // @@unique e falha; é uma acção de configuração rara.
  return actual
    ? prisma.contaVendasCategoria.update({ where: { id: actual.id }, data: { contaId: conta.id } })
    : prisma.contaVendasCategoria.create({
        data: { tenantId: ctx.tenantId, categoriaProdutoId: categoria.id, contaId: conta.id },
      });
}

/**
 * A conta de vendas de cada linha de um documento (uma por linha, pela mesma ordem):
 * `contaVendasCodigo` já fixado na linha (a NC herda-o da factura original, #917) → esse;
 * senão `produtoId` → família → conta configurada; sem produto ou sem configuração → 711.
 * Lê na transacção do chamador; sem produtos por resolver não toca na base.
 */
export async function resolverContasVendas(
  tx: Prisma.TransactionClient,
  linhas: ReadonlyArray<{ produtoId?: string | null; contaVendasCodigo?: string | null }>,
  ctx: Ctx,
): Promise<string[]> {
  const produtoIds = [
    ...new Set(linhas.filter((l) => !l.contaVendasCodigo).map((l) => l.produtoId).filter((id): id is string => !!id)),
  ];
  const contaPorProduto = new Map<string, string>();

  if (produtoIds.length) {
    const mapeamentos = await tx.contaVendasCategoria.findMany({
      where: { tenantId: ctx.tenantId },
      select: { categoriaProdutoId: true, contaId: true },
    });
    if (mapeamentos.length) {
      const [produtos, contas] = await Promise.all([
        tx.produto.findMany({
          where: { tenantId: ctx.tenantId, id: { in: produtoIds } },
          select: { id: true, categoriaId: true },
        }),
        tx.contaPGC.findMany({
          where: { tenantId: ctx.tenantId, id: { in: mapeamentos.map((m) => m.contaId) } },
          select: { id: true, codigo: true },
        }),
      ]);
      const codigoPorConta = new Map(contas.map((c) => [c.id, c.codigo]));
      const codigoPorCategoria = new Map(
        mapeamentos.map((m) => [m.categoriaProdutoId, codigoPorConta.get(m.contaId)] as const),
      );
      for (const p of produtos) {
        const codigo = codigoPorCategoria.get(p.categoriaId);
        if (codigo) contaPorProduto.set(p.id, codigo);
      }
    }
  }

  return linhas.map(
    (l) => l.contaVendasCodigo || (l.produtoId && contaPorProduto.get(l.produtoId)) || CONTA_VENDAS_OMISSAO,
  );
}

/**
 * #917 — a conta de vendas que a factura creditou, por produto, tal como ficou gravada nas
 * linhas na emissão (`LinhaFatura.contaVendasCodigo`). A NC sobre essa factura estorna a receita
 * de cada produto nessa conta, não na que o mapeamento der no acto da NC. Produtos que a factura
 * não tem (ou linhas sem conta gravada) ficam de fora — seguem a regra em vigor.
 */
export async function contasVendasDaFatura(
  tx: Prisma.TransactionClient,
  faturaId: string,
  ctx: Ctx,
): Promise<Map<string, string>> {
  const linhas = await tx.linhaFatura.findMany({
    where: { tenantId: ctx.tenantId, faturaId, produtoId: { not: null }, contaVendasCodigo: { not: null } },
    select: { produtoId: true, contaVendasCodigo: true },
  });
  return new Map(linhas.map((l) => [l.produtoId!, l.contaVendasCodigo!]));
}

/**
 * Reparte o subtotal (base sem IVA) das linhas pelas contas de `contas` (uma por linha, a saída
 * de `resolverContasVendas`). Σ valores = Σ subtotais. Uma entrada por conta, pela ordem da
 * primeira linha que a usa.
 */
export function agruparReceitasPorConta(
  linhas: ReadonlyArray<{ subtotal: Prisma.Decimal.Value }>,
  contas: readonly string[],
): Array<{ contaCodigo: string; valor: Prisma.Decimal }> {
  const porConta = new Map<string, Prisma.Decimal>();
  linhas.forEach((l, i) => {
    const codigo = contas[i];
    porConta.set(codigo, (porConta.get(codigo) ?? new Prisma.Decimal(0)).plus(new Prisma.Decimal(l.subtotal)));
  });
  return [...porConta].map(([contaCodigo, valor]) => ({ contaCodigo, valor }));
}
