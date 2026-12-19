/**
 * Isolamento multi-tenant — a extensão REAL (#719, spec 17)
 *
 * Exercita o `prisma` estendido de `@/server/db/client` dentro de `runWithTenantContext`,
 * contra o Postgres efémero do Testcontainers, com DOIS tenants com dados. O ficheiro
 * anterior testava um `WHERE` escrito à mão num `PrismaClient` cru e afirmava
 * `count >= 0`: passava com a extensão apagada.
 *
 * O que fica trancado (contrato de `src/server/db/tenant-extension.ts`):
 *   1. Operação × modelo — `findMany`, `findFirst`, `findFirstOrThrow`, `count`, `aggregate`,
 *      `groupBy`, `updateMany`, `deleteMany` só vêem o tenant do contexto (o `tenantId` do
 *      chamador é SUBSTITUÍDO); `create`, `createMany`, `createManyAndReturn` gravam no tenant
 *      do contexto (idem). Num modelo com `deletedAt` as leituras/escritas em lote excluem as
 *      linhas apagadas — e o filtro do chamador sobre `deletedAt` também é substituído.
 *      Modelos: `CategoriaServico` (sem soft delete) e `CategoriaProduto` (com soft delete).
 *   2. Sem contexto, qualquer operação sobre um modelo multi-tenant lança
 *      `AppError('SEM_CONTEXTO_TENANT', 500)` — incluindo as que não injectam.
 *   3. Operações que DELIBERADAMENTE não injectam: `findUnique`, `findUniqueOrThrow`, `update`,
 *      `delete`, `upsert`. Chegam a linhas de outro tenant e a linhas apagadas — os serviços
 *      filtram por `tenantId` à mão (CLAUDE.md «Multi-tenancy»). Estes testes afirmam que NÃO
 *      injectam: se a extensão passar a injectar, o teste fica vermelho e a mudança é consciente.
 *   4. Excepções (`TENANT_MODEL_EXCECOES`: `EventoWebhookStripe`, `ChaveIdempotencia`) — têm
 *      `tenantId` mas não são isoladas: funcionam sem contexto e vêem todos os tenants.
 *   5. Lista aprovada — os modelos com `tenantId`/`deletedAt` derivados do `Prisma.dmmf` têm de
 *      bater com a lista escrita aqui. Modelo novo ⇒ vermelho até alguém o aprovar.
 *
 * Nada aqui escreve na base local: as escritas vão ao container (guarda no `beforeAll`).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Prisma } from '@prisma/client';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

// ---------------------------------------------------------------------------
// Lista aprovada (5). Alterar estas listas é aprovar o isolamento de um modelo.
// ---------------------------------------------------------------------------
const MODELOS_TENANT_APROVADOS = [
  'Abastecimento', 'AgendamentoServico', 'AmortizacaoCalculo', 'AnexoTarefa', 'AplicacaoResultado',
  'AprovacaoCompra', 'AprovadorNivel', 'ApuramentoIva', 'Assinatura', 'Atividade', 'AtividadeTicket',
  'Ativo', 'AuditLog', 'Ausencia', 'Avaliacao', 'AvaliacaoFornecedor', 'AvaliacaoServico',
  'BaseConhecimento', 'Beneficio', 'BeneficioColaborador', 'Candidato', 'Candidatura', 'Cargo',
  'CategoriaAtivo', 'CategoriaOrcamento', 'CategoriaProduto', 'CategoriaServico', 'CategoriaTicket',
  'CentroCusto', 'CentroTrabalho', 'Checklist', 'Cliente', 'Colaborador', 'ComentarioTarefa',
  'Comissao', 'ComponenteBOM', 'CompromissoTesouraria', 'ComunicacaoProjeto', 'ConfiguracaoFiscal',
  'ConfiguracaoProjeto', 'ConfiguracaoWorkflow', 'ConsumoProducao', 'ContaBancaria',
  'ContaMeioPagamentoPOS', 'ContaNaturezaNotaDebito', 'ContaPGC', 'ContaVendasCategoria', 'ContaPagar', 'ContactoCliente',
  'ContactoFornecedor', 'ContagemInventario', 'ContagemStock', 'ContratoServico',
  'CorrespondenciaBancaria', 'Cotacao', 'CotacaoComercial', 'CotacaoFornecedor', 'CriterioAvaliacao',
  'Departamento', 'Devolucao', 'Diario', 'DisponibilidadeMotorista', 'DocumentoAtivo',
  'DocumentoColaborador', 'DocumentoFornecedor', 'DocumentoMotorista', 'DocumentoViatura',
  'EncerramentoExercicio', 'Encomenda', 'EnderecoCliente', 'EnderecoFornecedor', 'Entrega',
  'Entrevista', 'Equipa', 'EquipeSuporte', 'EscalaoIRPS', 'EstruturaProduto', 'EventoAtividade',
  'ExercicioContabil', 'ExperienciaProfissional', 'Fatura', 'FechoPeriodo', 'Ferias', 'FolhaPagamento', 'Formacao',
  'FormacaoAcademica', 'Fornecedor', 'HistoricoCandidatura', 'HistoricoEstadoVenda',
  'HistoricoTransacao', 'ImportacaoExtracto', 'IntegracaoSessaoPOS', 'InventarioFisico', 'ItemChecklist',
  'ItemContagemStock', 'ItemCotacao', 'ItemDevolucao', 'ItemEncomenda', 'ItemEntrega',
  'ItemOrcamento', 'ItemPedidoCompra', 'ItemRecebimento', 'ItemRequisicao', 'ItemVenda', 'Lancamento',
  'LinhaApuramentoIva', 'LinhaCorrespondenciaBanco', 'LinhaCorrespondenciaContabilidade',
  'LinhaCotacaoComercial', 'LinhaFatura', 'LinhaNotaCredito', 'LinhaNotaDebito', 'LinhaPayroll',
  'LinhaProforma', 'LinhaRegularizacaoInventario', 'Localizacao', 'ManutencaoAtivo',
  'ManutencaoViatura', 'MapeamentoContaFluxo', 'Marco', 'MembroEquipa', 'MembroEquipeInventario',
  'MembroEquipeSuporte', 'ModuloTenant', 'Motorista', 'MovimentacaoAtivo', 'MovimentoBancario',
  'MovimentoCaixa', 'MovimentoContabilistico', 'MovimentoStock', 'NivelAprovacao', 'NotaCredito',
  'NotaDebito', 'Notificacao', 'OperacaoOrdem', 'OperacaoRoteiro', 'OrcamentoProjeto',
  'OrdemProducao', 'Pagamento', 'PagamentoVenda', 'ParticipanteFormacao', 'PartidaLancamento', 'PartidaVendaPOSDiferida',
  'Payroll', 'PecaManutencao', 'PedidoCompra', 'PeriodoContabil', 'PeriodoReconciliacao',
  'PontoEntrega', 'PreferenciaNotificacao', 'Produto', 'Proforma', 'Projeto', 'ProjetoEquipa',
  'ReaberturaExercicio', 'ReaberturaPeriodo', 'RecebimentoCompra', 'RegistoAssiduidade',
  'RegistoQualidade', 'RegraComissao', 'RegraSugestaoLancamento', 'RegularizacaoInventario',
  'RequisicaoCompra', 'ReservaStock', 'RespostaItemCotacao', 'RiscoProjeto', 'Role', 'Rota',
  'Roteiro', 'RubricaFluxoCaixa', 'SaldoStock', 'SegmentacaoCliente', 'SerieDocumento', 'Servico',
  'SessaoCaixa', 'SessaoPOS', 'SolicitacaoFerias', 'TabelaINSS', 'TarefaProjeto', 'TecnicoServico',
  'TerminalPOS', 'Ticket', 'Timesheet', 'Troca', 'User', 'Vaga', 'VarianteProduto', 'Venda',
  'Vendedor', 'VersaoMapeamentoFluxo', 'Viatura',
];

/** Têm `tenantId` e NÃO são isoladas (livros de plataforma, spec 19). */
const EXCECOES_APROVADAS = ['ChaveIdempotencia', 'EventoWebhookStripe'];

const SOFT_DELETE_APROVADOS = [
  'Ativo', 'CategoriaAtivo', 'CategoriaProduto', 'Cliente', 'Colaborador', 'CompromissoTesouraria',
  // #750 (ADR-0017 §3): o documento removido sai das listas; a linha fica com a chave do objecto.
  'ComunicacaoProjeto', 'DocumentoColaborador', 'Encomenda', 'Fornecedor', 'Localizacao', 'Produto',
  'RubricaFluxoCaixa', 'User', 'Vendedor',
];

/** Têm `deletedAt` sem `tenantId`: a extensão NÃO lhes aplica o filtro de soft delete. */
const SOFT_DELETE_FORA_DA_EXTENSAO_APROVADOS = ['Tenant'];

const ordenado = (xs: Iterable<string>) => [...xs].sort();
const temCampo = (m: { fields: readonly { name: string }[] }, campo: string) =>
  m.fields.some((f) => f.name === campo);

describe('Lista aprovada de modelos multi-tenant (dmmf)', () => {
  let ext: typeof import('@/server/db/tenant-extension');
  beforeAll(async () => {
    ext = await import('@/server/db/tenant-extension');
  });

  const modelos = Prisma.dmmf.datamodel.models;

  it('os modelos com `tenantId` no schema são exactamente os aprovados (isolados + excepções)', () => {
    const doSchema = ordenado(modelos.filter((m) => temCampo(m, 'tenantId')).map((m) => m.name));
    expect(doSchema).toEqual(ordenado([...MODELOS_TENANT_APROVADOS, ...EXCECOES_APROVADAS]));
  });

  it('TENANT_MODELS da extensão é exactamente a lista aprovada (sem as excepções)', () => {
    expect(ordenado(ext.TENANT_MODELS)).toEqual(ordenado(MODELOS_TENANT_APROVADOS));
    for (const excecao of EXCECOES_APROVADAS) expect(ext.TENANT_MODELS.has(excecao)).toBe(false);
  });

  it('SOFT_DELETE_MODELS da extensão é exactamente a lista aprovada e bate com o schema', () => {
    const doSchema = ordenado(
      modelos.filter((m) => temCampo(m, 'tenantId') && temCampo(m, 'deletedAt')).map((m) => m.name),
    );
    expect(doSchema).toEqual(ordenado(SOFT_DELETE_APROVADOS));
    expect(ordenado(ext.SOFT_DELETE_MODELS)).toEqual(ordenado(SOFT_DELETE_APROVADOS));
  });

  it('modelos com `deletedAt` mas sem `tenantId` (fora do filtro da extensão) são os aprovados', () => {
    const doSchema = ordenado(
      modelos.filter((m) => !temCampo(m, 'tenantId') && temCampo(m, 'deletedAt')).map((m) => m.name),
    );
    expect(doSchema).toEqual(ordenado(SOFT_DELETE_FORA_DA_EXTENSAO_APROVADOS));
  });
});

// ---------------------------------------------------------------------------
// Comportamento contra a base efémera (1–4)
// ---------------------------------------------------------------------------

type Modelo = { nome: 'CategoriaServico' | 'CategoriaProduto'; delegate: string; softDelete: boolean };
const MODELOS: Modelo[] = [
  { nome: 'CategoriaServico', delegate: 'categoriaServico', softDelete: false },
  { nome: 'CategoriaProduto', delegate: 'categoriaProduto', softDelete: true },
];

describe.skipIf(skip)('Extensão de tenant real — DB efémera (Testcontainers)', () => {
  let prisma: any;
  let base: any;
  let runWithTenantContext: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];

  const sufixo = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const A = `tenant-iso-a-${sufixo}`;
  const B = `tenant-iso-b-${sufixo}`;
  const NUIT_BASE = 500_000_000 + Math.floor(Math.random() * 400_000_000);

  const emA = (fn: () => Promise<any>): Promise<any> => runWithTenantContext({ tenantId: A, userId: `u-${A}` }, fn);

  /** Linhas semeadas pelo `prismaBase` (sem extensão), por modelo e tenant. */
  const seed: Record<string, { visiveisA: string[]; apagadaA?: string; visiveisB: string[]; apagadaB?: string }> = {};

  const d = (m: Modelo) => prisma[m.delegate];
  const db = (m: Modelo) => base[m.delegate];
  const BASE = { nome: { startsWith: 'base-' } };

  async function semear(m: Modelo, tenantId: string, n: number) {
    const ids: string[] = [];
    for (let i = 1; i <= n; i++) {
      const r = await db(m).create({ data: { tenantId, nome: `base-${i}`, ...(m.nome === 'CategoriaServico' ? { ordem: i } : {}) } });
      ids.push(r.id);
    }
    let apagada: string | undefined;
    if (m.softDelete) {
      const r = await db(m).create({ data: { tenantId, nome: 'base-apagada', deletedAt: new Date() } });
      apagada = r.id;
    }
    return { ids, apagada };
  }

  async function erroDe(fn: () => Promise<unknown>): Promise<any> {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    return undefined;
  }

  beforeAll(async () => {
    // Guarda: só escrevemos no container. O `client.ts` lê DATABASE_URL ao ser importado.
    expect(process.env.DATABASE_URL, 'DATABASE_URL tem de ser a do container').toBe(process.env.INTEGRATION_DB_URL);
    ({ prisma, prismaBase: base } = await import('@/server/db/client'));
    ({ runWithTenantContext } = await import('@/server/db/tenant-extension'));

    await base.tenant.create({ data: { id: A, nome: 'Isolamento A', slug: `iso-a-${sufixo}`, nuit: await nuitUnico(base) } });
    await base.tenant.create({ data: { id: B, nome: 'Isolamento B', slug: `iso-b-${sufixo}`, nuit: await nuitUnico(base) } });

    for (const m of MODELOS) {
      const a = await semear(m, A, 2);
      const b = await semear(m, B, 3);
      seed[m.nome] = { visiveisA: a.ids, apagadaA: a.apagada, visiveisB: b.ids, apagadaB: b.apagada };
    }
  });

  afterAll(async () => {
    if (!base) return;
    for (const m of MODELOS) await db(m).deleteMany({ where: { tenantId: { in: [A, B] } } });
    await base.chaveIdempotencia.deleteMany({ where: { chave: { startsWith: `iso-${sufixo}` } } });
    await base.tenant.deleteMany({ where: { id: { in: [A, B] } } });
  });

  // -------------------------------------------------------------------------
  // 1. Operação × modelo — leituras
  // -------------------------------------------------------------------------
  describe.each(MODELOS)('leituras injectadas — $nome (softDelete=$softDelete)', (m) => {
    it('findMany: só as linhas do tenant do contexto (e não apagadas)', async () => {
      const r = await emA(() => d(m).findMany({ where: BASE }));
      expect(ordenado(r.map((x: any) => x.id))).toEqual(ordenado(seed[m.nome].visiveisA));
    });

    it('findMany: o `tenantId` do chamador é substituído pelo do contexto', async () => {
      const r = await emA(() => d(m).findMany({ where: { ...BASE, tenantId: B } }));
      expect(ordenado(r.map((x: any) => x.id))).toEqual(ordenado(seed[m.nome].visiveisA));
    });

    it('findFirst: linha de outro tenant → null; linha própria → encontrada', async () => {
      expect(await emA(() => d(m).findFirst({ where: { id: seed[m.nome].visiveisB[0] } }))).toBeNull();
      const propria = await emA(() => d(m).findFirst({ where: { id: seed[m.nome].visiveisA[0] } }));
      expect(propria?.id).toBe(seed[m.nome].visiveisA[0]);
    });

    it('findFirstOrThrow: linha de outro tenant → lança', async () => {
      const e = await erroDe(() => emA(() => d(m).findFirstOrThrow({ where: { id: seed[m.nome].visiveisB[0] } })));
      expect(e).toBeDefined();
    });

    it('count: só o tenant do contexto', async () => {
      expect(await emA(() => d(m).count({ where: BASE }))).toBe(seed[m.nome].visiveisA.length);
    });

    it('aggregate: só o tenant do contexto', async () => {
      const r = await emA(() => d(m).aggregate({ where: BASE, _count: { _all: true } }));
      expect(r._count._all).toBe(seed[m.nome].visiveisA.length);
    });

    it('groupBy por tenantId: um único grupo, o do contexto', async () => {
      const r = await emA(() => d(m).groupBy({ by: ['tenantId'], where: BASE, _count: { _all: true } }));
      expect(r).toEqual([{ tenantId: A, _count: { _all: seed[m.nome].visiveisA.length } }]);
    });

    it.runIf(m.softDelete)('deletedAt: o filtro do chamador é substituído — linhas apagadas nunca aparecem', async () => {
      // Contrato actual: pedir `deletedAt: { not: null }` devolve as NÃO apagadas (o filtro do
      // chamador é trocado por `deletedAt: null`). Ler apagadas exige o `prismaBase`.
      const r = await emA(() => d(m).findMany({ where: { ...BASE, deletedAt: { not: null } } }));
      expect(ordenado(r.map((x: any) => x.id))).toEqual(ordenado(seed[m.nome].visiveisA));
      expect(await emA(() => d(m).findFirst({ where: { id: seed[m.nome].apagadaA } }))).toBeNull();
      expect(await emA(() => d(m).count({ where: { id: seed[m.nome].apagadaA } }))).toBe(0);
    });
  });

  it('aggregate com _sum (CategoriaServico.ordem): A = 1+2, nunca A+B', async () => {
    const r = await emA(() => prisma.categoriaServico.aggregate({ where: BASE, _sum: { ordem: true } }));
    expect(r._sum.ordem).toBe(3);
  });

  // -------------------------------------------------------------------------
  // 1. Operação × modelo — escritas
  // -------------------------------------------------------------------------
  describe.each(MODELOS)('escritas injectadas — $nome (softDelete=$softDelete)', (m) => {
    it('updateMany: só actualiza o tenant do contexto (e não as apagadas)', async () => {
      const marca = `um-${m.nome}`;
      const r = await emA(() => d(m).updateMany({ where: BASE, data: { descricao: marca } }));
      expect(r.count).toBe(seed[m.nome].visiveisA.length);
      const marcadas = await db(m).findMany({ where: { descricao: marca }, select: { id: true } });
      expect(ordenado(marcadas.map((x: any) => x.id))).toEqual(ordenado(seed[m.nome].visiveisA));
    });

    it('deleteMany: só apaga o tenant do contexto (e não as apagadas)', async () => {
      const prefixo = `del-${m.nome}-`;
      for (const t of [A, B]) {
        await db(m).create({ data: { tenantId: t, nome: `${prefixo}1` } });
        if (m.softDelete) await db(m).create({ data: { tenantId: t, nome: `${prefixo}apagada`, deletedAt: new Date() } });
      }
      const r = await emA(() => d(m).deleteMany({ where: { nome: { startsWith: prefixo } } }));
      expect(r.count).toBe(1);
      const restantes = await db(m).findMany({ where: { nome: { startsWith: prefixo } }, select: { tenantId: true, nome: true } });
      const esperado = [{ tenantId: B, nome: `${prefixo}1` }];
      if (m.softDelete) esperado.push({ tenantId: A, nome: `${prefixo}apagada` }, { tenantId: B, nome: `${prefixo}apagada` });
      const chave = (x: any) => `${x.tenantId}|${x.nome}`;
      expect(ordenado(restantes.map(chave))).toEqual(ordenado(esperado.map(chave)));
    });

    it('create: grava no tenant do contexto, sem `tenantId` no data', async () => {
      const r = await emA(() => d(m).create({ data: { nome: `cr-${m.nome}-sem` } }));
      expect(r.tenantId).toBe(A);
    });

    it('create: o `tenantId` do chamador é substituído pelo do contexto', async () => {
      const r = await emA(() => d(m).create({ data: { nome: `cr-${m.nome}-outro`, tenantId: B } }));
      expect(r.tenantId).toBe(A);
      expect((await db(m).findUnique({ where: { id: r.id } })).tenantId).toBe(A);
    });

    it('createMany: todas as linhas no tenant do contexto', async () => {
      const prefixo = `cm-${m.nome}-`;
      const r = await emA(() => d(m).createMany({ data: [{ nome: `${prefixo}1` }, { nome: `${prefixo}2`, tenantId: B }] }));
      expect(r.count).toBe(2);
      const gravadas = await db(m).findMany({ where: { nome: { startsWith: prefixo } }, select: { tenantId: true } });
      expect(gravadas.map((x: any) => x.tenantId)).toEqual([A, A]);
    });

    it('createManyAndReturn: todas as linhas no tenant do contexto', async () => {
      const prefixo = `cmr-${m.nome}-`;
      const r = await emA(() => d(m).createManyAndReturn({ data: [{ nome: `${prefixo}1` }, { nome: `${prefixo}2`, tenantId: B }] }));
      expect(r.map((x: any) => x.tenantId)).toEqual([A, A]);
    });
  });

  // -------------------------------------------------------------------------
  // 2. Sem contexto
  // -------------------------------------------------------------------------
  describe('sem contexto de tenant', () => {
    const operacoes: Array<[string, (m: Modelo) => Promise<unknown>]> = [
      ['findMany', (m) => d(m).findMany()],
      ['count', (m) => d(m).count()],
      ['groupBy', (m) => d(m).groupBy({ by: ['tenantId'] })],
      ['create', (m) => d(m).create({ data: { nome: `sem-ctx-${m.nome}`, tenantId: A } })],
      ['findUnique (não injecta, mas exige contexto)', (m) => d(m).findUnique({ where: { id: seed[m.nome].visiveisA[0] } })],
      ['update (não injecta, mas exige contexto)', (m) => d(m).update({ where: { id: seed[m.nome].visiveisA[0] }, data: { descricao: 'x' } })],
    ];

    for (const m of MODELOS) {
      it.each(operacoes)(`${m.nome}.%s → AppError SEM_CONTEXTO_TENANT (500)`, async (_op, correr) => {
        const e = await erroDe(() => correr(m));
        expect(e?.code).toBe('SEM_CONTEXTO_TENANT');
        expect(e?.status).toBe(500);
      });
    }

    it('modelo sem `tenantId` (Tenant) funciona sem contexto', async () => {
      const t = await prisma.tenant.findUnique({ where: { id: A } });
      expect(t?.id).toBe(A);
    });
  });

  // -------------------------------------------------------------------------
  // 3. Contrato: operações que NÃO injectam (mudar isto é uma decisão)
  // -------------------------------------------------------------------------
  describe.each(MODELOS)('não injectam (contrato) — $nome', (m) => {
    it('findUnique / findUniqueOrThrow chegam a uma linha de OUTRO tenant', async () => {
      const idB = seed[m.nome].visiveisB[0];
      expect((await emA(() => d(m).findUnique({ where: { id: idB } })))?.tenantId).toBe(B);
      expect((await emA(() => d(m).findUniqueOrThrow({ where: { id: idB } }))).tenantId).toBe(B);
    });

    it.runIf(m.softDelete)('findUnique chega a uma linha apagada (sem filtro de deletedAt)', async () => {
      const r = await emA(() => d(m).findUnique({ where: { id: seed[m.nome].apagadaA } }));
      expect(r?.id).toBe(seed[m.nome].apagadaA);
    });

    it('update altera uma linha de OUTRO tenant', async () => {
      const alvo = await db(m).create({ data: { tenantId: B, nome: `upd-${m.nome}` } });
      const r = await emA(() => d(m).update({ where: { id: alvo.id }, data: { descricao: 'alterada-por-A' } }));
      expect(r.tenantId).toBe(B);
      expect((await db(m).findUnique({ where: { id: alvo.id } })).descricao).toBe('alterada-por-A');
    });

    it('delete apaga uma linha de OUTRO tenant', async () => {
      const alvo = await db(m).create({ data: { tenantId: B, nome: `del1-${m.nome}` } });
      await emA(() => d(m).delete({ where: { id: alvo.id } }));
      expect(await db(m).findUnique({ where: { id: alvo.id } })).toBeNull();
    });

    it('upsert não injecta: o `create` grava o `tenantId` do chamador e o `update` chega a OUTRO tenant', async () => {
      const criada = await emA(() =>
        d(m).upsert({ where: { id: `ups-${m.nome}-${sufixo}` }, create: { id: `ups-${m.nome}-${sufixo}`, nome: `ups-${m.nome}`, tenantId: B }, update: {} }),
      );
      expect(criada.tenantId).toBe(B);
      const actualizada = await emA(() =>
        d(m).upsert({ where: { id: criada.id }, create: { nome: 'nunca', tenantId: A }, update: { descricao: 'upsert-por-A' } }),
      );
      expect(actualizada.tenantId).toBe(B);
      expect(actualizada.descricao).toBe('upsert-por-A');
    });
  });

  // -------------------------------------------------------------------------
  // 1-bis. Escritas em lote que devolvem linhas — `updateManyAndReturn` (Prisma ≥ 6.2)
  //
  // DEFEITO (#719): `updateManyAndReturn` não está em INJECT_WHERE
  // (src/server/db/tenant-extension.ts, conjunto INJECT_WHERE) e passa sem `tenantId` nem
  // `deletedAt`: dentro do contexto de A, actualiza e devolve linhas de B. É um `*Many` — o
  // comentário da extensão diz que esses estão cobertos. Este teste fica VERMELHO até a
  // extensão o cobrir (ou até alguém decidir, conscientemente, que não cobre).
  // -------------------------------------------------------------------------
  describe.each(MODELOS)('updateManyAndReturn — $nome', (m) => {
    it('só actualiza o tenant do contexto (como o updateMany)', async () => {
      const prefixo = `umr-${m.nome}-`;
      for (const t of [A, B]) await db(m).create({ data: { tenantId: t, nome: `${prefixo}1` } });
      const r = await emA(() => d(m).updateManyAndReturn({ where: { nome: { startsWith: prefixo } }, data: { descricao: 'umr' } }));
      expect(r.map((x: any) => x.tenantId)).toEqual([A]);
      const linhaB = await db(m).findFirst({ where: { tenantId: B, nome: `${prefixo}1` } });
      expect(linhaB.descricao).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  // 4. Excepções (TENANT_MODEL_EXCECOES)
  // -------------------------------------------------------------------------
  describe('excepções — ChaveIdempotencia (tem tenantId, não é isolada)', () => {
    it('escreve sem contexto e, com contexto, não injecta nem filtra', async () => {
      const chave = (t: string) => `iso-${sufixo}-${t}`;
      // Sem contexto: não lança SEM_CONTEXTO_TENANT.
      await prisma.chaveIdempotencia.create({ data: { chave: chave('B'), endpoint: '/x', fingerprint: 'f', tenantId: B } });
      // Com contexto A: o `tenantId` do data fica como veio (null), não passa a A.
      const semTenant = await emA(() =>
        prisma.chaveIdempotencia.create({ data: { chave: chave('nulo'), endpoint: '/x', fingerprint: 'f' } }),
      );
      expect(semTenant.tenantId).toBeNull();
      // Com contexto A: vê a linha de B.
      const vistas = await emA(() =>
        prisma.chaveIdempotencia.findMany({ where: { chave: { startsWith: `iso-${sufixo}` } }, select: { tenantId: true } }),
      );
      expect(ordenado(vistas.map((x: any) => String(x.tenantId)))).toEqual(ordenado([B, 'null']));
    });
  });
});

describe.skipIf(skip)('Sanidade do projecto integration — setup activo', () => {
  it('DATABASE_URL é a do container efémero (INTEGRATION_DB_URL), não a base partilhada', () => {
    expect(process.env.INTEGRATION_DB_URL).toBeTruthy();
    expect(process.env.DATABASE_URL).toBe(process.env.INTEGRATION_DB_URL);
  });

  it('a base parte limpa: nenhum tenant anterior ao arranque do container', async () => {
    const inicioRun = Number(process.env.INTEGRATION_RUN_START);
    expect(Number.isFinite(inicioRun) && inicioRun > 0).toBe(true);
    const { prismaBase } = await import('@/server/db/client');
    const anteriores = await prismaBase.tenant.count({ where: { createdAt: { lt: new Date(inicioRun) } } });
    expect(anteriores).toBe(0);
  });
});
