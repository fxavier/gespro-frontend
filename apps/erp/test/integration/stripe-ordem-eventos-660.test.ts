/**
 * Oráculo da issue #660 — seguimento do #561 (ordem dos eventos Stripe).
 *
 * Três buracos deixados pela trava de ordem `ultimoEventoStripeEm`:
 *
 *   D1 Contador de dunning fora da trava. Um `invoice.payment_failed` antigo (T1) entregue
 *      depois de um `invoice.paid` mais recente (T2) somava +1 a `tentativasFalhadas`; na
 *      ordem inversa, o `paid` antigo (T1) repunha `tentativasFalhadas: 0` por cima da falha
 *      mais recente (T2).
 *   D2 Patch calculado com o estado estaleiro. O `invoice.paid` decidia `dataAtivacao` e a
 *      notificação «Subscrição reactivada» pelo estado lido ANTES da transacção; se outro
 *      evento passou a assinatura a LEITURA entretanto, o retry aplicava LEITURA → ATIVA sem
 *      `dataAtivacao` e sem avisar ninguém. Prova determinista: a tx do teste segura a linha
 *      (`FOR UPDATE`), o evento arranca, espera-se em `pg_stat_activity` até o ver bloqueado,
 *      e só então a tx muda o estado e liberta (molde `caixa-fecho-tranca-558`).
 *   D3 Transição inválida não avançava a marca. FECHADA + `subscription.deleted` (T2) é
 *      FECHADA → LEITURA, inválida: ignorado sem marcar; depois `invoice.paid` (T1 < T2)
 *      aplicava FECHADA → ATIVA — ATIVA com a subscrição apagada no Stripe.
 *
 * Requer: Docker em execução + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type Stripe from 'stripe';
import { nuitUnico } from './helpers/nuit';

// O despacho pós-commit das notificações envia e-mail; aqui não há pilha de e-mail.
vi.mock('@/server/email', () => ({ emailProvider: { enviar: async () => {} } }));

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

describe.skipIf(skip)('#660 — dunning e retry respeitam a ordem dos eventos Stripe (DB efémera)', () => {
  let db: any;
  let processar: (evento: Stripe.Event) => Promise<{ transitou: boolean; duplicado: boolean }>;

  const sufixo = `s660-${Date.now()}`;
  const tenants: string[] = [];
  let seq = 0;
  let permGerir: string;

  /** Segundos Unix, como o `created` do Stripe. */
  const T1 = 1_790_000_000;
  const T2 = T1 + 60;
  const T3 = T2 + 60;

  async function criarAssinatura(
    estado: 'ATIVA' | 'LEITURA' | 'FECHADA',
    extra: Record<string, unknown> = {},
  ) {
    const n = ++seq;
    const id = `t-${sufixo}-${n}`;
    await db.tenant.create({
      data: { id, nome: `Tenant 660 ${n}`, slug: `${sufixo}-${n}`, nuit: await nuitUnico(db) },
    });
    tenants.push(id);
    // Um administrador com `assinatura:gerir`, para as notificações terem destinatário.
    const papel = await db.role.create({ data: { tenantId: id, nome: 'ADMIN' } });
    await db.rolePermission.create({ data: { roleId: papel.id, permissionId: permGerir } });
    const user = await db.user.create({
      data: {
        id: `u-${sufixo}-${n}`,
        tenantId: id,
        email: `admin-${sufixo}-${n}@test.mz`,
        nome: 'admin',
        keycloakSub: `kc-${sufixo}-${n}`,
      },
    });
    await db.userRole.create({ data: { userId: user.id, roleId: papel.id } });

    const sub = `sub_${sufixo}_${n}`;
    const customer = `cus_${sufixo}_${n}`;
    await db.assinatura.create({
      data: {
        tenantId: id,
        estado,
        planoAssinatura: 'BASICO',
        trialFim: new Date(Date.now() - 60 * 86_400_000),
        stripeCustomerId: customer,
        stripeSubscriptionId: sub,
        ...extra,
      },
    });
    return { tenantId: id, sub, customer };
  }

  function eventoSub(
    tipo: 'customer.subscription.deleted',
    alvo: { sub: string; customer: string },
    created: number,
  ): Stripe.Event {
    return {
      id: `evt_${sufixo}_${++seq}`,
      object: 'event',
      type: tipo,
      created,
      data: {
        object: { id: alvo.sub, object: 'subscription', customer: alvo.customer, status: 'canceled' },
      },
    } as unknown as Stripe.Event;
  }

  function eventoFactura(
    tipo: 'invoice.paid' | 'invoice.payment_failed',
    alvo: { sub: string; customer: string },
    created: number,
  ): Stripe.Event {
    return {
      id: `evt_${sufixo}_${++seq}`,
      object: 'event',
      type: tipo,
      created,
      data: {
        object: {
          id: `in_${sufixo}_${seq}`,
          object: 'invoice',
          customer: alvo.customer,
          subscription: alvo.sub,
          status: 'open',
          // Retry pendente: a falha só conta, não abre a Leitura.
          next_payment_attempt: tipo === 'invoice.payment_failed' ? T3 + 86_400 : null,
        },
      },
    } as unknown as Stripe.Event;
  }

  async function ler(tenantId: string) {
    return db.assinatura.findFirst({
      where: { tenantId },
      select: { estado: true, tentativasFalhadas: true, dataAtivacao: true, ultimoEventoStripeEm: true },
    });
  }

  async function notificacoes(tenantId: string, titulo: string): Promise<number> {
    return db.notificacao.count({ where: { tenantId, titulo } });
  }

  /** Espera até haver `n` ligações à espera de tranca (molde #558). */
  async function esperarPorTranca(n: number): Promise<number> {
    let visto = 0;
    for (let i = 0; i < 100; i++) {
      const [{ c }] = await db.$queryRaw`
        SELECT count(*)::int AS c FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND datname = current_database()`;
      visto = c;
      if (c >= n) break;
      await new Promise((res) => setTimeout(res, 50));
    }
    return visto;
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    const mod: any = await import('@/server/services/plataforma/assinatura.service');
    processar = mod.processarEventoWebhook;
    const p = await db.permission.upsert({
      where: { code: 'assinatura:gerir' },
      update: {},
      create: { code: 'assinatura:gerir', descricao: 'assinatura:gerir' },
    });
    permGerir = p.id;
  });

  afterAll(async () => {
    if (!db) return;
    await db.notificacao.deleteMany({ where: { tenantId: { in: tenants } } });
    await db.eventoWebhookStripe.deleteMany({ where: { tenantId: { in: tenants } } });
    await db.assinatura.deleteMany({ where: { tenantId: { in: tenants } } });
    await db.userRole.deleteMany({ where: { user: { tenantId: { in: tenants } } } });
    await db.user.deleteMany({ where: { tenantId: { in: tenants } } });
    await db.rolePermission.deleteMany({ where: { role: { tenantId: { in: tenants } } } });
    await db.role.deleteMany({ where: { tenantId: { in: tenants } } });
    await db.tenant.deleteMany({ where: { id: { in: tenants } } });
  });

  it('D1a — `payment_failed(T1)` entregue depois de `paid(T2)` não conta a tentativa', async () => {
    const a = await criarAssinatura('ATIVA');

    await processar(eventoFactura('invoice.paid', a, T2));
    const falhaAntiga = await processar(eventoFactura('invoice.payment_failed', a, T1));

    expect(falhaAntiga.duplicado).toBe(false);
    expect(falhaAntiga.transitou).toBe(false);
    const depois = await ler(a.tenantId);
    expect(depois.estado).toBe('ATIVA');
    expect(depois.tentativasFalhadas).toBe(0);
    // Evento antigo: nem o aviso de falha sai.
    expect(await notificacoes(a.tenantId, 'Pagamento da subscrição falhou')).toBe(0);
  });

  it('D1b — `paid(T1)` entregue depois de `payment_failed(T2)` não apaga a falha', async () => {
    const a = await criarAssinatura('ATIVA');

    await processar(eventoFactura('invoice.payment_failed', a, T2));
    expect((await ler(a.tenantId)).tentativasFalhadas).toBe(1);

    const pagoAntigo = await processar(eventoFactura('invoice.paid', a, T1));
    expect(pagoAntigo.duplicado).toBe(false);
    const depois = await ler(a.tenantId);
    expect(depois.estado).toBe('ATIVA');
    expect(depois.tentativasFalhadas).toBe(1);

    // Controlo: um pagamento MAIS RECENTE continua a repor o contador.
    await processar(eventoFactura('invoice.paid', a, T3));
    expect((await ler(a.tenantId)).tentativasFalhadas).toBe(0);
  });

  it('D2 — `invoice.paid` em corrida com a passagem a LEITURA recalcula o patch a partir do estado relido', async () => {
    const a = await criarAssinatura('ATIVA', { dataAtivacao: null });
    const pago = eventoFactura('invoice.paid', a, T3);

    let corrida!: Promise<PromiseSettledResult<unknown>[]>;
    await db.$transaction(
      async (tx: any) => {
        const [linha] = await tx.$queryRaw`
          SELECT id FROM "Assinatura" WHERE "tenantId" = ${a.tenantId} FOR UPDATE`;
        // O evento resolve o tenant (lê ATIVA, ainda confirmado) e bloqueia no UPDATE.
        corrida = Promise.allSettled([processar(pago)]);
        expect(await esperarPorTranca(1)).toBeGreaterThanOrEqual(1);
        // Entretanto, um evento anterior (T2) passa a assinatura a LEITURA.
        await tx.assinatura.update({
          where: { id: linha.id },
          data: {
            estado: 'LEITURA',
            leituraFim: new Date(Date.now() + 30 * 86_400_000),
            ultimoEventoStripeEm: new Date(T2 * 1000),
          },
        });
      },
      { timeout: 30_000 },
    );
    const [r] = await corrida;
    expect(r.status).toBe('fulfilled');

    const depois = await ler(a.tenantId);
    expect(depois.estado).toBe('ATIVA');
    // LEITURA → ATIVA é uma reactivação: data de activação e aviso ao administrador.
    expect(depois.dataAtivacao).not.toBeNull();
    expect(await notificacoes(a.tenantId, 'Subscrição reactivada')).toBe(1);
  });

  it('D3 — FECHADA: `deleted(T2)` recusado por transição inválida ainda avança a marca; `paid(T1)` não reactiva', async () => {
    const a = await criarAssinatura('FECHADA');

    const apagado = await processar(eventoSub('customer.subscription.deleted', a, T2));
    expect(apagado.transitou).toBe(false);
    const marcado = await ler(a.tenantId);
    expect(marcado.estado).toBe('FECHADA');
    expect(marcado.ultimoEventoStripeEm?.getTime()).toBe(T2 * 1000);

    const pagoAntigo = await processar(eventoFactura('invoice.paid', a, T1));
    expect(pagoAntigo.transitou).toBe(false);
    expect((await ler(a.tenantId)).estado).toBe('FECHADA');

    // Controlo: um pagamento mais recente reactiva.
    const pagoNovo = await processar(eventoFactura('invoice.paid', a, T3));
    expect(pagoNovo.transitou).toBe(true);
    expect((await ler(a.tenantId)).estado).toBe('ATIVA');
  });
});
