/**
 * Oráculo — issue #833: documentos de fornecedor só registam e apagam a key da pasta do PRÓPRIO
 * fornecedor (`tenant/{t}/fornecedor/{fornecedorId}/…`, a que o presign deriva).
 *
 * O prefixo do tenant não chega: quem gere documentos de fornecedores e conheça a key de outro
 * ficheiro da empresa (o BI de um colaborador, por exemplo) registava-a como documento do
 * fornecedor e, ao removê-lo, apagava esse ficheiro.
 *
 *   1. Registar com uma key de outro registo da mesma empresa → `STORAGE_KEY_OUTRO_REGISTO`, nada
 *      persiste. Uma key da pasta do próprio fornecedor (derivada como no presign da UI) regista.
 *   2. Remover uma linha antiga com a key de outro registo → apaga o metadado, NÃO o ficheiro.
 *      Uma linha com a key da própria pasta apaga o ficheiro.
 *
 * Prisma e ObjectStorage dobrados; `derivarKey`/`keyDoRecurso`/`urlRefParaKey` reais.
 * Escrito pelo verificador da #833; um agente de implementação que o altere é BLOCKER.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BusinessRuleError } from '@/lib/errors';

const h = vi.hoisted(() => ({
  storageDelete: vi.fn(),
  prisma: {
    fornecedor: { findUnique: vi.fn() },
    documentoFornecedor: { create: vi.fn(), findUnique: vi.fn(), delete: vi.fn() },
  },
}));

vi.mock('@/server/db/client', () => ({ prisma: h.prisma, prismaBase: h.prisma }));
vi.mock('@/lib/storage/objeto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/storage/objeto')>()),
  getObjectStorage: () => ({ delete: h.storageDelete, presignGet: vi.fn(), presignPut: vi.fn() }),
}));

import { fornecedorService } from '../fornecedor.service';
import { derivarKey, keyParaUrlRef } from '@/lib/storage/objeto';

const ctx = { tenantId: 'tenant-a', userId: 'u1' };

const keyPropria = derivarKey({ tenantId: 'tenant-a', recurso: 'fornecedor', recursoId: 'f1', nome: 'Alvará.pdf' });
/** Keys da MESMA empresa, mas de outro registo. */
const keysDeOutroRegisto: Array<[string, string]> = [
  ['outro fornecedor', 'tenant/tenant-a/fornecedor/f2/0b1c-alvara.pdf'],
  ['um colaborador (BI)', 'tenant/tenant-a/colaborador/c1/0b1c-bi.pdf'],
  ['um activo com o mesmo id', 'tenant/tenant-a/ativo/f1/0b1c-foto.png'],
  ['a raiz do fornecedor, sem pasta de registo', 'tenant/tenant-a/fornecedor/0b1c-solto.pdf'],
  ['a pasta do fornecedor com traversal', 'tenant/tenant-a/fornecedor/f1/../../colaborador/c1/0b1c-bi.pdf'],
];

beforeEach(() => {
  vi.clearAllMocks();
  h.prisma.fornecedor.findUnique.mockResolvedValue({ id: 'f1', tenantId: 'tenant-a' });
  h.prisma.documentoFornecedor.create.mockImplementation(async ({ data }: any) => ({
    id: 'd-novo',
    tipo: data.tipo,
    nome: data.nome,
    dataUpload: new Date(),
    dataValidade: null,
    url: data.url,
  }));
});

async function codigoDoErro(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(BusinessRuleError);
    return (e as BusinessRuleError).code;
  }
  return undefined;
}

describe('#833 adicionarDocumento — só a pasta do próprio fornecedor', () => {
  it.each(keysDeOutroRegisto)('recusa storageKey de %s (STORAGE_KEY_OUTRO_REGISTO) e não persiste', async (_, key) => {
    const codigo = await codigoDoErro(
      fornecedorService.adicionarDocumento(
        { fornecedorId: 'f1', nome: 'doc.pdf', tipo: 'OUTRO', url: keyParaUrlRef(key), storageKey: key } as never,
        ctx,
      ),
    );
    expect(codigo).toBe('STORAGE_KEY_OUTRO_REGISTO');
    expect(h.prisma.documentoFornecedor.create).not.toHaveBeenCalled();
  });

  it('recusa a url-ref (gestpro-storage:) de um colaborador mesmo sem storageKey', async () => {
    const key = 'tenant/tenant-a/colaborador/c1/0b1c-bi.pdf';
    const codigo = await codigoDoErro(
      fornecedorService.adicionarDocumento(
        { fornecedorId: 'f1', nome: 'doc.pdf', tipo: 'OUTRO', url: keyParaUrlRef(key) } as never,
        ctx,
      ),
    );
    expect(codigo).toBe('STORAGE_KEY_OUTRO_REGISTO');
    expect(h.prisma.documentoFornecedor.create).not.toHaveBeenCalled();
  });

  it('regista o documento carregado pela UI (key derivada para a pasta do fornecedor)', async () => {
    const dto = await fornecedorService.adicionarDocumento(
      { fornecedorId: 'f1', nome: 'Alvará.pdf', tipo: 'OUTRO', url: keyParaUrlRef(keyPropria), storageKey: keyPropria } as never,
      ctx,
    );
    expect(dto.id).toBe('d-novo');
    expect(h.prisma.documentoFornecedor.create).toHaveBeenCalledTimes(1);
  });

  it('regista o documento só com a url-ref da própria pasta', async () => {
    await fornecedorService.adicionarDocumento(
      { fornecedorId: 'f1', nome: 'Alvará.pdf', tipo: 'OUTRO', url: keyParaUrlRef(keyPropria) } as never,
      ctx,
    );
    expect(h.prisma.documentoFornecedor.create).toHaveBeenCalledTimes(1);
  });
});

describe('#833 removerDocumento — só apaga o ficheiro da pasta do próprio fornecedor', () => {
  function linha(key: string) {
    return { id: 'd1', tenantId: 'tenant-a', fornecedorId: 'f1', storageKey: key, url: keyParaUrlRef(key) };
  }

  it.each(keysDeOutroRegisto)('linha antiga com a key de %s: apaga o metadado, NÃO o ficheiro', async (_, key) => {
    h.prisma.documentoFornecedor.findUnique.mockResolvedValue(linha(key));
    await fornecedorService.removerDocumento('d1', ctx);
    expect(h.storageDelete).not.toHaveBeenCalled();
    expect(h.prisma.documentoFornecedor.delete).toHaveBeenCalledWith({ where: { id: 'd1' } });
  });

  it('linha antiga só com url-ref de um colaborador (sem storageKey): não apaga o ficheiro', async () => {
    const key = 'tenant/tenant-a/colaborador/c1/0b1c-bi.pdf';
    h.prisma.documentoFornecedor.findUnique.mockResolvedValue({ ...linha(key), storageKey: null });
    await fornecedorService.removerDocumento('d1', ctx);
    expect(h.storageDelete).not.toHaveBeenCalled();
    expect(h.prisma.documentoFornecedor.delete).toHaveBeenCalledWith({ where: { id: 'd1' } });
  });

  it('documento carregado pela UI (key da própria pasta): apaga o ficheiro e o metadado', async () => {
    h.prisma.documentoFornecedor.findUnique.mockResolvedValue(linha(keyPropria));
    await fornecedorService.removerDocumento('d1', ctx);
    expect(h.storageDelete).toHaveBeenCalledWith(keyPropria);
    expect(h.prisma.documentoFornecedor.delete).toHaveBeenCalledWith({ where: { id: 'd1' } });
  });

  it('a pasta é a do fornecedor DA LINHA: a key de f1 numa linha de f2 não se apaga', async () => {
    h.prisma.documentoFornecedor.findUnique.mockResolvedValue({ ...linha(keyPropria), fornecedorId: 'f2' });
    await fornecedorService.removerDocumento('d1', ctx);
    expect(h.storageDelete).not.toHaveBeenCalled();
  });
});
