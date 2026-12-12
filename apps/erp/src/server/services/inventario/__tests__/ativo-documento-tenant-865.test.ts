/**
 * Oráculo — issue #865: `ativosService.adicionarDocumento` confirma que o activo é do tenant do
 * contexto ANTES de escrever. O `ativoId` vem do cliente; a regra da pasta (#833) usa esse mesmo
 * id, logo uma key `tenant/{A}/ativo/{id de B}/…` ou uma ligação http passavam e o documento
 * nascia no tenant A pendurado num activo do tenant B.
 *
 *   - activo de outro tenant / inexistente → `NAO_ENCONTRADO`, `documentoAtivo.create` não corre;
 *   - a procura do activo filtra pelo tenant do contexto;
 *   - activo do tenant → o documento é criado.
 *
 * Prisma dobrado. A prova com o filtro de tenant real está em
 * `test/integration/ativo-documento-tenant-865.test.ts`.
 * Escrito pelo verificador da #865; um agente de implementação que o altere é BLOCKER.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  prisma: {
    ativo: { findFirst: vi.fn() },
    documentoAtivo: { create: vi.fn() },
  },
}));

vi.mock('@/server/db/client', () => ({ prisma: h.prisma, prismaBase: h.prisma }));

import { ativosService } from '../ativos.service';
import { derivarKey, keyParaUrlRef } from '@/lib/storage/objeto';

const ctx = { tenantId: 'tenant-a', userId: 'u1' };

beforeEach(() => {
  vi.clearAllMocks();
  h.prisma.documentoAtivo.create.mockImplementation(async ({ data }: any) => ({ id: 'd-novo', dataUpload: new Date(), ...data }));
});

const entradas: Array<[string, (ativoId: string) => Record<string, unknown>]> = [
  ['ligação http externa', () => ({ url: 'https://fabricante.example.mz/manual.pdf' })],
  [
    'key da pasta com o id alheio',
    (ativoId) => {
      const key = derivarKey({ tenantId: 'tenant-a', recurso: 'ativo', recursoId: ativoId, nome: 'manual.pdf' });
      return { url: keyParaUrlRef(key), storageKey: key };
    },
  ],
];

describe('#865 adicionarDocumento (activo) — o activo tem de ser do tenant', () => {
  it.each(entradas)('activo de outro tenant, com %s → NAO_ENCONTRADO e nada criado', async (_, anexo) => {
    h.prisma.ativo.findFirst.mockResolvedValue(null);
    await expect(
      ativosService.adicionarDocumento({ ativoId: 'a-do-b', nome: 'Manual', tipo: 'MANUAL', ...anexo('a-do-b') } as never, ctx),
    ).rejects.toMatchObject({ code: 'NAO_ENCONTRADO' });
    expect(h.prisma.documentoAtivo.create).not.toHaveBeenCalled();
  });

  it('procura o activo pelo id E pelo tenant do contexto', async () => {
    h.prisma.ativo.findFirst.mockResolvedValue({ id: 'a1' });
    await ativosService.adicionarDocumento(
      { ativoId: 'a1', nome: 'Manual', tipo: 'MANUAL', url: 'https://fabricante.example.mz/manual.pdf' } as never,
      ctx,
    );
    expect(h.prisma.ativo.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: 'a1', tenantId: 'tenant-a' }) }),
    );
  });

  it.each(entradas)('activo do tenant, com %s → documento criado', async (_, anexo) => {
    h.prisma.ativo.findFirst.mockResolvedValue({ id: 'a1' });
    const dto = await ativosService.adicionarDocumento({ ativoId: 'a1', nome: 'Manual', tipo: 'MANUAL', ...anexo('a1') } as never, ctx);
    expect(dto.id).toBe('d-novo');
    expect(h.prisma.documentoAtivo.create).toHaveBeenCalledTimes(1);
    expect(h.prisma.documentoAtivo.create.mock.calls[0][0].data).toMatchObject({ tenantId: 'tenant-a', ativoId: 'a1' });
  });
});
