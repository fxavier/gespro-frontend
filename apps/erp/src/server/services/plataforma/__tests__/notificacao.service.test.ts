/**
 * Testes unitários — NotificacaoService (WS 13)
 *
 * Cobre:
 *  - BLOCKER: cross-tenant no destinatário → NotFoundError (isolamento)
 *  - MAJOR 1: opt-out com canais=[] é respeitado (não reaplica defaults)
 *  - MAJOR 2: canal gravado derivado dos canaisEfectivos (não inconsistente)
 *  - idempotência de emitir (mesmo tipo+entidade+userId no mesmo dia)
 *  - multi-tenant: listar/marcarLida/count filtram por tenantId+userId
 *  - marcarLida cross-tenant → NotFoundError
 *  - actualizarPreferencia inclui tenantId no create
 *
 * Estratégia: prismaBase mockado via vi.mock; emailProvider mockado. `emitir` é um lote de um (#755):
 * lê por `findMany` e cria por `createManyAndReturn` dentro de uma `$transaction`. O duplo de
 * `user.findMany` aplica mesmo o `where` sobre uma tabela com utilizadores de dois tenants.
 * A concorrência, o lote e o envio provam-se contra Postgres em
 * `test/integration/notificacoes-lote-755.test.ts`.
 * NÃO toca na DB partilhada.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---------------------------------------------------------------------------
// Mocks hoisted (antes dos imports)
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => {
  const emailCalls: Array<{ para: string; assunto: string }> = [];

  const notificacaoCreateMany = vi.fn();
  const notificacaoDeHoje = vi.fn(); // leitura da deduplicação, dentro da transacção
  const executeRaw = vi.fn();
  const transaction = vi.fn();
  const notificacaoFindUnique = vi.fn();
  const notificacaoFindMany = vi.fn();
  const notificacaoUpdate = vi.fn();
  const notificacaoUpdateMany = vi.fn();
  const notificacaoCount = vi.fn();
  const preferenciaUpsert = vi.fn();
  const preferenciaFindMany = vi.fn();
  // userFindMany: usado para validar destinatário no tenant
  const userFindMany = vi.fn();

  return {
    emailCalls,
    notificacaoCreateMany,
    notificacaoDeHoje,
    executeRaw,
    transaction,
    notificacaoFindUnique,
    notificacaoFindMany,
    notificacaoUpdate,
    notificacaoUpdateMany,
    notificacaoCount,
    preferenciaUpsert,
    preferenciaFindMany,
    userFindMany,
  };
});

vi.mock('@/server/db/client', () => ({
  prismaBase: {
    notificacao: {
      findUnique: mocks.notificacaoFindUnique,
      findMany: mocks.notificacaoFindMany,
      update: mocks.notificacaoUpdate,
      updateMany: mocks.notificacaoUpdateMany,
      count: mocks.notificacaoCount,
    },
    preferenciaNotificacao: {
      upsert: mocks.preferenciaUpsert,
      findMany: mocks.preferenciaFindMany,
    },
    user: {
      findMany: mocks.userFindMany,
    },
    $transaction: mocks.transaction,
  },
}));

vi.mock('@/server/email', () => ({
  emailProvider: {
    enviar: vi.fn(async (dto: { para: string; assunto: string }) => {
      mocks.emailCalls.push({ para: dto.para, assunto: dto.assunto });
    }),
  },
}));

vi.mock('@/server/email/templates/alerta', () => ({
  alertaTemplate: vi.fn(() => ({ html: '<p>teste</p>', texto: 'teste' })),
}));

import { notificacaoService } from '../notificacao.service';
import { NotFoundError } from '@/lib/errors';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const CTX_T1_U1 = { tenantId: 'tenant-1', userId: 'user-1' };
const CTX_T2_U2 = { tenantId: 'tenant-2', userId: 'user-2' };

const NOTIF_BASE = {
  id: 'notif-1',
  tenantId: 'tenant-1',
  userId: 'user-1',
  tipo: 'ALERTA_SISTEMA' as const,
  titulo: 'Teste',
  mensagem: 'Mensagem de teste',
  canal: 'IN_APP' as const,
  entidadeTipo: null,
  entidadeId: null,
  lida: false,
  lidaEm: null,
  estadoEnvio: 'PENDENTE' as const,
  enviadoEm: null,
  createdAt: new Date(),
};

/** A tabela `User` do duplo: um utilizador activo por tenant e um inactivo. */
const UTILIZADORES = [
  { id: 'user-1', tenantId: 'tenant-1', ativo: true, email: 'user1@tenant1.mz' },
  { id: 'user-inactivo', tenantId: 'tenant-1', ativo: false, email: 'inactivo@tenant1.mz' },
  { id: 'user-de-outro-tenant', tenantId: 'tenant-2', ativo: true, email: 'user@tenant2.mz' },
];

type FiltroUser = { id: { in: string[] }; tenantId: string | { in: string[] }; ativo?: boolean };

const procurarUtilizadores = async ({ where }: { where: FiltroUser }) =>
  UTILIZADORES.filter(
    (u) =>
      where.id.in.includes(u.id) &&
      (where.tenantId === undefined ||
        (typeof where.tenantId === 'string' ? where.tenantId === u.tenantId : where.tenantId.in.includes(u.tenantId))) &&
      (where.ativo === undefined || where.ativo === u.ativo),
  );

/** A preferência do destinatário para um tipo, como a base a devolve. */
const preferencia = (tipo: string, canais: string[]) => [{ userId: 'user-1', tipo, canais }];

/** A única linha que `emitir` mandou criar. */
function linhaCriada() {
  expect(mocks.notificacaoCreateMany).toHaveBeenCalledOnce();
  const { data } = mocks.notificacaoCreateMany.mock.calls[0][0];
  expect(data).toHaveLength(1);
  return data[0];
}

/** O e-mail sai depois de `emitir` resolver: dá-lhe as voltas de que precisa. */
const deixarEnviar = () => new Promise((r) => setTimeout(r, 0));

// ---------------------------------------------------------------------------
// Setup: user válido no tenant-1, sem preferência, sem duplicado
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();
  mocks.emailCalls.length = 0;

  // Destinatário válido no tenant-1 (BLOCKER fix)
  mocks.userFindMany.mockImplementation(procurarUtilizadores);
  // Sem duplicado hoje
  mocks.notificacaoDeHoje.mockResolvedValue([]);
  mocks.notificacaoCreateMany.mockImplementation(async ({ data }: { data: Array<{ estadoEnvio: string }> }) =>
    data.map((d, i) => ({ id: `notif-${i + 1}`, estadoEnvio: d.estadoEnvio })),
  );
  mocks.transaction.mockImplementation(async (corpo: (tx: unknown) => Promise<unknown>) =>
    corpo({
      $executeRaw: mocks.executeRaw,
      notificacao: { findMany: mocks.notificacaoDeHoje, createManyAndReturn: mocks.notificacaoCreateMany },
    }),
  );
  mocks.notificacaoFindUnique.mockResolvedValue(NOTIF_BASE);
  mocks.notificacaoFindMany.mockResolvedValue([NOTIF_BASE]);
  mocks.notificacaoUpdate.mockResolvedValue(NOTIF_BASE);
  mocks.notificacaoUpdateMany.mockResolvedValue({ count: 1 });
  mocks.notificacaoCount.mockResolvedValue(3);
  // Sem preferência (usa defaults)
  mocks.preferenciaFindMany.mockResolvedValue([]);
  mocks.preferenciaUpsert.mockResolvedValue({});
});

// ---------------------------------------------------------------------------
// BLOCKER — Isolamento cross-tenant do destinatário
// ---------------------------------------------------------------------------

describe('emitir — isolamento cross-tenant do destinatário (BLOCKER)', () => {
  it('lança NotFoundError quando o destinatário não existe no tenant do caller', async () => {
    // Simula: admin do tenant-1 tenta emitir para user-de-outro-tenant
    // (existe e está activo, mas no tenant-2)
    await expect(
      notificacaoService.emitir(
        {
          userId: 'user-de-outro-tenant',
          tipo: 'ALERTA_SISTEMA',
          titulo: 'T',
          mensagem: 'M',
        },
        CTX_T1_U1,
      ),
    ).rejects.toThrow(NotFoundError);

    // Garante: não persiste nem envia email
    await deixarEnviar();
    expect(mocks.notificacaoCreateMany).not.toHaveBeenCalled();
    expect(mocks.emailCalls).toEqual([]);
  });

  it('lança NotFoundError quando o destinatário está inactivo', async () => {
    await expect(
      notificacaoService.emitir(
        { userId: 'user-inactivo', tipo: 'ALERTA_SISTEMA', titulo: 'T', mensagem: 'M' },
        CTX_T1_U1,
      ),
    ).rejects.toThrow(NotFoundError);
    expect(mocks.notificacaoCreateMany).not.toHaveBeenCalled();
  });

  it('valida o destinatário com filtro de tenantId (verifica que o query inclui tenantId)', async () => {
    await notificacaoService.emitir(
      { userId: 'user-1', tipo: 'ALERTA_SISTEMA', titulo: 'T', mensagem: 'M' },
      CTX_T1_U1,
    );

    // A primeira chamada a user.findMany deve incluir tenantId do ctx
    const call = mocks.userFindMany.mock.calls[0]?.[0];
    expect(call.where.tenantId).toBe('tenant-1');
    expect(call.where.id).toEqual({ in: ['user-1'] });
    expect(call.where.ativo).toBe(true);
  });

  it('prossegue normalmente quando o destinatário pertence ao tenant do caller', async () => {
    const result = await notificacaoService.emitir(
      { userId: 'user-1', tipo: 'ALERTA_SISTEMA', titulo: 'Alerta', mensagem: 'Msg' },
      CTX_T1_U1,
    );

    expect(result).toEqual({ id: 'notif-1' });
    expect(linhaCriada()).toMatchObject({ tenantId: 'tenant-1', userId: 'user-1', titulo: 'Alerta', mensagem: 'Msg' });
  });
});

// ---------------------------------------------------------------------------
// MAJOR 1 — Opt-out com canais=[] é respeitado
// ---------------------------------------------------------------------------

describe('emitir — opt-out com canais=[] (MAJOR 1)', () => {
  it('respeita opt-out total: canais=[] → nenhum canal activo, sem email', async () => {
    // Utilizador desligou todos os canais para ALERTA_SISTEMA
    mocks.preferenciaFindMany.mockResolvedValue(preferencia('ALERTA_SISTEMA', []));

    await notificacaoService.emitir(
      { userId: 'user-1', tipo: 'ALERTA_SISTEMA', titulo: 'T', mensagem: 'M' },
      CTX_T1_U1,
    );

    const linha = linhaCriada();
    // canal=IN_APP (primeiro de []) → undefined → 'IN_APP' por fallback
    // estadoEnvio=ENVIADO (sem EMAIL nos canaisEfectivos=[])
    expect(linha.canal).toBe('IN_APP');
    expect(linha.estadoEnvio).toBe('ENVIADO');
    // emailProvider.enviar NÃO deve ser chamado
    await deixarEnviar();
    expect(mocks.emailCalls).toEqual([]);
  });

  it('aplica defaults quando não existe preferência (sem registo = null)', async () => {
    mocks.preferenciaFindMany.mockResolvedValue([]); // sem registo

    await notificacaoService.emitir(
      { userId: 'user-1', tipo: 'DOCUMENTO_EXPIRADO', titulo: 'T', mensagem: 'M' },
      CTX_T1_U1,
    );

    // DOCUMENTO_EXPIRADO default = ['IN_APP', 'EMAIL'] → estadoEnvio = PENDENTE
    expect(linhaCriada().estadoEnvio).toBe('PENDENTE');
    // e o e-mail sai mesmo (o contraponto do opt-out)
    await deixarEnviar();
    expect(mocks.emailCalls).toHaveLength(1);
    expect(mocks.emailCalls[0].para).toBe('user1@tenant1.mz');
  });

  it('distingue canais=[] (opt-out) de null (sem preferência)', async () => {
    // Com canais=[]
    mocks.preferenciaFindMany.mockResolvedValue(preferencia('DOCUMENTO_EXPIRADO', []));

    await notificacaoService.emitir(
      { userId: 'user-1', tipo: 'DOCUMENTO_EXPIRADO', titulo: 'T', mensagem: 'M' },
      CTX_T1_U1,
    );

    expect(linhaCriada().estadoEnvio).toBe('ENVIADO'); // sem EMAIL → ENVIADO imediato

    vi.clearAllMocks();
    mocks.preferenciaFindMany.mockResolvedValue([]); // sem registo

    await notificacaoService.emitir(
      { userId: 'user-1', tipo: 'DOCUMENTO_EXPIRADO', titulo: 'T', mensagem: 'M' },
      CTX_T1_U1,
    );

    expect(linhaCriada().estadoEnvio).toBe('PENDENTE'); // default inclui EMAIL
  });
});

// ---------------------------------------------------------------------------
// MAJOR 2 — Canal gravado é derivado dos canaisEfectivos (consistência)
// ---------------------------------------------------------------------------

describe('emitir — consistência canal/estadoEnvio (MAJOR 2)', () => {
  it('quando dto.canal=EMAIL: canal=EMAIL e estadoEnvio=PENDENTE', async () => {
    mocks.preferenciaFindMany.mockResolvedValue(preferencia('RESET_PASSWORD', ['IN_APP']));

    await notificacaoService.emitir(
      {
        userId: 'user-1',
        tipo: 'RESET_PASSWORD',
        titulo: 'Reset',
        mensagem: 'Link',
        canal: 'EMAIL',
      },
      CTX_T1_U1,
    );

    const linha = linhaCriada();
    expect(linha.canal).toBe('EMAIL');
    expect(linha.estadoEnvio).toBe('PENDENTE');
  });

  it('quando canais preferência=[IN_APP]: canal=IN_APP e estadoEnvio=ENVIADO (sem email)', async () => {
    mocks.preferenciaFindMany.mockResolvedValue(preferencia('ALERTA_SISTEMA', ['IN_APP']));

    await notificacaoService.emitir(
      { userId: 'user-1', tipo: 'ALERTA_SISTEMA', titulo: 'T', mensagem: 'M' },
      CTX_T1_U1,
    );

    const linha = linhaCriada();
    expect(linha.canal).toBe('IN_APP');
    expect(linha.estadoEnvio).toBe('ENVIADO');
  });
});

// ---------------------------------------------------------------------------
// Idempotência
// ---------------------------------------------------------------------------

describe('notificacaoService.emitir — idempotência', () => {
  it('não cria duplicado se já existe hoje com mesmo tipo+entidade+userId', async () => {
    mocks.notificacaoDeHoje.mockResolvedValue([
      { id: 'notif-existente', userId: 'user-1', tipo: 'DOCUMENTO_EXPIRADO', entidadeId: 'doc-abc' },
    ]);

    const result = await notificacaoService.emitir(
      {
        userId: 'user-1',
        tipo: 'DOCUMENTO_EXPIRADO',
        titulo: 'Doc expirado',
        mensagem: 'Doc X expirou',
        entidadeId: 'doc-abc',
      },
      CTX_T1_U1,
    );

    expect(result).toEqual({ id: 'notif-existente' });
    expect(mocks.notificacaoCreateMany).not.toHaveBeenCalled();
    // A leitura que decide é a do próprio tenant, utilizador, tipo e entidade, só de hoje.
    const { where } = mocks.notificacaoDeHoje.mock.calls[0][0];
    expect(where).toMatchObject({
      tenantId: 'tenant-1',
      userId: { in: ['user-1'] },
      tipo: { in: ['DOCUMENTO_EXPIRADO'] },
      entidadeId: { in: ['doc-abc'] },
    });
    expect(where.createdAt.lt.getTime() - where.createdAt.gte.getTime()).toBeGreaterThan(0);
    // Já foi enviada quando nasceu: a repetição não reenvia.
    await deixarEnviar();
    expect(mocks.emailCalls).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// listar — isolamento multi-tenant
// ---------------------------------------------------------------------------

describe('notificacaoService.listar', () => {
  it('filtra sempre por tenantId + userId', async () => {
    await notificacaoService.listar({}, CTX_T1_U1);

    const call = mocks.notificacaoFindMany.mock.calls[0]?.[0];
    expect(call.where.tenantId).toBe('tenant-1');
    expect(call.where.userId).toBe('user-1');
  });

  it('aplica filtro apenasNaoLidas', async () => {
    await notificacaoService.listar({ apenasNaoLidas: true }, CTX_T1_U1);
    const call = mocks.notificacaoFindMany.mock.calls[0]?.[0];
    expect(call.where.lida).toBe(false);
  });

  it('utilizador de tenant-2 não vê as notificações de tenant-1', async () => {
    mocks.notificacaoFindMany.mockResolvedValue([]);
    const result = await notificacaoService.listar({}, CTX_T2_U2);
    expect(result.items).toHaveLength(0);
    const call = mocks.notificacaoFindMany.mock.calls[0]?.[0];
    expect(call.where.tenantId).toBe('tenant-2');
  });
});

// ---------------------------------------------------------------------------
// marcarLida — isolamento multi-tenant
// ---------------------------------------------------------------------------

describe('notificacaoService.marcarLida', () => {
  it('marca a notificação como lida quando pertence ao utilizador', async () => {
    await notificacaoService.marcarLida('notif-1', CTX_T1_U1);
    expect(mocks.notificacaoUpdate).toHaveBeenCalledOnce();
    const call = mocks.notificacaoUpdate.mock.calls[0]?.[0];
    expect(call.data.lida).toBe(true);
  });

  it('lança NotFoundError se a notificação pertence a outro tenant (cross-tenant 404)', async () => {
    mocks.notificacaoFindUnique.mockResolvedValue({
      ...NOTIF_BASE,
      tenantId: 'tenant-outro',
      userId: 'user-outro',
    });

    await expect(
      notificacaoService.marcarLida('notif-1', CTX_T1_U1),
    ).rejects.toThrow(NotFoundError);

    expect(mocks.notificacaoUpdate).not.toHaveBeenCalled();
  });

  it('lança NotFoundError se a notificação não existe', async () => {
    mocks.notificacaoFindUnique.mockResolvedValue(null);
    await expect(notificacaoService.marcarLida('x', CTX_T1_U1)).rejects.toThrow(NotFoundError);
  });
});

// ---------------------------------------------------------------------------
// marcarTodasLidas
// ---------------------------------------------------------------------------

describe('notificacaoService.marcarTodasLidas', () => {
  it('actualiza apenas as notificações do tenant+utilizador', async () => {
    mocks.notificacaoUpdateMany.mockResolvedValue({ count: 5 });
    const result = await notificacaoService.marcarTodasLidas(CTX_T1_U1);
    expect(result.count).toBe(5);
    const call = mocks.notificacaoUpdateMany.mock.calls[0]?.[0];
    expect(call.where.tenantId).toBe('tenant-1');
    expect(call.where.userId).toBe('user-1');
    expect(call.where.lida).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// naoLidasCount
// ---------------------------------------------------------------------------

describe('notificacaoService.naoLidasCount', () => {
  it('conta notificações não lidas do utilizador no seu tenant', async () => {
    mocks.notificacaoCount.mockResolvedValue(7);
    const count = await notificacaoService.naoLidasCount(CTX_T1_U1);
    expect(count).toBe(7);
    const call = mocks.notificacaoCount.mock.calls[0]?.[0];
    expect(call.where.tenantId).toBe('tenant-1');
    expect(call.where.userId).toBe('user-1');
    expect(call.where.lida).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Preferências
// ---------------------------------------------------------------------------

describe('notificacaoService.actualizarPreferencia', () => {
  it('faz upsert da preferência por userId+tipo com tenantId no create', async () => {
    await notificacaoService.actualizarPreferencia('DOCUMENTO_EXPIRADO', ['IN_APP'], CTX_T1_U1);
    const call = mocks.preferenciaUpsert.mock.calls[0]?.[0];
    expect(call.where.userId_tipo.userId).toBe('user-1');
    expect(call.where.userId_tipo.tipo).toBe('DOCUMENTO_EXPIRADO');
    expect(call.update.canais).toEqual(['IN_APP']);
    expect(call.create.tenantId).toBe('tenant-1');
  });

  it('permite opt-out total (canais=[])', async () => {
    await notificacaoService.actualizarPreferencia('ALERTA_SISTEMA', [], CTX_T1_U1);
    const call = mocks.preferenciaUpsert.mock.calls[0]?.[0];
    expect(call.update.canais).toEqual([]);
  });
});

describe('notificacaoService.obterPreferencias', () => {
  it('filtra por tenantId + userId', async () => {
    await notificacaoService.obterPreferencias(CTX_T1_U1);
    const call = mocks.preferenciaFindMany.mock.calls[0]?.[0];
    expect(call.where.tenantId).toBe('tenant-1');
    expect(call.where.userId).toBe('user-1');
  });
});
