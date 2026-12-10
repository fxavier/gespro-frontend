/**
 * Oráculo da issue #758 (RES-07) — reenvio dos e-mails de notificação, contra Postgres real.
 * Escrito pelo verificador; quem implementa não altera este ficheiro.
 *
 * Contrato (critérios da issue + desenho aceite):
 *   1. o SMTP falha uma vez e o e-mail sai na corrida seguinte do varredor
 *      (`reprocessarNotificacoes` / `GET /api/cron/despachar-notificacoes`), depois da espera;
 *   2. uma PENDENTE com mais de 10 min e sem reserva é retomada; com 9 min não. Uma reserva
 *      expirada é retomada; uma viva não;
 *   3. espera de 5 min × 4^(k−1) depois da k.ª falha; à 5.ª falha, ou sem e-mail, a FALHA é
 *      definitiva (`proximaTentativaEm` NULL) e nunca mais se tenta; FALHA antigas (NULL, de antes
 *      da migração) não ressuscitam; nada com mais de 7 dias; no máximo 500 por corrida;
 *   4. nunca há dois envios ao mesmo tempo da mesma notificação: despacho normal × varredor e
 *      varredor × varredor (corridas deterministas: o árbitro segura a linha e só a liberta depois
 *      de ver o bloqueio em `pg_stat_activity`);
 *   5. uma falha tardia (de uma reserva que expirou) não desfaz um ENVIADO;
 *   6. a rota: 401 sem bearer, 200 com as contagens, 409 com outra corrida em curso, 500 (com os
 *      dados) se o desfecho de uma leva não ficar gravado.
 *
 * O varredor é de todos os tenants: as notificações por entregar deixadas por outros ficheiros da
 * suite são empurradas para fora da janela de 7 dias antes de cada teste, e os e-mails contam-se
 * pelo domínio deste ficheiro (`@758.test.mz`).
 *
 * Tempos medidos na base (`now() AT TIME ZONE 'UTC'`), como o serviço: nunca o relógio do JS.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { PrismaClient } from '@prisma/client';
import { comEscritaAvariada, correio, esperarPor, novoPlano, novoTenant } from './helpers/correio-755';
import { criarArbitro } from './helpers/corrida';

vi.mock('@/server/email', async () => ({
  emailProvider: (await import('./helpers/correio-755')).correio,
}));

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

const SEGREDO = `segredo-758-${randomUUID()}`;
const ROTA = '/api/cron/despachar-notificacoes';
const DOMINIO = '@758.test.mz';

/** Literais da issue e do desenho aceite — de propósito, não importados do serviço. */
const LIMIAR_MIN = 10;
const MAX_TENTATIVAS = 5;
const ESPERAS_MIN = [5, 20, 80, 320];
const MAX_POR_CORRIDA = 500;

type Linha = {
  id: string;
  estadoEnvio: string;
  tentativas: number;
  erroEnvio: string | null;
  enviadoEm: Date | null;
  /** Minutos de agora (na base) até `proximaTentativaEm`; null se a coluna é NULL. */
  faltaMin: number | null;
};

describe.skipIf(skip)('#758 — reenvio de e-mails de notificação (DB efémera, Testcontainers)', () => {
  let db: PrismaClient;
  let arbitro: any;
  let svc: typeof import('@/server/services/plataforma/notificacao.service');
  let GET: (req: NextRequest) => Promise<Response>;
  let plano: string;
  let tenantId: string;

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    svc = await import('@/server/services/plataforma/notificacao.service');
    process.env.CRON_SECRET = SEGREDO;
    ({ GET } = (await import('@/app/api/cron/despachar-notificacoes/route')) as any);
    arbitro = criarArbitro();
    plano = await novoPlano(db);
  });

  afterAll(async () => {
    await arbitro?.$disconnect();
  });

  beforeEach(async () => {
    correio.repor();
    tenantId = await novoTenant(db, plano);
    // O que outros tenants deixaram por entregar fica fora da janela do varredor.
    await db.$executeRaw`
      UPDATE "Notificacao" SET "createdAt" = "createdAt" - interval '30 days'
       WHERE "tenantId" <> ${tenantId} AND "estadoEnvio" <> 'ENVIADO'
         AND "createdAt" > (now() AT TIME ZONE 'UTC') - interval '30 days'`;
  });

  afterEach(async () => {
    correio.abrir();
    await esperarPor('correio parado', () => correio.activos === 0);
  });

  // ─── fixtures ─────────────────────────────────────────────────────────────────────────────

  async function utilizadores(n: number) {
    return db.user.createManyAndReturn({
      data: Array.from({ length: n }, (_, i) => {
        const u = randomUUID();
        return { tenantId, ativo: true, nome: `U${i}`, email: `${u}${DOMINIO}`, keycloakSub: u };
      }),
      select: { id: true, email: true },
    });
  }

  /** `n` notificações com e-mail por enviar (PENDENTE, nunca reservadas), de um só utilizador. */
  async function porEnviar(n = 1): Promise<{ email: string; ids: string[] }> {
    const [u] = await utilizadores(1);
    const r = await svc.notificacaoService.emitirEmLote(
      Array.from({ length: n }, (_, i) => ({
        userId: u.id,
        tipo: 'DOCUMENTO_EXPIRADO' as const,
        titulo: `aviso ${i}`,
        mensagem: 'mensagem',
        entidadeTipo: 'TESTE_758',
        entidadeId: `e${i}-${randomUUID()}`,
      })),
      { tenantId },
    );
    expect(r.porDespachar).toHaveLength(n);
    return { email: u.email, ids: r.porDespachar };
  }

  /** Mexe nas colunas por SQL: `idadeMin` recua o `createdAt`; `proximaMin` é relativo a agora. */
  async function fixar(
    id: string,
    o: { idadeMin?: number; proximaMin?: number | null; estado?: 'PENDENTE' | 'FALHA'; tentativas?: number },
  ) {
    if (o.idadeMin !== undefined)
      await db.$executeRaw`UPDATE "Notificacao" SET "createdAt" = (now() AT TIME ZONE 'UTC') - make_interval(mins => ${o.idadeMin}::int) WHERE id = ${id}`;
    if (o.proximaMin === null) await db.$executeRaw`UPDATE "Notificacao" SET "proximaTentativaEm" = NULL WHERE id = ${id}`;
    else if (o.proximaMin !== undefined)
      await db.$executeRaw`UPDATE "Notificacao" SET "proximaTentativaEm" = (now() AT TIME ZONE 'UTC') + make_interval(mins => ${o.proximaMin}::int) WHERE id = ${id}`;
    if (o.estado) await db.$executeRaw`UPDATE "Notificacao" SET "estadoEnvio" = ${o.estado}::"EstadoEnvio" WHERE id = ${id}`;
    if (o.tentativas !== undefined) await db.$executeRaw`UPDATE "Notificacao" SET "tentativas" = ${o.tentativas}::int WHERE id = ${id}`;
  }

  /** Torna vencida a próxima tentativa (ou a reserva) de `id`. */
  const vencer = (id: string) => fixar(id, { proximaMin: -1 });

  async function ler(id: string): Promise<Linha> {
    const [l] = await db.$queryRaw<Linha[]>`
      SELECT id, "estadoEnvio"::text AS "estadoEnvio", tentativas, "erroEnvio", "enviadoEm",
             round(extract(epoch FROM "proximaTentativaEm" - (now() AT TIME ZONE 'UTC')) / 60.0, 2)::float8 AS "faltaMin"
        FROM "Notificacao" WHERE id = ${id}`;
    return l;
  }

  const enviadosPara = (email: string) => correio.aceites.filter((m) => m.para === email).length;
  const meus = () => correio.aceites.filter((m) => m.para.endsWith(DOMINIO)).length;

  function pedido(comAuth = true) {
    const headers = new Headers();
    if (comAuth) headers.set('authorization', `Bearer ${SEGREDO}`);
    return new NextRequest(new URL(ROTA, 'http://localhost:3000'), { method: 'GET', headers });
  }

  /** A espera, em minutos, bate com o esperado (tolerância de 30 s para o tempo do teste). */
  const esperaDe = (l: Linha, min: number) => {
    expect(l.faltaMin, `espera de ${min} min`).not.toBeNull();
    expect(l.faltaMin!).toBeGreaterThan(min - 0.5);
    expect(l.faltaMin!).toBeLessThanOrEqual(min + 0.01);
  };

  // ─── 1. critério de aceitação: falha uma vez, sai na corrida seguinte ──────────────────────

  it('aceitação 1: o SMTP falha uma vez → FALHA com espera de 5 min; antes dela nada; depois, a rota envia-o uma vez', async () => {
    const { email, ids } = await porEnviar(1);
    const [id] = ids;
    let falhas = 0;
    correio.falhar = ({ para }) => (para === email && falhas++ === 0 ? '421 servidor ocupado' : null);

    await svc.despacharNotificacoes(ids);
    let l = await ler(id);
    expect([l.estadoEnvio, l.tentativas, l.erroEnvio]).toEqual(['FALHA', 1, '421 servidor ocupado']);
    esperaDe(l, ESPERAS_MIN[0]);
    expect(correio.tentativas).toBe(1);

    // Antes da hora: nem o varredor nem o despacho normal lhe tocam.
    await svc.reprocessarNotificacoes();
    await svc.despacharNotificacoes(ids);
    expect(correio.tentativas).toBe(1);
    expect((await ler(id)).tentativas).toBe(1);

    await vencer(id);
    const res = await GET(pedido());
    expect(res.status).toBe(200);
    const corpo = await res.json();
    expect(corpo.data).toMatchObject({ reservadas: 1, enviadas: 1, falhadas: 0, porRegistar: 0 });

    l = await ler(id);
    expect([l.estadoEnvio, l.tentativas, l.erroEnvio, l.faltaMin, l.enviadoEm !== null]).toEqual([
      'ENVIADO', 2, null, null, true,
    ]);
    expect(enviadosPara(email)).toBe(1);

    // Idempotente: a corrida seguinte não reenvia.
    const r2 = await (await GET(pedido())).json();
    expect(r2.data.reservadas).toBe(0);
    expect(enviadosPara(email)).toBe(1);
  });

  // ─── 2. critério de aceitação: PENDENTE abandonadas ────────────────────────────────────────

  it(`aceitação 2: PENDENTE sem reserva com mais de ${LIMIAR_MIN} min retoma-se, com 9 min não; reserva expirada sim, viva não`, async () => {
    const { email, ids } = await porEnviar(4);
    const [velha, nova, expirada, viva] = ids;
    await fixar(velha, { idadeMin: 11 });
    await fixar(nova, { idadeMin: 9 });
    await fixar(expirada, { idadeMin: 40, proximaMin: -1, tentativas: 1 });
    await fixar(viva, { idadeMin: 40, proximaMin: 20, tentativas: 1 });

    const r = await svc.reprocessarNotificacoes();
    expect(r).toMatchObject({ reservadas: 2, enviadas: 2, falhadas: 0, porRegistar: 0 });
    expect(enviadosPara(email)).toBe(2);

    expect(await ler(velha)).toMatchObject({ estadoEnvio: 'ENVIADO', tentativas: 1 });
    expect(await ler(expirada)).toMatchObject({ estadoEnvio: 'ENVIADO', tentativas: 2 });
    expect(await ler(nova)).toMatchObject({ estadoEnvio: 'PENDENTE', tentativas: 0, faltaMin: null });
    const lv = await ler(viva);
    expect([lv.estadoEnvio, lv.tentativas]).toEqual(['PENDENTE', 1]);
    expect(lv.faltaMin!).toBeGreaterThan(19);
  });

  // ─── 3. espera crescente e falhas definitivas ──────────────────────────────────────────────

  it(`espera 5 → 20 → 80 → 320 min; à ${MAX_TENTATIVAS}.ª falha é definitiva e nunca mais se tenta`, async () => {
    const { email, ids } = await porEnviar(1);
    const [id] = ids;
    correio.falhar = ({ para }) => (para === email ? '421 sempre' : null);

    await svc.despacharNotificacoes(ids);
    for (let k = 1; k <= MAX_TENTATIVAS; k++) {
      const l = await ler(id);
      expect([l.estadoEnvio, l.tentativas], `depois da ${k}.ª falha`).toEqual(['FALHA', k]);
      if (k < MAX_TENTATIVAS) esperaDe(l, ESPERAS_MIN[k - 1]);
      else expect(l.faltaMin, 'à última falha não há próxima tentativa').toBeNull();
      if (k < MAX_TENTATIVAS) {
        await vencer(id);
        await svc.reprocessarNotificacoes();
      }
    }
    expect(correio.tentativas).toBe(MAX_TENTATIVAS);

    // Mesmo com uma data vencida escrita à mão, 5 tentativas gastas não se repetem.
    await vencer(id);
    await svc.reprocessarNotificacoes();
    await svc.despacharNotificacoes(ids);
    expect(correio.tentativas).toBe(MAX_TENTATIVAS);
    expect((await ler(id)).tentativas).toBe(MAX_TENTATIVAS);
  });

  it('com 4 tentativas gastas ainda há uma; com 5 não', async () => {
    const { email, ids } = await porEnviar(2);
    const [quatro, cinco] = ids;
    for (const [id, t] of [[quatro, 4], [cinco, 5]] as const)
      await fixar(id, { estado: 'FALHA', tentativas: t, proximaMin: -1, idadeMin: 600 });

    const r = await svc.reprocessarNotificacoes();
    expect(r.reservadas).toBe(1);
    expect(enviadosPara(email)).toBe(1);
    expect(await ler(quatro)).toMatchObject({ estadoEnvio: 'ENVIADO', tentativas: 5 });
    expect(await ler(cinco)).toMatchObject({ estadoEnvio: 'FALHA', tentativas: 5 });
  });

  it('destinatário sem e-mail: FALHA definitiva à primeira', async () => {
    const { ids } = await porEnviar(1);
    const [id] = ids;
    // O utilizador desapareceu (FK escalar): não há e-mail a quem enviar.
    await db.$executeRaw`UPDATE "Notificacao" SET "userId" = ${`sem-${randomUUID()}`} WHERE id = ${id}`;

    await svc.despacharNotificacoes(ids);
    const l = await ler(id);
    expect([l.estadoEnvio, l.tentativas, l.faltaMin]).toEqual(['FALHA', 1, null]);
    expect(l.erroEnvio).toMatch(/sem email/i);

    await fixar(id, { idadeMin: 30 });
    expect((await svc.reprocessarNotificacoes()).reservadas).toBe(0);
    expect((await ler(id)).tentativas).toBe(1);
  });

  it('FALHA anteriores à migração (tentativas 0, sem data) não ressuscitam', async () => {
    const { email, ids } = await porEnviar(1);
    await fixar(ids[0], { estado: 'FALHA', tentativas: 0, proximaMin: null, idadeMin: 120 });
    expect((await svc.reprocessarNotificacoes()).reservadas).toBe(0);
    expect(enviadosPara(email)).toBe(0);
    expect(await ler(ids[0])).toMatchObject({ estadoEnvio: 'FALHA', tentativas: 0, faltaMin: null });
  });

  it('nada com mais de 7 dias: nem PENDENTE abandonada, nem FALHA vencida, nem reserva expirada', async () => {
    const { email, ids } = await porEnviar(4);
    const oitoDias = 8 * 24 * 60;
    await fixar(ids[0], { idadeMin: oitoDias });
    await fixar(ids[1], { idadeMin: oitoDias, estado: 'FALHA', tentativas: 1, proximaMin: -1 });
    await fixar(ids[2], { idadeMin: oitoDias, tentativas: 1, proximaMin: -1 });
    // Controlo: a 6 dias ainda se retoma.
    await fixar(ids[3], { idadeMin: 6 * 24 * 60, estado: 'FALHA', tentativas: 1, proximaMin: -1 });

    expect((await svc.reprocessarNotificacoes()).reservadas).toBe(1);
    expect(enviadosPara(email)).toBe(1);
    expect((await ler(ids[3])).estadoEnvio).toBe('ENVIADO');
    for (const id of ids.slice(0, 3)) expect((await ler(id)).estadoEnvio).not.toBe('ENVIADO');
  });

  it(`no máximo ${MAX_POR_CORRIDA} por corrida; o resto sai na seguinte`, async () => {
    const n = MAX_POR_CORRIDA + 20;
    const { email, ids } = await porEnviar(n);
    await db.$executeRaw`
      UPDATE "Notificacao" SET "createdAt" = (now() AT TIME ZONE 'UTC') - interval '1 hour'
       WHERE "tenantId" = ${tenantId}`;

    const r1 = await svc.reprocessarNotificacoes();
    expect(r1).toMatchObject({ reservadas: MAX_POR_CORRIDA, enviadas: MAX_POR_CORRIDA });
    expect(enviadosPara(email)).toBe(MAX_POR_CORRIDA);
    const r2 = await svc.reprocessarNotificacoes();
    expect(r2).toMatchObject({ reservadas: 20, enviadas: 20 });
    expect(enviadosPara(email)).toBe(n);
    expect(await db.notificacao.count({ where: { id: { in: ids }, estadoEnvio: 'ENVIADO' } })).toBe(n);
  }, 120_000);

  // ─── 4. nunca dois envios da mesma notificação ─────────────────────────────────────────────

  it('corrida: despacho normal × varredor sobre uma PENDENTE abandonada — um só e-mail, uma só tentativa', async () => {
    const { email, ids } = await porEnviar(1);
    const [id] = ids;
    await fixar(id, { idadeMin: 11 });

    // O árbitro segura a linha; os dois arrancam juntos. O despacho normal tem de ficar à espera
    // dela; o varredor (`SKIP LOCKED`) tem de acabar SEM esperar — ainda com a linha segura.
    let despacho!: Promise<void>;
    let varredor!: Promise<{ reservadas: number }>;
    await arbitro.$transaction(
      async (tx: any) => {
        await tx.$queryRaw`SELECT id FROM "Notificacao" WHERE id = ${id} FOR UPDATE`;
        let varredorAcabou = false;
        despacho = svc.despacharNotificacoes(ids);
        varredor = svc.reprocessarNotificacoes();
        varredor.then(() => (varredorAcabou = true), () => (varredorAcabou = true));
        await esperarPor('despacho bloqueado e varredor acabado, com a linha segura', async () => {
          const [{ c }] = await arbitro.$queryRaw<{ c: number }[]>`
            SELECT count(*)::int AS c FROM pg_stat_activity
             WHERE wait_event_type = 'Lock' AND datname = current_database()`;
          return c >= 1 && varredorAcabou;
        });
      },
      { timeout: 60_000 },
    );
    expect((await varredor).reservadas).toBe(0);
    await despacho;

    expect(enviadosPara(email)).toBe(1);
    expect(await ler(id)).toMatchObject({ estadoEnvio: 'ENVIADO', tentativas: 1 });
  });

  it('corrida: uma reserva tomada enquanto o despacho espera pela linha — o despacho já não envia', async () => {
    const { email, ids } = await porEnviar(1);
    const [id] = ids;
    await fixar(id, { idadeMin: 11 });

    // O árbitro faz o papel de outro processo que reservou a linha: reavaliado o WHERE depois do
    // commit, o despacho tem de ver a reserva viva e largá-la.
    let corrida!: Promise<void>;
    await arbitro.$transaction(
      async (tx: any) => {
        await tx.$executeRaw`
          UPDATE "Notificacao" SET "tentativas" = "tentativas" + 1,
                 "proximaTentativaEm" = (now() AT TIME ZONE 'UTC') + interval '30 minutes'
           WHERE id = ${id}`;
        corrida = svc.despacharNotificacoes(ids);
        let terminou = false;
        corrida.then(() => (terminou = true));
        await esperarPor('despacho bloqueado na linha', async () => {
          if (terminou) return true;
          const [{ c }] = await arbitro.$queryRaw<{ c: number }[]>`
            SELECT count(*)::int AS c FROM pg_stat_activity
             WHERE wait_event_type = 'Lock' AND datname = current_database()`;
          return c >= 1;
        });
        expect(terminou, 'o despacho tinha de esperar pela tranca').toBe(false);
      },
      { timeout: 60_000 },
    );
    await corrida;
    expect(enviadosPara(email)).toBe(0);
    expect(await ler(id)).toMatchObject({ estadoEnvio: 'PENDENTE', tentativas: 1 });
  });

  it('um envio em curso (reserva viva) não volta a sair: nem pelo despacho normal, nem por outro varredor', async () => {
    const { email, ids } = await porEnviar(3);
    for (const id of ids) await fixar(id, { idadeMin: 11 });

    correio.reter = true;
    const primeiro = svc.reprocessarNotificacoes();
    await esperarPor('3 envios retidos', () => correio.retidos.length === 3);

    // Reservas vivas: o despacho normal e um segundo varredor não lhes tocam.
    await svc.despacharNotificacoes(ids);
    const segundo = await svc.reprocessarNotificacoes();
    expect(segundo.reservadas).toBe(0);
    expect(correio.tentativas).toBe(3);

    correio.abrir();
    expect((await primeiro).enviadas).toBe(3);
    expect(enviadosPara(email)).toBe(3);
    for (const id of ids) expect(await ler(id)).toMatchObject({ estadoEnvio: 'ENVIADO', tentativas: 1 });
  });

  it('dois varredores em simultâneo sobre 120 vencidas: cada e-mail sai uma vez', async () => {
    const { email, ids } = await porEnviar(120);
    await db.$executeRaw`
      UPDATE "Notificacao" SET "createdAt" = (now() AT TIME ZONE 'UTC') - interval '1 hour'
       WHERE "tenantId" = ${tenantId}`;
    const [a, b] = await Promise.all([svc.reprocessarNotificacoes(), svc.reprocessarNotificacoes()]);
    expect(a.reservadas + b.reservadas).toBe(120);
    expect(enviadosPara(email)).toBe(120);
    expect(new Set(correio.aceites.filter((m) => m.para === email).map((m) => m.assunto)).size).toBe(120);
    const t = await db.notificacao.groupBy({ by: ['tentativas'], where: { id: { in: ids } }, _count: true });
    expect(t).toEqual([{ tentativas: 1, _count: 120 }]);
  }, 120_000);

  // ─── 5. uma falha tardia não desfaz um ENVIADO ─────────────────────────────────────────────

  it('a reserva expira a meio de um envio, o varredor entrega; a falha tardia do primeiro não apaga o ENVIADO', async () => {
    const { email, ids } = await porEnviar(1);
    const [id] = ids;
    correio.reter = true;

    const lento = svc.despacharNotificacoes(ids);
    await esperarPor('1.º envio retido', () => correio.retidos.length === 1);
    await vencer(id); // o processo do 1.º envio «demorou mais do que a reserva»

    const varredor = svc.reprocessarNotificacoes();
    await esperarPor('2.º envio retido', () => correio.retidos.length === 2);
    // Entrega primeiro o do varredor…
    correio.falhar = () => null;
    correio.retidos.splice(1, 1)[0]();
    expect((await varredor).enviadas).toBe(1);
    expect(await ler(id)).toMatchObject({ estadoEnvio: 'ENVIADO', tentativas: 2 });

    // …e só depois o 1.º acaba, a falhar.
    correio.falhar = () => '421 tarde demais';
    correio.libertar();
    await lento;
    const l = await ler(id);
    expect([l.estadoEnvio, l.erroEnvio, l.faltaMin]).toEqual(['ENVIADO', null, null]);
    expect(enviadosPara(email)).toBe(1);
  });

  // ─── 6. a rota ─────────────────────────────────────────────────────────────────────────────

  it('rota: 401 sem bearer, e não envia nada', async () => {
    const { email, ids } = await porEnviar(1);
    await fixar(ids[0], { idadeMin: 11 });
    const res = await GET(pedido(false));
    expect(res.status).toBe(401);
    expect(enviadosPara(email)).toBe(0);
    expect((await ler(ids[0])).tentativas).toBe(0);
  });

  it('rota: 409 com outra corrida em curso, e não envia nada', async () => {
    const { email, ids } = await porEnviar(1);
    await fixar(ids[0], { idadeMin: 11 });
    let status = 0;
    await arbitro.$transaction(
      async (tx: any) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('cron:' || ${ROTA}))`;
        status = (await GET(pedido())).status;
      },
      { timeout: 60_000 },
    );
    expect(status).toBe(409);
    expect(enviadosPara(email)).toBe(0);
    expect(meus()).toBe(0);
  });

  it('rota: 500 com os dados quando o desfecho de uma leva não fica gravado; a reserva segura-a até expirar', async () => {
    const { email, ids } = await porEnviar(1);
    const [id] = ids;
    await fixar(id, { idadeMin: 11 });

    const res = await comEscritaAvariada(
      db,
      { tabela: 'Notificacao', operacao: 'UPDATE', quando: `NEW.id = '${id}' AND NEW."estadoEnvio" <> 'PENDENTE'`, mensagem: 'avaria 758' },
      () => GET(pedido()),
    );
    expect(res.status).toBe(500);
    const corpo = await res.json();
    expect(corpo.data).toMatchObject({ reservadas: 1, porRegistar: 1 });
    expect(enviadosPara(email)).toBe(1);

    const l = await ler(id);
    expect([l.estadoEnvio, l.tentativas]).toEqual(['PENDENTE', 1]);
    expect(l.faltaMin!).toBeGreaterThan(29);
    // Com a reserva viva, a corrida seguinte não repete o e-mail.
    expect((await (await GET(pedido())).json()).data.reservadas).toBe(0);
    expect(enviadosPara(email)).toBe(1);
  });
});
