/**
 * Spec 26 / ADR-0051 §4 — permissões do pedido = sessão ∩ módulos do tenant (ORÁCULO do nó 1.6-v,
 * escrito pelo verificador; quem implementa `src/server/modulos/permissoes-do-pedido.ts` não pode
 * alterar este ficheiro — alterá-lo é BLOCKER).
 *
 * Contrato fixado pelo orquestrador:
 *   permissoesDoPedido(): Promise<Set<string>>
 *     - sem sessão (`auth()` → null)          → conjunto vazio
 *     - sessão sem tenantId (plataforma)      → as permissões da sessão, como estão
 *     - sessão com tenant                     → permissoesEfectivas(session.user.permissions,
 *                                                 (await contextoModulos(tenantId)).estados)
 *   permissoesDaSessao(session): string[]     → session.user.permissions ?? []
 *
 * A suite unitária dobra `@/server/modulos/estado` globalmente com tudo ACTIVO
 * (`test/setup-unit-modulos.ts`). Este ficheiro SOBREPÕE esse duplo com estados à medida por caso —
 * se a sobreposição não pegasse, os casos DESLIGADO/LEITURA falhariam (tudo ACTIVO), logo o oráculo
 * guarda-se a si próprio.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MODULOS, type CodigoModulo, type EstadoModulo } from '@/lib/modulos';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  contextoModulos: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth', () => ({ auth: mocks.auth }));
vi.mock('@/server/modulos/estado', () => ({
  contextoModulos: mocks.contextoModulos,
  estadoDoTenant: async (tenantId: string) => (await mocks.contextoModulos(tenantId)).estados,
  lerEntradasEstado: vi.fn(),
}));

import { permissoesDaSessao, permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';

const CODIGOS = Object.keys(MODULOS) as CodigoModulo[];

function estados(sobrepor: Partial<Record<CodigoModulo, EstadoModulo>> = {}): Record<CodigoModulo, EstadoModulo> {
  return { ...(Object.fromEntries(CODIGOS.map((c) => [c, 'ACTIVO'])) as Record<CodigoModulo, EstadoModulo>), ...sobrepor };
}

function sessao(permissions: string[] | undefined, tenantId?: string) {
  return {
    user: {
      id: 'u1',
      ...(tenantId ? { tenantId } : {}),
      permissions,
      plataformaAdmin: !tenantId,
      emailVerificado: true,
    },
    expires: '2099-01-01T00:00:00.000Z',
  };
}

const PERMS_TENANT = ['caixa:ver', 'caixa:operar', 'caixa:abrir', 'vendas:ver', 'faturacao:ver'];

beforeEach(() => {
  mocks.auth.mockReset();
  mocks.contextoModulos.mockReset();
  mocks.contextoModulos.mockImplementation(async () => ({ estados: estados(), jaUsados: new Set(CODIGOS) }));
});

describe('permissoesDoPedido', () => {
  it('sem sessão → conjunto vazio (e não lê o estado dos módulos)', async () => {
    mocks.auth.mockResolvedValue(null);
    const r = await permissoesDoPedido();
    expect(r).toBeInstanceOf(Set);
    expect([...r]).toEqual([]);
    expect(mocks.contextoModulos).not.toHaveBeenCalled();
  });

  it('sessão de plataforma (sem tenantId) → as permissões da sessão como estão, sem consultar módulos', async () => {
    // Inclui um código sem módulo: na plataforma não há intersecção, logo fica.
    const perms = ['plataforma:qualquer-coisa', 'caixa:operar'];
    mocks.auth.mockResolvedValue(sessao(perms));
    const r = await permissoesDoPedido();
    expect([...r].sort()).toEqual([...perms].sort());
    expect(mocks.contextoModulos).not.toHaveBeenCalled();
  });

  it('tenant com todos os módulos ACTIVO → as permissões da sessão (as que têm módulo)', async () => {
    mocks.auth.mockResolvedValue(sessao(PERMS_TENANT, 't1'));
    const r = await permissoesDoPedido();
    expect([...r].sort()).toEqual([...PERMS_TENANT].sort());
    expect(mocks.contextoModulos).toHaveBeenCalledWith('t1');
  });

  it('tenant com CAIXA DESLIGADO → sem caixa:operar nem caixa:ver; o resto fica', async () => {
    mocks.auth.mockResolvedValue(sessao(PERMS_TENANT, 't1'));
    mocks.contextoModulos.mockImplementation(async () => ({
      estados: estados({ CAIXA: 'DESLIGADO' }),
      jaUsados: new Set(CODIGOS),
    }));
    const r = await permissoesDoPedido();
    expect(r.has('caixa:operar')).toBe(false);
    expect(r.has('caixa:ver')).toBe(false);
    expect(r.has('caixa:abrir')).toBe(false);
    expect(r.has('vendas:ver')).toBe(true);
    expect(r.has('faturacao:ver')).toBe(true);
    expect(mocks.contextoModulos).toHaveBeenCalledWith('t1');
  });

  it('tenant com CAIXA em LEITURA → com caixa:ver, sem caixa:operar', async () => {
    mocks.auth.mockResolvedValue(sessao(PERMS_TENANT, 't1'));
    mocks.contextoModulos.mockImplementation(async () => ({
      estados: estados({ CAIXA: 'LEITURA' }),
      jaUsados: new Set(CODIGOS),
    }));
    const r = await permissoesDoPedido();
    expect(r.has('caixa:ver')).toBe(true);
    expect(r.has('caixa:operar')).toBe(false);
    expect(r.has('caixa:abrir')).toBe(false);
    expect(r.has('vendas:ver')).toBe(true);
  });

  it('tenant com sessão sem `permissions` → conjunto vazio (não rebenta)', async () => {
    mocks.auth.mockResolvedValue(sessao(undefined, 't1'));
    const r = await permissoesDoPedido();
    expect([...r]).toEqual([]);
  });
});

describe('permissoesDaSessao', () => {
  it('devolve session.user.permissions tal como estão (sem intersecção)', () => {
    const perms = ['caixa:operar', 'codigo-sem-modulo'];
    expect(permissoesDaSessao(sessao(perms, 't1') as any)).toEqual(perms);
  });

  it('sem `permissions` → []', () => {
    expect(permissoesDaSessao(sessao(undefined, 't1') as any)).toEqual([]);
  });
});
