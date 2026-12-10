/**
 * Mundo dos oráculos #751: um tenant com plano de contas e séries reais (`bootstrapContabilidade`), um
 * vendedor que é também colaborador (mesmo e-mail), caixa e POS abertos, dois artigos com stock e uma
 * regra FIXA. Tudo o resto passa pelos serviços reais — o teste nunca escreve comissões à mão.
 *
 * Contas de referência: 1 unidade a 1000,00 + 16% = 1160,00; a 10%, comissão 116,00.
 * INSS 3%/4% sem tecto; IRPS num só escalão de 10% sobre (bruto − INSS).
 *
 * O chamador tem de dobrar `@/lib/auth` (e-mail confirmado): `vi.mock` é içado por ficheiro.
 */
import { Prisma } from '@prisma/client';
import { nuitUnico } from './nuit';

export interface Mes {
  ano: number;
  mes: number;
}

/** O mês civil (Maputo) `k` meses antes do corrente. */
export function mesAtras(k: number): Mes {
  const [ano, mes] = new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 7).split('-').map(Number);
  const n = ano * 12 + (mes - 1) - k;
  return { ano: Math.floor(n / 12), mes: (n % 12) + 1 };
}

export async function carregar() {
  const { prismaBase } = await import('@/server/db/client');
  const { runWithTenantContext } = await import('@/server/db/tenant-extension');
  const comercial = await import('@/server/services/comercial');
  const { comissaoService } = await import('@/server/services/comercial/comissao.service');
  const validacoes = await import('@/lib/validations/vendas');
  const caixa = await import('@/server/services/financas/caixa.service');
  const faturacao = await import('@/server/services/financas/faturacao.service');
  const { PayrollService } = await import('@/server/services/pessoas-projetos/payroll.service');
  const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
  return { db: prismaBase as any, run: runWithTenantContext, comercial, comissaoService, validacoes, caixa, faturacao, PayrollService, bootstrapContabilidade };
}
export type Modulos = Awaited<ReturnType<typeof carregar>>;

const sufixo = Date.now();
let seq = 0;

/** Total com IVA de uma linha, em cêntimos inteiros (meio cêntimo para cima). */
const comIva = (q: number, precoCentimos: number) => {
  const sub = Math.round(q * precoCentimos);
  return (sub + Math.floor((sub * 16 + 50) / 100)) / 100;
};

export async function criarMundo(m: Modulos, { percentual = 10, salarioBase = '10000' } = {}) {
  const { db } = m;
  seq += 1;
  const T = `tenant-com751-${sufixo}-${process.pid}-${seq}`;
  const U = `ccom751${sufixo}u${seq}`;
  const email = `vendedor-${sufixo}-${process.pid}-${seq}@t751.mz`;
  const ctx = { tenantId: T, userId: U };
  const run = <R>(f: () => Promise<R>): Promise<R> => m.run(ctx, f);

  await db.tenant.create({ data: { id: T, nome: 'Tenant 751', slug: T, nuit: await nuitUnico(db) } });
  await db.$transaction((tx: any) => m.bootstrapContabilidade(tx, T), { timeout: 60_000 });
  await db.user.create({ data: { id: U, tenantId: T, email, nome: 'Vendedor 751', keycloakSub: `kc-${U}` } });
  const categoria = await db.categoriaProduto.create({ data: { tenantId: T, nome: 'Mercadoria' } });
  const loc: string = (await db.localizacao.create({ data: { tenantId: T, codigo: 'A1', nome: 'Armazém', tipo: 'ARMAZEM', ativa: true } })).id;
  const [artigoA, artigoB]: string[] = await Promise.all(
    ['A', 'B'].map(async (sku) => {
      const p = await db.produto.create({
        data: { tenantId: T, sku, nome: `Artigo ${sku}`, categoriaId: categoria.id, unidadeMedida: 'UN', precoVenda: 1000, precoCompra: 700, margemLucro: 0.3, taxaIva: 0.16 },
      });
      await db.saldoStock.create({ data: { tenantId: T, produtoId: p.id, varianteProdutoId: '', localizacaoId: loc, saldo: 1000, saldoReservado: 0 } });
      return p.id as string;
    }),
  );
  await db.regraComissao.create({
    data: { tenantId: T, nome: 'Regra fixa', tipo: 'FIXA', vendedorId: U, percentualBase: percentual, descricao: 'fixa', prioridade: 1, ativa: true },
  });
  await db.tabelaINSS.create({ data: { tenantId: T, vigenciaInicio: new Date(Date.UTC(2018, 0, 1)), taxaTrabalhador: '0.03', taxaEntidade: '0.04', tetoIncidencia: null } });
  await db.escalaoIRPS.create({
    data: { tenantId: T, vigenciaInicio: new Date(Date.UTC(2018, 0, 1)), ordem: 1, limiteInferior: '0', limiteSuperior: null, taxa: '0.10', parcelaAbater: '0', numeroDependentes: 0 },
  });
  const colaborador = await db.colaborador.create({
    data: {
      tenantId: T, codigo: 'COL-1', nome: 'Vendedor 751', dataNascimento: new Date(Date.UTC(1990, 0, 1)), genero: 'MASCULINO',
      estadoCivil: 'SOLTEIRO', nacionalidade: 'Moçambicana', naturalidadeProvincia: 'Maputo', naturalidadeDistrito: 'KaMpfumo',
      bi: `BI-${T}`, nuit: `N-${T}`, email, telefone: '840000751', enderecoRua: 'Rua', enderecoNumero: '1', enderecoBairro: 'Polana',
      enderecoCidade: 'Maputo', enderecoProvincia: 'Maputo', emergenciaNome: 'Contacto', emergenciaParentesco: 'Irmã',
      emergenciaTelefone: '840000752', dataAdmissao: new Date(Date.UTC(2020, 0, 1)), status: 'ACTIVO', tipoContrato: 'EFECTIVO',
      regimeTrabalho: 'TEMPO_INTEGRAL', salarioBase, nivelAcesso: 'USUARIO',
    },
  });
  const sessao: any = await run(() => m.caixa.abrirSessao({ fundoInicial: 500_000 } as any, ctx));
  const pos = await db.sessaoPOS.create({ data: { tenantId: T, vendedorId: U, sessaoCaixaId: sessao.id, status: 'ABERTA' } });

  const w = {
    T, U, ctx, run, loc, artigoA, artigoB, email,
    colaboradorId: colaborador.id as string,
    sessaoCaixaId: sessao.id as string,
    sessaoPOSId: pos.id as string,

    /** Venda POS de `q` × artigo A a `preco` + IVA. */
    async vender(q: number, preco = 1000, extra: Record<string, unknown> = {}) {
      const input = m.validacoes.CreateVendaSchema.parse({
        origem: 'POS', vendedorId: U, sessaoPOSId: pos.id, sessaoCaixaId: sessao.id, localizacaoOrigemId: loc,
        itens: [{ produtoId: artigoA, nomeProduto: 'Artigo A', quantidade: q, precoUnitario: preco, desconto: 0, taxaIva: 0.16 }],
        pagamentos: [{ tipo: 'DINHEIRO', valor: comIva(q, Math.round(preco * 100)) }],
        ...extra,
      });
      const r = await run(() => m.comercial.vendaService.criar(input, ctx));
      return db.venda.findFirst({ where: { id: r.id } });
    },
    /** Venda aprovada, com a comissão datada do mês indicado. */
    async venderEm(mes: Mes, q: number) {
      const v = await w.vender(q);
      await w.datar(v.id, mes);
      await w.aprovar(v.id);
      return v;
    },
    /** Põe as comissões da venda (e acertos já criados) no dia 10 do mês — só a data, nunca o valor. */
    datar: (vendaId: string, { ano, mes }: Mes) =>
      db.comissao.updateMany({ where: { tenantId: T, vendaId }, data: { createdAt: new Date(Date.UTC(ano, mes - 1, 10, 12)) } }),
    datarAcertos: (vendaId: string, { ano, mes }: Mes) =>
      db.comissao.updateMany({ where: { tenantId: T, vendaId, acertoDeId: { not: null } }, data: { createdAt: new Date(Date.UTC(ano, mes - 1, 12, 12)) } }),

    comissoes: (vendaId: string) =>
      db.comissao.findMany({ where: { tenantId: T, vendaId }, orderBy: [{ acertoDeId: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }, { id: 'asc' }] }),
    original: (vendaId: string) => db.comissao.findFirst({ where: { tenantId: T, vendaId, acertoDeId: null } }),
    acertos: (vendaId: string) => db.comissao.findMany({ where: { tenantId: T, vendaId, acertoDeId: { not: null } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    /** «valor/ESTADO», com `*` nos acertos e `@` nos que estão num recibo. */
    foto: async (vendaId: string): Promise<string[]> =>
      (await w.comissoes(vendaId)).map((c: any) => `${c.acertoDeId ? '*' : ''}${c.valorComissao.toFixed(2)}/${c.status}${c.payrollId ? '@' : ''}`),
    /** Comissão efectiva: original + acertos, sem as canceladas. */
    efectiva: async (vendaId: string): Promise<string> =>
      (await w.comissoes(vendaId))
        .filter((c: any) => c.status !== 'CANCELADA')
        .reduce((a: Prisma.Decimal, c: any) => a.plus(c.valorComissao), new Prisma.Decimal(0))
        .toFixed(2),

    aprovar: async (vendaId: string) => { const { id } = await w.original(vendaId); return run(() => m.comissaoService.aprovar(id, ctx)); },
    marcarPaga: async (vendaId: string) => { const { id } = await w.original(vendaId); return run(() => m.comissaoService.marcarPaga(id, ctx)); },
    cancelarComissao: async (vendaId: string) => { const { id } = await w.original(vendaId); return run(() => m.comissaoService.cancelar(id, 'engano', ctx)); },

    anular: (vendaId: string) => run(() => m.comercial.vendaService.anular(vendaId, { motivo: 'Anulação 751' }, ctx)),

    /** Devolução APROVADA de `q` unidades (com factura, se a venda a tiver). */
    async devolucaoAprovada(v: any, q: number, preco = 1000): Promise<string> {
      const cliente = await db.cliente.findFirst({ where: { tenantId: T } });
      const input = m.validacoes.CreateDevolucaoSchema.parse({
        clienteId: cliente.id, vendaId: v.id, motivo: 'DEFEITO', reembolso: false,
        itens: [{ produtoId: artigoA, nomeProduto: 'Artigo A', quantidade: q, valorUnitario: preco, taxaIva: 0.16 }],
      });
      const d = await run(() => m.comercial.devolucaoService.criar(input, ctx));
      await run(() => m.comercial.devolucaoService.aprovar(d.id, ctx));
      return d.id;
    },
    processarDevolucao: (id: string) => run(() => m.comercial.devolucaoService.processar(id, ctx, { localizacaoId: loc })),
    devolver: async (v: any, q: number, preco = 1000) => w.processarDevolucao(await w.devolucaoAprovada(v, q, preco)),

    /** Nota de crédito manual em Facturação, de `q` unidades a 1000,00 + IVA. */
    notaCredito: (v: any, q: number) =>
      run(() =>
        m.faturacao.emitirNotaCredito(
          {
            faturaOriginalId: v.faturaId, motivo: 'NC manual 751', moeda: 'MZN', dataEmissao: new Date(),
            linhas: [{
              produtoId: artigoA, descricao: 'Artigo A', quantidade: q, precoUnitario: 1000, desconto: 0, taxaIva: 0.16, ordemLinha: 1,
              subtotal: (q * 1000).toFixed(2), ivaItem: (q * 160).toFixed(2), total: (q * 1160).toFixed(2),
            }],
          } as any,
          ctx,
        ),
      ),
    cancelarNotaCredito: (id: string) => run(() => m.faturacao.cancelarNotaCredito(id, 'Engano 751', ctx)),

    /** Troca a devolução por 1 × artigo B a `preco` + IVA. */
    trocar: (devolucaoId: string, preco: number, pagamentos: unknown[] = []) =>
      run(() =>
        m.comercial.trocaService.criar(
          m.validacoes.CreateTrocaSchema.parse({
            devolucaoId, localizacaoId: loc, sessaoCaixaId: sessao.id, pagamentos,
            novoItem: { produtoId: artigoB, nomeProduto: 'Artigo B', quantidade: 1, precoUnitario: preco, desconto: 0, taxaIva: 0.16 },
          }),
          ctx,
        ),
      ),

    /** Calcula (ou recalcula) a folha do mês; devolve o id. */
    calcularFolha: async (mes: Mes): Promise<string> => (await run(() => m.PayrollService.processarFolhaMes(mes, ctx))).folhaId,
    processarFolha: (folhaId: string) => run(() => m.PayrollService.marcarProcessada(folhaId, ctx)),
    pagarFolha: (folhaId: string, dataPagamento = new Date()) =>
      run(() =>
        m.PayrollService.marcarPaga({ folhaId, formaPagamento: 'NUMERARIO', dataPagamento } as any, { ...ctx, permissions: new Set(['caixa:operar']) }),
      ),
    cancelarFolha: (folhaId: string) => run(() => m.PayrollService.cancelar(folhaId, 'Engano 751', ctx)),
    /** Calcula e processa; devolve o id. */
    async fecharFolha(mes: Mes): Promise<string> {
      const id = await w.calcularFolha(mes);
      await w.processarFolha(id);
      return id;
    },
    recibo: (folhaId: string) => db.payroll.findFirst({ where: { tenantId: T, folhaId, colaboradorId: colaborador.id } }),
    comissoesDoRecibo: async (folhaId: string): Promise<string> => (await w.recibo(folhaId)).proventoComissoes.toFixed(2),
  };
  return w;
}
export type Mundo = Awaited<ReturnType<typeof criarMundo>>;

/** Código da recusa (`BusinessRuleError.code`), a mensagem de outro erro, ou `SEM_ERRO`. */
export async function recusa(f: () => Promise<unknown>): Promise<string> {
  try {
    await f();
    return 'SEM_ERRO';
  } catch (e: any) {
    return e.code ?? e.message;
  }
}
