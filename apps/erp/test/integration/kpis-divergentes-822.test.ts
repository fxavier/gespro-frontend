/**
 * Oráculo do #822 — KPIs e leituras divergentes encontrados ao mover as páginas para os serviços (#746).
 *
 * Contrato, por item da issue:
 *   1. `/rh`, «Inactivos» (`kpisPainelRh`) conta SÓ `status = INACTIVO` — o mesmo número que
 *      `ColaboradorService.contar({ status: 'INACTIVO' })` em `/rh/colaboradores`. FERIAS, AFASTADO e
 *      PERIODO_EXPERIMENTAL não são inactivos.
 *   2. Os colaboradores arquivados (`deletedAt`) ficam fora de total/activos/inactivos do painel, da
 *      lista de escolha, dos recentes e do KPI de `/producao/mao-obra` — com `deletedAt: null`
 *      EXPLÍCITO, não só pela extensão de tenant. Pelo cliente estendido a extensão já os esconde (o
 *      primeiro bloco fica verde com ou sem o filtro); o bloco «sem a extensão» chama as MESMAS funções
 *      com `prisma` substituído pelo cliente cru e é ele que prova o filtro explícito.
 *   3. `/producao/custos`, «Total Ordens Activas» (`kpisCustos.totalOrdens`) exclui CONCLUIDA e
 *      CANCELADA (como `/producao/planeamento`); a soma do custo estimado continua a excluir só CANCELADA.
 *   4. `/transporte/manutencao` (`kpisManutencoes`): total, preventivas, correctivas e custo total
 *      exactos acima de 500 intervenções (antes: JS sobre `take: 500`).
 *   5. `/transporte` (`kpisPainelTransporte`): viaturas (todas/DISPONIVEL), actividades (todas/EM_CURSO),
 *      motoristas, entregas EM_TRANSITO/ENTREGUE/ENTREGUE no prazo (`dataEntrega <= dataAgendada`) e
 *      Σ `Abastecimento.valorTotal`, exactos acima de 100/200 linhas (antes: páginas cortadas).
 *   Em todos: as linhas de OUTRO tenant nunca contam.
 *
 * Tudo real (Postgres efémero, serviços, `runWithTenantContext`); só `@/lib/auth` é dobrado, como nos
 * outros oráculos. Os esperados calculam-se aqui a partir dos dados semeados, nunca do serviço.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo verificador do #822; um agente de implementação que o altere é BLOCKER.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { nuitUnico } from './helpers/nuit';
import { criarColaborador } from './helpers/colaborador';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => null) }));

const sufixo = `kpis-822-${Date.now()}`;
const TENANT = `t-a-${sufixo}`;
const OUTRO = `t-b-${sufixo}`;
const USER = `u-${sufixo}`;
const ctx = { tenantId: TENANT, userId: USER };

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

/** Ids dos colaboradores do tenant A, por papel no oráculo. */
const colab = {
  activos: [] as string[],
  activoArquivado: '',
  inactivoArquivado: '',
};

let db: any;
let semeado = false;

async function criarTenant(id: string) {
  await db.tenant.create({ data: { id, nome: `Tenant ${id}`, slug: id, nuit: await nuitUnico(db) } });
}

/**
 * Semente partilhada pelos dois blocos (o segundo corre com o cliente cru e não pode semear outra
 * vez — os `@@unique` de tenant recusariam).
 */
async function semear() {
  if (semeado) return;
  semeado = true;
  ({ prismaBase: db } = await import('@/server/db/client'));
  await criarTenant(TENANT);
  await criarTenant(OUTRO);

  // ── Colaboradores (itens 1 e 2) ─────────────────────────────────────────────
  // A: 3 ACTIVO, 2 INACTIVO, 1 FERIAS, 1 AFASTADO, 1 PERIODO_EXPERIMENTAL (8 vivos)
  //    + 1 ACTIVO arquivado (o MAIS RECENTE — cairia nos «recentes») + 1 INACTIVO arquivado.
  const antigo = (n: number) => new Date(Date.UTC(2025, 0, 1 + n, 10));
  for (let i = 0; i < 3; i++) colab.activos.push(await criarColaborador(db, TENANT, { status: 'ACTIVO', createdAt: antigo(i) }));
  for (const status of ['INACTIVO', 'INACTIVO', 'FERIAS', 'AFASTADO', 'PERIODO_EXPERIMENTAL']) {
    await criarColaborador(db, TENANT, { status, createdAt: antigo(10) });
  }
  colab.activoArquivado = await criarColaborador(db, TENANT, {
    status: 'ACTIVO',
    createdAt: new Date(Date.UTC(2026, 5, 1, 10)),
    deletedAt: new Date(),
  });
  colab.inactivoArquivado = await criarColaborador(db, TENANT, { status: 'INACTIVO', deletedAt: new Date() });
  // B: ruído de outro tenant.
  for (const status of ['ACTIVO', 'ACTIVO', 'INACTIVO', 'INACTIVO', 'FERIAS']) {
    await criarColaborador(db, OUTRO, { status });
  }

  // ── Ordens de produção (item 3) ─────────────────────────────────────────────
  const ordem = (tenantId: string, status: string, n: number, custo: string) => ({
    tenantId,
    numero: `OP-${status}-${n}`,
    produtoId: `prod-${sufixo}`,
    codigoProduto: 'P-1',
    nomeProduto: 'Produto',
    quantidade: '1',
    unidadeMedida: 'UN',
    status,
    prioridade: 'MEDIA',
    dataPrevisaoInicio: new Date('2026-01-01T10:00:00Z'),
    dataPrevisaoFim: new Date('2026-02-01T10:00:00Z'),
    custoEstimado: custo,
    criadoPorId: USER,
  });
  await db.ordemProducao.createMany({
    data: [
      ordem(TENANT, 'PLANEADA', 1, '100.10'),
      ordem(TENANT, 'PLANEADA', 2, '0.01'),
      ordem(TENANT, 'LIBERADA', 1, '200.20'),
      ordem(TENANT, 'EM_PRODUCAO', 1, '300.30'),
      ordem(TENANT, 'PAUSADA', 1, '400.40'),
      ordem(TENANT, 'CONCLUIDA', 1, '500.50'),
      ordem(TENANT, 'CONCLUIDA', 2, '600.60'),
      ordem(TENANT, 'CANCELADA', 1, '9999.99'),
      ordem(OUTRO, 'PLANEADA', 1, '7777.77'),
      ordem(OUTRO, 'CONCLUIDA', 1, '8888.88'),
    ],
  });
}

// ── Esperados das ordens (item 3), à mão ──────────────────────────────────────
const ORDENS_ACTIVAS = 5; // 2 PLANEADA + LIBERADA + EM_PRODUCAO + PAUSADA
const CUSTO_NAO_CANCELADO = D('100.10').plus('0.01').plus('200.20').plus('300.30').plus('400.40').plus('500.50').plus('600.60');

describe.skipIf(skip)('#822 — KPIs divergentes (DB efémera, cliente estendido)', () => {
  let rh: typeof import('@/server/services/pessoas-projetos/rh.service');
  let producao: typeof import('@/server/services/pessoas-projetos/producao.service');
  let viatura: typeof import('@/server/services/operacoes/viatura.service');
  let run: <T>(fn: () => Promise<T>) => Promise<T>;

  beforeAll(async () => {
    await semear();
    const { runWithTenantContext } = await import('@/server/db/tenant-extension');
    run = (fn) => runWithTenantContext(ctx, fn);
    rh = await import('@/server/services/pessoas-projetos/rh.service');
    producao = await import('@/server/services/pessoas-projetos/producao.service');
    viatura = await import('@/server/services/operacoes/viatura.service');
  }, 120_000);

  // ── 1 ────────────────────────────────────────────────────────────────────────
  it('1. «Inactivos» do painel /rh conta só INACTIVO e bate com ColaboradorService.contar', async () => {
    const k = await run(() => rh.kpisPainelRh(ctx));
    const contar = await run(() => rh.ColaboradorService.contar({ status: 'INACTIVO' }, ctx));
    expect(contar, 'universo de /rh/colaboradores: 2 INACTIVO vivos').toBe(2);
    expect(k.inactivos, 'FERIAS/AFASTADO/PERIODO_EXPERIMENTAL não são inactivos').toBe(2);
    expect(k.inactivos).toBe(contar);
  });

  // ── 2 (pelo cliente estendido — verde com ou sem o filtro explícito) ────────
  it('2. total/activos do painel, escolha, recentes e mão-de-obra excluem arquivados e outro tenant', async () => {
    const k = await run(() => rh.kpisPainelRh(ctx));
    expect(k.totalColaboradores).toBe(8);
    expect(k.activos).toBe(3);
    expect(k.totalColaboradores).toBe(await run(() => rh.ColaboradorService.contar({}, ctx)));
    expect(k.activos).toBe(await run(() => rh.ColaboradorService.contar({ status: 'ACTIVO' }, ctx)));

    const escolha = await run(() => rh.listarColaboradoresActivosParaEscolha(ctx));
    expect(escolha.map((c) => c.id).sort()).toEqual([...colab.activos].sort());

    const recentes = await run(() => rh.listarColaboradoresRecentes(ctx));
    expect(recentes.map((c) => c.id)).not.toContain(colab.activoArquivado);
    expect(recentes.map((c) => c.id).sort()).toEqual([...colab.activos].sort());

    const mao = await run(() => rh.kpisMaoObra(ctx));
    expect(mao.totalColaboradores).toBe(3);
  });

  // ── 3 ────────────────────────────────────────────────────────────────────────
  it('3. «Total Ordens Activas» exclui CONCLUIDA e CANCELADA; o custo exclui só CANCELADA', async () => {
    const { totalOrdens, custosAgregados } = await run(() => producao.kpisCustos(ctx));
    expect(totalOrdens).toBe(ORDENS_ACTIVAS);
    expect(D(custosAgregados._sum.custoEstimado ?? 0).toFixed(2)).toBe(CUSTO_NAO_CANCELADO.toFixed(2));
  });

  // ── 4 ────────────────────────────────────────────────────────────────────────
  describe('4. KPIs de /transporte/manutencao acima de 500 intervenções', () => {
    const esperado = { total: 0, preventivas: 0, correctivas: 0, custo: D(0) };

    beforeAll(async () => {
      const [vA, vB] = await Promise.all([
        db.viatura.create({ data: viaturaDados(TENANT, 'MAN-A', 'DISPONIVEL') }),
        db.viatura.create({ data: viaturaDados(OUTRO, 'MAN-B', 'DISPONIVEL') }),
      ]);
      const linhas: any[] = [];
      for (let i = 0; i < 537; i++) {
        const tipo = i % 3 === 0 ? 'CORRECTIVA' : 'PREVENTIVA';
        // custo nulo a cada 7.ª — o KPI trata-o como zero; cêntimos para apanhar arredondamentos.
        const custo = i % 7 === 0 ? null : `${100 + i}.${String(i % 100).padStart(2, '0')}`;
        linhas.push({
          tenantId: TENANT,
          viaturaId: vA.id,
          tipo,
          data: new Date(Date.UTC(2024, 0, 1) + i * 3_600_000),
          descricao: `Intervenção ${i}`,
          responsavel: 'Oficina',
          custo,
        });
        esperado.total += 1;
        if (tipo === 'PREVENTIVA') esperado.preventivas += 1;
        else esperado.correctivas += 1;
        if (custo) esperado.custo = esperado.custo.plus(custo);
      }
      for (let i = 0; i < 40; i++) {
        linhas.push({
          tenantId: OUTRO,
          viaturaId: vB.id,
          tipo: 'CORRECTIVA',
          data: new Date(),
          descricao: `Ruído ${i}`,
          responsavel: 'Oficina',
          custo: '1000000.00',
        });
      }
      await db.manutencaoViatura.createMany({ data: linhas });
    });

    it('total, preventivas, correctivas e custo total exactos (não as 500 mais recentes)', async () => {
      expect(esperado.total).toBeGreaterThan(500);
      const k = await run(() => viatura.kpisManutencoes(ctx));
      expect(k.total).toBe(esperado.total);
      expect(k.preventivas).toBe(esperado.preventivas);
      expect(k.correctivas).toBe(esperado.correctivas);
      expect(k.preventivas + k.correctivas).toBe(k.total);
      expect(D(k.custoTotal).toFixed(2)).toBe(esperado.custo.toFixed(2));
    });
  });

  // ── 5 ────────────────────────────────────────────────────────────────────────
  describe('5. KPIs do painel /transporte acima das páginas de 100/200', () => {
    const esperado = {
      viaturas: 0,
      viaturasDisponiveis: 0,
      atividades: 0,
      atividadesEmCurso: 0,
      motoristas: 0,
      entregasEmTransito: 0,
      entregasEntregues: 0,
      entregasNoPrazo: 0,
      custoCombustivel: D(0),
    };

    beforeAll(async () => {
      for (const t of [TENANT, OUTRO]) {
        const eA = t === TENANT;
        // Viaturas: 131 em A (+ a da secção 4 = 132), DISPONIVEL nas MAIS ANTIGAS — cairiam fora de um take 100 por createdAt desc.
        const estadosViatura = ['DISPONIVEL', 'EM_ACTIVIDADE', 'EM_MANUTENCAO', 'INACTIVA', 'ABATIDA'];
        const viaturas = Array.from({ length: eA ? 131 : 30 }, (_, i) => ({
          ...viaturaDados(t, `PN-${i}`, i < 40 ? 'DISPONIVEL' : estadosViatura[i % 5]),
          createdAt: new Date(Date.UTC(2020, 0, 1) + i * 60_000),
        }));
        await db.viatura.createMany({ data: viaturas });

        const motoristas = Array.from({ length: eA ? 117 : 25 }, (_, i) => motoristaDados(t, i));
        await db.motorista.createMany({ data: motoristas });

        const estadosAtividade = ['PLANEADA', 'EM_CURSO', 'SUSPENSA', 'CONCLUIDA', 'CANCELADA'];
        const atividades = Array.from({ length: eA ? 143 : 30 }, (_, i) => ({
          tenantId: t,
          codigo: `ACT-${i}`,
          titulo: `Actividade ${i}`,
          tipoActividade: 'DESLOCACAO',
          localActividade: 'Maputo',
          dataInicioPrevista: new Date('2026-01-01T08:00:00Z'),
          estado: i < 30 ? 'EM_CURSO' : estadosAtividade[i % 5],
          criadoPorId: USER,
          createdAt: new Date(Date.UTC(2020, 0, 1) + i * 60_000),
        }));
        await db.atividade.createMany({ data: atividades });

        if (eA) {
          esperado.viaturas = viaturas.length + 1; // + a viatura das manutenções (secção 4)
          esperado.viaturasDisponiveis = viaturas.filter((v) => v.estado === 'DISPONIVEL').length + 1;
          esperado.motoristas = motoristas.length;
          esperado.atividades = atividades.length;
          esperado.atividadesEmCurso = atividades.filter((a) => a.estado === 'EM_CURSO').length;
        }

        // Entregas: 263 em A, com todos os estados e ENTREGUE no prazo (igual/antes), atrasada e sem data.
        const agendada = (i: number) => new Date(Date.UTC(2026, 0, 1, 12) + i * 3_600_000);
        const estadosEntrega = ['PENDENTE', 'AGENDADA', 'EM_TRANSITO', 'ENTREGUE', 'FALHADA', 'CANCELADA'];
        const entregas = Array.from({ length: eA ? 263 : 40 }, (_, i) => {
          const estado = estadosEntrega[i % 6];
          const dA = agendada(i);
          let dataEntrega: Date | null = null;
          let noPrazo = false;
          if (estado === 'ENTREGUE') {
            const variante = Math.floor(i / 6) % 4;
            if (variante === 0) { dataEntrega = new Date(dA); noPrazo = true; } // exactamente na hora agendada
            else if (variante === 1) { dataEntrega = new Date(dA.getTime() - 86_400_000); noPrazo = true; } // um dia antes
            else if (variante === 2) dataEntrega = new Date(dA.getTime() + 1_000); // um segundo depois → atrasada
            // variante 3: ENTREGUE sem dataEntrega → não conta como no prazo
          } else if (estado === 'FALHADA') {
            dataEntrega = new Date(dA.getTime() - 86_400_000); // «antes» mas não ENTREGUE → não conta
          }
          return {
            row: {
              tenantId: t,
              numero: `ENT-${i}`,
              clienteId: `cli-${sufixo}`,
              clienteNome: 'Cliente',
              clienteTelefone: '+258840000000',
              enderecoEntrega: 'Av. 24 de Julho',
              cidade: 'Maputo',
              dataAgendada: dA,
              dataEntrega,
              estado,
              pesoTotal: '1',
              volumeTotal: '1',
              valorCarga: '100',
              taxaEntrega: '10',
            },
            noPrazo,
          };
        });
        await db.entrega.createMany({ data: entregas.map((e) => e.row) });

        // Abastecimentos: 251 em A, todos na mesma viatura/motorista.
        const v0 = await db.viatura.findFirst({ where: { tenantId: t, matricula: 'PN-0' }, select: { id: true } });
        const m0 = await db.motorista.findFirst({ where: { tenantId: t }, select: { id: true } });
        const abastecimentos = Array.from({ length: eA ? 251 : 40 }, (_, i) => ({
          tenantId: t,
          viaturaId: v0.id,
          motoristaId: m0.id,
          data: new Date(Date.UTC(2025, 0, 1) + i * 3_600_000),
          kmVeiculo: 1000 + i,
          tipoCombustivel: 'DIESEL',
          litros: '10',
          valorLitro: '87.50',
          valorTotal: eA ? `${875 + i}.${String((i * 7) % 100).padStart(2, '0')}` : '99999.99',
        }));
        await db.abastecimento.createMany({ data: abastecimentos });

        if (eA) {
          esperado.entregasEmTransito = entregas.filter((e) => e.row.estado === 'EM_TRANSITO').length;
          esperado.entregasEntregues = entregas.filter((e) => e.row.estado === 'ENTREGUE').length;
          esperado.entregasNoPrazo = entregas.filter((e) => e.noPrazo).length;
          esperado.custoCombustivel = abastecimentos.reduce((s, a) => s.plus(a.valorTotal), D(0));
        }
      }
    }, 120_000);

    it('cada KPI é exacto e só do tenant do contexto', async () => {
      // Guardas: os dados passam mesmo os cortes antigos.
      expect(esperado.viaturas).toBeGreaterThan(100);
      expect(esperado.atividades).toBeGreaterThan(100);
      expect(esperado.motoristas).toBeGreaterThan(100);
      expect(esperado.entregasEntregues + esperado.entregasEmTransito).toBeGreaterThan(0);
      expect(esperado.entregasNoPrazo).toBeLessThan(esperado.entregasEntregues);

      const k = await run(() => viatura.kpisPainelTransporte(ctx));
      expect(k.viaturas).toBe(esperado.viaturas);
      expect(k.viaturasDisponiveis).toBe(esperado.viaturasDisponiveis);
      expect(k.atividades).toBe(esperado.atividades);
      expect(k.atividadesEmCurso).toBe(esperado.atividadesEmCurso);
      expect(k.motoristas).toBe(esperado.motoristas);
      expect(k.entregasEmTransito).toBe(esperado.entregasEmTransito);
      expect(k.entregasEntregues).toBe(esperado.entregasEntregues);
      expect(k.entregasNoPrazo).toBe(esperado.entregasNoPrazo);
      expect(D(k.custoCombustivel).toFixed(2)).toBe(esperado.custoCombustivel.toFixed(2));
    });

    it('no prazo: ENTREGUE com dataEntrega igual ou anterior conta; posterior, nula ou não-ENTREGUE não', async () => {
      // Tenant isolado, uma entrega de cada caso — o número esperado é 2 (igual + antes).
      const T3 = `t-c-${sufixo}`;
      await criarTenant(T3);
      const base = new Date('2026-03-01T13:05:00Z');
      const caso = (n: string, estado: string, dataEntrega: Date | null) => ({
        tenantId: T3,
        numero: `PRZ-${n}`,
        clienteId: `cli-${sufixo}`,
        clienteNome: 'Cliente',
        clienteTelefone: '+258840000000',
        enderecoEntrega: 'Rua',
        cidade: 'Maputo',
        dataAgendada: base,
        dataEntrega,
        estado,
        pesoTotal: '1',
        volumeTotal: '1',
        valorCarga: '1',
        taxaEntrega: '1',
      });
      await db.entrega.createMany({
        data: [
          caso('igual', 'ENTREGUE', new Date(base)),
          caso('antes', 'ENTREGUE', new Date(base.getTime() - 60_000)),
          caso('depois', 'ENTREGUE', new Date(base.getTime() + 1)),
          caso('nula', 'ENTREGUE', null),
          caso('transito-antes', 'EM_TRANSITO', new Date(base.getTime() - 60_000)),
        ],
      });
      const { runWithTenantContext } = await import('@/server/db/tenant-extension');
      const c3 = { tenantId: T3, userId: USER };
      const k = await runWithTenantContext(c3, () => viatura.kpisPainelTransporte(c3));
      expect(k.entregasEntregues).toBe(4);
      expect(k.entregasNoPrazo).toBe(2);
      expect(k.entregasEmTransito).toBe(1);
      expect(k.viaturas).toBe(0);
      expect(D(k.custoCombustivel).toFixed(2)).toBe('0.00');
    });
  });
});

/**
 * Item 2, a sério: as mesmas funções com `prisma` = cliente CRU (sem `tenant-extension`). Só o
 * `deletedAt: null` escrito no serviço exclui os arquivados — é o que a issue pede («sem
 * `deletedAt: null` explícito, dependem da extensão»). O `tenantId` continua explícito no serviço.
 */
describe.skipIf(skip)('#822 — item 2 sem a extensão de tenant (filtro explícito)', () => {
  let rhCru: typeof import('@/server/services/pessoas-projetos/rh.service');

  beforeAll(async () => {
    await semear();
    vi.resetModules();
    vi.doMock('@/server/db/client', async (importOriginal) => {
      const real: any = await importOriginal();
      return { ...real, prisma: real.prismaBase };
    });
    rhCru = await import('@/server/services/pessoas-projetos/rh.service');
  }, 120_000);

  it('kpisPainelRh: total/activos/inactivos não contam arquivados', async () => {
    const k = await rhCru.kpisPainelRh(ctx);
    expect(k.totalColaboradores).toBe(8);
    expect(k.activos).toBe(3);
    expect(k.inactivos).toBe(2);
  });

  it('listarColaboradoresActivosParaEscolha não devolve o ACTIVO arquivado', async () => {
    const escolha = await rhCru.listarColaboradoresActivosParaEscolha(ctx);
    expect(escolha.map((c) => c.id)).not.toContain(colab.activoArquivado);
    expect(escolha.map((c) => c.id).sort()).toEqual([...colab.activos].sort());
  });

  it('listarColaboradoresRecentes não devolve o ACTIVO arquivado (o mais recente de todos)', async () => {
    const recentes = await rhCru.listarColaboradoresRecentes(ctx);
    expect(recentes.map((c) => c.id)).not.toContain(colab.activoArquivado);
  });

  it('kpisMaoObra.totalColaboradores não conta o ACTIVO arquivado', async () => {
    const mao = await rhCru.kpisMaoObra(ctx);
    expect(mao.totalColaboradores).toBe(3);
  });

  it('ColaboradorService.contar (referência de /rh/colaboradores) dá os mesmos números sem a extensão', async () => {
    expect(await rhCru.ColaboradorService.contar({}, ctx)).toBe(8);
    expect(await rhCru.ColaboradorService.contar({ status: 'INACTIVO' }, ctx)).toBe(2);
  });
});

function viaturaDados(tenantId: string, matricula: string, estado: string) {
  return {
    tenantId,
    matricula,
    marca: 'Toyota',
    modelo: 'Hilux',
    tipoViatura: 'LIGEIRO_MERCADORIAS',
    capacidade: '1000',
    unidadeCapacidade: 'KG',
    localActividade: 'Maputo',
    dataInicioActividade: new Date('2025-01-01T10:00:00Z'),
    estado,
  };
}

function motoristaDados(tenantId: string, i: number) {
  return {
    tenantId,
    nomeCompleto: `Motorista ${i}`,
    contacto: '+258840000000',
    numeroCarta: `CARTA-${i}`,
    categoriaCarta: ['B'],
    dataEmissaoCarta: new Date('2020-01-01T10:00:00Z'),
    validadeCarta: new Date('2030-01-01T10:00:00Z'),
  };
}
