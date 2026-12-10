/**
 * Oráculo da issue #755 — emissão de notificações em lote e envio com tecto, contra Postgres real.
 * Escrito pelo verificador; quem implementa não altera este ficheiro.
 *
 * Contrato:
 *   - `emitirEmLote` e `emitir` aplicam as mesmas regras: módulo do tipo ACTIVO, destinatário activo e
 *     DESTE tenant, uma por dia e por tipo + entidade + utilizador, canais (canal explícito, depois
 *     preferência — lista vazia é recusa —, depois omissão do tipo);
 *   - emissões concorrentes com as mesmas chaves não duplicam; um lote que falha não deixa metade;
 *   - `despacharNotificacoes` nunca tem mais de 5 envios abertos NO PROCESSO, devolve a vaga de um envio
 *     que falha, regista cada falha na sua notificação e nunca lança;
 *   - `listar` pagina sem saltar nem repetir linhas com o mesmo `createdAt` (um lote nasce todo igual).
 *
 * O dia da deduplicação é o do PROCESSO (UTC em produção), como antes da #755 — não o de Maputo.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CanalNotificacao, PrismaClient, TipoNotificacao } from '@prisma/client';
import {
  comEscritaAvariada,
  correio,
  dormir,
  esperarPor,
  esperarPorTranca,
  novoPlano,
  novosUtilizadores,
  novoTenant,
} from './helpers/correio-755';

vi.mock('@/server/email', async () => ({
  emailProvider: (await import('./helpers/correio-755')).correio,
}));

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

/** O critério de aceitação da issue: «no máximo N envios SMTP concorrentes». Literal de propósito. */
const TECTO = 5;

describe.skipIf(skip)('#755 — notificações em lote (DB efémera, Testcontainers)', () => {
  let db: PrismaClient;
  let servico: (typeof import('@/server/services/plataforma/notificacao.service'))['notificacaoService'];
  let despachar: (typeof import('@/server/services/plataforma/notificacao.service'))['despacharNotificacoes'];
  let plano: string;
  let tenantId: string;

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ notificacaoService: servico, despacharNotificacoes: despachar } = await import(
      '@/server/services/plataforma/notificacao.service'
    ));
    plano = await novoPlano(db);
  });

  beforeEach(async () => {
    correio.repor();
    tenantId = await novoTenant(db, plano);
  });

  afterEach(async () => {
    vi.useRealTimers();
    correio.abrir();
    await esperarPor('correio parado', () => correio.activos === 0);
  });

  const dto = (userId: string, entidadeId?: string, tipo: TipoNotificacao = 'DOCUMENTO_EXPIRADO') => ({
    userId,
    tipo,
    titulo: `titulo ${entidadeId ?? ''}`.trim(),
    mensagem: 'mensagem',
    entidadeTipo: 'TESTE_755',
    entidadeId,
  });

  const linhas = (onde: object = {}) => db.notificacao.findMany({ where: { tenantId, ...onde } });

  /** Cria `n` notificações com e-mail por enviar, cada uma de um utilizador seu, e devolve-as. */
  async function porEnviar(n: number) {
    const us = await novosUtilizadores(db, tenantId, n);
    const r = await servico.emitirEmLote(us.map((u, i) => dto(u.id, `v${i}`)), { tenantId });
    expect(r.porDespachar).toHaveLength(n);
    return { us, ids: r.porDespachar };
  }

  // ─── regras ────────────────────────────────────────────────────────────────────────────────

  describe('canais', () => {
    const CASOS: Array<{
      nome: string;
      tipo: TipoNotificacao;
      preferencia?: CanalNotificacao[];
      canal?: CanalNotificacao;
      gravado: CanalNotificacao;
      email: boolean;
    }> = [
      { nome: 'sem preferência, omissão IN_APP + EMAIL', tipo: 'DOCUMENTO_EXPIRADO', gravado: 'IN_APP', email: true },
      { nome: 'sem preferência, omissão só IN_APP', tipo: 'ALERTA_SISTEMA', gravado: 'IN_APP', email: false },
      { nome: 'sem preferência, omissão só EMAIL', tipo: 'CONVITE_UTILIZADOR', gravado: 'EMAIL', email: true },
      { nome: 'lista vazia: recusa de tudo', tipo: 'DOCUMENTO_EXPIRADO', preferencia: [], gravado: 'IN_APP', email: false },
      { nome: 'só IN_APP', tipo: 'DOCUMENTO_EXPIRADO', preferencia: ['IN_APP'], gravado: 'IN_APP', email: false },
      { nome: 'só EMAIL', tipo: 'ALERTA_SISTEMA', preferencia: ['EMAIL'], gravado: 'EMAIL', email: true },
      { nome: 'IN_APP + EMAIL', tipo: 'ALERTA_SISTEMA', preferencia: ['IN_APP', 'EMAIL'], gravado: 'IN_APP', email: true },
      { nome: 'EMAIL explícito vence a recusa', tipo: 'RESET_PASSWORD', preferencia: [], canal: 'EMAIL', gravado: 'EMAIL', email: true },
      { nome: 'IN_APP explícito vence a omissão', tipo: 'DOCUMENTO_EXPIRADO', canal: 'IN_APP', gravado: 'IN_APP', email: false },
    ];

    it.each(['emitirEmLote', 'emitir'] as const)('%s: canal gravado, estado e e-mail de cada caso', async (via) => {
      const us = await novosUtilizadores(db, tenantId, CASOS.length);
      await db.preferenciaNotificacao.createMany({
        data: CASOS.flatMap((c, i) =>
          c.preferencia ? [{ tenantId, userId: us[i].id, tipo: c.tipo, canais: c.preferencia }] : [],
        ),
      });
      const dtos = CASOS.map((c, i) => ({ ...dto(us[i].id, `v${i}`, c.tipo), canal: c.canal }));

      // Antes do envio: PENDENTE é o que diz que falta o e-mail.
      correio.reter = true;
      let fim: Promise<unknown> = Promise.resolve();
      if (via === 'emitir') {
        for (const d of dtos) await servico.emitir(d, { tenantId, userId: d.userId });
      } else {
        const r = await servico.emitirEmLote(dtos, { tenantId });
        fim = despachar(r.porDespachar);
      }
      const antes = await linhas();
      expect(
        CASOS.map((c, i) => {
          const n = antes.filter((l) => l.userId === us[i].id);
          return [c.nome, n.length, n[0]?.canal, n[0]?.estadoEnvio];
        }),
      ).toEqual(CASOS.map((c) => [c.nome, 1, c.gravado, c.email ? 'PENDENTE' : 'ENVIADO']));

      correio.abrir();
      await fim;
      await esperarPor('nenhuma PENDENTE', async () => (await linhas({ estadoEnvio: 'PENDENTE' })).length === 0);
      expect(correio.aceites.map((m) => m.para).sort()).toEqual(
        CASOS.flatMap((c, i) => (c.email ? [us[i].email] : [])).sort(),
      );
      expect((await linhas()).every((l) => l.estadoEnvio === 'ENVIADO')).toBe(true);
    });
  });

  it('destinatários: inactivo, inexistente e de outro tenant não recebem e não travam os outros', async () => {
    const outro = await novoTenant(db, plano);
    const [bom] = await novosUtilizadores(db, tenantId, 1);
    const [inactivo] = await novosUtilizadores(db, tenantId, 1, { ativo: false });
    const [alheio] = await novosUtilizadores(db, outro, 1);
    const maus = [inactivo.id, alheio.id, 'nao-existe'];

    const r = await servico.emitirEmLote([...maus, bom.id].map((id) => dto(id, 'v1')), { tenantId });
    await despachar(r.porDespachar);

    expect([...r.semDestinatario].sort()).toEqual([...maus].sort());
    expect(r.criadas).toHaveLength(1);
    expect((await linhas()).map((l) => l.userId)).toEqual([bom.id]);
    expect(await db.notificacao.count({ where: { userId: { in: maus } } })).toBe(0);
    expect(correio.aceites.map((m) => m.para)).toEqual([bom.email]);

    for (const id of maus) {
      await expect(servico.emitir(dto(id, 'v2'), { tenantId, userId: id })).rejects.toMatchObject({ status: 404 });
    }
  });

  it.each(['DESLIGADO', 'LEITURA', 'INDISPONIVEL'] as const)(
    'TRANSPORTE %s: os tipos dele saem em silêncio e os do Núcleo passam, no mesmo lote',
    async (estado) => {
      const { estadoDoTenant } = await import('@/server/modulos/estado');
      const modulos = await import('@/server/services/plataforma/modulos.service');
      const { runWithTenantContext } = await import('@/server/db/tenant-extension');
      if (estado !== 'DESLIGADO') tenantId = await novoTenant(db, await novoPlano(db, ['TRANSPORTE']));
      const [u] = await novosUtilizadores(db, tenantId, 1);
      const ctx = { tenantId, userId: u.id };
      if (estado === 'DESLIGADO') await runWithTenantContext(ctx, () => modulos.desligarModulo(ctx, 'TRANSPORTE'));
      if (estado === 'LEITURA') await modulos.marcarModuloUsado(tenantId, 'TRANSPORTE');
      expect((await estadoDoTenant(tenantId)).TRANSPORTE, 'preparação').toBe(estado);

      const r = await servico.emitirEmLote(
        [dto(u.id, 'a'), dto(u.id, 'b', 'MANUTENCAO_PENDENTE'), dto(u.id, 'c', 'ALERTA_SISTEMA')],
        { tenantId },
      );
      expect(r.criadas).toHaveLength(1);
      expect(r.semDestinatario).toEqual([]);
      expect(await servico.emitir(dto(u.id, 'd'), ctx)).toBeNull();
      expect((await linhas()).map((l) => l.tipo)).toEqual(['ALERTA_SISTEMA']);
    },
  );

  it('lote vazio não faz nada', async () => {
    expect(await servico.emitirEmLote([], { tenantId })).toEqual({
      criadas: [], existentes: [], semDestinatario: [], porDespachar: [],
    });
  });

  // ─── uma por dia ───────────────────────────────────────────────────────────────────────────

  it('repetida no lote: fica a primeira; tipo, utilizador ou entidade diferentes são outra; sem entidade não há chave', async () => {
    const [a, b] = await novosUtilizadores(db, tenantId, 2);
    const r = await servico.emitirEmLote(
      [
        { ...dto(a.id, 'v1'), mensagem: 'primeira' },
        { ...dto(a.id, 'v1'), mensagem: 'segunda' },
        { ...dto(a.id, 'v1', 'DOCUMENTO_PROXIMO_EXPIRAR'), mensagem: 'outro tipo' },
        { ...dto(a.id, 'v2'), mensagem: 'outra entidade' },
        { ...dto(b.id, 'v1'), mensagem: 'outro utilizador' },
        { ...dto(a.id), mensagem: 'sem entidade 1' },
        { ...dto(a.id), mensagem: 'sem entidade 2' },
      ],
      { tenantId },
    );
    expect(r.criadas).toHaveLength(6);
    expect((await linhas()).map((l) => l.mensagem).sort()).toEqual(
      ['outra entidade', 'outro tipo', 'outro utilizador', 'primeira', 'sem entidade 1', 'sem entidade 2'],
    );
  });

  it('repetir o lote: devolve as de hoje, cria só o que falta e não volta a enviar', async () => {
    const us = await novosUtilizadores(db, tenantId, 3);
    const primeiro = await servico.emitirEmLote(us.slice(0, 2).map((u) => dto(u.id, 'v1')), { tenantId });
    await despachar(primeiro.porDespachar);

    const segundo = await servico.emitirEmLote(us.map((u) => dto(u.id, 'v1')), { tenantId });
    await despachar(segundo.porDespachar);

    expect([...segundo.existentes].sort()).toEqual([...primeiro.criadas].sort());
    expect(segundo.criadas).toHaveLength(1);
    expect(segundo.porDespachar).toEqual(segundo.criadas);
    expect(correio.aceites.map((m) => m.para).sort()).toEqual(us.map((u) => u.email).sort());
    // `emitir` devolve a mesma linha, não uma nova.
    expect(await servico.emitir(dto(us[0].id, 'v1'), { tenantId, userId: us[0].id })).toEqual({
      id: (await linhas({ userId: us[0].id }))[0].id,
    });
  });

  it('a notificação igual de outro tenant não conta como repetida', async () => {
    const outro = await novoTenant(db, plano);
    const [u] = await novosUtilizadores(db, tenantId, 1);
    await db.notificacao.create({ data: { ...dto(u.id, 'v1'), tenantId: outro, estadoEnvio: 'ENVIADO' } });
    expect((await servico.emitirEmLote([dto(u.id, 'v1')], { tenantId })).criadas).toHaveLength(1);
  });

  it('o dia é o do processo (UTC): [00:00, 24:00[ em UTC, e não o dia de Maputo', async () => {
    const tz = process.env.TZ;
    process.env.TZ = 'UTC';
    try {
      // 23:30 UTC de 10 de Maio já é 01:30 de 11 em Maputo: os dois critérios dão respostas diferentes.
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-05-10T23:30:00.000Z') });
      const us = await novosUtilizadores(db, tenantId, 4);
      const previas = [
        '2026-05-09T23:59:59.999Z', // ontem
        '2026-05-10T00:00:00.000Z', // hoje, à justa
        '2026-05-10T21:59:59.000Z', // hoje em UTC, ontem em Maputo
        '2026-05-11T00:00:00.000Z', // amanhã
      ];
      await db.notificacao.createMany({
        data: previas.map((d, i) => ({ ...dto(us[i].id, 'v1'), tenantId, estadoEnvio: 'ENVIADO' as const, createdAt: new Date(d) })),
      });
      await servico.emitirEmLote(us.map((u) => dto(u.id, 'v1')), { tenantId });
      const total = await Promise.all(us.map((u) => db.notificacao.count({ where: { userId: u.id } })));
      expect(total).toEqual([2, 1, 1, 2]);
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });

  // ─── concorrência ──────────────────────────────────────────────────────────────────────────

  /**
   * Corrida determinista: com a tabela em modo SHARE lê-se mas não se escreve. Sem serialização, as duas
   * emissões lêem «não existe», ficam ambas presas no INSERT e, ao libertar, duplicam sempre.
   */
  async function comEscritasPresas<T>(concorrentes: () => Array<Promise<T>>): Promise<T[]> {
    let corridas!: Promise<T[]>;
    await db.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('LOCK TABLE "Notificacao" IN SHARE MODE');
        const ps = concorrentes();
        corridas = Promise.all(ps);
        corridas.catch(() => undefined);
        await esperarPorTranca(db, ps.length);
      },
      { timeout: 30_000 },
    );
    return corridas;
  }

  it('dois lotes concorrentes com as mesmas chaves: um cria, o outro encontra; um e-mail por pessoa', async () => {
    const us = await novosUtilizadores(db, tenantId, 4);
    const dtos = us.flatMap((u) => [dto(u.id, 'v1'), dto(u.id, 'v2')]);
    const rs = await comEscritasPresas(() => [
      servico.emitirEmLote(dtos, { tenantId }),
      servico.emitirEmLote(dtos, { tenantId }),
    ]);

    expect(await linhas()).toHaveLength(8);
    expect(rs.map((r) => r.criadas.length).sort()).toEqual([0, 8]);
    expect(rs.map((r) => r.existentes.length).sort()).toEqual([0, 8]);
    await Promise.all(rs.map((r) => despachar(r.porDespachar)));
    expect(correio.aceites).toHaveLength(8);
  });

  it('`emitir` concorrente com um lote: a mesma linha para os dois', async () => {
    const [u] = await novosUtilizadores(db, tenantId, 1);
    const [a, b] = await comEscritasPresas<unknown>(() => [
      servico.emitir(dto(u.id, 'v1'), { tenantId, userId: u.id }),
      servico.emitirEmLote([dto(u.id, 'v1')], { tenantId }),
    ]);
    const [linha, ...resto] = await linhas();
    expect(resto).toEqual([]);
    expect(a).toEqual({ id: linha.id });
    expect(b).toSatisfy((r: { criadas: string[]; existentes: string[] }) =>
      [...r.criadas, ...r.existentes].join() === linha.id,
    );
  });

  it('40 `emitir` iguais em simultâneo (4× o pool): uma linha, nenhuma recusa', async () => {
    const [u] = await novosUtilizadores(db, tenantId, 1);
    const rs = await Promise.all(
      Array.from({ length: 40 }, () => servico.emitir(dto(u.id, 'v1'), { tenantId, userId: u.id })),
    );
    expect(await linhas()).toHaveLength(1);
    expect(new Set(rs.map((r) => r?.id)).size).toBe(1);
  });

  it('a tranca é por tenant: uma emissão presa noutro tenant não atrasa este', async () => {
    const outro = await novoTenant(db, plano);
    const [u] = await novosUtilizadores(db, tenantId, 1);
    const [v] = await novosUtilizadores(db, outro, 1);
    let presa!: Promise<{ criadas: string[] }>;
    await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`notificacoes:${outro}`}::text))`;
        presa = servico.emitirEmLote([dto(v.id, 'v1')], { tenantId: outro });
        await esperarPorTranca(db, 1);
        expect((await servico.emitirEmLote([dto(u.id, 'v1')], { tenantId })).criadas).toHaveLength(1);
        expect(await db.notificacao.count({ where: { tenantId: outro } })).toBe(0);
      },
      { timeout: 30_000 },
    );
    expect((await presa).criadas).toHaveLength(1);
  });

  it('tudo ou nada: um lote que rebenta não deixa linhas, e repetido completa-se', async () => {
    const us = await novosUtilizadores(db, tenantId, 3);
    const dtos = us.map((u, i) => dto(u.id, `v${i}`));
    await comEscritaAvariada(
      db,
      { tabela: 'Notificacao', operacao: 'INSERT', quando: `NEW."userId" = '${us[2].id}'`, mensagem: 'avaria' },
      async () => {
        await expect(servico.emitirEmLote(dtos, { tenantId })).rejects.toThrow();
        // `emitir` também deixa subir o erro da base, como antes da #755.
        await expect(servico.emitir(dtos[2], { tenantId, userId: us[2].id })).rejects.toThrow();
      },
    );
    expect(await linhas()).toEqual([]);
    expect((await servico.emitirEmLote(dtos, { tenantId })).criadas).toHaveLength(3);
  });

  it('um lote acima dos 32 767 parâmetros do Postgres grava-se inteiro e não duplica', async () => {
    const us = await novosUtilizadores(db, tenantId, 10);
    const dtos = us.flatMap((u) => Array.from({ length: 500 }, (_, i) => dto(u.id, `v${i}`, 'ALERTA_SISTEMA')));
    expect((await servico.emitirEmLote(dtos, { tenantId })).criadas).toHaveLength(5000);
    expect((await servico.emitirEmLote(dtos, { tenantId })).existentes).toHaveLength(5000);
    expect(await db.notificacao.count({ where: { tenantId } })).toBe(5000);
  });

  // ─── envio ─────────────────────────────────────────────────────────────────────────────────

  it(`dois despachos e um \`emitir\` em paralelo: ${TECTO} envios abertos, nunca mais`, async () => {
    const a = await porEnviar(12);
    const b = await porEnviar(12);
    const [solto] = await novosUtilizadores(db, tenantId, 1);
    correio.reter = true;
    const fim = Promise.all([despachar(a.ids), despachar(b.ids)]);
    await esperarPor('tecto cheio', () => correio.activos === TECTO);
    await servico.emitir(dto(solto.id, 'solto'), { tenantId, userId: solto.id });
    await dormir(200); // folga para um sexto aparecer, se o tecto não existisse
    expect(correio.activos).toBe(TECTO);

    // Uma vaga que se liberta é ocupada por exactamente um.
    for (let feitos = 1; feitos <= 25 - TECTO; feitos++) {
      correio.libertar(1);
      await esperarPor(`envio ${feitos + TECTO} aberto`, () => correio.tentativas === feitos + TECTO);
      expect(correio.activos).toBe(TECTO);
    }
    correio.abrir();
    await fim;
    await esperarPor('tudo enviado', () => correio.aceites.length === 25);
    expect(correio.maximo).toBe(TECTO);
  });

  it('envios que falham ou expiram devolvem a vaga: a seguir cabem outra vez os mesmos', async () => {
    const maus = await porEnviar(TECTO * 3);
    correio.falhar = () => 'Greeting never received'; // o que o nodemailer dá quando o tempo acaba
    await despachar(maus.ids);
    expect(correio.tentativas).toBe(TECTO * 3);
    expect((await linhas({ estadoEnvio: 'FALHA' })).length).toBe(TECTO * 3);

    correio.repor();
    const bons = await porEnviar(TECTO * 2);
    correio.reter = true;
    const fim = despachar(bons.ids);
    await esperarPor('as vagas todas outra vez', () => correio.activos === TECTO);
    await dormir(100);
    expect(correio.activos).toBe(TECTO);
    correio.abrir();
    await fim;
    expect(correio.aceites).toHaveLength(TECTO * 2);
  });

  it('um e-mail urgente a meio de uma fila grande não espera pela fila inteira', async () => {
    const fila = await porEnviar(40);
    const urgente = await porEnviar(1);
    correio.reter = true;
    const fim = despachar(fila.ids);
    await esperarPor('tecto cheio', () => correio.activos === TECTO);
    const fimUrgente = despachar(urgente.ids);
    let chegou = false;
    void fimUrgente.then(() => (chegou = true));
    await dormir(200); // o urgente já está à espera de vaga
    let passaram = 0;
    while (!chegou && passaram < 40) {
      correio.libertar(1);
      passaram++;
      await dormir(30);
    }
    expect(chegou).toBe(true);
    expect(passaram).toBeLessThanOrEqual(TECTO * 3);
    correio.abrir();
    await fim;
  });

  it('falha de um e-mail: fica FALHA com o erro, os outros ENVIADO, e todas continuam visíveis na app', async () => {
    const { us, ids } = await porEnviar(6);
    const erros: Record<string, string> = {
      [us[1].email]: '550 caixa inexistente',
      [us[4].email]: `421 ${'x'.repeat(600)}`,
    };
    correio.falhar = ({ para }) => erros[para] ?? null;
    await expect(despachar(ids)).resolves.toBeUndefined();

    const porUser = new Map((await linhas()).map((l) => [l.userId, l]));
    for (const [i, u] of us.entries()) {
      const l = porUser.get(u.id)!;
      const erro = erros[u.email];
      expect([i, l.estadoEnvio, l.erroEnvio, l.enviadoEm !== null]).toEqual(
        erro ? [i, 'FALHA', erro.slice(0, 500), false] : [i, 'ENVIADO', null, true],
      );
      const ecra = await servico.listar({ apenasNaoLidas: true }, { tenantId, userId: u.id });
      expect(ecra.items.map((n) => n.id)).toEqual([l.id]);
      expect(await servico.naoLidasCount({ tenantId, userId: u.id })).toBe(1);
    }
    // Voltar a despachar não reenvia: nem as enviadas, nem as falhadas.
    const antes = correio.tentativas;
    await despachar(ids);
    expect(correio.tentativas).toBe(antes);
  });

  it('a base a falhar numa leva não lança, não prende vagas e não trava as levas seguintes', async () => {
    const { us, ids } = await porEnviar(120);
    const dona = await db.notificacao.findUniqueOrThrow({ where: { id: ids[0] } });
    expect(us.map((u) => u.id)).toContain(dona.userId);
    await comEscritaAvariada(
      db,
      { tabela: 'Notificacao', operacao: 'UPDATE', quando: `NEW.id = '${ids[0]}'`, mensagem: 'avaria' },
      () => expect(despachar(ids)).resolves.toBeUndefined(),
    );
    expect(correio.aceites).toHaveLength(120);
    const pendentes = await linhas({ estadoEnvio: 'PENDENTE' });
    expect(pendentes.map((l) => l.id)).toContain(ids[0]);
    expect(pendentes.length).toBeLessThanOrEqual(50);
    expect((await linhas({ estadoEnvio: 'ENVIADO' })).length).toBe(120 - pendentes.length);
  });

  // ─── listagem ──────────────────────────────────────────────────────────────────────────────

  it('paginação: um lote com o mesmo createdAt percorre-se sem saltar nem repetir', async () => {
    const [u, vizinho] = await novosUtilizadores(db, tenantId, 2);
    const mesmoInstante = new Date('2026-03-01T08:00:00.000Z');
    // Ordem de inserção ≠ ordem dos ids, e linhas do vizinho pelo meio.
    const n = 57;
    await db.notificacao.createMany({
      data: Array.from({ length: n * 2 }, (_, i) => ({
        ...dto(i % 2 ? u.id : vizinho.id, `v${i}`, 'ALERTA_SISTEMA'),
        id: `p755-${tenantId}-${String((i * 37) % (n * 2)).padStart(4, '0')}`,
        tenantId,
        estadoEnvio: 'ENVIADO' as const,
        createdAt: mesmoInstante,
      })),
    });
    const vistos: string[] = [];
    let cursor: string | undefined;
    do {
      const p = await servico.listar({ take: 7, cursor }, { tenantId, userId: u.id });
      vistos.push(...p.items.map((i) => i.id));
      // Marcar como lida reescreve a linha no disco: sem desempate, a ordem física muda entre páginas.
      await db.notificacao.updateMany({ where: { id: { in: p.items.map((i) => i.id) } }, data: { lida: true } });
      cursor = p.nextCursor ?? undefined;
    } while (cursor && vistos.length < n * 2);

    const todos = (await linhas({ userId: u.id })).map((l) => l.id);
    expect(todos).toHaveLength(n);
    expect(vistos).toEqual([...todos].sort().reverse());
  });
});
