/**
 * Seed de demonstração — o que faltava à área comercial / facturação / POS / caixa do `demo`.
 *
 * Depois do `demo-vendas` (funil) e do `demo-contabilidade` (reflexo nos livros) continuavam
 * vazios os ecrãs de proformas, notas de crédito e de débito, devoluções, trocas, terminais POS,
 * meios de pagamento do POS, contas de vendas por família, movimentos de caixa, reservas de stock
 * e variantes de produto. Este módulo preenche-os.
 *
 * Escreve PELOS SERVIÇOS — as mesmas funções que as Server Actions chamam —, cada acto pelo
 * utilizador demo que o faria (operador no caixa e nas devoluções, gestor nas aprovações e
 * encomendas, financeiro nas notas). Numeração sempre pela série, lançamentos pelo contrato do
 * WS D. A única escrita directa é `TerminalPOS`: tabela de configuração pura sem serviço nem
 * ecrã de gestão (o caixa só a lê, #267).
 *
 * ── Travão de e-mail ────────────────────────────────────────────────────────────────────────
 * A emissão de documentos fiscais exige e-mail confirmado (`exigirEmailConfirmadoParaEmitir`),
 * lido da sessão — que um seed não tem. Os núcleos `…EmTx` não aplicam o travão: é do chamador.
 * Este chamador decide-o pela fonte da verdade da identidade: o utilizador por quem emite tem de
 * ter `emailVerified: true` no realm (`infra/keycloak/realm-gespro.json`), senão o seed falha.
 *
 * ── Correcções com lançamento e os oráculos golden ─────────────────────────────────────────
 * NC, ND, devolução processada com factura e troca LANÇAM na contabilidade. Os oráculos golden
 * da spec 22 / ADR-0040 (`test/integration/financas-golden/`) semeiam este mesmo `demo` com o
 * relógio em 2026-09-23 e trancam, lançamento a lançamento, o movimento de 2026-01 a 2026-09 (e
 * a projecção sobre as facturas desse dia). Por isso estas correcções nunca se datam antes de
 * `PISO_CORRECCOES` (1 de Outubro de 2026, Maputo), e — porque datar no futuro partiria a ordem
 * cronológica das séries para a UI (#731) — se o relógio ainda não passou o piso não se semeiam.
 * Na prática o piso só actua sob o relógio ancorado dos oráculos; num `pnpm db:seed` real
 * (depois de Outubro de 2026) as correcções caem nos últimos ~35 dias e são todas criadas.
 *
 * ── Idempotência ────────────────────────────────────────────────────────────────────────────
 * Por contagem, bloco a bloco (não há chave natural estável): cada bloco só corre se a sua
 * tabela estiver vazia. Os terminais vão por `upsert` do código.
 *
 * ── Convivência com os E2E ──────────────────────────────────────────────────────────────────
 * Nada datado hoje nem no futuro (as listas ordenadas por data mostram primeiro o que o E2E
 * acabou de emitir); nenhum caixa fica ABERTO; os SKU que os E2E vendem ou reservam
 * (`SKU_DOS_E2E`) não são reservados, devolvidos nem trocados; EMOLA fica sem conta (o E2E 55
 * toma-a e devolve-a); as famílias apontam todas para 711 (o crédito das vendas não muda).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { runWithTenantContext } from '../../src/server/db/tenant-extension';
import { prismaBase } from '../../src/server/db/client';
import { devolucaoService, encomendaService, trocaService } from '../../src/server/services/comercial';
import {
  abrirSessao,
  fecharSessao,
  registarReforco,
  registarSangria,
} from '../../src/server/services/financas/caixa.service';
import {
  aceitarProforma,
  cancelarNotaCredito,
  cancelarNotaDebito,
  cancelarProforma,
  criarProforma,
  emitirNotaCreditoAvulsaEmTx,
  emitirNotaDebitoEmTx,
  enviarProforma,
  liquidarNotaCredito,
  liquidarNotaDebito,
} from '../../src/server/services/financas/faturacao.service';
import { definirContaMeioPagamentoPOS } from '../../src/server/services/financas/meio-pagamento.service';
import { definirContaVendasCategoria, CONTA_VENDAS_OMISSAO } from '../../src/server/services/financas/conta-vendas.service';
import { criarVariante } from '../../src/server/services/inventario/catalogo.service';
import {
  CriarProformaSchema,
  EmitirNotaCreditoSchema,
  EmitirNotaDebitoSchema,
  LiquidarNotaCreditoSchema,
  LiquidarNotaDebitoSchema,
} from '../../src/lib/validations/faturacao';
import { CreateDevolucaoSchema, CreateEncomendaSchema, CreateTrocaSchema } from '../../src/lib/validations/vendas';
import { AbrirSessaoCaixaSchema, FecharSessaoCaixaSchema, ReforcoSchema, SangriaSchema } from '../../src/lib/validations/caixa';
import { VarianteProdutoCreateSchema } from '../../src/lib/validations/produtos';
import { calcularTotaisVendaPOS } from '../../src/lib/vendas-totais';
import { CLIENTE_CONSUMIDOR_FINAL } from '../../src/lib/consumidor-final';

const TAG = '[seed:demo-comercial-extra]';
const DIA = 24 * 60 * 60 * 1000;

/** 2026-10-01 00:00 em Maputo (UTC+2). Ver o cabeçalho: nenhuma correcção com lançamento antes disto. */
export const PISO_CORRECCOES = new Date('2026-09-30T22:00:00.000Z');

/** Produtos que os E2E vendem, reservam ou cujo preço afirmam — fora de reservas, devoluções e trocas. */
const SKU_DOS_E2E = new Set(['PAP-004', 'ELE-004', 'ELE-006', 'TONER-001']);

type Ctx = { tenantId: string; userId: string };

/** N dias atrás, às 10:00 de Maputo (08:00 UTC). `n ≥ 1`: nunca hoje, nunca no futuro. */
function diasAtras(n: number): Date {
  const d = new Date(Date.now() - n * DIA);
  d.setUTCHours(8, 0, 0, 0);
  return d;
}

/** Data de uma correcção: `n` dias atrás, mas nunca antes do piso (ver cabeçalho). */
function dataCorreccao(n: number): Date {
  const d = diasAtras(n);
  return d < PISO_CORRECCOES ? new Date(PISO_CORRECCOES.getTime() + 10 * 60 * 60 * 1000) : d;
}

const dec = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

// ─── Utilizadores e travão de e-mail ─────────────────────────────────────────

interface Actores {
  admin: Ctx;
  gestor: Ctx;
  financeiro: Ctx;
  operador: Ctx;
}

async function lerActores(prisma: PrismaClient, tenantId: string): Promise<Actores> {
  const emails = ['admin', 'gestor', 'financeiro', 'operador'] as const;
  const users = await prisma.user.findMany({
    where: { tenantId, email: { in: emails.map((e) => `${e}@demo.mz`) } },
    select: { id: true, email: true },
  });
  const porEmail = new Map(users.map((u) => [u.email, u.id]));
  const ctx = (e: (typeof emails)[number]): Ctx => {
    const userId = porEmail.get(`${e}@demo.mz`);
    if (!userId) throw new Error(`${TAG} utilizador ${e}@demo.mz em falta.`);
    return { tenantId, userId };
  };
  return { admin: ctx('admin'), gestor: ctx('gestor'), financeiro: ctx('financeiro'), operador: ctx('operador') };
}

/**
 * O travão de e-mail, para um chamador sem sessão: o e-mail tem de estar confirmado no realm.
 * Fail-closed como o travão da aplicação — realm ilegível ou utilizador ausente recusam.
 */
let realmUsers: Array<{ email?: string; emailVerified?: boolean }> | undefined;
async function exigirEmailConfirmadoNoRealm(prisma: PrismaClient, userId: string): Promise<void> {
  const user = await prisma.user.findFirst({ where: { id: userId }, select: { email: true } });
  if (!realmUsers) {
    const ficheiro = path.resolve(__dirname, '../../../../infra/keycloak/realm-gespro.json');
    realmUsers = (JSON.parse(readFileSync(ficheiro, 'utf8')) as { users?: typeof realmUsers }).users ?? [];
  }
  const naRealm = realmUsers.find((u) => u.email === user?.email);
  if (naRealm?.emailVerified !== true) {
    throw new Error(`${TAG} ${user?.email ?? userId} não tem e-mail confirmado no realm — não emite documentos fiscais.`);
  }
}

/** As permissões efectivas do utilizador pelos papéis (o `ctx.permissions` que o pipeline passa). */
async function permissoesDe(prisma: PrismaClient, userId: string): Promise<Set<string>> {
  const papeis = await prisma.userRole.findMany({
    where: { userId },
    select: { role: { select: { permissions: { select: { permission: { select: { code: true } } } } } } },
  });
  return new Set(papeis.flatMap((p) => p.role.permissions.map((rp) => rp.permission.code)));
}

// ─── Seed principal ──────────────────────────────────────────────────────────

export async function seedDemoComercialExtra(prisma: PrismaClient, tenantId: string): Promise<void> {
  const actores = await lerActores(prisma, tenantId);
  const armazem = await prisma.localizacao.findFirst({ where: { tenantId, codigo: 'LOC-001' }, select: { id: true } });
  if (!armazem) throw new Error(`${TAG} armazém LOC-001 não encontrado.`);

  await seedTerminais(prisma, tenantId);
  await seedMeiosPagamentoPOS(prisma, tenantId, actores.admin);
  await seedContasVendasFamilia(prisma, tenantId, actores.financeiro);
  await seedVariantes(prisma, tenantId, actores.gestor);
  await seedProformas(prisma, tenantId, actores);
  await seedEncomendasReservas(prisma, tenantId, actores.gestor, armazem.id);
  await seedCaixa(prisma, tenantId, actores);
  await seedDevolucoes(prisma, tenantId, actores, armazem.id);

  if (Date.now() < PISO_CORRECCOES.getTime() + 7 * DIA) {
    console.log(`${TAG} relógio antes de ${PISO_CORRECCOES.toISOString()} + 7 dias — correcções com lançamento por semear.`);
    return;
  }
  await seedCorreccoes(prisma, tenantId, actores, armazem.id);
}

// ─── 1. Terminais POS (configuração sem serviço — escrita directa) ────────────

async function seedTerminais(prisma: PrismaClient, tenantId: string): Promise<void> {
  const terminais = [
    { codigo: 'POS-01', nome: 'Caixa 1 — Loja Maputo (Av. 24 de Julho)', ativo: true },
    { codigo: 'POS-02', nome: 'Caixa 2 — Loja Maputo (balcão de grossistas)', ativo: true },
    { codigo: 'POS-03', nome: 'Caixa 3 — Matola (encerrado para obras)', ativo: false },
  ];
  for (const t of terminais) {
    await prisma.terminalPOS.upsert({
      where: { tenantId_codigo: { tenantId, codigo: t.codigo } },
      update: {},
      create: { tenantId, ...t },
    });
  }
  console.log(`${TAG} terminais POS: ${terminais.length} garantidos.`);
}

// ─── 2. Meios de pagamento do POS → conta bancária ───────────────────────────

async function seedMeiosPagamentoPOS(prisma: PrismaClient, tenantId: string, ctx: Ctx): Promise<void> {
  if ((await prisma.contaMeioPagamentoPOS.count({ where: { tenantId } })) > 0) return;
  // Todas na conta PGC 121: o débito das vendas POS não muda de conta, só ganha a conta bancária.
  const config = [
    { metodo: 'CARTAO' as const, banco: 'BCI', numeroConta: '48920174501' },
    { metodo: 'TRANSFERENCIA' as const, banco: 'Millennium bim', numeroConta: '178903456' },
    { metodo: 'MPESA' as const, banco: 'M-Pesa', numeroConta: '841234567' },
  ];
  await runWithTenantContext(ctx, async () => {
    for (const c of config) {
      const conta = await prisma.contaBancaria.findFirst({
        where: { tenantId, banco: c.banco, numeroConta: c.numeroConta },
        select: { id: true },
      });
      if (!conta) throw new Error(`${TAG} conta bancária ${c.banco} ${c.numeroConta} em falta.`);
      await definirContaMeioPagamentoPOS({ metodo: c.metodo, contaBancariaId: conta.id }, ctx);
    }
  });
  console.log(`${TAG} meios de pagamento POS: ${config.length} configurados.`);
}

// ─── 3. Conta de vendas por família ──────────────────────────────────────────

async function seedContasVendasFamilia(prisma: PrismaClient, tenantId: string, ctx: Ctx): Promise<void> {
  if ((await prisma.contaVendasCategoria.count({ where: { tenantId } })) > 0) return;
  // Revenda de mercadorias: todas as famílias em 7.1.1, explicitamente (o PHC exige a ficha
  // preenchida). A receita continua a cair na mesma conta que caía por omissão.
  const conta = await prisma.contaPGC.findFirst({ where: { tenantId, codigo: CONTA_VENDAS_OMISSAO }, select: { id: true } });
  if (!conta) throw new Error(`${TAG} conta ${CONTA_VENDAS_OMISSAO} em falta.`);
  const familias = await prisma.categoriaProduto.findMany({
    where: { tenantId, deletedAt: null },
    select: { id: true },
    orderBy: { nome: 'asc' },
  });
  await runWithTenantContext(ctx, async () => {
    for (const f of familias) await definirContaVendasCategoria({ categoriaProdutoId: f.id, contaId: conta.id }, ctx);
  });
  console.log(`${TAG} contas de vendas por família: ${familias.length} famílias → ${CONTA_VENDAS_OMISSAO}.`);
}

// ─── 4. Variantes de produto ─────────────────────────────────────────────────

async function seedVariantes(prisma: PrismaClient, tenantId: string, ctx: Ctx): Promise<void> {
  if ((await prisma.varianteProduto.count({ where: { tenantId } })) > 0) return;
  const defs: Array<{ sku: string; nome: string; valores: Array<[string, number]> }> = [
    { sku: 'EPI-002', nome: 'Tamanho', valores: [['39', 0], ['40', 0], ['41', 0], ['42', 0], ['43', 0], ['44', 0], ['45', 75], ['46', 120]] },
    { sku: 'EPI-006', nome: 'Tamanho', valores: [['S', 0], ['M', 0], ['L', 0], ['XL', 60], ['XXL', 110]] },
    { sku: 'EPI-003', nome: 'Tamanho', valores: [['M', 0], ['L', 0], ['XL', 10]] },
    { sku: 'EPI-004', nome: 'Cor', valores: [['Amarelo', 0], ['Laranja', 0]] },
    { sku: 'EPI-001', nome: 'Cor', valores: [['Branco', 0], ['Amarelo', 0], ['Azul', 0]] },
  ];
  let n = 0;
  await runWithTenantContext(ctx, async () => {
    for (const d of defs) {
      const produto = await prisma.produto.findFirst({ where: { tenantId, sku: d.sku, deletedAt: null }, select: { id: true } });
      if (!produto) continue;
      for (const [valor, precoAdicional] of d.valores) {
        await criarVariante(VarianteProdutoCreateSchema.parse({ produtoId: produto.id, nome: d.nome, valor, precoAdicional }), ctx);
        n++;
      }
    }
  });
  console.log(`${TAG} variantes de produto: ${n}.`);
}

// ─── Leituras de apoio ───────────────────────────────────────────────────────

interface ProdutoRef {
  id: string;
  sku: string;
  nome: string;
  precoVenda: Prisma.Decimal;
  taxaIva: Prisma.Decimal;
}

async function produtosPorSku(prisma: PrismaClient, tenantId: string, skus: string[]): Promise<Map<string, ProdutoRef>> {
  const ps = await prisma.produto.findMany({
    where: { tenantId, sku: { in: skus }, deletedAt: null },
    select: { id: true, sku: true, nome: true, precoVenda: true, taxaIva: true },
  });
  return new Map(ps.map((p) => [p.sku, p]));
}

async function clientePorCodigo(prisma: PrismaClient, tenantId: string, codigo: string): Promise<string> {
  const c = await prisma.cliente.findFirst({ where: { tenantId, codigo }, select: { id: true } });
  if (!c) throw new Error(`${TAG} cliente ${codigo} em falta.`);
  return c.id;
}

function linhaProduto(p: ProdutoRef, quantidade: number, ordemLinha: number) {
  const taxa = Number(p.taxaIva);
  return {
    produtoId: p.id,
    descricao: p.nome,
    quantidade,
    precoUnitario: Number(p.precoVenda),
    desconto: 0,
    taxaIva: taxa,
    ...(taxa === 0 ? { motivoIsencao: 'Isento — bens alimentares de primeira necessidade (art. 9.º do CIVA)' } : {}),
    ordemLinha,
  };
}

// ─── 5. Proformas ────────────────────────────────────────────────────────────

async function seedProformas(prisma: PrismaClient, tenantId: string, a: Actores): Promise<void> {
  if ((await prisma.proforma.count({ where: { tenantId } })) > 0) return;
  const p = await produtosPorSku(prisma, tenantId, ['INF-003', 'INF-004', 'INF-005', 'INF-006', 'FER-001', 'FER-005', 'EPI-002', 'EPI-006', 'BEB-004', 'HIG-004', 'ELE-001', 'ELE-005']);
  const prod = (sku: string) => {
    const r = p.get(sku);
    if (!r) throw new Error(`${TAG} produto ${sku} em falta.`);
    return r;
  };
  type Fim = 'RASCUNHO' | 'ENVIADA' | 'ACEITE' | 'CANCELADA';
  const defs: Array<{ cliente: string; dias: number; validade: number; fim: Fim; linhas: Array<[string, number]>; obs?: string; motivo?: string }> = [
    { cliente: 'CLI-0011', dias: 34, validade: 30, fim: 'CANCELADA', linhas: [['INF-003', 12], ['INF-006', 2]], motivo: 'Concurso público adjudicado a outro fornecedor.' },
    { cliente: 'CLI-0007', dias: 27, validade: 30, fim: 'ACEITE', linhas: [['EPI-002', 25], ['EPI-006', 25], ['FER-005', 4]], obs: 'Equipamento para a obra da Matola Gare — entrega faseada.' },
    { cliente: 'CLI-0012', dias: 19, validade: 15, fim: 'ACEITE', linhas: [['BEB-004', 40], ['HIG-004', 15]], obs: 'Abastecimento para a época festiva. Pagamento a 30 dias.' },
    { cliente: 'CLI-0010', dias: 12, validade: 30, fim: 'ENVIADA', linhas: [['ELE-001', 6], ['ELE-005', 10]] },
    { cliente: 'CLI-0014', dias: 6, validade: 30, fim: 'ENVIADA', linhas: [['FER-001', 2], ['INF-004', 3]], obs: 'Validade sujeita a stock.' },
    { cliente: 'CLI-0006', dias: 2, validade: 30, fim: 'RASCUNHO', linhas: [['INF-005', 4], ['INF-006', 4]] },
  ];
  await runWithTenantContext(a.gestor, async () => {
    for (const d of defs) {
      const dataEmissao = diasAtras(d.dias);
      const input = CriarProformaSchema.parse({
        clienteId: await clientePorCodigo(prisma, tenantId, d.cliente),
        dataEmissao,
        dataValidade: new Date(dataEmissao.getTime() + d.validade * DIA),
        linhas: d.linhas.map(([sku, q], i) => linhaProduto(prod(sku), q, i)),
        observacoes: d.obs,
      });
      const pf = await criarProforma(input, a.gestor);
      if (d.fim === 'RASCUNHO') continue;
      if (d.fim === 'CANCELADA') {
        await cancelarProforma(pf.id, d.motivo!, a.gestor);
        continue;
      }
      await enviarProforma(pf.id, a.gestor);
      if (d.fim === 'ACEITE') await aceitarProforma(pf.id, a.gestor);
    }
  });
  console.log(`${TAG} proformas: ${defs.length}.`);
}

// ─── 6. Encomendas com reserva de stock ──────────────────────────────────────

async function seedEncomendasReservas(prisma: PrismaClient, tenantId: string, ctx: Ctx, localizacaoId: string): Promise<void> {
  if ((await prisma.reservaStock.count({ where: { tenantId } })) > 0) return;
  // Os artigos com mais stock livre no armazém (sem os dos E2E), ~10% de cada: o seed não sabe
  // de antemão quanto o funil deixou, e uma reserva acima do disponível é recusada.
  const saldos = await prisma.saldoStock.findMany({
    where: { tenantId, localizacaoId, varianteProdutoId: '' },
    select: { produtoId: true, saldo: true, saldoReservado: true },
  });
  const ps = await prisma.produto.findMany({
    where: { tenantId, deletedAt: null, ativo: true, id: { in: saldos.map((x) => x.produtoId) } },
    select: { id: true, sku: true, nome: true, precoVenda: true, taxaIva: true },
  });
  const porId = new Map(ps.map((x) => [x.id, x]));
  const livres = saldos
    .map((x) => ({ p: porId.get(x.produtoId), livre: x.saldo.minus(x.saldoReservado) }))
    .filter((x): x is { p: ProdutoRef; livre: Prisma.Decimal } => !!x.p && !SKU_DOS_E2E.has(x.p.sku) && x.livre.gte(10))
    .sort((x, y) => y.livre.comparedTo(x.livre) || x.p.sku.localeCompare(y.p.sku))
    .slice(0, 8);
  if (livres.length < 8) {
    console.log(`${TAG} encomendas: só ${livres.length} artigos com stock livre — sem reservas.`);
    return;
  }
  const item = (k: number) => {
    const { p: r, livre } = livres[k]!;
    const quantidade = Math.min(24, Math.max(1, Math.floor(livre.toNumber() * 0.1)));
    return { produtoId: r.id, nomeProduto: r.nome, sku: r.sku, quantidade, precoUnitario: Number(r.precoVenda), desconto: 0, taxaIva: Number(r.taxaIva) };
  };
  const defs: Array<{ cliente: string; prevista: number; fim: 'CONFIRMADA' | 'CANCELADA' | 'RASCUNHO'; itens: number[]; notas?: string }> = [
    { cliente: 'CLI-0006', prevista: 5, fim: 'CONFIRMADA', itens: [0, 1, 2], notas: 'Entregar no armazém da Machava, rampa 2.' },
    { cliente: 'CLI-0015', prevista: 9, fim: 'CONFIRMADA', itens: [3, 4] },
    { cliente: 'CLI-0012', prevista: 3, fim: 'CANCELADA', itens: [5, 6], notas: 'Cliente desistiu — comprou directamente no balcão.' },
    { cliente: 'CLI-0008', prevista: 14, fim: 'RASCUNHO', itens: [7, 0] },
  ];
  await runWithTenantContext(ctx, async () => {
    for (const d of defs) {
      const enc = await encomendaService.criar(
        CreateEncomendaSchema.parse({
          clienteId: await clientePorCodigo(prisma, tenantId, d.cliente),
          dataPrevista: new Date(Date.now() + d.prevista * DIA),
          notas: d.notas,
          itens: d.itens.map(item),
        }),
        ctx,
      );
      if (d.fim === 'RASCUNHO') continue;
      await encomendaService.transitar({ encomendaId: enc.id, paraStatus: 'CONFIRMADA', localizacaoId }, ctx);
      if (d.fim === 'CANCELADA') {
        await encomendaService.transitar({ encomendaId: enc.id, paraStatus: 'CANCELADA', motivo: 'Desistência do cliente' }, ctx);
      }
    }
  });
  console.log(`${TAG} encomendas: ${defs.length} (reservas de stock nas confirmadas, libertada na cancelada).`);
}

// ─── 7. Caixa: sessões fechadas com reforço e sangria ────────────────────────

async function seedCaixa(prisma: PrismaClient, tenantId: string, a: Actores): Promise<void> {
  if ((await prisma.movimentoCaixa.count({ where: { tenantId } })) > 0) return;
  const terminal = async (codigo: string) =>
    (await prisma.terminalPOS.findFirstOrThrow({ where: { tenantId, codigo }, select: { id: true } })).id;

  // Nenhum caixa fica ABERTO: a projecção conta as sessões abertas e os E2E abrem os seus.
  const turnos: Array<{ ctx: Ctx; terminal: string; fundo: number; reforcos: Array<[number, string]>; sangrias: Array<[number, string]>; quebra: number; obs?: string }> = [
    {
      ctx: a.operador, terminal: 'POS-01', fundo: 5000,
      reforcos: [[2000, 'Trocos para a abertura do sábado']],
      sangrias: [[3500, 'Depósito no Millennium bim — talão 0441'], [1500, 'Pagamento ao transportador (guia 2219)']],
      quebra: 0,
    },
    {
      ctx: a.gestor, terminal: 'POS-02', fundo: 3000,
      reforcos: [[1000, 'Reforço de moedas']],
      sangrias: [[2000, 'Recolha para o cofre']],
      quebra: -50, obs: 'Quebra de 50 MT por troco mal dado — registada no livro de ocorrências.',
    },
    {
      ctx: a.operador, terminal: 'POS-02', fundo: 4000,
      reforcos: [],
      sangrias: [[2500, 'Depósito no BCI — talão 1187']],
      quebra: 0,
    },
  ];
  let movimentos = 0;
  for (const t of turnos) {
    await runWithTenantContext(t.ctx, async () => {
      const sessao = await abrirSessao(
        AbrirSessaoCaixaSchema.parse({ fundoInicial: t.fundo, terminalId: await terminal(t.terminal) }),
        t.ctx,
      );
      for (const [valor, motivo] of t.reforcos) {
        await registarReforco(ReforcoSchema.parse({ sessaoCaixaId: sessao.id, valor, motivo }), t.ctx);
      }
      for (const [valor, motivo] of t.sangrias) {
        await registarSangria(SangriaSchema.parse({ sessaoCaixaId: sessao.id, valor, motivo }), t.ctx);
      }
      const esperado = t.fundo + t.reforcos.reduce((s, [v]) => s + v, 0) - t.sangrias.reduce((s, [v]) => s + v, 0);
      await fecharSessao(
        FecharSessaoCaixaSchema.parse({ sessaoCaixaId: sessao.id, fundoFinal: esperado + t.quebra, observacoes: t.obs }),
        t.ctx,
      );
      movimentos += 2 + t.reforcos.length + t.sangrias.length;
    });
  }
  console.log(`${TAG} caixa: ${turnos.length} sessões fechadas, ${movimentos} movimentos.`);
}

// ─── Vendas facturadas elegíveis (devoluções, trocas, notas) ──────────────────

interface VendaElegivel {
  vendaId: string;
  faturaId: string;
  dataVenda: Date;
  clienteId: string;
}

/** Vendas com factura PAGA e cliente identificado, sem nenhum SKU dos E2E, mais antigas primeiro. */
async function vendasFacturadas(prisma: PrismaClient, tenantId: string, antesDe: Date): Promise<VendaElegivel[]> {
  const vendas = await prisma.venda.findMany({
    where: {
      tenantId,
      faturaId: { not: null },
      clienteId: { not: null },
      status: { in: ['CONCLUIDA', 'FATURADA'] },
      dataVenda: { gte: new Date(Date.now() - 120 * DIA), lt: antesDe },
    },
    select: { id: true, faturaId: true, dataVenda: true, clienteId: true, itens: { select: { sku: true } } },
    orderBy: { dataVenda: 'asc' },
  });
  const faturas = await prisma.fatura.findMany({
    where: { tenantId, id: { in: vendas.map((v) => v.faturaId!) }, status: 'PAGA' },
    select: { id: true },
  });
  const pagas = new Set(faturas.map((f) => f.id));
  return vendas
    .filter((v) => pagas.has(v.faturaId!) && !v.itens.some((i) => i.sku && SKU_DOS_E2E.has(i.sku)))
    .map((v) => ({ vendaId: v.id, faturaId: v.faturaId!, dataVenda: v.dataVenda, clienteId: v.clienteId! }));
}

/** A primeira linha devolvível de uma venda (a preço com 2 casas), com a quantidade a devolver. */
async function linhaDevolvivel(vendaId: string, ctx: Ctx, quantidade = 1) {
  const r = await devolucaoService.linhasDevolviveis(vendaId, ctx);
  const linha = r.linhas.find((l) => dec(l.quantidadeDevolvivel).gte(quantidade));
  if (!linha) return null;
  return { faturaId: r.faturaId, clienteId: r.clienteId, linha };
}

// ─── 8. Devoluções sem lançamento (pendente, aprovada, rejeitada, processada sem factura) ──

async function seedDevolucoes(prisma: PrismaClient, tenantId: string, a: Actores, localizacaoId: string): Promise<void> {
  if ((await prisma.devolucao.count({ where: { tenantId } })) > 0) return;
  const produtos = await prisma.produto.findMany({ where: { tenantId }, select: { id: true, sku: true } });
  const skuPorId = new Map(produtos.map((p) => [p.id, p.sku]));
  let criadas = 0;

  // Com factura, mas sem processar: só a devolução numerada, nada lança.
  const comFactura = await vendasFacturadas(prisma, tenantId, diasAtras(3));
  const fins: Array<{ motivo: 'DEFEITO' | 'PRODUTO_ERRADO' | 'INSATISFACAO'; fim: 'PENDENTE' | 'APROVADA' | 'REJEITADA'; obs: string }> = [
    { motivo: 'DEFEITO', fim: 'PENDENTE', obs: 'Embalagem danificada à chegada; cliente enviou fotografias.' },
    { motivo: 'PRODUTO_ERRADO', fim: 'APROVADA', obs: 'Foi entregue referência diferente da encomendada. Aguarda recolha.' },
    { motivo: 'INSATISFACAO', fim: 'REJEITADA', obs: 'Fora do prazo de 15 dias para devolução por insatisfação.' },
  ];
  let i = 0;
  for (const f of fins) {
    let alvo: Awaited<ReturnType<typeof linhaDevolvivel>> = null;
    let venda: VendaElegivel | undefined;
    while (!alvo && i < comFactura.length) {
      venda = comFactura[i++]!;
      alvo = await runWithTenantContext(a.operador, () => linhaDevolvivel(venda!.vendaId, a.operador));
      if (alvo && SKU_DOS_E2E.has(skuPorId.get(alvo.linha.produtoId) ?? '')) alvo = null;
    }
    if (!alvo || !venda) break;
    const dev = await runWithTenantContext(a.operador, () =>
      devolucaoService.criar(
        CreateDevolucaoSchema.parse({
          clienteId: venda!.clienteId,
          vendaId: venda!.vendaId,
          motivo: f.motivo,
          observacoes: f.obs,
          itens: [{
            produtoId: alvo!.linha.produtoId,
            nomeProduto: alvo!.linha.descricao,
            sku: skuPorId.get(alvo!.linha.produtoId),
            quantidade: 1,
            valorUnitario: Number(alvo!.linha.valorUnitario),
            taxaIva: Number(alvo!.linha.taxaIva),
          }],
        }),
        a.operador,
      ),
    );
    criadas++;
    if (f.fim === 'APROVADA') await runWithTenantContext(a.gestor, () => devolucaoService.aprovar(dev.id, a.gestor));
    if (f.fim === 'REJEITADA') await runWithTenantContext(a.gestor, () => devolucaoService.rejeitar(dev.id, a.gestor));
  }

  // Sem factura (venda POS anónima anterior ao ADR-0041): processada só com a entrada de stock —
  // sem NC, sem reembolso, sem lançamento. O cliente é o Consumidor Final, como na venda de hoje.
  const consumidorFinal = await prisma.cliente.findFirst({
    where: { tenantId, codigo: CLIENTE_CONSUMIDOR_FINAL.codigo },
    select: { id: true },
  });
  const semFactura = await prisma.venda.findFirst({
    where: { tenantId, faturaId: null, clienteId: null, status: 'CONCLUIDA', dataVenda: { lt: diasAtras(3) } },
    orderBy: { dataVenda: 'desc' },
    select: { id: true, itens: { select: { produtoId: true, nomeProduto: true, sku: true, precoUnitario: true, taxaIva: true, quantidade: true } } },
  });
  const item = semFactura?.itens.find((it) => !(it.sku && SKU_DOS_E2E.has(it.sku)));
  if (semFactura && item && consumidorFinal) {
    const dev = await runWithTenantContext(a.operador, () =>
      devolucaoService.criar(
        CreateDevolucaoSchema.parse({
          clienteId: consumidorFinal.id,
          vendaId: semFactura.id,
          motivo: 'AVARIA_TRANSPORTE',
          observacoes: 'Artigo partido no transporte; reposto em stock para inspecção do fornecedor.',
          itens: [{
            produtoId: item.produtoId,
            nomeProduto: item.nomeProduto,
            sku: item.sku ?? undefined,
            quantidade: 1,
            valorUnitario: Number(item.precoUnitario),
            taxaIva: Number(item.taxaIva),
          }],
        }),
        a.operador,
      ),
    );
    await runWithTenantContext(a.gestor, async () => {
      await devolucaoService.aprovar(dev.id, a.gestor);
      await devolucaoService.processar(dev.id, a.gestor, { localizacaoId });
    });
    criadas++;
  }
  console.log(`${TAG} devoluções sem lançamento: ${criadas}.`);
}

// ─── 9. Correcções com lançamento: NC, ND, devolução processada com NC e troca ─

async function seedCorreccoes(prisma: PrismaClient, tenantId: string, a: Actores, localizacaoId: string): Promise<void> {
  if ((await prisma.notaCredito.count({ where: { tenantId } })) > 0) return;
  if ((await prisma.notaDebito.count({ where: { tenantId } })) > 0) return;
  for (const c of [a.financeiro, a.gestor]) await exigirEmailConfirmadoNoRealm(prisma, c.userId);

  const usadas = new Set(
    (await prisma.devolucao.findMany({ where: { tenantId, faturaId: { not: null } }, select: { faturaId: true } })).map((d) => d.faturaId!),
  );
  const fin = a.financeiro;

  /** Uma factura no estado pedido, emitida antes de `antes`, com uma linha a 16% sem desconto e qtd ≥ 2. */
  async function escolherFactura(status: Array<'PAGA' | 'EMITIDA' | 'VENCIDA'>, antes: Date) {
    const faturas = await prisma.fatura.findMany({
      where: { tenantId, status: { in: status }, dataEmissao: { lt: new Date(antes.getTime() - 2 * DIA) }, totalPago: status.includes('PAGA') ? undefined : 0 },
      orderBy: { dataEmissao: 'desc' },
      select: { id: true, numero: true, clienteId: true, total: true, linhas: { select: { produtoId: true, descricao: true, quantidade: true, precoUnitario: true, desconto: true, taxaIva: true }, orderBy: { ordemLinha: 'asc' } } },
      take: 60,
    });
    const produtos = await prisma.produto.findMany({ where: { tenantId }, select: { id: true, sku: true } });
    const skuPorId = new Map(produtos.map((p) => [p.id, p.sku]));
    for (const f of faturas) {
      if (usadas.has(f.id)) continue;
      const linha = f.linhas.find(
        (l) => l.produtoId && l.desconto.isZero() && l.taxaIva.equals(0.16) && l.quantidade.gte(2) && !SKU_DOS_E2E.has(skuPorId.get(l.produtoId) ?? ''),
      );
      if (!linha) continue;
      usadas.add(f.id);
      return { ...f, linha };
    }
    throw new Error(`${TAG} nenhuma factura ${status.join('/')} elegível antes de ${antes.toISOString()}.`);
  }

  const emitirNC = (faturaId: string, linha: { produtoId: string | null; descricao: string; precoUnitario: Prisma.Decimal }, motivo: string, data: Date) =>
    runWithTenantContext(fin, () =>
      prismaBase.$transaction((tx) =>
        emitirNotaCreditoAvulsaEmTx(
          tx,
          EmitirNotaCreditoSchema.parse({
            faturaOriginalId: faturaId,
            motivo,
            dataEmissao: data,
            linhas: [{ produtoId: linha.produtoId!, descricao: linha.descricao, quantidade: 1, precoUnitario: Number(linha.precoUnitario), desconto: 0, taxaIva: 0.16, ordemLinha: 0 }],
          }),
          fin,
        ),
      ),
    );

  // NC — por ordem de data (a série recusa datas anteriores à última, #731).
  const d1 = dataCorreccao(32);
  const f1 = await escolherFactura(['PAGA'], d1);
  await emitirNC(f1.id, f1.linha, 'Artigo com defeito de fabrico — crédito ao cliente para a próxima compra', d1);

  const d2 = dataCorreccao(21);
  const f2 = await escolherFactura(['EMITIDA', 'VENCIDA'], d2);
  const nc2 = await emitirNC(f2.id, f2.linha, 'Quantidade facturada a mais (guia de remessa com uma unidade a menos)', d2);
  await runWithTenantContext(fin, () =>
    liquidarNotaCredito(LiquidarNotaCreditoSchema.parse({ id: nc2.id, forma: 'COMPENSACAO', data: new Date(d2.getTime() + DIA) }), fin),
  );

  const d3 = dataCorreccao(11);
  const f3 = await escolherFactura(['PAGA'], d3);
  const nc3 = await emitirNC(f3.id, f3.linha, 'Desconto de pronto pagamento', d3);
  await runWithTenantContext(fin, () =>
    cancelarNotaCredito(nc3.id, 'Emitida em duplicado — o desconto já constava da factura.', fin),
  );

  // ND — JUROS_MORA (781, isento), ACERTO_PRECO (711) liquidada por transferência, ACERTO_PRECO cancelada.
  const permissoes = await permissoesDe(prisma, fin.userId);
  const emitirND = (input: Record<string, unknown>) =>
    runWithTenantContext(fin, () => prismaBase.$transaction((tx) => emitirNotaDebitoEmTx(tx, EmitirNotaDebitoSchema.parse(input), fin)));

  const e1 = dataCorreccao(28);
  const g1 = await escolherFactura(['VENCIDA', 'EMITIDA'], e1);
  await emitirND({
    clienteId: g1.clienteId,
    faturaReferenciaId: g1.id,
    natureza: 'JUROS_MORA',
    motivo: `Juros de mora sobre a factura ${g1.numero} (30 dias à taxa contratual de 1,5%/mês)`,
    dataEmissao: e1,
    linhas: [{ descricao: `Juros de mora — factura ${g1.numero}`, quantidade: 1, precoUnitario: Number(g1.total.mul(0.015).toDecimalPlaces(2)), desconto: 0, taxaIva: 0, motivoIsencao: 'Não sujeito — juros de mora (art. 16.º, n.º 6, do CIVA)', ordemLinha: 0 }],
  });

  const e2 = dataCorreccao(17);
  const g2 = await escolherFactura(['PAGA'], e2);
  const nd2 = await emitirND({
    clienteId: g2.clienteId,
    faturaReferenciaId: g2.id,
    natureza: 'ACERTO_PRECO',
    motivo: `Actualização de preço da tabela de Novembro não reflectida na factura ${g2.numero}`,
    dataEmissao: e2,
    linhas: [{ produtoId: g2.linha.produtoId!, descricao: `Acerto de preço — ${g2.linha.descricao}`, quantidade: 1, precoUnitario: Number(g2.linha.precoUnitario.mul(0.05).toDecimalPlaces(2)), desconto: 0, taxaIva: 0.16, ordemLinha: 0 }],
  });
  const millennium = await prisma.contaBancaria.findFirstOrThrow({ where: { tenantId, banco: 'Millennium bim', numeroConta: '178903456' }, select: { id: true } });
  await runWithTenantContext(fin, () =>
    liquidarNotaDebito(
      LiquidarNotaDebitoSchema.parse({ id: nd2.id, dataPagamento: dataCorreccao(9), formaPagamento: 'TRANSFERENCIA_BANCARIA', contaBancariaId: millennium.id }),
      { ...fin, permissions: permissoes },
    ),
  );

  const e3 = dataCorreccao(7);
  const g3 = await escolherFactura(['PAGA'], e3);
  const nd3 = await emitirND({
    clienteId: g3.clienteId,
    faturaReferenciaId: g3.id,
    natureza: 'ACERTO_PRECO',
    motivo: `Portes de entrega não facturados — factura ${g3.numero}`,
    dataEmissao: e3,
    linhas: [{ descricao: 'Portes de entrega (Maputo → Matola)', quantidade: 1, precoUnitario: 850, desconto: 0, taxaIva: 0.16, ordemLinha: 0 }],
  });
  await runWithTenantContext(fin, () => cancelarNotaDebito(nd3.id, 'Portes oferecidos pela direcção comercial.', fin));

  // Devolução processada com factura (NC EMITIDA, stock reposto) e troca (NC + FR compensadas).
  // Correm «agora» (o serviço data-as no acto), por isso depois das notas datadas acima.
  const vendas = (await vendasFacturadas(prisma, tenantId, diasAtras(3))).filter((v) => !usadas.has(v.faturaId)).reverse();
  const g = a.gestor;
  const produtos = await prisma.produto.findMany({ where: { tenantId, deletedAt: null, ativo: true }, select: { id: true, sku: true, nome: true, precoVenda: true, taxaIva: true } });
  const skuPorId = new Map(produtos.map((p) => [p.id, p.sku]));

  async function devolucaoAprovada(motivo: 'DEFEITO' | 'PRODUTO_ERRADO', obs: string) {
    for (const v of vendas) {
      if (usadas.has(v.faturaId)) continue;
      const alvo = await runWithTenantContext(a.operador, () => linhaDevolvivel(v.vendaId, a.operador));
      if (!alvo || SKU_DOS_E2E.has(skuPorId.get(alvo.linha.produtoId) ?? '') || !dec(alvo.linha.taxaIva).equals(0.16)) continue;
      usadas.add(v.faturaId);
      const dev = await runWithTenantContext(a.operador, () =>
        devolucaoService.criar(
          CreateDevolucaoSchema.parse({
            clienteId: v.clienteId,
            vendaId: v.vendaId,
            motivo,
            observacoes: obs,
            itens: [{ produtoId: alvo.linha.produtoId, nomeProduto: alvo.linha.descricao, sku: skuPorId.get(alvo.linha.produtoId), quantidade: 1, valorUnitario: Number(alvo.linha.valorUnitario), taxaIva: 0.16 }],
          }),
          a.operador,
        ),
      );
      await runWithTenantContext(g, () => devolucaoService.aprovar(dev.id, g));
      return { dev, linha: alvo.linha };
    }
    throw new Error(`${TAG} nenhuma venda facturada elegível para devolução.`);
  }

  await exigirEmailConfirmadoNoRealm(prisma, g.userId);
  const processada = await devolucaoAprovada('DEFEITO', 'Motor queimado na primeira utilização — artigo reposto em stock para garantia.');
  await runWithTenantContext(g, () => prismaBase.$transaction((tx) => devolucaoService.processarEmTx(tx, processada.dev.id, g, { localizacaoId })));

  // Troca: o cliente leva um artigo mais caro e paga a diferença por M-Pesa.
  const trocada = await devolucaoAprovada('PRODUTO_ERRADO', 'Cliente pediu o modelo superior; troca no balcão.');
  const precoDevolvido = dec(trocada.linha.valorUnitario);
  const substituto = produtos
    .filter((p) => !SKU_DOS_E2E.has(p.sku) && p.id !== trocada.linha.produtoId && p.taxaIva.equals(0.16) && p.precoVenda.gt(precoDevolvido))
    .sort((x, y) => x.precoVenda.comparedTo(y.precoVenda))[0];
  if (!substituto) throw new Error(`${TAG} sem artigo substituto para a troca.`);
  const totalFR = calcularTotaisVendaPOS([{ quantidade: 1, precoUnitario: Number(substituto.precoVenda), desconto: 0, taxaIva: 0.16 }]).total;
  const diferenca = dec(totalFR).minus(trocada.dev.valorTotal);
  await runWithTenantContext(g, () =>
    prismaBase.$transaction((tx) =>
      trocaService.criarEmTx(
        tx,
        CreateTrocaSchema.parse({
          devolucaoId: trocada.dev.id,
          novoItem: { produtoId: substituto.id, nomeProduto: substituto.nome, sku: substituto.sku, quantidade: 1, precoUnitario: Number(substituto.precoVenda), desconto: 0, taxaIva: 0.16 },
          pagamentos: diferenca.gt(0) ? [{ tipo: 'MPESA', valor: Number(diferenca.toFixed(2)), referencia: 'MP 8QK2L7Z' }] : [],
          localizacaoId,
          observacoes: 'Troca pelo modelo superior — diferença paga por M-Pesa.',
        }),
        g,
      ),
    ),
  );

  console.log(`${TAG} correcções: 3 NC avulsas (emitida, liquidada, cancelada), 3 ND (emitida, liquidada, cancelada), 1 devolução processada com NC, 1 troca.`);
}
