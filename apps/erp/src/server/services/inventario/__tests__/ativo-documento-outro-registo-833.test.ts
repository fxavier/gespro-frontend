/**
 * Oráculo — issue #833: documentos de activo só registam e apagam a key da pasta do PRÓPRIO
 * activo (`tenant/{t}/ativo/{ativoId}/…`, a que o presign deriva).
 *
 * O prefixo do tenant não chega: quem gere activos e conheça a key de outro ficheiro da empresa
 * (o BI de um colaborador, por exemplo) registava-a como documento do activo e, ao removê-lo,
 * apagava esse ficheiro.
 *
 *   1. Registar com uma key de outro registo da mesma empresa → `STORAGE_KEY_OUTRO_REGISTO`, nada
 *      persiste. Uma key da pasta do próprio activo (derivada como no presign da UI) regista.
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
    // #865: `adicionarDocumento` confirma primeiro que o activo é do tenant (`ativo.findFirst`).
    ativo: { findFirst: vi.fn() },
    documentoAtivo: { create: vi.fn(), findFirst: vi.fn(), delete: vi.fn() },
  },
}));

vi.mock('@/server/db/client', () => ({ prisma: h.prisma, prismaBase: h.prisma }));
vi.mock('@/lib/storage/objeto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/storage/objeto')>()),
  getObjectStorage: () => ({ delete: h.storageDelete, presignGet: vi.fn(), presignPut: vi.fn() }),
}));

import { ativosService } from '../ativos.service';
import { derivarKey, keyParaUrlRef } from '@/lib/storage/objeto';

const ctx = { tenantId: 'tenant-a', userId: 'u1' };

const keyPropria = derivarKey({ tenantId: 'tenant-a', recurso: 'ativo', recursoId: 'a1', nome: 'Factura de compra.pdf' });
/** Keys da MESMA empresa, mas de outro registo. */
const keysDeOutroRegisto: Array<[string, string]> = [
  ['outro activo', 'tenant/tenant-a/ativo/a2/0b1c-foto.png'],
  ['um colaborador (BI)', 'tenant/tenant-a/colaborador/c1/0b1c-bi.pdf'],
  ['um fornecedor com o mesmo id', 'tenant/tenant-a/fornecedor/a1/0b1c-alvara.pdf'],
  ['a raiz dos activos, sem pasta de registo', 'tenant/tenant-a/ativo/0b1c-solto.pdf'],
  ['a pasta do activo com traversal', 'tenant/tenant-a/ativo/a1/../../colaborador/c1/0b1c-bi.pdf'],
];

beforeEach(() => {
  vi.clearAllMocks();
  // O activo `a1` existe no tenant do contexto: este oráculo trata só da pasta da key (#833).
  h.prisma.ativo.findFirst.mockResolvedValue({ id: 'a1' });
  h.prisma.documentoAtivo.create.mockImplementation(async ({ data }: any) => ({
    id: 'd-novo',
    ativoId: data.ativoId,
    nome: data.nome,
    tipo: data.tipo,
    url: data.url,
    dataUpload: new Date(),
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

describe('#833 adicionarDocumento (activo) — só a pasta do próprio activo', () => {
  it.each(keysDeOutroRegisto)('recusa storageKey de %s (STORAGE_KEY_OUTRO_REGISTO) e não persiste', async (_, key) => {
    const codigo = await codigoDoErro(
      ativosService.adicionarDocumento(
        { ativoId: 'a1', nome: 'doc.pdf', tipo: 'OUTRO', url: keyParaUrlRef(key), storageKey: key } as never,
        ctx,
      ),
    );
    expect(codigo).toBe('STORAGE_KEY_OUTRO_REGISTO');
    expect(h.prisma.documentoAtivo.create).not.toHaveBeenCalled();
  });

  it('recusa a url-ref (gestpro-storage:) de um colaborador mesmo sem storageKey', async () => {
    const key = 'tenant/tenant-a/colaborador/c1/0b1c-bi.pdf';
    const codigo = await codigoDoErro(
      ativosService.adicionarDocumento(
        { ativoId: 'a1', nome: 'doc.pdf', tipo: 'OUTRO', url: keyParaUrlRef(key) } as never,
        ctx,
      ),
    );
    expect(codigo).toBe('STORAGE_KEY_OUTRO_REGISTO');
    expect(h.prisma.documentoAtivo.create).not.toHaveBeenCalled();
  });

  it('regista o documento carregado pela UI (key derivada para a pasta do activo)', async () => {
    const dto = await ativosService.adicionarDocumento(
      { ativoId: 'a1', nome: 'Factura de compra.pdf', tipo: 'OUTRO', url: keyParaUrlRef(keyPropria), storageKey: keyPropria } as never,
      ctx,
    );
    expect(dto.id).toBe('d-novo');
    expect(h.prisma.documentoAtivo.create).toHaveBeenCalledTimes(1);
  });

  it('regista o documento só com a url-ref da própria pasta', async () => {
    await ativosService.adicionarDocumento(
      { ativoId: 'a1', nome: 'Factura de compra.pdf', tipo: 'OUTRO', url: keyParaUrlRef(keyPropria) } as never,
      ctx,
    );
    expect(h.prisma.documentoAtivo.create).toHaveBeenCalledTimes(1);
  });
});

describe('#833 removerDocumento (activo) — só apaga o ficheiro da pasta do próprio activo', () => {
  function linha(key: string) {
    return { id: 'd1', ativoId: 'a1', storageKey: key, url: keyParaUrlRef(key) };
  }

  it.each(keysDeOutroRegisto)('linha antiga com a key de %s: apaga o metadado, NÃO o ficheiro', async (_, key) => {
    h.prisma.documentoAtivo.findFirst.mockResolvedValue(linha(key));
    await ativosService.removerDocumento('d1', ctx);
    expect(h.storageDelete).not.toHaveBeenCalled();
    expect(h.prisma.documentoAtivo.delete).toHaveBeenCalledWith({ where: { id: 'd1' } });
  });

  it('linha antiga só com url-ref de um colaborador (sem storageKey): não apaga o ficheiro', async () => {
    const key = 'tenant/tenant-a/colaborador/c1/0b1c-bi.pdf';
    h.prisma.documentoAtivo.findFirst.mockResolvedValue({ ...linha(key), storageKey: null });
    await ativosService.removerDocumento('d1', ctx);
    expect(h.storageDelete).not.toHaveBeenCalled();
    expect(h.prisma.documentoAtivo.delete).toHaveBeenCalledWith({ where: { id: 'd1' } });
  });

  it('documento carregado pela UI (key da própria pasta): apaga o ficheiro e o metadado', async () => {
    h.prisma.documentoAtivo.findFirst.mockResolvedValue(linha(keyPropria));
    await ativosService.removerDocumento('d1', ctx);
    expect(h.storageDelete).toHaveBeenCalledWith(keyPropria);
    expect(h.prisma.documentoAtivo.delete).toHaveBeenCalledWith({ where: { id: 'd1' } });
  });

  it('a pasta é a do activo DA LINHA: a key de a1 numa linha de a2 não se apaga', async () => {
    h.prisma.documentoAtivo.findFirst.mockResolvedValue({ ...linha(keyPropria), ativoId: 'a2' });
    await ativosService.removerDocumento('d1', ctx);
    expect(h.storageDelete).not.toHaveBeenCalled();
  });

  it('procura a linha pelo tenant do contexto', async () => {
    h.prisma.documentoAtivo.findFirst.mockResolvedValue(linha(keyPropria));
    await ativosService.removerDocumento('d1', ctx);
    expect(h.prisma.documentoAtivo.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'd1', tenantId: 'tenant-a' } }),
    );
  });
});
