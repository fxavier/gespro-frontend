/**
 * Oráculo da issue #741 (TST-05) — `POST /api/webhooks/stripe` com assinatura e payloads REAIS.
 *
 * Até aqui o webhook só era exercitado com `verificarAssinaturaWebhook`/`constructEvent` dobrados
 * e com eventos montados à mão. Este ficheiro:
 *   - assina os bytes das fixtures com `stripe.webhooks.generateTestHeaderString` (HMAC-SHA256 real,
 *     o mesmo algoritmo do Stripe) e um `STRIPE_WEBHOOK_SECRET` do teste;
 *   - chama o `POST` real do Route Handler — sem dobrar `verificarAssinaturaWebhook` nem
 *     `constructEvent`; só o envio de e-mail é dobrado (o provider usa `require`);
 *   - usa como payload os eventos de `test/fixtures/stripe/`, compostos a partir do `fixtures3.json`
 *     oficial do `stripe/openapi` na versão fixada pelo SDK instalado (ver o README da pasta);
 *   - afirma a transição na base (Testcontainers) para cada evento.
 *
 * Contrato:
 *   R1  cada evento suportado, assinado, transita a `Assinatura` como o ADR-0032 / #561 descrevem;
 *   R2  timestamp fora da tolerância (10 min), segredo errado ou corpo alterado depois de assinar
 *       → 400 `ASSINATURA_INVALIDA` e a base fica exactamente igual;
 *   R3  dentro da tolerância (4 min) → aceite;
 *   R4  reentrega do mesmo evento → 200 `duplicado: true`, sem reprocessar;
 *   R5  as formas que o código lê existem nas fixtures desta versão da API.
 *
 * Requer: Docker em execução + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo autor do oráculo; um agente de implementação que o altere é BLOCKER.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import Stripe from 'stripe';
import { nuitUnico } from './helpers/nuit';

// O provider de e-mail usa `require('./noop')`, que não resolve no vitest ESM. Dobra-se só o envio.
vi.mock('@/server/email', () => ({ emailProvider: { enviar: async () => {} } }));

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

/** Segredos SÓ do teste. `constructEvent` não faz rede: a chave nunca chega ao Stripe. */
const SEGREDO = 'whsec_teste_741_assinatura_real_nao_e_um_segredo';
const CHAVE = 'sk_test_741_sem_rede';

/** Identificadores do `fixtures3.json` (não ajustados — o tenant é que se liga a eles). */
const CUS = 'cus_QXg1o8vcGmoR32';
const SUB = 'sub_1Pgc6rB7WZ01zgkWNy0Cn5nw';
const PRICE = 'price_1PgafmB7WZ01zgkW6dKueIc5';
/** `metadata.tenantId` das fixtures; o plano de teste tem o `planoId` da metadata. */
const TENANT = 'tenant-fixture-stripe-741';
const PLANO = 'FIXTURE741';
/** `created` do envelope `event` do fixtures3. */
const CREATED = new Date(1_234_567_890 * 1000);

const PASTA = path.resolve('test/fixtures/stripe');
const fixture = (nome: string) => readFileSync(path.join(PASTA, `${nome}.json`), 'utf8');

const DIA = 86_400_000;

describe.skipIf(skip)('#741 — webhook Stripe com assinatura e payloads reais (DB efémera)', () => {
  let db: any;
  let POST: (req: any) => Promise<Response>;
  let NextRequestCtor: any;
  const webhooks = new Stripe(CHAVE).webhooks;

  function assinar(payload: string, opts: { segredo?: string; timestamp?: number } = {}) {
    return webhooks.generateTestHeaderString({
      payload,
      secret: opts.segredo ?? SEGREDO,
      ...(opts.timestamp !== undefined ? { timestamp: opts.timestamp } : {}),
    });
  }

  async function enviar(corpo: string, assinatura: string) {
    const req = new NextRequestCtor('http://localhost:3000/api/webhooks/stripe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': assinatura },
      body: corpo,
    });
    const res = await POST(req);
    return { status: res.status, body: await res.json() };
  }

  /** Assina os bytes da fixture tal como estão no disco e envia-os. */
  const enviarFixture = (nome: string) => {
    const corpo = fixture(nome);
    return enviar(corpo, assinar(corpo));
  };

  async function repor(
    estado: 'TRIAL' | 'ATIVA' | 'LEITURA',
    extra: Record<string, unknown> = {},
  ) {
    await db.eventoWebhookStripe.deleteMany({ where: { tenantId: TENANT } });
    await db.assinatura.update({
      where: { tenantId: TENANT },
      data: {
        estado,
        planoAssinatura: 'BASICO',
        stripeCustomerId: CUS,
        stripeSubscriptionId: SUB,
        stripePriceId: null,
        ultimoEventoStripeEm: null,
        tentativasFalhadas: 0,
        dataAtivacao: null,
        dataCancelamento: null,
        motivoCancelamento: null,
        leituraFim: estado === 'LEITURA' ? new Date(Date.now() + 10 * DIA) : null,
        ...extra,
      },
    });
  }

  const ler = () =>
    db.assinatura.findUnique({
      where: { tenantId: TENANT },
      select: {
        estado: true,
        planoAssinatura: true,
        stripeCustomerId: true,
        stripeSubscriptionId: true,
        stripePriceId: true,
        ultimoEventoStripeEm: true,
        tentativasFalhadas: true,
        dataAtivacao: true,
        dataCancelamento: true,
        leituraFim: true,
      },
    });

  const eventos = () =>
    db.eventoWebhookStripe.findMany({
      where: { tenantId: TENANT },
      select: { stripeEventId: true, tipo: true, erro: true },
    });

  beforeAll(async () => {
    process.env.STRIPE_SECRET_KEY = CHAVE;
    process.env.STRIPE_WEBHOOK_SECRET = SEGREDO;

    ({ prismaBase: db } = await import('@/server/db/client'));
    (await import('@/server/billing/stripe-client')).resetStripeClient();
    ({ NextRequest: NextRequestCtor } = await import('next/server'));
    ({ POST } = (await import('@/app/api/webhooks/stripe/route')) as any);

    await db.plano.create({
      data: {
        codigo: PLANO,
        nome: 'Plano fixture #741',
        descricao: 'Plano de teste ligado ao Price do fixtures3',
        precoMensalUsd: '20.00',
        precoAnualUsd: '200.00',
        stripePriceIdMensal: PRICE,
        limiteUtilizadores: 5,
        limiteArmazens: 1,
        suporte: 'Email (48h)',
        ordem: 990,
      },
    });
    await db.tenant.create({
      data: { id: TENANT, nome: 'Tenant fixture #741', slug: TENANT, nuit: await nuitUnico(db) },
    });
    await db.assinatura.create({
      data: {
        tenantId: TENANT,
        estado: 'TRIAL',
        planoAssinatura: 'BASICO',
        trialFim: new Date(Date.now() + 10 * DIA),
      },
    });
  });

  const envOriginal = {
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
  };

  afterAll(async () => {
    for (const [k, v] of Object.entries(envOriginal)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    (await import('@/server/billing/stripe-client')).resetStripeClient();
    if (!db) return;
    await db.eventoWebhookStripe.deleteMany({ where: { tenantId: TENANT } });
    await db.assinatura.deleteMany({ where: { tenantId: TENANT } });
    await db.tenant.deleteMany({ where: { id: TENANT } });
    await db.plano.deleteMany({ where: { codigo: PLANO } });
  });

  beforeEach(async () => {
    await repor('ATIVA');
  });

  // ── R5 — as formas que o código lê, nesta versão da API ───────────────────────
  describe('R5 — forma real dos eventos (fixtures3, API 2026-11-18.endive)', () => {
    it('todas as fixtures são eventos da versão de API do SDK instalado', () => {
      // Subir o SDK muda isto: regenerar as fixtures (README) com o commit do novo OPENAPI_VERSION.
      for (const nome of [
        'checkout.session.completed',
        'checkout.session.completed.modo-payment',
        'customer.subscription.updated',
        'customer.subscription.deleted',
        'invoice.paid',
        'invoice.payment_failed',
        'invoice.payment_failed.ultima-tentativa',
      ]) {
        const e = JSON.parse(fixture(nome));
        expect(e.object, nome).toBe('event');
        expect(e.api_version, nome).toBe(Stripe.API_VERSION);
      }
    });

    it('subscrição: o Price vive em items.data[0].price; current_period_end só no item', () => {
      const sub = JSON.parse(fixture('customer.subscription.updated')).data.object;
      expect(sub.items.data[0].price.id).toBe(PRICE);
      expect(sub).not.toHaveProperty('current_period_end');
      expect(sub.items.data[0]).toHaveProperty('current_period_end');
    });

    it('invoice: a subscrição vem em parent.subscription_details, não em invoice.subscription', () => {
      const inv = JSON.parse(fixture('invoice.paid')).data.object;
      expect(inv.subscription ?? null).toBeNull();
      expect(inv.parent.subscription_details.subscription).toBe(SUB);
      expect(inv.customer).toBe(CUS);
    });
  });

  // ── R1 — transição por evento ────────────────────────────────────────────────
  describe('R1 — transição na base, evento a evento', () => {
    it('checkout.session.completed (subscription, paid): TRIAL → ATIVA e grava a subscrição', async () => {
      await repor('TRIAL', { stripeSubscriptionId: null });
      const antes = Date.now();

      const res = await enviarFixture('checkout.session.completed');

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ recebido: true, duplicado: false });
      const a = await ler();
      expect(a.estado).toBe('ATIVA');
      expect(a.stripeSubscriptionId).toBe(SUB);
      expect(a.stripeCustomerId).toBe(CUS);
      expect(a.tentativasFalhadas).toBe(0);
      expect(a.dataAtivacao.getTime()).toBeGreaterThanOrEqual(antes - 1000);
      expect(a.ultimoEventoStripeEm).toEqual(CREATED);
      expect(await eventos()).toEqual([
        { stripeEventId: 'evt_1Pgc76B7WZ01zgkW741chk01', tipo: 'checkout.session.completed', erro: null },
      ]);
    });

    it('checkout.session.completed tal como no fixtures3 (mode=payment, unpaid): regista e não activa', async () => {
      await repor('TRIAL');

      const res = await enviarFixture('checkout.session.completed.modo-payment');

      expect(res.status).toBe(200);
      const a = await ler();
      expect(a.estado).toBe('TRIAL');
      expect(a.dataAtivacao).toBeNull();
      expect((await eventos()).map((e: any) => e.stripeEventId)).toEqual([
        'evt_1Pgc76B7WZ01zgkW741chk02',
      ]);
    });

    it('customer.subscription.updated (active): LEITURA → ATIVA, Price e plano pelo item', async () => {
      await repor('LEITURA');

      const res = await enviarFixture('customer.subscription.updated');

      expect(res.status).toBe(200);
      const a = await ler();
      expect(a.estado).toBe('ATIVA');
      expect(a.stripePriceId).toBe(PRICE);
      expect(a.planoAssinatura).toBe(PLANO);
      expect(a.leituraFim).toBeNull();
      expect(a.tentativasFalhadas).toBe(0);
      expect(a.dataAtivacao).not.toBeNull();
      expect(a.ultimoEventoStripeEm).toEqual(CREATED);
    });

    it('customer.subscription.deleted: ATIVA → LEITURA por 30 dias, com data de cancelamento', async () => {
      const antes = Date.now();

      const res = await enviarFixture('customer.subscription.deleted');

      expect(res.status).toBe(200);
      const a = await ler();
      expect(a.estado).toBe('LEITURA');
      expect(a.dataCancelamento.getTime()).toBeGreaterThanOrEqual(antes - 1000);
      const dias = (a.leituraFim.getTime() - antes) / DIA;
      expect(dias).toBeGreaterThan(29.9);
      expect(dias).toBeLessThan(30.1);
      expect(a.planoAssinatura).toBe('BASICO');
    });

    it('invoice.paid: LEITURA → ATIVA, zera tentativas e tira o fim da Leitura', async () => {
      await repor('LEITURA', { tentativasFalhadas: 2 });

      const res = await enviarFixture('invoice.paid');

      expect(res.status).toBe(200);
      const a = await ler();
      expect(a.estado).toBe('ATIVA');
      expect(a.tentativasFalhadas).toBe(0);
      expect(a.leituraFim).toBeNull();
      expect(a.dataAtivacao).not.toBeNull();
    });

    it('invoice.payment_failed com nova tentativa agendada: conta a falha e não transita', async () => {
      const res = await enviarFixture('invoice.payment_failed');

      expect(res.status).toBe(200);
      const a = await ler();
      expect(a.estado).toBe('ATIVA');
      expect(a.tentativasFalhadas).toBe(1);
      expect(a.leituraFim).toBeNull();
    });

    it('invoice.payment_failed sem próxima tentativa: ATIVA → LEITURA', async () => {
      const res = await enviarFixture('invoice.payment_failed.ultima-tentativa');

      expect(res.status).toBe(200);
      const a = await ler();
      expect(a.estado).toBe('LEITURA');
      expect(a.tentativasFalhadas).toBe(1);
      expect(a.leituraFim).not.toBeNull();
    });

    /**
     * Defeito encontrado por este oráculo (#741, corrigido em c672df7b): nesta versão da API o
     * invoice não tem `subscription` — a subscrição vem em `parent.subscription_details.subscription`
     * (R5). Antes, o webhook lia `invoice.subscription` e resolvia o tenant SÓ pelo customer; uma
     * Assinatura sem customer gravado (ou com outro) ficava em 503 em ciclo. O customer é anulado
     * para que só a subscrição possa resolver.
     */
    it('invoice.paid resolve o tenant pela subscrição de parent.subscription_details', async () => {
      await repor('LEITURA', { stripeCustomerId: null });

      const res = await enviarFixture('invoice.paid');

      expect(res.status).toBe(200);
      expect((await ler()).estado).toBe('ATIVA');
    });

    /**
     * Caminho legado: forma SINTÉTICA de versões antigas da API (anteriores à `basil`), em que o
     * invoice trazia `subscription` no topo e não tinha `parent`. Não há fixture oficial desta
     * forma na versão fixada; deriva-se da fixture real `invoice.paid` movendo a subscrição para o
     * topo e removendo `parent`. Eventos assim podem chegar de endpoints com versão antiga fixada.
     */
    it('invoice.paid legado (subscription no topo, sem parent — forma sintética) também resolve', async () => {
      await repor('LEITURA', { stripeCustomerId: null });
      const evento = JSON.parse(fixture('invoice.paid'));
      evento.id = 'evt_1Pgc76B7WZ01zgkW741inv04';
      evento.data.object.subscription = SUB;
      delete evento.data.object.parent;
      const corpo = JSON.stringify(evento, null, 2);

      const res = await enviar(corpo, assinar(corpo));

      expect(res.status).toBe(200);
      expect((await ler()).estado).toBe('ATIVA');
      expect((await eventos()).map((e: any) => e.stripeEventId)).toEqual([
        'evt_1Pgc76B7WZ01zgkW741inv04',
      ]);
    });
  });

  // ── R2/R3 — autenticação pela assinatura ─────────────────────────────────────
  describe('R2/R3 — assinatura HMAC e tolerância', () => {
    async function recusadoSemEfeito(corpo: string, assinatura: string) {
      await repor('LEITURA');
      const antes = await ler();

      const res = await enviar(corpo, assinatura);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ASSINATURA_INVALIDA');
      expect(await ler()).toEqual(antes);
      expect(await eventos()).toEqual([]);
    }

    it('timestamp 10 min no passado (fora dos 300 s) → 400 e nada muda', async () => {
      const corpo = fixture('invoice.paid');
      const t = Math.floor(Date.now() / 1000) - 600;
      await recusadoSemEfeito(corpo, assinar(corpo, { timestamp: t }));
    });

    it('timestamp 4 min no passado (dentro da tolerância) → aceite', async () => {
      await repor('LEITURA');
      const corpo = fixture('invoice.paid');
      const t = Math.floor(Date.now() / 1000) - 240;

      const res = await enviar(corpo, assinar(corpo, { timestamp: t }));

      expect(res.status).toBe(200);
      expect((await ler()).estado).toBe('ATIVA');
    });

    it('assinado com outro segredo → 400 e nada muda', async () => {
      const corpo = fixture('invoice.paid');
      await recusadoSemEfeito(corpo, assinar(corpo, { segredo: 'whsec_outro_segredo_qualquer' }));
    });

    it('corpo alterado depois de assinar (status trocado) → 400 e nada muda', async () => {
      const corpo = fixture('customer.subscription.updated');
      const assinatura = assinar(corpo);
      const adulterado = corpo.replace('"status": "active"', '"status": "trialing"');
      expect(adulterado).not.toBe(corpo);
      await recusadoSemEfeito(adulterado, assinatura);
    });

    it('o mesmo JSON reserializado (bytes diferentes) → 400: a assinatura é sobre os bytes crus', async () => {
      const corpo = fixture('invoice.paid');
      const assinatura = assinar(corpo);
      await recusadoSemEfeito(JSON.stringify(JSON.parse(corpo)), assinatura);
    });
  });

  // ── R4 — idempotência ────────────────────────────────────────────────────────
  describe('R4 — reentrega do mesmo evento', () => {
    it('invoice.payment_failed entregue duas vezes conta UMA falha; a segunda é duplicado', async () => {
      const primeira = await enviarFixture('invoice.payment_failed');
      const segunda = await enviarFixture('invoice.payment_failed');

      expect(primeira.status).toBe(200);
      expect(primeira.body.data.duplicado).toBe(false);
      expect(segunda.status).toBe(200);
      expect(segunda.body.data.duplicado).toBe(true);
      expect((await ler()).tentativasFalhadas).toBe(1);
      expect(await eventos()).toHaveLength(1);
    });
  });
});
