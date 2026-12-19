import 'server-only';
import Stripe from 'stripe';
import { AppError } from '@/lib/errors';
import type { Prisma } from '@prisma/client';
import { CICLO_IDS, type CicloId, type PlanoId } from '@/lib/planos';
import { prismaBase } from '@/server/db/client';

/**
 * Singleton do SDK Stripe + resolução de Price IDs a partir do ambiente.
 *
 * Segredos NUNCA vivem no repositório: `STRIPE_SECRET_KEY` e
 * `STRIPE_WEBHOOK_SECRET` vêm do Secrets Manager em produção (spec 16) e de
 * `.env` em dev. O Price ID de cada plano vem da tabela `Plano` (não é segredo) e, na
 * falta, da env `STRIPE_PRICE_<CODIGO>_<CICLO>` (ADR-0049 §4) — resolvido aqui, no servidor.
 *
 * Se a chave não estiver configurada, `getStripe()` lança `STRIPE_NAO_CONFIGURADO`
 * (503): o onboarding continua a funcionar em modo trial local — a criação da
 * subscrição em background é best-effort e não bloqueia o provisionamento.
 * Com uma chave live e sem `COBRANCA_AUTORIZADA=true`, lança `COBRANCA_NAO_AUTORIZADA` (503):
 * o ADR-0021 §3 deixa de depender só de disciplina (#704).
 */

let cliente: Stripe | null = null;

/**
 * Chave do Stripe em modo live (secreta `sk_live_` ou restrita `rk_live_`) — a que cobra a sério.
 */
function chaveLive(key: string): boolean {
  return key.startsWith('sk_live_') || key.startsWith('rk_live_');
}

/**
 * A cobrança real está fechada pelo ADR-0021 §3 até haver parecer fiscal escrito (#704, CMP-08).
 * Só `COBRANCA_AUTORIZADA=true` (exactamente) a abre — acto humano, depois de o ADR-0021 passar a
 * Aceite. As chaves de teste (`sk_test_`) não precisam da flag: não cobram ninguém.
 */
export function cobrancaAutorizada(): boolean {
  return process.env.COBRANCA_AUTORIZADA === 'true';
}

/**
 * `true` se o Stripe pode ser usado: há chave e, sendo live, a cobrança está autorizada. Com uma
 * chave live e a flag desligada, quem pergunta (ex.: a subscrição de trial em background) trata o
 * Stripe como não configurado.
 */
export function stripeConfigurado(): boolean {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return false;
  return !chaveLive(key) || cobrancaAutorizada();
}

export function getStripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw new AppError(
      'STRIPE_NAO_CONFIGURADO',
      'Faturação indisponível: integração de pagamentos não configurada.',
      503,
    );
  }
  // Verificado em CADA chamada, não só ao criar o singleton: retirar a flag fecha a cobrança já.
  if (chaveLive(key) && !cobrancaAutorizada()) {
    throw new AppError(
      'COBRANCA_NAO_AUTORIZADA',
      'Faturação indisponível: a cobrança ainda não está autorizada.',
      503,
    );
  }
  if (!cliente) {
    cliente = new Stripe(key, {
      // `maxNetworkRetries` cobre falhas transitórias sem duplicar cobranças
      // (o Stripe é idempotente por `Idempotency-Key` interno do SDK).
      maxNetworkRetries: 2,
      appInfo: { name: 'GestPro', url: 'https://gespro.mz' },
    });
  }
  return cliente;
}

/** Apenas para testes: limpa o singleton entre casos. */
export function resetStripeClient(): void {
  cliente = null;
}

export function getWebhookSecret(): string {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    throw new AppError(
      'STRIPE_WEBHOOK_NAO_CONFIGURADO',
      'Webhook de faturação não configurado.',
      503,
    );
  }
  return secret;
}

/** Nome da env var do Stripe Price para (plano, ciclo). Nunca devolve o valor. */
export function nomeEnvPrice(codigo: PlanoId, ciclo: CicloId): string {
  return `STRIPE_PRICE_${codigo}_${ciclo}`;
}

/** As duas fontes do Price de (plano, ciclo), pela ordem em que contam: tabela, depois env. */
async function fontesPriceId(
  codigo: PlanoId,
  ciclo: CicloId,
): Promise<{ daTabela: string | null; daEnv: string | null }> {
  const plano = await prismaBase.plano.findUnique({
    where: { codigo },
    select: { stripePriceIdMensal: true, stripePriceIdAnual: true },
  });
  const daTabela = ciclo === 'ANUAL' ? plano?.stripePriceIdAnual : plano?.stripePriceIdMensal;
  return { daTabela: daTabela || null, daEnv: process.env[nomeEnvPrice(codigo, ciclo)] || null };
}

/**
 * De onde o `resolverPriceId` tiraria o Price de (plano, ciclo) — `'tabela'`, `'env'` ou `null`
 * (o checkout desse ciclo falharia). Devolve SÓ a origem, nunca o valor (ADR-0049 §4, #534).
 */
export async function origemPriceId(codigo: PlanoId, ciclo: CicloId): Promise<'tabela' | 'env' | null> {
  const { daTabela, daEnv } = await fontesPriceId(codigo, ciclo);
  if (daTabela) return 'tabela';
  return daEnv ? 'env' : null;
}

/**
 * Resolve o Stripe Price ID de (plano, ciclo): a coluna da tabela `Plano` ganha; vazia, recorre
 * à env `STRIPE_PRICE_<CODIGO>_<CICLO>` (os três planos de origem). Lança
 * `PRICE_NAO_CONFIGURADO` (503) se nenhum dos dois existir — nunca inventa um preço nem cai em
 * omissão silenciosa.
 */
export async function resolverPriceId(codigo: PlanoId, ciclo: CicloId): Promise<string> {
  const { daTabela, daEnv } = await fontesPriceId(codigo, ciclo);
  const priceId = daTabela || daEnv;
  if (!priceId) {
    throw new AppError(
      'PRICE_NAO_CONFIGURADO',
      `Preço não configurado para o plano ${codigo} (${ciclo}).`,
      503,
    );
  }
  return priceId;
}

/**
 * Caminho inverso: o código do plano a que um Stripe Price pertence, ou `null` se não for de
 * nenhum. A tabela (qualquer ciclo) ganha à env; a env só cobre os planos de origem.
 */
export async function planoDoPriceId(
  db: Pick<Prisma.TransactionClient, 'plano'>,
  priceId: string,
): Promise<PlanoId | null> {
  const planos = await db.plano.findMany({
    select: { codigo: true, stripePriceIdMensal: true, stripePriceIdAnual: true },
  });
  const daTabela = planos.find(
    (p) => p.stripePriceIdMensal === priceId || p.stripePriceIdAnual === priceId,
  );
  if (daTabela) return daTabela.codigo;
  const daEnv = planos.find((p) =>
    CICLO_IDS.some((ciclo) => process.env[nomeEnvPrice(p.codigo, ciclo)] === priceId),
  );
  return daEnv?.codigo ?? null;
}

// ---------------------------------------------------------------------------
// Conversão de montantes — SÓ nesta fronteira
// ---------------------------------------------------------------------------

/**
 * Unidade principal → unidade mínima (cêntimos), como o Stripe exige.
 * Arredonda ao cêntimo mais próximo; nunca usar `Decimal` do tenant aqui — a
 * subscrição SaaS não entra no livro-razão em MZN (ADR-0009).
 */
export function paraCentavos(valor: number): number {
  return Math.round(valor * 100);
}

/** Unidade mínima (cêntimos) → unidade principal. */
export function deCentavos(centavos: number): number {
  return centavos / 100;
}
