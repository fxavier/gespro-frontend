/**
 * Seed de demonstração de Compras — circuitos de aprovação, requisições, cotações e pedidos
 * de compra do tenant demo, criados PELOS SERVIÇOS (como `contas-pagar.ts`): a numeração sai
 * das séries REQ/RFQ/PC, cada decisão de aprovação é tomada pelo próprio aprovador (ctx.userId)
 * e as transições passam pelas máquinas de estado. Nada de números nem estados escritos à mão.
 *
 * Circuito das requisições (bandas sobrepostas: um valor maior percorre mais níveis):
 *   N1 Chefia de departamento  0 – 100 M      gestor ou admin   (QUALQUER_UM)
 *   N2 Direcção financeira     100 000 – 100 M financeiro       (QUALQUER_UM)
 *   N3 Administração           750 000 – 100 M admin E financeiro (TODOS)
 * Circuito dos pedidos de compra: semeado INACTIVO. O envio do pedido ainda não o percorre
 * (só as requisições criam registos de aprovação), logo activo ou não o comportamento é o
 * mesmo; inactivo, não colide com o E2E 54, que cria o seu circuito PEDIDO_COMPRA activo.
 *
 * Idempotência: os circuitos só se criam se o tenant não tiver nenhum; o resto só corre se o
 * tenant ainda não tiver requisições criadas por utilizadores reais (as do `compras.ts` são
 * de `seed-user`). Datas relativas a hoje, para a demo não envelhecer.
 */
import type { PrismaClient } from '@prisma/client';
import { runWithTenantContext } from '../../src/server/db/tenant-extension';
import { comprasService } from '../../src/server/services/compras/compras.service';

const DIA = 24 * 60 * 60 * 1000;
const haDias = (n: number) => new Date(Date.now() - n * DIA);
const daquiA = (n: number) => new Date(Date.now() + n * DIA);
const MAX = 100_000_000;

type Papel = 'admin' | 'gestor' | 'financeiro' | 'operador';
type Item = { sku?: string; descricao?: string; quantidade: number; unidade?: string; preco?: number };

interface Requisicao {
  chave: string;
  solicitante: Papel;
  departamento: string;
  prioridade: 'BAIXA' | 'MEDIA' | 'ALTA' | 'URGENTE';
  haDias: number;
  justificativa: string;
  itens: Item[];
  /** Decisões por ordem: [aprovador, nível, decisão, motivo?]. */
  decisoes?: Array<[Papel, number, 'APROVADO' | 'REJEITADO', string?]>;
  /** Fica em rascunho (não se submete). */
  rascunho?: true;
  cancelar?: string;
}

const REQUISICOES: Requisicao[] = [
  // Rascunhos
  { chave: 'r1', solicitante: 'operador', departamento: 'Armazém', prioridade: 'MEDIA', haDias: 2, rascunho: true,
    justificativa: 'Reposição de cereais para o armazém principal antes do pico de Janeiro.',
    itens: [{ sku: 'ALI-001', quantidade: 40 }, { sku: 'ALI-004', quantidade: 60 }] },
  { chave: 'r2', solicitante: 'gestor', departamento: 'Informática', prioridade: 'ALTA', haDias: 1, rascunho: true,
    justificativa: 'Substituição de três portáteis da equipa comercial com mais de cinco anos.',
    itens: [{ descricao: 'Portátil 14" i5, 16 GB, 512 GB SSD', quantidade: 3, unidade: 'UN', preco: 62_000 }] },
  // À espera do nível 1
  { chave: 'r3', solicitante: 'operador', departamento: 'Comercial', prioridade: 'MEDIA', haDias: 6,
    justificativa: 'Água para a promoção de fim de ano nas lojas de Maputo e Matola.',
    itens: [{ sku: 'BEB-001', quantidade: 200 }] },
  { chave: 'r4', solicitante: 'gestor', departamento: 'Manutenção', prioridade: 'URGENTE', haDias: 4,
    justificativa: 'Kit de manutenção do empilhador parado desde a última inspecção.',
    itens: [{ descricao: 'Kit de manutenção de empilhador (filtros, correias, óleo)', quantidade: 1, unidade: 'KIT', preco: 85_000 }] },
  { chave: 'r5', solicitante: 'operador', departamento: 'Armazém', prioridade: 'ALTA', haDias: 3,
    justificativa: 'Stock de açúcar e feijão abaixo do mínimo; ruptura prevista em duas semanas.',
    itens: [{ sku: 'ALI-002', quantidade: 80 }, { sku: 'ALI-005', quantidade: 40 }] },
  // À espera do nível 2
  { chave: 'r6', solicitante: 'gestor', departamento: 'Logística', prioridade: 'ALTA', haDias: 12,
    justificativa: 'Pneus para os dois camiões de distribuição, no limite do desgaste legal.',
    itens: [{ descricao: 'Pneu 315/80 R22.5', quantidade: 8, unidade: 'UN', preco: 38_500 }],
    decisoes: [['admin', 1, 'APROVADO']] },
  { chave: 'r7', solicitante: 'operador', departamento: 'Armazém', prioridade: 'MEDIA', haDias: 9,
    justificativa: 'Conservas e lacticínios para o contrato de fornecimento à cantina escolar.',
    itens: [{ sku: 'ALI-008', quantidade: 60 }, { sku: 'ALI-009', quantidade: 100 }],
    decisoes: [['gestor', 1, 'APROVADO', 'Confirmado com o contrato da cantina.']] },
  // À espera do nível 3 (TODOS: a administração já aprovou, falta a direcção financeira)
  { chave: 'r8', solicitante: 'gestor', departamento: 'Administrativo', prioridade: 'ALTA', haDias: 20,
    justificativa: 'Gerador de reserva para a sede: três cortes de energia no último mês pararam a facturação.',
    itens: [{ descricao: 'Gerador diesel 100 kVA com quadro de transferência automática', quantidade: 1, unidade: 'UN', preco: 1_450_000 }],
    decisoes: [['admin', 1, 'APROVADO'], ['financeiro', 2, 'APROVADO', 'Cabe no orçamento de investimento.'], ['admin', 3, 'APROVADO']] },
  // Aprovadas
  { chave: 'r9', solicitante: 'operador', departamento: 'Comercial', prioridade: 'BAIXA', haDias: 25,
    justificativa: 'Massa e sal para o cabaz de Natal dos colaboradores.',
    itens: [{ sku: 'ALI-006', quantidade: 50 }, { sku: 'ALI-007', quantidade: 40 }],
    decisoes: [['gestor', 1, 'APROVADO']] },
  { chave: 'r10', solicitante: 'operador', departamento: 'Armazém', prioridade: 'MEDIA', haDias: 30,
    justificativa: 'Óleo alimentar para três meses de vendas ao retalho.',
    itens: [{ sku: 'ALI-003', quantidade: 60 }],
    decisoes: [['gestor', 1, 'APROVADO'], ['financeiro', 2, 'APROVADO']] },
  // Rejeitadas
  { chave: 'r11', solicitante: 'operador', departamento: 'Informática', prioridade: 'BAIXA', haDias: 35,
    justificativa: 'Televisores para as salas de reuniões da sede.',
    itens: [{ descricao: 'Televisor 65" 4K com suporte de parede', quantidade: 2, unidade: 'UN', preco: 95_000 }],
    decisoes: [['gestor', 1, 'APROVADO'], ['financeiro', 2, 'REJEITADO', 'Fora do orçamento do trimestre; voltar a submeter em Janeiro.']] },
  { chave: 'r12', solicitante: 'operador', departamento: 'Comercial', prioridade: 'BAIXA', haDias: 40,
    justificativa: 'Brindes de fim de ano para os clientes grossistas.',
    itens: [{ descricao: 'Brinde personalizado (caneca + agenda)', quantidade: 300, unidade: 'UN', preco: 250 }],
    decisoes: [['gestor', 1, 'REJEITADO', 'Sem cabimento orçamental este ano.']] },
  // Cancelada
  { chave: 'r13', solicitante: 'gestor', departamento: 'Administrativo', prioridade: 'BAIXA', haDias: 15,
    cancelar: 'Duplicada: o material de escritório entrou na requisição do mês anterior.',
    justificativa: 'Material de escritório para o trimestre.',
    itens: [{ descricao: 'Resma de papel A4 80 g', quantidade: 50, unidade: 'RESMA', preco: 320 }] },
  // Convertidas em pedido (cotação adjudicada)
  { chave: 'r14', solicitante: 'operador', departamento: 'Armazém', prioridade: 'ALTA', haDias: 55,
    justificativa: 'Reposição trimestral de arroz e farinha de milho.',
    itens: [{ sku: 'ALI-001', quantidade: 100 }, { sku: 'ALI-004', quantidade: 120 }],
    decisoes: [['gestor', 1, 'APROVADO'], ['financeiro', 2, 'APROVADO']] },
  { chave: 'r15', solicitante: 'operador', departamento: 'Comercial', prioridade: 'MEDIA', haDias: 45,
    justificativa: 'Bebidas para a campanha de Dezembro.',
    itens: [{ sku: 'BEB-002', quantidade: 150 }, { sku: 'BEB-001', quantidade: 300 }],
    decisoes: [['admin', 1, 'APROVADO'], ['financeiro', 2, 'APROVADO']] },
];

/** Cotações: requisição, convidados, preço relativo de cada um (1 = preço de catálogo), vencedor. */
const COTACOES: Array<{ req: string; convidados: Array<[string, number, number]>; vencedor?: string; converter?: 'enviar' | 'confirmar' }> = [
  { req: 'r14', convidados: [['FOR-0001', 0.97, 10], ['FOR-0002', 1.02, 7], ['FOR-0005', 1.05, 14]], vencedor: 'FOR-0001', converter: 'confirmar' },
  { req: 'r15', convidados: [['FOR-0001', 1.0, 5], ['FOR-0003', 0.95, 3]], vencedor: 'FOR-0003', converter: 'enviar' },
  { req: 'r10', convidados: [['FOR-0002', 0.99, 10], ['FOR-0005', 1.03, 12]] }, // respondida, à espera de adjudicação
];

/** Pedidos directos (sem requisição): fornecedor, item, preço, estado final. */
const PEDIDOS: Array<{ fornecedor: string; sku: string; quantidade: number; preco: number; haDias: number; prazo: number;
  estado: 'RASCUNHO' | 'ENVIADO' | 'CONFIRMADO' | 'EM_TRANSITO' | 'CANCELADO'; motivo?: string }> = [
  { fornecedor: 'FOR-0002', sku: 'ALI-010', quantidade: 200, preco: 140, haDias: 1, prazo: 10, estado: 'RASCUNHO' },
  { fornecedor: 'FOR-0005', sku: 'ALI-002', quantidade: 50, preco: 2_850, haDias: 5, prazo: 14, estado: 'ENVIADO' },
  { fornecedor: 'FOR-0001', sku: 'ALI-009', quantidade: 80, preco: 845, haDias: 12, prazo: 7, estado: 'CONFIRMADO' },
  { fornecedor: 'FOR-0005', sku: 'ALI-005', quantidade: 60, preco: 2_380, haDias: 18, prazo: 21, estado: 'EM_TRANSITO' },
  { fornecedor: 'FOR-0002', sku: 'BEB-001', quantidade: 100, preco: 175, haDias: 28, prazo: 7, estado: 'CANCELADO',
    motivo: 'Fornecedor sem stock até Fevereiro.' },
];

export async function seedDemoCompras(prisma: PrismaClient, tenantId: string): Promise<void> {
  const utilizadores = await prisma.user.findMany({ where: { tenantId }, select: { id: true, email: true } });
  const id = (p: Papel) => {
    const u = utilizadores.find((x) => x.email === `${p}@demo.mz`);
    if (!u) throw new Error(`[seed:demo-compras] utilizador ${p}@demo.mz em falta`);
    return u;
  };
  const ctx = (p: Papel) => ({ tenantId, userId: id(p).id });
  const correr = <T>(p: Papel, fn: () => Promise<T>) => runWithTenantContext(ctx(p), fn);

  // ── Circuitos de aprovação ────────────────────────────────────────────────
  if ((await prisma.configuracaoWorkflow.count({ where: { tenantId } })) === 0) {
    const ap = (...ps: Papel[]) => ps.map((p) => ({ usuarioId: id(p).id, email: id(p).email }));
    await correr('admin', () => comprasService.criarConfiguracaoWorkflow({
      nome: 'Aprovação de requisições de compra', tipo: 'REQUISICAO_COMPRA', ativo: true,
      niveis: [
        { nivel: 1, nome: 'Chefia de departamento', valorMinimo: 0, valorMaximo: MAX, tipoAprovacao: 'QUALQUER_UM', aprovadores: ap('gestor', 'admin') },
        { nivel: 2, nome: 'Direcção financeira', valorMinimo: 100_000, valorMaximo: MAX, tipoAprovacao: 'QUALQUER_UM', aprovadores: ap('financeiro') },
        { nivel: 3, nome: 'Administração', valorMinimo: 750_000, valorMaximo: MAX, tipoAprovacao: 'TODOS', aprovadores: ap('admin', 'financeiro') },
      ],
    }, ctx('admin')));
    await correr('admin', () => comprasService.criarConfiguracaoWorkflow({
      nome: 'Aprovação de pedidos de compra', tipo: 'PEDIDO_COMPRA', ativo: false,
      niveis: [
        { nivel: 1, nome: 'Responsável de compras', valorMinimo: 0, valorMaximo: MAX, tipoAprovacao: 'QUALQUER_UM', aprovadores: ap('gestor') },
        { nivel: 2, nome: 'Direcção financeira', valorMinimo: 250_000, valorMaximo: MAX, tipoAprovacao: 'QUALQUER_UM', aprovadores: ap('financeiro', 'admin') },
      ],
    }, ctx('admin')));
    console.log('[seed:demo-compras] circuitos: requisições (3 níveis) e pedidos de compra (2 níveis, inactivo).');
  }

  const reais = await prisma.requisicaoCompra.count({ where: { tenantId, solicitanteId: { not: 'seed-user' } } });
  if (reais > 0) {
    console.log('[seed:demo-compras] requisições já semeadas — nada a fazer.');
    return;
  }

  const produtos = await prisma.produto.findMany({
    where: { tenantId, sku: { in: [...new Set([...REQUISICOES.flatMap((r) => r.itens.map((i) => i.sku)), ...PEDIDOS.map((p) => p.sku)].filter(Boolean) as string[])] } },
    select: { id: true, sku: true, nome: true, precoCompra: true, unidadeMedida: true },
  });
  const produto = (sku: string) => {
    const p = produtos.find((x) => x.sku === sku);
    if (!p) throw new Error(`[seed:demo-compras] produto ${sku} em falta — correr o seed de vendas antes.`);
    return p;
  };
  const linha = (i: Item) => {
    if (i.sku) {
      const p = produto(i.sku);
      return { produtoId: p.id, descricao: p.nome, quantidade: i.quantidade, unidadeMedida: p.unidadeMedida, precoEstimado: Number(p.precoCompra) };
    }
    return { descricao: i.descricao!, quantidade: i.quantidade, unidadeMedida: i.unidade!, precoEstimado: i.preco! };
  };

  // ── Requisições ───────────────────────────────────────────────────────────
  const reqId = new Map<string, string>();
  // Da mais antiga para a mais recente: a numeração da série acompanha as datas.
  for (const r of [...REQUISICOES].sort((a, b) => b.haDias - a.haDias)) {
    const req = await correr(r.solicitante, () => comprasService.criarRequisicao({
      data: haDias(r.haDias), departamento: r.departamento, prioridade: r.prioridade,
      justificativa: r.justificativa, dataEntregaDesejada: daquiA(30 - r.haDias / 2),
      itens: r.itens.map(linha),
    }, ctx(r.solicitante)));
    reqId.set(r.chave, req.id);
    if (r.rascunho) continue;
    if (r.cancelar) {
      await correr(r.solicitante, () => comprasService.cancelarRequisicao(req.id, r.cancelar!, ctx(r.solicitante)));
      continue;
    }
    await correr(r.solicitante, () => comprasService.submeterRequisicao(req.id, ctx(r.solicitante)));
    for (const [aprovador, nivel, status, observacoes] of r.decisoes ?? []) {
      await correr(aprovador, () => comprasService.decidirAprovacao({ documentoId: req.id, nivel, status, observacoes }, ctx(aprovador)));
    }
  }

  // ── Cotações e conversão em pedido ────────────────────────────────────────
  const fornecedores = await prisma.fornecedor.findMany({ where: { tenantId }, select: { id: true, codigo: true } });
  const fornecedor = (codigo: string) => {
    const f = fornecedores.find((x) => x.codigo === codigo);
    if (!f) throw new Error(`[seed:demo-compras] fornecedor ${codigo} em falta — correr o seed de compras antes.`);
    return f.id;
  };
  let pedidos = 0;
  for (const c of COTACOES) {
    const req = REQUISICOES.find((r) => r.chave === c.req)!;
    const requisicaoCompraId = reqId.get(c.req)!;
    const cot = await correr('gestor', () => comprasService.criarCotacao({
      requisicaoCompraId, dataValidade: daquiA(15),
      observacoes: `Consulta ao mercado para a requisição de ${req.departamento}.`,
      itens: req.itens.map((i) => { const l = linha(i); return { produtoId: l.produtoId, descricao: l.descricao, quantidade: l.quantidade, unidadeMedida: l.unidadeMedida }; }),
      fornecedoresIds: c.convidados.map(([cod]) => fornecedor(cod)),
    }, ctx('gestor')));
    await correr('gestor', () => comprasService.enviarCotacao(cot.id, ctx('gestor')));
    const itensCot = await prisma.itemCotacao.findMany({ where: { tenantId, cotacaoId: cot.id } });
    const precoBase = (descricao: string) => req.itens.map(linha).find((l) => l.descricao === descricao)!.precoEstimado;
    for (const [cod, factor, prazo] of c.convidados) {
      await correr('gestor', () => comprasService.registarResposta({
        cotacaoId: cot.id, fornecedorId: fornecedor(cod), prazoEntregaDias: prazo, condicoesPagamento: '30 dias',
        respostas: itensCot.map((it) => ({
          itemCotacaoId: it.id, prazoEntregaDias: prazo,
          precoUnitario: Math.round(precoBase(it.descricao) * factor * 100) / 100,
        })),
      }, ctx('gestor')));
    }
    if (!c.vencedor) continue;
    await correr('gestor', () => comprasService.adjudicarCotacao({ cotacaoId: cot.id, fornecedorVencedorId: fornecedor(c.vencedor!) }, ctx('gestor')));
    const pc = await correr('gestor', () => comprasService.converterRequisicaoEmPedido(requisicaoCompraId, cot.id, ctx('gestor')));
    await correr('gestor', () => comprasService.enviarPedido(pc.id, ctx('gestor')));
    if (c.converter === 'confirmar') await correr('gestor', () => comprasService.confirmarPedido(pc.id, ctx('gestor')));
    pedidos++;
  }

  // ── Pedidos directos ──────────────────────────────────────────────────────
  for (const p of [...PEDIDOS].sort((a, b) => b.haDias - a.haDias)) {
    const prod = produto(p.sku);
    const pc = await correr('gestor', () => comprasService.criarPedido({
      fornecedorId: fornecedor(p.fornecedor), data: haDias(p.haDias),
      condicoesPagamento: '30 dias após recepção', prazoEntregaDias: p.prazo,
      dataEntregaPrevista: daquiA(p.prazo - p.haDias), enderecoEntrega: 'Armazém principal — Av. das Indústrias, Machava',
      itens: [{ produtoId: prod.id, descricao: prod.nome, quantidade: p.quantidade, unidadeMedida: prod.unidadeMedida, precoUnitario: p.preco, desconto: 0, taxaIva: 0.16 }],
    }, ctx('gestor')));
    const passos: Array<() => Promise<unknown>> = [];
    if (p.estado !== 'RASCUNHO') passos.push(() => comprasService.enviarPedido(pc.id, ctx('gestor')));
    if (p.estado === 'CONFIRMADO' || p.estado === 'EM_TRANSITO') passos.push(() => comprasService.confirmarPedido(pc.id, ctx('gestor')));
    if (p.estado === 'EM_TRANSITO') passos.push(() => comprasService.marcarPedidoEmTransito(pc.id, ctx('gestor')));
    if (p.estado === 'CANCELADO') passos.push(() => comprasService.cancelarPedido(pc.id, p.motivo!, ctx('gestor')));
    for (const passo of passos) await correr('gestor', passo);
    pedidos++;
  }

  console.log(`[seed:demo-compras] ${REQUISICOES.length} requisições, ${COTACOES.length} cotações, ${pedidos} pedidos de compra.`);
}
