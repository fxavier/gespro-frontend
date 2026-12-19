/**
 * Oráculo ADR-0057 (#334) — venda POS com integração contabilística diferida, por sessão POS.
 *
 * Testes do ADR («Testes que provam a decisão»): 2 (equivalência), 3 (documento imediato),
 * 4 (impedimentos), 5 (fronteira de período), 7 (snapshot do modo), 8 (partidas congeladas), e a
 * recusa do estorno manual do lançamento de integração (§3). O teste 6 (trancas) vive em
 * `pos-integracao-diferida-trancas-334.test.ts`; o 1 (property) em
 * `src/server/services/financas/__tests__/integracao-pos.property.test.ts`.
 *
 * Contrato exercitado (pelos caminhos de produção):
 *   - `integracao-pos.ts`: `definirIntegracaoVendasPOS({ modo }, ctx)`, `obterIntegracaoVendasPOS(ctx)`,
 *     `ORIGEM_INTEGRACAO_SESSAO_POS = 'SessaoPOS'`;
 *   - `sessaoPOSService.abrir` grava `SessaoPOS.integracao` a partir da configuração (imutável);
 *   - `vendaService.criar` numa sessão `POR_SESSAO`: documento como hoje, `Fatura.lancamentoId` NULL e
 *     `PartidaVendaPOSDiferida` (Σ D = Σ C = total); nenhum `Lancamento` com origem na factura;
 *   - fecho da sessão POS (`sessaoPOSService.fechar`, `caixa.fecharSessao`, `caixa.cancelarSessao`, órfã
 *     fechada em `sessaoPOSService.abrir`) → um `Lancamento` por período (diário VENDAS, origem VENDA,
 *     `documentoOrigemTipo 'SessaoPOS'`, `documentoOrigemId` = sessão, LANCADO, data = `dataEmissao` do
 *     último documento do período), `Fatura.lancamentoId` de cada documento = esse lançamento, uma linha
 *     `IntegracaoSessaoPOS` por (sessão, período);
 *   - NC, liquidação, devolução: imediatas; a devolução pelos meios originais lê `PartidaVendaPOSDiferida`;
 *   - `fecharPeriodo` → `VENDAS_POS_POR_INTEGRAR` (+ `sessoesPOSPorIntegrar`), `apurarIva` → idem;
 *     `DOCUMENTO_SEM_LANCAMENTO` só para documentos sem lançamento E sem partidas diferidas;
 *   - `estornarLancamento` do agregado → `LANCAMENTO_DE_INTEGRACAO_POS`.
 *
 * Todos os valores esperados são feitos à mão nos comentários/constantes; nada é lido do código para
 * fixar uma expectativa. Todas as linhas a 16% (uma linha a 0% faz o apuramento recusar com
 * PRORATA_NAO_SUPORTADO, #208).
 *
 * Catálogo de cada mundo: família A → conta 712 (`definirContaVendasCategoria`), família B → 711 (omissão).
 *   PA (família A) 1000 + 16% = 1160 · PB (família B) 500 + 16% = 580.
 *   CARTAO e MPESA sem configuração → 121; DINHEIRO → 111; CREDITO → 411.
 *
 * Escrito pelo verificador ANTES da implementação. NUNCA `vitest -u`; um agente de implementação que
 * altere este ficheiro é BLOCKER.
 *
 * Requer: Docker em execução + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

const dec = (v: unknown) => new Prisma.Decimal(String(v));
const ZERO = new Prisma.Decimal(0);
const f2 = (v: unknown) => dec(v).toFixed(2);

type Ctx = { tenantId: string; userId: string };
type Modo = 'IMEDIATA' | 'POR_SESSAO';
type Mundo = {
  tenantId: string;
  rotulo: string;
  /** codigo PGC → id */
  conta: Record<string, string>;
  /** id → codigo PGC */
  codigoDe: Map<string, string>;
  categoriaA: string;
  categoriaB: string;
  produtoA: string;
  produtoB: string;
  localizacaoId: string;
  clienteId: string;
  admin: Ctx;
};
type Operador = { ctx: Ctx; sessaoCaixaId: string; sessaoPOSId: string };
type PartidaCod = { codigo: string; tipo: string; valor: Prisma.Decimal };

describe.skipIf(skip)('ADR-0057 — integração contabilística diferida da venda POS (#334) — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let comercial: typeof import('@/server/services/comercial');
  let validacoes: typeof import('@/lib/validations/vendas');
  let caixa: typeof import('@/server/services/financas/caixa.service');
  let contab: typeof import('@/server/services/financas/contabilidade.service');
  let apuramento: typeof import('@/server/services/financas/apuramento-iva.service');
  let contaVendas: any;
  let mp: any;
  let integridade: any;
  let bootstrapContabilidade: any;

  const sufixo = Date.now();
  let seqTenant = 0;
  let seqUser = 0;

  /**
   * O módulo novo é importado à medida: enquanto não existir, só os casos que o usam falham (o resto
   * do harness — o mundo IMEDIATA — continua a correr e a provar-se).
   */
  const integracaoPOS = (): Promise<any> => import('@/server/services/financas/integracao-pos');

  // ── utilidades ─────────────────────────────────────────────────────────────
  async function capturarErro(fn: () => Promise<unknown>): Promise<any> {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    return undefined;
  }

  const noCtx = <T>(ctx: Ctx, fn: () => Promise<T>) => runCtx(ctx, fn);

  async function criarMundo(rotulo: string): Promise<Mundo> {
    seqTenant += 1;
    const tenantId = `tenant-pos334-${rotulo}-${sufixo}-${seqTenant}`;
    // createdAt do relógio real: o teste 5 falseia o Date e um tenant «de Junho» parte o #42 e o tenant-isolation.
    await db.tenant.create({
      data: { id: tenantId, nome: `Tenant #334 ${rotulo}`, createdAt: new Date(vi.getRealSystemTime()), slug: `pos334-${rotulo}-${sufixo}-${seqTenant}`, nuit: await nuitUnico(db) },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, tenantId), { timeout: 60_000 });

    const conta: Record<string, string> = {};
    const codigoDe = new Map<string, string>();
    for (const c of await db.contaPGC.findMany({ where: { tenantId }, select: { id: true, codigo: true } })) {
      conta[c.codigo] = c.id;
      codigoDe.set(c.id, c.codigo);
    }
    for (const codigo of ['111', '121', '122', '411', '711', '712', '44331']) {
      expect(conta[codigo], `conta ${codigo} no plano do bootstrap`).toBeTruthy();
    }

    const admin = await novoUtilizador(tenantId);

    const categoriaA = (await db.categoriaProduto.create({ data: { tenantId, nome: 'Família A (712)' } })).id;
    const categoriaB = (await db.categoriaProduto.create({ data: { tenantId, nome: 'Família B (711)' } })).id;
    const produto = (sku: string, categoriaId: string, preco: number) =>
      db.produto.create({
        data: {
          tenantId, sku: `${sku}-${sufixo}-${seqTenant}`, nome: sku, categoriaId, unidadeMedida: 'UN',
          precoVenda: preco, precoCompra: preco / 2, margemLucro: 0.5, taxaIva: 0.16,
        },
      });
    const produtoA = (await produto('PA', categoriaA, 1000)).id;
    const produtoB = (await produto('PB', categoriaB, 500)).id;
    const localizacaoId = (
      await db.localizacao.create({
        data: { tenantId, codigo: `ARM-334-${sufixo}-${seqTenant}`, nome: 'Armazém', tipo: 'ARMAZEM', ativa: true },
      })
    ).id;
    for (const produtoId of [produtoA, produtoB]) {
      await db.saldoStock.create({ data: { tenantId, produtoId, varianteProdutoId: '', localizacaoId, saldo: 10_000, saldoReservado: 0 } });
    }
    const clienteId = (
      await db.cliente.create({
        data: {
          tenantId, nome: 'Cliente a Crédito #334', tipo: 'JURIDICA', nuit: '400000334',
          email: `cliente-334-${sufixo}-${seqTenant}@test.mz`, telefone: '840000334', codigo: `CLI-334-${sufixo}-${seqTenant}`,
          diasPagamento: 30, limiteCreditoMT: 1_000_000,
        },
      })
    ).id;

    // Família A → 712 pelo escritor de produção (#333).
    await noCtx(admin, () => contaVendas.definirContaVendasCategoria({ categoriaProdutoId: categoriaA, contaId: conta['712'] }, admin));

    return { tenantId, rotulo, conta, codigoDe, categoriaA, categoriaB, produtoA, produtoB, localizacaoId, clienteId, admin };
  }

  async function novoUtilizador(tenantId: string): Promise<Ctx> {
    seqUser += 1;
    // Os schemas de vendas exigem cuid em vendedorId: forma `c` + alfanuméricos.
    const userId = `cpos334${sufixo}u${seqUser}`;
    await db.user.create({
      data: { id: userId, tenantId, email: `pos334-${sufixo}-${seqUser}@test.mz`, nome: `Vendedor ${seqUser}`, keycloakSub: `kc-pos334-${sufixo}-${seqUser}` },
    });
    return { tenantId, userId };
  }

  async function abrirCaixa(ctx: Ctx): Promise<string> {
    const sc: any = await noCtx(ctx, () => caixa.abrirSessao({ fundoInicial: 1000 } as any, ctx));
    return sc.id;
  }

  async function abrirSessaoPOS(ctx: Ctx, sessaoCaixaId: string): Promise<string> {
    const s: any = await noCtx(ctx, () => comercial.sessaoPOSService.abrir({ sessaoCaixaId }, ctx));
    return s.id;
  }

  /** Utilizador novo, caixa aberta e sessão POS aberta pelo serviço de produção. */
  async function novoOperador(m: Mundo): Promise<Operador> {
    const ctx = await novoUtilizador(m.tenantId);
    const sessaoCaixaId = await abrirCaixa(ctx);
    const sessaoPOSId = await abrirSessaoPOS(ctx, sessaoCaixaId);
    return { ctx, sessaoCaixaId, sessaoPOSId };
  }

  async function definirModo(m: Mundo, modo: Modo) {
    const ip = await integracaoPOS();
    return noCtx(m.admin, () => ip.definirIntegracaoVendasPOS({ modo }, m.admin));
  }

  const linhaA = (m: Mundo, quantidade = 1) => ({
    produtoId: m.produtoA, nomeProduto: 'PA', quantidade, precoUnitario: 1000, desconto: 0, taxaIva: 0.16,
  });
  const linhaB = (m: Mundo, quantidade = 1) => ({
    produtoId: m.produtoB, nomeProduto: 'PB', quantidade, precoUnitario: 500, desconto: 0, taxaIva: 0.16,
  });

  async function vender(m: Mundo, op: Operador, itens: unknown[], pagamentos: unknown[], extra: Record<string, unknown> = {}) {
    const input = validacoes.CreateVendaSchema.parse({
      origem: 'POS',
      vendedorId: op.ctx.userId,
      sessaoPOSId: op.sessaoPOSId,
      sessaoCaixaId: op.sessaoCaixaId,
      localizacaoOrigemId: m.localizacaoId,
      itens,
      pagamentos,
      ...extra,
    });
    const row: any = await noCtx(op.ctx, () => comercial.vendaService.criar(input, op.ctx));
    const venda = await db.venda.findFirst({ where: { id: row.id, tenantId: m.tenantId } });
    expect(venda?.faturaId, `[${m.rotulo}] venda ${venda?.numero} com documento`).toBeTruthy();
    const fatura = await db.fatura.findFirst({ where: { id: venda.faturaId, tenantId: m.tenantId } });
    return { venda, fatura };
  }

  const anular = (op: { ctx: Ctx }, vendaId: string, motivo = 'Anulação #334') =>
    noCtx(op.ctx, () => (comercial.vendaService as any).anular(vendaId, { motivo }, op.ctx));

  async function partidasDe(m: Mundo, lancamentoId: string): Promise<PartidaCod[]> {
    const ps = await db.partidaLancamento.findMany({ where: { lancamentoId, tenantId: m.tenantId } });
    return ps.map((p: any) => ({ codigo: m.codigoDe.get(p.contaId)!, tipo: p.tipo, valor: dec(p.valor) }));
  }

  async function partidasDiferidasDe(m: Mundo, faturaId: string): Promise<PartidaCod[]> {
    const ps = await db.partidaVendaPOSDiferida.findMany({ where: { faturaId, tenantId: m.tenantId } });
    return ps.map((p: any) => ({ codigo: m.codigoDe.get(p.contaId)!, tipo: p.tipo, valor: dec(p.valor) }));
  }

  /** Σ por (conta, tipo), «codigo|tipo» → valor com 2 casas; ordenado. */
  function porContaTipo(ps: PartidaCod[]): Record<string, string> {
    const m = new Map<string, Prisma.Decimal>();
    for (const p of ps) m.set(`${p.codigo}|${p.tipo}`, (m.get(`${p.codigo}|${p.tipo}`) ?? ZERO).plus(p.valor));
    return Object.fromEntries([...m].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, v.toFixed(2)]));
  }

  const somar = (ps: PartidaCod[], tipo: string) => ps.filter((p) => p.tipo === tipo).reduce((a, p) => a.plus(p.valor), ZERO);

  async function periodoCorrente(m: Mundo) {
    await db.$transaction((tx: any) => contab.resolverPeriodo(tx, new Date(), m.tenantId), { timeout: 60_000 });
    const p = await db.periodoContabil.findFirst({ where: { tenantId: m.tenantId, codigo: contab.periodoFiscalDe(new Date()) } });
    expect(p, `[${m.rotulo}] período corrente`).not.toBeNull();
    return p;
  }

  /** Balancete de verificação do período: codigo → { movD, movC } (só linhas com movimento). */
  async function balancete(m: Mundo, periodo: any) {
    const bv: any = await noCtx(m.admin, () =>
      contab.gerarBalanceteVerificacao(
        { exercicioId: periodo.exercicioId, periodoInicial: periodo.ordem, periodoFinal: periodo.ordem, incluir13: false } as any,
        m.admin,
      ),
    );
    const mapa: Record<string, { movD: string; movC: string }> = {};
    for (const l of bv.linhas) {
      if (!l.conta) continue;
      if (dec(l.movD).isZero() && dec(l.movC).isZero()) continue;
      mapa[l.conta.codigo] = { movD: f2(l.movD), movC: f2(l.movC) };
    }
    return { bv, mapa };
  }

  async function lancamentosDeIntegracao(m: Mundo, sessaoPOSId: string) {
    return db.lancamento.findMany({
      where: { tenantId: m.tenantId, documentoOrigemTipo: 'SessaoPOS', documentoOrigemId: sessaoPOSId },
      include: { diario: { select: { tipo: true } }, periodo: { select: { codigo: true } } },
      orderBy: { data: 'asc' },
    });
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    comercial = await import('@/server/services/comercial');
    validacoes = await import('@/lib/validations/vendas');
    caixa = await import('@/server/services/financas/caixa.service');
    contab = await import('@/server/services/financas/contabilidade.service');
    apuramento = await import('@/server/services/financas/apuramento-iva.service');
    contaVendas = await import('@/server/services/financas/conta-vendas.service');
    mp = await import('@/server/services/financas/meio-pagamento.service');
    integridade = await import('@/server/services/financas/integridade-fiscal.service');
    ({ bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap'));
  }, 120_000);

  // ===========================================================================
  // Teste 2 (equivalência) + teste 3 (documento imediato)
  // ===========================================================================
  //
  // Sequência, igual nos dois tenants (um operador; sessão POS aberta por `sessaoPOSService.abrir`):
  //   V1 dinheiro       1×PA + 1×PB   subtotal 1500 (712 1000 · 711 500) IVA 240 total 1740  DINHEIRO 1740
  //   V2 cartão         1×PA          subtotal 1000 (712)               IVA 160 total 1160  CARTAO 1160
  //   V3 mista          2×PB          subtotal 1000 (711)               IVA 160 total 1160  DINHEIRO 300 + MPESA 860
  //   V4 crédito        1×PA          subtotal 1000 (712)               IVA 160 total 1160  CREDITO 1160 (cliente)
  //   V5 dinheiro       1×PB          subtotal  500 (711)               IVA  80 total  580  → anulada ANTES do fecho
  //   V6 dinheiro       1×PA          subtotal 1000 (712)               IVA 160 total 1160  → anulada DEPOIS do fecho
  //   V7 dinheiro       2×PB          subtotal 1000 (711)               IVA 160 total 1160  → devolução back-office 1×PB
  //                                                                                           com reembolso (antes do fecho)
  //   fecho: caixa.fecharSessao (fecha a sessão POS com ele); depois abre-se um caixa novo para anular V6.
  //
  // Lançamentos (modo imediato; o diferido tem de dar o MESMO movimento por conta no período):
  //   emissões:     D111 1740+300+580+1160+1160 = 4940 · D121 1160+860 = 2020 · D411 1160
  //                 C712 1000+1000+1000+1000 = 4000 · C711 500+1000+500+1000 = 3000 · C44331 240+160+160+160+80+160+160 = 1120
  //   NC V5:        D711 500 · D44331 80 · C411 580      liquidação (meios originais): D411 580 / C111 580
  //   NC V6:        D712 1000 · D44331 160 · C411 1160   liquidação (meios originais): D411 1160 / C111 1160
  //   NC dev. V7:   D711 500 · D44331 80 · C411 580      reembolso numerário:          D411 580 / C111 580
  //
  //   Balancete do período (movD / movC):
  //     111    4940 / 580+1160+580 = 2320
  //     121    2020 / 0
  //     411    1160+580+1160+580 = 3480 / 580+1160+580 = 2320
  //     711    500+500 = 1000 / 3000
  //     712    1000 / 4000
  //     44331  80+160+80 = 320 / 1120
  //     Σ D = 4940+2020+3480+1000+1000+320 = 12760 = Σ C = 2320+2320+3000+4000+1120
  //
  //   Apuramento do IVA: liquidado = 1120 − 320 = 800; base 16% = facturas 1500+1000+1000+1000+500+1000+1000 = 7000
  //   − NC 500+1000+500 = 2000 → 5000 (16% × 5000 = 800, sem divergência).
  //
  //   Agregado do tenant diferido (V1..V7, anuladas incluídas): Σ totais = 1740+1160+1160+1160+580+1160+1160 = 8120
  //     D111 4940 · D121 2020 · D411 1160 (Σ D 8120) · C711 3000 · C712 4000 · C44331 1120 (Σ C 8120).

  const ESPERADO_BALANCETE: Record<string, { movD: string; movC: string }> = {
    '111': { movD: '4940.00', movC: '2320.00' },
    '121': { movD: '2020.00', movC: '0.00' },
    '411': { movD: '3480.00', movC: '2320.00' },
    '711': { movD: '1000.00', movC: '3000.00' },
    '712': { movD: '1000.00', movC: '4000.00' },
    '44331': { movD: '320.00', movC: '1120.00' },
  };
  const ESPERADO_AGREGADO: Record<string, string> = {
    '111|DEBITO': '4940.00',
    '121|DEBITO': '2020.00',
    '411|DEBITO': '1160.00',
    '44331|CREDITO': '1120.00',
    '711|CREDITO': '3000.00',
    '712|CREDITO': '4000.00',
  };
  const TOTAIS_V = { V1: '1740.00', V2: '1160.00', V3: '1160.00', V4: '1160.00', V5: '580.00', V6: '1160.00', V7: '1160.00' } as const;
  type NomeV = keyof typeof TOTAIS_V;

  describe('teste 2 — equivalência IMEDIATA × POR_SESSAO, e teste 3 — documento imediato', () => {
    type Estado = { m: Mundo; op: Operador; v: Record<NomeV, { venda: any; fatura: any }>; periodo: any };
    const est: Partial<Record<Modo, Estado>> = {};

    beforeAll(async () => {
      for (const modo of ['IMEDIATA', 'POR_SESSAO'] as const) {
        est[modo] = { m: await criarMundo(modo === 'IMEDIATA' ? 'imed' : 'dif') } as Estado;
      }
    }, 240_000);

    /** Vendas V1..V7, anulação de V5 e devolução de 1×PB de V7 — tudo antes do fecho. */
    async function fase1(e: Estado) {
      const { m, op } = e;
      const v = {} as Estado['v'];
      v.V1 = await vender(m, op, [linhaA(m), linhaB(m)], [{ tipo: 'DINHEIRO', valor: 1740 }]);
      v.V2 = await vender(m, op, [linhaA(m)], [{ tipo: 'CARTAO', valor: 1160, referencia: 'TPA-1' }]);
      v.V3 = await vender(m, op, [linhaB(m, 2)], [
        { tipo: 'DINHEIRO', valor: 300 },
        { tipo: 'MPESA', valor: 860, referencia: 'MP-1' },
      ]);
      v.V4 = await vender(m, op, [linhaA(m)], [{ tipo: 'CREDITO', valor: 1160 }], { clienteId: m.clienteId });
      v.V5 = await vender(m, op, [linhaB(m)], [{ tipo: 'DINHEIRO', valor: 580 }]);
      v.V6 = await vender(m, op, [linhaA(m)], [{ tipo: 'DINHEIRO', valor: 1160 }]);
      v.V7 = await vender(m, op, [linhaB(m, 2)], [{ tipo: 'DINHEIRO', valor: 1160 }]);
      for (const [nome, total] of Object.entries(TOTAIS_V)) {
        expect(f2(v[nome as NomeV].fatura.total), `[${m.rotulo}] total de ${nome}`).toBe(total);
      }
      e.v = v;

      // V5 anulada antes do fecho (caixa da venda ainda aberto).
      await anular(op, v.V5.venda.id, 'Anulada antes do fecho');
      // Devolução back-office de 1×PB de V7, com reembolso em dinheiro no caixa aberto.
      const dev: any = await noCtx(op.ctx, () =>
        comercial.devolucaoService.criar(
          validacoes.CreateDevolucaoSchema.parse({
            clienteId: v.V7.fatura.clienteId,
            vendaId: v.V7.venda.id,
            faturaId: v.V7.fatura.id,
            motivo: 'DEFEITO',
            reembolso: true,
            itens: [{ produtoId: m.produtoB, nomeProduto: 'PB', quantidade: 1, valorUnitario: 500, taxaIva: 0.16 }],
          }),
          op.ctx,
        ),
      );
      await noCtx(op.ctx, () => comercial.devolucaoService.aprovar(dev.id, op.ctx));
      await noCtx(op.ctx, () =>
        comercial.devolucaoService.processar(dev.id, op.ctx, { localizacaoId: m.localizacaoId, sessaoCaixaId: op.sessaoCaixaId }),
      );
      expect((await db.devolucao.findFirst({ where: { id: dev.id } })).status).toBe('PROCESSADA');
    }

    /** Fecho do caixa (fecha a sessão POS com ele), caixa novo, anulação de V6. */
    async function fase2(e: Estado) {
      const { op } = e;
      await noCtx(op.ctx, () => caixa.fecharSessao({ sessaoCaixaId: op.sessaoCaixaId, fundoFinal: 0 } as any, op.ctx));
      const pos = await db.sessaoPOS.findFirst({ where: { id: op.sessaoPOSId } });
      expect(pos.status, 'a sessão POS fecha com o caixa (#270)').toBe('FECHADA');
    }

    async function fase3(e: Estado) {
      const { op } = e;
      await abrirCaixa(op.ctx); // quem anula devolve o dinheiro do seu caixa aberto (#327)
      await anular(op, e.v.V6.venda.id, 'Anulada depois do fecho');
      expect((await db.venda.findFirst({ where: { id: e.v.V6.venda.id } })).status).toBe('CANCELADA');
    }

    it('IMEDIATA (controlo do harness): sequência completa; cada documento com o seu lançamento; nenhum lançamento de integração', async () => {
      const e = est.IMEDIATA!;
      e.op = await novoOperador(e.m);
      await fase1(e);
      await fase2(e);
      await fase3(e);
      e.periodo = await periodoCorrente(e.m);
      for (const [nome, { fatura }] of Object.entries(e.v)) {
        const f = await db.fatura.findFirst({ where: { id: fatura.id } });
        expect(f.lancamentoId, `[imediata] ${nome} com lançamento próprio`).toBeTruthy();
        const l = await db.lancamento.findFirst({ where: { id: f.lancamentoId } });
        expect(l.documentoOrigemId, `[imediata] lançamento de ${nome} é o da factura`).toBe(f.id);
      }
      expect(await lancamentosDeIntegracao(e.m, e.op.sessaoPOSId)).toHaveLength(0);
    });

    it('POR_SESSAO: a sessão aberta por sessaoPOSService.abrir depois de definirIntegracaoVendasPOS fica POR_SESSAO', async () => {
      const e = est.POR_SESSAO!;
      await definirModo(e.m, 'POR_SESSAO');
      e.op = await novoOperador(e.m);
      const pos = await db.sessaoPOS.findFirst({ where: { id: e.op.sessaoPOSId } });
      expect(pos.integracao, 'SessaoPOS.integracao gravado na abertura').toBe('POR_SESSAO');
    });

    it('teste 3 — antes do fecho: cada venda tem documento numerado e selado, integridade sem divergências, lancamentoId NULL e partidas diferidas a somar o total', async () => {
      const e = est.POR_SESSAO!;
      expect(e.op, 'pré-condição: sessão POR_SESSAO aberta').toBeDefined();
      await fase1(e);

      for (const [nome, { fatura }] of Object.entries(e.v)) {
        const f = await db.fatura.findFirst({ where: { id: fatura.id } });
        expect(f.numero, `${nome}: número`).toBeTruthy();
        expect(f.hashValidacao, `${nome}: hash do #571`).toBeTruthy();
        expect(f.lancamentoId, `${nome}: o lançamento adia-se para o fecho da sessão`).toBeNull();
        expect(
          await db.lancamento.count({ where: { tenantId: e.m.tenantId, documentoOrigemId: f.id } }),
          `${nome}: nenhum lançamento com origem na factura`,
        ).toBe(0);
        const ps = await partidasDiferidasDe(e.m, f.id);
        expect(ps.length, `${nome}: partidas diferidas gravadas`).toBeGreaterThan(0);
        expect(f2(somar(ps, 'DEBITO')), `${nome}: Σ D diferidas = total`).toBe(TOTAIS_V[nome as NomeV]);
        expect(f2(somar(ps, 'CREDITO')), `${nome}: Σ C diferidas = total`).toBe(TOTAIS_V[nome as NomeV]);
        const linhas = await db.partidaVendaPOSDiferida.findMany({ where: { faturaId: f.id } });
        expect(linhas.every((l: any) => l.sessaoPOSId === e.op.sessaoPOSId && l.tenantId === e.m.tenantId), `${nome}: sessão e tenant`).toBe(true);
      }

      // As partidas são as de construirLancamentoVendaPOS, contas resolvidas no acto (contas à mão).
      expect(porContaTipo(await partidasDiferidasDe(e.m, e.v.V1.fatura.id)), 'V1').toEqual({
        '111|DEBITO': '1740.00', '44331|CREDITO': '240.00', '711|CREDITO': '500.00', '712|CREDITO': '1000.00',
      });
      expect(porContaTipo(await partidasDiferidasDe(e.m, e.v.V3.fatura.id)), 'V3 (mista)').toEqual({
        '111|DEBITO': '300.00', '121|DEBITO': '860.00', '44331|CREDITO': '160.00', '711|CREDITO': '1000.00',
      });
      expect(porContaTipo(await partidasDiferidasDe(e.m, e.v.V4.fatura.id)), 'V4 (crédito)').toEqual({
        '411|DEBITO': '1160.00', '44331|CREDITO': '160.00', '712|CREDITO': '1000.00',
      });

      // Verificador de integridade (ADR-0054 §3) não sabe que o modo existe.
      const rel = await integridade.verificarIntegridadeFiscal(e.m.tenantId);
      expect(rel.divergencias, 'integridade fiscal sem divergências').toEqual([]);
      expect(rel.semHash, 'nenhum documento sem hash').toBe(0);

      // V5 anulada antes do fecho: NC e liquidação imediatas; a liquidação devolve pelos meios
      // ORIGINAIS lidos das partidas congeladas (D111 580) — não há lançamento da factura para ler.
      const ncV5 = await db.notaCredito.findFirst({ where: { tenantId: e.m.tenantId, faturaOriginalId: e.v.V5.fatura.id } });
      expect(ncV5?.lancamentoId, 'NC de V5 lançada no acto').toBeTruthy();
      expect(ncV5.lancamentoLiquidacaoId, 'liquidação de V5 lançada no acto').toBeTruthy();
      expect(porContaTipo(await partidasDe(e.m, ncV5.lancamentoLiquidacaoId)), 'liquidação de V5 pelos meios originais').toEqual({
        '111|CREDITO': '580.00', '411|DEBITO': '580.00',
      });
      expect((await db.fatura.findFirst({ where: { id: e.v.V5.fatura.id } })).lancamentoId, 'V5 continua à espera do fecho').toBeNull();
    });

    it('fecho do caixa integra a sessão: um lançamento agregado (VENDAS, origem VENDA, SessaoPOS, LANCADO, data do último documento), todas as facturas ligadas, uma IntegracaoSessaoPOS', async () => {
      const e = est.POR_SESSAO!;
      expect(e.v, 'pré-condição: vendas feitas').toBeDefined();
      await fase2(e);

      const lancs = await lancamentosDeIntegracao(e.m, e.op.sessaoPOSId);
      expect(lancs, 'um lançamento de integração (um período)').toHaveLength(1);
      const agg = lancs[0];
      expect(agg.status).toBe('LANCADO');
      expect(agg.origem).toBe('VENDA');
      expect(agg.diario.tipo).toBe('VENDAS');
      expect(agg.documentoOrigemTipo).toBe('SessaoPOS');
      expect(agg.documentoOrigemId).toBe(e.op.sessaoPOSId);
      const ultima = await db.fatura.findFirst({ where: { id: e.v.V7.fatura.id } });
      expect(new Date(agg.data).getTime(), 'data = dataEmissao do último documento (V7)').toBe(new Date(ultima.dataEmissao).getTime());
      expect(f2(agg.valorTotal)).toBe('8120.00');
      expect(porContaTipo(await partidasDe(e.m, agg.id)), 'partidas do agregado (contas à mão)').toEqual(ESPERADO_AGREGADO);

      for (const [nome, { fatura }] of Object.entries(e.v)) {
        const f = await db.fatura.findFirst({ where: { id: fatura.id } });
        expect(f.lancamentoId, `${nome} (anuladas incluídas) ligada ao agregado`).toBe(agg.id);
      }

      const integ = await db.integracaoSessaoPOS.findMany({ where: { tenantId: e.m.tenantId, sessaoPOSId: e.op.sessaoPOSId } });
      expect(integ).toHaveLength(1);
      expect(integ[0].lancamentoId).toBe(agg.id);
      expect(integ[0].periodoId).toBe(agg.periodoId);
      expect(integ[0].numeroDocumentos).toBe(7);
      expect(f2(integ[0].total)).toBe('8120.00');
    });

    it('V6 anulada DEPOIS do fecho: a liquidação devolve pelos meios originais da V6 (C111 1160), não pelos da sessão inteira', async () => {
      const e = est.POR_SESSAO!;
      expect(e.v, 'pré-condição: vendas feitas').toBeDefined();
      await fase3(e);
      const nc = await db.notaCredito.findFirst({ where: { tenantId: e.m.tenantId, faturaOriginalId: e.v.V6.fatura.id } });
      expect(nc?.lancamentoId, 'NC de V6 lançada').toBeTruthy();
      expect(porContaTipo(await partidasDe(e.m, nc.lancamentoId)), 'NC de V6 (D 712 pela conta da linha, #917)').toEqual({
        '411|CREDITO': '1160.00', '44331|DEBITO': '160.00', '712|DEBITO': '1000.00',
      });
      expect(porContaTipo(await partidasDe(e.m, nc.lancamentoLiquidacaoId)), 'liquidação de V6').toEqual({
        '111|CREDITO': '1160.00', '411|DEBITO': '1160.00',
      });
    });

    it('teste 2 — balancete de verificação do período igual conta a conta ao cêntimo nos dois modos (e igual às contas à mão)', async () => {
      const i = est.IMEDIATA!;
      const d = est.POR_SESSAO!;
      expect(i.periodo, 'pré-condição: sequência IMEDIATA feita').toBeDefined();
      d.periodo = await periodoCorrente(d.m);

      const bi = await balancete(i.m, i.periodo);
      const bd = await balancete(d.m, d.periodo);
      expect(bi.mapa, 'IMEDIATA = contas à mão').toEqual(ESPERADO_BALANCETE);
      expect(bd.mapa, 'POR_SESSAO = IMEDIATA, conta a conta').toEqual(bi.mapa);
      expect(bd.bv.equilibrio).toEqual({ movimento: true, acumulado: true, saldo: true });
      expect(f2(bd.bv.totais.movD)).toBe('12760.00');
      expect(f2(bd.bv.totais.movC)).toBe('12760.00');
    });

    it('teste 2 — apuramento do IVA dá a mesma base e o mesmo imposto nos dois modos (800 sobre 5000)', async () => {
      const resultados: Record<string, { liquidado: string; base: string | null; imposto: string; divergencia: unknown }> = {};
      for (const modo of ['IMEDIATA', 'POR_SESSAO'] as const) {
        const e = est[modo]!;
        expect(e.periodo, `pré-condição: período de ${modo}`).toBeDefined();
        let ap: any;
        const erro = await capturarErro(async () => {
          ap = await noCtx(e.m.admin, () => apuramento.apurarIva({ periodoId: e.periodo.id }, e.m.admin));
        });
        expect(erro, `[${modo}] apurarIva recusou: ${erro?.code ?? ''} ${erro?.message ?? ''}`).toBeUndefined();
        const l = ap.linhas.find((x: any) => x.contaCodigo === '44331');
        expect(l, `[${modo}] linha 44331 no apuramento`).toBeDefined();
        resultados[modo] = {
          liquidado: f2(ap.totalIvaLiquidado),
          base: l.baseImponivel === null ? null : f2(l.baseImponivel),
          imposto: f2(l.valorImposto),
          divergencia: l.divergenciaBase,
        };
        if (modo === 'IMEDIATA') {
          expect(resultados.IMEDIATA, 'IMEDIATA = contas à mão').toEqual({ liquidado: '800.00', base: '5000.00', imposto: '800.00', divergencia: null });
        }
      }
      expect(resultados.POR_SESSAO, 'POR_SESSAO = IMEDIATA').toEqual(resultados.IMEDIATA);
    });
  });

  // ===========================================================================
  // Teste 4 (impedimentos) + estorno recusado + outros caminhos de fecho
  // ===========================================================================
  describe('teste 4 — impedimentos VENDAS_POS_POR_INTEGRAR / DOCUMENTO_SEM_LANCAMENTO; estorno do agregado recusado', () => {
    let m: Mundo;
    let periodo: any;
    let opDif: Operador;
    let opImed: Operador;
    let faturaDif: any;
    let faturaSemNada: any;

    beforeAll(async () => {
      m = await criarMundo('imped');
    }, 120_000);

    it('com a sessão POR_SESSAO aberta: fecharPeriodo devolve VENDAS_POS_POR_INTEGRAR (com a sessão no detalhe) e não DOCUMENTO_SEM_LANCAMENTO; o apuramento recusa com VENDAS_POS_POR_INTEGRAR', async () => {
      await definirModo(m, 'POR_SESSAO');
      opDif = await novoOperador(m);
      faturaDif = (await vender(m, opDif, [linhaA(m)], [{ tipo: 'CARTAO', valor: 1160 }])).fatura;
      expect(faturaDif.lancamentoId, 'pré-condição: documento diferido').toBeNull();
      periodo = await periodoCorrente(m);

      const r: any = await noCtx(m.admin, () => contab.fecharPeriodo({ id: periodo.id } as any, m.admin));
      expect(r.ok).toBe(false);
      expect(r.impedimentos, 'impedimento novo').toContain('VENDAS_POS_POR_INTEGRAR');
      expect(r.impedimentos, 'o documento diferido não conta como sem lançamento').not.toContain('DOCUMENTO_SEM_LANCAMENTO');
      expect(r.impedimentos, 'o caixa aberto continua a impedir').toContain('SESSAO_CAIXA_ABERTA');
      expect(Array.isArray(r.sessoesPOSPorIntegrar), 'detalhe: sessoesPOSPorIntegrar').toBe(true);
      const s = r.sessoesPOSPorIntegrar.find((x: any) => x.id === opDif.sessaoPOSId);
      expect(s, 'a sessão aberta está no detalhe').toBeDefined();
      expect(s.vendedorId).toBe(opDif.ctx.userId);
      expect(s.sessaoCaixaId).toBe(opDif.sessaoCaixaId);
      expect(s.abertoEm).toBeTruthy();
      expect('vendedorNome' in s, 'vendedorNome no detalhe').toBe(true);

      const erro = await capturarErro(() => noCtx(m.admin, () => apuramento.apurarIva({ periodoId: periodo.id }, m.admin)));
      expect(erro?.code, `apurarIva: esperava VENDAS_POS_POR_INTEGRAR, veio ${erro?.code ?? 'nada'} ${erro?.message ?? ''}`).toBe(
        'VENDAS_POS_POR_INTEGRAR',
      );
      const sessoes = erro?.details?.sessoes ?? [];
      expect(sessoes.map((x: any) => x.id), 'detalhe do apuramento: sessões').toContain(opDif.sessaoPOSId);
      expect(await db.apuramentoIva.count({ where: { tenantId: m.tenantId } }), 'nenhum apuramento criado').toBe(0);
    });

    it('factura sem lançamento E sem partidas diferidas continua a dar DOCUMENTO_SEM_LANCAMENTO (ao lado do impedimento novo, e sozinha depois da integração)', async () => {
      expect(periodo, 'pré-condição: caso anterior').toBeDefined();
      // Uma venda numa sessão IMEDIATA (aberta depois de o modo voltar a IMEDIATA) e, como fixture, o
      // defeito de sempre: a factura perde a ligação ao seu lançamento (o trigger do #571 deixa).
      await definirModo(m, 'IMEDIATA');
      opImed = await novoOperador(m);
      faturaSemNada = (await vender(m, opImed, [linhaB(m)], [{ tipo: 'CARTAO', valor: 580 }])).fatura;
      expect(faturaSemNada.lancamentoId, 'pré-condição: sessão IMEDIATA lança no acto').toBeTruthy();
      await db.fatura.update({ where: { id: faturaSemNada.id }, data: { lancamentoId: null } });

      const r1: any = await noCtx(m.admin, () => contab.fecharPeriodo({ id: periodo.id } as any, m.admin));
      expect(r1.impedimentos).toContain('VENDAS_POS_POR_INTEGRAR');
      expect(r1.impedimentos).toContain('DOCUMENTO_SEM_LANCAMENTO');
      const e1 = await capturarErro(() => noCtx(m.admin, () => apuramento.apurarIva({ periodoId: periodo.id }, m.admin)));
      expect(e1?.code, 'o apuramento recusa primeiro pelas vendas por integrar').toBe('VENDAS_POS_POR_INTEGRAR');

      // Fecha a sessão diferida pelo caminho isolado: deixa de haver vendas por integrar.
      await noCtx(opDif.ctx, () => comercial.sessaoPOSService.fechar({ sessaoPOSId: opDif.sessaoPOSId } as any, opDif.ctx));
      expect((await db.fatura.findFirst({ where: { id: faturaDif.id } })).lancamentoId, 'integrada no fecho').toBeTruthy();

      const r2: any = await noCtx(m.admin, () => contab.fecharPeriodo({ id: periodo.id } as any, m.admin));
      expect(r2.impedimentos).not.toContain('VENDAS_POS_POR_INTEGRAR');
      expect(r2.impedimentos).toContain('DOCUMENTO_SEM_LANCAMENTO');
      const e2 = await capturarErro(() => noCtx(m.admin, () => apuramento.apurarIva({ periodoId: periodo.id }, m.admin)));
      expect(e2?.code).toBe('DOCUMENTO_SEM_LANCAMENTO');
      expect((e2?.details?.documentos ?? []).map((d: any) => d.id), 'só a factura sem partidas diferidas').toEqual([faturaSemNada.id]);
    });

    it('o lançamento de integração não se estorna à mão: LANCAMENTO_DE_INTEGRACAO_POS, nada escrito', async () => {
      expect(opDif, 'pré-condição: sessão integrada no caso anterior').toBeDefined();
      const [agg] = await lancamentosDeIntegracao(m, opDif.sessaoPOSId);
      expect(agg, 'lançamento de integração').toBeDefined();
      const antes = await db.lancamento.count({ where: { tenantId: m.tenantId } });
      const erro = await capturarErro(() =>
        noCtx(m.admin, () => contab.estornarLancamento({ lancamentoId: agg.id, motivo: 'Tentativa de estorno manual' } as any, m.admin)),
      );
      expect(erro?.code, `esperava LANCAMENTO_DE_INTEGRACAO_POS, veio ${erro?.code ?? 'nada'} ${erro?.message ?? ''}`).toBe(
        'LANCAMENTO_DE_INTEGRACAO_POS',
      );
      expect(await db.lancamento.count({ where: { tenantId: m.tenantId } }), 'nenhum estorno escrito').toBe(antes);
      expect((await db.lancamento.findFirst({ where: { id: agg.id } })).status).toBe('LANCADO');
    });

    it('sessão POR_SESSAO fechada sem documentos: nenhum lançamento nem IntegracaoSessaoPOS', async () => {
      await definirModo(m, 'POR_SESSAO');
      const op = await novoOperador(m);
      await noCtx(op.ctx, () => comercial.sessaoPOSService.fechar({ sessaoPOSId: op.sessaoPOSId } as any, op.ctx));
      expect((await db.sessaoPOS.findFirst({ where: { id: op.sessaoPOSId } })).status).toBe('FECHADA');
      expect(await lancamentosDeIntegracao(m, op.sessaoPOSId)).toHaveLength(0);
      expect(await db.integracaoSessaoPOS.count({ where: { tenantId: m.tenantId, sessaoPOSId: op.sessaoPOSId } })).toBe(0);
    });

    it('cancelar o caixa (cancelarSessao) também integra a sessão POS que fecha com ele', async () => {
      await definirModo(m, 'POR_SESSAO');
      const op = await novoOperador(m);
      // Só cartão: o cancelamento recusa caixas com movimentos (o numerário criaria um).
      const { fatura } = await vender(m, op, [linhaA(m)], [{ tipo: 'CARTAO', valor: 1160 }]);
      expect(fatura.lancamentoId).toBeNull();
      await noCtx(op.ctx, () => caixa.cancelarSessao(op.sessaoCaixaId, 'Caixa aberto por engano', op.ctx));
      const lancs = await lancamentosDeIntegracao(m, op.sessaoPOSId);
      expect(lancs, 'integrada no cancelamento').toHaveLength(1);
      expect((await db.fatura.findFirst({ where: { id: fatura.id } })).lancamentoId).toBe(lancs[0].id);
      // 1×PA cartão: D121 1160 / C712 1000 / C44331 160.
      expect(porContaTipo(await partidasDe(m, lancs[0].id))).toEqual({ '121|DEBITO': '1160.00', '44331|CREDITO': '160.00', '712|CREDITO': '1000.00' });
    });

    it('a sessão órfã fechada por sessaoPOSService.abrir também é integrada', async () => {
      await definirModo(m, 'POR_SESSAO');
      const op = await novoOperador(m);
      const { fatura } = await vender(m, op, [linhaB(m)], [{ tipo: 'CARTAO', valor: 580 }]);
      // Fixture: o caixa fecha por fora (dados anteriores ao #270) e deixa a sessão POS órfã ABERTA.
      await db.sessaoCaixa.update({ where: { id: op.sessaoCaixaId }, data: { status: 'FECHADA', dataFechamento: new Date() } });
      const novoCaixa = await abrirCaixa(op.ctx);
      await abrirSessaoPOS(op.ctx, novoCaixa);
      expect((await db.sessaoPOS.findFirst({ where: { id: op.sessaoPOSId } })).status, 'órfã fechada').toBe('FECHADA');
      const lancs = await lancamentosDeIntegracao(m, op.sessaoPOSId);
      expect(lancs, 'órfã integrada').toHaveLength(1);
      expect((await db.fatura.findFirst({ where: { id: fatura.id } })).lancamentoId).toBe(lancs[0].id);
      // 1×PB cartão: D121 580 / C711 500 / C44331 80.
      expect(porContaTipo(await partidasDe(m, lancs[0].id))).toEqual({ '121|DEBITO': '580.00', '44331|CREDITO': '80.00', '711|CREDITO': '500.00' });
    });
  });

  // ===========================================================================
  // Teste 7 — snapshot do modo, provado nos dois sentidos pelos escritores de produção
  // ===========================================================================
  describe('teste 7 — o modo fixa-se na abertura da sessão POS', () => {
    let m: Mundo;

    beforeAll(async () => {
      m = await criarMundo('modo');
    }, 120_000);

    it('tenant sem ConfiguracaoFiscal: obterIntegracaoVendasPOS dá IMEDIATA; a sessão abre IMEDIATA e a venda lança no acto', async () => {
      const ip = await integracaoPOS();
      expect(ip.ORIGEM_INTEGRACAO_SESSAO_POS).toBe('SessaoPOS');
      expect(await db.configuracaoFiscal.count({ where: { tenantId: m.tenantId } }), 'pré-condição: sem configuração').toBe(0);
      expect(await noCtx(m.admin, () => ip.obterIntegracaoVendasPOS(m.admin))).toBe('IMEDIATA');
      const op = await novoOperador(m);
      expect((await db.sessaoPOS.findFirst({ where: { id: op.sessaoPOSId } })).integracao).toBe('IMEDIATA');
      const { fatura } = await vender(m, op, [linhaA(m)], [{ tipo: 'CARTAO', valor: 1160 }]);
      expect(fatura.lancamentoId, 'IMEDIATA lança no acto').toBeTruthy();
      expect(await db.partidaVendaPOSDiferida.count({ where: { faturaId: fatura.id } })).toBe(0);
    });

    it('IMEDIATA → POR_SESSAO com uma sessão aberta: a aberta continua IMEDIATA; a seguinte abre POR_SESSAO', async () => {
      const ip = await integracaoPOS();
      const antiga = await novoOperador(m);
      expect((await db.sessaoPOS.findFirst({ where: { id: antiga.sessaoPOSId } })).integracao).toBe('IMEDIATA');

      const r: any = await definirModo(m, 'POR_SESSAO');
      expect(r?.modo).toBe('POR_SESSAO');
      expect(await noCtx(m.admin, () => ip.obterIntegracaoVendasPOS(m.admin))).toBe('POR_SESSAO');
      const cfg = await db.configuracaoFiscal.findFirst({ where: { tenantId: m.tenantId } });
      expect(cfg?.integracaoVendasPOS, 'o setter cria/actualiza a ConfiguracaoFiscal').toBe('POR_SESSAO');

      expect((await db.sessaoPOS.findFirst({ where: { id: antiga.sessaoPOSId } })).integracao, 'snapshot imutável').toBe('IMEDIATA');
      const vAntiga = await vender(m, antiga, [linhaA(m)], [{ tipo: 'CARTAO', valor: 1160 }]);
      expect(vAntiga.fatura.lancamentoId, 'sessão aberta antes da mudança continua imediata').toBeTruthy();
      expect(await db.partidaVendaPOSDiferida.count({ where: { faturaId: vAntiga.fatura.id } })).toBe(0);

      const nova = await novoOperador(m);
      expect((await db.sessaoPOS.findFirst({ where: { id: nova.sessaoPOSId } })).integracao).toBe('POR_SESSAO');
      const vNova = await vender(m, nova, [linhaA(m)], [{ tipo: 'CARTAO', valor: 1160 }]);
      expect(vNova.fatura.lancamentoId, 'sessão nova adia o lançamento').toBeNull();
      expect(await db.partidaVendaPOSDiferida.count({ where: { faturaId: vNova.fatura.id } })).toBeGreaterThan(0);
    });

    it('POR_SESSAO → IMEDIATA com uma sessão aberta: a aberta continua POR_SESSAO; a seguinte abre IMEDIATA', async () => {
      const ip = await integracaoPOS();
      expect(await noCtx(m.admin, () => ip.obterIntegracaoVendasPOS(m.admin)), 'pré-condição').toBe('POR_SESSAO');
      const antiga = await novoOperador(m);
      expect((await db.sessaoPOS.findFirst({ where: { id: antiga.sessaoPOSId } })).integracao).toBe('POR_SESSAO');

      const r: any = await definirModo(m, 'IMEDIATA');
      expect(r?.modo).toBe('IMEDIATA');
      expect(await noCtx(m.admin, () => ip.obterIntegracaoVendasPOS(m.admin))).toBe('IMEDIATA');

      expect((await db.sessaoPOS.findFirst({ where: { id: antiga.sessaoPOSId } })).integracao, 'snapshot imutável').toBe('POR_SESSAO');
      const vAntiga = await vender(m, antiga, [linhaB(m)], [{ tipo: 'DINHEIRO', valor: 580 }]);
      expect(vAntiga.fatura.lancamentoId, 'sessão aberta antes da mudança continua diferida').toBeNull();
      expect(await db.partidaVendaPOSDiferida.count({ where: { faturaId: vAntiga.fatura.id } })).toBeGreaterThan(0);

      const nova = await novoOperador(m);
      expect((await db.sessaoPOS.findFirst({ where: { id: nova.sessaoPOSId } })).integracao).toBe('IMEDIATA');
      const vNova = await vender(m, nova, [linhaB(m)], [{ tipo: 'DINHEIRO', valor: 580 }]);
      expect(vNova.fatura.lancamentoId, 'sessão nova lança no acto').toBeTruthy();
      expect(await db.partidaVendaPOSDiferida.count({ where: { faturaId: vNova.fatura.id } })).toBe(0);

      // A diferida integra-se no seu fecho, mesmo com a configuração já IMEDIATA.
      await noCtx(antiga.ctx, () => comercial.sessaoPOSService.fechar({ sessaoPOSId: antiga.sessaoPOSId } as any, antiga.ctx));
      const [agg] = await lancamentosDeIntegracao(m, antiga.sessaoPOSId);
      expect(agg, 'integrada no fecho').toBeDefined();
      expect((await db.fatura.findFirst({ where: { id: vAntiga.fatura.id } })).lancamentoId).toBe(agg.id);
    });
  });

  // ===========================================================================
  // Teste 8 — partidas congeladas: mudar a conta do CARTAO a meio da sessão
  // ===========================================================================
  describe('teste 8 — partidas congeladas no acto', () => {
    let m: Mundo;

    beforeAll(async () => {
      m = await criarMundo('cong');
    }, 120_000);

    it('CARTAO muda de 121 para 122 a meio da sessão: a venda anterior debita 121 no agregado e a anulação devolve por 121', async () => {
      await definirModo(m, 'POR_SESSAO');
      const op = await novoOperador(m);
      // VA: 1×PA cartão (CARTAO sem configuração → 121): D121 1160 / C712 1000 / C44331 160.
      const va = await vender(m, op, [linhaA(m)], [{ tipo: 'CARTAO', valor: 1160, referencia: 'TPA-A' }]);

      const banco = await db.contaBancaria.create({
        data: {
          tenantId: m.tenantId, banco: 'Banco 122', agencia: '0001', numeroConta: `CORRENTE-122-${sufixo}`,
          tipoConta: 'CORRENTE', contaContabilId: m.conta['122'], ativo: true,
        },
      });
      await noCtx(m.admin, () => mp.definirContaMeioPagamentoPOS({ metodo: 'CARTAO', contaBancariaId: banco.id }, m.admin));

      // VB: 1×PA cartão, CARTAO agora → 122: D122 1160 / C712 1000 / C44331 160.
      const vb = await vender(m, op, [linhaA(m)], [{ tipo: 'CARTAO', valor: 1160, referencia: 'TPA-B' }]);
      expect(porContaTipo(await partidasDiferidasDe(m, va.fatura.id)), 'VA congelada em 121').toEqual({
        '121|DEBITO': '1160.00', '44331|CREDITO': '160.00', '712|CREDITO': '1000.00',
      });
      expect(porContaTipo(await partidasDiferidasDe(m, vb.fatura.id)), 'VB em 122').toEqual({
        '122|DEBITO': '1160.00', '44331|CREDITO': '160.00', '712|CREDITO': '1000.00',
      });

      await noCtx(op.ctx, () => comercial.sessaoPOSService.fechar({ sessaoPOSId: op.sessaoPOSId } as any, op.ctx));
      const [agg] = await lancamentosDeIntegracao(m, op.sessaoPOSId);
      expect(agg, 'integrada').toBeDefined();
      // Agregado: D121 1160 · D122 1160 · C712 2000 · C44331 320.
      expect(porContaTipo(await partidasDe(m, agg.id))).toEqual({
        '121|DEBITO': '1160.00', '122|DEBITO': '1160.00', '44331|CREDITO': '320.00', '712|CREDITO': '2000.00',
      });

      // Anular VA depois do fecho: devolve por 121 (meio original congelado), não por 122 nem pelos da sessão.
      await anular(op, va.venda.id, 'Cartão recusado depois');
      const nc = await db.notaCredito.findFirst({ where: { tenantId: m.tenantId, faturaOriginalId: va.fatura.id } });
      expect(nc?.lancamentoLiquidacaoId, 'liquidação lançada').toBeTruthy();
      expect(porContaTipo(await partidasDe(m, nc.lancamentoLiquidacaoId))).toEqual({ '121|CREDITO': '1160.00', '411|DEBITO': '1160.00' });
    });
  });

  // ===========================================================================
  // Teste 5 — fronteira de período (relógio do processo falso: só `Date`)
  // ===========================================================================
  describe('teste 5 — sessão com vendas em dois períodos', () => {
    // 23:30 de 30-06-2026 em Maputo (UTC+2) e 10:00 de 01-07-2026 em Maputo.
    const JUNHO = new Date('2026-06-30T21:30:00.000Z');
    const JULHO = new Date('2026-07-01T08:00:00.000Z');
    let m: Mundo;

    beforeAll(async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(JUNHO);
      m = await criarMundo('front');
    }, 120_000);

    afterAll(() => {
      vi.useRealTimers();
    });

    it('vendas a 30/06 e a 01/07 na mesma sessão → dois lançamentos, cada um no seu período e datado da sua última venda; duas IntegracaoSessaoPOS', async () => {
      vi.setSystemTime(JUNHO);
      await definirModo(m, 'POR_SESSAO');
      const op = await novoOperador(m);
      // Junho: 1×PA dinheiro → D111 1160 / C712 1000 / C44331 160.
      const vJun = await vender(m, op, [linhaA(m)], [{ tipo: 'DINHEIRO', valor: 1160 }]);

      vi.setSystemTime(JULHO);
      // Julho: 1×PB cartão → D121 580 / C711 500 / C44331 80; e 1×PB dinheiro → D111 580 / C711 500 / C44331 80.
      const vJul1 = await vender(m, op, [linhaB(m)], [{ tipo: 'CARTAO', valor: 580 }]);
      const vJul2 = await vender(m, op, [linhaB(m)], [{ tipo: 'DINHEIRO', valor: 580 }]);

      await noCtx(op.ctx, () => comercial.sessaoPOSService.fechar({ sessaoPOSId: op.sessaoPOSId } as any, op.ctx));

      const lancs = await lancamentosDeIntegracao(m, op.sessaoPOSId);
      expect(lancs.map((l: any) => l.periodo.codigo), 'um lançamento por período').toEqual(['2026-06', '2026-07']);
      const [lJun, lJul] = lancs;
      expect(new Date(lJun.data).getTime(), 'Junho datado da última venda de Junho').toBe(new Date(vJun.fatura.dataEmissao).getTime());
      expect(new Date(lJul.data).getTime(), 'Julho datado da última venda de Julho').toBe(new Date(vJul2.fatura.dataEmissao).getTime());
      expect(porContaTipo(await partidasDe(m, lJun.id))).toEqual({ '111|DEBITO': '1160.00', '44331|CREDITO': '160.00', '712|CREDITO': '1000.00' });
      expect(porContaTipo(await partidasDe(m, lJul.id))).toEqual({
        '111|DEBITO': '580.00', '121|DEBITO': '580.00', '44331|CREDITO': '160.00', '711|CREDITO': '1000.00',
      });
      for (const l of lancs) {
        expect(l.status).toBe('LANCADO');
        expect(l.diario.tipo).toBe('VENDAS');
      }

      expect((await db.fatura.findFirst({ where: { id: vJun.fatura.id } })).lancamentoId).toBe(lJun.id);
      expect((await db.fatura.findFirst({ where: { id: vJul1.fatura.id } })).lancamentoId).toBe(lJul.id);
      expect((await db.fatura.findFirst({ where: { id: vJul2.fatura.id } })).lancamentoId).toBe(lJul.id);

      const integ = await db.integracaoSessaoPOS.findMany({ where: { tenantId: m.tenantId, sessaoPOSId: op.sessaoPOSId } });
      expect(integ).toHaveLength(2);
      const porPeriodo = Object.fromEntries(
        integ.map((i: any) => [i.periodoId, { lancamentoId: i.lancamentoId, n: i.numeroDocumentos, total: f2(i.total) }]),
      );
      expect(porPeriodo[lJun.periodoId]).toEqual({ lancamentoId: lJun.id, n: 1, total: '1160.00' });
      expect(porPeriodo[lJul.periodoId]).toEqual({ lancamentoId: lJul.id, n: 2, total: '1160.00' });
    });
  });
});
