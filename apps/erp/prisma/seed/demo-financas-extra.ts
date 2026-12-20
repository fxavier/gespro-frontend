/**
 * Seed de finanças do tenant demo — o que os outros seeds de finanças deixavam vazio:
 * centros de custo e reconciliação bancária (extractos importados, período em curso).
 *
 * Entra PELOS SERVIÇOS, dentro de `runWithTenantContext`, como o utilizador
 * `financeiro@demo.mz` (o `db:seed` corre com `tsx -C react-server`, ver `contas-pagar.ts`):
 *  - `criarCentroCusto` / `atualizarCentroCusto` (contabilidade.service);
 *  - `importarExtracto` (o mesmo caminho do ecrã «Importar extracto»: CSV → MovimentoBancario);
 *  - `abrirPeriodo` + `executarReconciliacao` (reconciliacao.service).
 * Nenhuma escrita directa pelo Prisma.
 *
 * O QUE FICA DE FORA, E PORQUÊ — os oráculos golden (`test/integration/financas-golden/`)
 * semeiam este tenant com o relógio ancorado em 2026-09-23 e conferem sentinelas que estes
 * dados partiriam:
 *  - NO SEED DAS GOLDENS (o helper corre-o com `SEED_PARA_GOLDENS=1`; o `pnpm db:seed` cria-os):
 *    · CompromissoTesouraria — a projecção exige `compromissosManuais: 0` e lê-os nos números
 *      (`seedCompromissos`, pelo `criarCompromisso` do serviço);
 *    · RegularizacaoInventario — cada uma lança D 223 / C 211 e D 6112 / C 223 nos meses que a
 *      DFC e o balancete conferem (`seedRegularizacoes`, pelo `regularizarInventario` do serviço).
 *  - Lançamentos de qualquer espécie (apuramento do IVA, fecho/reabertura de período, que exige
 *    o IVA apurado e o período anterior fechado, encerramento e aplicação do resultado):
 *    a DFC confere o movimento LANCADO+ESTORNADO de 2026-01 a 2026-09 lançamento a lançamento,
 *    um único exercício (2026, sem anterior) e os 13 períodos ABERTO.
 *  - MovimentoContabilistico e correspondências: a única conta bancária com conta PGC própria é
 *    o Standard Bank (123), que não tem partidas no razão; as outras três partilham a 121 e o
 *    serviço recusa projectá-las (CONTA_PGC_PARTILHADA — o E2E 15 assinala-o). Dar partidas à
 *    123 seria um lançamento novo nos meses que a DFC confere.
 *
 * Por isso o Standard Bank fica com o retrato honesto de uma reconciliação a meio: o extracto
 * do mês passado importado, o período aberto e os movimentos do banco por contabilizar
 * (juros, retenção, comissão — a comissão com a sugestão de lançamento da regra 6981).
 *
 * Datas relativas a hoje (dia civil de Maputo), para a demo nunca envelhecer.
 * Idempotente: centros pela chave natural (`codigo`); cada extracto pelo nome do ficheiro
 * (o conteúdo muda com o dia, logo o hash do serviço não chega); o período só se abre se a
 * conta ainda não tiver nenhum.
 */
import type { PrismaClient } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { runWithTenantContext } from '../../src/server/db/tenant-extension';
import {
  atualizarCentroCusto,
  criarCentroCusto,
  diaCivilEmMaputo,
} from '../../src/server/services/financas/contabilidade.service';
import { importarExtracto } from '../../src/server/services/reconciliacao/importacao.service';
import { abrirPeriodo, executarReconciliacao } from '../../src/server/services/reconciliacao/reconciliacao.service';
import { criarCompromisso } from '../../src/server/services/financas/projecao.service';
import {
  definirSistemaInventario,
  preverRegularizacao,
  regularizarInventario,
} from '../../src/server/services/financas/regularizacao-inventario.service';

const LOG = '[seed:demo-financas-extra]';
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

// ---------------------------------------------------------------------------
// Dias civis (Africa/Maputo) — aritmética sobre o calendário, nunca sobre instantes
// ---------------------------------------------------------------------------

interface Dia { ano: number; mes: number; dia: number }

/** Dia civil deslocado de `n` dias (o `Date.UTC` só serve de calendário). */
function somarDias(d: Dia, n: number): Dia {
  const u = new Date(Date.UTC(d.ano, d.mes - 1, d.dia + n));
  return { ano: u.getUTCFullYear(), mes: u.getUTCMonth() + 1, dia: u.getUTCDate() };
}
const ultimoDiaDoMes = (ano: number, mes: number) => new Date(Date.UTC(ano, mes, 0)).getUTCDate();
const iso = (d: Dia) => `${d.ano}-${String(d.mes).padStart(2, '0')}-${String(d.dia).padStart(2, '0')}`;
const compacto = (d: Dia) => iso(d).replace(/-/g, '');
/** Meio-dia local do dia civil — o que o ecrã de abertura de período envia (`dataDoDia`). */
const meioDia = (d: Dia) => new Date(d.ano, d.mes - 1, d.dia, 12);

// ---------------------------------------------------------------------------
// Centros de custo
// ---------------------------------------------------------------------------

type TipoCentro = 'DEPARTAMENTO' | 'PROJETO' | 'FILIAL' | 'OUTRO';
interface Centro {
  codigo: string;
  nome: string;
  descricao: string;
  tipo: TipoCentro;
  responsavel: 'admin' | 'gestor' | 'financeiro';
  orcamento?: number;
  /** Centro encerrado: criado e depois desactivado (fica no histórico das partidas). */
  inactivo?: true;
}

const CENTROS: Centro[] = [
  { codigo: 'CC-ADM', nome: 'Administração e Finanças', descricao: 'Direcção-geral, contabilidade e tesouraria.', tipo: 'DEPARTAMENTO', responsavel: 'financeiro', orcamento: 1_800_000 },
  { codigo: 'CC-COM', nome: 'Comercial e Vendas', descricao: 'Força de vendas, marketing e apoio ao cliente.', tipo: 'DEPARTAMENTO', responsavel: 'gestor', orcamento: 2_400_000 },
  { codigo: 'CC-LOG', nome: 'Logística e Armazém', descricao: 'Recepção, armazenagem e expedição de mercadoria.', tipo: 'DEPARTAMENTO', responsavel: 'gestor', orcamento: 950_000 },
  { codigo: 'CC-TI', nome: 'Tecnologias de Informação', descricao: 'Infra-estrutura, licenças e suporte informático.', tipo: 'DEPARTAMENTO', responsavel: 'admin', orcamento: 600_000 },
  { codigo: 'CC-RH', nome: 'Recursos Humanos', descricao: 'Recrutamento, formação e processamento salarial.', tipo: 'DEPARTAMENTO', responsavel: 'admin', orcamento: 420_000 },
  { codigo: 'CC-MPT', nome: 'Loja Maputo — Baixa', descricao: 'Loja da Av. 25 de Setembro.', tipo: 'FILIAL', responsavel: 'gestor', orcamento: 1_350_000 },
  { codigo: 'CC-MAT', nome: 'Filial da Matola', descricao: 'Ponto de venda e armazém da Matola.', tipo: 'FILIAL', responsavel: 'gestor', orcamento: 900_000 },
  { codigo: 'CC-NPL', nome: 'Filial de Nampula', descricao: 'Distribuição para a zona norte.', tipo: 'FILIAL', responsavel: 'gestor', orcamento: 750_000 },
  { codigo: 'CC-PRJ-ERP', nome: 'Projecto de implementação do ERP', descricao: 'Migração de dados, formação e arranque do GestPro.', tipo: 'PROJETO', responsavel: 'financeiro', orcamento: 480_000 },
  { codigo: 'CC-BEI', nome: 'Filial da Beira (encerrada)', descricao: 'Encerrada no fim do contrato de arrendamento.', tipo: 'FILIAL', responsavel: 'gestor', inactivo: true },
];

async function seedCentrosCusto(
  prisma: PrismaClient,
  tenantId: string,
  utilizadores: Record<Centro['responsavel'], string>,
  ctx: { tenantId: string; userId: string },
): Promise<number> {
  let criados = 0;
  for (const c of CENTROS) {
    const existe = await prisma.centroCusto.findFirst({ where: { tenantId, codigo: c.codigo }, select: { id: true } });
    if (existe) continue;
    const centro = await criarCentroCusto(
      {
        codigo: c.codigo,
        nome: c.nome,
        descricao: c.descricao,
        tipo: c.tipo,
        responsavelId: utilizadores[c.responsavel],
        ...(c.orcamento !== undefined ? { orcamento: c.orcamento } : {}),
      },
      ctx,
    );
    if (c.inactivo) await atualizarCentroCusto({ id: centro.id, ativo: false }, ctx);
    criados++;
  }
  return criados;
}

// ---------------------------------------------------------------------------
// Extractos bancários (CSV, como o banco os exporta) → importarExtracto
// ---------------------------------------------------------------------------

interface LinhaCsv {
  dia: Dia;
  referencia: string;
  descricao: string;
  /** Com sinal: positivo entra na conta, negativo sai (o parser lê o sinal sem coluna de tipo). */
  valor: Prisma.Decimal;
}

/** Ordena por dia, acumula o saldo e escreve o CSV. Devolve também o saldo final. */
function montarCsv(saldoInicial: Prisma.Decimal, linhas: LinhaCsv[]): { csv: string; saldoFinal: Prisma.Decimal } {
  const ordenadas = [...linhas].sort((a, b) => iso(a.dia).localeCompare(iso(b.dia)));
  let saldo = saldoInicial;
  const corpo = ordenadas.map((l) => {
    saldo = saldo.plus(l.valor);
    return [l.referencia, iso(l.dia), l.descricao, l.valor.toFixed(2), saldo.toFixed(2)].join(';');
  });
  return { csv: ['referencia;data;descricao;valor;saldo', ...corpo].join('\n') + '\n', saldoFinal: saldo };
}

async function contaBancaria(prisma: PrismaClient, tenantId: string, banco: string, numeroConta: string): Promise<string> {
  const conta = await prisma.contaBancaria.findFirst({ where: { tenantId, banco, numeroConta }, select: { id: true } });
  if (!conta) throw new Error(`${LOG} ContaBancaria ${banco} / ${numeroConta} em falta — correr o seed de finanças antes.`);
  return conta.id;
}

async function jaImportado(prisma: PrismaClient, tenantId: string, contaBancariaId: string, nomeFicheiro: string) {
  return (await prisma.importacaoExtracto.count({ where: { tenantId, contaBancariaId, nomeFicheiro } })) > 0;
}

const FICHEIRO_MILLENNIUM = 'demo-extracto-millennium-bim-178903456.csv';
const FICHEIRO_STANDARD = 'demo-extracto-standard-bank-0103331290004.csv';

/**
 * Millennium bim — conta à ordem principal, últimos 90 dias até ontem: as transferências e
 * cheques a fornecedores que o seed de contas a pagar registou (mesma referência, valor e dia),
 * recebimentos de clientes de facturas pagas (referência = número da factura) e as comissões
 * mensais. Partilha a conta PGC 121 com o BCI e a M-Pesa, por isso NÃO se reconcilia (o serviço
 * recusa com CONTA_PGC_PARTILHADA): os movimentos ficam pendentes, como ficariam pela UI.
 */
async function extractoMillennium(prisma: PrismaClient, tenantId: string, hoje: Dia): Promise<LinhaCsv[]> {
  const inicio = somarDias(hoje, -90);
  const ontem = somarDias(hoje, -1);
  const naJanela = (d: Dia) => iso(d) >= iso(inicio) && iso(d) <= iso(ontem);
  const linhas: LinhaCsv[] = [];

  const pagamentos = await prisma.pagamento.findMany({
    where: { tenantId, formaPagamento: { in: ['TRANSFERENCIA_BANCARIA', 'CHEQUE'] } },
    select: { dataPagamento: true, valor: true, referencia: true, numero: true, formaPagamento: true },
    orderBy: { dataPagamento: 'asc' },
  });
  for (const p of pagamentos) {
    const dia = diaCivilEmMaputo(p.dataPagamento);
    if (!naJanela(dia)) continue;
    linhas.push({
      dia,
      referencia: p.referencia ?? p.numero,
      descricao: p.formaPagamento === 'CHEQUE' ? `Cheque pago ${p.referencia ?? ''}`.trim() : `Transferência emitida ${p.numero}`,
      valor: D(p.valor).negated(),
    });
  }

  const recebidas = await prisma.fatura.findMany({
    where: { tenantId, status: 'PAGA', dataPagamento: { not: null } },
    select: { numero: true, totalPago: true, dataPagamento: true, clienteId: true },
    orderBy: { dataPagamento: 'desc' },
    take: 40,
  });
  const clientes = new Map(
    (
      await prisma.cliente.findMany({
        where: { tenantId, id: { in: recebidas.map((f) => f.clienteId) } },
        select: { id: true, nome: true },
      })
    ).map((c) => [c.id, c.nome]),
  );
  let recebimentos = 0;
  for (const f of recebidas) {
    const dia = diaCivilEmMaputo(f.dataPagamento!);
    if (!naJanela(dia) || recebimentos >= 8) continue;
    linhas.push({
      dia,
      referencia: f.numero,
      descricao: `Transferência recebida — ${clientes.get(f.clienteId) ?? 'cliente'}`,
      valor: D(f.totalPago),
    });
    recebimentos++;
  }

  // Comissão de manutenção e imposto de selo (4 %) no último dia de cada mês da janela.
  for (let k = 3; k >= 1; k--) {
    const alvo = new Date(Date.UTC(hoje.ano, hoje.mes - 1 - k, 1));
    const ano = alvo.getUTCFullYear();
    const mes = alvo.getUTCMonth() + 1;
    const dia: Dia = { ano, mes, dia: ultimoDiaDoMes(ano, mes) };
    if (!naJanela(dia)) continue;
    linhas.push({ dia, referencia: `COM-${compacto(dia)}`, descricao: 'Comissão de manutenção de conta', valor: D('-350.00') });
    linhas.push({ dia, referencia: `IS-${compacto(dia)}`, descricao: 'Imposto de selo s/ comissão', valor: D('-14.00') });
  }
  return linhas;
}

/**
 * Standard Bank — depósito a prazo (PGC 123), extracto do mês civil anterior: constituição do
 * depósito, juros do mês, retenção na fonte e a comissão (que a regra 6981 sugere contabilizar).
 */
function extractoStandard(hoje: Dia): { linhas: LinhaCsv[]; inicio: Dia; fim: Dia } {
  const anterior = new Date(Date.UTC(hoje.ano, hoje.mes - 2, 1));
  const ano = anterior.getUTCFullYear();
  const mes = anterior.getUTCMonth() + 1;
  const inicio: Dia = { ano, mes, dia: 1 };
  const fim: Dia = { ano, mes, dia: ultimoDiaDoMes(ano, mes) };
  const meio: Dia = { ano, mes, dia: 15 };
  const capital = D('1500000.00');
  const juros = capital.times('0.075').times(30).dividedBy(365).toDecimalPlaces(2); // 7,5 % a.a., 30 dias
  const retencao = juros.times('0.20').toDecimalPlaces(2); // IRPC retido na fonte, 20 %
  const ref = `${ano}${String(mes).padStart(2, '0')}`;
  return {
    inicio,
    fim,
    linhas: [
      { dia: inicio, referencia: `DP-${ref}-001`, descricao: 'Constituição de depósito a prazo 90 dias (7,5 % a.a.)', valor: capital },
      { dia: meio, referencia: `COM-${compacto(meio)}`, descricao: 'Comissão de manutenção de conta', valor: D('-250.00') },
      { dia: meio, referencia: `IS-${compacto(meio)}`, descricao: 'Imposto de selo s/ comissão', valor: D('-10.00') },
      { dia: fim, referencia: `JDP-${ref}`, descricao: 'Juros de depósito a prazo (30 dias)', valor: juros },
      { dia: fim, referencia: `RF-${ref}`, descricao: 'Retenção na fonte IRPC s/ juros (20 %)', valor: retencao.negated() },
    ],
  };
}

// ---------------------------------------------------------------------------
// Compromissos de tesouraria (entradas e saídas previstas que nenhum documento mostra)
// ---------------------------------------------------------------------------

type Recorrencia = 'UNICA' | 'MENSAL' | 'TRIMESTRAL' | 'ANUAL';
interface Compromisso {
  descricao: string;
  tipo: 'ENTRADA' | 'SAIDA';
  valor: number;
  /** Dias a partir de hoje até à primeira ocorrência. */
  emDias: number;
  recorrencia: Recorrencia;
  /** Dias a partir de hoje até à última ocorrência (só recorrentes). */
  fimEmDias?: number;
  observacoes?: string;
}

const COMPROMISSOS: Compromisso[] = [
  { descricao: 'Renda do escritório da Av. Julius Nyerere', tipo: 'SAIDA', valor: 85000, emDias: 8, recorrencia: 'MENSAL', observacoes: 'Contrato de arrendamento até ao fim de 2027.' },
  { descricao: 'Prestação do empréstimo BCI de equipamento', tipo: 'SAIDA', valor: 120000, emDias: 15, recorrencia: 'MENSAL', fimEmDias: 365, observacoes: 'Capital + juros; última prestação daqui a um ano.' },
  { descricao: 'Internet e telefone (TMcel Empresas)', tipo: 'SAIDA', valor: 12500, emDias: 3, recorrencia: 'MENSAL' },
  { descricao: 'Pagamento por conta do IRPC', tipo: 'SAIDA', valor: 150000, emDias: 40, recorrencia: 'TRIMESTRAL' },
  { descricao: 'Seguro multirriscos das instalações', tipo: 'SAIDA', valor: 48000, emDias: 60, recorrencia: 'ANUAL' },
  { descricao: 'Aquisição de viatura de distribuição', tipo: 'SAIDA', valor: 1350000, emDias: 50, recorrencia: 'UNICA', observacoes: 'Proposta aprovada; pagamento na entrega.' },
  { descricao: 'Contrato de manutenção — Hotel Polana', tipo: 'ENTRADA', valor: 220000, emDias: 10, recorrencia: 'MENSAL', fimEmDias: 300 },
  { descricao: 'Venda da viatura usada (Toyota Hilux 2018)', tipo: 'ENTRADA', valor: 650000, emDias: 45, recorrencia: 'UNICA' },
  { descricao: 'Subsídio do INEFP à formação profissional', tipo: 'ENTRADA', valor: 95000, emDias: 75, recorrencia: 'UNICA', observacoes: 'Aprovado; data de transferência estimada.' },
];

/** Idempotente pela descrição (entre os não apagados). */
async function seedCompromissos(prisma: PrismaClient, tenantId: string, hoje: Dia, ctx: { tenantId: string; userId: string }) {
  let criados = 0;
  for (const c of COMPROMISSOS) {
    const existe = await prisma.compromissoTesouraria.count({ where: { tenantId, descricao: c.descricao, deletedAt: null } });
    if (existe) continue;
    await criarCompromisso(
      {
        descricao: c.descricao,
        tipo: c.tipo,
        valor: c.valor,
        dataPrevista: meioDia(somarDias(hoje, c.emDias)),
        recorrencia: c.recorrencia,
        dataFimRecorrencia: c.fimEmDias === undefined ? undefined : meioDia(somarDias(hoje, c.fimEmDias)),
        observacoes: c.observacoes,
      },
      ctx,
    );
    criados++;
  }
  return criados;
}

// ---------------------------------------------------------------------------
// Regularizações de inventário (sistema periódico, ADR-0042)
// ---------------------------------------------------------------------------

/**
 * Passa o tenant a inventário PERIÓDICO e regulariza, por ordem, cada mês já terminado do exercício
 * — como o contabilista faria no ecrã. Os custos que a pré-visualização pede (inventário inicial e
 * produtos sem Ei nem compra) levam a sugestão do próprio formulário, o `precoCompra`.
 * Idempotente: um mês já regularizado salta; o primeiro impedimento (ex.: período fechado à mão)
 * pára a sequência, porque as seguintes dependem da anterior.
 */
async function seedRegularizacoes(prisma: PrismaClient, tenantId: string, ctx: { tenantId: string; userId: string }) {
  await definirSistemaInventario({ sistema: 'PERIODICO' }, ctx);
  const periodos = await prisma.periodoContabil.findMany({
    where: { tenantId, ordem: { not: 13 }, dataFim: { lt: new Date() }, exercicio: { estado: 'ABERTO' } },
    orderBy: { dataInicio: 'asc' },
    select: { id: true, codigo: true },
  });
  let criadas = 0;
  for (const periodo of periodos) {
    const feita = await prisma.regularizacaoInventario.count({
      where: { tenantId, periodoId: periodo.id, estado: 'REGULARIZADA' },
    });
    if (feita) continue;
    const previsao = await preverRegularizacao({ periodoId: periodo.id }, ctx);
    if (previsao.impedimentos.length) {
      console.log(`${LOG} regularização de ${periodo.codigo} parada: ${previsao.impedimentos.join(', ')}.`);
      break;
    }
    const sugestoes = (l: { produtoId: string; sugestao: string }[]) =>
      Object.fromEntries(l.map((x) => [x.produtoId, x.sugestao]));
    await regularizarInventario(
      {
        periodoId: periodo.id,
        custosIniciais: sugestoes(previsao.inicialEmFalta),
        custosDeclarados: sugestoes(previsao.semCusto),
      },
      ctx,
    );
    criadas++;
  }
  return criadas;
}

// ---------------------------------------------------------------------------
// Entrada
// ---------------------------------------------------------------------------

export async function seedDemoFinancasExtra(prisma: PrismaClient, tenantId: string): Promise<void> {
  const porEmail = async (email: string) => {
    const u = await prisma.user.findFirst({ where: { tenantId, email }, select: { id: true } });
    if (!u) throw new Error(`${LOG} utilizador ${email} em falta — correr o seed de utilizadores antes.`);
    return u.id;
  };
  const utilizadores = {
    admin: await porEmail('admin@demo.mz'),
    gestor: await porEmail('gestor@demo.mz'),
    financeiro: await porEmail('financeiro@demo.mz'),
  };
  const ctx = { tenantId, userId: utilizadores.financeiro };
  const hoje = diaCivilEmMaputo(new Date());

  const millennium = await contaBancaria(prisma, tenantId, 'Millennium bim', '178903456');
  const standard = await contaBancaria(prisma, tenantId, 'Standard Bank', '0103331290004');

  await runWithTenantContext(ctx, async () => {
    const centros = await seedCentrosCusto(prisma, tenantId, utilizadores, ctx);

    let importados = 0;
    if (!(await jaImportado(prisma, tenantId, millennium, FICHEIRO_MILLENNIUM))) {
      const { csv } = montarCsv(D('1850000.00'), await extractoMillennium(prisma, tenantId, hoje));
      const r = await importarExtracto(
        { contaBancariaId: millennium, nomeFicheiro: FICHEIRO_MILLENNIUM, conteudo: new TextEncoder().encode(csv) },
        ctx,
      );
      if (r.estado === 'IMPORTADO') importados += r.criados;
    }

    const sb = extractoStandard(hoje);
    const { csv, saldoFinal } = montarCsv(D(0), sb.linhas);
    let standardMexido = false;
    if (!(await jaImportado(prisma, tenantId, standard, FICHEIRO_STANDARD))) {
      const r = await importarExtracto(
        { contaBancariaId: standard, nomeFicheiro: FICHEIRO_STANDARD, conteudo: new TextEncoder().encode(csv) },
        ctx,
      );
      if (r.estado === 'IMPORTADO') importados += r.criados;
      standardMexido = true;
    }
    // O período só se abre numa conta que ainda não tenha nenhum (um aberto à mão, ou pelo
    // E2E 15, já é o «período em curso» e o serviço recusaria outro).
    if ((await prisma.periodoReconciliacao.count({ where: { tenantId, contaBancariaId: standard } })) === 0) {
      await abrirPeriodo(
        {
          contaBancariaId: standard,
          dataInicio: meioDia(sb.inicio),
          dataFim: meioDia(sb.fim),
          saldoInicialBanco: D(0),
          saldoFinalBanco: saldoFinal,
        },
        ctx,
      );
      standardMexido = true;
    }
    // O ecrã corre o motor a seguir a importar: o período passa a EM_RECONCILIACAO e os
    // movimentos do banco sem contrapartida no razão ficam nas excepções.
    if (standardMexido) await executarReconciliacao(standard, ctx);

    // As goldens proíbem compromissos e lançamentos novos (ver cabeçalho).
    const paraGoldens = process.env.SEED_PARA_GOLDENS === '1';
    const compromissos = paraGoldens ? 0 : await seedCompromissos(prisma, tenantId, hoje, ctx);
    const regularizacoes = paraGoldens ? 0 : await seedRegularizacoes(prisma, tenantId, ctx);

    console.log(
      `${LOG} centros de custo: ${centros} criados; movimentos bancários importados: ${importados}; ` +
        `compromissos de tesouraria: ${compromissos} criados; regularizações de inventário: ${regularizacoes}.`,
    );
  });
}
