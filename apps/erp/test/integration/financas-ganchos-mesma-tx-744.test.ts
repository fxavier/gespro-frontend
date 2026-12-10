/**
 * Oráculo #744 (ARQ-02) — os ganchos de finanças correm NA transacção do chamador.
 *
 * Depois do #744, `caixa.service` e `faturacao.service` deixaram de importar o comercial e chamam
 * `ganchosCaixa().fecharSessoesPOSDoCaixaEmTx` / `ganchosFaturacao().registarHistoricoTransacaoEmTx`
 * (registados pela composição). Os oráculos que já existiam (#270, #558, #722, #134) provam que o
 * gancho É chamado e com que efeito no caminho feliz; nenhum prova que o efeito do gancho é
 * desfeito quando a operação falha DEPOIS dele — que é o que distingue «na mesma tx» de «num
 * cliente qualquer» (ex.: `prismaBase` em vez de `tx`).
 *
 *   T1 (sem duplo): cancelar um caixa com uma SessaoPOS ABERTA e um reforço registado. O gancho
 *      fecha a SessaoPOS; a seguir o cancelamento recusa com `CAIXA_COM_PENDENCIAS`. A SessaoPOS
 *      tem de continuar ABERTA (sem `fechadoEm`).
 *   T2 (fecho): o gancho do caixa registado como o real seguido de uma falha. A falha desfaz tudo:
 *      SessaoPOS ABERTA, caixa ABERTA, sem FECHAMENTO.
 *   T3 (emissão) e T4 (recebimento): o gancho da faturação registado como o real seguido de uma
 *      falha. Nem a factura nem o pagamento nem a entrada da ficha do cliente ficam.
 *   T5 (emitir NC) e T6 (cancelar NC) — ganchos do #751: o acerto da comissão corre na tx da nota. A
 *      falha a seguir desfaz a nota, o número e o acerto.
 *   T7 — `trancarComissoesDaFaturaEmTx` só escreve trancas: prova-se que são da tx do chamador porque
 *      outra ligação as vê presas DEPOIS de o gancho voltar, e a factura ainda livre (Venda → Comissao → Fatura).
 *
 * O duplo de T2–T7 é um invólucro: chama a implementação REAL do comercial com o `tx` recebido e só
 * depois lança. Repõe-se a composição real no `afterEach`.
 *
 * Escrito pelo VERIFICADOR distinto; quem escreve a composição não escreve isto.
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { nuitUnico } from './helpers/nuit';
import { carregar, criarMundo } from './helpers/mundo-comissoes';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

const FALHA = 'FALHA_DEPOIS_DO_GANCHO_744';

describe.skipIf(skip)('#744 — ganchos de finanças na mesma transacção (DB efémera, Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let caixa: typeof import('@/server/services/financas/caixa.service');
  let fat: any;
  let val: typeof import('@/lib/validations/faturacao');
  let ganchos: typeof import('@/server/services/financas/ganchos.interface');
  let reais: { caixa: any; faturacao: any };

  const sufixo = Date.now();
  const TENANT = `tenant-ganchos-744-${sufixo}`;
  const PERMS = ['faturacao:fatura:pagar', 'caixa:operar', 'financas:banca:escrita'];
  let seq = 0;
  let clienteId: string;
  let contaCorrenteId: string;

  async function capturarErro(fn: () => Promise<unknown>): Promise<any> {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    return undefined;
  }

  async function novoCtx() {
    seq += 1;
    const userId = `cganchos744${sufixo}u${seq}`;
    await db.user.create({
      data: { id: userId, tenantId: TENANT, email: `${userId}@g744.mz`, nome: `Op ${seq}`, keycloakSub: `kc-${userId}` },
    });
    return { tenantId: TENANT, userId, permissions: new Set(PERMS) };
  }

  async function caixaComPOS() {
    const ctx = await novoCtx();
    const sc: any = await runCtx(ctx, () => caixa.abrirSessao({ fundoInicial: 1000 } as any, ctx));
    const pos = await db.sessaoPOS.create({
      data: { tenantId: TENANT, vendedorId: ctx.userId, sessaoCaixaId: sc.id, status: 'ABERTA' },
    });
    return { ctx, sessaoCaixaId: sc.id as string, posId: pos.id as string };
  }

  const foto = async (sessaoCaixaId: string, posId: string) => {
    const sc = await db.sessaoCaixa.findFirst({ where: { id: sessaoCaixaId } });
    const pos = await db.sessaoPOS.findFirst({ where: { id: posId } });
    return {
      caixa: sc.status,
      fechamentos: await db.movimentoCaixa.count({ where: { sessaoCaixaId, tipo: 'FECHAMENTO' } }),
      pos: pos.status,
      posFechadoEm: pos.fechadoEm,
    };
  };

  async function emitirFatura(ctx: any) {
    const dataEmissao = new Date();
    const input = val.EmitirFaturaSchema.parse({
      clienteId,
      dataEmissao,
      dataVencimento: new Date(dataEmissao.getTime() + 30 * 86_400_000),
      linhas: [{ descricao: 'Mercadoria', quantidade: 1, precoUnitario: 100, taxaIva: 0.16 }],
    });
    return runCtx(ctx, () => fat.emitirFatura(input, ctx));
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    caixa = await import('@/server/services/financas/caixa.service');
    fat = await import('@/server/services/financas/faturacao.service');
    val = await import('@/lib/validations/faturacao');
    ganchos = await import('@/server/services/financas/ganchos.interface');
    // A composição real (carregada pelo setup da config de integração ou pelo index do comercial).
    await import('@/server/services/comercial');
    reais = { caixa: ganchos.ganchosCaixa(), faturacao: ganchos.ganchosFaturacao() };
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant ganchos 744', slug: `ganchos-744-${sufixo}`, nuit: await nuitUnico(db) } });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    const c = await db.cliente.create({
      data: {
        tenantId: TENANT, nome: 'Cliente 744', tipo: 'JURIDICA', nuit: '400000744',
        email: `cli-744-${sufixo}@test.mz`, telefone: '840000744', codigo: `CLI-744-${sufixo}`,
      },
    });
    clienteId = c.id;
    const pgc123 = await db.contaPGC.findFirst({ where: { tenantId: TENANT, codigo: '123' } });
    const corrente = await db.contaBancaria.create({
      data: {
        tenantId: TENANT, banco: 'Banco 744', agencia: '0001', numeroConta: `CORR-744-${sufixo}`,
        tipoConta: 'CORRENTE', contaContabilId: pgc123.id, ativo: true,
      },
    });
    contaCorrenteId = corrente.id;
  }, 180_000);

  afterEach(() => {
    if (reais) ganchos.registarGanchosFinancas({ caixa: reais.caixa, faturacao: reais.faturacao });
  });

  it('T1: cancelar com reforço → CAIXA_COM_PENDENCIAS, e a SessaoPOS que o gancho fechou volta ABERTA', async () => {
    const { ctx, sessaoCaixaId, posId } = await caixaComPOS();
    await runCtx(ctx, () => caixa.registarReforco({ sessaoCaixaId, valor: 50, motivo: 'troco 744' } as any, ctx));
    const antes = await foto(sessaoCaixaId, posId);

    const e = await capturarErro(() => runCtx(ctx, () => caixa.cancelarSessao(sessaoCaixaId, 'engano 744', ctx)));

    expect(e?.code, `veio ${e?.constructor?.name}: ${e?.message}`).toBe('CAIXA_COM_PENDENCIAS');
    expect(await foto(sessaoCaixaId, posId)).toEqual(antes);
    expect(antes.pos).toBe('ABERTA');
    expect(antes.posFechadoEm).toBeNull();
  });

  it('T2: fecho que falha depois do gancho → SessaoPOS ABERTA, caixa ABERTA, sem FECHAMENTO', async () => {
    const { ctx, sessaoCaixaId, posId } = await caixaComPOS();
    let chamado = 0;
    ganchos.registarGanchosFinancas({
      caixa: {
        async fecharSessoesPOSDoCaixaEmTx(tx, id, c) {
          chamado += 1;
          const n = await reais.caixa.fecharSessoesPOSDoCaixaEmTx(tx, id, c);
          expect(n, 'o gancho real fechou a SessaoPOS dentro da tx').toBe(1);
          throw new Error(FALHA);
        },
      },
      faturacao: reais.faturacao,
    });

    const e = await capturarErro(() =>
      runCtx(ctx, () => caixa.fecharSessao({ sessaoCaixaId, fundoFinal: 1000 } as any, ctx)),
    );

    expect(chamado).toBe(1);
    expect(String(e?.message)).toContain(FALHA);
    expect(await foto(sessaoCaixaId, posId)).toEqual({ caixa: 'ABERTA', fechamentos: 0, pos: 'ABERTA', posFechadoEm: null });
  });

  it('T3: emissão que falha depois do gancho → nem factura nem entrada na ficha do cliente', async () => {
    const ctx = await novoCtx();
    const historicoAntes = await db.historicoTransacao.count({ where: { tenantId: TENANT } });
    const faturasAntes = await db.fatura.count({ where: { tenantId: TENANT } });
    let chamado = 0;
    ganchos.registarGanchosFinancas({
      caixa: reais.caixa,
      faturacao: {
        ...reais.faturacao,
        async registarHistoricoTransacaoEmTx(tx, dados, c) {
          chamado += 1;
          await reais.faturacao.registarHistoricoTransacaoEmTx(tx, dados, c);
          throw new Error(FALHA);
        },
      },
    });

    const e = await capturarErro(() => emitirFatura(ctx));

    expect(chamado).toBe(1);
    expect(String(e?.message)).toContain(FALHA);
    expect(await db.fatura.count({ where: { tenantId: TENANT } })).toBe(faturasAntes);
    expect(await db.historicoTransacao.count({ where: { tenantId: TENANT } })).toBe(historicoAntes);
  });

  it('T4: recebimento que falha depois do gancho → nem pagamento nem entrada PAGAMENTO', async () => {
    const ctx = await novoCtx();
    const f: any = await emitirFatura(ctx);
    const antes = await db.fatura.findFirst({ where: { id: f.id } });
    const historicoAntes = await db.historicoTransacao.count({ where: { tenantId: TENANT } });
    ganchos.registarGanchosFinancas({
      caixa: reais.caixa,
      faturacao: {
        ...reais.faturacao,
        async registarHistoricoTransacaoEmTx(tx, dados, c) {
          await reais.faturacao.registarHistoricoTransacaoEmTx(tx, dados, c);
          throw new Error(FALHA);
        },
      },
    });

    const e = await capturarErro(() =>
      runCtx(ctx, () =>
        fat.registarPagamento(
          {
            faturaId: f.id,
            valor: 50,
            dataPagamento: new Date(),
            formaPagamento: 'TRANSFERENCIA_BANCARIA',
            contaBancariaId: contaCorrenteId,
          },
          ctx,
        ),
      ),
    );

    expect(String(e?.message)).toContain(FALHA);
    const depois = await db.fatura.findFirst({ where: { id: f.id } });
    expect(new Prisma.Decimal(depois.totalPago).equals(new Prisma.Decimal(antes.totalPago))).toBe(true);
    expect(depois.status).toBe(antes.status);
    expect(await db.historicoTransacao.count({ where: { tenantId: TENANT } })).toBe(historicoAntes);
  });

  describe('#751 — comissões', () => {
    /** Regista os ganchos reais com um deles trocado. */
    const comGancho = (troca: Partial<import('@/server/services/financas/ganchos.interface').GanchosFaturacao>) =>
      ganchos.registarGanchosFinancas({ caixa: reais.caixa, faturacao: { ...reais.faturacao, ...troca } });

    /** O gancho real, com o acerto visível na tx, seguido de uma falha. */
    const acertaEFalha = (chamadas: string[][]) =>
      comGancho({
        async acertarComissoesDaVendaEmTx(tx, vendaId, motivo, c) {
          await reais.faturacao.acertarComissoesDaVendaEmTx(tx, vendaId, motivo, c);
          const acertos = await tx.comissao.findMany({ where: { vendaId, acertoDeId: { not: null } }, orderBy: { valorComissao: 'asc' } });
          chamadas.push(acertos.map((a) => a.valorComissao.toFixed(2)));
          throw new Error(FALHA);
        },
      });

    const rasto = async (w: any, vendaId: string) => ({
      comissoes: await w.foto(vendaId),
      notas: (await db.notaCredito.findMany({ where: { tenantId: w.T } })).map((n: any) => n.status),
      lancamentos: await db.lancamento.count({ where: { tenantId: w.T } }),
      trilho: await db.auditLog.count({ where: { tenantId: w.T } }),
      serie: (await db.serieDocumento.findMany({ where: { tenantId: w.T, tipo: 'NOTA_CREDITO' } })).map((x: any) => x.proximoNumero),
    });

    it('T5: emitir NC que falha depois do gancho → nem nota, nem número, nem acerto', async () => {
      const w = await criarMundo(await carregar());
      const v = await w.vender(2);
      const antes = await rasto(w, v.id);
      const chamadas: string[][] = [];
      acertaEFalha(chamadas);

      const e = await capturarErro(() => w.notaCredito(v, 1));

      expect(String(e?.message)).toContain(FALHA);
      expect(chamadas).toEqual([['-116.00']]);
      expect(await rasto(w, v.id)).toEqual(antes);
    });

    it('T6: cancelar NC que falha depois do gancho → a nota continua viva e o acerto não é reposto', async () => {
      const w = await criarMundo(await carregar());
      const v = await w.vender(2);
      const nc = await w.notaCredito(v, 1);
      const antes = await rasto(w, v.id);
      const chamadas: string[][] = [];
      acertaEFalha(chamadas);

      const e = await capturarErro(() => w.cancelarNotaCredito(nc.id));

      expect(String(e?.message)).toContain(FALHA);
      expect(chamadas).toEqual([['-116.00', '116.00']]);
      expect(await rasto(w, v.id)).toEqual(antes);
    });

    it('T7: o gancho tranca Venda e Comissao na tx da nota, antes da Fatura (emitir e cancelar)', async () => {
      const w = await criarMundo(await carregar());
      const v = await w.vender(2);
      const original = await w.original(v.id);
      const livre = async (tabela: string, id: string) =>
        (await db.$queryRawUnsafe(`SELECT id FROM "${tabela}" WHERE id = $1 FOR UPDATE SKIP LOCKED`, id)).length === 1;
      const visto: unknown[] = [];
      comGancho({
        async trancarComissoesDaFaturaEmTx(tx, faturaId, c) {
          const r = await reais.faturacao.trancarComissoesDaFaturaEmTx(tx, faturaId, c);
          visto.push([r, await livre('Venda', v.id), await livre('Comissao', original.id), await livre('Fatura', v.faturaId)]);
          return r;
        },
      });

      const nc = await w.notaCredito(v, 1);
      await w.cancelarNotaCredito(nc.id);

      expect(visto).toEqual([[v.id, false, false, true], [v.id, false, false, true]]);
      expect(await Promise.all([livre('Venda', v.id), livre('Comissao', original.id)])).toEqual([true, true]);
    });
  });
});
