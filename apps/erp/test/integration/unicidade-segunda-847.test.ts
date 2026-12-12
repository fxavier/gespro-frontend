/**
 * Oráculo — issue #847: um leitor de P2002 traduzia QUALQUER violação de unicidade para a mensagem
 * da unicidade que conhecia. Cada escrita abaixo tem duas unicidades; dispara-se a segunda (a que
 * o leitor não conhecia) e prova-se que ela sai com a mensagem certa, ou propaga, em vez de cair na
 * tradução da primeira. Para cada leitor fica também o caso da primeira unicidade, provado pelo
 * P2002 REAL (não pela pré-verificação do serviço), para mostrar que a tradução original continua.
 *
 * Contrato:
 *   W1 `guardarCircuito` (criar circuito): o mesmo utilizador duas vezes no mesmo nível viola
 *      `AprovadorNivel @@unique([nivelAprovacaoId, usuarioId])` → `APROVADOR_DUPLICADO`, nunca
 *      `WORKFLOW_DUPLICADO`; nada é gravado.
 *   W2 Dois circuitos com o mesmo nome em corrida (o homónimo ainda por confirmar quando o serviço
 *      verifica) → o P2002 de `@@unique([tenantId, nome])` continua a ser `WORKFLOW_DUPLICADO`.
 *   S1 Webhook Stripe cujo evento escreveria na Assinatura A o `stripeCustomerId` que a Assinatura B
 *      já tem → o P2002 de `Assinatura.stripeCustomerId` PROPAGA (o webhook responde erro e a
 *      Stripe repete); o evento NÃO fica registado como processado e A não muda. Antes era
 *      `duplicado: true` e o evento perdia-se em silêncio.
 *   S2 Duas entregas do MESMO evento em corrida (a primeira por confirmar quando a segunda faz a
 *      pré-verificação) → o P2002 de `EventoWebhookStripe.stripeEventId` continua `duplicado: true`.
 *   T1 `actualizarDadosEmpresa` num tenant sem `ConfiguracaoFiscal`, com outra escrita a criar a
 *      configuração entre a leitura e o `create` → o P2002 de `ConfiguracaoFiscal.tenantId` PROPAGA,
 *      nunca `NUIT_DUPLICADO` (o NUIT nem mudou).
 *   T2 Outro tenant a gravar o mesmo NUIT em corrida (por confirmar quando o serviço verifica) → o
 *      P2002 de `Tenant.nuit` continua `NUIT_DUPLICADO`.
 *
 * As corridas são deterministas (molde `helpers/corrida.ts`): um árbitro com cliente próprio grava a
 * linha concorrente numa tx por confirmar, espera em `pg_stat_activity` até ver o serviço bloqueado
 * no índice único, e só então confirma — o serviço recebe o 23505 real, pelo adapter-pg real.
 *
 * O S1 só cobre `stripeCustomerId`: pelo webhook, um `stripeSubscriptionId` alheio não chega a ser
 * escrito noutra Assinatura — `resolverTenant` procura primeiro pela subscrição, logo o evento
 * resolve para a dona dela.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo verificador do #847; um agente de implementação que o altere é BLOCKER.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type Stripe from 'stripe';
import { nuitUnico } from './helpers/nuit';
import { criarArbitro, comTrancaSegura } from './helpers/corrida';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => null) }));
vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
  unstable_cache: (fn: unknown) => fn,
}));

type Ctx = { tenantId: string; userId: string };

describe.skipIf(skip)('#847 — a segunda unicidade não cai na tradução da primeira (DB efémera)', () => {
  let db: any;
  let arbitro: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let compras: any;
  let tenantAdmin: any;
  let processar: (evento: Stripe.Event) => Promise<{ duplicado: boolean; transitou: boolean }>;
  let Prisma: typeof import('@prisma/client').Prisma;

  const sufixo = Date.now();
  let seq = 0;

  async function novoTenant(rotulo: string): Promise<{ id: string; nuit: string }> {
    const n = ++seq;
    const id = `tenant-uni2-847-${rotulo}-${sufixo}-${n}`;
    const nuit = await nuitUnico(db);
    await db.tenant.create({ data: { id, nome: `Tenant 847 ${rotulo} ${n}`, slug: `uni2-847-${rotulo}-${sufixo}-${n}`, nuit } });
    return { id, nuit };
  }

  async function capturar(fn: () => Promise<unknown>): Promise<any> {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    return undefined;
  }

  function p2002Cru(e: any) {
    expect(e, 'devia ter propagado um erro').toBeDefined();
    expect(e?.code, `o P2002 tinha de propagar, veio ${e?.name}/${e?.code}: ${e?.message}`).toBe('P2002');
    expect(e).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ comprasService: compras } = (await import('@/server/services/compras/compras.service')) as any);
    ({ tenantAdminService: tenantAdmin } = (await import('@/server/services/plataforma/tenant-admin.service')) as any);
    processar = ((await import('@/server/services/plataforma/assinatura.service')) as any).processarEventoWebhook;
    ({ Prisma } = await import('@prisma/client'));
    arbitro = criarArbitro();
  });

  afterAll(async () => {
    if (arbitro) await arbitro.$disconnect();
  });

  // -------------------------------------------------------------------------------------------
  // Circuitos de aprovação (compras.service — guardarCircuito)
  // -------------------------------------------------------------------------------------------

  const circuito = (nome: string, aprovadores: string[]) => ({
    nome,
    tipo: 'REQUISICAO_COMPRA',
    ativo: false,
    niveis: [
      {
        nivel: 1,
        nome: 'Chefia',
        valorMinimo: 0,
        valorMaximo: 1_000_000,
        tipoAprovacao: 'QUALQUER_UM',
        aprovadores: aprovadores.map((u) => ({ usuarioId: u, email: `${u}@test.mz` })),
      },
    ],
  });

  it('W1 — o mesmo aprovador duas vezes no mesmo nível → APROVADOR_DUPLICADO, não WORKFLOW_DUPLICADO', async () => {
    const t = await novoTenant('w1');
    const ctx: Ctx = { tenantId: t.id, userId: `user-847-w1-${sufixo}` };
    const nome = `Circuito 847 W1 ${sufixo}`;

    const e = await capturar(() =>
      runCtx(ctx, () => compras.criarConfiguracaoWorkflow(circuito(nome, ['aprov-847-a', 'aprov-847-a']), ctx)),
    );

    expect(e?.code, `mensagem: ${e?.message}`).toBe('APROVADOR_DUPLICADO');
    expect(e?.name).toBe('BusinessRuleError');
    expect(await db.configuracaoWorkflow.count({ where: { tenantId: t.id } }), 'nada gravado').toBe(0);
  });

  it('W2 — mesmo nome em corrida (P2002 real de [tenantId, nome]) → continua WORKFLOW_DUPLICADO', async () => {
    const t = await novoTenant('w2');
    const ctx: Ctx = { tenantId: t.id, userId: `user-847-w2-${sufixo}` };
    const nome = `Circuito 847 W2 ${sufixo}`;

    const { resultados, bloqueados } = await comTrancaSegura(
      arbitro,
      (tx) => tx.configuracaoWorkflow.create({ data: { tenantId: t.id, nome, tipo: 'PEDIDO_COMPRA', ativo: false } }),
      1,
      () => [runCtx(ctx, () => compras.criarConfiguracaoWorkflow(circuito(nome, ['aprov-847-b']), ctx))],
    );

    expect(bloqueados, 'o serviço tinha de bloquear no índice único').toBeGreaterThanOrEqual(1);
    const [r] = resultados;
    expect(r.status).toBe('rejected');
    const e = (r as PromiseRejectedResult).reason;
    expect(e?.code, `mensagem: ${e?.message}`).toBe('WORKFLOW_DUPLICADO');
    expect(await db.configuracaoWorkflow.count({ where: { tenantId: t.id } })).toBe(1);
  });

  // -------------------------------------------------------------------------------------------
  // Webhook Stripe (assinatura.service — processarEventoWebhook)
  // -------------------------------------------------------------------------------------------

  async function novaAssinatura(rotulo: string, estado: 'TRIAL' | 'ATIVA') {
    const t = await novoTenant(rotulo);
    const customer = `cus_847_${rotulo}_${sufixo}_${seq}`;
    const sub = `sub_847_${rotulo}_${sufixo}_${seq}`;
    await db.assinatura.create({
      data: {
        tenantId: t.id,
        estado,
        planoAssinatura: 'BASICO',
        trialFim: new Date(Date.now() + 10 * 86_400_000),
        stripeCustomerId: customer,
        stripeSubscriptionId: sub,
      },
    });
    return { tenantId: t.id, customer, sub };
  }

  const eventoSubscricao = (id: string, sub: string, customer: string, status: string): Stripe.Event =>
    ({
      id,
      object: 'event',
      type: 'customer.subscription.updated',
      created: Math.floor(Date.now() / 1000),
      data: { object: { id: sub, object: 'subscription', customer, status } },
    }) as unknown as Stripe.Event;

  const lerAssinatura = (tenantId: string) =>
    db.assinatura.findFirst({
      where: { tenantId },
      select: { estado: true, stripeCustomerId: true, stripeSubscriptionId: true },
    });

  it('S1 — o evento escreveria o stripeCustomerId de OUTRA Assinatura → o P2002 propaga e o evento não fica perdido', async () => {
    const a = await novaAssinatura('s1a', 'TRIAL');
    const b = await novaAssinatura('s1b', 'ATIVA');
    const antes = await lerAssinatura(a.tenantId);
    const eventoId = `evt_847_s1_${sufixo}`;

    // Resolve para A (pela subscrição de A) e traz o customer que B já tem.
    const e = await capturar(() => processar(eventoSubscricao(eventoId, a.sub, b.customer, 'active')));

    p2002Cru(e);
    expect(
      await db.eventoWebhookStripe.findUnique({ where: { stripeEventId: eventoId } }),
      'o evento não pode ficar registado como processado: a Stripe tem de o reentregar',
    ).toBeNull();
    expect(await lerAssinatura(a.tenantId), 'A não muda').toEqual(antes);
    expect((await lerAssinatura(b.tenantId)).stripeCustomerId).toBe(b.customer);
  });

  it('S2 — duas entregas do mesmo evento em corrida (P2002 real de stripeEventId) → continua duplicado', async () => {
    const a = await novaAssinatura('s2', 'TRIAL');
    const antes = await lerAssinatura(a.tenantId);
    const eventoId = `evt_847_s2_${sufixo}`;

    const { resultados, bloqueados } = await comTrancaSegura(
      arbitro,
      (tx) => tx.eventoWebhookStripe.create({ data: { stripeEventId: eventoId, tipo: 'customer.subscription.updated', tenantId: a.tenantId } }),
      1,
      () => [processar(eventoSubscricao(eventoId, a.sub, a.customer, 'active'))],
    );

    expect(bloqueados, 'a segunda entrega tinha de bloquear no índice único').toBeGreaterThanOrEqual(1);
    const [r] = resultados;
    expect(r.status, String((r as PromiseRejectedResult).reason)).toBe('fulfilled');
    expect((r as PromiseFulfilledResult<any>).value).toMatchObject({ duplicado: true, transitou: false });
    expect(await lerAssinatura(a.tenantId), 'a perdedora não aplica nada').toEqual(antes);
  });

  // -------------------------------------------------------------------------------------------
  // Dados da empresa (tenant-admin.service — actualizarDadosEmpresa)
  // -------------------------------------------------------------------------------------------

  const dados = (nuit: string) => ({
    nome: 'Empresa 847',
    nuit,
    regimeIva: 'NORMAL',
    endereco: 'Av. 847',
    cidade: 'Maputo',
    provincia: 'Maputo Cidade',
    codigoPostal: '',
    email: '',
    telefone: '',
  });

  it('T1 — ConfiguracaoFiscal criada em corrida (P2002 de tenantId) → propaga, nunca NUIT_DUPLICADO', async () => {
    const t = await novoTenant('t1');
    const ctx: Ctx = { tenantId: t.id, userId: `user-847-t1-${sufixo}` };
    expect(await db.configuracaoFiscal.count({ where: { tenantId: t.id } })).toBe(0);

    const { resultados, bloqueados } = await comTrancaSegura(
      arbitro,
      (tx) => tx.configuracaoFiscal.create({ data: { tenantId: t.id } }),
      1,
      // O NUIT é o do próprio tenant: não há duplicado nenhum de NUIT.
      () => [runCtx(ctx, () => tenantAdmin.actualizarDadosEmpresa(dados(t.nuit), ctx))],
    );

    expect(bloqueados, 'o serviço tinha de bloquear no índice único de ConfiguracaoFiscal.tenantId').toBeGreaterThanOrEqual(1);
    const [r] = resultados;
    expect(r.status).toBe('rejected');
    const e = (r as PromiseRejectedResult).reason;
    expect(e?.code, `veio ${e?.name}/${e?.code}: ${e?.message}`).not.toBe('NUIT_DUPLICADO');
    p2002Cru(e);
    expect(await db.configuracaoFiscal.count({ where: { tenantId: t.id } })).toBe(1);
  });

  it('T2 — outro tenant grava o mesmo NUIT em corrida (P2002 real de Tenant.nuit) → continua NUIT_DUPLICADO', async () => {
    const t = await novoTenant('t2');
    const outro = await novoTenant('t2o');
    const ctx: Ctx = { tenantId: t.id, userId: `user-847-t2-${sufixo}` };
    const nuitAlvo = await nuitUnico(db);

    const { resultados, bloqueados } = await comTrancaSegura(
      arbitro,
      (tx) => tx.tenant.update({ where: { id: outro.id }, data: { nuit: nuitAlvo } }),
      1,
      () => [runCtx(ctx, () => tenantAdmin.actualizarDadosEmpresa(dados(nuitAlvo), ctx))],
    );

    expect(bloqueados, 'o serviço tinha de bloquear no índice único de Tenant.nuit').toBeGreaterThanOrEqual(1);
    const [r] = resultados;
    expect(r.status).toBe('rejected');
    const e = (r as PromiseRejectedResult).reason;
    expect(e?.code, `mensagem: ${e?.message}`).toBe('NUIT_DUPLICADO');
    expect((await db.tenant.findFirst({ where: { id: t.id } })).nuit, 'o NUIT do tenant não mudou').toBe(t.nuit);
  });
});
