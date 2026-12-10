/**
 * Oráculo da issue #755 — custo e resiliência do cron `/api/cron/transporte-alertas`.
 * Escrito pelo verificador; quem implementa não altera este ficheiro.
 *
 * Contrato:
 *   - o número de consultas é a·tenants + b: não cresce com os alertas nem com os utilizadores
 *     (contadas no `pg`, o driver: tudo o que chega à base, BEGIN e COMMIT incluídos). O envio soma
 *     um número fixo por cada leva de e-mails, não por e-mail;
 *   - os e-mails saem depois da resposta, com no máximo 5 abertos no processo;
 *   - a falha de um tenant não impede os outros; a resposta é 500, diz quem falhou e não traz a
 *     mensagem interna; repetir completa só o que falta, sem reenviar;
 *   - `recalcularEstadosDocumentos` grava o estado certo de cada documento e só do seu tenant.
 *
 * O handler é o REAL. Só se dobram o envio (`correio-755`) e a LISTA de tenants, filtrada aos deste
 * ficheiro: a base é partilhada com os outros ficheiros da corrida, e o cron processa-os a todos.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */
import { createRequire } from 'node:module';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EstadoDocumento, PrismaClient } from '@prisma/client';
import type { NextRequest } from 'next/server';
import {
  comEscritaAvariada,
  correio,
  dormir,
  esperarPor,
  novoPlano,
  novosUtilizadores,
  novoTenant,
} from './helpers/correio-755';

const emCena = vi.hoisted(() => ({ tenants: [] as string[] }));

vi.mock('@/server/email', async () => ({
  emailProvider: (await import('./helpers/correio-755')).correio,
}));
vi.mock('@/server/provisioning/tenants-com-acesso', async (original) => {
  const real = await original<typeof import('@/server/provisioning/tenants-com-acesso')>();
  return {
    // Pela ordem em que o teste os criou: os casos de falha precisam de saber quem vem antes e depois.
    listarTenantsComAcesso: async () => {
      const todos = new Map((await real.listarTenantsComAcesso()).map((t) => [t.id, t]));
      return emCena.tenants.flatMap((id) => todos.get(id) ?? []);
    },
  };
});

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

const DIA = 86_400_000;
const EXPIRADO = new Date('2025-01-01T10:00:00Z');
const daquiA = (dias: number) => new Date(Date.now() + dias * DIA);

describe.skipIf(skip)('#755 — cron transporte-alertas (DB efémera, Testcontainers)', () => {
  let db: PrismaClient;
  let GET: (req: NextRequest) => Promise<Response>;
  let plano: string;
  let permissaoId: string;
  let outraPermissaoId: string;
  let consultas = 0;
  let fora: Client; // ligação do teste: as consultas dela não contam
  const desfazer: Array<() => void> = [];

  beforeAll(async () => {
    // O adaptador do Prisma pode trazer o seu próprio `pg`: contam-se os dois.
    const daApp = createRequire(`${process.cwd()}/package.json`);
    const doAdaptador = createRequire(daApp.resolve('@prisma/adapter-pg'));
    for (const pg of new Set<typeof import('pg')>([daApp('pg'), doAdaptador('pg')])) {
      const proto = pg.Client.prototype as unknown as { query: (...a: unknown[]) => unknown };
      const original = proto.query;
      proto.query = function (this: unknown, ...args: unknown[]) {
        if (this !== fora) consultas++;
        return original.apply(this, args);
      };
      desfazer.push(() => (proto.query = original));
    }

    fora = new Client({ connectionString: process.env.DATABASE_URL });
    await fora.connect();

    ({ prismaBase: db } = await import('@/server/db/client'));
    process.env.CRON_SECRET = 'segredo-755';
    ({ GET } = await import('@/app/api/cron/transporte-alertas/route'));
    plano = await novoPlano(db);
    const permissao = async (code: string) =>
      (await db.permission.upsert({ where: { code }, create: { code }, update: {} })).id;
    permissaoId = await permissao('transporte:viatura:listar');
    outraPermissaoId = await permissao('assinatura:gerir');
  });

  afterAll(async () => {
    await fora.end();
    desfazer.forEach((f) => f());
  });

  beforeEach(() => {
    correio.repor();
    emCena.tenants = [];
  });

  afterEach(async () => {
    correio.abrir();
    await esperarPor('correio parado', () => correio.activos === 0);
  });

  async function correr(): Promise<{ status: number; texto: string; body: any }> {
    const url = new URL('http://localhost/api/cron/transporte-alertas');
    const res = await GET({
      method: 'GET',
      headers: new Headers({ authorization: 'Bearer segredo-755' }),
      nextUrl: url,
      url: String(url),
    } as unknown as NextRequest);
    const texto = await res.text();
    return { status: res.status, texto, body: JSON.parse(texto) };
  }

  /** Espera que a fila de e-mails acabe e que os estados fiquem gravados. */
  const filaVazia = () =>
    esperarPor(
      'fila de e-mails vazia',
      async () =>
        correio.activos === 0 &&
        (await db.notificacao.count({ where: { tenantId: { in: emCena.tenants }, estadoEnvio: 'PENDENTE' } })) === 0,
    );

  async function novaViatura(tenantId: string, docs: Array<{ validade: Date; estado?: EstadoDocumento; prazo?: number }>) {
    const v = await db.viatura.create({
      data: {
        tenantId,
        matricula: `M-${Math.random().toString(36).slice(2, 10)}`,
        marca: 'Toyota',
        modelo: 'Hilux',
        tipoViatura: 'LIGEIRO_MERCADORIAS',
        capacidade: '1000',
        unidadeCapacidade: 'KG',
        localActividade: 'Maputo',
        dataInicioActividade: new Date(0),
      },
    });
    const ids: string[] = [];
    for (const [i, d] of docs.entries()) {
      const doc = await db.documentoViatura.create({
        data: {
          tenantId,
          viaturaId: v.id,
          tipo: 'SEGURO',
          numero: `DOC-${i}`,
          dataEmissao: new Date(0),
          dataValidade: d.validade,
          entidadeEmissora: 'E',
          estado: d.estado ?? 'VALIDO',
          prazoAlertaDias: d.prazo ?? 30,
        },
      });
      ids.push(doc.id);
    }
    return { id: v.id, docs: ids };
  }

  async function novoMotorista(tenantId: string, validade: Date, estado: EstadoDocumento = 'VALIDO') {
    const m = await db.motorista.create({
      data: {
        tenantId,
        nomeCompleto: 'Motorista',
        contacto: '840000000',
        numeroCarta: 'C1',
        categoriaCarta: ['B'],
        dataEmissaoCarta: new Date(0),
        validadeCarta: daquiA(900),
        documentos: {
          create: {
            tenantId,
            tipo: 'CARTA_CONDUCAO',
            numero: 'CC-1',
            dataEmissao: new Date(0),
            dataValidade: validade,
            entidadeEmissora: 'INATTER',
            estado,
          },
        },
      },
      include: { documentos: true },
    });
    return { id: m.id, doc: m.documentos[0].id };
  }

  /** Um tenant em cena com `n` utilizadores que vêem a frota (e um que não vê). */
  async function tenantComFrota(n: number) {
    const tenantId = await novoTenant(db, plano);
    const us = await novosUtilizadores(db, tenantId, n);
    // Tem papel e permissões, mas nenhuma de frota: é ele que prova o filtro dos destinatários.
    const [semFrota] = await novosUtilizadores(db, tenantId, 1);
    await db.role.create({
      data: {
        tenantId,
        nome: 'SEM_FROTA',
        permissions: { create: { permissionId: outraPermissaoId } },
        users: { create: { userId: semFrota.id } },
      },
    });
    const role = await db.role.create({
      data: { tenantId, nome: 'FROTA', permissions: { create: { permissionId: permissaoId } } },
    });
    await db.userRole.createMany({ data: us.map((u) => ({ userId: u.id, roleId: role.id })) });
    emCena.tenants.push(tenantId);
    return { tenantId, us };
  }

  // ─── custo ─────────────────────────────────────────────────────────────────────────────────

  /** Metade dos alertas são viaturas com o documento expirado, metade motoristas com ele a expirar. */
  async function medir(tenants: number, alertas: number, utilizadores: number, comEmail: boolean) {
    emCena.tenants = [];
    correio.repor();
    for (let t = 0; t < tenants; t++) {
      const { tenantId, us } = await tenantComFrota(utilizadores);
      for (let a = 0; a < alertas; a++) {
        if (a % 2) await novoMotorista(tenantId, daquiA(5));
        else await novaViatura(tenantId, [{ validade: EXPIRADO }]);
      }
      if (!comEmail) {
        await db.preferenciaNotificacao.createMany({
          data: us.flatMap((u) =>
            (['DOCUMENTO_EXPIRADO', 'DOCUMENTO_PROXIMO_EXPIRAR'] as const).map((tipo) => ({
              tenantId, userId: u.id, tipo, canais: ['IN_APP' as const],
            })),
          ),
        });
      }
    }
    const total = tenants * alertas * utilizadores;
    consultas = 0;
    const r = await correr();
    if (comEmail) {
      await esperarPor('estados gravados', async () => {
        const { rows } = await fora.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM "Notificacao" WHERE "tenantId" = ANY($1) AND "estadoEnvio" = 'PENDENTE'`,
          [emCena.tenants],
        );
        return rows[0].n === 0;
      });
      await dormir(50); // o COMMIT da última leva já se viu; falta o driver contá-lo
    }
    const n = consultas;
    expect(r.status, r.texto).toBe(200);
    expect(r.body.data).toMatchObject({
      tenants,
      nErro: 0,
      totalViaturasActualizadas: (tenants * alertas) / 2,
      totalMotoristasActualizados: (tenants * alertas) / 2,
      totalNotificacoesEmitidas: total,
    });
    const onde = { tenantId: { in: emCena.tenants } };
    expect(await db.notificacao.count({ where: onde })).toBe(total);
    expect(await db.notificacao.count({ where: { ...onde, estadoEnvio: 'ENVIADO' } })).toBe(total);
    expect(correio.aceites).toHaveLength(comEmail ? total : 0);
    return n;
  }

  it('3 tenants × 10 alertas × 5 utilizadores: consultas = a·tenants + b, sem alertas nem utilizadores', async () => {
    const referencia = await medir(3, 10, 5, false);
    expect(await medir(3, 30, 5, false), '3× os alertas').toBe(referencia);
    expect(await medir(3, 10, 15, false), '3× os utilizadores').toBe(referencia);
    expect(await medir(3, 2, 1, false), 'o mínimo').toBe(referencia);

    const um = await medir(1, 10, 5, false);
    const dois = await medir(2, 10, 5, false);
    const porTenant = dois - um;
    expect(referencia - dois, 'linear nos tenants').toBe(porTenant);
    expect(porTenant).toBeLessThanOrEqual(25);

    // O envio custa um número fixo por leva de 50, e não por e-mail: 150 e-mails são 3 levas, 300 são 6.
    const envio150 = (await medir(3, 10, 5, true)) - referencia;
    const envio300 = (await medir(3, 20, 5, true)) - referencia;
    expect(envio300).toBe(envio150 * 2);
    expect(envio150).toBeLessThanOrEqual(150 / 10);
  }, 180_000);

  // ─── envio ─────────────────────────────────────────────────────────────────────────────────

  it('a resposta não espera pelo correio, e nunca há mais de 5 envios abertos entre tenants', async () => {
    for (let t = 0; t < 3; t++) {
      const { tenantId } = await tenantComFrota(4);
      await novaViatura(tenantId, [{ validade: EXPIRADO }]);
    }
    correio.reter = true;
    const r = await correr();
    expect(r.status).toBe(200);
    expect(r.body.data.totalNotificacoesEmitidas).toBe(12);
    expect(correio.aceites).toEqual([]);
    await esperarPor('5 envios abertos', () => correio.activos === 5);
    await dormir(200);
    expect(correio.activos).toBe(5);

    // Repetir com a fila ainda a correr não põe ninguém a receber duas vezes.
    expect((await correr()).status).toBe(200);
    correio.abrir();
    await filaVazia();
    expect(correio.maximo).toBe(5);
    expect(correio.aceites).toHaveLength(12);
    expect(new Set(correio.aceites.map((m) => m.para)).size).toBe(12);
  });

  // ─── falha de um tenant ────────────────────────────────────────────────────────────────────

  it.each([
    { onde: 'a gravar as notificações', tabela: 'Notificacao', operacao: 'INSERT' as const },
    { onde: 'a recalcular os estados', tabela: 'DocumentoViatura', operacao: 'UPDATE' as const },
  ])('um tenant falha $onde: os outros completam, 500 sem detalhe interno, e repetir completa só o que falta', async ({ tabela, operacao }) => {
    const ts: Array<Awaited<ReturnType<typeof tenantComFrota>>> = [];
    for (let t = 0; t < 3; t++) {
      ts.push(await tenantComFrota(2));
      await novaViatura(ts[t].tenantId, [{ validade: EXPIRADO }]);
    }
    const [antes, mau, depois] = ts;
    const emailsDe = (...quais: typeof ts) => quais.flatMap((t) => t.us.map((u) => u.email)).sort();
    const recebidos = () => correio.aceites.map((m) => m.para).sort();

    const r = await comEscritaAvariada(
      db,
      { tabela, operacao, quando: `NEW."tenantId" = '${mau.tenantId}'`, mensagem: 'pormenor-interno-755' },
      correr,
    );
    await filaVazia();

    expect(r.status).toBe(500);
    expect(r.body.error.code).toBe('ERRO_INTERNO');
    expect(r.texto).not.toMatch(/pormenor-interno|prisma|invocation|trigger|stack|\.ts\b/i);
    expect(r.body.data.nErro).toBe(1);
    expect(r.body.data.resultados.map((x: any) => [x.tenantId, x.erro, x.notificacoesEmitidas])).toEqual([
      [antes.tenantId, undefined, 2],
      [mau.tenantId, 'ERRO_INTERNO', 0],
      [depois.tenantId, undefined, 2],
    ]);
    expect(recebidos()).toEqual(emailsDe(antes, depois));
    expect(await db.notificacao.count({ where: { tenantId: mau.tenantId } })).toBe(0);

    const repetida = await correr();
    await filaVazia();
    expect(repetida.status, repetida.texto).toBe(200);
    expect(repetida.body.data.nErro).toBe(0);
    expect(repetida.body.error).toBeUndefined();
    expect(recebidos(), 'cada pessoa recebe uma vez').toEqual(emailsDe(antes, mau, depois));
    expect(await db.notificacao.count({ where: { tenantId: { in: emCena.tenants } } })).toBe(6);
  });

  it('o correio em baixo não falha a corrida: 200, notificações na app e FALHA registada', async () => {
    const { tenantId, us } = await tenantComFrota(3);
    await novaViatura(tenantId, [{ validade: EXPIRADO }]);
    correio.falhar = () => 'connect ECONNREFUSED';
    const r = await correr();
    await filaVazia();
    expect(r.status).toBe(200);
    const linhas = await db.notificacao.findMany({ where: { tenantId } });
    expect(linhas.map((l) => l.userId).sort()).toEqual(us.map((u) => u.id).sort());
    expect(new Set(linhas.map((l) => `${l.estadoEnvio}|${l.erroEnvio}`))).toEqual(new Set(['FALHA|connect ECONNREFUSED']));
  });

  // ─── alertas ───────────────────────────────────────────────────────────────────────────────

  it('dois documentos expirados da mesma viatura dão um alerta por pessoa; um a expirar é outro tipo', async () => {
    const { tenantId, us } = await tenantComFrota(2);
    const v = await novaViatura(tenantId, [{ validade: EXPIRADO }, { validade: EXPIRADO }, { validade: daquiA(5) }]);
    const r = await correr();
    await filaVazia();
    // A contagem da resposta é alertas × pessoas (como antes da #755); as linhas é que são uma por chave.
    expect(r.body.data.totalNotificacoesEmitidas).toBe(6);
    const linhas = await db.notificacao.findMany({ where: { tenantId } });
    expect(linhas.map((l) => `${l.userId}|${l.tipo}|${l.entidadeId}`).sort()).toEqual(
      us
        .flatMap((u) => ['DOCUMENTO_EXPIRADO', 'DOCUMENTO_PROXIMO_EXPIRAR'].map((t) => `${u.id}|${t}|${v.id}`))
        .sort(),
    );
    expect(correio.aceites).toHaveLength(4);
  });

  it('tenant sem ninguém com acesso à frota: recalcula, não notifica e responde 200', async () => {
    const { tenantId } = await tenantComFrota(0);
    const v = await novaViatura(tenantId, [{ validade: EXPIRADO }]);
    const r = await correr();
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ totalViaturasActualizadas: 1, totalNotificacoesEmitidas: 0 });
    expect((await db.documentoViatura.findUniqueOrThrow({ where: { id: v.docs[0] } })).estado).toBe('EXPIRADO');
    expect(await db.notificacao.count({ where: { tenantId } })).toBe(0);
  });

  it('recalcularEstadosDocumentos: cada documento no seu estado, só os errados se escrevem, só neste tenant', async () => {
    const { recalcularEstadosDocumentos } = await import('@/server/services/operacoes/alertas.service');
    const { runWithTenantContext } = await import('@/server/db/tenant-extension');
    const tenantId = await novoTenant(db, plano);
    const outro = await novoTenant(db, plano);

    // [validade, gravado, prazo, esperado]
    const casos: Array<[Date, EstadoDocumento, number, EstadoDocumento]> = [
      [EXPIRADO, 'VALIDO', 30, 'EXPIRADO'],
      [EXPIRADO, 'PROXIMO_EXPIRAR', 30, 'EXPIRADO'],
      [EXPIRADO, 'EXPIRADO', 30, 'EXPIRADO'],
      [daquiA(10), 'VALIDO', 30, 'PROXIMO_EXPIRAR'],
      [daquiA(10), 'EXPIRADO', 30, 'PROXIMO_EXPIRAR'],
      [daquiA(10), 'PROXIMO_EXPIRAR', 5, 'VALIDO'], // o prazo é de cada documento
      [daquiA(400), 'EXPIRADO', 30, 'VALIDO'],
      [daquiA(400), 'VALIDO', 30, 'VALIDO'],
    ];
    const v = await novaViatura(tenantId, casos.map(([validade, estado, prazo]) => ({ validade, estado, prazo })));
    const mExp = await novoMotorista(tenantId, EXPIRADO, 'VALIDO');
    const mProx = await novoMotorista(tenantId, daquiA(5), 'EXPIRADO');
    const mOk = await novoMotorista(tenantId, daquiA(400), 'VALIDO');
    const alheia = await novaViatura(outro, [{ validade: EXPIRADO }]);
    const mAlheio = await novoMotorista(outro, EXPIRADO, 'VALIDO');
    const marca = new Date('2020-01-01T00:00:00Z');
    await db.$executeRaw`UPDATE "DocumentoViatura" SET "updatedAt" = ${marca} WHERE "tenantId" IN (${tenantId}, ${outro})`;

    const r = await runWithTenantContext({ tenantId, userId: 'sistema' }, () => recalcularEstadosDocumentos({ tenantId }));
    expect(r).toEqual({ viaturasActualizadas: 6, motoristasActualizados: 2 });

    const docs = new Map((await db.documentoViatura.findMany({ where: { tenantId } })).map((d) => [d.id, d]));
    expect(v.docs.map((id) => docs.get(id)!.estado)).toEqual(casos.map((c) => c[3]));
    expect(v.docs.map((id) => docs.get(id)!.updatedAt.getTime() !== marca.getTime())).toEqual(casos.map((c) => c[1] !== c[3]));
    const deMotorista = new Map((await db.documentoMotorista.findMany()).map((d) => [d.id, d.estado]));
    expect([mExp, mProx, mOk, mAlheio].map((m) => deMotorista.get(m.doc))).toEqual([
      'EXPIRADO', 'PROXIMO_EXPIRAR', 'VALIDO', 'VALIDO',
    ]);
    expect((await db.documentoViatura.findUniqueOrThrow({ where: { id: alheia.docs[0] } })).estado).toBe('VALIDO');

    // A segunda passagem não tem nada a escrever.
    expect(
      await runWithTenantContext({ tenantId, userId: 'sistema' }, () => recalcularEstadosDocumentos({ tenantId })),
    ).toEqual({ viaturasActualizadas: 0, motoristasActualizados: 0 });
  });
});
