/**
 * Oráculo #710 — IRPS retido pela coluna de dependentes do colaborador, ponta a ponta.
 *
 * Contra Postgres real (Testcontainers). Tabelas SINTÉTICAS (a tabela legal é acto [HUMANO]):
 *   INSS 3% / 4%, sem tecto. IRPS com três colunas (0, 1 e 2 dependentes), mesmos limites:
 *
 *     coluna | 0 – 10 000          | > 10 000
 *     -------+---------------------+----------------------
 *       0    | 10%, parcela 0      | 20%, parcela 1 000
 *       1    |  8%, parcela 0      | 15%, parcela   500
 *       2    |  5%, parcela 0      | 10%, parcela   200
 *
 *   Três colaboradores com salário 20 000 (bruto 20 000 · INSS 600 · base IRPS = bruto 20 000, #710):
 *     0 dependentes → coluna 0: 20 000 × 20% − 1 000 = 3 000 · líquido 16 400
 *     2 dependentes → coluna 2: 20 000 × 10% −   200 = 1 800 · líquido 17 600
 *     5 dependentes → coluna 2 (a maior carregada ≤ 5):  1 800 · líquido 17 600
 *
 * Contrato:
 *   (C) criar e editar o colaborador pela Server Action grava `numeroDependentes`; -1 é recusado
 *       pelo Zod (VALIDACAO) e, por baixo do Zod, pelo CHECK da base.
 *   (F) a folha grava em cada Payroll e na linha IRPS o valor da coluna do colaborador.
 *   (R) o recibo (serviço e PDF) e o mapa de IRPS (serviço e CSV) mostram esse valor gravado.
 *
 * Requer: Docker em execução + @testcontainers/postgresql
 * Degrada graciosamente: SKIP_INTEGRATION=true → saltado.
 * Escrito pelo verificador do #710; um agente de implementação que o altere é BLOCKER.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

const h = vi.hoisted(() => ({
  sessao: null as null | {
    user: {
      id: string;
      tenantId: string;
      permissions: string[];
      acesso: 'aberto' | 'leitura' | 'fechado';
      emailVerificado: boolean;
    };
  },
}));
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => h.sessao) }));
vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
  unstable_cache: (fn: unknown) => fn,
}));

type Resultado = { ok: boolean; data?: any; error?: { code: string; message: string; details?: any } };

const ANO = 2025;
const MES = 3;

const ESPERADO = {
  D0: { dependentes: 0, irps: '3000.00', liquido: '16400.00' },
  D2: { dependentes: 2, irps: '1800.00', liquido: '17600.00' },
  D5: { dependentes: 5, irps: '1800.00', liquido: '17600.00' },
} as const;
type Tag = keyof typeof ESPERADO;

describe.skipIf(skip)('#710 — IRPS pela coluna de dependentes — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let svc: any; // PayrollService
  let criar: (input: unknown) => Promise<Resultado>;
  let actualizar: (input: unknown) => Promise<Resultado>;

  const sufixo = Date.now();
  const s9 = `${sufixo}`.slice(-9);
  const TENANT = `tenant-irps-dep-${sufixo}`;
  const USER = `cuserirpsdep${sufixo}`;
  const ctx = { tenantId: TENANT, userId: USER };

  const ids = {} as Record<Tag, string>;
  const codigos = {} as Record<Tag, string>;
  let folhaId = '';

  const s2 = (v: unknown) => (v == null ? null : Number(String(v)).toFixed(2));

  let seq = 0;
  function input(tag: string, over: Record<string, unknown> = {}): Record<string, unknown> {
    seq += 1;
    return {
      codigo: `D${seq}-${s9.slice(-5)}`,
      nome: `Colaborador ${tag}`,
      dataNascimento: '1990-05-05',
      genero: 'FEMININO',
      estadoCivil: 'CASADO',
      nacionalidade: 'Moçambicana',
      naturalidadeProvincia: 'Maputo',
      naturalidadeDistrito: 'KaMpfumo',
      bi: `1101${String(seq).padStart(2, '0')}${s9.slice(-6)}A`,
      nuit: `1${String(seq).padStart(2, '0')}${s9.slice(-6)}`,
      email: `irps-${tag.toLowerCase()}-${seq}-${sufixo}@test.mz`,
      telefone: '+258840000001',
      enderecoRua: 'Av. 24 de Julho',
      enderecoNumero: '1',
      enderecoBairro: 'Polana',
      enderecoCidade: 'Maputo',
      enderecoProvincia: 'Maputo',
      emergenciaNome: 'Contacto',
      emergenciaParentesco: 'Irmão',
      emergenciaTelefone: '+258840000002',
      dataAdmissao: '2020-01-01',
      status: 'ACTIVO',
      tipoContrato: 'EFECTIVO',
      regimeTrabalho: 'TEMPO_INTEGRAL',
      salarioBase: 20000,
      nivelAcesso: 'USUARIO',
      ...over,
    };
  }

  async function criarTabelas() {
    await db.tabelaINSS.create({
      data: {
        tenantId: TENANT,
        vigenciaInicio: new Date(Date.UTC(2018, 0, 1)),
        taxaTrabalhador: '0.03',
        taxaEntidade: '0.04',
        tetoIncidencia: null,
      },
    });
    const colunas: Array<[n: number, t1: string, t2: string, p2: string]> = [
      [0, '0.10', '0.20', '1000'],
      [1, '0.08', '0.15', '500'],
      [2, '0.05', '0.10', '200'],
    ];
    for (const [n, t1, t2, p2] of colunas) {
      for (const e of [
        { ordem: 1, limiteInferior: '0', limiteSuperior: '10000', taxa: t1, parcelaAbater: '0' },
        { ordem: 2, limiteInferior: '10000', limiteSuperior: null, taxa: t2, parcelaAbater: p2 },
      ]) {
        await db.escalaoIRPS.create({
          data: {
            tenantId: TENANT,
            vigenciaInicio: new Date(Date.UTC(2024, 0, 1)),
            numeroDependentes: n,
            descricao: 'Tabela sintética do oráculo #710 (não é a tabela legal)',
            ...e,
          },
        });
      }
    }
  }

  async function payrollDe(tag: Tag) {
    const p = await db.payroll.findFirst({
      where: { tenantId: TENANT, colaboradorId: ids[tag], anoReferencia: ANO, mesReferencia: MES },
      include: { linhas: true },
    });
    expect(p, `payroll de ${tag}`).not.toBeNull();
    return p as any;
  }

  async function rejeicao(fn: () => Promise<unknown>): Promise<any> {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    throw new Error('esperava-se que a operação recusasse, mas passou');
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ PayrollService: svc } = await import('@/server/services/pessoas-projetos/payroll.service'));
    const actions = (await import('@/server/actions/rh.actions')) as unknown as Record<string, any>;
    criar = actions.criarColaboradorAction;
    actualizar = actions.actualizarColaboradorAction;
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({
      data: { id: TENANT, nome: `Tenant irps-dep ${sufixo}`, slug: `irps-dep-${sufixo}`, nuit: await nuitUnico(db) },
    });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `rh-irps-dep-${sufixo}@test.mz`, nome: 'RH', keycloakSub: `kc-${USER}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });
    await criarTabelas();

    h.sessao = {
      user: {
        id: USER,
        tenantId: TENANT,
        permissions: ['rh:colaboradores:create', 'rh:colaboradores:update', 'rh:payroll:read'],
        acesso: 'aberto',
        emailVerificado: true,
      },
    };
  }, 180_000);

  // -------------------------------------------------------------------------
  // (C) criar / editar grava numeroDependentes; -1 recusado
  // -------------------------------------------------------------------------

  it('criar pela action grava numeroDependentes (0 explícito, 5) e a omissão é 0', async () => {
    for (const [tag, over] of [
      ['D0', { numeroDependentes: 0 }],
      ['D5', { numeroDependentes: 5 }],
      ['D2', {}], // nasce com a omissão e é editado para 2 no caso seguinte
    ] as Array<[Tag, Record<string, unknown>]>) {
      const dados = input(tag, over);
      const r = await criar(dados);
      expect(r.ok, `criar ${tag}: ${JSON.stringify(r)}`).toBe(true);
      const c = await db.colaborador.findFirst({ where: { tenantId: TENANT, codigo: dados.codigo } });
      ids[tag] = c.id;
      codigos[tag] = c.codigo;
    }
    const lidos = await db.colaborador.findMany({
      where: { id: { in: Object.values(ids) } },
      select: { id: true, numeroDependentes: true },
    });
    const por = Object.fromEntries(lidos.map((c: any) => [c.id, c.numeroDependentes]));
    expect(por[ids.D0]).toBe(0);
    expect(por[ids.D5]).toBe(5);
    expect(por[ids.D2]).toBe(0);
  });

  it('editar pela action grava numeroDependentes = 2', async () => {
    const r = await actualizar({ id: ids.D2, data: { numeroDependentes: 2 } });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const c = await db.colaborador.findUnique({ where: { id: ids.D2 } });
    expect(c.numeroDependentes).toBe(2);
  });

  it('-1 é recusado pelo Zod (criar e editar) e nada muda', async () => {
    const antes = await db.colaborador.count({ where: { tenantId: TENANT } });
    const rc = await criar(input('NEG', { numeroDependentes: -1 }));
    expect(rc.ok, JSON.stringify(rc)).toBe(false);
    expect(rc.error?.code).toBe('VALIDACAO');
    expect(await db.colaborador.count({ where: { tenantId: TENANT } })).toBe(antes);

    const ra = await actualizar({ id: ids.D2, data: { numeroDependentes: -1 } });
    expect(ra.ok, JSON.stringify(ra)).toBe(false);
    expect(ra.error?.code).toBe('VALIDACAO');
    expect((await db.colaborador.findUnique({ where: { id: ids.D2 } })).numeroDependentes).toBe(2);
  });

  it('-1 é recusado pelo CHECK da base, por baixo do Zod', async () => {
    const e1 = await rejeicao(() =>
      db.$executeRawUnsafe(`UPDATE "Colaborador" SET "numeroDependentes" = -1 WHERE id = $1`, ids.D0),
    );
    expect(String(e1?.message ?? e1) + JSON.stringify(e1?.meta ?? {})).toMatch(
      /Colaborador_numeroDependentes_nao_negativo|check constraint|23514/i,
    );
    const e2 = await rejeicao(() => db.colaborador.update({ where: { id: ids.D0 }, data: { numeroDependentes: -1 } }));
    expect(e2).toBeTruthy();
    expect((await db.colaborador.findUnique({ where: { id: ids.D0 } })).numeroDependentes).toBe(0);
  });

  // -------------------------------------------------------------------------
  // (F) a folha usa a coluna de cada colaborador
  // -------------------------------------------------------------------------

  it('processar a folha: cada Payroll e a sua linha IRPS levam o valor da coluna do colaborador', async () => {
    const r: any = await runCtx(ctx, () => svc.processarFolhaMes({ mes: MES, ano: ANO }, ctx));
    folhaId = r.folhaId;
    expect(r.totalColaboradores).toBe(3);

    for (const tag of Object.keys(ESPERADO) as Tag[]) {
      const p = await payrollDe(tag);
      expect(s2(p.salarioBruto), `${tag} bruto`).toBe('20000.00');
      expect(s2(p.descontoInss), `${tag} INSS`).toBe('600.00');
      expect(s2(p.descontoIrps), `${tag} IRPS (${ESPERADO[tag].dependentes} dependentes)`).toBe(ESPERADO[tag].irps);
      expect(s2(p.salarioLiquido), `${tag} líquido`).toBe(ESPERADO[tag].liquido);
      const linhasIrps = (p.linhas as any[]).filter((l) => l.natureza === 'IRPS');
      expect(linhasIrps, `${tag}: uma linha IRPS`).toHaveLength(1);
      expect(s2(linhasIrps[0].valor), `${tag}: linha IRPS`).toBe(ESPERADO[tag].irps);
    }
  });

  // -------------------------------------------------------------------------
  // (R) recibo e mapa de IRPS reflectem o valor gravado
  // -------------------------------------------------------------------------

  it('recibo (serviço): descontoIrps e linha IRPS = valor gravado', async () => {
    for (const tag of Object.keys(ESPERADO) as Tag[]) {
      const p = await payrollDe(tag);
      const rec: any = await runCtx(ctx, () => svc.obterRecibo(p.id, ctx));
      expect(s2(rec.payroll.descontoIrps), `recibo ${tag}`).toBe(ESPERADO[tag].irps);
      expect(s2(rec.payroll.salarioLiquido), `recibo ${tag} líquido`).toBe(ESPERADO[tag].liquido);
      const irps = rec.linhas.filter((l: any) => l.natureza === 'IRPS');
      expect(irps).toHaveLength(1);
      expect(s2(irps[0].valor)).toBe(ESPERADO[tag].irps);
    }
  });

  it('recibo (PDF da rota): o texto traz o IRPS da coluna do colaborador', async () => {
    const { GET } = (await import('@/app/api/rh/payroll/[id]/recibo/route')) as any;
    for (const tag of ['D0', 'D2'] as Tag[]) {
      const p = await payrollDe(tag);
      const req = new NextRequest(new URL(`/api/rh/payroll/${p.id}/recibo`, 'http://localhost:3000'));
      const res: Response = await GET(req, { params: Promise.resolve({ id: p.id }) });
      expect(res.status, `recibo ${tag}`).toBe(200);
      const texto = Buffer.from(await res.arrayBuffer()).toString('latin1');
      // «MT 3000,00» (pt-PT não agrupa 4 dígitos); o outro valor não pode aparecer
      const [esperado, outro] = tag === 'D0' ? ['3000,00', '1800,00'] : ['1800,00', '3000,00'];
      expect(texto, `PDF ${tag} sem ${esperado}`).toContain(`MT ${esperado}`);
      expect(texto, `PDF ${tag} com o IRPS de outra coluna`).not.toContain(`MT ${outro}`);
    }
  });

  it('mapa de IRPS (serviço e CSV) da folha processada: o IRPS de cada colaborador', async () => {
    await runCtx(ctx, () => svc.marcarProcessada(folhaId, ctx));

    const mapa: any = await runCtx(ctx, () => svc.mapaMensal('IRPS', MES, ANO, ctx));
    const porCodigo = Object.fromEntries(mapa.linhas.map((l: any) => [l.colaboradorCodigo, s2(l.irps)]));
    for (const tag of Object.keys(ESPERADO) as Tag[]) {
      expect(porCodigo[codigos[tag]], `mapa ${tag}`).toBe(ESPERADO[tag].irps);
    }

    const { GET } = (await import('@/app/api/rh/payroll/mapas/irps/route')) as any;
    const req = new NextRequest(new URL(`/api/rh/payroll/mapas/irps?mes=${MES}&ano=${ANO}`, 'http://localhost:3000'));
    const res: Response = await GET(req, { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const linhas = (await res.text()).replace(/^﻿/, '').split('\r\n');
    for (const tag of Object.keys(ESPERADO) as Tag[]) {
      const l = linhas.find((x) => x.includes(codigos[tag]));
      expect(l, `CSV sem ${tag}`).toBeTruthy();
      expect(l!.split(';').at(-1), `CSV ${tag}`).toBe(ESPERADO[tag].irps);
    }
  });
});
