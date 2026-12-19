/**
 * Seed de demonstração — OPERAÇÕES (frota, transporte, tickets), SERVIÇOS e NOTIFICAÇÕES.
 *
 * O `seedOperacoes` (operacoes.ts) só deixa o catálogo: categorias de ticket, uma equipa,
 * duas viaturas e dois motoristas. Este módulo dá-lhes uso — documentos, manutenções,
 * abastecimentos, actividades, rotas com pontos e entregas, tickets com histórico, o
 * catálogo de serviços com técnicos, agendamentos, avaliações e contratos, e o centro de
 * notificações com preferências.
 *
 * Tudo entra PELOS SERVIÇOS (como o `contas-pagar.ts`), dentro de `runWithTenantContext`,
 * com o utilizador demo que faria a operação na UI; os inputs passam pelos MESMOS schemas
 * Zod das Server Actions. Prisma directo só onde não há serviço que escreva a tabela:
 *   - `PontoEntrega` — nenhum serviço cria pontos de rota;
 *   - `MembroEquipeSuporte` — nenhum serviço gere membros de equipa.
 *
 * Nada aqui lança na contabilidade: manutenções, abastecimentos e serviços não têm contrato
 * com o WS D. Os números (ATI/TKT/ENT) saem das séries; os códigos de agendamento saem do
 * próprio serviço.
 *
 * E-mail: nenhuma notificação daqui envia e-mail. Emitem-se com `canal: 'IN_APP'` (nascem
 * `ENVIADO`, o varredor #758 nunca lhes pega) e o `despacharNotificacoes` nunca é chamado.
 *
 * Documentos de viatura/motorista sem anexo: o `anexo` é opcional e o seed não carrega
 * ficheiros no armazenamento (ADR-0017) — o registo existe, o ficheiro não.
 *
 * Idempotência: cada secção tem uma sentinela (chave natural ou registo-marca). Uma segunda
 * corrida não acrescenta nada.
 *
 * Datas relativas a «agora», para a demo nunca envelhecer.
 */
import type { PrismaClient } from '@prisma/client';
import { runWithTenantContext } from '../../src/server/db/tenant-extension';
import { DEMO_USERS } from './demo-users';
import { viaturaService } from '../../src/server/services/operacoes/viatura.service';
import { motoristaService } from '../../src/server/services/operacoes/motorista.service';
import { atividadeService } from '../../src/server/services/operacoes/atividade.service';
import { rotaService } from '../../src/server/services/operacoes/rota.service';
import { entregaService } from '../../src/server/services/operacoes/entrega.service';
import { abastecimentoService } from '../../src/server/services/operacoes/abastecimento.service';
import { ticketService, equipeSuporteService } from '../../src/server/services/operacoes/ticket.service';
import { servicoService } from '../../src/server/services/compras/servico.service';
import { manutencaoService } from '../../src/server/services/inventario/manutencao.service';
import { notificacaoService } from '../../src/server/services/plataforma/notificacao.service';
import {
  CriarViaturaSchema,
  CriarDocumentoViaturaSchema,
  CriarDocumentoMotoristaSchema,
  CriarManutencaoViaturaSchema,
  RegistarAbastecimentoSchema,
  CriarAtividadeSchema,
  CriarRotaSchema,
  CriarEntregaSchema,
  TransitarEntregaSchema,
  RegistarProvaEntregaSchema,
} from '../../src/lib/validations/transporte';
import {
  CriarTicketSchema,
  TransitarTicketSchema,
  AtribuirTicketSchema,
  AdicionarComentarioTicketSchema,
  AvaliarTicketSchema,
  CriarEquipeSuporteSchema,
} from '../../src/lib/validations/tickets';
import {
  CreateCategoriaServicoSchema,
  CreateServicoSchema,
  CreateTecnicoServicoSchema,
  CreateAgendamentoServicoSchema,
  CreateAvaliacaoServicoSchema,
  CreateContratoServicoSchema,
  UpdateContratoServicoSchema,
} from '../../src/lib/validations/servicos';
import { ManutencaoAtivoCreateSchema } from '../../src/lib/validations/inventario-ativos';
import type { Ctx } from '../../src/server/services/types';

const DIA = 24 * 60 * 60 * 1000;
/** `n` dias a partir de agora, à hora `hora` de Maputo (UTC+2). */
function dias(n: number, hora = 9, minuto = 0): Date {
  const d = new Date(Date.now() + n * DIA);
  d.setUTCHours(hora - 2, minuto, 0, 0);
  return d;
}
const dinheiro = (v: number) => Math.round(v * 100) / 100;

type Papel = 'admin' | 'gestor' | 'financeiro' | 'operador' | 'leitura';
interface Utilizador { id: string; nome: string; email: string }

interface Contexto {
  prisma: PrismaClient;
  tenantId: string;
  u: Record<Papel, Utilizador>;
  /** Corre `fn` como o utilizador `papel` (contexto de tenant + auditoria com o seu id). */
  como<T>(papel: Papel, fn: (ctx: Ctx) => Promise<T>): Promise<T>;
}

// ===========================================================================
// Ponto de entrada
// ===========================================================================

export async function seedDemoOperacoes(prisma: PrismaClient, tenantId: string): Promise<void> {
  console.log('[seed:demo-operacoes] iniciado...');

  const users = await prisma.user.findMany({
    where: { tenantId, email: { in: DEMO_USERS.map((d) => d.email) } },
    select: { id: true, nome: true, email: true },
  });
  const porEmail = new Map(users.map((x) => [x.email, x]));
  const exigir = (email: string): Utilizador => {
    const x = porEmail.get(email);
    if (!x) throw new Error(`[seed:demo-operacoes] utilizador ${email} em falta — correr o seed de utilizadores antes.`);
    return x;
  };
  const u: Record<Papel, Utilizador> = {
    admin: exigir('admin@demo.mz'),
    gestor: exigir('gestor@demo.mz'),
    financeiro: exigir('financeiro@demo.mz'),
    operador: exigir('operador@demo.mz'),
    leitura: exigir('leitura@demo.mz'),
  };

  const c: Contexto = {
    prisma,
    tenantId,
    u,
    como: (papel, fn) => {
      const ctx = { tenantId, userId: u[papel].id };
      return runWithTenantContext(ctx, () => fn(ctx));
    },
  };

  const frota = await seedFrota(c);
  await seedManutencaoActivos(c);
  await seedAtividades(c, frota);
  const transporte = await seedTransporte(c, frota);
  await seedTickets(c, frota, transporte);
  const servicos = await seedServicos(c);
  await seedNotificacoes(c, frota, servicos);

  console.log('[seed:demo-operacoes] concluído.');
}

// ===========================================================================
// Frota — viatura nova, documentos, manutenções, abastecimentos
// ===========================================================================

interface Frota {
  /** Viaturas do seed base + a nova, por matrícula. */
  viaturas: Record<'A' | 'B' | 'C', { id: string; matricula: string }>;
  motoristas: Record<'M1' | 'M2', { id: string; nome: string }>;
  /** Documento expirado e documento a expirar (para as notificações). */
  docExpiradoViaturaId: string | null;
  docAExpirarViaturaId: string | null;
  manutencaoPendenteViaturaId: string | null;
}

const MATRICULA_NOVA = 'AFG-417-MP';

async function seedFrota(c: Contexto): Promise<Frota> {
  const { prisma, tenantId } = c;

  // Viatura C — o seed base só tem duas, e uma demo com actividade e rota em curso ao mesmo
  // tempo precisa de uma terceira livre.
  if (!(await prisma.viatura.findFirst({ where: { tenantId, matricula: MATRICULA_NOVA }, select: { id: true } }))) {
    await c.como('gestor', (ctx) =>
      viaturaService.criarViatura(
        CriarViaturaSchema.parse({
          matricula: MATRICULA_NOVA,
          marca: 'Mitsubishi',
          modelo: 'Fuso Canter 3.5t',
          tipoViatura: 'PESADO_MERCADORIAS',
          capacidade: 3500,
          unidadeCapacidade: 'KG',
          localActividade: 'Maputo',
          dataInicioActividade: dias(-400),
          observacoes: 'Camião de distribuição — rotas Maputo/Matola/Marracuene.',
        }),
        ctx,
      ),
    );
  }

  const viaturasBd = await prisma.viatura.findMany({
    where: { tenantId, matricula: { in: ['MA-10-AB', 'MA-20-CD', MATRICULA_NOVA] } },
    select: { id: true, matricula: true },
  });
  const vPor = new Map(viaturasBd.map((v) => [v.matricula, v]));
  const viatura = (m: string) => {
    const v = vPor.get(m);
    if (!v) throw new Error(`[seed:demo-operacoes] viatura ${m} em falta — correr seedOperacoes antes.`);
    return v;
  };
  const motoristasBd = await prisma.motorista.findMany({
    where: { tenantId, numeroCarta: { in: ['CC-2020-001234', 'CC-2019-005678'] } },
    select: { id: true, nomeCompleto: true, numeroCarta: true },
  });
  const motorista = (carta: string) => {
    const m = motoristasBd.find((x) => x.numeroCarta === carta);
    if (!m) throw new Error(`[seed:demo-operacoes] motorista ${carta} em falta — correr seedOperacoes antes.`);
    return { id: m.id, nome: m.nomeCompleto };
  };

  const frota: Frota = {
    viaturas: { A: viatura('MA-10-AB'), B: viatura('MA-20-CD'), C: viatura(MATRICULA_NOVA) },
    motoristas: { M1: motorista('CC-2020-001234'), M2: motorista('CC-2019-005678') },
    docExpiradoViaturaId: null,
    docAExpirarViaturaId: null,
    manutencaoPendenteViaturaId: null,
  };
  const { A, B, C } = frota.viaturas;
  const { M1, M2 } = frota.motoristas;

  // Sentinela da secção: documentos de viatura já semeados?
  const jaTemDocs = (await prisma.documentoViatura.count({ where: { tenantId, viaturaId: { in: [A.id, B.id, C.id] } } })) > 0;
  if (jaTemDocs) {
    console.log('[seed:demo-operacoes] frota: documentos já existem — nada a fazer.');
    frota.docExpiradoViaturaId = B.id;
    frota.docAExpirarViaturaId = B.id;
    frota.manutencaoPendenteViaturaId = A.id;
    return frota;
  }

  await c.como('gestor', async (ctx) => {
    // ── Documentos de viatura (todos válidos; o expirado de B entra no fim, depois das rotas) ──
    const docs = [
      { v: A, tipo: 'LIVRETE', numero: 'LIV-MA10AB-2023', emissao: -700, validade: 2900, entidade: 'INATTER — Maputo' },
      { v: A, tipo: 'SEGURO', numero: 'EMOSE-AUTO-118734', emissao: -120, validade: 245, entidade: 'EMOSE — Empresa Moçambicana de Seguros' },
      { v: A, tipo: 'INSPECAO', numero: 'INSP-2026-04471', emissao: -90, validade: 275, entidade: 'Centro de Inspecção Auto da Matola' },
      { v: B, tipo: 'LIVRETE', numero: 'LIV-MA20CD-2023', emissao: -560, validade: 3000, entidade: 'INATTER — Matola' },
      { v: B, tipo: 'SEGURO', numero: 'HOLLARD-AUTO-55102', emissao: -200, validade: 165, entidade: 'Hollard Moçambique' },
      // A expirar dentro do prazo de alerta (30 dias) — fica PROXIMO_EXPIRAR.
      { v: B, tipo: 'INSPECAO', numero: 'INSP-2025-11983', emissao: -345, validade: 18, entidade: 'Centro de Inspecção Auto da Matola' },
      { v: C, tipo: 'LIVRETE', numero: 'LIV-AFG417MP-2025', emissao: -400, validade: 3200, entidade: 'INATTER — Maputo' },
      { v: C, tipo: 'SEGURO', numero: 'EMOSE-FROTA-20931', emissao: -60, validade: 305, entidade: 'EMOSE — Empresa Moçambicana de Seguros' },
      { v: C, tipo: 'MANIFESTO', numero: 'MAN-CARGA-7718', emissao: -60, validade: 305, entidade: 'Município de Maputo' },
    ] as const;
    for (const d of docs) {
      await viaturaService.adicionarDocumentoViatura(
        CriarDocumentoViaturaSchema.parse({
          viaturaId: d.v.id,
          tipo: d.tipo,
          numero: d.numero,
          dataEmissao: dias(d.emissao),
          dataValidade: dias(d.validade),
          entidadeEmissora: d.entidade,
        }),
        ctx,
      );
    }

    // ── Documentos de motorista ──
    const docsMot = [
      { m: M1, tipo: 'CARTA_CONDUCAO', numero: 'CC-2020-001234', emissao: -2100, validade: 1550, entidade: 'INATTER' },
      { m: M1, tipo: 'BI', numero: '110100234567B', emissao: -1500, validade: 300, entidade: 'Direcção de Identificação Civil — Maputo' },
      { m: M2, tipo: 'CARTA_CONDUCAO', numero: 'CC-2019-005678', emissao: -2350, validade: 1310, entidade: 'INATTER' },
      // BI a expirar: motivo de alerta, não impede o serviço (a regra olha à carta).
      { m: M2, tipo: 'BI', numero: '110200765432M', emissao: -1810, validade: 12, entidade: 'Direcção de Identificação Civil — Matola' },
    ] as const;
    for (const d of docsMot) {
      await motoristaService.adicionarDocumentoMotorista(
        CriarDocumentoMotoristaSchema.parse({
          motoristaId: d.m.id,
          tipo: d.tipo,
          numero: d.numero,
          dataEmissao: dias(d.emissao),
          dataValidade: dias(d.validade),
          entidadeEmissora: d.entidade,
        }),
        ctx,
      );
    }

    // ── Manutenções de viatura ──
    const manutencoes = [
      {
        viaturaId: A.id, tipo: 'PREVENTIVA', data: dias(-62), quilometragem: 45_210, criterio: 'Revisão dos 45.000 km',
        descricao: 'Revisão periódica: óleo do motor, filtros de óleo, ar e combustível, verificação de travões.',
        fornecedor: 'Toyota Moçambique — Oficina da Av. de Moçambique', custo: 18_750,
        pecasSubstituidas: 'Óleo 5W30 (7 L), filtro de óleo, filtro de ar, filtro de combustível',
        responsavel: 'Manuel António Cossa',
        proximaManutencaoData: dias(9), proximaManutencaoKm: 55_000, proximaManutencaoCriterio: 'Revisão dos 55.000 km',
      },
      {
        viaturaId: B.id, tipo: 'CORRECTIVA', data: dias(-21), quilometragem: 61_870,
        descricao: 'Substituição das pastilhas e discos de travão dianteiros após ruído na travagem.',
        fornecedor: 'Auto Peças Matola, Lda', custo: 8_500,
        pecasSubstituidas: 'Pastilhas de travão dianteiras, discos de travão (par)',
        responsavel: 'José Filipe Macuacua',
      },
      {
        viaturaId: C.id, tipo: 'PREVENTIVA', data: dias(-35), quilometragem: 18_400, criterio: 'Revisão anual',
        descricao: 'Revisão anual do camião: óleo, filtros, correias e afinação da embraiagem.',
        fornecedor: 'Fuso Center Maputo', custo: 24_300,
        pecasSubstituidas: 'Óleo 15W40 (9 L), filtros, correia do alternador',
        responsavel: 'Gestor Demo',
        proximaManutencaoData: dias(150), proximaManutencaoKm: 30_000,
      },
      {
        viaturaId: A.id, tipo: 'CORRECTIVA', data: dias(-130), quilometragem: 39_900,
        descricao: 'Reparação do ar condicionado — recarga de gás e substituição do filtro do habitáculo.',
        fornecedor: 'Frio Auto Maputo', custo: 4_200, responsavel: 'Manuel António Cossa',
      },
    ];
    for (const m of manutencoes) {
      await viaturaService.registarManutencao(CriarManutencaoViaturaSchema.parse(m), ctx);
    }
  });

  // ── Abastecimentos (registados pelo operador) ──
  await c.como('operador', async (ctx) => {
    const ab = [
      { v: A, m: M1, d: -55, km: 45_820, comb: 'DIESEL', l: 62.4, p: 87.97, posto: 'Petromoc — Av. Julius Nyerere', kmp: 610 },
      { v: A, m: M1, d: -34, km: 46_510, comb: 'DIESEL', l: 68.1, p: 87.97, posto: 'Total Energies — Sommerschield', kmp: 690 },
      { v: A, m: M1, d: -9, km: 47_240, comb: 'DIESEL', l: 64.7, p: 88.45, posto: 'Petromoc — Av. Julius Nyerere', kmp: 730 },
      { v: B, m: M2, d: -48, km: 61_300, comb: 'DIESEL', l: 55.0, p: 87.97, posto: 'Galp — Matola Rio', kmp: 520 },
      { v: B, m: M2, d: -26, km: 61_990, comb: 'DIESEL', l: 58.3, p: 87.97, posto: 'Galp — Matola Rio', kmp: 690 },
      { v: B, m: M2, d: -6, km: 62_640, comb: 'DIESEL', l: 57.6, p: 88.45, posto: 'Puma — Machava', kmp: 650 },
      { v: C, m: M2, d: -40, km: 18_950, comb: 'DIESEL', l: 110.0, p: 87.97, posto: 'Petromoc — Zimpeto', kmp: 550 },
      { v: C, m: M1, d: -12, km: 19_720, comb: 'DIESEL', l: 132.5, p: 88.45, posto: 'Petromoc — Zimpeto', kmp: 770 },
    ] as const;
    for (const a of ab) {
      await abastecimentoService.registarAbastecimento(
        RegistarAbastecimentoSchema.parse({
          viaturaId: a.v.id,
          motoristaId: a.m.id,
          data: dias(a.d, 7, 30),
          kmVeiculo: a.km,
          tipoCombustivel: a.comb,
          litros: a.l,
          valorLitro: a.p,
          valorTotal: dinheiro(a.l * a.p),
          posto: a.posto,
          notaFiscal: `VD ${String(Math.abs(a.d) * 137 + a.km).slice(-6)}`,
          kmPercorrido: a.kmp,
        }),
        ctx,
      );
    }
  });

  frota.docAExpirarViaturaId = B.id;
  frota.manutencaoPendenteViaturaId = A.id;
  console.log('[seed:demo-operacoes] frota: 9 documentos de viatura, 4 de motorista, 4 manutenções, 8 abastecimentos.');
  return frota;
}

/** Documento expirado de B — entra depois de as rotas de B terem andado (expirado trava o arranque). */
async function seedDocumentoExpirado(c: Contexto, frota: Frota): Promise<void> {
  const B = frota.viaturas.B;
  const existe = await c.prisma.documentoViatura.findFirst({
    where: { tenantId: c.tenantId, viaturaId: B.id, numero: 'TR-2025-00871' },
    select: { id: true },
  });
  frota.docExpiradoViaturaId = B.id;
  if (existe) return;
  await c.como('gestor', (ctx) =>
    viaturaService.adicionarDocumentoViatura(
      CriarDocumentoViaturaSchema.parse({
        viaturaId: B.id,
        tipo: 'TAXA_RADIO',
        numero: 'TR-2025-00871',
        dataEmissao: dias(-380),
        dataValidade: dias(-15),
        entidadeEmissora: 'INCM — Instituto Nacional das Comunicações',
        observacoes: 'Renovação pedida; aguarda pagamento da taxa.',
      }),
      ctx,
    ),
  );
}

// ===========================================================================
// Manutenção de activos (inventário) com peças — `tecnicoId` é um User
// ===========================================================================

async function seedManutencaoActivos(c: Contexto): Promise<void> {
  const { prisma, tenantId, u } = c;
  const ativos = await prisma.ativo.findMany({
    where: { tenantId, codigoInterno: { in: ['IMP-001', 'VEI-001', 'PC-001'] } },
    select: { id: true, codigoInterno: true },
  });
  const ativo = (cod: string) => ativos.find((a) => a.codigoInterno === cod)?.id;
  const toner = await prisma.produto.findFirst({ where: { tenantId, sku: 'TONER-001' }, select: { id: true } });
  const fornecedor = await prisma.fornecedor.findFirst({ where: { tenantId, codigo: 'FOR-0003' }, select: { id: true } });

  const manutencoes = [
    {
      ativo: 'IMP-001', tipo: 'CORRETIVA', prioridade: 'ALTA', dataAgendada: dias(-3),
      titulo: 'Substituição do rolo de alimentação e do fusor',
      descricao: 'Encravamentos constantes de papel e impressão com manchas — rolo gasto e fusor danificado.',
      procedimentos: '1. Desmontar a bandeja 2. Substituir o rolo 3. Substituir o fusor 4. Página de teste',
      tecnicoId: u.operador.id, responsavelId: u.gestor.id, fornecedorId: fornecedor?.id,
      custoEstimado: 10_850,
      pecas: [
        { nome: 'Rolo de alimentação HP M428', quantidade: 1, custoUnitario: 1_850, custoTotal: 1_850 },
        { nome: 'Kit fusor HP RM2-5399', quantidade: 1, custoUnitario: 6_200, custoTotal: 6_200 },
        { ...(toner ? { produtoId: toner.id } : {}), nome: 'Toner HP LaserJet', quantidade: 1, custoUnitario: 2_800, custoTotal: 2_800 },
      ],
    },
    {
      ativo: 'VEI-001', tipo: 'PREVENTIVA', prioridade: 'MEDIA', dataAgendada: dias(12),
      titulo: 'Revisão dos 30.000 km',
      descricao: 'Revisão programada conforme o plano do fabricante: óleo, filtros e inspecção de travões.',
      tecnicoId: u.operador.id, responsavelId: u.gestor.id,
      custoEstimado: 7_250, intervaloProximaManutencaoDias: 180,
      pecas: [
        { nome: 'Óleo de motor 5W30 (litro)', quantidade: 7, custoUnitario: 650, custoTotal: 4_550 },
        { nome: 'Filtro de óleo Toyota 90915-YZZD4', quantidade: 1, custoUnitario: 1_300, custoTotal: 1_300 },
        { nome: 'Filtro de ar Toyota 17801-0C010', quantidade: 1, custoUnitario: 1_400, custoTotal: 1_400 },
      ],
    },
    {
      ativo: 'PC-001', tipo: 'CORRETIVA', prioridade: 'MEDIA', dataAgendada: dias(5),
      titulo: 'Substituição do disco por SSD',
      descricao: 'Disco mecânico com sectores defeituosos; migrar para SSD de 500 GB e reinstalar o sistema.',
      tecnicoId: u.operador.id, responsavelId: u.admin.id,
      custoEstimado: 5_700,
      pecas: [
        { nome: 'SSD SATA 500 GB', quantidade: 1, custoUnitario: 4_200, custoTotal: 4_200 },
        { nome: 'Adaptador 2,5" para 3,5"', quantidade: 1, custoUnitario: 1_500, custoTotal: 1_500 },
      ],
    },
  ];

  let criadas = 0;
  await c.como('gestor', async (ctx) => {
    for (const { ativo: cod, ...m } of manutencoes) {
      const ativoId = ativo(cod);
      if (!ativoId) continue;
      const existe = await prisma.manutencaoAtivo.findFirst({ where: { tenantId, ativoId, titulo: m.titulo }, select: { id: true } });
      if (existe) continue;
      await manutencaoService.criarManutencao(ManutencaoAtivoCreateSchema.parse({ ...m, ativoId }), ctx);
      criadas += 1;
    }
  });
  console.log(`[seed:demo-operacoes] manutenção de activos: ${criadas} com peças.`);
}

// ===========================================================================
// Actividades (entidade central do transporte) — histórico pelos transitar
// ===========================================================================

const SENTINELA_ATIVIDADE = 'Entrega de material de escritório à delegação da Matola';

async function seedAtividades(c: Contexto, frota: Frota): Promise<void> {
  const { prisma, tenantId } = c;
  if (await prisma.atividade.findFirst({ where: { tenantId, titulo: SENTINELA_ATIVIDADE }, select: { id: true } })) {
    console.log('[seed:demo-operacoes] actividades: já existem — nada a fazer.');
    return;
  }
  const { A, B } = frota.viaturas;
  const { M1, M2 } = frota.motoristas;

  type Passo = ['EM_CURSO' | 'SUSPENSA' | 'CONCLUIDA' | 'CANCELADA', string];
  const atividades: Array<{ input: Record<string, unknown>; passos: Passo[] }> = [
    {
      input: {
        titulo: SENTINELA_ATIVIDADE, tipoActividade: 'TRANSPORTE_MERCADORIAS', localActividade: 'Matola — Av. União Africana',
        descricao: 'Transporte de 40 caixas de papel A4 e consumíveis de impressão.',
        dataInicioPrevista: dias(-18, 8), dataConclusaoPrevista: dias(-18, 13), viaturaId: B.id, motoristaResponsavelId: M2.id, prioridade: 'MEDIA',
      },
      passos: [['EM_CURSO', 'Saída do armazém central.'], ['CONCLUIDA', 'Material entregue e guia assinada.']],
    },
    {
      input: {
        titulo: 'Deslocação da equipa comercial a Marracuene', tipoActividade: 'TRANSPORTE_PESSOAL', localActividade: 'Marracuene',
        descricao: 'Visita a três clientes da zona norte com a equipa comercial.',
        dataInicioPrevista: dias(-7, 7), dataConclusaoPrevista: dias(-7, 17), viaturaId: A.id, motoristaResponsavelId: M1.id, prioridade: 'BAIXA',
      },
      passos: [['EM_CURSO', 'Partida às 07h15.'], ['SUSPENSA', 'Pneu furado na EN1 — a aguardar assistência.'], ['EM_CURSO', 'Pneu substituído, viagem retomada.'], ['CONCLUIDA', 'Equipa de regresso ao escritório.']],
    },
    {
      input: {
        titulo: 'Recolha de equipamento informático no fornecedor', tipoActividade: 'MISSAO_SERVICO', localActividade: 'Maputo — Baixa',
        descricao: 'Levantar dez monitores e cinco portáteis encomendados.',
        dataInicioPrevista: dias(0, 8), dataConclusaoPrevista: dias(0, 16), viaturaId: A.id, motoristaResponsavelId: M1.id, prioridade: 'ALTA',
      },
      passos: [['EM_CURSO', 'A caminho do fornecedor.']],
    },
    {
      input: {
        titulo: 'Transporte de mercadoria para a feira da FACIM', tipoActividade: 'TRANSPORTE_MERCADORIAS', localActividade: 'Ricatla — Recinto da FACIM',
        descricao: 'Montagem do stand: expositores, amostras e material promocional.',
        dataInicioPrevista: dias(6, 7), dataConclusaoPrevista: dias(6, 18), viaturaId: B.id, motoristaResponsavelId: M2.id, prioridade: 'URGENTE',
        observacoes: 'Confirmar acesso ao recinto na véspera.',
      },
      passos: [],
    },
    {
      input: {
        titulo: 'Deslocação ao porto de Maputo para desalfandegamento', tipoActividade: 'DESLOCACAO', localActividade: 'Porto de Maputo',
        dataInicioPrevista: dias(-3, 9), dataConclusaoPrevista: dias(-3, 12), viaturaId: B.id, motoristaResponsavelId: M2.id, prioridade: 'MEDIA',
      },
      passos: [['CANCELADA', 'Despachante adiou a vistoria; reagendar quando houver data.']],
    },
  ];

  for (const a of atividades) {
    const criada = await c.como('gestor', (ctx) => atividadeService.criarAtividade(CriarAtividadeSchema.parse(a.input), ctx));
    for (const [estado, descricao] of a.passos) {
      await c.como('operador', (ctx) => atividadeService.transitarAtividade(criada.id, estado, descricao, ctx));
    }
  }
  console.log(`[seed:demo-operacoes] actividades: ${atividades.length} (2 concluídas, 1 em curso, 1 planeada, 1 cancelada).`);
}

// ===========================================================================
// Rotas, pontos de entrega e entregas
// ===========================================================================

interface Transporte {
  entregaFalhadaId: string | null;
  entregaFalhadaNumero: string | null;
}

const SENTINELA_ROTA = 'Distribuição Maputo Centro — semana passada';

async function seedTransporte(c: Contexto, frota: Frota): Promise<Transporte> {
  const { prisma, tenantId } = c;
  const sentinela = await prisma.rota.findFirst({ where: { tenantId, nome: SENTINELA_ROTA }, select: { id: true } });
  if (sentinela) {
    console.log('[seed:demo-operacoes] rotas e entregas: já existem — nada a fazer.');
    await seedDocumentoExpirado(c, frota);
    const falhada = await prisma.entrega.findFirst({
      where: { tenantId, estado: 'FALHADA', motivoFalha: { startsWith: 'Cliente ausente' } },
      select: { id: true, numero: true },
    });
    return { entregaFalhadaId: falhada?.id ?? null, entregaFalhadaNumero: falhada?.numero ?? null };
  }

  const clientes = await prisma.cliente.findMany({
    where: { tenantId, codigo: { startsWith: 'CLI-' } },
    select: { id: true, nome: true, telefone: true, codigo: true },
    orderBy: { codigo: 'asc' },
    take: 6,
  });
  if (clientes.length < 3) throw new Error('[seed:demo-operacoes] faltam clientes — correr seedComercial antes.');
  const produtos = await prisma.produto.findMany({
    where: { tenantId, deletedAt: null },
    select: { id: true, nome: true, precoVenda: true },
    orderBy: { sku: 'asc' },
    take: 12,
  });
  if (produtos.length < 3) throw new Error('[seed:demo-operacoes] faltam produtos — correr seedInventario antes.');
  const cli = (i: number) => clientes[i % clientes.length];
  const prod = (i: number) => produtos[i % produtos.length];
  const telefone = (x: { telefone: string | null }) => x.telefone && x.telefone.length >= 9 ? x.telefone : '+258 84 000 0000';

  const { B, C } = frota.viaturas;
  const { M1, M2 } = frota.motoristas;

  const ENDERECOS = [
    { endereco: 'Av. 24 de Julho, 1123', cidade: 'Maputo', lat: -25.9692, lng: 32.5732 },
    { endereco: 'Rua da Imprensa, 256', cidade: 'Maputo', lat: -25.9686, lng: 32.5803 },
    { endereco: 'Av. Eduardo Mondlane, 2890', cidade: 'Maputo', lat: -25.9588, lng: 32.5741 },
    { endereco: 'Av. União Africana, 45', cidade: 'Matola', lat: -25.9622, lng: 32.4589 },
    { endereco: 'Estrada Nacional 4, Km 9', cidade: 'Matola', lat: -25.9071, lng: 32.4712 },
    { endereco: 'Av. Vladimir Lenine, 3412', cidade: 'Maputo', lat: -25.9500, lng: 32.5841 },
    { endereco: 'Rua dos Desportistas, 77', cidade: 'Maputo', lat: -25.9742, lng: 32.5711 },
  ];

  /** Cria uma entrega pelo serviço, com 1–2 itens de produtos reais. */
  async function novaEntrega(i: number, extra: { rotaId?: string; viaturaId?: string; motoristaId?: string; dataAgendada: Date; prioridade?: string; observacoes?: string }) {
    const cliente = cli(i);
    const e = ENDERECOS[i % ENDERECOS.length];
    const itens = [prod(i), prod(i + 5)].map((p, k) => {
      const quantidade = 2 + ((i + k) % 4) * 3;
      const preco = Number(p.precoVenda ?? 500);
      return { produtoId: p.id, produtoNome: p.nome, quantidade, peso: dinheiro(quantidade * 1.8), volume: dinheiro(quantidade * 0.012), valor: dinheiro(quantidade * preco) };
    });
    const soma = (k: 'peso' | 'volume' | 'valor') => dinheiro(itens.reduce((s, it) => s + it[k], 0));
    return c.como('operador', (ctx) =>
      entregaService.criarEntrega(
        CriarEntregaSchema.parse({
          clienteId: cliente.id, clienteNome: cliente.nome, clienteTelefone: telefone(cliente),
          enderecoEntrega: e.endereco, cidade: e.cidade,
          ...extra,
          itens, pesoTotal: soma('peso'), volumeTotal: soma('volume'), valorCarga: soma('valor'),
          taxaEntrega: e.cidade === 'Matola' ? 750 : 450,
        }),
        ctx,
      ),
    );
  }
  const transitarEntrega = (id: string, estadoAlvo: string, motivoFalha?: string) =>
    c.como('operador', (ctx) => entregaService.transitarEntrega(TransitarEntregaSchema.parse({ entregaId: id, estadoAlvo, motivoFalha }), ctx));
  const provaEntrega = (id: string, recebedor: string, quando: Date) =>
    c.como('operador', (ctx) =>
      entregaService.registarProvaEntrega(
        RegistarProvaEntregaSchema.parse({ entregaId: id, tipo: 'ASSINATURA', dados: `assinatura:${recebedor}`, recebedor, dataHora: quando }),
        ctx,
      ),
    );

  /** Pontos de rota: nenhum serviço os cria — Prisma directo, sempre com `tenantId`. */
  async function pontos(rotaId: string, lista: Array<{ entrega?: { id: string; clienteId: string; clienteNome: string }; i: number; estado: 'PENDENTE' | 'EM_TRANSITO' | 'ENTREGUE' | 'FALHADA'; hora: Date; chegada?: Date; tipo?: 'COLETA' | 'ENTREGA' | 'PARADA' }>) {
    for (const [ordem, p] of lista.entries()) {
      const e = ENDERECOS[p.i % ENDERECOS.length];
      await prisma.pontoEntrega.create({
        data: {
          tenantId, rotaId, ordem: ordem + 1, tipo: p.tipo ?? 'ENTREGA',
          clienteId: p.entrega?.clienteId ?? null, clienteNome: p.entrega?.clienteNome ?? null,
          endereco: p.tipo === 'COLETA' ? 'Armazém Principal — Av. das Indústrias, 1200' : e.endereco,
          cidade: p.tipo === 'COLETA' ? 'Machava' : e.cidade,
          latitude: e.lat, longitude: e.lng,
          horaEstimada: p.hora, horaChegada: p.chegada ?? null,
          horaSaida: p.chegada ? new Date(p.chegada.getTime() + 15 * 60_000) : null,
          estado: p.estado, entregaId: p.entrega?.id ?? null,
        },
      });
    }
  }

  // ── Rota 1: concluída (semana passada), viatura B ──
  const r1 = await c.como('gestor', (ctx) =>
    rotaService.criarRota(
      CriarRotaSchema.parse({
        nome: SENTINELA_ROTA, origem: 'Armazém Principal — Machava', destino: 'Maputo Centro',
        descricao: 'Distribuição semanal aos clientes do centro da cidade.',
        viaturaId: B.id, motoristaId: M2.id, dataInicio: dias(-6, 7), dataFim: dias(-6, 15),
        distanciaTotal: 42.5, tempoEstimadoMin: 420, custoEstimado: 3_800,
      }),
      ctx,
    ),
  );
  const e1 = [
    await novaEntrega(0, { rotaId: r1.id, viaturaId: B.id, motoristaId: M2.id, dataAgendada: dias(-6, 9) }),
    await novaEntrega(1, { rotaId: r1.id, viaturaId: B.id, motoristaId: M2.id, dataAgendada: dias(-6, 11) }),
    await novaEntrega(2, { rotaId: r1.id, viaturaId: B.id, motoristaId: M2.id, dataAgendada: dias(-6, 13), prioridade: 'ALTA' }),
  ];
  await pontos(r1.id, [
    { i: 0, tipo: 'COLETA', estado: 'ENTREGUE', hora: dias(-6, 7), chegada: dias(-6, 7) },
    ...e1.map((e, k) => ({ entrega: e, i: k, estado: 'ENTREGUE' as const, hora: dias(-6, 9 + 2 * k), chegada: dias(-6, 9 + 2 * k, 10) })),
  ]);
  await c.como('operador', (ctx) => rotaService.transitarRota(r1.id, 'ATIVA', ctx));
  for (const [k, e] of e1.entries()) {
    await transitarEntrega(e.id, 'AGENDADA');
    await transitarEntrega(e.id, 'EM_TRANSITO');
    await provaEntrega(e.id, ['Ana Muianga', 'Rui Tembe', 'Célia Nhantumbo'][k], dias(-6, 9 + 2 * k, 20));
  }
  await c.como('operador', (ctx) => rotaService.transitarRota(r1.id, 'CONCLUIDA', ctx));

  // Abastecimento ligado à rota concluída (custos por rota).
  await c.como('operador', (ctx) =>
    abastecimentoService.registarAbastecimento(
      RegistarAbastecimentoSchema.parse({
        viaturaId: B.id, motoristaId: M2.id, data: dias(-6, 6, 45), kmVeiculo: 62_480, tipoCombustivel: 'DIESEL',
        litros: 40, valorLitro: 88.45, valorTotal: dinheiro(40 * 88.45), posto: 'Puma — Machava', notaFiscal: 'VD 204417',
        kmPercorrido: 470, rotaId: r1.id, observacoes: 'Abastecimento antes da distribuição semanal.',
      }),
      ctx,
    ),
  );

  // ── Rota 2: em curso (hoje), viatura C ──
  const r2 = await c.como('gestor', (ctx) =>
    rotaService.criarRota(
      CriarRotaSchema.parse({
        nome: 'Distribuição Matola — hoje', origem: 'Armazém Principal — Machava', destino: 'Matola',
        descricao: 'Entregas aos revendedores da Matola.',
        viaturaId: C.id, motoristaId: M2.id, dataInicio: dias(0, 7), dataFim: dias(0, 17),
        distanciaTotal: 58, tempoEstimadoMin: 480, custoEstimado: 5_200,
      }),
      ctx,
    ),
  );
  const e2 = [
    await novaEntrega(3, { rotaId: r2.id, viaturaId: C.id, motoristaId: M2.id, dataAgendada: dias(0, 9) }),
    await novaEntrega(4, { rotaId: r2.id, viaturaId: C.id, motoristaId: M2.id, dataAgendada: dias(0, 12), prioridade: 'URGENTE' }),
    await novaEntrega(5, { rotaId: r2.id, viaturaId: C.id, motoristaId: M2.id, dataAgendada: dias(0, 15) }),
  ];
  await pontos(r2.id, [
    { i: 0, tipo: 'COLETA', estado: 'ENTREGUE', hora: dias(0, 7), chegada: dias(0, 7, 5) },
    { entrega: e2[0], i: 3, estado: 'ENTREGUE', hora: dias(0, 9), chegada: dias(0, 9, 12) },
    { entrega: e2[1], i: 4, estado: 'EM_TRANSITO', hora: dias(0, 12) },
    { entrega: e2[2], i: 5, estado: 'PENDENTE', hora: dias(0, 15) },
  ]);
  await c.como('operador', (ctx) => rotaService.transitarRota(r2.id, 'ATIVA', ctx));
  await transitarEntrega(e2[0].id, 'AGENDADA');
  await transitarEntrega(e2[0].id, 'EM_TRANSITO');
  await provaEntrega(e2[0].id, 'Fernando Sitoe', dias(0, 9, 20));
  await transitarEntrega(e2[1].id, 'AGENDADA');
  await transitarEntrega(e2[1].id, 'EM_TRANSITO');
  await transitarEntrega(e2[2].id, 'AGENDADA');

  // ── Rota 3: planeada (próxima semana), viatura B ──
  const r3 = await c.como('gestor', (ctx) =>
    rotaService.criarRota(
      CriarRotaSchema.parse({
        nome: 'Distribuição Maputo Norte — próxima semana', origem: 'Armazém Principal — Machava', destino: 'Zimpeto',
        viaturaId: B.id, motoristaId: M1.id, dataInicio: dias(5, 7), dataFim: dias(5, 16),
        distanciaTotal: 37.2, tempoEstimadoMin: 360, custoEstimado: 3_100,
        observacoes: 'Confirmar disponibilidade dos clientes na véspera.',
      }),
      ctx,
    ),
  );
  const e3 = [
    await novaEntrega(6, { rotaId: r3.id, viaturaId: B.id, motoristaId: M1.id, dataAgendada: dias(5, 9) }),
    await novaEntrega(1, { rotaId: r3.id, viaturaId: B.id, motoristaId: M1.id, dataAgendada: dias(5, 11), prioridade: 'BAIXA' }),
  ];
  await pontos(r3.id, [
    { i: 0, tipo: 'COLETA', estado: 'PENDENTE', hora: dias(5, 7) },
    ...e3.map((e, k) => ({ entrega: e, i: 6 + k, estado: 'PENDENTE' as const, hora: dias(5, 9 + 2 * k) })),
  ]);
  await transitarEntrega(e3[0].id, 'AGENDADA');

  // ── Rota 4: cancelada ──
  const r4 = await c.como('gestor', (ctx) =>
    rotaService.criarRota(
      CriarRotaSchema.parse({
        nome: 'Entrega especial Boane', origem: 'Armazém Principal — Machava', destino: 'Boane',
        viaturaId: C.id, motoristaId: M1.id, dataInicio: dias(-10, 8), distanciaTotal: 31, tempoEstimadoMin: 150,
      }),
      ctx,
    ),
  );
  await c.como('gestor', (ctx) => rotaService.transitarRota(r4.id, 'CANCELADA', ctx, 'Cliente cancelou a encomenda.'));

  // ── Entregas fora de rota: uma falhada e uma pendente ──
  const falhada = await novaEntrega(2, { viaturaId: C.id, motoristaId: M1.id, dataAgendada: dias(-2, 10), observacoes: 'Ligar ao cliente antes de sair.' });
  await transitarEntrega(falhada.id, 'AGENDADA');
  await transitarEntrega(falhada.id, 'EM_TRANSITO');
  await transitarEntrega(falhada.id, 'FALHADA', 'Cliente ausente — loja fechada à hora combinada.');
  await novaEntrega(4, { dataAgendada: dias(3, 10), prioridade: 'ALTA', observacoes: 'Aguarda atribuição a uma rota.' });

  await seedDocumentoExpirado(c, frota);

  console.log('[seed:demo-operacoes] transporte: 4 rotas, 10 entregas, 11 pontos.');
  return { entregaFalhadaId: falhada.id, entregaFalhadaNumero: falhada.numero };
}

// ===========================================================================
// Tickets & suporte — equipa nova, membros, tickets com o seu histórico
// ===========================================================================

const SENTINELA_TICKET = 'Impressora do 1.º andar não imprime';

async function seedTickets(c: Contexto, frota: Frota, transporte: Transporte): Promise<void> {
  const { prisma, tenantId, u } = c;

  // Equipa de frota (pelo serviço) e membros (sem serviço — Prisma directo).
  const categorias = await prisma.categoriaTicket.findMany({ where: { tenantId }, select: { id: true, nome: true } });
  const cat = (nome: string) => categorias.find((x) => x.nome === nome)?.id;
  let frotaEquipa = await prisma.equipeSuporte.findFirst({ where: { tenantId, nome: 'Frota e Logística' }, select: { id: true } });
  if (!frotaEquipa) {
    frotaEquipa = await c.como('admin', (ctx) =>
      equipeSuporteService.criarEquipe(
        CriarEquipeSuporteSchema.parse({
          nome: 'Frota e Logística',
          descricao: 'Incidentes de viaturas, motoristas, rotas e entregas.',
          categorias: cat('Transporte') ? [cat('Transporte')] : [],
          horarioInicio: '07:00', horarioFim: '18:00', diasSemana: [1, 2, 3, 4, 5, 6],
        }),
        ctx,
      ),
    );
  }
  const ti = await prisma.equipeSuporte.findFirst({ where: { tenantId, nome: 'Suporte TI' }, select: { id: true } });
  if (!ti) throw new Error('[seed:demo-operacoes] equipa «Suporte TI» em falta — correr seedOperacoes antes.');

  const membros = [
    { equipeId: ti.id, user: u.gestor, cargo: 'Responsável de Sistemas', papel: 'LIDER', esp: ['Redes', 'Acessos'] },
    { equipeId: ti.id, user: u.operador, cargo: 'Técnico de Suporte', papel: 'AGENTE', esp: ['Hardware', 'Impressoras', 'Software'] },
    { equipeId: ti.id, user: u.admin, cargo: 'Administrador de Sistemas', papel: 'SUPERVISOR', esp: ['Licenças', 'Segurança'] },
    { equipeId: frotaEquipa.id, user: u.gestor, cargo: 'Gestor de Frota', papel: 'LIDER', esp: ['Viaturas', 'Manutenção'] },
    { equipeId: frotaEquipa.id, user: u.operador, cargo: 'Coordenador de Logística', papel: 'AGENTE', esp: ['Rotas', 'Entregas'] },
  ] as const;
  for (const m of membros) {
    await prisma.membroEquipeSuporte.upsert({
      where: { equipeId_usuarioId: { equipeId: m.equipeId, usuarioId: m.user.id } },
      update: {},
      create: {
        tenantId, equipeId: m.equipeId, usuarioId: m.user.id, nome: m.user.nome, email: m.user.email,
        cargo: m.cargo, papel: m.papel, especialidades: [...m.esp], dataEntrada: dias(-300),
      },
    });
  }

  if (await prisma.ticket.findFirst({ where: { tenantId, titulo: SENTINELA_TICKET }, select: { id: true } })) {
    console.log('[seed:demo-operacoes] tickets: já existem — nada a fazer.');
    return;
  }

  type Estado = 'EM_PROGRESSO' | 'AGUARDANDO_CLIENTE' | 'AGUARDANDO_TERCEIRO' | 'RESOLVIDO' | 'FECHADO' | 'CANCELADO';
  interface DefTicket {
    solicitante: Papel;
    input: Record<string, unknown>;
    agente?: Papel;
    equipe?: string;
    comentarios?: Array<[Papel, string, 'PUBLICA' | 'INTERNA']>;
    estados?: Array<[Estado, string]>;
    avaliacao?: [number, string];
  }
  const tickets: DefTicket[] = [
    {
      solicitante: 'financeiro', agente: 'operador', equipe: ti.id,
      input: { titulo: SENTINELA_TICKET, descricao: 'A impressora HP do 1.º andar encrava a cada duas folhas e deixa manchas no papel. Preciso de imprimir as facturas do mês.', tipo: 'INCIDENTE', categoriaId: cat('Hardware'), subcategoria: 'Impressora', prioridade: 'ALTA', tags: ['impressora', 'hp'] },
      comentarios: [['operador', 'Rolo de alimentação gasto. Manutenção do activo IMP-001 agendada com troca do fusor.', 'PUBLICA'], ['operador', 'Peças pedidas ao fornecedor de manutenção.', 'INTERNA']],
      estados: [['EM_PROGRESSO', 'Diagnóstico iniciado.']],
    },
    {
      solicitante: 'leitura', agente: 'gestor', equipe: ti.id,
      input: { titulo: 'Pedido de acesso ao módulo de Contabilidade', descricao: 'Preciso de consultar o balancete e o razão para a auditoria interna deste trimestre.', tipo: 'REQUISICAO', categoriaId: cat('Acesso'), subcategoria: 'Permissões', prioridade: 'NORMAL' },
      comentarios: [['gestor', 'Acesso de leitura concedido ao perfil. Confirme, por favor.', 'PUBLICA'], ['leitura', 'Confirmo, já consigo ver o balancete. Obrigado.', 'PUBLICA']],
      estados: [['EM_PROGRESSO', 'A rever permissões.'], ['RESOLVIDO', 'Permissão de leitura atribuída.'], ['FECHADO', 'Confirmado pelo solicitante.']],
      avaliacao: [5, 'Resolvido no próprio dia.'],
    },
    {
      solicitante: 'gestor', agente: 'operador', equipe: ti.id,
      input: { titulo: 'VPN desliga a cada 10 minutos', descricao: 'A ligação VPN ao escritório cai de 10 em 10 minutos quando trabalho a partir da delegação da Matola.', tipo: 'PROBLEMA', categoriaId: cat('Rede'), subcategoria: 'VPN', prioridade: 'URGENTE', tags: ['vpn', 'matola'] },
      comentarios: [['operador', 'Problema reproduzido; aberto pedido ao fornecedor de Internet (ref. TMCEL-88214).', 'PUBLICA']],
      estados: [['EM_PROGRESSO', 'Análise dos registos da firewall.'], ['AGUARDANDO_TERCEIRO', 'A aguardar o fornecedor de Internet.']],
    },
    {
      solicitante: 'operador', agente: 'gestor', equipe: frotaEquipa.id,
      input: { titulo: 'Hilux MA-10-AB com luz do motor acesa', descricao: 'A luz de avaria do motor acendeu na EN4 e a viatura perde potência nas subidas.', tipo: 'INCIDENTE', categoriaId: cat('Transporte'), subcategoria: 'Viatura', prioridade: 'ALTA', origemTipo: 'Viatura', origemId: frota.viaturas.A.id },
      comentarios: [['gestor', 'Diagnóstico na oficina: sensor MAF sujo. Limpo e luz apagada.', 'PUBLICA']],
      estados: [['EM_PROGRESSO', 'Viatura enviada à oficina.'], ['RESOLVIDO', 'Sensor limpo, sem avarias registadas.']],
    },
    {
      solicitante: 'operador',
      input: {
        titulo: `Entrega ${transporte.entregaFalhadaNumero ?? 'falhada'} — cliente ausente`,
        descricao: 'O motorista chegou à hora combinada e a loja estava fechada. É preciso reagendar com o cliente.',
        tipo: 'INCIDENTE', categoriaId: cat('Transporte'), subcategoria: 'Entrega', prioridade: 'NORMAL',
        ...(transporte.entregaFalhadaId ? { origemTipo: 'Entrega', origemId: transporte.entregaFalhadaId } : {}),
      },
    },
    {
      solicitante: 'financeiro', agente: 'operador', equipe: ti.id,
      input: { titulo: 'Instalar o pacote Office no portátil novo', descricao: 'O portátil entregue esta semana não tem o Office instalado nem a licença activada.', tipo: 'REQUISICAO', categoriaId: cat('Software'), subcategoria: 'Licenças', prioridade: 'BAIXA' },
      comentarios: [['operador', 'Pode deixar o portátil na sala de TI amanhã de manhã?', 'PUBLICA']],
      estados: [['EM_PROGRESSO', 'Licença reservada.'], ['AGUARDANDO_CLIENTE', 'A aguardar a entrega do portátil.']],
    },
    {
      solicitante: 'financeiro', agente: 'gestor', equipe: ti.id,
      input: { titulo: 'Como exportar o balancete para Excel?', descricao: 'Preciso de enviar o balancete de verificação ao contabilista externo em formato Excel.', tipo: 'CONSULTA', categoriaId: cat('Software'), subcategoria: 'Aplicações', prioridade: 'BAIXA' },
      comentarios: [['gestor', 'No ecrã do balancete use «Exportar» e escolha XLSX. Os filtros aplicados entram na exportação.', 'PUBLICA']],
      estados: [['EM_PROGRESSO', 'A responder.'], ['RESOLVIDO', 'Instruções enviadas.'], ['FECHADO', 'Sem mais questões.']],
      avaliacao: [4, 'Resposta clara.'],
    },
    {
      solicitante: 'admin',
      input: { titulo: 'Wi-Fi da sala de reuniões sem sinal', descricao: 'Durante a reunião de direcção o Wi-Fi da sala de reuniões deixou de responder.', tipo: 'INCIDENTE', categoriaId: cat('Rede'), subcategoria: 'Wi-Fi', prioridade: 'NORMAL' },
      estados: [['CANCELADO', 'O ponto de acesso voltou sozinho após o corte de energia.']],
    },
  ];

  for (const t of tickets) {
    const solicitante = u[t.solicitante];
    const criado = await c.como(t.solicitante, (ctx) =>
      ticketService.criarTicket(CriarTicketSchema.parse(t.input), { id: solicitante.id, nome: solicitante.nome, email: solicitante.email }, ctx),
    );
    if (t.agente) {
      await c.como('gestor', (ctx) =>
        ticketService.atribuirTicket(AtribuirTicketSchema.parse({ ticketId: criado.id, atribuidoParaId: u[t.agente!].id, equipeId: t.equipe }), u.gestor.nome, ctx),
      );
    }
    const comentarios = [...(t.comentarios ?? [])];
    // Primeiro comentário antes das transições (primeira resposta), os restantes depois.
    const primeiro = comentarios.shift();
    if (primeiro) await comentar(c, criado.id, primeiro);
    for (const [estadoAlvo, descricao] of t.estados ?? []) {
      const autor = t.agente ?? t.solicitante;
      await c.como(autor, (ctx) => ticketService.transitarTicket(TransitarTicketSchema.parse({ ticketId: criado.id, estadoAlvo, descricao }), u[autor].nome, ctx));
    }
    for (const com of comentarios) await comentar(c, criado.id, com);
    if (t.avaliacao) {
      await c.como(t.solicitante, (ctx) =>
        ticketService.avaliarTicket(AvaliarTicketSchema.parse({ ticketId: criado.id, nota: t.avaliacao![0], comentario: t.avaliacao![1] }), solicitante.id, ctx),
      );
    }
  }

  // Contadores desnormalizados dos membros, a partir dos tickets reais.
  for (const m of membros) {
    const [ativos, resolvidos] = await Promise.all([
      prisma.ticket.count({ where: { tenantId, equipeId: m.equipeId, atribuidoParaId: m.user.id, estado: { in: ['ABERTO', 'EM_PROGRESSO', 'AGUARDANDO_CLIENTE', 'AGUARDANDO_TERCEIRO'] } } }),
      prisma.ticket.count({ where: { tenantId, equipeId: m.equipeId, atribuidoParaId: m.user.id, estado: { in: ['RESOLVIDO', 'FECHADO'] } } }),
    ]);
    await prisma.membroEquipeSuporte.update({
      where: { equipeId_usuarioId: { equipeId: m.equipeId, usuarioId: m.user.id } },
      data: { ticketsAtivos: ativos, ticketsResolvidos: resolvidos, estado: ativos > 1 ? 'OCUPADO' : 'DISPONIVEL' },
    });
  }
  console.log(`[seed:demo-operacoes] tickets: ${tickets.length}, ${membros.length} membros de equipa.`);
}

async function comentar(c: Contexto, ticketId: string, [autor, descricao, visibilidade]: [Papel, string, 'PUBLICA' | 'INTERNA']) {
  await c.como(autor, (ctx) =>
    ticketService.adicionarComentario(
      AdicionarComentarioTicketSchema.parse({ ticketId, descricao, visibilidade }),
      { id: c.u[autor].id, nome: c.u[autor].nome },
      ctx,
    ),
  );
}

// ===========================================================================
// Serviços — categorias, catálogo, técnicos, agendamentos, avaliações, contratos
// ===========================================================================

interface Servicos { contratoAExpirar: { id: string; codigo: string } | null }

const CATEGORIAS_SERVICO = [
  { nome: 'Climatização', descricao: 'Instalação e manutenção de ar condicionado.', cor: '#0EA5E9', icone: 'Snowflake', ordem: 1 },
  { nome: 'Informática', descricao: 'Reparação de equipamentos e redes.', cor: '#6366F1', icone: 'Laptop', ordem: 2 },
  { nome: 'Instalações Eléctricas', descricao: 'Inspecções e certificação de instalações.', cor: '#F59E0B', icone: 'Zap', ordem: 3 },
  { nome: 'Limpeza e Higiene', descricao: 'Limpeza de escritórios e espaços comerciais.', cor: '#10B981', icone: 'Sparkles', ordem: 4 },
];

const DIAS_UTEIS = ['segunda', 'terca', 'quarta', 'quinta', 'sexta'];

const SERVICOS = [
  { codigo: 'SRV-AC-INST', nome: 'Instalação de ar condicionado split', categoria: 'Climatização', tipoServico: 'INSTALACAO', preco: 4_500, precoMinimo: 3_800, precoMaximo: 6_500, duracaoEstimada: 180, requerTecnico: true, nivelTecnicoRequerido: 'INTERMEDIARIO', descricao: 'Instalação de equipamento split até 24.000 BTU, incluindo suporte e até 3 m de tubagem.' },
  { codigo: 'SRV-AC-MAN', nome: 'Manutenção preventiva de ar condicionado', categoria: 'Climatização', tipoServico: 'MANUTENCAO', preco: 1_800, duracaoEstimada: 90, requerTecnico: true, nivelTecnicoRequerido: 'BASICO', descricao: 'Limpeza de filtros e serpentinas, verificação de gás e drenagem.' },
  { codigo: 'SRV-TI-REP', nome: 'Reparação de computadores', categoria: 'Informática', tipoServico: 'REPARACAO', preco: 1_200, duracaoEstimada: 120, requerTecnico: true, nivelTecnicoRequerido: 'INTERMEDIARIO', descricao: 'Diagnóstico e reparação de hardware e sistema operativo (peças à parte).' },
  { codigo: 'SRV-TI-REDE', nome: 'Instalação de ponto de rede estruturada', categoria: 'Informática', tipoServico: 'INSTALACAO', preco: 2_500, duracaoEstimada: 60, unidadeMedida: 'ponto', incluiMaterial: true, materialIncluido: 'Cabo Cat6 até 30 m, tomada RJ45 e certificação.', requerTecnico: true, nivelTecnicoRequerido: 'AVANCADO' },
  { codigo: 'SRV-ELE-INSP', nome: 'Inspecção de instalação eléctrica', categoria: 'Instalações Eléctricas', tipoServico: 'CONSULTORIA', preco: 3_500, duracaoEstimada: 120, requerTecnico: true, nivelTecnicoRequerido: 'AVANCADO', descricao: 'Inspecção com relatório técnico e recomendações.' },
  { codigo: 'SRV-LIMP-ESC', nome: 'Limpeza de escritórios', categoria: 'Limpeza e Higiene', tipoServico: 'LIMPEZA', preco: 9_500, duracaoEstimada: 240, unidadeMedida: 'mês', incluiMaterial: true, materialIncluido: 'Produtos de limpeza e consumíveis de higiene.', descricao: 'Limpeza diária de escritórios até 300 m².' },
] as const;

async function seedServicos(c: Contexto): Promise<Servicos> {
  const { prisma, tenantId } = c;

  // Categorias e catálogo — chave natural `nome`/`codigo`.
  await c.como('gestor', async (ctx) => {
    for (const cs of CATEGORIAS_SERVICO) {
      const existe = await prisma.categoriaServico.findFirst({ where: { tenantId, nome: cs.nome }, select: { id: true } });
      if (!existe) await servicoService.criarCategoria(CreateCategoriaServicoSchema.parse(cs), ctx);
    }
    const cats = await prisma.categoriaServico.findMany({ where: { tenantId }, select: { id: true, nome: true } });
    for (const { categoria, ...s } of SERVICOS) {
      const existe = await prisma.servico.findFirst({ where: { tenantId, codigo: s.codigo }, select: { id: true } });
      if (existe) continue;
      await servicoService.criarServico(
        CreateServicoSchema.parse({
          ...s,
          categoriaServicoId: cats.find((x) => x.nome === categoria)?.id,
          taxaIva: 0.16,
          diasDisponibilidade: DIAS_UTEIS,
          horaInicio: '08:00',
          horaFim: '17:00',
        }),
        ctx,
      );
    }
  });
  const servicosBd = await prisma.servico.findMany({
    where: { tenantId, codigo: { in: SERVICOS.map((s) => s.codigo) } },
    select: { id: true, codigo: true, nome: true, preco: true, duracaoEstimada: true },
  });
  const srv = (codigo: string) => {
    const s = servicosBd.find((x) => x.codigo === codigo);
    if (!s) throw new Error(`[seed:demo-operacoes] serviço ${codigo} em falta.`);
    return s;
  };

  // Técnicos — um por colaborador (até três), chave natural (tenant, colaborador).
  const colaboradores = await prisma.colaborador.findMany({
    where: { tenantId },
    select: { id: true, nome: true, email: true, telefone: true },
    orderBy: { codigo: 'asc' },
    take: 3,
  });
  const PERFIS = [
    { especialidades: ['Climatização', 'Instalações Eléctricas'], nivelTecnico: 'AVANCADO', custoHora: 850 },
    { especialidades: ['Informática', 'Redes'], nivelTecnico: 'INTERMEDIARIO', custoHora: 650 },
    { especialidades: ['Limpeza', 'Climatização'], nivelTecnico: 'BASICO', custoHora: 400 },
  ] as const;
  await c.como('gestor', async (ctx) => {
    for (const [i, col] of colaboradores.entries()) {
      const existe = await prisma.tecnicoServico.findFirst({ where: { tenantId, colaboradorId: col.id }, select: { id: true } });
      if (existe) continue;
      await servicoService.criarTecnico(
        CreateTecnicoServicoSchema.parse({
          colaboradorId: col.id,
          nome: col.nome,
          email: col.email ?? `tecnico${i + 1}@demo.mz`,
          telefone: col.telefone ?? '+258 84 000 0000',
          ...PERFIS[i % PERFIS.length],
        }),
        ctx,
      );
    }
  });
  const tecnicos = await prisma.tecnicoServico.findMany({ where: { tenantId }, select: { id: true }, orderBy: { createdAt: 'asc' } });
  const tecnico = (i: number) => (tecnicos.length ? tecnicos[i % tecnicos.length].id : undefined);

  const clientes = await prisma.cliente.findMany({
    where: { tenantId, codigo: { startsWith: 'CLI-' } },
    select: { id: true, nome: true, email: true, telefone: true },
    orderBy: { codigo: 'asc' },
    take: 6,
  });
  if (clientes.length < 3) throw new Error('[seed:demo-operacoes] faltam clientes — correr seedComercial antes.');
  const cli = (i: number) => clientes[i % clientes.length];

  // Agendamentos — sentinela: algum agendamento de um serviço deste catálogo.
  const jaAgendado = (await prisma.agendamentoServico.count({ where: { tenantId, servicoId: { in: servicosBd.map((s) => s.id) } } })) > 0;
  if (!jaAgendado) {
    type Status = 'CONFIRMADO' | 'EM_ANDAMENTO' | 'CONCLUIDO' | 'CANCELADO' | 'NAO_COMPARECEU';
    const LOCAIS = [
      { local: 'Escritório do cliente', endereco: 'Av. Julius Nyerere, 1418', cidade: 'Maputo', provincia: 'Maputo Cidade' },
      { local: 'Loja', endereco: 'Av. União Africana, 112', cidade: 'Matola', provincia: 'Maputo' },
      { local: 'Armazém', endereco: 'Estrada Nacional 4, Km 12', cidade: 'Matola', provincia: 'Maputo' },
      { local: 'Residência', endereco: 'Rua da Resistência, 905', cidade: 'Maputo', provincia: 'Maputo Cidade' },
    ];
    const agendamentos: Array<{ s: string; cli: number; dia: number; hora: number; caminho: Status[]; notas?: string; desconto?: number; avaliacao?: { nota: number; comentario: string; pos: string[]; neg: string[]; recomendaria: boolean } }> = [
      { s: 'SRV-AC-INST', cli: 1, dia: -24, hora: 9, caminho: ['CONFIRMADO', 'EM_ANDAMENTO', 'CONCLUIDO'], notas: 'Dois equipamentos instalados e testados.', avaliacao: { nota: 5, comentario: 'Equipa pontual e trabalho limpo.', pos: ['Pontualidade', 'Limpeza'], neg: [], recomendaria: true } },
      { s: 'SRV-TI-REP', cli: 0, dia: -15, hora: 10, caminho: ['CONFIRMADO', 'EM_ANDAMENTO', 'CONCLUIDO'], notas: 'Fonte de alimentação substituída.', avaliacao: { nota: 4, comentario: 'Resolvido, mas demorou mais do que o previsto.', pos: ['Competência técnica'], neg: ['Tempo de espera'], recomendaria: true } },
      { s: 'SRV-ELE-INSP', cli: 4, dia: -9, hora: 8, caminho: ['CONFIRMADO', 'EM_ANDAMENTO', 'CONCLUIDO'], notas: 'Relatório entregue; dois disjuntores a substituir.', desconto: 500, avaliacao: { nota: 3, comentario: 'Relatório útil, mas chegaram atrasados.', pos: ['Relatório detalhado'], neg: ['Atraso na chegada'], recomendaria: false } },
      { s: 'SRV-AC-MAN', cli: 2, dia: 0, hora: 14, caminho: ['CONFIRMADO', 'EM_ANDAMENTO'] },
      { s: 'SRV-TI-REDE', cli: 1, dia: 3, hora: 9, caminho: ['CONFIRMADO'] },
      { s: 'SRV-AC-MAN', cli: 3, dia: 8, hora: 10, caminho: ['CONFIRMADO'] },
      { s: 'SRV-LIMP-ESC', cli: 4, dia: 12, hora: 8, caminho: [] },
      { s: 'SRV-TI-REP', cli: 2, dia: -4, hora: 15, caminho: ['CANCELADO'], notas: undefined },
      { s: 'SRV-AC-MAN', cli: 0, dia: -2, hora: 11, caminho: ['CONFIRMADO', 'NAO_COMPARECEU'] },
    ];
    for (const [i, a] of agendamentos.entries()) {
      const s = srv(a.s);
      const cliente = cli(a.cli);
      const loc = LOCAIS[i % LOCAIS.length];
      const fim = a.hora + Math.ceil(s.duracaoEstimada / 60);
      const ag = await c.como('operador', (ctx) =>
        servicoService.criarAgendamento(
          CreateAgendamentoServicoSchema.parse({
            servicoId: s.id,
            clienteId: cliente.id,
            clienteNome: cliente.nome,
            clienteEmail: cliente.email ?? 'cliente@demo.mz',
            clienteTelefone: cliente.telefone ?? '+258 84 000 0000',
            tecnicoId: tecnico(i),
            dataAgendamento: dias(a.dia, a.hora),
            horaInicio: `${String(a.hora).padStart(2, '0')}:00`,
            horaFim: `${String(fim).padStart(2, '0')}:00`,
            duracaoEstimada: s.duracaoEstimada,
            ...loc,
            precoServico: Number(s.preco),
            ...(a.desconto ? { desconto: a.desconto } : {}),
            taxaIva: 0.16,
          }),
          ctx,
        ),
      );
      for (const status of a.caminho) {
        await c.como('operador', (ctx) =>
          servicoService.transitarAgendamento(ag.id, status, status === 'CONCLUIDO' ? a.notas : undefined, ctx),
        );
      }
      // Uma avaliação por serviço, no máximo: o `registarAvaliacao` recalcula a média somando
      // `Decimal`s com `+` (concatena texto) — com a segunda avaliação do MESMO serviço a média
      // rebenta o Decimal(3,2). Ver relatório do seed; não se corrige aqui.
      if (a.avaliacao) {
        await c.como('operador', (ctx) =>
          servicoService.registarAvaliacao(
            CreateAvaliacaoServicoSchema.parse({
              agendamentoServicoId: ag.id,
              servicoId: s.id,
              nota: a.avaliacao!.nota,
              comentario: a.avaliacao!.comentario,
              aspectosPositivos: a.avaliacao!.pos,
              aspectosNegativos: a.avaliacao!.neg,
              recomendaria: a.avaliacao!.recomendaria,
            }),
            ctx,
          ),
        );
      }
    }
    console.log(`[seed:demo-operacoes] serviços: ${agendamentos.length} agendamentos, 3 avaliações.`);
  }

  // Contratos — chave natural `codigo`.
  const contratos = [
    { codigo: 'CTR-2026-001', cli: 1, servicos: ['SRV-LIMP-ESC'], inicio: -150, fim: 215, periodicidade: 'MENSAL', valorMensal: 9_500, renovacaoAutomatica: true, observacoes: 'Limpeza diária das instalações, de segunda a sexta.' },
    { codigo: 'CTR-2026-002', cli: 4, servicos: ['SRV-AC-MAN'], inicio: -345, fim: 20, periodicidade: 'TRIMESTRAL', valorMensal: 2_400, observacoes: 'Manutenção de 8 equipamentos de ar condicionado. A renovar.' },
    { codigo: 'CTR-2026-003', cli: 0, servicos: ['SRV-TI-REP', 'SRV-TI-REDE'], inicio: -90, fim: 275, periodicidade: 'MENSAL', valorMensal: 6_000, observacoes: 'Suporte informático — 5 horas mensais incluídas.', pausar: true },
  ] as const;
  let contratoAExpirar: Servicos['contratoAExpirar'] = null;
  await c.como('gestor', async (ctx) => {
    for (const k of contratos) {
      let existente = await prisma.contratoServico.findFirst({ where: { tenantId, codigo: k.codigo }, select: { id: true, codigo: true } });
      if (!existente) {
        const cliente = cli(k.cli);
        const criado = await servicoService.criarContrato(
          CreateContratoServicoSchema.parse({
            codigo: k.codigo,
            clienteId: cliente.id,
            clienteNome: cliente.nome,
            servicosIds: k.servicos.map((x) => srv(x).id),
            dataInicio: dias(k.inicio),
            dataFim: dias(k.fim),
            renovacaoAutomatica: 'renovacaoAutomatica' in k ? k.renovacaoAutomatica : false,
            periodicidade: k.periodicidade,
            valorMensal: k.valorMensal,
            observacoes: k.observacoes,
          }),
          ctx,
        );
        if ('pausar' in k && k.pausar) {
          await servicoService.actualizarContrato(criado.id, UpdateContratoServicoSchema.parse({ status: 'PAUSADO', observacoes: `${k.observacoes} Suspenso a pedido do cliente até ao fim do trimestre.` }), ctx);
        }
        existente = { id: criado.id, codigo: criado.codigo };
      }
      if (k.codigo === 'CTR-2026-002') contratoAExpirar = existente;
    }
  });

  return { contratoAExpirar };
}

// ===========================================================================
// Notificações e preferências — só IN_APP, nada vai por e-mail
// ===========================================================================

const SENTINELA_NOTIFICACAO = 'Bem-vindo ao GestPro';

async function seedNotificacoes(c: Contexto, frota: Frota, servicos: Servicos): Promise<void> {
  const { prisma, tenantId, u } = c;

  // Preferências (pelo serviço, como o ecrã de preferências) — só para quem ainda não tem nenhuma.
  const PREFERENCIAS: Array<[Papel, Array<['DOCUMENTO_EXPIRADO' | 'DOCUMENTO_PROXIMO_EXPIRAR' | 'MANUTENCAO_PENDENTE' | 'ALERTA_SISTEMA', Array<'IN_APP' | 'EMAIL'>]>]> = [
    ['admin', [['DOCUMENTO_EXPIRADO', ['IN_APP', 'EMAIL']], ['DOCUMENTO_PROXIMO_EXPIRAR', ['IN_APP']], ['MANUTENCAO_PENDENTE', ['IN_APP']], ['ALERTA_SISTEMA', ['IN_APP']]]],
    ['gestor', [['DOCUMENTO_EXPIRADO', ['IN_APP', 'EMAIL']], ['DOCUMENTO_PROXIMO_EXPIRAR', ['IN_APP', 'EMAIL']], ['MANUTENCAO_PENDENTE', ['IN_APP', 'EMAIL']]]],
    ['operador', [['DOCUMENTO_PROXIMO_EXPIRAR', ['IN_APP']], ['MANUTENCAO_PENDENTE', ['IN_APP']]]],
    ['financeiro', [['DOCUMENTO_EXPIRADO', []], ['DOCUMENTO_PROXIMO_EXPIRAR', []], ['MANUTENCAO_PENDENTE', []]]],
  ];
  for (const [papel, prefs] of PREFERENCIAS) {
    const tem = await prisma.preferenciaNotificacao.count({ where: { tenantId, userId: u[papel].id } });
    if (tem > 0) continue;
    await c.como(papel, async (ctx) => {
      for (const [tipo, canais] of prefs) await notificacaoService.actualizarPreferencia(tipo, canais, ctx);
    });
  }

  if (await prisma.notificacao.findFirst({ where: { tenantId, userId: u.admin.id, titulo: SENTINELA_NOTIFICACAO }, select: { id: true } })) {
    console.log('[seed:demo-operacoes] notificações: já existem — nada a fazer.');
    return;
  }

  const B = frota.viaturas.B;
  const A = frota.viaturas.A;
  const M2 = frota.motoristas.M2;
  const frotaUsers: Papel[] = ['admin', 'gestor', 'operador'];
  type Dto = Parameters<typeof notificacaoService.emitirEmLote>[0][number];
  const base: Dto[] = [
    ...(['admin', 'gestor', 'financeiro', 'operador', 'leitura'] as Papel[]).map((p) => ({
      userId: u[p].id, tipo: 'ALERTA_SISTEMA' as const, titulo: SENTINELA_NOTIFICACAO,
      mensagem: 'A conta da Empresa Demo, Lda está pronta. Explore os módulos no menu lateral.',
    })),
    ...frotaUsers.flatMap((p) => [
      {
        userId: u[p].id, tipo: 'DOCUMENTO_EXPIRADO' as const, titulo: `${B.matricula} — Taxa de rádio expirada`,
        mensagem: `A taxa de rádio da viatura ${B.matricula} expirou há 15 dias. A viatura não pode iniciar actividades até à renovação.`,
        entidadeTipo: 'VEICULO_OU_MOTORISTA', entidadeId: B.id,
      },
      {
        userId: u[p].id, tipo: 'DOCUMENTO_PROXIMO_EXPIRAR' as const, titulo: `${B.matricula} — Inspecção expira em 18 dias`,
        mensagem: `A inspecção periódica da viatura ${B.matricula} expira em 18 dias. Agende a nova inspecção.`,
        entidadeTipo: 'VEICULO_OU_MOTORISTA', entidadeId: `${B.id}:inspecao`,
      },
      {
        userId: u[p].id, tipo: 'DOCUMENTO_PROXIMO_EXPIRAR' as const, titulo: `${M2.nome} — BI expira em 12 dias`,
        mensagem: `O Bilhete de Identidade do motorista ${M2.nome} expira em 12 dias.`,
        entidadeTipo: 'VEICULO_OU_MOTORISTA', entidadeId: M2.id,
      },
      {
        userId: u[p].id, tipo: 'MANUTENCAO_PENDENTE' as const, titulo: `${A.matricula} — Revisão dos 55.000 km`,
        mensagem: `A próxima revisão da viatura ${A.matricula} está prevista para daqui a 9 dias.`,
        entidadeTipo: 'VEICULO_OU_MOTORISTA', entidadeId: `${A.id}:manutencao`,
      },
    ]),
    ...(servicos.contratoAExpirar
      ? (['admin', 'gestor'] as Papel[]).map((p) => ({
          userId: u[p].id, tipo: 'ALERTA_SISTEMA' as const, titulo: `Contrato ${servicos.contratoAExpirar!.codigo} a expirar`,
          mensagem: `O contrato de serviço ${servicos.contratoAExpirar!.codigo} termina dentro de 20 dias e não tem renovação automática.`,
          entidadeTipo: 'ContratoServico', entidadeId: servicos.contratoAExpirar!.id,
        }))
      : []),
    {
      userId: u.operador.id, tipo: 'ALERTA_SISTEMA', titulo: 'Tickets atribuídos a si',
      mensagem: 'Tem tickets de suporte em curso atribuídos. Consulte «Os Meus Tickets».',
    },
  ];
  const dtos: Dto[] = base.map((d) => ({ ...d, canal: 'IN_APP' as const })); // IN_APP explícito: nasce ENVIADO, nunca há e-mail.

  const r = await notificacaoService.emitirEmLote(dtos, { tenantId });
  if (r.porDespachar.length > 0) {
    // Defesa: com canal IN_APP nunca acontece; se acontecer, não se envia nada daqui.
    throw new Error(`[seed:demo-operacoes] ${r.porDespachar.length} notificações ficaram por despachar por e-mail — o seed não envia e-mails.`);
  }

  // Algumas já lidas, como numa conta em uso.
  const lidas = await prisma.notificacao.findMany({
    where: { tenantId, id: { in: r.criadas }, OR: [{ titulo: SENTINELA_NOTIFICACAO }, { tipo: 'MANUTENCAO_PENDENTE' }] },
    select: { id: true, userId: true },
  });
  const papelDe = new Map(Object.entries(u).map(([p, x]) => [x.id, p as Papel]));
  for (const n of lidas) {
    const papel = papelDe.get(n.userId);
    if (papel && papel !== 'leitura') await c.como(papel, (ctx) => notificacaoService.marcarLida(n.id, ctx));
  }
  console.log(`[seed:demo-operacoes] notificações: ${r.criadas.length} (in-app), ${lidas.length} lidas.`);
}
