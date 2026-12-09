#!/usr/bin/env node
/**
 * Gera os eventos Stripe desta pasta a partir do `fixtures3.json` OFICIAL do repositório
 * `stripe/openapi` (#741). Não há conta nem CLI Stripe aqui: nada é inventado — cada evento é
 * o envelope `event` do fixtures3 com o recurso do fixtures3 em `data.object`, e só se tocam os
 * campos listados em `AJUSTES` (que o README repete, um a um).
 *
 * Uso (a partir de apps/erp):
 *   curl -sSfL -o /tmp/fixtures3.json \
 *     https://raw.githubusercontent.com/stripe/openapi/ba85253e4a8afb454d69bde37525b359cc0d1553/openapi/fixtures3.json
 *   node test/fixtures/stripe/gerar.mjs /tmp/fixtures3.json
 *
 * Reexecutar com o mesmo commit tem de reproduzir os ficheiros byte a byte (o teste verifica a
 * presença das formas que o código lê, não este script).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const origem = process.argv[2];
if (!origem) {
  console.error('uso: node gerar.mjs <caminho para fixtures3.json>');
  process.exit(1);
}

const { resources: r } = JSON.parse(readFileSync(origem, 'utf8'));
const aqui = path.dirname(fileURLToPath(import.meta.url));

/** Versão da API fixada pelo SDK instalado (`node_modules/stripe/cjs/apiVersion.js`). */
const API_VERSION = '2026-11-18.endive';
/** Identificadores do próprio fixtures3 — mantidos, para o teste ligar o tenant a eles. */
const CUS = r.subscription.customer; // cus_QXg1o8vcGmoR32
const SUB = r.subscription.id; // sub_1Pgc6rB7WZ01zgkWNy0Cn5nw
const PRICE = r.subscription.items.data[0].price.id; // price_1PgafmB7WZ01zgkW6dKueIc5
/** O que `iniciarCheckout` escreve em `metadata` (o webhook NÃO o lê para resolver o tenant). */
const METADATA = { tenantId: 'tenant-fixture-stripe-741', planoId: 'FIXTURE741', ciclo: 'MENSAL' };

const clone = (o) => JSON.parse(JSON.stringify(o));

function evento(id, tipo, objecto, extra = {}) {
  const e = clone(r.event);
  e.id = id;
  e.type = tipo;
  e.api_version = API_VERSION;
  e.data = { object: objecto, ...extra };
  return e;
}

const ficheiros = {};

// 1. checkout.session.completed — sessão de subscrição paga.
{
  const s = clone(r['checkout.session']);
  s.mode = 'subscription';
  s.payment_status = 'paid';
  s.status = 'complete';
  s.customer = CUS;
  s.subscription = SUB;
  s.payment_intent = null;
  s.url = null;
  s.metadata = { ...METADATA };
  ficheiros['checkout.session.completed.json'] = evento(
    'evt_1Pgc76B7WZ01zgkW741chk01',
    'checkout.session.completed',
    s,
  );
}

// 2. checkout.session.completed — o recurso do fixtures3 tal como vem (mode=payment, unpaid).
{
  const s = clone(r['checkout.session']);
  s.customer = CUS;
  ficheiros['checkout.session.completed.modo-payment.json'] = evento(
    'evt_1Pgc76B7WZ01zgkW741chk02',
    'checkout.session.completed',
    s,
  );
}

// 3. customer.subscription.updated — subscrição `active` (status do fixtures3).
{
  const s = clone(r.subscription);
  s.metadata = { ...METADATA };
  ficheiros['customer.subscription.updated.json'] = evento(
    'evt_1Pgc76B7WZ01zgkW741sub01',
    'customer.subscription.updated',
    s,
  );
}

// 4. customer.subscription.deleted — subscrição terminada.
{
  const s = clone(r.subscription);
  s.metadata = { ...METADATA };
  s.status = 'canceled';
  ficheiros['customer.subscription.deleted.json'] = evento(
    'evt_1Pgc76B7WZ01zgkW741sub02',
    'customer.subscription.deleted',
    s,
  );
}

/** Invoice de subscrição: o `parent` passa de `quote_details` a `subscription_details`. */
function invoiceDeSubscricao() {
  const i = clone(r.invoice);
  i.customer = CUS;
  i.parent = {
    quote_details: null,
    subscription_details: { metadata: { ...METADATA }, subscription: SUB },
    type: 'subscription_details',
  };
  i.billing_reason = 'subscription_cycle';
  return i;
}

// 5. invoice.paid
{
  const i = invoiceDeSubscricao();
  i.status = 'paid';
  i.attempted = true;
  i.attempt_count = 1;
  i.amount_paid = i.amount_due;
  i.amount_remaining = 0;
  i.next_payment_attempt = null;
  ficheiros['invoice.paid.json'] = evento('evt_1Pgc76B7WZ01zgkW741inv01', 'invoice.paid', i);
}

// 6. invoice.payment_failed — com nova tentativa agendada (`next_payment_attempt` do fixtures3).
{
  const i = invoiceDeSubscricao();
  i.status = 'open';
  i.attempted = true;
  i.attempt_count = 1;
  ficheiros['invoice.payment_failed.json'] = evento(
    'evt_1Pgc76B7WZ01zgkW741inv02',
    'invoice.payment_failed',
    i,
  );
}

// 7. invoice.payment_failed — última tentativa (o Stripe deixa de agendar: `next_payment_attempt: null`).
{
  const i = invoiceDeSubscricao();
  i.status = 'open';
  i.attempted = true;
  i.attempt_count = 4;
  i.next_payment_attempt = null;
  ficheiros['invoice.payment_failed.ultima-tentativa.json'] = evento(
    'evt_1Pgc76B7WZ01zgkW741inv03',
    'invoice.payment_failed',
    i,
  );
}

for (const [nome, conteudo] of Object.entries(ficheiros)) {
  writeFileSync(path.join(aqui, nome), JSON.stringify(conteudo, null, 2) + '\n');
}
console.log(`${Object.keys(ficheiros).length} eventos escritos em ${aqui}`, { CUS, SUB, PRICE });
