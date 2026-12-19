// Serviço de Ativos (WS A — Wave 2)
import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { paginate } from '@/server/db/paginate';
import { getObjectStorage, urlRefParaKey, prefixoTenant, keyDoRecurso } from '@/lib/storage/objeto';
import { logger } from '@/server/observability/logger';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import type {
  AtivoCreate,
  AtivoFilter,
  AtivoUpdate,
  CategoriaAtivoCreate,
  CategoriaAtivoFilter,
  CategoriaAtivoUpdate,
  DocumentoAtivoCreate,
  MovimentacaoAtivoCreate,
} from '@/lib/validations/inventario-ativos';
import type { Ctx, PaginatedResult } from '@/server/services/types';
import {
  TRANSICOES_ATIVO,
  type AtivoDto,
  type CategoriaAtivoDto,
  type DocumentoAtivoDto,
  type DestinoMovimentacaoDto,
  type IAtivoService,
  type MovimentacaoAtivoDto,
} from './ativos.interface';
import { transitar } from './state-machine';
import { exigirReferenciasDoTenant, type Referencia } from './referencias-tenant';

// ─── Mapeadores ───────────────────────────────────────────────────────────────

const d = (v: { toString(): string } | null) => v?.toString() ?? null;

function mapCategoria(c: {
  id: string; tenantId: string; codigo: string; nome: string; descricao: string | null;
  categoriaPaiId: string | null; metodoAmortizacao: string; vidaUtilAnos: number;
  valorResidualPct: { toString(): string }; intervaloPreventivaDias: number | null;
  alertaManutencaoDias: number | null; ativa: boolean; createdAt: Date;
}): CategoriaAtivoDto {
  return {
    id: c.id, tenantId: c.tenantId, codigo: c.codigo, nome: c.nome, descricao: c.descricao,
    categoriaPaiId: c.categoriaPaiId, metodoAmortizacao: c.metodoAmortizacao,
    vidaUtilAnos: c.vidaUtilAnos, valorResidualPct: c.valorResidualPct.toString(),
    intervaloPreventivaDias: c.intervaloPreventivaDias,
    alertaManutencaoDias: c.alertaManutencaoDias, ativa: c.ativa, createdAt: c.createdAt,
  };
}

const CAT_SEL = {
  id: true, tenantId: true, codigo: true, nome: true, descricao: true,
  categoriaPaiId: true, metodoAmortizacao: true, vidaUtilAnos: true, valorResidualPct: true,
  intervaloPreventivaDias: true, alertaManutencaoDias: true, ativa: true, createdAt: true,
} as const;

const ATIVO_SEL = {
  id: true, tenantId: true, codigoInterno: true, nome: true, descricao: true,
  categoriaId: true, categoria: { select: { id: true, nome: true } },
  numeroSerie: true, modelo: true, marca: true, fornecedorId: true,
  dataAquisicao: true, valorCompra: true, valorResidual: true, vidaUtilAnos: true,
  dataSubstituicao: true, estado: true, localizacaoId: true, responsavelId: true,
  departamentoId: true, projetoId: true, metodoAmortizacao: true,
  qrCode: true, codigoBarras: true, rfidTag: true, observacoes: true,
  garantiaDataInicio: true, garantiaDataFim: true, garantiaFornecedor: true, garantiaTermos: true,
  imagens: true, criadoPor: true, createdAt: true, updatedAt: true,
  documentos: {
    select: { id: true, ativoId: true, nome: true, tipo: true, url: true, dataUpload: true },
  },
  amortizacoes: {
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    select: { valorAmortizadoAcumulado: true, valorLiquidoContabilistico: true, valorInicial: true },
  },
} as const;

function mapAtivo(a: {
  id: string; tenantId: string; codigoInterno: string; nome: string; descricao: string | null;
  categoriaId: string; categoria: { id: string; nome: string } | null;
  numeroSerie: string | null; modelo: string | null; marca: string | null;
  fornecedorId: string | null; dataAquisicao: Date;
  valorCompra: { toString(): string }; valorResidual: { toString(): string } | null;
  vidaUtilAnos: number; dataSubstituicao: Date | null; estado: string; localizacaoId: string;
  responsavelId: string | null; departamentoId: string | null; projetoId: string | null;
  metodoAmortizacao: string; qrCode: string | null; codigoBarras: string | null;
  rfidTag: string | null; observacoes: string | null;
  garantiaDataInicio: Date | null; garantiaDataFim: Date | null;
  garantiaFornecedor: string | null; garantiaTermos: string | null; imagens: string[];
  criadoPor: string; createdAt: Date; updatedAt: Date;
  documentos: Array<{ id: string; ativoId: string; nome: string; tipo: string; url: string; dataUpload: Date }>;
  amortizacoes: Array<{ valorAmortizadoAcumulado: { toString(): string }; valorLiquidoContabilistico: { toString(): string }; valorInicial: { toString(): string } }>;
}): AtivoDto {
  const ult = a.amortizacoes[0];
  let percentual: string | null = null;
  if (ult) {
    const vi = new Prisma.Decimal(ult.valorInicial.toString());
    const ac = new Prisma.Decimal(ult.valorAmortizadoAcumulado.toString());
    percentual = vi.isZero() ? '0' : ac.div(vi).times(100).toFixed(2);
  }
  return {
    id: a.id, tenantId: a.tenantId, codigoInterno: a.codigoInterno, nome: a.nome,
    descricao: a.descricao, categoriaId: a.categoriaId, categoria: a.categoria,
    numeroSerie: a.numeroSerie, modelo: a.modelo, marca: a.marca, fornecedorId: a.fornecedorId,
    dataAquisicao: a.dataAquisicao, valorCompra: a.valorCompra.toString(),
    valorResidual: d(a.valorResidual), vidaUtilAnos: a.vidaUtilAnos,
    dataSubstituicao: a.dataSubstituicao, estado: a.estado, localizacaoId: a.localizacaoId,
    responsavelId: a.responsavelId, departamentoId: a.departamentoId, projetoId: a.projetoId,
    metodoAmortizacao: a.metodoAmortizacao, qrCode: a.qrCode, codigoBarras: a.codigoBarras,
    rfidTag: a.rfidTag, observacoes: a.observacoes,
    garantiaDataInicio: a.garantiaDataInicio, garantiaDataFim: a.garantiaDataFim,
    garantiaFornecedor: a.garantiaFornecedor, garantiaTermos: a.garantiaTermos,
    imagens: a.imagens, documentos: a.documentos.map((doc) => ({
      id: doc.id, ativoId: doc.ativoId, nome: doc.nome, tipo: doc.tipo, url: doc.url, dataUpload: doc.dataUpload,
    })),
    valorAmortizadoAcumulado: ult ? ult.valorAmortizadoAcumulado.toString() : null,
    valorLiquidoContabilistico: ult ? ult.valorLiquidoContabilistico.toString() : null,
    percentualAmortizado: percentual,
    criadoPor: a.criadoPor, createdAt: a.createdAt, updatedAt: a.updatedAt,
  };
}

function mapMovimentacao(m: {
  id: string; tenantId: string; ativoId: string; tipo: string;
  localizacaoOrigemId: string | null; localizacaoDestinoId: string | null;
  responsavelOrigemId: string | null; responsavelDestinoId: string | null;
  dataMovimentacao: Date; dataPrevisaoDevolucao: Date | null; motivo: string;
  observacoes: string | null; guiaMovimentacao: string | null;
  confirmada: boolean; dataConfirmacao: Date | null; confirmadaPor: string | null;
  criadoPor: string; createdAt: Date;
}): MovimentacaoAtivoDto {
  return {
    id: m.id, tenantId: m.tenantId, ativoId: m.ativoId, tipo: m.tipo,
    localizacaoOrigemId: m.localizacaoOrigemId, localizacaoDestinoId: m.localizacaoDestinoId,
    responsavelOrigemId: m.responsavelOrigemId, responsavelDestinoId: m.responsavelDestinoId,
    dataMovimentacao: m.dataMovimentacao, dataPrevisaoDevolucao: m.dataPrevisaoDevolucao,
    motivo: m.motivo, observacoes: m.observacoes, guiaMovimentacao: m.guiaMovimentacao,
    confirmada: m.confirmada, dataConfirmacao: m.dataConfirmacao,
    confirmadaPor: m.confirmadaPor, criadoPor: m.criadoPor, createdAt: m.createdAt,
  };
}

const MOV_SEL = {
  id: true, tenantId: true, ativoId: true, tipo: true,
  localizacaoOrigemId: true, localizacaoDestinoId: true,
  responsavelOrigemId: true, responsavelDestinoId: true,
  dataMovimentacao: true, dataPrevisaoDevolucao: true, motivo: true,
  observacoes: true, guiaMovimentacao: true,
  confirmada: true, dataConfirmacao: true, confirmadaPor: true,
  criadoPor: true, createdAt: true,
} as const;

// ─── Categorias ───────────────────────────────────────────────────────────────

async function listarCategorias(filter: CategoriaAtivoFilter, ctx: Ctx): Promise<PaginatedResult<CategoriaAtivoDto>> {
  const page = await paginate(
    (args) => prisma.categoriaAtivo.findMany({
      ...args,
      where: {
        ...(filter.search ? { OR: [{ nome: { contains: filter.search, mode: 'insensitive' } }, { codigo: { contains: filter.search, mode: 'insensitive' } }] } : {}),
        ...(filter.ativa !== undefined ? { ativa: filter.ativa } : {}),
        deletedAt: null,
      },
      select: CAT_SEL,
    }),
    { cursor: filter.cursor, take: filter.take, orderBy: { nome: 'asc' } },
  );
  return { items: page.items.map(mapCategoria), nextCursor: page.nextCursor };
}

async function obterCategoria(id: string, ctx: Ctx): Promise<CategoriaAtivoDto> {
  const c = await prisma.categoriaAtivo.findFirst({ where: { id, deletedAt: null }, select: CAT_SEL });
  if (!c) throw new NotFoundError('Categoria de ativo não encontrada');
  return mapCategoria(c);
}

const refCategoriaPai = (categoriaPaiId: string | undefined): Referencia[] => [
  { modelo: 'categoriaAtivo', ids: categoriaPaiId, mensagem: 'Categoria-mãe não encontrada' },
];

async function criarCategoria(data: CategoriaAtivoCreate, ctx: Ctx): Promise<CategoriaAtivoDto> {
  await exigirReferenciasDoTenant(refCategoriaPai(data.categoriaPaiId), ctx);
  const c = await prisma.categoriaAtivo.create({
    data: { ...data, tenantId: ctx.tenantId, metodoAmortizacao: data.metodoAmortizacao as never },
    select: CAT_SEL,
  });
  return mapCategoria(c);
}

async function actualizarCategoria(id: string, data: CategoriaAtivoUpdate, ctx: Ctx): Promise<CategoriaAtivoDto> {
  await obterCategoria(id, ctx);
  await exigirReferenciasDoTenant(refCategoriaPai(data.categoriaPaiId), ctx);
  const c = await prisma.categoriaAtivo.update({
    where: { id, tenantId: ctx.tenantId },
    data: { ...data, ...(data.metodoAmortizacao ? { metodoAmortizacao: data.metodoAmortizacao as never } : {}) },
    select: CAT_SEL,
  });
  return mapCategoria(c);
}

async function arquivarCategoria(id: string, ctx: Ctx): Promise<void> {
  await obterCategoria(id, ctx);
  await prisma.categoriaAtivo.update({ where: { id, tenantId: ctx.tenantId }, data: { ativa: false, deletedAt: new Date() } });
}

// ─── Ativos ───────────────────────────────────────────────────────────────────

async function obterAtivo(id: string, ctx: Ctx): Promise<AtivoDto> {
  const a = await prisma.ativo.findFirst({ where: { id, deletedAt: null }, select: ATIVO_SEL });
  if (!a) throw new NotFoundError('Ativo não encontrado');
  return mapAtivo(a as Parameters<typeof mapAtivo>[0]);
}

async function obterAtivoPorCodigo(codigoInterno: string, ctx: Ctx): Promise<AtivoDto> {
  const a = await prisma.ativo.findFirst({ where: { codigoInterno, deletedAt: null }, select: ATIVO_SEL });
  if (!a) throw new NotFoundError('Ativo não encontrado');
  return mapAtivo(a as Parameters<typeof mapAtivo>[0]);
}

async function listarAtivos(filter: AtivoFilter, ctx: Ctx): Promise<PaginatedResult<AtivoDto>> {
  const page = await paginate(
    (args) => prisma.ativo.findMany({
      ...args,
      where: {
        ...(filter.search ? { OR: [
          { nome: { contains: filter.search, mode: 'insensitive' } },
          { codigoInterno: { contains: filter.search, mode: 'insensitive' } },
          { numeroSerie: { contains: filter.search, mode: 'insensitive' } },
        ] } : {}),
        ...(filter.categoriaId ? { categoriaId: filter.categoriaId } : {}),
        ...(filter.localizacaoId ? { localizacaoId: filter.localizacaoId } : {}),
        ...(filter.responsavelId ? { responsavelId: filter.responsavelId } : {}),
        ...(filter.estado ? { estado: filter.estado as never } : {}),
        ...(filter.fornecedorId ? { fornecedorId: filter.fornecedorId } : {}),
        ...(filter.dataAquisicaoInicio || filter.dataAquisicaoFim ? {
          dataAquisicao: {
            ...(filter.dataAquisicaoInicio ? { gte: filter.dataAquisicaoInicio } : {}),
            ...(filter.dataAquisicaoFim ? { lte: filter.dataAquisicaoFim } : {}),
          },
        } : {}),
        deletedAt: null,
      },
      select: ATIVO_SEL,
    }),
    { cursor: filter.cursor, take: filter.take, orderBy: { [filter.orderBy]: filter.orderDir } },
  );
  return { items: page.items.map((a) => mapAtivo(a as Parameters<typeof mapAtivo>[0])), nextCursor: page.nextCursor };
}

/** Categoria, local, fornecedor, responsável, departamento e projecto vêm do cliente (#659). */
function referenciasAtivo(d: AtivoUpdate): Referencia[] {
  return [
    { modelo: 'categoriaAtivo', ids: d.categoriaId, mensagem: 'Categoria de ativo não encontrada' },
    { modelo: 'localizacao', ids: d.localizacaoId, mensagem: 'Localização não encontrada' },
    { modelo: 'fornecedor', ids: d.fornecedorId, mensagem: 'Fornecedor não encontrado' },
    { modelo: 'user', ids: d.responsavelId, mensagem: 'Responsável não encontrado' },
    { modelo: 'departamento', ids: d.departamentoId, mensagem: 'Departamento não encontrado' },
    { modelo: 'projeto', ids: d.projetoId, mensagem: 'Projecto não encontrado' },
  ];
}

async function criarAtivo(data: AtivoCreate, ctx: Ctx): Promise<AtivoDto> {
  const { garantia, ...rest } = data;
  await exigirReferenciasDoTenant(referenciasAtivo(rest), ctx);
  const a = await prisma.ativo.create({
    data: {
      ...rest,
      tenantId: ctx.tenantId,
      criadoPor: ctx.userId,
      estado: (rest.estado ?? 'NOVO') as never,
      metodoAmortizacao: rest.metodoAmortizacao as never,
      valorCompra: new Prisma.Decimal(rest.valorCompra),
      ...(rest.valorResidual !== undefined ? { valorResidual: new Prisma.Decimal(rest.valorResidual) } : {}),
      ...(garantia ? {
        garantiaDataInicio: garantia.dataInicio,
        garantiaDataFim: garantia.dataFim,
        garantiaFornecedor: garantia.fornecedor,
        garantiaTermos: garantia.termos ?? null,
      } : {}),
    },
    select: ATIVO_SEL,
  });
  return mapAtivo(a as Parameters<typeof mapAtivo>[0]);
}

async function actualizarAtivo(id: string, data: AtivoUpdate, ctx: Ctx): Promise<AtivoDto> {
  await obterAtivo(id, ctx);
  const { garantia, ...rest } = data;
  await exigirReferenciasDoTenant(referenciasAtivo(rest), ctx);
  const a = await prisma.ativo.update({
    where: { id, tenantId: ctx.tenantId },
    data: {
      ...rest,
      atualizadoPor: ctx.userId,
      ...(rest.estado ? { estado: rest.estado as never } : {}),
      ...(rest.metodoAmortizacao ? { metodoAmortizacao: rest.metodoAmortizacao as never } : {}),
      ...(rest.valorCompra !== undefined ? { valorCompra: new Prisma.Decimal(rest.valorCompra) } : {}),
      ...(rest.valorResidual !== undefined ? { valorResidual: new Prisma.Decimal(rest.valorResidual) } : {}),
      ...(garantia ? {
        garantiaDataInicio: garantia.dataInicio,
        garantiaDataFim: garantia.dataFim,
        garantiaFornecedor: garantia.fornecedor,
        garantiaTermos: garantia.termos ?? null,
      } : {}),
    },
    select: ATIVO_SEL,
  });
  return mapAtivo(a as Parameters<typeof mapAtivo>[0]);
}

async function transitarEstado(
  id: string,
  novoEstado: string,
  ctx: Ctx,
  opts?: { observacoes?: string },
): Promise<AtivoDto> {
  const ativo = await obterAtivo(id, ctx);
  transitar(TRANSICOES_ATIVO as never, ativo.estado as never, novoEstado as never, 'activo');

  // Regista movimentação de estado
  await prisma.movimentacaoAtivo.create({
    data: {
      tenantId: ctx.tenantId,
      ativoId: id,
      tipo: novoEstado === 'BAIXADO' ? 'BAIXA' : 'AJUSTE' as never,
      dataMovimentacao: new Date(),
      motivo: opts?.observacoes ?? `Transição para ${novoEstado}`,
      criadoPor: ctx.userId,
    },
  });

  const a = await prisma.ativo.update({
    where: { id, tenantId: ctx.tenantId },
    data: { estado: novoEstado as never, atualizadoPor: ctx.userId },
    select: ATIVO_SEL,
  });
  return mapAtivo(a as Parameters<typeof mapAtivo>[0]);
}

async function arquivarAtivo(id: string, ctx: Ctx): Promise<void> {
  await obterAtivo(id, ctx);
  await prisma.ativo.update({ where: { id, tenantId: ctx.tenantId }, data: { deletedAt: new Date(), atualizadoPor: ctx.userId } });
}

// ─── Documentos ───────────────────────────────────────────────────────────────

async function adicionarDocumento(data: DocumentoAtivoCreate, ctx: Ctx): Promise<DocumentoAtivoDto> {
  // #865: o `ativoId` vem do cliente — um activo de outro tenant é 404, como no fornecedor.
  const ativo = await prisma.ativo.findFirst({ where: { id: data.ativoId, tenantId: ctx.tenantId }, select: { id: true } });
  if (!ativo) throw new NotFoundError('Activo não encontrado');

  // Isolamento multi-tenant (B1): a key/urlRef vem do cliente (derivada no
  // presign server-side, mas reenviada). Nunca persistir uma key que aponte
  // para fora do prefixo do tenant — senão o delete/download apagaria/lería
  // objetos de outro tenant. Rejeita na ESCRITA para que nunca entre na BD.
  const keyCandidata = data.storageKey ?? urlRefParaKey(data.url);
  if (keyCandidata && !keyCandidata.startsWith(prefixoTenant(ctx.tenantId))) {
    throw new BusinessRuleError(
      'KEY_FORA_DO_TENANT',
      'A referência do documento não pertence a esta empresa',
    );
  }
  // #833: e tem de ser da pasta deste activo (a que o presign deriva) — senão, ao remover,
  // apagava o ficheiro de outro registo da empresa.
  if (keyCandidata && !keyDoRecurso(keyCandidata, { tenantId: ctx.tenantId, recurso: 'ativo', recursoId: data.ativoId })) {
    throw new BusinessRuleError(
      'STORAGE_KEY_OUTRO_REGISTO',
      'A referência do documento não pertence a este activo',
    );
  }

  const doc = await prisma.documentoAtivo.create({
    data: {
      tenantId: ctx.tenantId,
      ativoId: data.ativoId,
      nome: data.nome,
      tipo: data.tipo as never,
      url: data.url,
      dataUpload: data.dataUpload ?? new Date(),
      // Delta WS-DOC-CORE: guarda a key/metadados do objeto para download e remoção.
      ...(data.storageKey !== undefined ? { storageKey: data.storageKey } : {}),
      ...(data.contentType !== undefined ? { contentType: data.contentType } : {}),
      ...(data.tamanhoBytes !== undefined ? { tamanhoBytes: data.tamanhoBytes } : {}),
    },
    select: { id: true, ativoId: true, nome: true, tipo: true, url: true, dataUpload: true },
  });
  return { id: doc.id, ativoId: doc.ativoId, nome: doc.nome, tipo: doc.tipo, url: doc.url, dataUpload: doc.dataUpload };
}

async function removerDocumento(documentoId: string, ctx: Ctx): Promise<void> {
  const doc = await prisma.documentoAtivo.findFirst({
    where: { id: documentoId, tenantId: ctx.tenantId },
    select: { id: true, ativoId: true, storageKey: true, url: true },
  });
  if (!doc) throw new NotFoundError('Documento não encontrado');

  // WS-DOC-CORE (gap 3): apaga o objeto no storage antes do metadado.
  // A key vem de `storageKey`; em falta, extrai-se da ref opaca em `url`
  // (http legada / não-ref → null, sem objeto a apagar).
  const key = doc.storageKey ?? (doc.url ? urlRefParaKey(doc.url) : null);

  // Defesa em profundidade (B1): mesmo que uma key forjada tivesse entrado na
  // BD, nunca apagar um objeto fora do prefixo do tenant.
  // #833: só a pasta deste activo — um registo antigo com a key de outro registo não a apaga.
  if (key && keyDoRecurso(key, { tenantId: ctx.tenantId, recurso: 'ativo', recursoId: doc.ativoId })) {
    try {
      await getObjectStorage().delete(key);
    } catch (err) {
      // Best-effort/idempotente: não bloqueia a remoção do metadado, mas
      // regista para não deixar objetos órfãos sem rasto.
      logger.warn({ err, key }, 'falha ao remover objeto de storage do documento de ativo');
    }
  }

  await prisma.documentoAtivo.delete({ where: { id: documentoId } });
}

// ─── Movimentações ────────────────────────────────────────────────────────────

/** KPI (#104): total de activos não apagados, opcionalmente por estado — o mesmo universo de `listarAtivos`. */
async function contarAtivos(filter: { estado?: AtivoFilter['estado'] }, ctx: Ctx): Promise<number> {
  return prisma.ativo.count({
    where: {
      tenantId: ctx.tenantId,
      deletedAt: null,
      ...(filter.estado ? { estado: filter.estado as never } : {}),
    },
  });
}

async function listarMovimentacoes(ativoId: string, ctx: Ctx): Promise<MovimentacaoAtivoDto[]> {
  const movs = await prisma.movimentacaoAtivo.findMany({
    where: { ativoId, tenantId: ctx.tenantId },
    select: MOV_SEL,
    orderBy: { createdAt: 'desc' },
  });

  const idsLoc = [...new Set(movs.flatMap((m) => [m.localizacaoOrigemId, m.localizacaoDestinoId]).filter((v): v is string => !!v))];
  const idsUser = [...new Set(movs.flatMap((m) => [m.responsavelOrigemId, m.responsavelDestinoId]).filter((v): v is string => !!v))];
  const [locs, users] = await Promise.all([
    idsLoc.length
      ? prisma.localizacao.findMany({ where: { tenantId: ctx.tenantId, id: { in: idsLoc } }, select: { id: true, nome: true } })
      : [],
    idsUser.length
      ? prisma.user.findMany({ where: { tenantId: ctx.tenantId, id: { in: idsUser } }, select: { id: true, nome: true } })
      : [],
  ]);
  const nomeLoc = new Map(locs.map((l) => [l.id, l.nome]));
  const nomeUser = new Map(users.map((u) => [u.id, u.nome]));
  const nome = (mapa: Map<string, string>, id: string | null) => (id ? (mapa.get(id) ?? null) : null);

  return movs.map((m) => ({
    ...mapMovimentacao(m),
    localizacaoOrigemNome: nome(nomeLoc, m.localizacaoOrigemId),
    localizacaoDestinoNome: nome(nomeLoc, m.localizacaoDestinoId),
    responsavelOrigemNome: nome(nomeUser, m.responsavelOrigemId),
    responsavelDestinoNome: nome(nomeUser, m.responsavelDestinoId),
  }));
}

async function procurarLocalizacoesDestino(termo: string, ctx: Ctx): Promise<DestinoMovimentacaoDto[]> {
  const q = termo.trim();
  const locs = await prisma.localizacao.findMany({
    where: {
      tenantId: ctx.tenantId,
      ativa: true,
      deletedAt: null,
      ...(q ? { OR: [{ nome: { contains: q, mode: 'insensitive' } }, { codigo: { contains: q, mode: 'insensitive' } }] } : {}),
    },
    select: { id: true, nome: true, codigo: true },
    orderBy: { nome: 'asc' },
    take: 50,
  });
  return locs.map((l) => ({ id: l.id, nome: l.nome, detalhe: l.codigo }));
}

async function procurarResponsaveis(termo: string, ctx: Ctx): Promise<DestinoMovimentacaoDto[]> {
  const q = termo.trim();
  const users = await prisma.user.findMany({
    where: {
      tenantId: ctx.tenantId,
      ativo: true,
      deletedAt: null,
      ...(q ? { OR: [{ nome: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }] } : {}),
    },
    select: { id: true, nome: true, email: true },
    orderBy: { nome: 'asc' },
    take: 50,
  });
  return users.map((u) => ({ id: u.id, nome: u.nome, detalhe: u.email }));
}

/**
 * Regista uma movimentação de um activo do tenant.
 *
 * A origem (localização e responsável) é a ACTUAL do activo, lida no servidor sob tranca — o
 * cliente não a dita. Destinos têm de ser do tenant. Uma TRANSFERENCIA muda `localizacaoId` /
 * `responsavelId` do activo na mesma transacção e tem de mudar alguma coisa; o estado não muda.
 */
async function registarMovimentacao(data: MovimentacaoAtivoCreate, ctx: Ctx): Promise<MovimentacaoAtivoDto> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Ativo" WHERE id = ${data.ativoId} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
    const ativo = await tx.ativo.findFirst({
      where: { id: data.ativoId, tenantId: ctx.tenantId, deletedAt: null },
      select: { estado: true, localizacaoId: true, responsavelId: true },
    });
    if (!ativo) throw new NotFoundError('Ativo não encontrado');
    if (ativo.estado === 'BAIXADO') {
      throw new BusinessRuleError('ATIVO_BAIXADO', 'Um ativo baixado não pode ser movimentado');
    }

    if (data.localizacaoDestinoId) {
      const loc = await tx.localizacao.findFirst({
        where: { id: data.localizacaoDestinoId, tenantId: ctx.tenantId, deletedAt: null },
        select: { id: true },
      });
      if (!loc) throw new NotFoundError('Localização de destino não encontrada');
    }
    if (data.responsavelDestinoId) {
      const user = await tx.user.findFirst({
        where: { id: data.responsavelDestinoId, tenantId: ctx.tenantId, deletedAt: null },
        select: { id: true },
      });
      if (!user) throw new NotFoundError('Responsável de destino não encontrado');
    }

    const novaLocalizacao =
      data.localizacaoDestinoId && data.localizacaoDestinoId !== ativo.localizacaoId ? data.localizacaoDestinoId : null;
    const novoResponsavel =
      data.responsavelDestinoId && data.responsavelDestinoId !== ativo.responsavelId ? data.responsavelDestinoId : null;

    if (data.tipo === 'TRANSFERENCIA') {
      if (!novaLocalizacao && !novoResponsavel) {
        throw new BusinessRuleError(
          'MOVIMENTACAO_SEM_ALTERACAO',
          'A transferência não muda a localização nem o responsável do ativo',
        );
      }
      await tx.ativo.update({
        where: { id: data.ativoId, tenantId: ctx.tenantId },
        data: {
          ...(novaLocalizacao ? { localizacaoId: novaLocalizacao } : {}),
          ...(novoResponsavel ? { responsavelId: novoResponsavel } : {}),
        },
      });
    }

    const mov = await tx.movimentacaoAtivo.create({
      data: {
        tenantId: ctx.tenantId,
        ativoId: data.ativoId,
        tipo: data.tipo as never,
        localizacaoOrigemId: ativo.localizacaoId,
        localizacaoDestinoId: data.localizacaoDestinoId ?? null,
        responsavelOrigemId: ativo.responsavelId,
        responsavelDestinoId: data.responsavelDestinoId ?? null,
        dataMovimentacao: data.dataMovimentacao,
        dataPrevisaoDevolucao: data.dataPrevisaoDevolucao ?? null,
        motivo: data.motivo,
        observacoes: data.observacoes ?? null,
        guiaMovimentacao: data.guiaMovimentacao ?? null,
        criadoPor: ctx.userId,
      },
      select: MOV_SEL,
    });
    return mapMovimentacao(mov);
  });
}

async function confirmarMovimentacao(movimentacaoId: string, confirmadaPor: string, ctx: Ctx): Promise<MovimentacaoAtivoDto> {
  const m = await prisma.movimentacaoAtivo.findFirst({ where: { id: movimentacaoId, tenantId: ctx.tenantId } });
  if (!m) throw new NotFoundError('Movimentação não encontrada');
  if (m.confirmada) throw new BusinessRuleError('JA_CONFIRMADA', 'Movimentação já foi confirmada');
  await exigirReferenciasDoTenant([{ modelo: 'user', ids: confirmadaPor, mensagem: 'Utilizador não encontrado' }], ctx);
  const updated = await prisma.movimentacaoAtivo.update({
    where: { id: movimentacaoId, tenantId: ctx.tenantId },
    data: { confirmada: true, dataConfirmacao: new Date(), confirmadaPor },
    select: MOV_SEL,
  });
  return mapMovimentacao(updated);
}

// ─── Exportação ───────────────────────────────────────────────────────────────

async function exportarRelatorioAtivos(filter: AtivoFilter, ctx: Ctx): Promise<string> {
  const { items } = await listarAtivos({ ...filter, take: 1000 }, ctx);
  const header = 'Código,Nome,Categoria,Estado,Localização,Valor Compra,Data Aquisição\n';
  const rows = items.map((a) =>
    [a.codigoInterno, `"${a.nome}"`, a.categoria?.nome ?? '', a.estado, a.localizacaoId, a.valorCompra, a.dataAquisicao.toISOString().slice(0, 10)].join(','),
  );
  return header + rows.join('\n');
}

// ─── Exportação como objecto ──────────────────────────────────────────────────

export const ativosService: IAtivoService = {
  listarCategorias, obterCategoria, criarCategoria, actualizarCategoria, arquivarCategoria,
  listarAtivos, contarAtivos, obterAtivo, obterAtivoPorCodigo, criarAtivo, actualizarAtivo, transitarEstado, arquivarAtivo,
  adicionarDocumento, removerDocumento,
  listarMovimentacoes, registarMovimentacao, confirmarMovimentacao,
  procurarLocalizacoesDestino, procurarResponsaveis,
  exportarRelatorioAtivos,
};
