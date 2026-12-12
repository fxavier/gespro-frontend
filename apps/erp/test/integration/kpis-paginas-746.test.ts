/**
 * Oráculo — issue #746 (ARQ-05): seis leituras que saíram das páginas (e do checklist de
 * onboarding) para os serviços, com os números fixados sobre um conjunto de dados conhecido.
 *
 * O PR é um MOVIMENTO: os números são os que as consultas de `origin/main` davam, incluindo as
 * divergências já conhecidas, que se decidiram na #822 e aqui ficam com a regra decidida:
 *   - `kpisPainelRh.inactivos` conta só INACTIVO (férias e afastados de fora), como
 *     `ColaboradorService.contar` (ponto 1);
 *   - `kpisPainelRh` exclui os colaboradores apagados com `deletedAt: null` explícito (ponto 2);
 *   - `kpisCustos.totalOrdens` («Ordens Activas») exclui CONCLUIDA e CANCELADA, como
 *     `/producao/planeamento` (ponto 3); o custo agregado continua a excluir só as CANCELADA.
 * Os oráculos próprios da #822 vivem em `kpis-divergentes-822.test.ts`.
 *
 * As leituras correm dentro de `runWithTenantContext`, como nas páginas. Um segundo tenant com
 * dados iguais prova o isolamento: qualquer fuga duplica os números.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo VERIFICADOR; um agente de implementação que o altere é BLOCKER.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
  unstable_cache: (fn: unknown) => fn,
}));

const DIA = 86_400_000;
const daqui = (dias: number) => new Date(Date.now() + dias * DIA);

describe.skipIf(skip)('Leituras movidas das páginas para os serviços (#746) — DB efémera', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let producao: typeof import('@/server/services/pessoas-projetos/producao.service');
  let rh: typeof import('@/server/services/pessoas-projetos/rh.service');
  let alertas: typeof import('@/server/services/operacoes/alertas.service');
  let analytics: typeof import('@/server/services/plataforma/analytics.service');
  let faturacao: typeof import('@/server/services/financas/faturacao.service');
  let bootstrap: (typeof import('@/server/provisioning/tenant-bootstrap'))['bootstrapContabilidade'];

  const sufixo = Date.now();
  const A = { tenantId: `tenant-kpi-746-a-${sufixo}`, userId: `user-kpi-746-a-${sufixo}` };
  const B = { tenantId: `tenant-kpi-746-b-${sufixo}`, userId: `user-kpi-746-b-${sufixo}` };
  type Ctx = typeof A;

  const ler = <T,>(fn: (ctx: Ctx) => Promise<T>): Promise<T> => runCtx(A, () => fn(A)) as Promise<T>;

  async function semearNucleo(ctx: Ctx, tag: string) {
    const { tenantId, userId } = ctx;
    await db.tenant.create({ data: { id: tenantId, nome: `KPI ${tag}`, slug: `kpi-746-${tag}-${sufixo}`, nuit: await nuitUnico(db) } });
    // 5 utilizadores vivos + 1 apagado.
    for (let i = 0; i < 6; i++) {
      await db.user.create({
        data: {
          id: i === 0 ? userId : `${userId}-${i}`,
          tenantId,
          email: `kpi-746-${tag}-${i}-${sufixo}@test.mz`,
          nome: `User ${i}`,
          keycloakSub: `kc-kpi-746-${tag}-${i}-${sufixo}`,
          deletedAt: i === 5 ? new Date() : null,
        },
      });
    }
    await db.$transaction((tx: any) => bootstrap(tx, tenantId), { timeout: 60_000 });

    // 2 clientes + 1 apagado (o bootstrap cria o Consumidor Final).
    for (let i = 0; i < 3; i++) {
      await db.cliente.create({
        data: {
          tenantId, codigo: `KPI746-${i}`, nome: `Cliente ${i}`, tipo: 'JURIDICA', nuit: `40074600${i}`,
          email: `cliente-${i}@test.mz`, telefone: '+258840000001', deletedAt: i === 2 ? new Date() : null,
        },
      });
    }
    const categoria = await db.categoriaProduto.create({ data: { tenantId, nome: 'KPI 746' } });
    // 2 produtos + 1 apagado.
    for (let i = 0; i < 3; i++) {
      await db.produto.create({
        data: {
          tenantId, sku: `KPI746-${i}-${tag}`, nome: `Produto ${i}`, categoriaId: categoria.id, unidadeMedida: 'UN',
          precoVenda: '100.00', precoCompra: '40.00', margemLucro: '0.60', stockMinimo: '0',
          deletedAt: i === 2 ? new Date() : null,
        },
      });
    }
    const { id: clienteId } = await db.cliente.findFirst({ where: { tenantId, codigo: 'KPI746-0' } });
    await db.$transaction(async (tx: any) => {
      const dataEmissao = new Date();
      const doc = await faturacao.numerarDocumento(tx, 'FATURA', ctx, dataEmissao);
      await tx.fatura.create({
        data: {
          tenantId, clienteId, ...doc, subtotal: '100', baseIva: '100', ivaTotal: '16', total: '116',
          dataEmissao, dataVencimento: daqui(30), emitidoPorId: userId,
        },
      });
    });
  }

  async function semearProducao(ctx: Ctx) {
    const ordens: Array<[status: string, prioridade: string, fimEmDias: number, custo: string]> = [
      ['PLANEADA', 'URGENTE', -2, '100.10'],
      ['PLANEADA', 'MEDIA', 5, '200.20'],
      ['LIBERADA', 'URGENTE', 5, '50.00'],
      ['EM_PRODUCAO', 'ALTA', -2, '25.50'],
      ['EM_PRODUCAO', 'BAIXA', -2, '4.20'],
      ['EM_PRODUCAO', 'MEDIA', 5, '0'],
      ['PAUSADA', 'URGENTE', -2, '10.00'],
      ['CONCLUIDA', 'URGENTE', -2, '1000.00'],
      ['CONCLUIDA', 'BAIXA', 5, '2000.00'],
      ['CANCELADA', 'URGENTE', -2, '40000.00'],
    ];
    for (const [status, prioridade, fim, custo] of ordens) {
      // O número sai da série; o estado final escreve-se directamente (não se prova o ciclo aqui).
      const { id } = await producao.OrdemProducaoService.criarEmTransaccao(
        {
          produtoId: 'produto-kpi-746', codigoProduto: 'P', nomeProduto: 'Mesa', quantidade: 1, unidadeMedida: 'UN',
          prioridade, dataPrevisaoInicio: daqui(-10), dataPrevisaoFim: daqui(fim),
        } as never,
        ctx,
      );
      await db.ordemProducao.update({ where: { id }, data: { status, custoEstimado: custo } });
    }
  }

  async function semearRh({ tenantId }: Ctx, tag: string) {
    const ids: string[] = [];
    const estados = ['ACTIVO', 'ACTIVO', 'ACTIVO', 'ACTIVO', 'INACTIVO', 'FERIAS', 'AFASTADO', 'APAGADO'];
    for (const [i, estado] of estados.entries()) {
      const c = await db.colaborador.create({
        data: {
          tenantId, codigo: `COL-746-${tag}-${i}`, nome: `Colaborador ${i}`, dataNascimento: new Date('1990-05-05T00:00:00Z'),
          genero: 'FEMININO', estadoCivil: 'SOLTEIRO', nacionalidade: 'Moçambicana', naturalidadeProvincia: 'Maputo',
          naturalidadeDistrito: 'KaMpfumo', bi: `11010074600${i}A`, nuit: `40174600${i}`,
          email: `colab-746-${tag}-${i}-${sufixo}@test.mz`, telefone: '+258840000001', enderecoRua: 'Av. 24 de Julho',
          enderecoNumero: '1', enderecoBairro: 'Polana', enderecoCidade: 'Maputo', enderecoProvincia: 'Maputo',
          emergenciaNome: 'Contacto', emergenciaParentesco: 'Irmão', emergenciaTelefone: '+258840000002',
          dataAdmissao: new Date('2020-01-01T00:00:00Z'), status: estado === 'APAGADO' ? 'ACTIVO' : estado,
          deletedAt: estado === 'APAGADO' ? new Date() : null, tipoContrato: 'EFECTIVO', regimeTrabalho: 'TEMPO_INTEGRAL',
          salarioBase: '30000.00', nivelAcesso: 'USUARIO',
        },
        select: { id: true },
      });
      ids.push(c.id);
    }
    const ferias = await db.ferias.create({
      data: {
        tenantId, colaboradorId: ids[0], periodoAquisitivoInicio: daqui(-365), periodoAquisitivoFim: daqui(0), diasDisponiveis: 30,
      },
    });
    for (const status of ['PENDENTE', 'PENDENTE', 'APROVADA', 'REJEITADA']) {
      await db.solicitacaoFerias.create({
        data: { tenantId, feriasId: ferias.id, dataInicio: daqui(10), dataFim: daqui(12), diasSolicitados: 2, tipo: 'FRACIONADA', status },
      });
    }
    for (const status of ['PENDENTE', 'EM_ANDAMENTO', 'CONCLUIDA']) {
      await db.avaliacao.create({
        data: {
          tenantId, colaboradorId: ids[0], avaliadorId: ids[1], periodo: '2026', tipo: 'DESEMPENHO', status, dataInicio: daqui(-5),
        },
      });
    }
    // Três a decorrer (o estado não conta), uma passada e uma futura.
    const ausencias: Array<[number, number, string]> = [
      [-1, 1, 'PENDENTE'], [-1, 1, 'APROVADA'], [-1, 1, 'REJEITADA'], [-5, -3, 'APROVADA'], [3, 5, 'APROVADA'],
    ];
    for (const [inicio, fim, status] of ausencias) {
      await db.ausencia.create({
        data: { tenantId, colaboradorId: ids[0], tipo: 'FALTA', dataInicio: daqui(inicio), dataFim: daqui(fim), diasAusencia: 2, status },
      });
    }
  }

  const VALIDADE = new Date('2027-03-01T00:00:00Z');
  async function semearTransporte({ tenantId }: Ctx) {
    const viatura = (matricula: string, documentos: unknown) =>
      db.viatura.create({
        data: {
          tenantId, matricula, marca: 'Toyota', modelo: 'Hilux', tipoViatura: 'LIGEIRO_MERCADORIAS', capacidade: '1000',
          unidadeCapacidade: 'KG', localActividade: 'Maputo', dataInicioActividade: daqui(-100), documentos: documentos as never,
        },
      });
    const doc = { tenantId, dataEmissao: daqui(-100), dataValidade: VALIDADE, entidadeEmissora: 'INATRO' };
    const v = await viatura('AAA-001-MC', { create: [{ ...doc, tipo: 'SEGURO', numero: 'SEG-1' }] });
    await viatura('AAA-002-MC', undefined);
    await db.motorista.create({
      data: {
        tenantId, nomeCompleto: 'João Macuácua', contacto: '+258840000003', numeroCarta: 'C-1', dataEmissaoCarta: daqui(-100),
        validadeCarta: VALIDADE, documentos: { create: [{ ...doc, tipo: 'CARTA_CONDUCAO', numero: 'CC-1' }] },
      },
    });
    for (const [tipo, proximaManutencaoData] of [['PREVENTIVA', VALIDADE], ['CORRECTIVA', null]] as const) {
      await db.manutencaoViatura.create({
        data: { tenantId, viaturaId: v.id, tipo, data: daqui(-10), descricao: 'Revisão', responsavel: 'Oficina', proximaManutencaoData },
      });
    }
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    producao = await import('@/server/services/pessoas-projetos/producao.service');
    rh = await import('@/server/services/pessoas-projetos/rh.service');
    alertas = await import('@/server/services/operacoes/alertas.service');
    analytics = await import('@/server/services/plataforma/analytics.service');
    faturacao = await import('@/server/services/financas/faturacao.service');
    ({ bootstrapContabilidade: bootstrap } = await import('@/server/provisioning/tenant-bootstrap'));

    for (const [ctx, tag] of [[A, 'a'], [B, 'b']] as const) {
      await semearNucleo(ctx, tag);
      await semearProducao(ctx);
      await semearRh(ctx, tag);
      await semearTransporte(ctx);
    }
  }, 120_000);

  it('kpisCustos: «Total Ordens Activas» exclui CONCLUIDA e CANCELADA, como /producao/planeamento (#822, ponto 3); o custo agregado só exclui as canceladas', async () => {
    const r = await ler(producao.kpisCustos);
    // 10 ordens − 2 CONCLUIDA − 1 CANCELADA.
    expect(r.totalOrdens).toBe(7);
    // Soma de todas menos a CANCELADA (40000): 100,10 + 200,20 + 50 + 25,50 + 4,20 + 0 + 10 + 1000 + 2000.
    expect(r.custosAgregados._sum.custoEstimado?.toFixed(2)).toBe('3390.00');
  });

  it('kpisPlaneamento: planeadas, urgentes em aberto e atrasadas em aberto', async () => {
    expect(await ler(producao.kpisPlaneamento)).toEqual({ emPlaneamento: 2, urgentes: 3, atrasadas: 4 });
  });

  it('kpisQualidade: concluídas, em produção e total sem canceladas', async () => {
    expect(await ler(producao.kpisQualidade)).toEqual({ concluidas: 2, emProducao: 3, totalOrdens: 9 });
  });

  it('kpisPainelRh: «inactivos» = só INACTIVO, como ColaboradorService.contar (#822, ponto 1) — FERIAS e AFASTADO não contam; apagados fora (#822, ponto 2)', async () => {
    expect(await ler(rh.kpisPainelRh)).toEqual({
      totalColaboradores: 7,
      activos: 4,
      inactivos: 1,
      feriasPendentes: 2,
      avaliacoesPendentes: 1,
      ausenciasHoje: 3,
    });
  });

  it('lerDadosAlertasPainel: todas as viaturas e motoristas com documentos, e todas as manutenções', async () => {
    const r = await ler(alertas.lerDadosAlertasPainel);
    const id = expect.any(String);
    const porMatricula = [...r.viaturasComDocs].sort((x, y) => x.matricula.localeCompare(y.matricula));
    expect(porMatricula).toEqual([
      {
        id, matricula: 'AAA-001-MC', marca: 'Toyota', modelo: 'Hilux',
        documentos: [{ id, tipo: 'SEGURO', numero: 'SEG-1', dataValidade: VALIDADE, estado: 'VALIDO' }],
      },
      { id, matricula: 'AAA-002-MC', marca: 'Toyota', modelo: 'Hilux', documentos: [] },
    ]);
    expect(r.motoristasComDocs).toEqual([
      {
        id, nomeCompleto: 'João Macuácua',
        documentos: [{ id, tipo: 'CARTA_CONDUCAO', numero: 'CC-1', dataValidade: VALIDADE, estado: 'VALIDO' }],
      },
    ]);
    const viaturaId = porMatricula[0].id;
    expect([...r.manutencoesParaAlerta].sort((x, y) => x.tipo.localeCompare(y.tipo))).toEqual([
      { id, viaturaId, tipo: 'CORRECTIVA', proximaManutencaoData: null },
      { id, viaturaId, tipo: 'PREVENTIVA', proximaManutencaoData: VALIDADE },
    ]);
  });

  it('contagensOnboarding: cliente cru — clientes e produtos apagados contam, utilizadores apagados não', async () => {
    // 3 clientes do teste (um apagado) + o Consumidor Final do bootstrap.
    expect(await ler(analytics.contagensOnboarding)).toEqual({ clientes: 4, produtos: 3, faturas: 1, utilizadores: 5 });
  });
});
