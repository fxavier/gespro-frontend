/**
 * Oráculo da issue #33 — as excepções da Leitura nos dois sentidos.
 *
 * Em Leitura nenhuma escrita passa, salvo as que declaram `permiteEmLeitura: true`
 * (ADR-0027 §6, ADR-0032 §2). Os outros testes provam a regra genérica com actions de
 * fabrico; faltavam as duas pontas que a issue pede:
 *
 *   1. EXCEPÇÃO A MAIS — uma escrita (tem `revalidate`) marcada `permiteEmLeitura` por
 *      engano fura o bloqueio sem erro nenhum. O `gate-leitura` só vê a omissão. Aqui fica a
 *      lista fechada das escritas que passam em Leitura: acrescentar uma é uma decisão que se
 *      escreve neste ficheiro, com a razão, nunca um efeito lateral.
 *   2. EXCEPÇÃO EM FALTA — se uma das três actions REAIS de subscrição perder a bandeira, o
 *      cliente em Leitura deixa de conseguir pagar e fica preso. Chamam-se as três com uma
 *      sessão em Leitura e exige-se que cheguem ao serviço.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  iniciarCheckout: vi.fn(),
  abrirPortalCliente: vi.fn(),
  cancelarSubscricao: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ auth: mocks.auth }));
vi.mock('@/server/db/tenant-extension', () => ({
  runWithTenantContext: (_ctx: unknown, fn: () => unknown) => fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }));
vi.mock('@/server/services/plataforma/assinatura.service', () => ({
  assinaturaService: {
    iniciarCheckout: mocks.iniciarCheckout,
    abrirPortalCliente: mocks.abrirPortalCliente,
    cancelarSubscricao: mocks.cancelarSubscricao,
  },
}));

import { iniciarCheckout, abrirPortalCliente, cancelarSubscricao } from '@/server/actions/onboarding.actions';

/** Escritas que passam em Leitura, por `ficheiro:action` — cada uma com a razão. */
const ESCRITAS_PERMITIDAS_EM_LEITURA: Record<string, string> = {
  'onboarding.actions.ts:iniciarCheckout': 'pagar é a saída da Leitura (ADR-0027 §6)',
  'onboarding.actions.ts:cancelarSubscricao': 'gerir a subscrição nunca se trava (ADR-0032 §2)',
  'notificacoes.actions.ts:marcarNotificacaoLida': 'estado pessoal do utilizador, não dados do tenant (#184)',
  'notificacoes.actions.ts:marcarTodasNotificacoesLidas': 'idem (#184)',
  'notificacoes.actions.ts:actualizarPreferenciaNotificacao': 'idem (#184)',
  'financas-iva.actions.ts:obterApuramentoAction': 'é uma leitura com `revalidate: { tags: [] }` vazio',
};

// O mesmo recorte do `scripts/gate-leitura.mjs`: um bloco por action.
const BLOCO = /export const (\w+)\s*=\s*createSafeAction\(\{([\s\S]*?)\n\}\);/g;

function escritasDeclaradasEmLeitura(): string[] {
  const dir = join(process.cwd(), 'src', 'server', 'actions');
  const achadas: string[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
    for (const [, nome, corpo] of readFileSync(join(dir, f), 'utf8').matchAll(BLOCO)) {
      if (/permiteEmLeitura:\s*true/.test(corpo) && corpo.includes('revalidate:')) achadas.push(`${f}:${nome}`);
    }
  }
  return achadas.sort();
}

describe('#33 — excepção a mais não fura o bloqueio', () => {
  it('as escritas que passam em Leitura são exactamente as da lista', () => {
    // Se isto falhar com uma action a MAIS: ou ela não devia passar em Leitura (tira a
    // bandeira), ou é uma decisão — acrescenta-a à lista com a razão. Com uma a MENOS:
    // tira-a da lista.
    expect(escritasDeclaradasEmLeitura()).toEqual(Object.keys(ESCRITAS_PERMITIDAS_EM_LEITURA).sort());
  });

  it('o recorte apanha actions de facto (não passa por estar vazio)', () => {
    expect(escritasDeclaradasEmLeitura().length).toBeGreaterThan(0);
  });
});

function sessaoEmLeitura(permissions: string[] = ['assinatura:gerir']) {
  return { user: { id: 'user-1', tenantId: 'tenant-1', permissions, emailVerificado: true, acesso: 'leitura' as const } };
}

describe('#33 — excepção em falta prenderia o cliente: as três actions reais de subscrição em Leitura', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue(sessaoEmLeitura());
    mocks.iniciarCheckout.mockResolvedValue({ url: 'https://checkout' });
    mocks.abrirPortalCliente.mockResolvedValue({ url: 'https://portal' });
    mocks.cancelarSubscricao.mockResolvedValue({ ok: true });
  });

  it('iniciarCheckout chega ao serviço', async () => {
    const r = await iniciarCheckout({ planoId: 'BASICO', ciclo: 'MENSAL' });
    expect(r.ok).toBe(true);
    expect(mocks.iniciarCheckout).toHaveBeenCalledOnce();
  });

  it('abrirPortalCliente chega ao serviço', async () => {
    const r = await abrirPortalCliente(undefined as never);
    expect(r.ok).toBe(true);
    expect(mocks.abrirPortalCliente).toHaveBeenCalledOnce();
  });

  it('cancelarSubscricao chega ao serviço (a recusa por estado, se houver, é do serviço)', async () => {
    const r = await cancelarSubscricao({ motivo: 'teste' });
    expect(r.ok).toBe(true);
    expect(mocks.cancelarSubscricao).toHaveBeenCalledOnce();
  });

  it('em Leitura continuam a exigir a permissão', async () => {
    mocks.auth.mockResolvedValue(sessaoEmLeitura([]));
    const r = await iniciarCheckout({ planoId: 'BASICO', ciclo: 'MENSAL' });
    expect(r).toMatchObject({ ok: false, error: { code: 'SEM_PERMISSAO' } });
    expect(mocks.iniciarCheckout).not.toHaveBeenCalled();
  });
});
