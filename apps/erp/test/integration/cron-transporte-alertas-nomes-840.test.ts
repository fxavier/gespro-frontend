/**
 * Oráculo da issue #840 — os avisos do cron `/api/cron/transporte-alertas` identificam a viatura pela
 * matrícula (com marca e modelo) e o motorista pelo nome, e nunca mostram um id interno.
 * Escrito pelo verificador; quem implementa não altera este ficheiro.
 *
 * Contrato (sobre o que o utilizador lê — `Notificacao.titulo`, `Notificacao.mensagem` e o assunto do
 * e-mail; `entidadeId` é ligação interna e continua a ser o id):
 *   - viatura: título «<marca> <modelo> (<matrícula>)», mensagem começa por «Viatura <matrícula>:»;
 *   - motorista: título = nome completo, mensagem começa por «Motorista <nome>:»;
 *   - nenhum desses textos contém o id da viatura, do motorista ou de qualquer documento.
 *
 * O handler é o REAL. Só se dobram o envio (`correio-755`) e a LISTA de tenants, filtrada à deste
 * ficheiro (a base é partilhada com os outros ficheiros da corrida).
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EstadoDocumento, PrismaClient } from '@prisma/client';
import type { NextRequest } from 'next/server';
import { correio, esperarPor, novoPlano, novosUtilizadores, novoTenant } from './helpers/correio-755';

const emCena = vi.hoisted(() => ({ tenants: [] as string[] }));

vi.mock('@/server/email', async () => ({
  emailProvider: (await import('./helpers/correio-755')).correio,
}));
vi.mock('@/server/provisioning/tenants-com-acesso', async (original) => {
  const real = await original<typeof import('@/server/provisioning/tenants-com-acesso')>();
  return {
    listarTenantsComAcesso: async () =>
      (await real.listarTenantsComAcesso()).filter((t) => emCena.tenants.includes(t.id)),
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

describe.skipIf(skip)('#840 — avisos de transporte com matrícula e nome, sem ids (DB efémera)', () => {
  let db: PrismaClient;
  let GET: (req: NextRequest) => Promise<Response>;
  let plano: string;
  let permissaoId: string;

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    process.env.CRON_SECRET = 'segredo-840';
    ({ GET } = await import('@/app/api/cron/transporte-alertas/route'));
    plano = await novoPlano(db); // todos os módulos, TRANSPORTE incluído
    permissaoId = (
      await db.permission.upsert({
        where: { code: 'transporte:viatura:listar' },
        create: { code: 'transporte:viatura:listar' },
        update: {},
      })
    ).id;
  });

  afterEach(async () => {
    correio.abrir();
    await esperarPor('correio parado', () => correio.activos === 0);
  });

  async function correr() {
    const url = new URL('http://localhost/api/cron/transporte-alertas');
    const res = await GET({
      method: 'GET',
      headers: new Headers({ authorization: 'Bearer segredo-840' }),
      nextUrl: url,
      url: String(url),
    } as unknown as NextRequest);
    const texto = await res.text();
    return { status: res.status, texto, body: JSON.parse(texto) };
  }

  async function novaViatura(
    tenantId: string,
    v: { matricula: string; marca: string; modelo: string },
    docs: Array<{ numero: string; validade: Date }>,
  ) {
    const viatura = await db.viatura.create({
      data: {
        tenantId,
        ...v,
        tipoViatura: 'LIGEIRO_MERCADORIAS',
        capacidade: '1000',
        unidadeCapacidade: 'KG',
        localActividade: 'Maputo',
        dataInicioActividade: new Date(0),
        documentos: {
          create: docs.map((d) => ({
            tenantId,
            tipo: 'SEGURO' as const,
            numero: d.numero,
            dataEmissao: new Date(0),
            dataValidade: d.validade,
            entidadeEmissora: 'Seguradora',
            estado: 'VALIDO' as EstadoDocumento, // o cron recalcula
            prazoAlertaDias: 30,
          })),
        },
      },
      include: { documentos: true },
    });
    return { id: viatura.id, docs: viatura.documentos.map((d) => d.id) };
  }

  async function novoMotorista(tenantId: string, nomeCompleto: string, numero: string, validade: Date) {
    const m = await db.motorista.create({
      data: {
        tenantId,
        nomeCompleto,
        contacto: '840000000',
        numeroCarta: numero,
        categoriaCarta: ['B'],
        dataEmissaoCarta: new Date(0),
        validadeCarta: daquiA(900),
        documentos: {
          create: {
            tenantId,
            tipo: 'CARTA_CONDUCAO',
            numero,
            dataEmissao: new Date(0),
            dataValidade: validade,
            entidadeEmissora: 'INATTER',
            estado: 'VALIDO',
          },
        },
      },
      include: { documentos: true },
    });
    return { id: m.id, docs: m.documentos.map((d) => d.id) };
  }

  it('títulos, mensagens e assuntos dizem a matrícula e o nome, e nenhum traz um id interno', async () => {
    const tenantId = await novoTenant(db, plano);
    const [u] = await novosUtilizadores(db, tenantId, 1);
    await db.role.create({
      data: {
        tenantId,
        nome: 'FROTA',
        permissions: { create: { permissionId: permissaoId } },
        users: { create: { userId: u.id } },
      },
    });
    emCena.tenants = [tenantId];
    correio.repor();

    const hilux = await novaViatura(
      tenantId,
      { matricula: 'AAB-840-MC', marca: 'Toyota', modelo: 'Hilux' },
      [{ numero: 'SEG-840-1', validade: EXPIRADO }],
    );
    const canter = await novaViatura(
      tenantId,
      { matricula: 'ACD-841-MP', marca: 'Mitsubishi', modelo: 'Canter' },
      [{ numero: 'SEG-840-2', validade: daquiA(5) }],
    );
    const joao = await novoMotorista(tenantId, 'João Macuácua', 'CC-840-1', EXPIRADO);
    const ana = await novoMotorista(tenantId, 'Ana Cossa', 'CC-840-2', daquiA(5));

    const r = await correr();
    expect(r.status, r.texto).toBe(200);
    await esperarPor(
      'e-mails enviados',
      async () =>
        correio.activos === 0 &&
        (await db.notificacao.count({ where: { tenantId, estadoEnvio: 'PENDENTE' } })) === 0,
    );

    const linhas = await db.notificacao.findMany({
      where: { tenantId },
      select: { tipo: true, titulo: true, mensagem: true, entidadeId: true },
    });
    const porEntidade = new Map(linhas.map((l) => [l.entidadeId, l]));
    expect(linhas).toHaveLength(4);

    // Viaturas: marca, modelo e matrícula no título; a matrícula na mensagem.
    expect(porEntidade.get(hilux.id)).toMatchObject({
      tipo: 'DOCUMENTO_EXPIRADO',
      titulo: 'Toyota Hilux (AAB-840-MC)',
    });
    expect(porEntidade.get(hilux.id)!.mensagem).toMatch(/^Viatura AAB-840-MC: SEGURO \(nº SEG-840-1\) expirou em /);
    expect(porEntidade.get(canter.id)).toMatchObject({
      tipo: 'DOCUMENTO_PROXIMO_EXPIRAR',
      titulo: 'Mitsubishi Canter (ACD-841-MP)',
    });
    expect(porEntidade.get(canter.id)!.mensagem).toMatch(/^Viatura ACD-841-MP: SEGURO \(nº SEG-840-2\) expira em /);

    // Motoristas: o nome no título e na mensagem.
    expect(porEntidade.get(joao.id)).toMatchObject({ tipo: 'DOCUMENTO_EXPIRADO', titulo: 'João Macuácua' });
    expect(porEntidade.get(joao.id)!.mensagem).toMatch(/^Motorista João Macuácua: CARTA_CONDUCAO \(nº CC-840-1\) expirou em /);
    expect(porEntidade.get(ana.id)).toMatchObject({ tipo: 'DOCUMENTO_PROXIMO_EXPIRAR', titulo: 'Ana Cossa' });
    expect(porEntidade.get(ana.id)!.mensagem).toMatch(/^Motorista Ana Cossa: CARTA_CONDUCAO \(nº CC-840-2\) expira em /);

    // Nenhum id interno em nada do que o utilizador lê (na app ou no assunto do e-mail).
    const ids = [hilux, canter, joao, ana].flatMap((e) => [e.id, ...e.docs]);
    const lidos = [
      ...linhas.flatMap((l) => [l.titulo, l.mensagem]),
      ...correio.aceites.map((m) => m.assunto),
    ];
    expect(correio.aceites).toHaveLength(4);
    for (const texto of lidos) {
      for (const id of ids) expect(texto, `«${texto}» mostra o id ${id}`).not.toContain(id);
    }
  });
});
