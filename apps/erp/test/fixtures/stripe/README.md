# Eventos Stripe reais (#741)

Payloads do teste `test/integration/stripe-webhook-real-741.test.ts`, que os assina com
`stripe.webhooks.generateTestHeaderString` e os envia ao `POST /api/webhooks/stripe` real.

Não há conta nem CLI Stripe neste ambiente, por isso **nenhuma forma foi inventada**: cada evento é
composto a partir das fixtures oficiais do Stripe.

## Origem

| O quê | Valor |
|---|---|
| Repositório | `stripe/openapi` |
| Tag | `v2602` — a que o SDK instalado fixa em `node_modules/stripe/OPENAPI_VERSION` (`stripe@23.2.0`) |
| Commit | `ba85253e4a8afb454d69bde37525b359cc0d1553` (2026-11-18) |
| Ficheiro | <https://raw.githubusercontent.com/stripe/openapi/ba85253e4a8afb454d69bde37525b359cc0d1553/openapi/fixtures3.json> |
| SHA-256 do ficheiro | `8ec7366183fbd40637665b64070bc16782e82d8afb89c32faa22df8797c7482c` |
| Versão da API | `2026-11-18.endive` (`Stripe.API_VERSION` do SDK). O `info.version` do `spec3.json` desse commit ainda diz `2026-09-30.endive`; manda o pin do SDK. |

Recursos usados do `fixtures3.json` (`resources.*`): `event` (envelope), `checkout.session`,
`subscription`, `invoice`.

Regenerar (a partir de `apps/erp`):

```bash
curl -sSfL -o /tmp/fixtures3.json \
  https://raw.githubusercontent.com/stripe/openapi/ba85253e4a8afb454d69bde37525b359cc0d1553/openapi/fixtures3.json
node test/fixtures/stripe/gerar.mjs /tmp/fixtures3.json
```

Ao subir o SDK: usar o commit da tag do novo `OPENAPI_VERSION`, actualizar `API_VERSION` no
`gerar.mjs` e correr o teste — o R5 confirma que as formas que o código lê continuam lá.

## Composição

Todos os eventos: envelope `resources.event` com `data.object` = recurso do fixtures3 (cópia
integral). No envelope só mudam `id` (um por ficheiro, `evt_1Pgc76B7WZ01zgkW741…`, porque o
`stripeEventId` é único), `type` e `api_version` (o fixtures3 traz `null`; um evento real traz a
versão da conta — aqui a do SDK). `created` fica `1234567890`, como no fixtures3.

### Identificadores que ligam ao tenant de teste

Os ids do próprio fixtures3 ficam **iguais**; é o teste que cria a `Assinatura` com eles:

| Id | Valor (fixtures3) | Onde o teste o usa |
|---|---|---|
| customer | `cus_QXg1o8vcGmoR32` | `Assinatura.stripeCustomerId` |
| subscription | `sub_1Pgc6rB7WZ01zgkWNy0Cn5nw` | `Assinatura.stripeSubscriptionId` |
| price | `price_1PgafmB7WZ01zgkW6dKueIc5` (`subscription.items.data[0].price.id`) | `Plano.stripePriceIdMensal` do plano `FIXTURE741` |

`metadata` passa a `{ tenantId: 'tenant-fixture-stripe-741', planoId: 'FIXTURE741', ciclo: 'MENSAL' }`
(o que `iniciarCheckout` escreve). O webhook **não** lê a metadata para resolver o tenant — resolve
pelos ids que nós guardámos.

### Ajustes por ficheiro

| Ficheiro | Ajustes ao recurso do fixtures3 | Porquê |
|---|---|---|
| `checkout.session.completed.json` | `mode: 'payment'→'subscription'`, `payment_status: 'unpaid'→'paid'`, `status: 'open'→'complete'`, `customer: null→CUS`, `subscription: null→SUB`, `payment_intent→null`, `url→null`, `metadata` | O fixture é uma sessão de pagamento aberta; o caminho de activação exige subscrição paga. Em modo subscription a sessão não tem `payment_intent`, e o `url` é nulo depois de completa. |
| `checkout.session.completed.modo-payment.json` | só `customer: null→CUS` | O recurso tal como vem: prova que uma sessão `payment`/`unpaid` é registada e não activa. |
| `customer.subscription.updated.json` | `metadata` | `status` já é `active` no fixtures3. |
| `customer.subscription.deleted.json` | `metadata`, `status: 'active'→'canceled'` | Uma subscrição apagada está `canceled` (o código não lê o `status` deste tipo). |
| `invoice.paid.json` | `customer` (já é CUS), `parent` de `quote_details` para `{type:'subscription_details', subscription_details:{metadata, subscription: SUB}, quote_details:null}`, `billing_reason: 'manual'→'subscription_cycle'`, `status: 'draft'→'paid'`, `attempted: true`, `attempt_count: 1`, `amount_paid = amount_due`, `amount_remaining: 0`, `next_payment_attempt: null` | Factura de subscrição paga. |
| `invoice.payment_failed.json` | o mesmo `parent`/`billing_reason`, `status: 'open'`, `attempted: true`, `attempt_count: 1`; `next_payment_attempt` do fixtures3 (`1234567890`) | Falha com nova tentativa agendada. |
| `invoice.payment_failed.ultima-tentativa.json` | como o anterior, `attempt_count: 4`, `next_payment_attempt: null` | Falha sem nova tentativa (dunning esgotado). |

Nada mais muda. O `invoice.subscription: null` que o fixtures3 ainda traz fica como está: não
existe no schema desta versão (a subscrição vive em `parent.subscription_details.subscription`) —
ver o `it.fails` no teste.
