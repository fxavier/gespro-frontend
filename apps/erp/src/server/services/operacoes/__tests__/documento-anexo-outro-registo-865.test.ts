/**
 * Oráculo — issue #865: documentos de viatura e de motorista só registam como `anexo` um ficheiro
 * da pasta do PRÓPRIO registo (`tenant/{t}/{viatura|motorista}/{id}/…`, a que o presign deriva).
 *
 * O `anexo` vem do cliente (`gestpro-storage:{key}`) e o download serve-o: sem esta regra, quem
 * gere a frota e conheça a key de outro ficheiro (o BI de um colaborador, o documento de outra
 * viatura, um ficheiro de outra empresa) registava-a como anexo e descarregava-a.
 *
 *   1. `anexo` com a key de outra viatura/motorista, de um colaborador, de outro tenant ou com
 *      `../` → `STORAGE_KEY_OUTRO_REGISTO`, nada é escrito.
 *   2. Key da própria pasta (derivada com `derivarKey`, como no presign), ligação http externa
 *      ou sem anexo → o documento é criado.
 *
 * Prisma dobrado; `derivarKey`/`keyDoRecurso`/`urlRefParaKey` reais.
 * Escrito pelo verificador da #865; um agente de implementação que o altere é BLOCKER.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BusinessRuleError } from '@/lib/errors';

const h = vi.hoisted(() => ({
  prisma: {
    viatura: { findFirst: vi.fn() },
    motorista: { findFirst: vi.fn() },
    documentoViatura: { create: vi.fn() },
    documentoMotorista: { create: vi.fn() },
  },
}));

vi.mock('@/server/db/client', () => ({ prisma: h.prisma, prismaBase: h.prisma }));

import { viaturaService } from '../viatura.service';
import { adicionarDocumentoMotorista } from '../motorista.service';
import { derivarKey, keyParaUrlRef } from '@/lib/storage/objeto';

const ctx = { tenantId: 'tenant-a', userId: 'u1' };
const ANO = 365 * 24 * 3600 * 1000;

const base = {
  tipo: 'SEGURO',
  numero: 'DOC-865',
  dataEmissao: new Date(Date.now() - ANO),
  dataValidade: new Date(Date.now() + ANO),
  entidadeEmissora: 'Entidade #865',
  prazoAlertaDias: 30,
};

const devolverCriado = async ({ data }: any) => ({ id: 'doc-novo', ...data });

beforeEach(() => {
  vi.clearAllMocks();
  h.prisma.viatura.findFirst.mockResolvedValue({ id: 'v1' });
  h.prisma.motorista.findFirst.mockResolvedValue({ id: 'm1' });
  h.prisma.documentoViatura.create.mockImplementation(devolverCriado);
  h.prisma.documentoMotorista.create.mockImplementation(devolverCriado);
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

type Caso = {
  nome: 'viatura' | 'motorista';
  id: string;
  adicionar: (anexo: string | undefined) => Promise<unknown>;
  create: () => ReturnType<typeof vi.fn>;
};

const casos: Caso[] = [
  {
    nome: 'viatura',
    id: 'v1',
    adicionar: (anexo) =>
      viaturaService.adicionarDocumentoViatura({ ...base, viaturaId: 'v1', ...(anexo ? { anexo } : {}) } as never, ctx),
    create: () => h.prisma.documentoViatura.create,
  },
  {
    nome: 'motorista',
    id: 'm1',
    adicionar: (anexo) =>
      adicionarDocumentoMotorista({ ...base, tipo: 'BI', motoristaId: 'm1', ...(anexo ? { anexo } : {}) } as never, ctx),
    create: () => h.prisma.documentoMotorista.create,
  },
];

describe.each(casos)('#865 adicionarDocumento ($nome) — anexo só da pasta do próprio registo', ({ nome, id, adicionar, create }) => {
  const outro = nome === 'viatura' ? 'motorista' : 'viatura';
  const keysAlheias: Array<[string, string]> = [
    [`outro(a) ${nome}`, `tenant/tenant-a/${nome}/${id}x/0b1c-doc.pdf`],
    [`um(a) ${outro} com o mesmo id`, `tenant/tenant-a/${outro}/${id}/0b1c-doc.pdf`],
    ['um colaborador (BI)', 'tenant/tenant-a/colaborador/c1/0b1c-bi.pdf'],
    ['outro tenant, mesma pasta', `tenant/tenant-b/${nome}/${id}/0b1c-doc.pdf`],
    ['a pasta própria com traversal', `tenant/tenant-a/${nome}/${id}/../../colaborador/c1/0b1c-bi.pdf`],
    [`a raiz de ${nome}, sem pasta de registo`, `tenant/tenant-a/${nome}/0b1c-solto.pdf`],
  ];

  it.each(keysAlheias)('recusa o anexo de %s (STORAGE_KEY_OUTRO_REGISTO) e não escreve', async (_, key) => {
    expect(await codigoDoErro(adicionar(keyParaUrlRef(key)))).toBe('STORAGE_KEY_OUTRO_REGISTO');
    expect(create()).not.toHaveBeenCalled();
  });

  it('regista o anexo carregado pela UI (key derivada para a pasta do próprio registo)', async () => {
    const key = derivarKey({ tenantId: 'tenant-a', recurso: nome, recursoId: id, nome: 'Apólice 2026.pdf' });
    await adicionar(keyParaUrlRef(key));
    expect(create()).toHaveBeenCalledTimes(1);
    expect(create().mock.calls[0][0].data).toMatchObject({ tenantId: 'tenant-a', anexo: keyParaUrlRef(key) });
  });

  it('continua a aceitar uma ligação externa (http)', async () => {
    await adicionar('https://seguradora.example.mz/apolice/865.pdf');
    expect(create()).toHaveBeenCalledTimes(1);
    expect(create().mock.calls[0][0].data.anexo).toBe('https://seguradora.example.mz/apolice/865.pdf');
  });

  it('continua a aceitar o documento sem anexo', async () => {
    await adicionar(undefined);
    expect(create()).toHaveBeenCalledTimes(1);
    expect(create().mock.calls[0][0].data.anexo).toBeNull();
  });

  it(`${nome} de outro tenant (ou inexistente) → 404 antes de olhar para o anexo`, async () => {
    (nome === 'viatura' ? h.prisma.viatura : h.prisma.motorista).findFirst.mockResolvedValue(null);
    const key = derivarKey({ tenantId: 'tenant-a', recurso: nome, recursoId: id, nome: 'x.pdf' });
    await expect(adicionar(keyParaUrlRef(key))).rejects.toMatchObject({ code: 'NAO_ENCONTRADO' });
    expect(create()).not.toHaveBeenCalled();
  });
});
