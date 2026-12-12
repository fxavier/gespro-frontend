/**
 * Oráculo — issue #833: o download de um documento só serve a key da pasta do MÓDULO do registo.
 *
 * A permissão verificada é a de leitura do módulo do registo (#193). Um documento de fornecedor
 * ou de activo cuja key aponte para a pasta de outro módulo da mesma empresa (o BI de um
 * colaborador, por exemplo) daria esse ficheiro a quem só pode ler fornecedores/activos.
 *
 *   - Linha de fornecedor/activo com key de outro módulo (por `storageKey` ou pela `url`
 *     `gestpro-storage:`) → 404 (nunca 403), e o armazenamento nunca chega a assinar.
 *   - Key da pasta do próprio módulo → 302 para o presigned GET.
 *
 * Prisma e ObjectStorage dobrados (molde: `download-handler.test.ts`); `recursoDaKey`/`urlRefParaKey`
 * reais. Escrito pelo verificador da #833; um agente de implementação que o altere é BLOCKER.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  presignGet: vi.fn(),
  fornecedorFindFirst: vi.fn(),
  ativoFindFirst: vi.fn(),
  viaturaFindFirst: vi.fn(),
  motoristaFindFirst: vi.fn(),
  colaboradorFindFirst: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ auth: mocks.auth }));
vi.mock('@/server/db/client', () => ({
  prismaBase: {
    documentoFornecedor: { findFirst: mocks.fornecedorFindFirst },
    documentoAtivo: { findFirst: mocks.ativoFindFirst },
    documentoViatura: { findFirst: mocks.viaturaFindFirst },
    documentoMotorista: { findFirst: mocks.motoristaFindFirst },
    documentoColaborador: { findFirst: mocks.colaboradorFindFirst },
  },
}));
vi.mock('@/lib/storage/objeto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/storage/objeto')>()),
  getObjectStorage: () => ({ presignGet: mocks.presignGet, delete: vi.fn(), presignPut: vi.fn() }),
}));

import { NextRequest } from 'next/server';
import { GET } from '../[id]/download/route';

const T = 'tenant-abc';
const pedido = (id: string, recurso?: string) =>
  new NextRequest(`http://localhost:3000/api/documentos/${id}/download${recurso ? `?recurso=${recurso}` : ''}`);
const segmento = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  // Quem lê fornecedores e activos — e NÃO lê colaboradores.
  mocks.auth.mockResolvedValue({ user: { id: 'u1', tenantId: T, permissions: ['fornecedores:ver', 'ativos:read'] } });
  mocks.presignGet.mockResolvedValue('https://bucket.example/assinado');
  mocks.fornecedorFindFirst.mockResolvedValue(null);
  mocks.ativoFindFirst.mockResolvedValue(null);
  mocks.viaturaFindFirst.mockResolvedValue(null);
  mocks.motoristaFindFirst.mockResolvedValue(null);
  mocks.colaboradorFindFirst.mockResolvedValue(null);
});

const keyColaborador = `tenant/${T}/colaborador/c1/0b1c-bi.pdf`;

const casos = [
  {
    recurso: 'fornecedor',
    buscar: () => mocks.fornecedorFindFirst,
    propria: `tenant/${T}/fornecedor/f1/0b1c-alvara.pdf`,
    deOutroModulo: [keyColaborador, `tenant/${T}/ativo/f1/0b1c-foto.png`],
  },
  {
    recurso: 'ativo',
    buscar: () => mocks.ativoFindFirst,
    propria: `tenant/${T}/ativo/a1/0b1c-foto.png`,
    deOutroModulo: [keyColaborador, `tenant/${T}/fornecedor/a1/0b1c-alvara.pdf`],
  },
] as const;

describe.each(casos)('#833 download — documento de $recurso', ({ recurso, buscar, propria, deOutroModulo }) => {
  it.each(deOutroModulo)('storageKey de outro módulo (%s) → 404 e não assina', async (key) => {
    buscar().mockResolvedValue({ id: 'd1', nome: 'x.pdf', storageKey: key, url: `gestpro-storage:${key}` });
    const res = await GET(pedido('d1', recurso), segmento('d1'));
    expect(res.status).toBe(404);
    expect(mocks.presignGet).not.toHaveBeenCalled();
  });

  it('url-ref (sem storageKey) para o BI de um colaborador → 404 e não assina', async () => {
    buscar().mockResolvedValue({ id: 'd1', nome: 'x.pdf', storageKey: null, url: `gestpro-storage:${keyColaborador}` });
    const res = await GET(pedido('d1', recurso), segmento('d1'));
    expect(res.status).toBe(404);
    expect(mocks.presignGet).not.toHaveBeenCalled();
  });

  it('sem ?recurso, encontrado pela procura nas tabelas, a key de colaborador → 404 e não assina', async () => {
    buscar().mockResolvedValue({ id: 'd1', nome: 'x.pdf', storageKey: keyColaborador, url: `gestpro-storage:${keyColaborador}` });
    const res = await GET(pedido('d1'), segmento('d1'));
    expect(res.status).toBe(404);
    expect(mocks.presignGet).not.toHaveBeenCalled();
  });

  it('key da pasta do próprio módulo → 302 para o presigned GET', async () => {
    buscar().mockResolvedValue({ id: 'd1', nome: 'x.pdf', storageKey: propria, url: `gestpro-storage:${propria}` });
    const res = await GET(pedido('d1', recurso), segmento('d1'));
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://bucket.example/assinado');
    expect(mocks.presignGet).toHaveBeenCalledWith(propria, expect.any(Number));
  });
});
