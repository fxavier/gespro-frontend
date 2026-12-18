/**
 * Oráculo #708 — trilho de auditoria dos documentos fiscais, da caixa e do payroll, escrito NA
 * MESMA transacção da mutação (ADR-0015 §1), com a PII do colaborador redigida (ADR-0015 §3).
 *
 * Contrato:
 *   1. Mesma tx. Emitir uma factura grava `AuditLog` (`entity='Fatura'`, `operacao='EMITIR'`, com o
 *      `userId` do autor). Uma falha DEPOIS da escrita do trilho, dentro da mesma tx, não deixa nem a
 *      factura nem o `AuditLog`.
 *      Forma da falha: um `CONSTRAINT TRIGGER … DEFERRABLE INITIALLY DEFERRED` sobre `Fatura`, só para
 *      um cliente reservado a este caso. O Postgres só o corre no COMMIT — depois de tudo o que a tx
 *      escreveu, o trilho incluído — e a falha desfaz a tx inteira. Se o trilho fosse gravado por outra
 *      ligação (o cliente cru, fora da tx), já estaria commitado quando o COMMIT falha e ficava órfão:
 *      é isso que o caso apanha. Não se toca no código nem se dobra nada do lado JS: a falha é da base,
 *      no último instante possível da tx.
 *   2. Pagamento (PAGAR), NC (EMITIR) e ND (EMITIR) ficam no trilho.
 *   3. Caixa: abrir, sangria, reforço e fechar; a venda POS em dinheiro grava o `MovimentoCaixa`.
 *   4. Payroll: processar, aprovar (marcarProcessada) e pagar.
 *   5. Colaborador: editar o `salarioBase` grava `AuditLog`, com salário, subsídios, NIB, NISS, NUIT
 *      e BI REDIGIDOS em `before`/`after`; o `total` de uma factura continua em claro.
 *   6. Sem duplicados: um acto = um registo; a `audit-extension` não grava os modelos de
 *      `AUDITORIA_EXPLICITA` por cima do serviço (todo o registo destes modelos traz `operacao`).
 *   7. Isolamento: o `AuditLog` leva o `tenantId` de quem agiu, e nunca o de outro tenant.
 *
 * A sessão (`@/lib/auth`) é o único duplo. Tudo o resto é real: Postgres efémero, bootstrap,
 * serviços de faturação, caixa, vendas, payroll e RH, e a `audit-extension`.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo verificador do #708; um agente de implementação que o altere é BLOCKER.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

const dec = (v: unknown) => new Prisma.Decimal(String(v));

/** Modelos de `AUDITORIA_EXPLICITA` — o trilho deles vem só do serviço, sempre com `operacao`. */
const EXPLICITOS = [
  'Fatura', 'LinhaFatura', 'NotaCredito', 'LinhaNotaCredito', 'NotaDebito', 'LinhaNotaDebito',
  'SessaoCaixa', 'MovimentoCaixa', 'TabelaINSS', 'EscalaoIRPS', 'FolhaPagamento', 'LinhaPayroll', 'Payroll',
];

describe.skipIf(skip)('#708 — trilho de auditoria na mesma tx — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let fat: typeof import('@/server/services/financas/faturacao.service');
  let val: typeof import('@/lib/validations/faturacao');
  let caixa: typeof import('@/server/services/financas/caixa.service');
  let vendaService: (typeof import('@/server/services/comercial'))['vendaService'];
  let CreateVendaSchema: (typeof import('@/lib/validations/vendas'))['CreateVendaSchema'];
  let payroll: any;
  let colaboradores: any;

  const TS = Date.now();
  const TENANT = `tenant-trilho-708-${TS}`;
  const TENANT_B = `tenant-trilho-708-b-${TS}`;
  // O `CreateVendaSchema` exige cuid em `vendedorId`: `c` + alfanuméricos.
  const USER = `ctrilho708a${TS}`;
  const USER_B = `ctrilho708b${TS}`;
  const PERMISSOES = new Set(['faturacao:fatura:pagar', 'caixa:operar', 'financas:banca:escrita', 'rh:payroll:pagar']);
  const ctx = { tenantId: TENANT, userId: USER, permissions: PERMISSOES };
  const ctxB = { tenantId: TENANT_B, userId: USER_B, permissions: PERMISSOES };

  // Valores reconhecíveis: se aparecerem no JSON do trilho, a redacção falhou.
  const SALARIO_INICIAL = '61234.57';
  const SALARIO_NOVO = 73519.37;
  const SUBSIDIO = '2718.28';
  const NIB = '000812345678901234567';
  const NISS = `NISS-708-${TS}`;
  const BI_COLAB = `110100708${String(TS).slice(-4)}B`;

  let clienteId: string;
  let clienteFalhaId: string;
  let clienteBId: string;
  let contaBancariaId: string;
  let produtoId: string;
  let localizacaoId: string;
  let colaboradorId: string;

  const noCtx = <T>(c: typeof ctx, fn: () => Promise<T>) => runCtx(c, fn);

  async function emitirFaturaPara(c: typeof ctx, cliente: string): Promise<any> {
    const agora = new Date();
    const input = val.EmitirFaturaSchema.parse({
      clienteId: cliente,
      dataEmissao: agora,
      dataVencimento: new Date(agora.getTime() + 30 * 86_400_000),
      linhas: [{ descricao: 'Mercadoria', quantidade: 10, precoUnitario: 100, taxaIva: 0.16 }],
    });
    return noCtx(c, () => fat.emitirFatura(input, c));
  }

  /** Os registos do trilho de uma entidade, do tenant pedido. */
  const trilho = (entity: string, entityId: string, tenantId = TENANT) =>
    db.auditLog.findMany({ where: { tenantId, entity, entityId }, orderBy: { createdAt: 'asc' } });

  /** Exactamente um registo do acto `operacao` para a entidade, com o autor e o tenant certos. */
  async function umRegisto(entity: string, entityId: string, operacao: string, c = ctx) {
    const rs = (await trilho(entity, entityId, c.tenantId)).filter((r: any) => r.data?.operacao === operacao);
    expect(rs, `${entity} ${operacao}: um registo no trilho`).toHaveLength(1);
    expect(rs[0].tenantId).toBe(c.tenantId);
    expect(rs[0].userId, `${entity} ${operacao}: autor`).toBe(c.userId);
    return rs[0];
  }

  /** A extensão escreve os não-críticos depois do commit, sem esperar: dá-lhe tempo antes de contar. */
  const assentar = () => new Promise((r) => setTimeout(r, 400));

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    fat = await import('@/server/services/financas/faturacao.service');
    val = await import('@/lib/validations/faturacao');
    caixa = await import('@/server/services/financas/caixa.service');
    ({ vendaService } = await import('@/server/services/comercial'));
    ({ CreateVendaSchema } = await import('@/lib/validations/vendas'));
    ({ PayrollService: payroll } = await import('@/server/services/pessoas-projetos/payroll.service'));
    ({ ColaboradorService: colaboradores } = await import('@/server/services/pessoas-projetos/rh.service'));
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    for (const [id, user, n] of [
      [TENANT, USER, 'a'],
      [TENANT_B, USER_B, 'b'],
    ] as const) {
      await db.tenant.create({ data: { id, nome: `Tenant trilho 708 ${n}`, slug: `trilho-708-${n}-${TS}`, nuit: await nuitUnico(db) } });
      await db.user.create({
        data: { id: user, tenantId: id, email: `trilho-708-${n}-${TS}@test.mz`, nome: `Autor ${n}`, keycloakSub: `kc-trilho-708-${n}-${TS}` },
      });
      await db.$transaction((tx: any) => bootstrapContabilidade(tx, id), { timeout: 60_000 });
    }

    const novoCliente = async (tenantId: string, rotulo: string) =>
      (
        await db.cliente.create({
          data: {
            tenantId, nome: `Cliente 708 ${rotulo}`, tipo: 'JURIDICA', nuit: await nuitUnico(db),
            email: `cli-708-${rotulo}-${TS}@test.mz`, telefone: '840000708', codigo: `CLI-708-${rotulo}-${TS}`,
          },
        })
      ).id as string;
    clienteId = await novoCliente(TENANT, 'a');
    clienteFalhaId = await novoCliente(TENANT, 'falha');
    clienteBId = await novoCliente(TENANT_B, 'b');

    const pgc123 = await db.contaPGC.findFirst({ where: { tenantId: TENANT, codigo: '123' } });
    contaBancariaId = (
      await db.contaBancaria.create({
        data: {
          tenantId: TENANT, banco: 'Banco 708', agencia: '0001', numeroConta: `CB-708-${TS}`,
          tipoConta: 'CORRENTE', contaContabilId: pgc123.id, ativo: true,
        },
      })
    ).id;

    // POS
    const categoria = await db.categoriaProduto.create({ data: { tenantId: TENANT, nome: 'Categoria 708' } });
    produtoId = (
      await db.produto.create({
        data: {
          tenantId: TENANT, sku: `SKU-708-${TS}`, nome: 'Produto 708', categoriaId: categoria.id,
          unidadeMedida: 'UN', precoVenda: 100, precoCompra: 60, margemLucro: 0.4, taxaIva: 0.16,
        },
      })
    ).id;
    localizacaoId = (
      await db.localizacao.create({
        data: { tenantId: TENANT, codigo: `ARM-708-${TS}`, nome: 'Armazém', tipo: 'ARMAZEM', ativa: true },
      })
    ).id;
    await db.saldoStock.create({
      data: { tenantId: TENANT, produtoId, varianteProdutoId: '', localizacaoId, saldo: 1_000, saldoReservado: 0 },
    });

    // Payroll
    await db.tabelaINSS.create({
      data: { tenantId: TENANT, vigenciaInicio: new Date(Date.UTC(2018, 0, 1)), taxaTrabalhador: '0.03', taxaEntidade: '0.04', tetoIncidencia: null },
    });
    await db.escalaoIRPS.create({
      data: {
        tenantId: TENANT, vigenciaInicio: new Date(Date.UTC(2020, 0, 1)), ordem: 1,
        limiteInferior: '0', limiteSuperior: null, taxa: '0.10', parcelaAbater: '0', numeroDependentes: 0,
      },
    });
    colaboradorId = (
      await db.colaborador.create({
        data: {
          tenantId: TENANT, codigo: `COL-708-${TS}`, nome: 'Colaborador 708',
          dataNascimento: new Date(Date.UTC(1990, 0, 1)), genero: 'FEMININO', estadoCivil: 'SOLTEIRO',
          nacionalidade: 'Moçambicana', naturalidadeProvincia: 'Maputo', naturalidadeDistrito: 'KaMpfumo',
          bi: BI_COLAB, nuit: `7${String(TS).slice(-8)}`, niss: NISS, email: `col-708-${TS}@test.mz`, telefone: '840000001',
          enderecoRua: 'Av. 24 de Julho', enderecoNumero: '1', enderecoBairro: 'Polana',
          enderecoCidade: 'Maputo', enderecoProvincia: 'Maputo',
          emergenciaNome: 'Contacto', emergenciaParentesco: 'Irmão', emergenciaTelefone: '840000002',
          dataAdmissao: new Date(Date.UTC(2020, 0, 1)), status: 'ACTIVO', tipoContrato: 'EFECTIVO',
          regimeTrabalho: 'TEMPO_INTEGRAL', salarioBase: SALARIO_INICIAL, subsidioAlimentacao: SUBSIDIO,
          bancoBanco: 'Banco 708', bancoNib: NIB, bancoTitular: 'Colaborador 708', nivelAcesso: 'USUARIO',
        },
      })
    ).id;

    // Falha no COMMIT, só para o cliente reservado (ver cabeçalho, ponto 1).
    await db.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION falha_commit_708() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'falha injectada no COMMIT (#708)'; END $$`);
    await db.$executeRawUnsafe(`
      CREATE CONSTRAINT TRIGGER falha_commit_708_fatura AFTER INSERT ON "Fatura"
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
      WHEN (NEW."clienteId" = '${clienteFalhaId}') EXECUTE FUNCTION falha_commit_708()`);
  }, 240_000);

  afterAll(async () => {
    if (!db) return;
    await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS falha_commit_708_fatura ON "Fatura"');
    await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS falha_commit_708()');
  });

  // ── 1. Mesma tx ──────────────────────────────────────────────────────────────────────────────

  it('1a. emitir uma factura grava UM AuditLog Fatura/EMITIR com o autor, o tenant e as linhas', async () => {
    const f = await emitirFaturaPara(ctx, clienteId);
    const r = await umRegisto('Fatura', f.id, 'EMITIR');
    expect(r.action).toBe('CREATE');
    expect(r.keycloakSub).toBe(`kc-trilho-708-a-${TS}`);
    expect(r.data.after.numero).toBe(f.numero);
    expect(r.data.after.linhas, 'as linhas vão no registo do documento').toHaveLength(1);
    // ADR-0015 §3: dinheiro de documento fiscal não é PII — fica em claro.
    expect(dec(r.data.after.total).toFixed(2)).toBe('1160.00');
    expect(dec(r.data.after.linhas[0].total).toFixed(2)).toBe('1160.00');
  });

  it('1b. falha no COMMIT da emissão (depois do trilho) → nem factura nem AuditLog', async () => {
    const auditAntes = await db.auditLog.count({ where: { tenantId: TENANT, entity: 'Fatura' } });
    const faturasAntes = await db.fatura.count({ where: { tenantId: TENANT } });

    let erro: unknown;
    try {
      await emitirFaturaPara(ctx, clienteFalhaId);
    } catch (e) {
      erro = e;
    }
    expect(String((erro as Error)?.message ?? erro), 'a falha tem de vir do COMMIT').toContain('falha injectada no COMMIT');

    expect(await db.fatura.count({ where: { tenantId: TENANT } }), 'factura desfeita').toBe(faturasAntes);
    await assentar();
    expect(
      await db.auditLog.count({ where: { tenantId: TENANT, entity: 'Fatura' } }),
      'o trilho foi desfeito com a factura (mesma tx)',
    ).toBe(auditAntes);
  });

  // ── 2. Pagamento, NC e ND ────────────────────────────────────────────────────────────────────

  it('2a. registarPagamento grava Fatura/PAGAR com o antes e o depois', async () => {
    const f = await emitirFaturaPara(ctx, clienteId);
    await noCtx(ctx, () =>
      fat.registarPagamento(
        { faturaId: f.id, valor: 1160, dataPagamento: new Date(), formaPagamento: 'TRANSFERENCIA_BANCARIA', contaBancariaId } as any,
        ctx,
      ),
    );
    const r = await umRegisto('Fatura', f.id, 'PAGAR');
    expect(r.action).toBe('UPDATE');
    expect(r.data.before.status).toBe('EMITIDA');
    expect(r.data.after.status).toBe('PAGA');
    expect(dec(r.data.after.totalPago).toFixed(2)).toBe('1160.00');
  });

  it('2b. emitir NC grava NotaCredito/EMITIR; emitir ND grava NotaDebito/EMITIR', async () => {
    const f = await emitirFaturaPara(ctx, clienteId);
    const nc: any = await noCtx(ctx, () =>
      fat.emitirNotaCredito(
        val.EmitirNotaCreditoSchema.parse({
          faturaOriginalId: f.id,
          motivo: 'Devolução parcial',
          dataEmissao: new Date(),
          linhas: [{ descricao: 'Artigo devolvido', quantidade: 1, precoUnitario: 100, taxaIva: 0.16 }],
        }),
        ctx,
      ),
    );
    const rnc = await umRegisto('NotaCredito', nc.id, 'EMITIR');
    expect(rnc.action).toBe('CREATE');
    expect(rnc.data.after.numero).toBe(nc.numero);

    const nd: any = await noCtx(ctx, () =>
      fat.emitirNotaDebito(
        val.EmitirNotaDebitoSchema.parse({
          clienteId,
          motivo: 'Débito adicional',
          dataEmissao: new Date(),
          linhas: [{ descricao: 'Débito', quantidade: 1, precoUnitario: 1000, taxaIva: 0.16 }],
        }) as any,
        ctx,
      ),
    );
    const rnd = await umRegisto('NotaDebito', nd.id, 'EMITIR');
    expect(rnd.action).toBe('CREATE');
    expect(rnd.data.after.numero).toBe(nd.numero);
  });

  // ── 3. Caixa ─────────────────────────────────────────────────────────────────────────────────

  it('3. abrir, sangria, reforço, venda POS em dinheiro e fechar — cada acto no trilho', async () => {
    const sessao: any = await noCtx(ctx, () => caixa.abrirSessao({ fundoInicial: 1000 } as any, ctx));
    await umRegisto('SessaoCaixa', sessao.id, 'ABRIR');
    const abertura = await db.movimentoCaixa.findFirst({ where: { sessaoCaixaId: sessao.id, tipo: 'ABERTURA' } });
    await umRegisto('MovimentoCaixa', abertura.id, 'ABRIR');

    const sangria: any = await noCtx(ctx, () =>
      caixa.registarSangria({ sessaoCaixaId: sessao.id, valor: 150, motivo: 'Depósito' }, ctx),
    );
    expect(dec((await umRegisto('MovimentoCaixa', sangria.id, 'SANGRIA')).data.after.valor).toFixed(2)).toBe('150.00');
    const reforco: any = await noCtx(ctx, () =>
      caixa.registarReforco({ sessaoCaixaId: sessao.id, valor: 80, motivo: 'Trocos' }, ctx),
    );
    await umRegisto('MovimentoCaixa', reforco.id, 'REFORCO');

    // Venda POS em dinheiro: 1 × 100 @16 % = 116,00.
    const sessaoPOS = await db.sessaoPOS.create({
      data: { tenantId: TENANT, vendedorId: USER, sessaoCaixaId: sessao.id, status: 'ABERTA' },
    });
    const venda: any = await noCtx(ctx, () =>
      vendaService.criar(
        CreateVendaSchema.parse({
          origem: 'POS',
          vendedorId: USER,
          sessaoPOSId: sessaoPOS.id,
          sessaoCaixaId: sessao.id,
          localizacaoOrigemId: localizacaoId,
          itens: [{ produtoId, nomeProduto: 'Produto 708', quantidade: 1, precoUnitario: 100, desconto: 0, taxaIva: 0.16 }],
          pagamentos: [{ tipo: 'DINHEIRO', valor: 116 }],
        }),
        ctx,
      ),
    );
    const movVenda = await db.movimentoCaixa.findFirst({
      where: { tenantId: TENANT, sessaoCaixaId: sessao.id, tipo: 'VENDA', documentoOrigemId: venda.id },
    });
    expect(movVenda, 'movimento de caixa da venda').not.toBeNull();
    await umRegisto('MovimentoCaixa', movVenda.id, 'VENDA');
    // E a Factura-Recibo da venda POS também entra (emitirDocumentoEmTx).
    const vendaGravada = await db.venda.findFirst({ where: { id: venda.id } });
    await umRegisto('Fatura', vendaGravada.faturaId, 'EMITIR');

    await noCtx(ctx, () => caixa.fecharSessao({ sessaoCaixaId: sessao.id, fundoFinal: 1046 }, ctx));
    const fecho = await umRegisto('SessaoCaixa', sessao.id, 'FECHAR');
    expect(fecho.data.before.status).toBe('ABERTA');
    expect(fecho.data.after.status).toBe('FECHADA');
    const movFecho = await db.movimentoCaixa.findFirst({ where: { sessaoCaixaId: sessao.id, tipo: 'FECHAMENTO' } });
    expect(movFecho, 'movimento de fecho').not.toBeNull();
    await umRegisto('MovimentoCaixa', movFecho.id, 'FECHAR');
  }, 60_000);

  // ── 4. Payroll ───────────────────────────────────────────────────────────────────────────────

  it('4. processar, aprovar e pagar a folha — FolhaPagamento e cada Payroll no trilho', async () => {
    // Pagamento em numerário: sai de uma caixa aberta do mesmo responsável.
    const sessao: any = await noCtx(ctx, () => caixa.abrirSessao({ fundoInicial: 100_000 } as any, ctx));
    const { folhaId } = await noCtx(ctx, () => payroll.processarFolhaMes({ mes: 1, ano: 2025 }, ctx)) as any;
    const proc = await umRegisto('FolhaPagamento', folhaId, 'PROCESSAR');
    expect(proc.action).toBe('CREATE');
    const pr = await db.payroll.findFirst({ where: { tenantId: TENANT, folhaId, colaboradorId } });
    expect(pr, 'payroll do colaborador').not.toBeNull();
    await umRegisto('Payroll', pr.id, 'CALCULAR');

    await noCtx(ctx, () => payroll.marcarProcessada(folhaId, ctx));
    const apr = await umRegisto('FolhaPagamento', folhaId, 'APROVAR');
    expect(apr.data.after.status).toBe('PROCESSADO');
    expect((await umRegisto('Payroll', pr.id, 'APROVAR')).data.after.status).toBe('PROCESSADO');

    await noCtx(ctx, () => payroll.marcarPaga({ folhaId, dataPagamento: new Date(), formaPagamento: 'NUMERARIO' }, ctx));
    const pag = await umRegisto('FolhaPagamento', folhaId, 'PAGAR');
    expect(pag.data.after.status).toBe('PAGO');
    expect((await umRegisto('Payroll', pr.id, 'PAGAR')).data.after.status).toBe('PAGO');

    const movPag = await db.movimentoCaixa.findFirst({ where: { sessaoCaixaId: sessao.id, documentoOrigemId: folhaId } });
    expect(movPag, 'saída de caixa do pagamento em numerário').not.toBeNull();
    await umRegisto('MovimentoCaixa', movPag.id, 'PAGAMENTO');
  }, 90_000);

  // ── 5. Colaborador ───────────────────────────────────────────────────────────────────────────

  it('5. editar o salarioBase grava AuditLog Colaborador com salário, subsídios, NIB, NISS, NUIT e BI redigidos', async () => {
    await noCtx(ctx, () => colaboradores.actualizar(colaboradorId, { salarioBase: SALARIO_NOVO } as any, ctx));
    const c = await db.colaborador.findFirst({ where: { id: colaboradorId } });
    expect(dec(c.salarioBase).toFixed(2), 'a edição gravou').toBe(String(SALARIO_NOVO));

    await assentar();
    const rs = await trilho('Colaborador', colaboradorId);
    const upd = rs.filter((r: any) => r.action === 'UPDATE');
    expect(upd, 'um registo da edição').toHaveLength(1);
    const r = upd[0];
    expect(r.tenantId).toBe(TENANT);
    expect(r.userId).toBe(USER);
    for (const lado of ['before', 'after'] as const) {
      for (const chave of ['salarioBase', 'subsidioAlimentacao', 'bancoNib', 'bancoTitular', 'niss', 'nuit', 'bi']) {
        expect(r.data[lado][chave], `${lado}.${chave}`).toBe('[REDACTED]');
      }
      // #834 / ADR-0054: nome e contactos do Colaborador também são redigidos; o código continua legível.
      for (const chave of ['nome', 'email', 'telefone']) {
        expect(r.data[lado][chave], `${lado}.${chave}`).toBe('[REDACTED]');
      }
      expect(r.data[lado].codigo).toBe(`COL-708-${TS}`);
    }
    const json = JSON.stringify(r.data);
    for (const segredo of [SALARIO_INICIAL, '61234', '73519', SUBSIDIO, NIB, NISS, BI_COLAB]) {
      expect(json, `«${segredo}» em claro no trilho`).not.toContain(segredo);
    }
  });

  // ── 6. Sem duplicados ────────────────────────────────────────────────────────────────────────

  it('6. um acto = um registo: nenhum registo dos modelos explícitos sem `operacao` (a extensão não os grava)', async () => {
    const f = await emitirFaturaPara(ctx, clienteId);
    await noCtx(ctx, () =>
      fat.registarPagamento(
        { faturaId: f.id, valor: 500, dataPagamento: new Date(), formaPagamento: 'TRANSFERENCIA_BANCARIA', contaBancariaId } as any,
        ctx,
      ),
    );
    await assentar();
    const daFatura = await trilho('Fatura', f.id);
    expect(daFatura.map((r: any) => `${r.action}:${r.data?.operacao}`)).toEqual(['CREATE:EMITIR', 'UPDATE:PAGAR']);

    const todos = await db.auditLog.findMany({ where: { tenantId: TENANT, entity: { in: EXPLICITOS } } });
    expect(todos.length, 'o tenant tem trilho dos modelos explícitos').toBeGreaterThan(10);
    const semOperacao = todos.filter((r: any) => !r.data?.operacao);
    expect(semOperacao.map((r: any) => `${r.entity}:${r.action}`), 'registos da extensão (duplicados)').toEqual([]);
    const chaves = todos.map((r: any) => `${r.entity}:${r.entityId}:${r.data.operacao}`);
    expect(chaves.length - new Set(chaves).size, 'o mesmo acto registado duas vezes').toBe(0);
  });

  // ── 7. Isolamento ────────────────────────────────────────────────────────────────────────────

  it('7. o AuditLog leva o tenant de quem agiu, nunca o de outro', async () => {
    const fB = await emitirFaturaPara(ctxB, clienteBId);
    const rB = await umRegisto('Fatura', fB.id, 'EMITIR', ctxB);
    expect(rB.userId).toBe(USER_B);
    expect(await trilho('Fatura', fB.id, TENANT), 'a factura de B não aparece no trilho de A').toEqual([]);

    const fA = await emitirFaturaPara(ctx, clienteId);
    expect(await trilho('Fatura', fA.id, TENANT_B), 'a factura de A não aparece no trilho de B').toEqual([]);
    const tenantsDoA = await db.auditLog.findMany({ where: { entityId: fA.id }, select: { tenantId: true } });
    expect(new Set(tenantsDoA.map((r: any) => r.tenantId))).toEqual(new Set([TENANT]));
  });
});
