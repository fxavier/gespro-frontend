import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Só a base é dobrada: o `stripe-client` é o real, para o checkout passar pela guarda verdadeira.
const db = vi.hoisted(() => {
  const plano = {
    codigo: 'BASICO',
    stripePriceIdMensal: 'price_basico_mensal',
    stripePriceIdAnual: null,
    arquivadoEm: null,
  };
  const procurar = vi.fn(async () => plano);
  const base = {
    assinatura: {
      findFirst: vi.fn(async () => ({
        id: 'ass-1',
        tenantId: 'tenant-704',
        planoAssinatura: 'BASICO',
        ciclo: null,
        estado: 'TRIAL',
        stripeCustomerId: 'cus_ja',
        stripeSubscriptionId: null,
        stripePriceId: null,
        trialInicio: new Date('2026-12-01'),
        trialFim: new Date('2026-12-15'),
        dataAtivacao: null,
        dataCancelamento: null,
        motivoCancelamento: null,
        tentativasFalhadas: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
      updateMany: vi.fn(),
    },
    plano: { findUnique: procurar, findFirst: procurar, findMany: vi.fn(async () => [plano]) },
  };
  return { base };
});
vi.mock('@/server/db/client', () => ({ prismaBase: db.base, prisma: db.base }));
vi.mock('@/server/email', () => ({ emailProvider: { enviar: vi.fn() } }));

import { getStripe, resetStripeClient, stripeConfigurado } from '../stripe-client';
import { iniciarCheckout } from '@/server/services/plataforma/assinatura.service';

/**
 * #704 (CMP-08) — o ADR-0021 §3 fecha a cobrança até haver parecer fiscal, mas a única condição
 * era existir `STRIPE_SECRET_KEY`. Uma chave live só abre o Stripe com `COBRANCA_AUTORIZADA=true`
 * (acto humano, depois de o ADR-0021 passar a Aceite). As chaves de teste continuam a funcionar.
 */

const ORIGINAL = { ...process.env };

beforeEach(() => {
  resetStripeClient();
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.COBRANCA_AUTORIZADA;
});

afterEach(() => {
  process.env = { ...ORIGINAL };
  resetStripeClient();
});

describe('cobrança fechada por omissão (#704)', () => {
  for (const chave of ['sk_live_abc', 'rk_live_abc']) {
    it(`recusa a chave live ${chave.slice(0, 8)}… sem COBRANCA_AUTORIZADA — erro explícito`, () => {
      process.env.STRIPE_SECRET_KEY = chave;
      expect(() => getStripe()).toThrowError(
        expect.objectContaining({ code: 'COBRANCA_NAO_AUTORIZADA', status: 503 }),
      );
      expect(stripeConfigurado()).toBe(false);
    });
  }

  it('qualquer valor que não seja exactamente «true» mantém a cobrança fechada', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_live_abc';
    for (const v of ['', 'false', '1', 'TRUE', 'sim']) {
      process.env.COBRANCA_AUTORIZADA = v;
      resetStripeClient();
      expect(() => getStripe()).toThrowError(
        expect.objectContaining({ code: 'COBRANCA_NAO_AUTORIZADA' }),
      );
    }
  });

  it('com COBRANCA_AUTORIZADA=true a chave live abre o cliente', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_live_abc';
    process.env.COBRANCA_AUTORIZADA = 'true';
    expect(stripeConfigurado()).toBe(true);
    expect(getStripe().webhooks).toBeDefined();
  });

  it('a chave de teste não precisa da flag (CI, smoke, pilha local)', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_abc';
    expect(stripeConfigurado()).toBe(true);
    expect(getStripe().webhooks).toBeDefined();
  });

  it('a recusa vale também para um singleton criado antes de a flag ser retirada', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_live_abc';
    process.env.COBRANCA_AUTORIZADA = 'true';
    getStripe();
    delete process.env.COBRANCA_AUTORIZADA;
    expect(() => getStripe()).toThrowError(
      expect.objectContaining({ code: 'COBRANCA_NAO_AUTORIZADA' }),
    );
  });

  it('o checkout com chave live e flag desligada devolve um erro explícito, sem tocar no Stripe', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_live_abc';
    await expect(
      iniciarCheckout({ planoId: 'BASICO', ciclo: 'MENSAL' }, { tenantId: 'tenant-704', userId: 'u-1' }),
    ).rejects.toMatchObject({
      code: 'COBRANCA_NAO_AUTORIZADA',
      status: 503,
      message: expect.stringMatching(/cobrança ainda não está autorizada/),
    });
  });
});
