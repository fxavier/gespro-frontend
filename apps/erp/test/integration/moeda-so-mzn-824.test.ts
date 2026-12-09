/**
 * Teste de integração — só se emite em MZN até haver câmbio (#824, opção 1).
 *
 * Sem câmbio, o lançamento usava os montantes do documento como meticais (100 USD entravam
 * como 100 MT). Contra Postgres real:
 *   (a) os cinco caminhos que criam documentos recusam outra moeda com `MOEDA_NAO_SUPORTADA` e não
 *       deixam rasto: documento, linha, número da série, lançamento, histórico nem trilho;
 *   (b) uma proforma/cotação antiga noutra moeda não se converte e mantém o estado;
 *   (c) sem `moeda` e com `MZN` continua a emitir;
 *   (d) uma factura antiga em USD continua a consultar-se, a receber-se e a creditar-se;
 *   (e) a nota de crédito herda a moeda da factura, seja qual for a do pedido.
 *
 * Os documentos antigos noutra moeda nascem pelo serviço em MZN e a moeda é trocada directamente na
 * base: é o que o código anterior deixava — os mesmos montantes, o mesmo lançamento, outra etiqueta
 * (o hash de integridade, que inclui a moeda, é que não seria o mesmo; nenhuma leitura o verifica).
 *
 * Requer Docker. Degrada graciosamente: SKIP_INTEGRATION=true → saltado.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

// A sessão é fronteira, não domínio — o travão de e-mail da emissão lê-a.
vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

const CAMINHOS = [
  'emitirDocumentoEmTx',
  'emitirNotaDebito',
  'criarProforma',
  'criarCotacaoComercial',
  'converterCotacaoEmProforma',
] as const;
type Caminho = (typeof CAMINHOS)[number];

describe.skipIf(skip)('Só se emite em MZN (#824) — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let fat: typeof import('@/server/services/financas/faturacao.service');
  let val: typeof import('@/lib/validations/faturacao');
  let obterModeloFatura: (typeof import('@/server/services/plataforma/documentos.service'))['obterModeloFatura'];

  const sufixo = Date.now();
  const TENANT = `tenant-moeda-824-${sufixo}`;
  const ctx = {
    tenantId: TENANT,
    userId: `user-moeda-824-${sufixo}`,
    permissions: new Set(['faturacao:fatura:pagar', 'faturacao:nc:liquidar', 'financas:banca:escrita']),
  };
  let clienteId: string;
  let contaBancariaId: string;

  const noCtx = <T>(fn: () => Promise<T>) => runCtx(ctx, fn);
  const daqui30Dias = () => new Date(Date.now() + 30 * 86_400_000);
  // 10 × 100 + 16 % = 1160
  const linhas = [{ descricao: 'Mercadoria', quantidade: 10, precoUnitario: 100, taxaIva: 0.16 }];

  // `moeda` ausente fica ausente até ao Zod, que a completa — como o cliente a envia.
  const comum = (moeda?: string) => ({ clienteId, dataEmissao: new Date(), linhas, ...(moeda ? { moeda } : {}) });
  const fatura = (moeda?: string) => val.EmitirFaturaSchema.parse({ ...comum(moeda), dataVencimento: daqui30Dias() });
  const proforma = (moeda?: string) => val.CriarProformaSchema.parse({ ...comum(moeda), dataValidade: daqui30Dias() });
  const cotacao = (moeda?: string) => val.CriarCotacaoComercialSchema.parse({ ...comum(moeda), dataValidade: daqui30Dias() });

  async function cotacaoAceite(moeda = 'MZN'): Promise<string> {
    const { id } = await noCtx(() => fat.criarCotacaoComercial(cotacao(), ctx));
    await db.cotacaoComercial.update({ where: { id }, data: { moeda, status: 'ACEITE' } });
    return id;
  }

  async function faturaAntigaUSD() {
    const { id } = await noCtx(() => fat.emitirFatura(fatura(), ctx));
    return db.fatura.update({ where: { id }, data: { moeda: 'USD' } });
  }

  /** NC pela totalidade da factura, com a moeda do pedido (ausente fica ausente até ao Zod). */
  const creditar = (faturaOriginalId: string, moeda?: string) =>
    noCtx(() =>
      fat.emitirNotaCredito(
        val.EmitirNotaCreditoSchema.parse({
          faturaOriginalId, motivo: 'Correcção', dataEmissao: new Date(), linhas, ...(moeda ? { moeda } : {}),
        }),
        ctx,
      ),
    );

  /** Prepara o caminho (o que tiver de existir antes) e devolve a chamada a provar. */
  async function preparar(caminho: Caminho, moeda?: string): Promise<() => Promise<{ moeda: string }>> {
    switch (caminho) {
      case 'emitirDocumentoEmTx':
        return () => db.$transaction((tx: any) => fat.emitirDocumentoEmTx(tx, fatura(moeda), ctx));
      case 'emitirNotaDebito':
        return () => fat.emitirNotaDebito(val.EmitirNotaDebitoSchema.parse({ ...comum(moeda), motivo: 'Acerto' }), ctx);
      case 'criarProforma':
        return () => fat.criarProforma(proforma(moeda), ctx);
      case 'criarCotacaoComercial':
        return () => fat.criarCotacaoComercial(cotacao(moeda), ctx);
      case 'converterCotacaoEmProforma': {
        const id = await cotacaoAceite(moeda);
        return () => fat.converterCotacaoEmProforma(id, ctx);
      }
    }
  }

  /** Tudo o que uma emissão escreve: contagens, próximo número de cada série e estado dos documentos. */
  async function rasto() {
    const where = { tenantId: TENANT };
    const tabelas = [
      'fatura', 'linhaFatura', 'notaDebito', 'linhaNotaDebito', 'proforma', 'linhaProforma',
      'cotacaoComercial', 'linhaCotacaoComercial', 'lancamento', 'partidaLancamento',
      'historicoTransacao', 'auditLog',
    ];
    const contagens: Record<string, number> = {};
    for (const t of tabelas) contagens[t] = await db[t].count({ where });
    const estado = { where, orderBy: { id: 'asc' }, select: { id: true, status: true } };
    return {
      contagens,
      series: await db.serieDocumento.findMany({ where, orderBy: { id: 'asc' }, select: { id: true, proximoNumero: true } }),
      proformas: await db.proforma.findMany({ ...estado, select: { ...estado.select, faturaId: true } }),
      cotacoes: await db.cotacaoComercial.findMany({ ...estado, select: { ...estado.select, proformaId: true } }),
    };
  }

  /** Recusa com o código certo e a base fica exactamente como estava. */
  async function esperarRecusaSemRasto(chamada: () => Promise<unknown>) {
    const antes = await rasto();
    await expect(noCtx(chamada)).rejects.toMatchObject({ name: 'BusinessRuleError', code: 'MOEDA_NAO_SUPORTADA' });
    expect(await rasto()).toEqual(antes);
  }

  /** Saldo (débito − crédito, em texto) por conta, somado nos lançamentos dados. */
  async function saldos(lancamentoIds: string[]): Promise<Record<string, string>> {
    const r: Array<{ codigo: string; saldo: string }> = await db.$queryRaw`
      SELECT c.codigo, SUM(CASE WHEN p.tipo::text = 'DEBITO' THEN p.valor ELSE -p.valor END)::numeric(18,2)::text AS saldo
        FROM "PartidaLancamento" p JOIN "ContaPGC" c ON c.id = p."contaId"
       WHERE p."lancamentoId" = ANY(${lancamentoIds}) AND p."tenantId" = ${TENANT}
       GROUP BY c.codigo`;
    return Object.fromEntries(r.map((x) => [x.codigo, x.saldo]));
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    fat = await import('@/server/services/financas/faturacao.service');
    val = await import('@/lib/validations/faturacao');
    ({ obterModeloFatura } = await import('@/server/services/plataforma/documentos.service'));
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({
      data: { id: TENANT, nome: 'Tenant Moeda 824', slug: `moeda-824-${sufixo}`, nuit: await nuitUnico(db) },
    });
    await db.user.create({
      data: {
        id: ctx.userId, tenantId: TENANT, email: `moeda-824-${sufixo}@test.mz`,
        nome: 'Utilizador Moeda', keycloakSub: `kc-moeda-824-${sufixo}`,
      },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    ({ id: clienteId } = await db.cliente.create({
      data: {
        tenantId: TENANT, nome: 'Cliente Moeda', tipo: 'JURIDICA', nuit: '400000001',
        email: `cliente-824-${sufixo}@test.mz`, telefone: '840000000', codigo: `CLI-824-${sufixo}`,
      },
    }));
    const pgc123 = await db.contaPGC.findFirst({ where: { tenantId: TENANT, codigo: '123' } });
    ({ id: contaBancariaId } = await db.contaBancaria.create({
      data: {
        tenantId: TENANT, banco: 'Banco 824', agencia: '0001', numeroConta: `824-${sufixo}`,
        tipoConta: 'CORRENTE', contaContabilId: pgc123.id, ativo: true,
      },
    }));
  });

  describe.each(CAMINHOS)('%s', (caminho) => {
    it.each(['USD', 'EUR', 'mzn'])('recusa %s e não deixa rasto', async (moeda) => {
      await esperarRecusaSemRasto(await preparar(caminho, moeda));
    });

    it.each([undefined, 'MZN'])('com moeda %s emite em MZN', async (moeda) => {
      const chamada = await preparar(caminho, moeda);
      const antes = await rasto();
      expect((await noCtx(chamada)).moeda).toBe('MZN');
      // Contraprova do `rasto`: ele vê uma emissão que passa.
      expect(await rasto()).not.toEqual(antes);
    });
  });

  it('emitirDocumentoEmTx recusa antes de escrever: nem um chamador que engula o erro grava algo', async () => {
    await esperarRecusaSemRasto(async () => {
      let erro: unknown;
      await db.$transaction(async (tx: any) => {
        erro = await fat.emitirDocumentoEmTx(tx, fatura('USD'), ctx).catch((e: unknown) => e);
      });
      throw erro;
    });
  });

  it.each(['USD', 'EUR'])('proforma %s aceite: converter em factura é recusado e ela continua ACEITE', async (moeda) => {
    const { id } = await noCtx(() => fat.criarProforma(proforma(), ctx));
    await db.proforma.update({ where: { id }, data: { moeda, status: 'ACEITE' } });
    await esperarRecusaSemRasto(() => fat.converterProformaEmFatura(id, ctx));
    expect(await db.proforma.findUnique({ where: { id } })).toMatchObject({ status: 'ACEITE', faturaId: null, moeda });
  });

  it('cotação USD aceite: converter em proforma é recusado e ela continua ACEITE', async () => {
    const id = await cotacaoAceite('USD');
    await esperarRecusaSemRasto(() => fat.converterCotacaoEmProforma(id, ctx));
    expect(await db.cotacaoComercial.findUnique({ where: { id } })).toMatchObject({ status: 'ACEITE', proformaId: null });
  });

  it('factura MZN com a NC pedida em USD: a NC fica em MZN', async () => {
    const { id } = await noCtx(() => fat.emitirFatura(fatura(), ctx));
    expect((await creditar(id, 'USD')).moeda).toBe('MZN');
  });

  describe('factura USD anterior à #824', () => {
    it('consulta-se, lista-se e o PDF mostra a moeda dela', async () => {
      const f = await faturaAntigaUSD();
      expect(await noCtx(() => fat.obterFatura(f.id, ctx))).toMatchObject({ numero: f.numero, moeda: 'USD' });
      const lista = await noCtx(() => fat.listarFaturas({ search: f.numero, take: 25 }, ctx));
      expect(lista.items.map((x) => x.id)).toEqual([f.id]);
      expect(await noCtx(() => obterModeloFatura(f.id, ctx))).toMatchObject({ numero: f.numero, moeda: 'USD' });
    });

    it('recebe-se por inteiro: fica PAGA e a 411 dela fica a zero', async () => {
      const f = await faturaAntigaUSD();
      const paga = await noCtx(() =>
        fat.registarPagamento(
          { faturaId: f.id, valor: 1160, dataPagamento: new Date(), formaPagamento: 'TRANSFERENCIA_BANCARIA', contaBancariaId },
          ctx,
        ),
      );
      expect(paga).toMatchObject({ status: 'PAGA', moeda: 'USD' });
      const lancamentos = await db.lancamento.findMany({ where: { tenantId: TENANT, documentoOrigemId: f.id } });
      expect(lancamentos).toHaveLength(2);
      expect(await saldos(lancamentos.map((l: { id: string }) => l.id))).toMatchObject({ '411': '0.00', '123': '1160.00' });
    });

    // Sem moeda, MZN (o que o ecrã envia) ou USD: a NC herda sempre a da factura.
    it.each([undefined, 'MZN', 'USD'])('credita-se por inteiro com moeda %s no pedido: a NC fica em USD e anula exactamente o lançamento dela', async (moeda) => {
      const f = await faturaAntigaUSD();
      const creditaveis = await noCtx(() => fat.procurarFaturasCreditaveis(f.numero, ctx));
      expect(creditaveis.map((x) => x.id)).toContain(f.id);

      const nc = await creditar(f.id, moeda);
      expect(nc).toMatchObject({ moeda: 'USD', status: 'EMITIDA' });
      expect(await saldos([f.lancamentoId])).toEqual({ '411': '1160.00', '711': '-1000.00', '44331': '-160.00' });
      expect(await saldos([f.lancamentoId, nc.lancamentoId!])).toEqual({ '411': '0.00', '711': '0.00', '44331': '0.00' });

      await noCtx(() => fat.liquidarNotaCredito({ id: nc.id, forma: 'COMPENSACAO', data: new Date() }, ctx));
      expect(await db.fatura.findUnique({ where: { id: f.id } })).toMatchObject({ status: 'PAGA', moeda: 'USD' });
    });
  });
});
