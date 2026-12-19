/**
 * Seed de demonstração — Pessoas (RH) e Projectos, tenant `demo`.
 *
 * Complementa `pessoas-projetos.ts` (que só deixa 2 colaboradores, 1 projecto e nada de
 * movimento) com uma equipa de 14 pessoas e um semestre de vida: férias, ausências,
 * assiduidade, formação, avaliações, documentos, três projectos com tarefas, timesheets,
 * orçamento, riscos e comunicações — e as inspecções das viaturas do seed de operações.
 *
 * Entra PELOS SERVIÇOS (molde de `contas-pagar.ts`), dentro de `runWithTenantContext`, com o
 * utilizador demo que faria a operação: o admin nas operações de RH e o gestor nos projectos e
 * nas avaliações (o avaliador é o Colaborador cujo email é o do utilizador da sessão — #155 —,
 * por isso o director-geral tem o email `gestor@demo.mz`).
 *
 * Prisma directo, e só aqui:
 *   - `Departamento` e `Cargo` — catálogos sem serviço de escrita (o próprio `pessoas-projetos.ts`
 *     faz `upsert`);
 *   - `ExperienciaProfissional` e `ComentarioTarefa` — não há serviço nem action que os escreva
 *     (o schema Zod do comentário existe, o serviço não); sem numeração, estado nem contabilidade.
 *
 * Fica VAZIO de propósito: `AnexoTarefa` — o armazenamento (ADR-0017) não tem recurso `tarefa`
 * (`RECURSOS_DOCUMENTO`) nem rota de download que o sirva; uma linha seria uma ligação morta.
 *
 * `DocumentoColaborador` grava primeiro o ficheiro pelo `ObjectStorage.put` (driver `local` por
 * omissão, sem rede; `s3`/MinIO no perfil `full`) e só depois o metadado pelo serviço. Se o
 * armazenamento não responder, os documentos saltam-se com aviso e o resto do seed continua.
 *
 * Folha salarial: o `seedPayroll` corre DEPOIS de `seedDemoPessoasProjetos` e calcula a folha do
 * mês anterior (PENDENTE, sem lançamentos) para todos os ACTIVO — por isso:
 *   - o estagiário fica PERIODO_EXPERIMENTAL e é admitido no mês corrente (não entra na folha);
 *   - nenhuma falta injustificada APROVADA nem licença sem vencimento cai no mês da folha, e a
 *     assiduidade só tem horas extra no mês corrente — «Recalcular» a folha dá o mesmo valor.
 *
 * Datas relativas a hoje (fuso de Maputo), para a demo nunca «envelhecer».
 * Idempotência: colaboradores e períodos de férias por chave natural; o resto por «a tabela do
 * tenant já tem linhas? então nada a fazer» (como `contas-pagar.ts`) — os projectos pelo código.
 */
import type { PrismaClient } from '@prisma/client';
import { runWithTenantContext } from '../../src/server/db/tenant-extension';
import {
  ColaboradorService,
  FeriasService,
  AusenciaService,
  AssiduidadeService,
  AvaliacaoService,
  FormacaoService,
} from '../../src/server/services/pessoas-projetos/rh.service';
import {
  ProjetoService,
  TarefaService,
  TimesheetService,
  MarcoService,
  OrcamentoProjetoService,
} from '../../src/server/services/pessoas-projetos/projetos.service';
import { RiscoService } from '../../src/server/services/pessoas-projetos/risco.service';
import { ComunicacaoService } from '../../src/server/services/pessoas-projetos/comunicacao.service';
import { ConfiguracaoProjetoService } from '../../src/server/services/pessoas-projetos/configuracao-projeto.service';
import { viaturaService } from '../../src/server/services/operacoes/viatura.service';
import { derivarKey, getObjectStorage, keyParaUrlRef } from '../../src/lib/storage/objeto';
import {
  CreateColaboradorSchema,
  CreateFeriasSchema,
  CreateSolicitacaoFeriasSchema,
  CreateAusenciaSchema,
  CreateRegistoAssiduidadeSchema,
  CreateAvaliacaoSchema,
  CreateFormacaoSchema,
  AdicionarDocumentoColaboradorSchema,
} from '../../src/lib/validations/rh';
import {
  CreateProjetoSchema,
  CreateTarefaSchema,
  CreateTimesheetSchema,
  CreateMarcoSchema,
  CreateOrcamentoProjetoSchema,
  CreateRiscoSchema,
  CreateComunicacaoSchema,
  UpdateConfiguracaoProjetoSchema,
} from '../../src/lib/validations/projetos';
import { CriarChecklistSchema } from '../../src/lib/validations/transporte';

type Ctx = { tenantId: string; userId: string };

// ─── Datas (dia civil de Maputo, UTC+2 sem hora de Verão) ──────────────────────

const DIA_MS = 24 * 60 * 60 * 1000;
const MAPUTO_MS = 2 * 60 * 60 * 1000;

/** Dia civil de hoje em Maputo, como {ano, mes (0-11), dia}. */
function hojeMaputo() {
  const d = new Date(Date.now() + MAPUTO_MS);
  return { ano: d.getUTCFullYear(), mes: d.getUTCMonth(), dia: d.getUTCDate() };
}

/** Meia-noite UTC do dia civil (para colunas `@db.Date`). */
function diaCivil(ano: number, mes: number, dia: number): Date {
  return new Date(Date.UTC(ano, mes, dia));
}

/** Dia civil a `n` dias de hoje (negativo = passado). */
function diaRelativo(n: number): Date {
  const h = hojeMaputo();
  return new Date(Date.UTC(h.ano, h.mes, h.dia) + n * DIA_MS);
}

/** Dia `dia` do mês a `offset` meses do corrente (Date.UTC normaliza o transbordo). */
function diaDoMes(offset: number, dia: number): Date {
  const h = hojeMaputo();
  return diaCivil(h.ano, h.mes + offset, dia);
}

/** Instante às `hh:mm` de Maputo no dia civil `d`. */
function aHora(d: Date, hh: number, mm = 0): Date {
  return new Date(d.getTime() + (hh * 60 + mm) * 60 * 1000 - MAPUTO_MS);
}

function fimDeSemana(d: Date): boolean {
  const w = d.getUTCDay();
  return w === 0 || w === 6;
}

/** Os `n` últimos dias úteis antes de hoje, do mais antigo para o mais recente. */
function ultimosDiasUteis(n: number): Date[] {
  const dias: Date[] = [];
  for (let i = 1; dias.length < n; i++) {
    const d = diaRelativo(-i);
    if (!fimDeSemana(d)) dias.unshift(d);
  }
  return dias;
}

// ─── Estrutura: departamentos e cargos (catálogo, Prisma directo) ──────────────

const DEPARTAMENTOS = [
  { codigo: 'DIR', nome: 'Direcção-Geral', descricao: 'Administração e direcção da empresa' },
  { codigo: 'FIN', nome: 'Finanças e Contabilidade', descricao: 'Tesouraria, contabilidade e fiscalidade' },
  { codigo: 'COM', nome: 'Comercial', descricao: 'Vendas, lojas e relação com clientes' },
  { codigo: 'LOG', nome: 'Logística e Armazém', descricao: 'Armazém, stock e transporte' },
] as const;

const CARGOS = [
  { codigo: 'DIR-GER', nome: 'Director-Geral', dep: 'DIR', nivel: 10, min: 150000, max: 220000 },
  { codigo: 'CONTAB', nome: 'Contabilista', dep: 'FIN', nivel: 6, min: 55000, max: 80000 },
  { codigo: 'TEC-FIN', nome: 'Técnico Financeiro', dep: 'FIN', nivel: 4, min: 30000, max: 45000 },
  { codigo: 'GEST-COM', nome: 'Gestor Comercial', dep: 'COM', nivel: 7, min: 65000, max: 90000 },
  { codigo: 'VEND', nome: 'Vendedor', dep: 'COM', nivel: 2, min: 18000, max: 28000 },
  { codigo: 'FIEL-ARM', nome: 'Fiel de Armazém', dep: 'LOG', nivel: 2, min: 16000, max: 24000 },
  { codigo: 'MOTOR', nome: 'Motorista', dep: 'LOG', nivel: 1, min: 13000, max: 20000 },
  { codigo: 'DEV-JR', nome: 'Desenvolvedor Júnior', dep: 'TI', nivel: 3, min: 28000, max: 40000 },
  { codigo: 'TEC-SUP', nome: 'Técnico de Suporte', dep: 'TI', nivel: 2, min: 22000, max: 32000 },
  { codigo: 'TEC-RH', nome: 'Técnico de Recursos Humanos', dep: 'RH', nivel: 3, min: 25000, max: 35000 },
] as const;

// ─── Colaboradores novos (COL-0003 … COL-0014) ────────────────────────────────

interface NovoColaborador {
  codigo: string;
  nome: string;
  genero: 'MASCULINO' | 'FEMININO';
  estadoCivil: 'SOLTEIRO' | 'CASADO' | 'DIVORCIADO' | 'VIUVO' | 'UNIAO_FACTO';
  dependentes: number;
  nascimento: string;
  provincia: string;
  distrito: string;
  bi: string;
  nuit: string;
  niss: string;
  email: string;
  telefone: string;
  rua: string;
  bairro: string;
  cidade: string;
  emergencia: [string, string, string];
  cargo: (typeof CARGOS)[number]['codigo'];
  admissao: string | 'MES_CORRENTE';
  contrato: 'EFECTIVO' | 'TERMO_CERTO' | 'ESTAGIO';
  salario: number;
  alimentacao: number;
  transporte: number;
  habitacao?: number;
  banco: string;
  nib: string;
  /** codigo do supervisor (criado antes). */
  supervisor?: string;
  nivelAcesso?: 'USUARIO' | 'SUPERVISOR' | 'GERENTE' | 'ADMIN';
  estagiario?: true;
}

const COLABORADORES: NovoColaborador[] = [
  {
    codigo: 'COL-0003', nome: 'Armando Tembe', genero: 'MASCULINO', estadoCivil: 'CASADO', dependentes: 3,
    nascimento: '1975-02-11', provincia: 'Maputo', distrito: 'Marracuene', bi: '110300345678C', nuit: '401103001', niss: '10110300101',
    // Email do utilizador `gestor@demo.mz`: é o avaliador das avaliações de desempenho (#155).
    email: 'gestor@demo.mz', telefone: '+258843001001', rua: 'Avenida Kenneth Kaunda', bairro: 'Sommerschield', cidade: 'Maputo',
    emergencia: ['Helena Tembe', 'Esposa', '+258823001002'], cargo: 'DIR-GER', admissao: '2015-03-02', contrato: 'EFECTIVO',
    salario: 185000, alimentacao: 8000, transporte: 0, habitacao: 25000, banco: 'Millennium bim', nib: '000100000000000300001',
    nivelAcesso: 'ADMIN',
  },
  {
    codigo: 'COL-0004', nome: 'Luísa Mabunda', genero: 'FEMININO', estadoCivil: 'CASADO', dependentes: 2,
    nascimento: '1984-07-23', provincia: 'Gaza', distrito: 'Xai-Xai', bi: '110400456789D', nuit: '401104002', niss: '10110400202',
    email: 'luisa.mabunda@empresa.co.mz', telefone: '+258844002002', rua: 'Rua da Resistência', bairro: 'Malhangalene', cidade: 'Maputo',
    emergencia: ['Alberto Mabunda', 'Marido', '+258824002003'], cargo: 'CONTAB', admissao: '2017-09-01', contrato: 'EFECTIVO',
    salario: 72000, alimentacao: 5000, transporte: 3000, banco: 'BCI', nib: '000800000000000400002', supervisor: 'COL-0003',
    nivelAcesso: 'GERENTE',
  },
  {
    codigo: 'COL-0005', nome: 'Carlos Nhantumbo', genero: 'MASCULINO', estadoCivil: 'SOLTEIRO', dependentes: 0,
    nascimento: '1995-11-04', provincia: 'Maputo', distrito: 'Matola', bi: '110500567890E', nuit: '401105003', niss: '10110500303',
    email: 'carlos.nhantumbo@empresa.co.mz', telefone: '+258845003003', rua: 'Avenida das Indústrias', bairro: 'Machava', cidade: 'Matola',
    emergencia: ['Rosa Nhantumbo', 'Mãe', '+258825003004'], cargo: 'TEC-FIN', admissao: '2022-02-14', contrato: 'TERMO_CERTO',
    salario: 36000, alimentacao: 4000, transporte: 2500, banco: 'Standard Bank', nib: '000300000000000500003', supervisor: 'COL-0004',
  },
  {
    codigo: 'COL-0006', nome: 'Fátima Cuna', genero: 'FEMININO', estadoCivil: 'UNIAO_FACTO', dependentes: 1,
    nascimento: '1988-04-30', provincia: 'Inhambane', distrito: 'Maxixe', bi: '110600678901F', nuit: '401106004', niss: '10110600404',
    email: 'fatima.cuna@empresa.co.mz', telefone: '+258846004004', rua: 'Avenida Eduardo Mondlane', bairro: 'Central', cidade: 'Maputo',
    emergencia: ['Jaime Cuna', 'Companheiro', '+258826004005'], cargo: 'GEST-COM', admissao: '2018-06-04', contrato: 'EFECTIVO',
    salario: 78000, alimentacao: 5000, transporte: 3000, banco: 'Millennium bim', nib: '000100000000000600004', supervisor: 'COL-0003',
    nivelAcesso: 'GERENTE',
  },
  {
    codigo: 'COL-0007', nome: 'Paulo Sitoe', genero: 'MASCULINO', estadoCivil: 'CASADO', dependentes: 4,
    nascimento: '1982-01-17', provincia: 'Maputo', distrito: 'Boane', bi: '110700789012G', nuit: '401107005', niss: '10110700505',
    email: 'paulo.sitoe@empresa.co.mz', telefone: '+258847005005', rua: 'Rua do Bagamoyo', bairro: 'Baixa', cidade: 'Maputo',
    emergencia: ['Teresa Sitoe', 'Esposa', '+258827005006'], cargo: 'VEND', admissao: '2016-10-03', contrato: 'EFECTIVO',
    salario: 24000, alimentacao: 3000, transporte: 2000, banco: 'BCI', nib: '000800000000000700005', supervisor: 'COL-0006',
  },
  {
    codigo: 'COL-0008', nome: 'Graça Machava', genero: 'FEMININO', estadoCivil: 'SOLTEIRO', dependentes: 1,
    nascimento: '1997-08-09', provincia: 'Maputo', distrito: 'Matola', bi: '110800890123H', nuit: '401108006', niss: '10110800606',
    email: 'graca.machava@empresa.co.mz', telefone: '+258848006006', rua: 'Avenida União Africana', bairro: 'Fomento', cidade: 'Matola',
    emergencia: ['Celeste Machava', 'Irmã', '+258828006007'], cargo: 'VEND', admissao: '2023-01-09', contrato: 'TERMO_CERTO',
    salario: 20000, alimentacao: 3000, transporte: 2000, banco: 'M-Pesa', nib: '000000000000841234568', supervisor: 'COL-0006',
  },
  {
    codigo: 'COL-0009', nome: 'Hélder Muianga', genero: 'MASCULINO', estadoCivil: 'CASADO', dependentes: 2,
    nascimento: '1986-12-01', provincia: 'Sofala', distrito: 'Dondo', bi: '110900901234I', nuit: '401109007', niss: '10110900707',
    email: 'helder.muianga@empresa.co.mz', telefone: '+258849007007', rua: 'Estrada Nacional 4', bairro: 'Infulene', cidade: 'Matola',
    emergencia: ['Sara Muianga', 'Esposa', '+258829007008'], cargo: 'FIEL-ARM', admissao: '2019-05-20', contrato: 'EFECTIVO',
    salario: 21000, alimentacao: 3000, transporte: 2000, banco: 'Millennium bim', nib: '000100000000000900007', supervisor: 'COL-0003',
  },
  {
    codigo: 'COL-0010', nome: 'Edson Matsinhe', genero: 'MASCULINO', estadoCivil: 'CASADO', dependentes: 3,
    nascimento: '1979-03-26', provincia: 'Maputo', distrito: 'Moamba', bi: '111001012345J', nuit: '401110008', niss: '10111000808',
    email: 'edson.matsinhe@empresa.co.mz', telefone: '+258840008008', rua: 'Rua da Mozal', bairro: 'Djuba', cidade: 'Matola',
    emergencia: ['Lurdes Matsinhe', 'Esposa', '+258820008009'], cargo: 'MOTOR', admissao: '2020-08-17', contrato: 'EFECTIVO',
    salario: 17000, alimentacao: 3000, transporte: 0, banco: 'BCI', nib: '000800000000001000008', supervisor: 'COL-0009',
  },
  {
    codigo: 'COL-0011', nome: 'Celeste Langa', genero: 'FEMININO', estadoCivil: 'SOLTEIRO', dependentes: 0,
    nascimento: '1998-06-15', provincia: 'Maputo', distrito: 'KaMpfumo', bi: '111101123456K', nuit: '401111009', niss: '10111100909',
    email: 'celeste.langa@empresa.co.mz', telefone: '+258841009009', rua: 'Avenida Vladimir Lenine', bairro: 'Alto Maé', cidade: 'Maputo',
    emergencia: ['Ernesto Langa', 'Pai', '+258821009010'], cargo: 'DEV-JR', admissao: '2024-03-04', contrato: 'TERMO_CERTO',
    salario: 34000, alimentacao: 4000, transporte: 2500, banco: 'Standard Bank', nib: '000300000000001100009', supervisor: 'COL-0001',
  },
  {
    codigo: 'COL-0012', nome: 'Abel Massingue', genero: 'MASCULINO', estadoCivil: 'DIVORCIADO', dependentes: 1,
    nascimento: '1990-10-08', provincia: 'Manica', distrito: 'Chimoio', bi: '111201234567L', nuit: '401112010', niss: '10111201010',
    email: 'abel.massingue@empresa.co.mz', telefone: '+258842010010', rua: 'Avenida Karl Marx', bairro: 'Central', cidade: 'Maputo',
    emergencia: ['Joana Massingue', 'Irmã', '+258822010011'], cargo: 'TEC-SUP', admissao: '2021-07-12', contrato: 'EFECTIVO',
    salario: 27000, alimentacao: 3000, transporte: 2000, banco: 'Millennium bim', nib: '000100000000001200010', supervisor: 'COL-0001',
  },
  {
    codigo: 'COL-0013', nome: 'Rosa Bila', genero: 'FEMININO', estadoCivil: 'CASADO', dependentes: 2,
    nascimento: '1987-05-19', provincia: 'Zambézia', distrito: 'Quelimane', bi: '111301345678M', nuit: '401113011', niss: '10111301111',
    email: 'rosa.bila@empresa.co.mz', telefone: '+258843011011', rua: 'Rua de Tchamba', bairro: 'Coop', cidade: 'Maputo',
    emergencia: ['Daniel Bila', 'Marido', '+258823011012'], cargo: 'TEC-RH', admissao: '2020-01-06', contrato: 'EFECTIVO',
    salario: 31000, alimentacao: 4000, transporte: 2500, banco: 'BCI', nib: '000800000000001300011', supervisor: 'COL-0002',
  },
  {
    codigo: 'COL-0014', nome: 'Nélio Macamo', genero: 'MASCULINO', estadoCivil: 'SOLTEIRO', dependentes: 0,
    nascimento: '2002-09-27', provincia: 'Maputo', distrito: 'Matola', bi: '111401456789N', nuit: '401114012', niss: '10111401212',
    email: 'nelio.macamo@empresa.co.mz', telefone: '+258844012012', rua: 'Avenida Samora Machel', bairro: 'Liberdade', cidade: 'Matola',
    emergencia: ['Amélia Macamo', 'Mãe', '+258824012013'], cargo: 'TEC-FIN', admissao: 'MES_CORRENTE', contrato: 'ESTAGIO',
    salario: 12000, alimentacao: 2500, transporte: 1500, banco: 'M-Pesa', nib: '000000000000844012012', supervisor: 'COL-0004',
    estagiario: true,
  },
];

/** Dependentes dos dois colaboradores do seed base (que nascem com 0). */
const DEPENDENTES_BASE: Record<string, number> = { 'COL-0001': 2, 'COL-0002': 1 };

// ─── Ponto de entrada (antes do `seedPayroll`) ────────────────────────────────

export async function seedDemoPessoasProjetos(prisma: PrismaClient, tenantId: string): Promise<void> {
  console.log('[pessoas-projetos demo] início');
  const users = await prisma.user.findMany({
    where: { tenantId, email: { in: ['admin@demo.mz', 'gestor@demo.mz', 'financeiro@demo.mz', 'operador@demo.mz'] } },
    select: { id: true, email: true },
  });
  const userId = (email: string) => {
    const u = users.find((x) => x.email === email);
    if (!u) throw new Error(`[pessoas-projetos demo] utilizador ${email} em falta — corre o seed de utilizadores antes.`);
    return u.id;
  };
  const admin: Ctx = { tenantId, userId: userId('admin@demo.mz') };
  const gestor: Ctx = { tenantId, userId: userId('gestor@demo.mz') };

  const cargos = await seedEstrutura(prisma, tenantId);
  const cols = await runWithTenantContext(admin, () => seedColaboradores(prisma, cargos, admin));

  await runWithTenantContext(admin, async () => {
    await seedFerias(prisma, cols, admin);
    await seedAusencias(prisma, cols, admin);
    await seedAssiduidade(prisma, cols, admin);
    await seedFormacoes(prisma, cols, admin);
    await seedExperiencia(prisma, tenantId, cols);
    await seedDocumentos(prisma, cols, admin);
  });
  await runWithTenantContext(gestor, () => seedAvaliacoes(prisma, cols, gestor));
  await runWithTenantContext(gestor, () =>
    seedProjetos(prisma, cols, gestor, {
      admin: admin.userId,
      gestor: gestor.userId,
      financeiro: userId('financeiro@demo.mz'),
      operador: userId('operador@demo.mz'),
    }),
  );
  console.log('[pessoas-projetos demo] fim');
}

// ─── Estrutura ────────────────────────────────────────────────────────────────

async function seedEstrutura(prisma: PrismaClient, tenantId: string): Promise<Map<string, { id: string; departamentoId: string | null }>> {
  for (const d of DEPARTAMENTOS) {
    await prisma.departamento.upsert({
      where: { tenantId_codigo: { tenantId, codigo: d.codigo } },
      update: {},
      create: { tenantId, codigo: d.codigo, nome: d.nome, descricao: d.descricao, ativo: true },
    });
  }
  const deps = await prisma.departamento.findMany({ where: { tenantId }, select: { id: true, codigo: true } });
  const depId = new Map(deps.map((d) => [d.codigo, d.id]));
  for (const c of CARGOS) {
    const departamentoId = depId.get(c.dep);
    if (!departamentoId) throw new Error(`[pessoas-projetos demo] departamento ${c.dep} em falta.`);
    await prisma.cargo.upsert({
      where: { tenantId_codigo: { tenantId, codigo: c.codigo } },
      update: {},
      create: {
        tenantId, codigo: c.codigo, nome: c.nome, departamentoId, nivelSalarial: c.nivel,
        salarioMinimo: c.min, salarioMaximo: c.max, ativo: true,
      },
    });
  }
  const cargos = await prisma.cargo.findMany({ where: { tenantId }, select: { id: true, codigo: true, departamentoId: true } });
  return new Map(cargos.map((c) => [c.codigo, { id: c.id, departamentoId: c.departamentoId }]));
}

// ─── Colaboradores ────────────────────────────────────────────────────────────

/** codigo → { id, nome } de todos os colaboradores do tenant (base + novos). */
type Colabs = Map<string, { id: string; nome: string; status: string }>;

async function seedColaboradores(
  prisma: PrismaClient,
  cargos: Map<string, { id: string; departamentoId: string | null }>,
  ctx: Ctx,
): Promise<Colabs> {
  const { tenantId } = ctx;
  const idPorCodigo = async (codigo: string) =>
    (await prisma.colaborador.findFirst({ where: { tenantId, codigo }, select: { id: true } }))?.id;

  let criados = 0;
  for (const c of COLABORADORES) {
    if (await idPorCodigo(c.codigo)) continue;
    const cargo = cargos.get(c.cargo)!;
    const admissao = c.admissao === 'MES_CORRENTE' ? diaDoMes(0, 1) : new Date(`${c.admissao}T00:00:00Z`);
    const supervisorId = c.supervisor ? await idPorCodigo(c.supervisor) : undefined;
    const input = CreateColaboradorSchema.parse({
      codigo: c.codigo,
      nome: c.nome,
      dataNascimento: new Date(`${c.nascimento}T00:00:00Z`),
      genero: c.genero,
      estadoCivil: c.estadoCivil,
      numeroDependentes: c.dependentes,
      nacionalidade: 'Moçambicana',
      naturalidadeProvincia: c.provincia,
      naturalidadeDistrito: c.distrito,
      bi: c.bi,
      nuit: c.nuit,
      niss: c.niss,
      email: c.email,
      telefone: c.telefone,
      enderecoRua: c.rua,
      enderecoNumero: String(100 + Number(c.codigo.slice(-2))),
      enderecoBairro: c.bairro,
      enderecoCidade: c.cidade,
      enderecoProvincia: c.cidade === 'Maputo' ? 'Maputo Cidade' : 'Maputo Província',
      emergenciaNome: c.emergencia[0],
      emergenciaParentesco: c.emergencia[1],
      emergenciaTelefone: c.emergencia[2],
      departamentoId: cargo.departamentoId ?? undefined,
      cargoId: cargo.id,
      supervisorId,
      dataAdmissao: admissao,
      status: c.estagiario ? 'PERIODO_EXPERIMENTAL' : 'ACTIVO',
      tipoContrato: c.contrato,
      regimeTrabalho: 'TEMPO_INTEGRAL',
      horarioTrabalho: 'Segunda a sexta, 08:00–17:00',
      salarioBase: c.salario,
      subsidioAlimentacao: c.alimentacao,
      subsidioTransporte: c.transporte,
      ...(c.habitacao ? { subsidioHabitacao: c.habitacao } : {}),
      localizacao: c.cidade === 'Maputo' ? 'Sede — Maputo' : 'Armazém — Matola',
      bancoBanco: c.banco,
      bancoNib: c.nib,
      bancoTitular: c.nome,
      nivelAcesso: c.nivelAcesso ?? 'USUARIO',
    });
    await ColaboradorService.criar(input, ctx);
    criados++;
  }

  // Os dois colaboradores do seed base nascem com 0 dependentes: dá-lhes um agregado.
  for (const [codigo, numeroDependentes] of Object.entries(DEPENDENTES_BASE)) {
    const c = await prisma.colaborador.findFirst({ where: { tenantId, codigo }, select: { id: true, numeroDependentes: true } });
    if (c && c.numeroDependentes === 0) await ColaboradorService.actualizar(c.id, { numeroDependentes }, ctx);
  }

  const todos = await prisma.colaborador.findMany({
    where: { tenantId, deletedAt: null },
    select: { id: true, codigo: true, nome: true, status: true },
  });
  console.log(`[pessoas-projetos demo] colaboradores: ${criados} criados, ${todos.length} no tenant`);
  return new Map(todos.map((c) => [c.codigo, { id: c.id, nome: c.nome, status: c.status }]));
}

function col(cols: Colabs, codigo: string) {
  const c = cols.get(codigo);
  if (!c) throw new Error(`[pessoas-projetos demo] colaborador ${codigo} em falta.`);
  return c;
}

/** Colaboradores ACTIVO (os da folha), por código. */
function activos(cols: Colabs): string[] {
  return [...cols.entries()].filter(([, c]) => c.status === 'ACTIVO').map(([codigo]) => codigo).sort();
}

// ─── Férias ───────────────────────────────────────────────────────────────────

async function seedFerias(prisma: PrismaClient, cols: Colabs, ctx: Ctx): Promise<void> {
  const { tenantId } = ctx;
  const { ano } = hojeMaputo();
  const inicio = diaCivil(ano, 0, 1);
  const fim = diaCivil(ano, 11, 31);

  // Período aquisitivo do ano corrente para cada colaborador (o estagiário ainda não tem).
  const periodo = new Map<string, string>();
  for (const codigo of activos(cols)) {
    const c = col(cols, codigo);
    const existente = await prisma.ferias.findFirst({
      where: { tenantId, colaboradorId: c.id, periodoAquisitivoInicio: inicio },
      select: { id: true },
    });
    const id =
      existente?.id ??
      (
        await FeriasService.iniciarPeriodo(
          CreateFeriasSchema.parse({ colaboradorId: c.id, periodoAquisitivoInicio: inicio, periodoAquisitivoFim: fim, diasDisponiveis: 22 }),
          ctx,
        )
      ).id;
    periodo.set(codigo, id);
  }

  if ((await prisma.solicitacaoFerias.count({ where: { tenantId } })) > 0) return;

  // [codigo, início, fim, dias úteis, tipo, desfecho]
  const pedidos: Array<[string, Date, Date, number, 'INTEGRAL' | 'FRACIONADA', 'APROVADA' | 'REJEITADA' | 'PENDENTE', string?]> = [
    ['COL-0004', diaDoMes(-5, 3), diaDoMes(-5, 14), 10, 'FRACIONADA', 'APROVADA'],
    ['COL-0007', diaDoMes(-4, 7), diaDoMes(-4, 18), 10, 'FRACIONADA', 'APROVADA'],
    ['COL-0009', diaDoMes(-3, 10), diaDoMes(-3, 14), 5, 'FRACIONADA', 'APROVADA'],
    ['COL-0013', diaDoMes(-2, 17), diaDoMes(-2, 21), 5, 'FRACIONADA', 'APROVADA'],
    ['COL-0006', diaDoMes(-1, 3), diaDoMes(-1, 7), 5, 'FRACIONADA', 'REJEITADA', 'Fecho do trimestre comercial — reagendar para o mês seguinte'],
    ['COL-0005', diaDoMes(1, 5), diaDoMes(1, 16), 10, 'FRACIONADA', 'PENDENTE'],
    ['COL-0011', diaDoMes(1, 19), diaDoMes(1, 23), 5, 'FRACIONADA', 'PENDENTE'],
    ['COL-0010', diaDoMes(2, 2), diaDoMes(2, 27), 20, 'INTEGRAL', 'PENDENTE'],
  ];
  for (const [codigo, dataInicio, dataFim, diasSolicitados, tipo, desfecho, motivo] of pedidos) {
    const feriasId = periodo.get(codigo);
    if (!feriasId) continue;
    const { id } = await FeriasService.solicitar(
      CreateSolicitacaoFeriasSchema.parse({ feriasId, dataInicio: aHora(dataInicio, 8), dataFim: aHora(dataFim, 17), diasSolicitados, tipo }),
      ctx,
    );
    if (desfecho !== 'PENDENTE') {
      await FeriasService.aprovar({ solicitacaoId: id, status: desfecho, ...(motivo ? { motivoRejeicao: motivo } : {}) }, ctx);
    }
  }
  console.log(`[pessoas-projetos demo] férias: ${periodo.size} períodos, ${pedidos.length} pedidos`);
}

// ─── Ausências ────────────────────────────────────────────────────────────────

async function seedAusencias(prisma: PrismaClient, cols: Colabs, ctx: Ctx): Promise<void> {
  if ((await prisma.ausencia.count({ where: { tenantId: ctx.tenantId } })) > 0) return;

  // Nenhuma falta injustificada APROVADA nem licença sem vencimento cai no mês anterior (o da
  // folha demo): o «Recalcular» da folha tem de dar o mesmo valor que o seed gravou.
  type Ausencia = {
    codigo: string; tipo: 'FALTA' | 'ATESTADO_MEDICO' | 'LICENCA_PATERNIDADE' | 'LICENCA_SEM_VENCIMENTO' | 'LICENCA_CASAMENTO' | 'LICENCA_NOJO' | 'OUTRO';
    inicio: Date; fim: Date; justificada: boolean; justificativa?: string; observacoes?: string;
    desfecho: 'APROVADA' | 'REJEITADA' | 'PENDENTE'; motivo?: string;
  };
  const lista: Ausencia[] = [
    { codigo: 'COL-0012', tipo: 'ATESTADO_MEDICO', inicio: diaRelativo(-1), fim: diaRelativo(2), justificada: true, justificativa: 'Atestado do Hospital Geral de Mavalane (malária)', desfecho: 'APROVADA' },
    { codigo: 'COL-0008', tipo: 'FALTA', inicio: diaDoMes(-2, 14), fim: diaDoMes(-2, 14), justificada: false, observacoes: 'Não compareceu nem avisou', desfecho: 'APROVADA' },
    { codigo: 'COL-0007', tipo: 'LICENCA_PATERNIDADE', inicio: diaDoMes(-3, 3), fim: diaDoMes(-3, 9), justificada: true, justificativa: 'Nascimento do quarto filho', desfecho: 'APROVADA' },
    { codigo: 'COL-0010', tipo: 'LICENCA_SEM_VENCIMENTO', inicio: diaDoMes(-4, 20), fim: diaDoMes(-4, 22), justificada: true, justificativa: 'Assuntos familiares em Moamba', desfecho: 'APROVADA' },
    { codigo: 'COL-0013', tipo: 'FALTA', inicio: diaDoMes(-1, 9), fim: diaDoMes(-1, 9), justificada: true, justificativa: 'Consulta pediátrica do filho (declaração do centro de saúde)', desfecho: 'APROVADA' },
    { codigo: 'COL-0009', tipo: 'LICENCA_NOJO', inicio: diaDoMes(-1, 20), fim: diaDoMes(-1, 22), justificada: true, justificativa: 'Falecimento do sogro', desfecho: 'APROVADA' },
    { codigo: 'COL-0005', tipo: 'OUTRO', inicio: diaDoMes(-1, 27), fim: diaDoMes(-1, 27), justificada: false, observacoes: 'Assuntos pessoais', desfecho: 'REJEITADA', motivo: 'Pedido no próprio dia, sem aviso prévio — use um dia de férias' },
    { codigo: 'COL-0011', tipo: 'FALTA', inicio: diaRelativo(-3), fim: diaRelativo(-3), justificada: false, observacoes: 'Avaria do chapa na EN4; aguarda justificativo', desfecho: 'PENDENTE' },
    { codigo: 'COL-0006', tipo: 'LICENCA_CASAMENTO', inicio: diaDoMes(1, 12), fim: diaDoMes(1, 16), justificada: true, justificativa: 'Casamento marcado na conservatória', desfecho: 'PENDENTE' },
  ];
  for (const a of lista) {
    const { id } = await AusenciaService.registar(
      CreateAusenciaSchema.parse({
        colaboradorId: col(cols, a.codigo).id, tipo: a.tipo, dataInicio: aHora(a.inicio, 8), dataFim: aHora(a.fim, 8),
        justificada: a.justificada, justificativa: a.justificativa, observacoes: a.observacoes,
      }),
      ctx,
    );
    if (a.desfecho !== 'PENDENTE') {
      await AusenciaService.aprovar(id, { status: a.desfecho, ...(a.motivo ? { motivoRejeicao: a.motivo } : {}) }, ctx);
    }
  }
  console.log(`[pessoas-projetos demo] ausências: ${lista.length}`);
}

// ─── Assiduidade ──────────────────────────────────────────────────────────────

async function seedAssiduidade(prisma: PrismaClient, cols: Colabs, ctx: Ctx): Promise<void> {
  if ((await prisma.registoAssiduidade.count({ where: { tenantId: ctx.tenantId } })) > 0) return;

  const h = hojeMaputo();
  const inicioMesCorrente = diaCivil(h.ano, h.mes, 1).getTime();
  const ausente = new Set([`COL-0012|${diaRelativo(-1).getTime()}`, `COL-0011|${diaRelativo(-3).getTime()}`]);
  let n = 0;
  const dias = ultimosDiasUteis(15);
  for (const [i, codigo] of activos(cols).entries()) {
    for (const [j, dia] of dias.entries()) {
      if (ausente.has(`${codigo}|${dia.getTime()}`)) continue;
      // Entrada 07:50–08:25; o serviço conta saída − entrada e só passa de 8 h com horas extra.
      const atrasoMin = (i * 7 + j * 11) % 36 - 10;
      const entrada = aHora(dia, 8, atrasoMin);
      // Horas extra só no mês corrente: as do mês da folha demo mudariam o «Recalcular».
      const extra = dia.getTime() >= inicioMesCorrente + 2 * DIA_MS && (i + j) % 5 === 0 ? 150 : 0;
      const saida = new Date(entrada.getTime() + (8 * 60 + extra) * 60 * 1000);
      await AssiduidadeService.registar(
        CreateRegistoAssiduidadeSchema.parse({
          colaboradorId: col(cols, codigo).id,
          data: dia,
          entrada,
          saidaAlmoco: aHora(dia, 12, 30),
          retornoAlmoco: aHora(dia, 13, 30),
          saida,
          tipo: 'NORMAL',
          ...(atrasoMin > 10 ? { observacoes: 'Chegada tardia — trânsito na Avenida de Moçambique' } : {}),
          ...(extra ? { observacoes: 'Horas extra: inventário de fim de mês' } : {}),
        }),
        ctx,
      );
      n++;
    }
  }
  console.log(`[pessoas-projetos demo] assiduidade: ${n} registos`);
}

// ─── Formação ─────────────────────────────────────────────────────────────────

async function seedFormacoes(prisma: PrismaClient, cols: Colabs, ctx: Ctx): Promise<void> {
  if ((await prisma.formacao.count({ where: { tenantId: ctx.tenantId } })) > 0) return;

  const formacoes = [
    {
      dados: {
        titulo: 'Higiene e Segurança no Trabalho', descricao: 'Prevenção de acidentes no armazém, manuseamento de cargas e uso de EPI.',
        categoria: 'Segurança', instrutor: 'Eng. Mário Cumbe (Segurança Ocupacional, Lda)', cargaHoraria: 16,
        dataInicio: aHora(diaDoMes(-2, 10), 8), dataFim: aHora(diaDoMes(-2, 11), 17), local: 'Armazém da Matola — sala de formação',
        modalidade: 'PRESENCIAL', vagasDisponiveis: 12, custoTotal: 48000,
      },
      inscritos: ['COL-0009', 'COL-0010', 'COL-0007', 'COL-0008', 'COL-0013'],
      estados: ['EM_ANDAMENTO', 'CONCLUIDA'],
    },
    {
      dados: {
        titulo: 'Excel Avançado para Finanças', descricao: 'Tabelas dinâmicas, PROCV/XLOOKUP e modelos de tesouraria.',
        categoria: 'Informática', instrutor: 'Dra. Sónia Chirindza', cargaHoraria: 24,
        dataInicio: aHora(diaRelativo(-3), 14), dataFim: aHora(diaRelativo(4), 17), local: 'Online (Microsoft Teams)',
        modalidade: 'ONLINE', vagasDisponiveis: 8, custoTotal: 36000,
      },
      inscritos: ['COL-0004', 'COL-0005', 'COL-0006', 'COL-0002'],
      estados: ['EM_ANDAMENTO'],
    },
    {
      dados: {
        titulo: 'Atendimento ao Cliente e Técnicas de Venda', descricao: 'Abordagem ao cliente, objecções e fecho de venda no ponto de venda.',
        categoria: 'Comercial', instrutor: 'Instituto de Formação Comercial de Maputo', cargaHoraria: 12,
        dataInicio: aHora(diaRelativo(20), 8), dataFim: aHora(diaRelativo(21), 15), local: 'Loja Baixa — Maputo',
        modalidade: 'HIBRIDO', vagasDisponiveis: 10, custoTotal: 27500,
        observacoes: 'Inclui avaliação prática no POS.',
      },
      inscritos: ['COL-0007', 'COL-0008', 'COL-0006'],
      estados: [],
    },
  ] as const;

  let inscricoes = 0;
  for (const f of formacoes) {
    const { id } = await FormacaoService.criar(CreateFormacaoSchema.parse(f.dados), ctx);
    // As inscrições só são aceites enquanto PLANEADA/EM_ANDAMENTO: inscreve antes de transitar.
    for (const codigo of f.inscritos) {
      await FormacaoService.inscreverColaborador(id, col(cols, codigo).id, ctx);
      inscricoes++;
    }
    for (const estado of f.estados) await FormacaoService.transitarStatus(id, estado, ctx);
  }
  console.log(`[pessoas-projetos demo] formações: ${formacoes.length}, inscrições: ${inscricoes}`);
}

// ─── Experiência profissional (sem serviço — Prisma directo) ──────────────────

async function seedExperiencia(prisma: PrismaClient, tenantId: string, cols: Colabs): Promise<void> {
  if ((await prisma.experienciaProfissional.count({ where: { tenantId } })) > 0) return;
  const lista: Array<[string, string, string, string, string | null, string]> = [
    ['COL-0003', 'Cervejas de Moçambique', 'Director Comercial Regional', '2006-01-01', '2014-12-31', 'Rede de distribuição da zona Sul; equipa de 40 vendedores.'],
    ['COL-0003', 'Banco Comercial de Investimentos', 'Gestor de Clientes Empresa', '2000-03-01', '2005-12-31', 'Carteira de PME da cidade de Maputo.'],
    ['COL-0004', 'Auditoria & Consultoria Moz, Lda', 'Auditora Sénior', '2010-02-01', '2017-08-31', 'Auditoria financeira e fiscal a empresas comerciais.'],
    ['COL-0005', 'Hotel Polana (estágio)', 'Estagiário de Contabilidade', '2021-02-01', '2021-07-31', 'Reconciliações bancárias e arquivo de facturas.'],
    ['COL-0006', 'Shoprite Moçambique', 'Supervisora de Loja', '2012-05-01', '2018-05-31', 'Gestão de equipa de caixa e reposição.'],
    ['COL-0009', 'Transportes Lalgy', 'Fiel de Armazém', '2011-04-01', '2019-04-30', 'Recepção e expedição de mercadoria, inventários mensais.'],
    ['COL-0010', 'Transportes Lalgy', 'Motorista de Pesados', '2005-06-01', '2020-07-31', 'Rotas Maputo–Beira e Maputo–Nampula.'],
    ['COL-0011', 'Startup Maputo Tech Hub', 'Desenvolvedora (estágio)', '2023-06-01', '2024-02-29', 'Aplicações web em React e Node.'],
    ['COL-0012', 'Vodacom Moçambique', 'Técnico de Helpdesk', '2015-03-01', '2021-06-30', 'Suporte de primeira linha a clientes empresariais.'],
    ['COL-0013', 'Ministério do Trabalho (DPTESS Zambézia)', 'Técnica de Recursos Humanos', '2011-09-01', '2019-12-31', 'Processamento de contratos e registo no INSS.'],
  ];
  await prisma.experienciaProfissional.createMany({
    data: lista.map(([codigo, empresa, cargo, ini, fim, resp]) => ({
      tenantId,
      colaboradorId: col(cols, codigo).id,
      empresa,
      cargo,
      dataInicio: new Date(`${ini}T00:00:00Z`),
      dataFim: fim ? new Date(`${fim}T00:00:00Z`) : null,
      responsabilidades: resp,
      actual: false,
    })),
  });
  console.log(`[pessoas-projetos demo] experiência profissional: ${lista.length}`);
}

// ─── Documentos (armazenamento ADR-0017 + serviço) ────────────────────────────

/** PDF mínimo válido, de uma página, com uma linha de texto (ASCII). */
function pdfMinimo(texto: string): Uint8Array {
  const linha = texto.replace(/[^\x20-\x7E]/g, '?').replace(/[()\\]/g, '');
  const conteudo = `BT /F1 14 Tf 72 760 Td (${linha}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

async function seedDocumentos(prisma: PrismaClient, cols: Colabs, ctx: Ctx): Promise<void> {
  if ((await prisma.documentoColaborador.count({ where: { tenantId: ctx.tenantId } })) > 0) return;

  const tipos = [
    ['CONTRATO_TRABALHO', 'Contrato de trabalho'],
    ['DECLARACAO_NUIT', 'Declaração de NUIT'],
    ['CURRICULUM', 'Curriculum vitae'],
  ] as const;
  // Os colaboradores novos (o COL-0001 fica para o E2E de upload, que o escolhe primeiro).
  const alvo = ['COL-0003', 'COL-0004', 'COL-0006', 'COL-0009', 'COL-0010', 'COL-0013'];
  const storage = getObjectStorage();
  let n = 0;
  for (const codigo of alvo) {
    const c = col(cols, codigo);
    for (const [tipo, rotulo] of tipos) {
      const nome = `${rotulo} - ${c.nome}.pdf`;
      const bytes = pdfMinimo(`${rotulo} - ${c.nome} (${codigo})`);
      const key = derivarKey({ tenantId: ctx.tenantId, recurso: 'colaborador', recursoId: c.id, nome });
      try {
        await storage.put(key, bytes, 'application/pdf');
      } catch (e) {
        console.warn(`[pessoas-projetos demo] armazenamento indisponível — documentos saltados: ${(e as Error).message?.slice(0, 120)}`);
        return;
      }
      await ColaboradorService.adicionarDocumento(
        AdicionarDocumentoColaboradorSchema.parse({ colaboradorId: c.id, tipo, nome, url: keyParaUrlRef(key), tamanho: bytes.byteLength }),
        ctx,
      );
      n++;
    }
  }
  console.log(`[pessoas-projetos demo] documentos de colaboradores: ${n}`);
}

// ─── Avaliações (avaliador = director-geral, via gestor@demo.mz) ──────────────

async function seedAvaliacoes(prisma: PrismaClient, cols: Colabs, ctx: Ctx): Promise<void> {
  if ((await prisma.avaliacao.count({ where: { tenantId: ctx.tenantId } })) > 0) return;
  const { ano } = hojeMaputo();

  const criterios = (notas: [number, number, number, number]) => [
    { nome: 'Qualidade do trabalho', descricao: 'Rigor, ausência de erros e cumprimento de procedimentos', peso: 30, nota: notas[0] },
    { nome: 'Produtividade', descricao: 'Volume de trabalho e cumprimento de prazos', peso: 25, nota: notas[1] },
    { nome: 'Trabalho em equipa', descricao: 'Colaboração com colegas e outras áreas', peso: 20, nota: notas[2] },
    { nome: 'Iniciativa', descricao: 'Proposta de melhorias e autonomia', peso: 25, nota: notas[3] },
  ];
  const lista = [
    { codigo: 'COL-0004', periodo: `${ano - 1}-ANUAL`, tipo: 'DESEMPENHO', inicio: diaCivil(ano, 0, 15), notas: [9, 8, 8, 7], estados: ['EM_ANDAMENTO', 'CONCLUIDA'],
      fortes: ['Fechos mensais sempre no prazo', 'Domínio do PGC-NIRF'], desenv: ['Delegar tarefas à equipa'], plano: ['Formação em liderança no 2.º semestre'] },
    { codigo: 'COL-0006', periodo: `${ano - 1}-ANUAL`, tipo: 'DESEMPENHO', inicio: diaCivil(ano, 0, 20), notas: [8, 9, 7, 8], estados: ['EM_ANDAMENTO', 'CONCLUIDA'],
      fortes: ['Objectivos de vendas superados em 12%'], desenv: ['Relatórios semanais incompletos'], plano: ['Usar o painel de vendas do ERP nas reuniões de segunda-feira'] },
    { codigo: 'COL-0009', periodo: `${ano}-S1`, tipo: 'COMPETENCIAS', inicio: diaCivil(ano, 6, 1), notas: [7, 7, 8, 6], estados: ['EM_ANDAMENTO'],
      fortes: ['Conhece o armazém como ninguém'], desenv: ['Registo das saídas no sistema no próprio dia'], plano: [] },
    { codigo: 'COL-0001', periodo: `${ano}-S1`, tipo: 'DESEMPENHO', inicio: diaCivil(ano, 6, 1), notas: [9, 8, 9, 9], estados: [],
      fortes: [], desenv: [], plano: [] },
    { codigo: 'COL-0014', periodo: `${ano}-PROB`, tipo: 'PROBATORIO', inicio: diaRelativo(0), notas: [7, 7, 7, 7], estados: [],
      fortes: [], desenv: [], plano: [] },
  ] as const;
  for (const a of lista) {
    const { id } = await AvaliacaoService.criar(
      CreateAvaliacaoSchema.parse({
        colaboradorId: col(cols, a.codigo).id, periodo: a.periodo, tipo: a.tipo, dataInicio: a.inicio,
        criterios: criterios([...a.notas] as [number, number, number, number]),
        pontosFortes: [...a.fortes], pontosDesenvolvimento: [...a.desenv], planoAcao: [...a.plano],
      }),
      ctx,
    );
    for (const estado of a.estados) await AvaliacaoService.transitarStatus(id, estado, ctx);
  }
  console.log(`[pessoas-projetos demo] avaliações: ${lista.length}`);
}

// ─── Projectos ────────────────────────────────────────────────────────────────

interface Utilizadores { admin: string; gestor: string; financeiro: string; operador: string }

interface TarefaDemo {
  codigo: string; titulo: string; tipo: 'TAREFA' | 'BUG' | 'MELHORIA' | 'DOCUMENTACAO' | 'TESTE';
  prioridade: 'BAIXA' | 'MEDIA' | 'ALTA' | 'CRITICA'; prazo: number; horas: number;
  responsavel: keyof Utilizadores; estados: string[];
}

interface ProjetoDemo {
  codigo: string; nome: string; descricao: string; tipo: 'INTERNO' | 'EXTERNO' | 'PESQUISA' | 'DESENVOLVIMENTO';
  prioridade: 'BAIXA' | 'MEDIA' | 'ALTA' | 'CRITICA'; inicio: number; fim: number; orcamento: number; horas: number;
  tags: string[]; cor: string; comCliente?: true; estados: string[];
  config: { politica: 'MANUAL' | 'AUTOMATICA'; tipos: TarefaDemo['tipo'][]; observacoes: string };
  tarefas: TarefaDemo[];
  marcos: Array<{ nome: string; dia: number; estados: string[] }>;
  /** [codigo do colaborador, codigo da tarefa, dias atrás, hora início, horas, tipo, faturável] */
  timesheets: Array<[string, string, number, number, number, 'DESENVOLVIMENTO' | 'REUNIAO' | 'DOCUMENTACAO' | 'TESTE' | 'SUPORTE' | 'OUTRO', boolean]>;
  orcamentoDetalhe: { estados: string[]; categorias: Array<{ nome: string; tipo: 'MAO_OBRA' | 'MATERIAL' | 'EQUIPAMENTO' | 'SERVICO' | 'OUTRO'; itens: Array<[string, number, number, string?]> }> };
  riscos: Array<{ titulo: string; prob: 'BAIXA' | 'MEDIA' | 'ALTA' | 'MUITO_ALTA'; imp: 'BAIXO' | 'MEDIO' | 'ALTO' | 'MUITO_ALTO'; estr: 'EVITAR' | 'MITIGAR' | 'TRANSFERIR' | 'ACEITAR'; plano: string; estados: string[] }>;
  comunicacoes: Array<{ tipo: 'REUNIAO' | 'ATA' | 'DECISAO' | 'ANUNCIO' | 'RELATORIO'; dia: number; participantes: string[]; resumo: string }>;
  comentarios: Array<[string, keyof Utilizadores, string, number]>;
}

const PROJETOS: ProjetoDemo[] = [
  {
    codigo: 'PRJ-2026-001', nome: 'POS nas lojas da Matola', tipo: 'INTERNO', prioridade: 'ALTA', inicio: -60, fim: 45,
    descricao: 'Instalação do ponto de venda do ERP nas duas lojas da Matola, formação dos operadores e migração do stock.',
    orcamento: 850000, horas: 640, tags: ['pos', 'lojas', 'matola'], cor: '#2563eb', estados: ['EM_ANDAMENTO'],
    config: { politica: 'MANUAL', tipos: ['TAREFA', 'BUG', 'MELHORIA', 'DOCUMENTACAO', 'TESTE'], observacoes: 'Timesheets aprovados pelo gestor do projecto à sexta-feira.' },
    tarefas: [
      { codigo: 'POS-001', titulo: 'Levantamento dos equipamentos das lojas', tipo: 'TAREFA', prioridade: 'ALTA', prazo: -40, horas: 24, responsavel: 'operador', estados: ['EM_PROGRESSO', 'CONCLUIDA'] },
      { codigo: 'POS-002', titulo: 'Aquisição de impressoras térmicas e gavetas', tipo: 'TAREFA', prioridade: 'ALTA', prazo: -20, horas: 16, responsavel: 'financeiro', estados: ['EM_PROGRESSO', 'CONCLUIDA'] },
      { codigo: 'POS-003', titulo: 'Configurar séries de Factura-Recibo por loja', tipo: 'TAREFA', prioridade: 'CRITICA', prazo: -5, horas: 12, responsavel: 'admin', estados: ['EM_PROGRESSO', 'EM_REVISAO'] },
      { codigo: 'POS-004', titulo: 'Migrar saldos de stock da folha de Excel', tipo: 'TAREFA', prioridade: 'ALTA', prazo: 7, horas: 40, responsavel: 'operador', estados: ['EM_PROGRESSO'] },
      { codigo: 'POS-005', titulo: 'Leitor de código de barras não lê etiquetas antigas', tipo: 'BUG', prioridade: 'MEDIA', prazo: 3, horas: 6, responsavel: 'admin', estados: ['EM_PROGRESSO', 'BLOQUEADA'] },
      { codigo: 'POS-006', titulo: 'Formar operadores de caixa (2 turnos)', tipo: 'TAREFA', prioridade: 'MEDIA', prazo: 20, horas: 16, responsavel: 'gestor', estados: [] },
      { codigo: 'POS-007', titulo: 'Manual rápido do operador de caixa', tipo: 'DOCUMENTACAO', prioridade: 'BAIXA', prazo: 25, horas: 8, responsavel: 'gestor', estados: [] },
      { codigo: 'POS-008', titulo: 'Teste de fecho de caixa com M-Pesa', tipo: 'TESTE', prioridade: 'ALTA', prazo: 30, horas: 8, responsavel: 'financeiro', estados: [] },
    ],
    marcos: [
      { nome: 'Equipamento instalado nas duas lojas', dia: -15, estados: ['EM_ANDAMENTO', 'CONCLUIDO'] },
      { nome: 'Arranque em produção — Loja Matola-Rio', dia: 21, estados: ['EM_ANDAMENTO'] },
      { nome: 'Arranque em produção — Loja Machava', dia: 40, estados: [] },
    ],
    timesheets: [
      ['COL-0012', 'POS-001', 18, 8, 6, 'SUPORTE', false],
      ['COL-0012', 'POS-001', 17, 8, 7, 'SUPORTE', false],
      ['COL-0005', 'POS-002', 12, 9, 3, 'OUTRO', false],
      ['COL-0001', 'POS-003', 9, 8, 5, 'DESENVOLVIMENTO', false],
      ['COL-0001', 'POS-003', 8, 8, 4, 'DESENVOLVIMENTO', false],
      ['COL-0011', 'POS-004', 6, 8, 7, 'DESENVOLVIMENTO', false],
      ['COL-0011', 'POS-004', 5, 8, 7, 'DESENVOLVIMENTO', false],
      ['COL-0009', 'POS-004', 5, 13, 3, 'OUTRO', false],
      ['COL-0012', 'POS-005', 4, 9, 2, 'SUPORTE', false],
      ['COL-0006', 'POS-006', 3, 10, 2, 'REUNIAO', false],
      ['COL-0011', 'POS-004', 2, 8, 6, 'DESENVOLVIMENTO', false],
      ['COL-0001', 'POS-003', 1, 8, 3, 'TESTE', false],
    ],
    orcamentoDetalhe: {
      estados: ['APROVADO'],
      categorias: [
        { nome: 'Equipamento de loja', tipo: 'EQUIPAMENTO', itens: [['Impressora térmica 80 mm', 4, 18500, 'Infortec, Lda'], ['Gaveta de dinheiro', 4, 7200, 'Infortec, Lda'], ['Leitor de código de barras', 4, 6500, 'Infortec, Lda'], ['Terminal POS tátil 15"', 4, 92000, 'Infortec, Lda']] },
        { nome: 'Mão-de-obra interna', tipo: 'MAO_OBRA', itens: [['Horas de TI (instalação e configuração)', 320, 450], ['Horas comerciais (formação)', 64, 400]] },
        { nome: 'Serviços externos', tipo: 'SERVICO', itens: [['Instalação eléctrica e rede nas lojas', 2, 35000, 'Electro Matola']] },
      ],
    },
    riscos: [
      { titulo: 'Cortes de energia nas lojas durante o arranque', prob: 'ALTA', imp: 'ALTO', estr: 'MITIGAR', plano: 'UPS de 1500 VA por terminal e modo offline do POS.', estados: ['EM_MITIGACAO'] },
      { titulo: 'Operadores resistentes ao novo sistema', prob: 'MEDIA', imp: 'MEDIO', estr: 'MITIGAR', plano: 'Formação em dois turnos e acompanhamento na primeira semana.', estados: [] },
      { titulo: 'Atraso na entrega das impressoras importadas', prob: 'MEDIA', imp: 'ALTO', estr: 'TRANSFERIR', plano: 'Penalização contratual por atraso acordada com o fornecedor.', estados: ['FECHADO'] },
    ],
    comunicacoes: [
      { tipo: 'REUNIAO', dia: -55, participantes: ['Armando Tembe', 'Fátima Cuna', 'João Manuel Silva', 'Abel Massingue'], resumo: 'Reunião de arranque: âmbito, lojas abrangidas e calendário. Aprovado o arranque faseado, loja a loja.' },
      { tipo: 'DECISAO', dia: -30, participantes: ['Armando Tembe', 'Luísa Mabunda'], resumo: 'Decidido usar uma série de Factura-Recibo por loja, para facilitar a conciliação diária da caixa.' },
      { tipo: 'RELATORIO', dia: -7, participantes: ['João Manuel Silva'], resumo: 'Ponto de situação: equipamento instalado, migração de stock a 60%, um bug de leitura de etiquetas em análise.' },
    ],
    comentarios: [
      ['POS-003', 'financeiro', 'As séries têm de estar activas antes do primeiro dia de vendas, senão o POS não emite.', 6],
      ['POS-003', 'admin', 'Séries criadas; falta só validar a numeração com a contabilidade.', 4],
      ['POS-005', 'operador', 'As etiquetas antigas são Code 39; o leitor está configurado só para EAN-13.', 3],
      ['POS-005', 'admin', 'Aguarda o fornecedor enviar o utilitário de configuração do leitor.', 2],
      ['POS-004', 'gestor', 'Prioridade máxima: sem stock migrado não há arranque na Matola-Rio.', 1],
    ],
  },
  {
    codigo: 'PRJ-2026-002', nome: 'Loja online e catálogo digital', tipo: 'EXTERNO', prioridade: 'MEDIA', inicio: -30, fim: 90,
    descricao: 'Catálogo de produtos na web com encomendas por WhatsApp e pagamento M-Pesa, para clientes empresariais.',
    orcamento: 420000, horas: 360, tags: ['web', 'catalogo', 'mpesa'], cor: '#16a34a', comCliente: true, estados: ['EM_ANDAMENTO'],
    config: { politica: 'AUTOMATICA', tipos: ['TAREFA', 'BUG', 'MELHORIA', 'TESTE'], observacoes: 'Equipa pequena e de confiança: timesheets aprovados automaticamente.' },
    tarefas: [
      { codigo: 'WEB-001', titulo: 'Desenho das páginas do catálogo', tipo: 'TAREFA', prioridade: 'MEDIA', prazo: -10, horas: 20, responsavel: 'gestor', estados: ['EM_PROGRESSO', 'CONCLUIDA'] },
      { codigo: 'WEB-002', titulo: 'Exportar o catálogo do ERP em JSON', tipo: 'TAREFA', prioridade: 'ALTA', prazo: 10, horas: 30, responsavel: 'admin', estados: ['EM_PROGRESSO'] },
      { codigo: 'WEB-003', titulo: 'Integração com a API M-Pesa', tipo: 'TAREFA', prioridade: 'ALTA', prazo: 40, horas: 60, responsavel: 'admin', estados: [] },
      { codigo: 'WEB-004', titulo: 'Fotografias dos produtos mais vendidos', tipo: 'MELHORIA', prioridade: 'BAIXA', prazo: 30, horas: 16, responsavel: 'operador', estados: [] },
    ],
    marcos: [
      { nome: 'Catálogo publicado (só consulta)', dia: 15, estados: ['EM_ANDAMENTO'] },
      { nome: 'Encomendas com pagamento M-Pesa', dia: 85, estados: [] },
    ],
    timesheets: [
      ['COL-0011', 'WEB-001', 20, 9, 6, 'DESENVOLVIMENTO', true],
      ['COL-0011', 'WEB-001', 19, 9, 5, 'DESENVOLVIMENTO', true],
      ['COL-0006', 'WEB-001', 16, 14, 2, 'REUNIAO', true],
      ['COL-0011', 'WEB-002', 4, 13, 4, 'DESENVOLVIMENTO', true],
      ['COL-0001', 'WEB-002', 3, 14, 3, 'DESENVOLVIMENTO', true],
    ],
    orcamentoDetalhe: {
      estados: ['REVISAO'],
      categorias: [
        { nome: 'Desenvolvimento', tipo: 'MAO_OBRA', itens: [['Horas de desenvolvimento web', 300, 900]] },
        { nome: 'Alojamento e domínio', tipo: 'SERVICO', itens: [['Alojamento anual', 1, 24000, 'MozHost'], ['Domínio .co.mz', 1, 3500, 'MozHost']] },
        { nome: 'Fotografia', tipo: 'OUTRO', itens: [['Sessão fotográfica de produto', 2, 15000]] },
      ],
    },
    riscos: [
      { titulo: 'Atraso na aprovação das credenciais M-Pesa', prob: 'ALTA', imp: 'MEDIO', estr: 'ACEITAR', plano: 'Publicar o catálogo primeiro; o pagamento entra numa segunda fase.', estados: [] },
      { titulo: 'Preços desactualizados no site', prob: 'MEDIA', imp: 'ALTO', estr: 'EVITAR', plano: 'Exportação diária automática a partir do ERP.', estados: ['EM_MITIGACAO'] },
    ],
    comunicacoes: [
      { tipo: 'REUNIAO', dia: -28, participantes: ['Fátima Cuna', 'Celeste Langa', 'Cliente — direcção de compras'], resumo: 'Recolha de requisitos com o cliente: catálogo por categorias, preços com IVA e encomenda mínima.' },
      { tipo: 'ANUNCIO', dia: -2, participantes: ['Todos os colaboradores'], resumo: 'O catálogo digital entra em testes internos na próxima semana; enviem as falhas à equipa de TI.' },
    ],
    comentarios: [
      ['WEB-002', 'gestor', 'Incluir só os produtos activos com stock positivo.', 3],
      ['WEB-002', 'admin', 'Feito o filtro; falta o preço com IVA arredondado ao metical.', 1],
    ],
  },
  {
    codigo: 'PRJ-2026-003', nome: 'Armazém de Nampula', tipo: 'INTERNO', prioridade: 'MEDIA', inicio: 30, fim: 180,
    descricao: 'Estudo e abertura de um armazém em Nampula para abastecer as províncias do Norte.',
    orcamento: 2400000, horas: 900, tags: ['armazem', 'nampula', 'expansao'], cor: '#f59e0b', estados: [],
    config: { politica: 'MANUAL', tipos: ['TAREFA', 'DOCUMENTACAO'], observacoes: 'Projecto de expansão: só tarefas e documentação nesta fase.' },
    tarefas: [
      { codigo: 'NPL-001', titulo: 'Estudo de mercado das províncias do Norte', tipo: 'DOCUMENTACAO', prioridade: 'ALTA', prazo: 50, horas: 60, responsavel: 'gestor', estados: [] },
      { codigo: 'NPL-002', titulo: 'Prospecção de imóveis na zona industrial', tipo: 'TAREFA', prioridade: 'MEDIA', prazo: 70, horas: 40, responsavel: 'operador', estados: [] },
    ],
    marcos: [{ nome: 'Decisão de investimento', dia: 75, estados: [] }],
    timesheets: [],
    orcamentoDetalhe: {
      estados: [],
      categorias: [
        { nome: 'Arrendamento e obras', tipo: 'OUTRO', itens: [['Caução e 6 meses de renda', 1, 900000], ['Adaptação do espaço', 1, 650000]] },
        { nome: 'Equipamento de armazém', tipo: 'EQUIPAMENTO', itens: [['Estantes industriais', 20, 18000], ['Empilhador eléctrico', 1, 480000]] },
      ],
    },
    riscos: [
      { titulo: 'Instabilidade de segurança em parte da província', prob: 'MEDIA', imp: 'MUITO_ALTO', estr: 'EVITAR', plano: 'Limitar a operação inicial à cidade de Nampula e Nacala.', estados: [] },
    ],
    comunicacoes: [],
    comentarios: [],
  },
];

async function seedProjetos(prisma: PrismaClient, cols: Colabs, ctx: Ctx, users: Utilizadores): Promise<void> {
  const { tenantId } = ctx;
  const cliente = await prisma.cliente.findFirst({
    where: { tenantId, deletedAt: null, NOT: { codigo: 'CF-000000' } },
    orderBy: { codigo: 'asc' },
    select: { id: true },
  });

  for (const p of PROJETOS) {
    if (await prisma.projeto.findFirst({ where: { tenantId, codigo: p.codigo }, select: { id: true } })) continue;

    const { id: projetoId } = await ProjetoService.criar(
      CreateProjetoSchema.parse({
        codigo: p.codigo, nome: p.nome, descricao: p.descricao, tipo: p.tipo, prioridade: p.prioridade,
        dataInicio: diaRelativo(p.inicio), dataFimPrevista: diaRelativo(p.fim), orcamentoPlanejado: p.orcamento,
        horasEstimadas: p.horas, gerenteId: users.gestor, tags: p.tags, cor: p.cor,
        ...(p.comCliente && cliente ? { clienteId: cliente.id } : {}),
      }),
      ctx,
    );
    for (const e of p.estados) await ProjetoService.transitarStatus(projetoId, e, ctx);

    // Configuração antes das tarefas e timesheets: decide os tipos aceites e a aprovação.
    await ConfiguracaoProjetoService.actualizar(
      UpdateConfiguracaoProjetoSchema.parse({ projetoId, politicaAprovacaoTimesheet: p.config.politica, tiposTarefaAtivos: p.config.tipos, observacoes: p.config.observacoes }),
      ctx,
    );

    const tarefaId = new Map<string, string>();
    for (const t of p.tarefas) {
      const { id } = await TarefaService.criar(
        CreateTarefaSchema.parse({
          projetoId, codigo: t.codigo, titulo: t.titulo, tipo: t.tipo, prioridade: t.prioridade,
          dataFimPrevista: diaRelativo(t.prazo), horasEstimadas: t.horas, responsavelId: users[t.responsavel],
        }),
        ctx,
      );
      tarefaId.set(t.codigo, id);
      for (const e of t.estados) await TarefaService.transitarStatus(id, e, ctx);
    }

    for (const m of p.marcos) {
      const { id } = await MarcoService.criar(CreateMarcoSchema.parse({ projetoId, nome: m.nome, dataPrevista: diaRelativo(m.dia) }), ctx);
      for (const e of m.estados) await MarcoService.transitarStatus(id, e, ctx);
    }

    // Timesheets: com aprovação MANUAL, os mais antigos aprovam-se, um rejeita-se e os da
    // última semana ficam por aprovar (fila do gestor). Todos no passado: o E2E 51 põe os seus
    // em «amanhã» para ficarem no topo da lista.
    for (const [i, [codigo, tarefa, diasAtras, hora, horas, tipo, faturavel]] of p.timesheets.entries()) {
      let dia = diaRelativo(-diasAtras);
      while (fimDeSemana(dia)) dia = new Date(dia.getTime() - DIA_MS);
      const { id } = await TimesheetService.registar(
        CreateTimesheetSchema.parse({
          projetoId, tarefaId: tarefaId.get(tarefa), colaboradorId: col(cols, codigo).id, data: dia,
          horaInicio: aHora(dia, hora), horaFim: aHora(dia, hora + horas), tipo, faturavel,
          descricao: `${p.tarefas.find((t) => t.codigo === tarefa)?.titulo ?? 'Trabalho no projecto'}`,
        }),
        ctx,
      );
      if (p.config.politica === 'MANUAL') {
        if (diasAtras > 7 && i !== 2) await TimesheetService.aprovar(id, ctx);
        else if (i === 2) await TimesheetService.rejeitar(id, 'Compras não são horas do projecto — registar no centro de custo das Finanças', ctx);
      }
    }

    const { id: orcamentoId } = await OrcamentoProjetoService.criar(
      CreateOrcamentoProjetoSchema.parse({
        projetoId,
        observacoes: `Orçamento base de ${p.nome}`,
        categorias: p.orcamentoDetalhe.categorias.map((c) => ({
          nome: c.nome,
          tipo: c.tipo,
          valorPlanejado: c.itens.reduce((s, [, q, v]) => s + q * v, 0),
          itens: c.itens.map(([descricao, quantidade, valorUnitario, fornecedor]) => ({ descricao, quantidade, valorUnitario, ...(fornecedor ? { fornecedor } : {}) })),
        })),
      }),
      ctx,
    );
    for (const e of p.orcamentoDetalhe.estados) await OrcamentoProjetoService.transitarStatus(orcamentoId, e, ctx);

    for (const r of p.riscos) {
      const { id } = await RiscoService.criar(
        CreateRiscoSchema.parse({ projetoId, titulo: r.titulo, probabilidade: r.prob, impacto: r.imp, estrategiaResposta: r.estr, responsavelId: users.gestor, planoMitigacao: r.plano }),
        ctx,
      );
      for (const e of r.estados) await RiscoService.transitarStatus(id, e, ctx);
    }

    for (const c of p.comunicacoes) {
      await ComunicacaoService.registar(
        CreateComunicacaoSchema.parse({ projetoId, tipo: c.tipo, data: aHora(diaRelativo(c.dia), 10), participantes: c.participantes, resumo: c.resumo }),
        ctx,
      );
    }

    // Comentários — sem serviço de escrita (Prisma directo, com o tenant explícito).
    if (p.comentarios.length) {
      await prisma.comentarioTarefa.createMany({
        data: p.comentarios.map(([tarefa, autor, texto, diasAtras]) => ({
          tenantId, tarefaId: tarefaId.get(tarefa)!, texto, autorId: users[autor], createdAt: aHora(diaRelativo(-diasAtras), 15),
        })),
      });
    }
    console.log(`[pessoas-projetos demo] projecto ${p.codigo}: ${p.tarefas.length} tarefas, ${p.timesheets.length} timesheets`);
  }
}

// ─── Inspecções das viaturas (depois do `seedOperacoes`) ──────────────────────

/**
 * Duas inspecções por viatura do seed de operações: uma antiga com uma avaria (já reparada) e a
 * mais recente toda OK — a alocação recusa viaturas cuja inspecção MAIS RECENTE tenha avaria ou
 * falta, e os E2E de transporte alocam as viaturas do demo.
 */
export async function seedDemoChecklistsViaturas(prisma: PrismaClient, tenantId: string): Promise<void> {
  if ((await prisma.checklist.count({ where: { tenantId } })) > 0) return;
  const admin = await prisma.user.findFirst({ where: { tenantId, email: 'admin@demo.mz' }, select: { id: true } });
  if (!admin) throw new Error('[pessoas-projetos demo] utilizador admin@demo.mz em falta.');
  const viaturas = await prisma.viatura.findMany({ where: { tenantId }, orderBy: { matricula: 'asc' }, select: { id: true } });
  const motorista = await prisma.motorista.findFirst({ where: { tenantId }, orderBy: { nomeCompleto: 'asc' }, select: { nomeCompleto: true } });
  const responsavel = motorista?.nomeCompleto ?? 'Edson Matsinhe';
  const ctx: Ctx = { tenantId, userId: admin.id };

  const itens = (avaria: boolean) => [
    { nome: 'Pneus e pressão', categoria: 'COMPONENTE' as const, estado: 'OK' as const },
    { nome: 'Travões', categoria: 'COMPONENTE' as const, estado: avaria ? ('AVARIA' as const) : ('OK' as const), ...(avaria ? { observacoes: 'Pastilhas dianteiras gastas — enviada à oficina' } : {}) },
    { nome: 'Luzes e piscas', categoria: 'COMPONENTE' as const, estado: 'OK' as const },
    { nome: 'Pneu sobressalente', categoria: 'SOBRESSALENTE' as const, estado: 'OK' as const },
    { nome: 'Triângulo e colete reflector', categoria: 'ACESSORIO' as const, estado: 'OK' as const },
    { nome: 'Extintor', categoria: 'ACESSORIO' as const, estado: 'OK' as const },
  ];

  await runWithTenantContext(ctx, async () => {
    for (const [i, v] of viaturas.entries()) {
      for (const [dias, avaria] of [[-40 - i * 3, i === 0], [-3 - i, false]] as const) {
        await viaturaService.registarChecklist(
          CriarChecklistSchema.parse({
            viaturaId: v.id, dataInspeccao: aHora(diaRelativo(dias), 7, 30), responsavel,
            observacoes: avaria ? 'Inspecção mensal — viatura parada até reparação dos travões' : 'Inspecção mensal sem anomalias',
            itens: itens(avaria),
          }),
          ctx,
        );
      }
    }
  });
  console.log(`[pessoas-projetos demo] inspecções de viaturas: ${viaturas.length * 2}`);
}
