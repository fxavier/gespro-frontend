/**
 * Travão do ADR-0031 — emitir documento fiscal exige e-mail confirmado
 * (spec 21, tarefas 5.1 e 5.4).
 *
 * A transição é testada nos DOIS sentidos, como manda o `estado-com-escritor`:
 * recusa com o endereço por confirmar, passagem depois de confirmado. Um
 * travão que nunca levanta é tão defeito como um que nunca desce.
 *
 * Além da recusa, prova-se aqui o que é fácil escapar:
 *  - que a recusa acontece ANTES de qualquer escrita (o `$transaction` nem
 *    chega a ser aberto) — um travão que recusa depois de gravar não é travão;
 *  - que as portas de emissão são as QUATRO, incluindo a conversão de proforma,
 *    que cria uma Factura já EMITIDA sem passar por `emitirFatura`;
 *  - que o que NÃO é documento fiscal continua a passar com o endereço por
 *    confirmar (proforma e cotação) — o spec trava dois actos, não o produto.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  $transaction: vi.fn(),
  registarLancamento: vi.fn(async () => ({ id: 'lanc-1' })),
}));

vi.mock('@/lib/auth', () => ({ auth: mocks.auth }));
vi.mock('@/server/services/financas/contabilidade.service', () => ({
  registarLancamentoContabilistico: mocks.registarLancamento,
  prepararLancamentoEmTx: vi.fn(), // #754: leituras do lançamento, antes de numerar
  exigirPeriodoSemIvaApurado: vi.fn(),
}));
vi.mock('@/server/db/client', () => ({
  prisma: {},
  prismaBase: { $transaction: mocks.$transaction },
}));

import {
  emitirFatura,
  emitirNotaCredito,
  emitirNotaDebito,
  converterProformaEmFatura,
  criarProforma,
  criarCotacaoComercial,
} from '../faturacao.service';
import {
  EmitirFaturaSchema,
  EmitirNotaCreditoSchema,
  EmitirNotaDebitoSchema,
  CriarProformaSchema,
  CriarCotacaoComercialSchema,
} from '@/lib/validations/faturacao';

const CTX = { tenantId: 'tenant-1', userId: 'user-1' };
const CODIGO = 'EMAIL_POR_CONFIRMAR_EMISSAO';

const ID = 'ckxyz00000000000000000001';

/** Sessão com o endereço confirmado / por confirmar / inexistente. */
function comSessao(emailVerificado: boolean | undefined) {
  mocks.auth.mockResolvedValue({
    user: { id: 'user-1', tenantId: 'tenant-1', permissions: [], emailVerificado },
  });
}
function semSessao() {
  mocks.auth.mockResolvedValue(null);
}

const LINHA = { descricao: 'Serviço', quantidade: 1, precoUnitario: 100, desconto: 0, taxaIva: 0.16, ordemLinha: 0 };

const SERIE = { id: ID, tipo: 'FATURA', prefixo: 'FT', ano: 2026, formatoNumero: '{prefixo}/{ano}/{numero:6}' };

/**
 * Duplo das duas leituras que a emissão de ND faz antes de numerar (ADR-0039 §1):
 * a omissão do bootstrap (ACERTO_PRECO → 711, activa, de movimento, classe 7) e a conta
 * PGC. Semântica do Prisma: filtro `undefined` não filtra; `select` só devolve o pedido.
 */
function duploContasNaturezaND(tenantId: string) {
  const linhas = [{ id: 'cnnd-711', tenantId, natureza: 'ACERTO_PRECO', contaId: 'conta-711' }];
  const contas = [
    { id: 'conta-711', tenantId, codigo: '711', nome: 'Mercadorias', classe: 'CLASSE_7', aceitaLancamento: true, ativo: true },
  ];
  const procurar = <T extends Record<string, unknown>>(regs: T[]) =>
    vi.fn(async ({ where = {}, select }: { where?: Record<string, unknown>; select?: Record<string, boolean> } = {}) => {
      const r = regs.find((reg) => Object.entries(where).every(([k, v]) => v === undefined || reg[k] === v));
      if (!r) return null;
      return select ? Object.fromEntries(Object.keys(select).filter((k) => select[k]).map((k) => [k, r[k]])) : { ...r };
    });
  return {
    contaNaturezaNotaDebito: { findFirst: procurar(linhas) },
    contaPGC: { findFirst: procurar(contas) },
  };
}

/** `tx` com o mínimo que cada caminho feliz precisa de encontrar. */
function novaTx() {
  const doc = (id: string) => async () => ({ id, numero: 'FT/2026/000001', status: 'EMITIDA', linhas: [] });
  return {
    // #93: a numeração devolve o id da série que numerou; não há pré-verificação de série escolhida.
    $queryRaw: vi.fn(async () => [{ id: SERIE.id, numero: 1, prefixo: 'FT', ano: 2026, formatoNumero: SERIE.formatoNumero }]),
    cliente: { findFirst: vi.fn(async () => ({ id: 'cli-1', status: 'ATIVO', deletedAt: null })) },
    ...duploContasNaturezaND(CTX.tenantId),
    venda: { findFirst: vi.fn(async () => ({ id: 'ven-1' })) },
    fatura: {
      create: vi.fn(doc('fat-1')),
      findFirst: vi.fn(doc('fat-1')),
      update: vi.fn(async () => ({ id: 'fat-1' })),
    },
    linhaFatura: { create: vi.fn(async () => ({ id: 'lf-1' })) },
    historicoTransacao: { create: vi.fn(async () => ({ id: 'hist-1' })) }, // #134: a emissão escreve a ficha do cliente
    notaCredito: { create: vi.fn(doc('nc-1')), findFirst: vi.fn(doc('nc-1')), update: vi.fn(async () => ({ id: 'nc-1' })) },
    linhaNotaCredito: { create: vi.fn(async () => ({ id: 'lnc-1' })) },
    notaDebito: { create: vi.fn(doc('nd-1')), findFirst: vi.fn(doc('nd-1')), update: vi.fn(async () => ({ id: 'nd-1' })) },
    linhaNotaDebito: { create: vi.fn(async () => ({ id: 'lnd-1' })) },
    proforma: {
      create: vi.fn(doc('pf-1')),
      findFirst: vi.fn(async () => ({
        id: 'pf-1',
        status: 'ACEITE', // única origem válida para CONVERTIDA
        clienteId: 'cli-1',
        moeda: 'MZN',
        subtotal: new Prisma.Decimal(100),
        descontoTotal: new Prisma.Decimal(0),
        ivaTotal: new Prisma.Decimal(16),
        total: new Prisma.Decimal(116),
        linhas: [],
      })),
      update: vi.fn(async () => ({ id: 'pf-1' })),
    },
    linhaProforma: { create: vi.fn(async () => ({ id: 'lpf-1' })) },
    cotacaoComercial: { create: vi.fn(doc('cc-1')), findFirst: vi.fn(doc('cc-1')) },
    linhaCotacaoComercial: { create: vi.fn(async () => ({ id: 'lcc-1' })) },
    // #708: o trilho de auditoria vai na mesma tx (`registarAuditoriaEmTx`): autor + createMany.
    user: { findFirst: vi.fn(async () => null) },
    auditLog: { createMany: vi.fn(async ({ data }: any) => ({ count: data.length })) },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  const tx = novaTx();
  mocks.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));
});

// ---------------------------------------------------------------------------
// Entradas válidas (construídas pelo próprio schema, para não divergirem dele)
// ---------------------------------------------------------------------------

const FATURA = EmitirFaturaSchema.parse({
  clienteId: 'cli-1',
  dataEmissao: new Date('2026-09-01'),
  dataVencimento: new Date('2026-10-01'),
  linhas: [LINHA],
});
const NOTA_CREDITO = EmitirNotaCreditoSchema.parse({
  faturaOriginalId: ID,
  motivo: 'Devolução',
  dataEmissao: new Date('2026-09-01'),
  linhas: [LINHA],
});
const NOTA_DEBITO = EmitirNotaDebitoSchema.parse({
  clienteId: 'cli-1',
  motivo: 'Juros de mora',
  dataEmissao: new Date('2026-09-01'),
  linhas: [LINHA],
});
const PROFORMA = CriarProformaSchema.parse({
  clienteId: 'cli-1',
  dataEmissao: new Date('2026-09-01'),
  dataValidade: new Date('2026-09-30'),
  linhas: [LINHA],
});
const COTACAO = CriarCotacaoComercialSchema.parse({
  clienteId: 'cli-1',
  dataEmissao: new Date('2026-09-01'),
  dataValidade: new Date('2026-09-30'),
  linhas: [LINHA],
});

/** As quatro portas por onde sai um documento fiscal. */
const PORTAS: Array<[string, () => Promise<unknown>]> = [
  ['emitirFatura', () => emitirFatura(FATURA, CTX)],
  ['emitirNotaCredito', () => emitirNotaCredito(NOTA_CREDITO, CTX)],
  ['emitirNotaDebito', () => emitirNotaDebito(NOTA_DEBITO, CTX)],
  ['converterProformaEmFatura', () => converterProformaEmFatura('pf-1', CTX)],
];

// ---------------------------------------------------------------------------
// Sentido 1 — por confirmar: recusa, e recusa antes de escrever
// ---------------------------------------------------------------------------

describe('emissão de documento fiscal com o endereço POR CONFIRMAR', () => {
  it.each(PORTAS)('%s é recusada com o código estável', async (_nome, chamar) => {
    comSessao(false);
    await expect(chamar()).rejects.toMatchObject({ code: CODIGO, status: 409 });
  });

  it.each(PORTAS)('%s nem chega a abrir transacção', async (_nome, chamar) => {
    comSessao(false);
    await expect(chamar()).rejects.toThrow();
    expect(mocks.$transaction).not.toHaveBeenCalled();
  });

  it('sessão inexistente conta como por confirmar (fail-closed)', async () => {
    semSessao();
    await expect(emitirFatura(FATURA, CTX)).rejects.toMatchObject({ code: CODIGO });
    expect(mocks.$transaction).not.toHaveBeenCalled();
  });

  it('claim ausente conta como por confirmar (fail-closed) — JWT anterior ao ADR-0031', async () => {
    comSessao(undefined);
    await expect(emitirFatura(FATURA, CTX)).rejects.toMatchObject({ code: CODIGO });
  });

  it('um valor que não seja `true` não levanta o travão', async () => {
    mocks.auth.mockResolvedValue({ user: { emailVerificado: 'sim' as unknown as boolean } });
    await expect(emitirFatura(FATURA, CTX)).rejects.toMatchObject({ code: CODIGO });
  });
});

// ---------------------------------------------------------------------------
// A mensagem — nomeia a causa, o caminho, e não mente a quem acabou de confirmar
// ---------------------------------------------------------------------------

describe('mensagem da recusa', () => {
  it('nomeia a causa e o caminho para a resolver', async () => {
    comSessao(false);
    const erro = await emitirFatura(FATURA, CTX).catch((e: Error) => e);
    const msg = (erro as Error).message;
    expect(msg).toMatch(/confirmar o endereço de e-mail/i);
    expect(msg).toMatch(/liga(ção|cao) de confirma/i);
    expect(msg).toMatch(/reenvia/i);
  });

  it('não afirma nada de falso a quem confirmou há pouco: nomeia a janela e a saída', async () => {
    comSessao(false);
    const erro = await emitirFatura(FATURA, CTX).catch((e: Error) => e);
    const msg = (erro as Error).message;
    // A sessão só relê o estado na re-resolução seguinte (ADR-0011). Sem esta
    // frase, a mensagem estaria a dizer a essa pessoa uma coisa que é falsa.
    expect(msg).toMatch(/15/);
    expect(msg).toMatch(/iniciar sess(ã|a)o outra vez/i);
  });
});

// ---------------------------------------------------------------------------
// Sentido 2 — confirmado: passa
// ---------------------------------------------------------------------------

describe('emissão de documento fiscal com o endereço CONFIRMADO', () => {
  it.each(PORTAS)('%s passa e escreve', async (_nome, chamar) => {
    comSessao(true);
    await expect(chamar()).resolves.toBeTruthy();
    expect(mocks.$transaction).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// O que NÃO é documento fiscal continua a passar por confirmar
// ---------------------------------------------------------------------------

describe('o travão não alastra ao que não é documento fiscal', () => {
  it('criar proforma passa com o endereço por confirmar', async () => {
    comSessao(false);
    await expect(criarProforma(PROFORMA, CTX)).resolves.toBeTruthy();
    expect(mocks.$transaction).toHaveBeenCalledTimes(1);
  });

  // Sentinela, não redundância: a direcção do erro é que importa. Um travão a
  // mais numa cotação prende alguém a meio de uma venda, por um documento que
  // não tem efeito fiscal nenhum — e é o tipo de coisa que uma refactorização
  // futura acrescenta sem ninguém reparar.
  it('criar cotação comercial passa com o endereço por confirmar', async () => {
    comSessao(false);
    await expect(criarCotacaoComercial(COTACAO, CTX)).resolves.toBeTruthy();
    expect(mocks.$transaction).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// lancamentoId — emitir documento fiscal deixa o campo preenchido (ADR-0034)
// ---------------------------------------------------------------------------

describe('lancamentoId fica gravado no documento emitido', () => {
  let tx: ReturnType<typeof novaTx>;

  beforeEach(() => {
    comSessao(true);
    tx = novaTx();
    mocks.$transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx));
  });

  it('emitirFatura chama tx.fatura.update com o lancamentoId devolvido pelo lançamento', async () => {
    await emitirFatura(FATURA, CTX);
    expect(tx.fatura.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lancamentoId: 'lanc-1' }) }),
    );
  });

  it('emitirNotaCredito chama tx.notaCredito.update com o lancamentoId', async () => {
    await emitirNotaCredito(NOTA_CREDITO, CTX);
    expect(tx.notaCredito.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lancamentoId: 'lanc-1' }) }),
    );
  });

  it('emitirNotaDebito chama tx.notaDebito.update com o lancamentoId', async () => {
    await emitirNotaDebito(NOTA_DEBITO, CTX);
    expect(tx.notaDebito.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lancamentoId: 'lanc-1' }) }),
    );
  });
});
