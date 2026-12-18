/**
 * ADR-0039 §3 — o motivo de cancelamento de ND e NC tem coluna própria e
 * `observacoes` deixa de ser sobrescrita. (O estorno do lançamento é do nó
 * contabilizacao; aqui só o destino do motivo.)
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const d = {
    notaDebito: { findFirst: vi.fn(), update: vi.fn(async (a: unknown) => a) },
    notaCredito: { findFirst: vi.fn(), update: vi.fn(async (a: unknown) => a) },
    // #148: o cancelamento da NC corre numa transacção e tranca a linha (FOR UPDATE)
    // antes de a ler. A tranca devolve a linha; a leitura continua a ser o findFirst.
    $queryRaw: vi.fn(async () => [{ id: 'nc1', status: 'EMITIDA' }]),
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown): Promise<unknown> => fn(d)),
    // #751: o cancelamento da NC lê a factura creditada para saber se há uma venda com comissão a repor.
    fatura: { findFirst: vi.fn(async () => ({ vendaId: null })) },
    // #708: o trilho de auditoria vai na mesma tx (`registarAuditoriaEmTx`): autor + createMany.
    user: { findFirst: vi.fn(async () => null) },
    auditLog: { createMany: vi.fn(async ({ data }: any) => ({ count: data.length })) },
    // #936: o cancelamento da ND acrescenta uma entrada CANCELADO à ficha do cliente.
    historicoTransacao: { create: vi.fn(async () => ({ id: 'hist-1' })) },
  };
  return d;
});
vi.mock('@/lib/auth', () => ({ auth: vi.fn() }));
vi.mock('@/server/services/financas/contabilidade.service', () => ({ registarLancamentoContabilistico: vi.fn() }));
vi.mock('@/server/db/client', () => ({ prisma: db, prismaBase: db }));

import { cancelarNotaCredito, cancelarNotaDebito } from '../faturacao.service';

const ctx = { tenantId: 'tenant-a', userId: 'u1' };

beforeEach(() => {
  vi.clearAllMocks();
  db.notaDebito.findFirst.mockResolvedValue({ id: 'nd1', status: 'EMITIDA', observacoes: 'Entregar ao Sr. Mário' });
  db.notaCredito.findFirst.mockResolvedValue({ id: 'nc1', status: 'EMITIDA', observacoes: 'Devolução parcial' });
});

describe.each([
  ['nota de débito', cancelarNotaDebito, db.notaDebito, 'nd1'],
  ['nota de crédito', cancelarNotaCredito, db.notaCredito, 'nc1'],
] as const)('cancelar %s', (_, cancelar, modelo, id) => {
  it('grava o motivo em motivoCancelamento e não toca em observacoes', async () => {
    await cancelar(id, 'Emitida em duplicado', ctx);
    const { data } = modelo.update.mock.calls[0][0] as { data: Record<string, unknown> };
    expect(data).toEqual({ status: 'CANCELADA', motivoCancelamento: 'Emitida em duplicado' });
    expect(data).not.toHaveProperty('observacoes');
  });

  it('procura só no tenant do contexto', async () => {
    await cancelar(id, 'x', ctx);
    // Todas as leituras, incluindo a prévia da NC (#751), e não só a primeira.
    expect(modelo.findFirst).toHaveBeenCalled();
    for (const [args] of modelo.findFirst.mock.calls) {
      expect((args as { where: unknown }).where).toEqual({ id, tenantId: 'tenant-a' });
    }
  });
});
