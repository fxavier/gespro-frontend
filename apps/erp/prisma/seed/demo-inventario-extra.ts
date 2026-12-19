/**
 * Seed de demonstração de Inventário, Activos, Produção e Recepção de compras — o que o tenant
 * `demo` não tinha depois do `pnpm db:seed`: inventário físico de activos (contagens e equipa),
 * contagens de stock com itens contados, ajustados e justificados, documentos e movimentações de
 * activos, amortizações mensais, uma linha de cabazes com consumos de produção, registos de
 * qualidade de projecto, documentos de fornecedores e uma recepção de compra.
 *
 * Tudo PELOS SERVIÇOS, como `contas-pagar.ts` e `demo-compras.ts`, dentro de
 * `runWithTenantContext` e com o utilizador demo que faria a operação (ids lidos de `User`): a
 * numeração sai das séries, as transições passam pelas máquinas de estado e o stock só se move
 * pelos contratos (`registarTransferencia`, `reservarStock`, `confirmarConsumoStock`,
 * `entradaStock`, `baixarStock`). Não há escrita directa pelo Prisma neste ficheiro.
 *
 * NADA daqui gera lançamentos contabilísticos — e de propósito. As goldens da spec 22 e do
 * ADR-0040 (`test/integration/financas-golden/`) semeiam o demo com o relógio em 2026-09-23 e
 * conferem o movimento contabilístico de 2026-01 a 2026-09, as contas a pagar em aberto (10) e um
 * só exercício. Por isso:
 *   - a recepção do pedido EM_TRANSITO é uma entrega REJEITADA (aceite 0): o serviço grava a
 *     recepção e os itens, mas não há entrada de stock, conta a pagar nem lançamento. Aceitar
 *     mercadoria lançava D 211 / C 421 e abria uma conta a pagar — na data da recepção, que no
 *     relógio das goldens cai em 2026-09;
 *   - a regularização de inventário (ADR-0042) fica por semear: a primeira tem de ser a do
 *     primeiro período aberto (2026-01) e lança D 223 / C 211 / D 6112 nesse mês;
 *   - as operações da ordem (`OperacaoOrdem`) ficam por semear: nenhum serviço as cria (a ordem
 *     não instancia as operações do roteiro) e este seed não escreve pelo Prisma.
 * As amortizações (`AmortizacaoCalculo`) não lançam — o serviço só calcula.
 *
 * Idempotência por secção (cada uma verifica o que já lá está). Datas relativas a hoje.
 */
import type { PrismaClient } from '@prisma/client';
import { runWithTenantContext } from '../../src/server/db/tenant-extension';
import type { Ctx } from '../../src/server/services/types';
import { inventarioFisicoService } from '../../src/server/services/inventario/inventario-fisico.service';
import { ativosService } from '../../src/server/services/inventario/ativos.service';
import { amortizacaoService } from '../../src/server/services/inventario/amortizacao.service';
import {
  abrirContagem,
  concluir as concluirContagem,
  justificar as justificarItemContagem,
  reconciliar as reconciliarContagem,
  registarContagemItem,
} from '../../src/server/services/inventario/contagem-stock.service';
import {
  baixarStock,
  confirmarConsumoStock,
  entradaStock,
  libertarStock,
  registarTransferencia,
  reservarStock,
} from '../../src/server/services/inventario/stock.service';
import { criarProduto } from '../../src/server/services/inventario/catalogo.service';
import {
  CentroTrabalhoService,
  EstruturaProdutoService,
  OrdemProducaoService,
  RoteiroService,
} from '../../src/server/services/pessoas-projetos/producao.service';
import { QualidadeService } from '../../src/server/services/pessoas-projetos/qualidade.service';
import { fornecedorService } from '../../src/server/services/compras/fornecedor.service';
import { comprasService } from '../../src/server/services/compras/compras.service';
import { derivarKey, getObjectStorage, keyParaUrlRef } from '../../src/lib/storage/objeto';
import type { RecursoDocumento } from '../../src/lib/storage/documento-config';
import { ProdutoCreateSchema } from '../../src/lib/validations/produtos';
import {
  CreateCentroTrabalhoSchema,
  CreateEstruturaProdutoSchema,
  CreateOrdemProducaoSchema,
  CreateRoteiroSchema,
} from '../../src/lib/validations/producao';
import { CreateDocumentoFornecedorSchema } from '../../src/lib/validations/fornecedores';
import { CreateRecebimentoCompraSchema } from '../../src/lib/validations/compras';
import {
  DocumentoAtivoCreateSchema,
  InventarioFisicoCreateSchema,
  MovimentacaoAtivoCreateSchema,
} from '../../src/lib/validations/inventario-ativos';

const DIA = 24 * 60 * 60 * 1000;
const haDias = (n: number) => new Date(Date.now() - n * DIA);
const daquiA = (n: number) => new Date(Date.now() + n * DIA);
const log = (msg: string) => console.log(`[seed:demo-inventario-extra] ${msg}`);

type Papel = 'admin' | 'gestor' | 'financeiro' | 'operador';

interface Contexto {
  prisma: PrismaClient;
  tenantId: string;
  user: (p: Papel) => { id: string; nome: string };
  ctx: (p: Papel) => Ctx;
  correr: <T>(p: Papel, fn: () => Promise<T>) => Promise<T>;
  loc: (codigo: string) => string;
}

export async function seedDemoInventarioExtra(prisma: PrismaClient, tenantId: string): Promise<void> {
  const utilizadores = await prisma.user.findMany({ where: { tenantId }, select: { id: true, email: true, nome: true } });
  const user = (p: Papel) => {
    const u = utilizadores.find((x) => x.email === `${p}@demo.mz`);
    if (!u) throw new Error(`[seed:demo-inventario-extra] utilizador ${p}@demo.mz em falta`);
    return u;
  };
  const ctx = (p: Papel): Ctx => ({ tenantId, userId: user(p).id });
  const localizacoes = await prisma.localizacao.findMany({ where: { tenantId }, select: { id: true, codigo: true } });
  const loc = (codigo: string) => {
    const l = localizacoes.find((x) => x.codigo === codigo);
    if (!l) throw new Error(`[seed:demo-inventario-extra] localização ${codigo} em falta`);
    return l.id;
  };
  const c: Contexto = {
    prisma, tenantId, user, ctx, loc,
    correr: (p, fn) => runWithTenantContext(ctx(p), fn),
  };

  // A ordem importa: as movimentações vêm antes do inventário físico (que lê a localização
  // actual dos activos) e a produção antes da contagem do armazém de matérias-primas.
  await seedMovimentacoesAtivos(c);
  await seedInventarioFisico(c);
  await seedAmortizacoes(c);
  await seedDocumentos(c);
  await seedProducao(c);
  await seedContagensStock(c);
  await seedQualidadeProjecto(c);
  await seedRecepcao(c);
}

// ─── Activos: movimentações ───────────────────────────────────────────────────

async function ativosDemo(c: Contexto) {
  const ativos = await c.prisma.ativo.findMany({
    where: { tenantId: c.tenantId, codigoInterno: { in: ['PC-001', 'PORT-001', 'VEI-001', 'IMP-001'] }, deletedAt: null },
    select: { id: true, codigoInterno: true, dataAquisicao: true, estado: true },
  });
  return (codigo: string) => ativos.find((a) => a.codigoInterno === codigo);
}

async function seedMovimentacoesAtivos(c: Contexto) {
  const ativo = await ativosDemo(c);
  const alvos = ['PORT-001', 'VEI-001', 'IMP-001'].map(ativo);
  if (alvos.some((a) => !a)) return log('activos do seed de inventário em falta — movimentações ignoradas.');
  const ids = alvos.map((a) => a!.id);
  if ((await c.prisma.movimentacaoAtivo.count({ where: { tenantId: c.tenantId, ativoId: { in: ids } } })) > 0) {
    return log('movimentações de activos já semeadas.');
  }

  const movs: Array<{ papel: Papel; confirmar?: Papel; dados: Record<string, unknown> }> = [
    {
      papel: 'gestor', confirmar: 'admin',
      dados: {
        ativoId: ativo('PORT-001')!.id, tipo: 'TRANSFERENCIA', localizacaoDestinoId: c.loc('LOC-003'),
        responsavelDestinoId: c.user('operador').id, dataMovimentacao: haDias(75),
        motivo: 'Reatribuído ao Departamento de TI para o apoio ao armazém.',
        guiaMovimentacao: 'GMA-0041',
      },
    },
    {
      papel: 'gestor', confirmar: 'admin',
      dados: {
        ativoId: ativo('IMP-001')!.id, tipo: 'SAIDA', dataMovimentacao: haDias(21),
        motivo: 'Enviada ao representante HP para reparação do alimentador de papel.',
        observacoes: 'Orçamento de reparação aprovado pela direcção financeira.',
        guiaMovimentacao: 'GMA-0052',
      },
    },
    {
      papel: 'gestor',
      dados: {
        ativoId: ativo('VEI-001')!.id, tipo: 'EMPRESTIMO', localizacaoDestinoId: c.loc('LOC-005'),
        responsavelDestinoId: c.user('gestor').id, dataMovimentacao: haDias(4), dataPrevisaoDevolucao: daquiA(12),
        motivo: 'Apoio às entregas da campanha de fim de ano na Matola.',
        guiaMovimentacao: 'GMA-0057',
      },
    },
  ];
  for (const m of movs) {
    const dados = MovimentacaoAtivoCreateSchema.parse(m.dados);
    const mov = await c.correr(m.papel, () => ativosService.registarMovimentacao(dados, c.ctx(m.papel)));
    if (m.confirmar) {
      const quem = m.confirmar;
      await c.correr(quem, () => ativosService.confirmarMovimentacao(mov.id, c.user(quem).id, c.ctx(quem)));
    }
  }
  log(`${movs.length} movimentações de activos.`);
}

// ─── Activos: inventário físico ───────────────────────────────────────────────

async function seedInventarioFisico(c: Contexto) {
  const codigos = ['INV-ACT-ANUAL', 'INV-ACT-INF'];
  if ((await c.prisma.inventarioFisico.count({ where: { tenantId: c.tenantId, codigo: { in: codigos } } })) > 0) {
    return log('inventários físicos de activos já semeados.');
  }
  const ativo = await ativosDemo(c);
  if (!ativo('PC-001') || !ativo('IMP-001')) return log('activos do seed de inventário em falta — inventário físico ignorado.');
  const categoriaInf = await c.prisma.categoriaAtivo.findFirst({ where: { tenantId: c.tenantId, codigo: 'INF' }, select: { id: true } });
  if (!categoriaInf) return log('categoria de activo INF em falta — inventário físico ignorado.');
  const gestor = c.ctx('gestor');
  const todasLocs = ['LOC-001', 'LOC-002', 'LOC-003', 'LOC-004', 'LOC-005', 'LOC-006'].map(c.loc);

  // 1. Inventário anual — concluído e reconciliado: um activo achado noutra sala, a impressora
  //    fora (em reparação), justificada.
  const anual = await c.correr('gestor', () => inventarioFisicoService.criarInventario(InventarioFisicoCreateSchema.parse({
    codigo: 'INV-ACT-ANUAL', titulo: 'Inventário anual de activos fixos',
    descricao: 'Verificação física de todos os activos da empresa antes do fecho do exercício.',
    dataInicio: haDias(16), dataPrevistaConclusao: haDias(9), responsavelId: c.user('gestor').id,
  }), gestor));
  await c.correr('gestor', async () => {
    await inventarioFisicoService.adicionarMembro(anual.id, c.user('gestor').id, todasLocs, gestor);
    await inventarioFisicoService.adicionarMembro(anual.id, c.user('operador').id, [c.loc('LOC-001'), c.loc('LOC-005')], gestor);
    await inventarioFisicoService.transitarStatus({ inventarioId: anual.id, novoStatus: 'AGENDADO' }, gestor);
    await inventarioFisicoService.transitarStatus({ inventarioId: anual.id, novoStatus: 'EM_ANDAMENTO' }, gestor);
  });
  const contagensAnual = await c.correr('gestor', () => inventarioFisicoService.listarContagens(anual.id, gestor));
  for (const ct of contagensAnual) {
    const quem: Papel = ct.ativoId === ativo('VEI-001')?.id ? 'operador' : 'gestor';
    if (ct.ativoId === ativo('PC-001')!.id) {
      await c.correr(quem, () => inventarioFisicoService.registarContagem({
        itemId: ct.id, encontrado: true, localizacaoEncontradaId: c.loc('LOC-004'),
        observacoesContagem: 'Encontrado na Sala da Direcção, a servir de posto de apoio.',
      }, c.ctx(quem)));
      await c.correr(quem, () => inventarioFisicoService.justificarDiscrepancia({
        itemId: ct.id, tipoDiscrepancia: 'LOCAL_DIFERENTE',
        justificativaDiscrepancia: 'Mudado para a Direcção em Outubro sem guia de movimentação; actualizar a localização.',
      }, c.ctx(quem)));
    } else if (ct.ativoId === ativo('IMP-001')!.id) {
      await c.correr(quem, () => inventarioFisicoService.registarContagem({
        itemId: ct.id, encontrado: false, observacoesContagem: 'Não está no Escritório Central.',
      }, c.ctx(quem)));
      await c.correr(quem, () => inventarioFisicoService.justificarDiscrepancia({
        itemId: ct.id, tipoDiscrepancia: 'NAO_ENCONTRADO',
        justificativaDiscrepancia: 'Em reparação no representante HP (guia GMA-0052); regressa ao Escritório Central.',
      }, c.ctx(quem)));
    } else {
      await c.correr(quem, () => inventarioFisicoService.registarContagem({
        itemId: ct.id, encontrado: true, observacoesContagem: 'Conferido com a etiqueta de inventário.',
      }, c.ctx(quem)));
    }
  }
  await c.correr('gestor', async () => {
    await inventarioFisicoService.transitarStatus({ inventarioId: anual.id, novoStatus: 'CONCLUIDO', observacoes: 'Todos os activos verificados.' }, gestor);
    await inventarioFisicoService.reconciliar(anual.id, gestor);
  });

  // 2. Verificação dos equipamentos informáticos — em andamento, parcialmente contada.
  const inf = await c.correr('gestor', () => inventarioFisicoService.criarInventario(InventarioFisicoCreateSchema.parse({
    codigo: 'INV-ACT-INF', titulo: 'Verificação trimestral do equipamento informático',
    descricao: 'Confirmação de números de série e estado dos equipamentos de informática.',
    dataInicio: haDias(2), dataPrevistaConclusao: daquiA(5), responsavelId: c.user('operador').id,
    categoriasIncluidas: [categoriaInf.id],
  }), gestor));
  await c.correr('gestor', async () => {
    await inventarioFisicoService.adicionarMembro(inf.id, c.user('operador').id, [c.loc('LOC-002'), c.loc('LOC-003'), c.loc('LOC-004')], gestor);
    await inventarioFisicoService.transitarStatus({ inventarioId: inf.id, novoStatus: 'AGENDADO' }, gestor);
    await inventarioFisicoService.transitarStatus({ inventarioId: inf.id, novoStatus: 'EM_ANDAMENTO' }, gestor);
  });
  const contagensInf = await c.correr('gestor', () => inventarioFisicoService.listarContagens(inf.id, gestor));
  const primeira = contagensInf.find((x) => x.ativoId === ativo('PORT-001')?.id) ?? contagensInf[0];
  if (primeira) {
    await c.correr('operador', () => inventarioFisicoService.registarContagem({
      itemId: primeira.id, encontrado: true, observacoesContagem: 'Número de série confere.',
    }, c.ctx('operador')));
  }
  log(`inventários físicos: ${contagensAnual.length} activos no anual (concluído), ${contagensInf.length} no de informática (em andamento).`);
}

// ─── Activos: amortizações ───────────────────────────────────────────────────

/** Ano/mês civis de Maputo (UTC+2, sem hora de Verão). */
function mesMaputo(d: Date): { ano: number; mes: number } {
  const m = new Date(d.getTime() + 2 * 60 * 60 * 1000);
  return { ano: m.getUTCFullYear(), mes: m.getUTCMonth() + 1 };
}

async function seedAmortizacoes(c: Contexto) {
  const ativo = await ativosDemo(c);
  const alvos = ['PC-001', 'PORT-001', 'VEI-001', 'IMP-001'].map(ativo).filter((a) => !!a && a.estado !== 'BAIXADO');
  // Do mês da aquisição até ao mês ANTERIOR ao corrente: o corrente fica para o botão
  // «Processar amortização do mês» (E2E 52 parte de nenhuma amortização no mês corrente).
  const actual = mesMaputo(new Date());
  const ultimo = actual.ano * 12 + actual.mes - 2; // índice 0-based do mês anterior
  let criadas = 0;
  for (const a of alvos) {
    const inicio = mesMaputo(a!.dataAquisicao);
    const feitos = new Set(
      (await c.prisma.amortizacaoCalculo.findMany({ where: { tenantId: c.tenantId, ativoId: a!.id }, select: { ano: true, mes: true } }))
        .map((x) => x.ano * 12 + x.mes - 1),
    );
    for (let i = inicio.ano * 12 + inicio.mes - 1; i <= ultimo; i++) {
      if (feitos.has(i)) continue;
      const ano = Math.floor(i / 12);
      const mes = (i % 12) + 1;
      await c.correr('financeiro', () => amortizacaoService.processarAmortizacaoMensal(a!.id, ano, mes, c.ctx('financeiro')));
      criadas++;
    }
  }
  log(criadas ? `${criadas} amortizações mensais.` : 'amortizações já semeadas.');
}

// ─── Documentos (activos e fornecedores) ─────────────────────────────────────

/** PDF de uma página, só texto (Helvetica) — o bastante para o download abrir um documento. */
function pdfSimples(linhas: string[]): Uint8Array {
  const esc = (s: string) => s.replace(/[\\()]/g, (m) => `\\${m}`).replace(/[^\x20-\x7e]/g, (ch) => {
    const mapa: Record<string, string> = { 'á': 'a', 'à': 'a', 'â': 'a', 'ã': 'a', 'ç': 'c', 'é': 'e', 'ê': 'e', 'í': 'i', 'ó': 'o', 'ô': 'o', 'õ': 'o', 'ú': 'u', 'º': 'o', 'ª': 'a', '—': '-', 'É': 'E', 'Á': 'A', 'Ó': 'O' };
    return mapa[ch] ?? '?';
  });
  const texto = linhas.map((l, i) => `BT /F1 ${i === 0 ? 16 : 11} Tf 60 ${780 - i * 22} Td (${esc(l)}) Tj ET`).join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(texto, 'latin1')} >>\nstream\n${texto}\nendstream`,
  ];
  let corpo = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(corpo, 'latin1'));
    corpo += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(corpo, 'latin1');
  corpo += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  corpo += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(corpo, 'latin1'));
}

/** Grava o PDF no storage configurado (local ou S3) e devolve os metadados do documento. */
async function guardarPdf(tenantId: string, recurso: RecursoDocumento, recursoId: string, nome: string, linhas: string[]) {
  const key = derivarKey({ tenantId, recurso, recursoId, nome });
  const bytes = pdfSimples(linhas);
  await getObjectStorage().put(key, bytes, 'application/pdf');
  return { url: keyParaUrlRef(key), storageKey: key, contentType: 'application/pdf', tamanhoBytes: bytes.byteLength };
}

async function seedDocumentos(c: Contexto) {
  const ativo = await ativosDemo(c);
  const fornecedores = await c.prisma.fornecedor.findMany({
    where: { tenantId: c.tenantId, codigo: { in: ['FOR-0001', 'FOR-0002', 'FOR-0005'] } },
    select: { id: true, codigo: true, nome: true, nuit: true },
  });
  const jaAtivos = await c.prisma.documentoAtivo.count({ where: { tenantId: c.tenantId } });
  const jaFornecedores = await c.prisma.documentoFornecedor.count({ where: { tenantId: c.tenantId } });
  if (jaAtivos > 0 && jaFornecedores > 0) return log('documentos já semeados.');

  try {
    if (jaAtivos === 0) {
      const docs: Array<[string, string, 'MANUAL' | 'CERTIFICADO' | 'GARANTIA' | 'NOTA_FISCAL' | 'OUTRO', string[]]> = [
        ['PC-001', 'Factura de aquisição — Dell OptiPlex 3090.pdf', 'NOTA_FISCAL', ['Factura FT 2023/0112', 'Computador Dell OptiPlex 3090', 'Valor: 45 000,00 MT']],
        ['PORT-001', 'Certificado de garantia — ThinkPad E15.pdf', 'GARANTIA', ['Certificado de garantia', 'Lenovo ThinkPad E15 — n.o de serie TP-E15-67890', 'Garantia de 36 meses']],
        ['VEI-001', 'Apólice de seguro — Toyota Hilux.pdf', 'CERTIFICADO', ['Apolice de seguro automovel', 'Toyota Hilux 2.4 4x4 — TH2022-ABC123', 'Cobertura contra todos os riscos']],
        ['VEI-001', 'Livrete — Toyota Hilux.pdf', 'OUTRO', ['Livrete da viatura', 'Toyota Hilux 2.4 4x4', 'Registo de propriedade da Empresa Demo, Lda']],
        ['IMP-001', 'Manual do utilizador — HP LaserJet Pro M428.pdf', 'MANUAL', ['Manual do utilizador', 'HP LaserJet Pro MFP M428fdw', 'Instalacao, utilizacao e manutencao']],
      ];
      let n = 0;
      for (const [codigo, nome, tipo, linhas] of docs) {
        const a = ativo(codigo);
        if (!a) continue;
        const meta = await guardarPdf(c.tenantId, 'ativo', a.id, nome, linhas);
        const dados = DocumentoAtivoCreateSchema.parse({ ativoId: a.id, nome, tipo, dataUpload: haDias(30 + n * 7), ...meta });
        await c.correr('gestor', () => ativosService.adicionarDocumento(dados, c.ctx('gestor')));
        n++;
      }
      log(`${n} documentos de activos.`);
    }
    if (jaFornecedores === 0) {
      const docs: Array<[string, 'CONTRATO' | 'NUIT' | 'CERTIFICACAO' | 'OUTRO', string, number | null, string]> = [
        ['FOR-0001', 'CONTRATO', 'Contrato de fornecimento de cereais 2026', 300, 'Fornecimento anual de arroz e farinha a preço fixo.'],
        ['FOR-0001', 'NUIT', 'Certidão de NUIT', null, 'Emitida pela Autoridade Tributária.'],
        ['FOR-0002', 'CERTIFICACAO', 'Certificado de segurança alimentar (HACCP)', 25, 'Renovação pedida ao fornecedor.'],
        ['FOR-0005', 'CONTRATO', 'Acordo de condições comerciais', 180, 'Pagamento a 30 dias após recepção.'],
        ['FOR-0005', 'OUTRO', 'Alvará comercial', 400, 'Cópia certificada.'],
      ];
      let n = 0;
      for (const [codigo, tipo, nome, validadeDias, observacoes] of docs) {
        const f = fornecedores.find((x) => x.codigo === codigo);
        if (!f) continue;
        const meta = await guardarPdf(c.tenantId, 'fornecedor', f.id, `${nome}.pdf`, [nome, f.nome, `NUIT ${f.nuit ?? '-'}`]);
        const dados = CreateDocumentoFornecedorSchema.parse({
          fornecedorId: f.id, tipo, nome, observacoes,
          ...(validadeDias ? { dataValidade: daquiA(validadeDias) } : {}),
          ...meta,
        });
        await c.correr('gestor', () => fornecedorService.adicionarDocumento(dados, c.ctx('gestor')));
        n++;
      }
      log(`${n} documentos de fornecedores.`);
    }
  } catch (e) {
    // Storage em baixo (S3/MinIO sem rede): o resto do seed não depende disto.
    console.warn('[seed:demo-inventario-extra] documentos ignorados — storage indisponível:', (e as Error).message?.slice(0, 120));
  }
}

// ─── Produção: linha de cabazes ──────────────────────────────────────────────

/** Componentes de um cabaz de Natal: [sku, quantidade por cabaz, perda prevista]. */
const BOM_CABAZ: ReadonlyArray<readonly [string, number, number]> = [
  ['ALI-010', 1, 0],
  ['ALI-006', 0.25, 0.02],
  ['ALI-009', 0.25, 0],
  ['ALI-008', 0.125, 0],
  ['ALI-007', 0.2, 0],
];
/** Ordens: quantidade, prioridade, estado final, dias até ao início previsto (negativo = passado). */
const ORDENS: ReadonlyArray<{ quantidade: number; prioridade: 'MEDIA' | 'ALTA' | 'URGENTE'; estado: 'CONCLUIDA' | 'EM_PRODUCAO' | 'LIBERADA' | 'PLANEADA'; inicio: number; lote: string }> = [
  { quantidade: 24, prioridade: 'ALTA', estado: 'CONCLUIDA', inicio: -12, lote: 'CAB-L01' },
  { quantidade: 16, prioridade: 'URGENTE', estado: 'EM_PRODUCAO', inicio: -3, lote: 'CAB-L02' },
  { quantidade: 12, prioridade: 'MEDIA', estado: 'LIBERADA', inicio: 2, lote: 'CAB-L03' },
  { quantidade: 30, prioridade: 'MEDIA', estado: 'PLANEADA', inicio: 9, lote: 'CAB-L04' },
];
const FITA = 'CON-002';
const FITA_POR_ORDEM = 2;

async function seedProducao(c: Contexto) {
  if (await c.prisma.estruturaProduto.findFirst({ where: { tenantId: c.tenantId, codigo: 'BOM-CAB-001' }, select: { id: true } })) {
    return log('linha de cabazes já semeada.');
  }
  const skus = [...BOM_CABAZ.map(([s]) => s), FITA];
  const produtos = await c.prisma.produto.findMany({
    where: { tenantId: c.tenantId, sku: { in: skus }, deletedAt: null },
    select: { id: true, sku: true, nome: true, unidadeMedida: true, precoCompra: true },
  });
  const prod = (sku: string) => produtos.find((p) => p.sku === sku);
  if (skus.some((s) => !prod(s))) return log('catálogo do funil em falta — produção ignorada.');
  const armazem = c.loc('LOC-001');
  const mp = c.loc('MP');

  // As ordens são dimensionadas pelo stock livre do armazém principal (o seed do funil gera-o
  // ao acaso): nunca se leva mais de 40 % do livre de cada matéria-prima — o POS e os E2E
  // continuam a vender do armazém.
  const saldos = await c.prisma.saldoStock.findMany({
    where: { tenantId: c.tenantId, localizacaoId: armazem, produtoId: { in: produtos.map((p) => p.id) } },
    select: { produtoId: true, saldo: true, saldoReservado: true },
  });
  const livre = (sku: string) => {
    const s = saldos.find((x) => x.produtoId === prod(sku)!.id);
    return s ? Number(s.saldo) - Number(s.saldoReservado) : 0;
  };
  const pedidos = ORDENS.filter((o) => o.estado !== 'PLANEADA').reduce((s, o) => s + o.quantidade, 0);
  const possiveis = Math.min(...BOM_CABAZ.map(([sku, q, perda]) => Math.floor((livre(sku) * 0.4) / (q * (1 + perda) * 1.1))));
  const escala = Math.min(1, possiveis / pedidos);
  const ordens = ORDENS.map((o) => ({ ...o, quantidade: o.estado === 'PLANEADA' ? o.quantidade : Math.floor(o.quantidade * escala) }));
  if (ordens.some((o) => o.quantidade < 1) || livre(FITA) * 0.4 < FITA_POR_ORDEM * 2 + 2) {
    return log('stock livre do armazém principal insuficiente para a linha de cabazes — produção ignorada.');
  }
  // Matérias-primas a transferir para o armazém MP: o que as ordens libertadas consomem, com folga.
  const cabazes = ordens.filter((o) => o.estado !== 'PLANEADA').reduce((s, o) => s + o.quantidade, 0);
  const necessidade = new Map<string, number>(
    BOM_CABAZ.map(([sku, q, perda]) => [sku, Math.ceil(cabazes * q * (1 + perda) * 1.1)]),
  );
  necessidade.set(FITA, FITA_POR_ORDEM * 2 + 2);

  const admin = c.ctx('admin');
  const gestor = c.ctx('gestor');
  const colaborador = await c.prisma.colaborador.findFirst({ where: { tenantId: c.tenantId }, orderBy: { createdAt: 'asc' }, select: { id: true } });

  // Produto acabado, centro, BOM e roteiro.
  const cabaz = await c.correr('admin', async () => {
    const categoria = await c.prisma.categoriaProduto.findFirst({ where: { tenantId: c.tenantId, nome: 'Alimentar' }, select: { id: true } });
    if (!categoria) throw new Error('[seed:demo-inventario-extra] categoria Alimentar em falta');
    const existente = await c.prisma.produto.findFirst({ where: { tenantId: c.tenantId, sku: 'CAB-001' }, select: { id: true, sku: true, nome: true, unidadeMedida: true } });
    if (existente) return existente;
    return criarProduto(ProdutoCreateSchema.parse({
      sku: 'CAB-001', nome: 'Cabaz de Natal Empresarial', categoriaId: categoria.id, unidadeMedida: 'UN',
      descricao: 'Chá, massa, leite, atum e sal — montado na linha de cabazes do armazém.',
      precoCompra: 1150, precoVenda: 1690, taxaIva: 0.16, stockMinimo: 0,
    }), admin);
  });
  const centro = await c.correr('gestor', () => CentroTrabalhoService.criar(CreateCentroTrabalhoSchema.parse({
    codigo: 'CT-CABAZ', nome: 'Linha de montagem de cabazes', tipo: 'CELULA',
    descricao: 'Bancada de separação e embalagem no armazém de matérias-primas.', capacidadeHorasDia: 8, custoHora: 350,
  }), gestor));
  const bom = await c.correr('gestor', () => EstruturaProdutoService.criar(CreateEstruturaProdutoSchema.parse({
    produtoId: cabaz.id, codigo: 'BOM-CAB-001', nome: 'Cabaz de Natal Empresarial', versao: '1.0', status: 'ATIVO',
    categoria: 'PRODUTO_ACABADO', unidadeProducao: 'UN', tempoProducao: 12, nivelComplexidade: 'BAIXO',
    responsavelId: c.user('gestor').id,
    componentes: BOM_CABAZ.map(([sku, quantidade, perdaPrevista]) => {
      const p = prod(sku)!;
      return {
        componenteProdutoId: p.id, codigoComponente: p.sku, nomeComponente: p.nome, categoria: 'MATERIA_PRIMA',
        quantidade, unidadeMedida: p.unidadeMedida, custoUnitario: Number(p.precoCompra), perdaPrevista, tempoLead: 3,
      };
    }),
  }), gestor));
  const roteiro = await c.correr('gestor', () => RoteiroService.criar(CreateRoteiroSchema.parse({
    codigo: 'ROT-CAB-001', nome: 'Montagem do cabaz de Natal', estruturaProdutoId: bom.id, versao: '1.0', status: 'ATIVO',
    responsavelId: c.user('gestor').id,
    operacoes: [
      { sequencia: 1, nome: 'Separação dos géneros', centroTrabalhoId: centro.id, tempoPreparacao: 10, tempoOperacao: 4, tempoLimpeza: 0, custoHora: 350, eficienciaEsperada: 0.9 },
      { sequencia: 2, nome: 'Montagem e embalagem', centroTrabalhoId: centro.id, tempoPreparacao: 5, tempoOperacao: 6, tempoLimpeza: 5, custoHora: 350, eficienciaEsperada: 0.85, ferramentasNecessarias: ['fita adesiva', 'balança'] },
    ],
  }), gestor));

  // Abastecimento do armazém MP, pelo contrato de transferência.
  for (const [sku, quantidade] of necessidade) {
    await c.correr('operador', () => registarTransferencia({
      produtoId: prod(sku)!.id, localizacaoOrigemId: armazem, localizacaoDestinoId: mp, quantidade,
      motivo: 'Abastecimento da linha de cabazes de Natal',
    }, c.ctx('operador')));
  }

  const stock = { reservarStock, confirmarConsumoStock, libertarStock, entradaStock };
  const custoCabaz = BOM_CABAZ.reduce((s, [sku, q]) => s + q * Number(prod(sku)!.precoCompra), 0);
  for (const o of ordens) {
    const ordem = await c.correr('gestor', () => OrdemProducaoService.criarEmTransaccao(CreateOrdemProducaoSchema.parse({
      produtoId: cabaz.id, codigoProduto: cabaz.sku, nomeProduto: cabaz.nome, quantidade: o.quantidade, unidadeMedida: 'UN',
      prioridade: o.prioridade, roteiroId: roteiro.id, lote: o.lote, responsavelId: colaborador?.id,
      dataPrevisaoInicio: o.inicio < 0 ? haDias(-o.inicio) : daquiA(o.inicio),
      dataPrevisaoFim: o.inicio + 3 < 0 ? haDias(-(o.inicio + 3)) : daquiA(o.inicio + 3),
      custoEstimado: Math.round(o.quantidade * custoCabaz * 100) / 100,
      observacoes: 'Cabazes para os clientes empresariais da campanha de fim de ano.',
    }), gestor));
    if (o.estado === 'PLANEADA') continue;
    await c.correr('gestor', () => OrdemProducaoService.transitarStatusEmTransaccao(ordem.id, 'LIBERADA', stock, gestor));
    if (o.estado === 'LIBERADA') continue;
    await c.correr('gestor', () => OrdemProducaoService.transitarStatusEmTransaccao(ordem.id, 'EM_PRODUCAO', stock, gestor));
    // Consumo real fora da BOM: a fita das caixas (baixa directa do armazém MP).
    const fita = prod(FITA)!;
    await c.correr('operador', () => OrdemProducaoService.registarConsumoEmTransaccao({
      ordemProducaoId: ordem.id, produtoId: fita.id, codigoProduto: fita.sku, nomeProduto: fita.nome,
      quantidadePrevista: FITA_POR_ORDEM, quantidadeReal: FITA_POR_ORDEM, unidadeMedida: fita.unidadeMedida,
      custoUnitario: Number(fita.precoCompra),
    }, { baixarStock }, c.ctx('operador')));
    if (o.estado === 'EM_PRODUCAO') continue;
    await c.correr('gestor', () => OrdemProducaoService.avaliarQualidadeEmTransaccao(ordem.id, {
      aprovada: true, observacoes: 'Amostra de 3 cabazes conferida: peso, validade e selagem conformes.',
    }, gestor));
    await c.correr('gestor', () => OrdemProducaoService.transitarStatusEmTransaccao(ordem.id, 'CONCLUIDA', stock, gestor));
  }
  log(`linha de cabazes: BOM, roteiro e ${ordens.length} ordens de produção (${cabazes} cabazes libertados).`);
}

// ─── Contagens de stock ──────────────────────────────────────────────────────

async function seedContagensStock(c: Contexto) {
  const comItens = await c.prisma.itemContagemStock.count({ where: { tenantId: c.tenantId } });
  if (comItens > 0) return log('contagens de stock já semeadas.');
  const papelaria = await c.prisma.categoriaProduto.findFirst({ where: { tenantId: c.tenantId, nome: 'Papelaria' }, select: { id: true } });
  const operador = c.ctx('operador');
  const admin = c.ctx('admin');

  // 1. Papelaria do armazém principal — contada, um item justificado, dois ajustados, concluída.
  if (papelaria) {
    const cnt = await c.correr('operador', () => abrirContagem({
      localizacaoId: c.loc('LOC-001'), categoriaId: papelaria.id, cega: false, responsavelId: c.user('operador').id,
      observacoes: 'Contagem cíclica mensal da papelaria.',
    }, operador));
    const itens = await c.prisma.itemContagemStock.findMany({
      where: { tenantId: c.tenantId, contagemId: cnt.id },
      select: { id: true, saldoSistema: true, produtoId: true },
    });
    const skus = new Map(
      (await c.prisma.produto.findMany({ where: { tenantId: c.tenantId, id: { in: itens.map((i) => i.produtoId) } }, select: { id: true, sku: true } }))
        .map((p) => [p.id, p.sku]),
    );
    // PAP-004 (Agrafador) fica como está: os E2E do POS vendem-no a cada corrida.
    const desvio: Record<string, number> = { 'PAP-001': -2, 'PAP-002': -1, 'PAP-005': 1 };
    for (const it of itens) {
      const sku = skus.get(it.produtoId) ?? '';
      const saldo = Number(it.saldoSistema);
      const contada = Math.max(0, saldo + (desvio[sku] ?? 0));
      await c.correr('operador', () => registarContagemItem({ contagemId: cnt.id, itemId: it.id, quantidadeContada: String(contada) }, operador));
      if (sku === 'PAP-001' && contada !== saldo) {
        await c.correr('operador', () => justificarItemContagem({
          contagemId: cnt.id, itemId: it.id,
          justificativa: 'Dois packs abertos e entregues à administração para uso interno, sem requisição.',
        }, operador));
      }
    }
    await c.correr('admin', () => reconciliarContagem(cnt.id, { podeAprovarDiscrepancia: true }, admin));
    await c.correr('admin', () => concluirContagem(cnt.id, 'Diferenças ajustadas; requisição interna da papelaria pedida à administração.', admin));
  }

  // 2. Armazém de matérias-primas — em contagem, metade dos itens já contados.
  const mp = c.loc('MP');
  const temStockMp = await c.prisma.saldoStock.count({ where: { tenantId: c.tenantId, localizacaoId: mp } });
  if (temStockMp > 0) {
    const cnt = await c.correr('operador', () => abrirContagem({
      localizacaoId: mp, cega: true, responsavelId: c.user('operador').id,
      observacoes: 'Contagem cega do armazém de matérias-primas a meio da campanha de cabazes.',
    }, operador));
    const itens = await c.prisma.itemContagemStock.findMany({
      where: { tenantId: c.tenantId, contagemId: cnt.id }, select: { id: true, saldoSistema: true }, orderBy: { id: 'asc' },
    });
    for (const it of itens.slice(0, Math.ceil(itens.length / 2))) {
      await c.correr('operador', () => registarContagemItem({ contagemId: cnt.id, itemId: it.id, quantidadeContada: String(Number(it.saldoSistema)) }, operador));
    }
  }
  log('contagens de stock: papelaria (concluída) e matérias-primas (em contagem).');
}

// ─── Qualidade de projecto ───────────────────────────────────────────────────

async function seedQualidadeProjecto(c: Contexto) {
  if ((await c.prisma.registoQualidade.count({ where: { tenantId: c.tenantId } })) > 0) return log('registos de qualidade já semeados.');
  const projeto = await c.prisma.projeto.findFirst({ where: { tenantId: c.tenantId, codigo: 'PRJ-2025-001' }, select: { id: true } });
  if (!projeto) return log('projecto PRJ-2025-001 em falta — qualidade ignorada.');
  const gestor = c.ctx('gestor');
  const registos: Array<{ tipo: 'NAO_CONFORMIDADE' | 'INSPECAO' | 'AUDITORIA' | 'REVISAO'; descricao: string; acaoCorretiva?: string; estados: string[] }> = [
    { tipo: 'INSPECAO', descricao: 'Inspecção à migração dos dados de clientes: 12 registos com NUIT inválido.', acaoCorretiva: 'Corrigir na origem e repetir a importação do lote.', estados: ['EM_ANALISE', 'RESOLVIDA', 'FECHADA'] },
    { tipo: 'NAO_CONFORMIDADE', descricao: 'Relatório de vendas por vendedor não bate com o fecho de caixa do dia.', acaoCorretiva: 'Rever a regra de arredondamento das vendas a crédito.', estados: ['EM_ANALISE', 'RESOLVIDA'] },
    { tipo: 'REVISAO', descricao: 'Revisão do desenho do módulo de compras com a direcção financeira.', estados: ['EM_ANALISE'] },
    { tipo: 'AUDITORIA', descricao: 'Auditoria interna aos acessos: utilizadores de teste ainda activos no ambiente de produção.', acaoCorretiva: 'Desactivar as contas e rever o procedimento de saída.', estados: [] },
  ];
  for (const r of registos) {
    const { id } = await c.correr('gestor', () => QualidadeService.criar({
      projetoId: projeto.id, tipo: r.tipo, descricao: r.descricao, acaoCorretiva: r.acaoCorretiva, responsavelId: c.user('gestor').id,
    }, gestor));
    for (const estado of r.estados) await c.correr('gestor', () => QualidadeService.transitarStatus(id, estado, gestor));
  }
  log(`${registos.length} registos de qualidade do projecto PRJ-2025-001.`);
}

// ─── Recepção de compra ──────────────────────────────────────────────────────

async function seedRecepcao(c: Contexto) {
  const pedido = await c.prisma.pedidoCompra.findFirst({
    // O pedido EM_TRANSITO do `demo-compras.ts` (pela morada de entrega dele, não um de um E2E).
    where: { tenantId: c.tenantId, status: 'EM_TRANSITO', enderecoEntrega: { startsWith: 'Armazém principal' } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, numero: true, itens: { select: { id: true, quantidade: true } } },
  });
  if (!pedido) return log('nenhum pedido de compra EM_TRANSITO do demo — recepção ignorada.');
  if ((await c.prisma.recebimentoCompra.count({ where: { tenantId: c.tenantId, pedidoCompraId: pedido.id } })) > 0) {
    return log('recepção já semeada.');
  }
  // Primeira entrega recusada à porta (aceite 0): sem entrada de stock, sem conta a pagar e sem
  // lançamento — ver o cabeçalho. O pedido continua EM_TRANSITO à espera da substituição.
  const dados = CreateRecebimentoCompraSchema.parse({
    pedidoCompraId: pedido.id, data: haDias(2), numeroDocumento: 'GR 2026/1187',
    observacoes: 'Primeira entrega recusada à porta; o fornecedor substitui o lote na próxima semana.',
    itens: pedido.itens.map((i) => {
      const q = Math.max(1, Math.round(Number(i.quantidade) / 3));
      return {
        itemPedidoCompraId: i.id, localizacaoDestinoId: c.loc('LOC-001'),
        quantidadeRecebida: q, quantidadeAceita: 0, quantidadeRejeitada: q,
        motivoRejeicao: 'Sacos com humidade e sinais de bolor — devolvidos ao transportador.',
      };
    }),
  });
  await c.correr('operador', () => comprasService.registarRecebimento(dados, c.ctx('operador')));
  log(`recepção do pedido ${pedido.numero}: entrega rejeitada (com divergência).`);
}
