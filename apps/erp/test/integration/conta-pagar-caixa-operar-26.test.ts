/**
 * Teste de integração — pagamento de conta a pagar em NUMERÁRIO exige `caixa:operar` (spec 26, ADR-0051 §1,
 * nó 1.6). ORÁCULO do nó 1.6-v, escrito pelo verificador; quem implementa não altera este ficheiro.
 *
 * Lacuna: `contaPagarService.registarPagamento` regista um MovimentoCaixa PAGAMENTO na sessão do utilizador
 * sem conferir `caixa:operar` — com o módulo CAIXA desligado (permissão efectiva sem `caixa:*`), um
 * utilizador com `compras:pagamento:registar` continuava a tirar dinheiro do caixa. A regra é a do
 * recebimento de factura (`faturacao.service` → `exigirPermissaoDoMeio`) e do pagamento da folha
 * (`payroll.service`): numerário sem `caixa:operar` em `ctx.permissions` → `BusinessRuleError`
 * `MEIO_PAGAMENTO_SEM_PERMISSAO`, conferido ANTES de qualquer escrita.
 *
 * Casos:
 *   a. NUMERARIO com `ctx.permissions` sem `caixa:operar` → MEIO_PAGAMENTO_SEM_PERMISSAO; nenhum Pagamento,
 *      nenhum MovimentoCaixa, nenhum lançamento PAGAMENTO; a conta fica intacta.
 *   b. NUMERARIO sem `ctx.permissions` nenhuma → a mesma recusa (como `faturacao`: `permissions?.has`).
 *   c. NUMERARIO com `caixa:operar` → passa: um Pagamento, um MovimentoCaixa PAGAMENTO na sessão própria.
 *   d. TRANSFERENCIA_BANCARIA sem `caixa:operar` (com `financas:banca:escrita`) → passa, sem caixa.
 *      NOTA: hoje o conta-pagar NÃO confere `financas:banca:escrita` no bancário (o faturação confere);
 *      este oráculo não fixa essa regra — o caso (d) dá a permissão bancária para ser neutro a ela.
 *
 * Requer: Docker em execução + @testcontainers/postgresql
 * Degrada graciosamente: SKIP_INTEGRATION=true ou sem INTEGRATION_DB_URL → saltado.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

describe.skipIf(skip)('spec 26 §1 — pagamento de conta a pagar em numerário exige caixa:operar', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let svc: any; // contaPagarService

  const sufixo = Date.now();
  const TENANT = `tenant-cp26-${sufixo}`;
  const USER = `user-cp26-${sufixo}`;
  const CTX = { tenantId: TENANT, userId: USER };
  let fornecedorId: string;
  let contaBancariaId: string;
  let sessaoCaixaId: string;
  let n = 0;

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ contaPagarService: svc } = await import('@/server/services/compras/conta-pagar.service'));
    const caixa = await import('@/server/services/financas/caixa.service');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant CP 26', slug: `cp26-${sufixo}`, nuit: await nuitUnico(db) } });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `${USER}@test.mz`, nome: 'Financeiro', keycloakSub: `kc-${USER}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    const f = await db.fornecedor.create({
      data: {
        tenantId: TENANT,
        codigo: `FOR-26-${sufixo}`,
        nome: 'Fornecedor Numerário',
        tipo: 'PESSOA_JURIDICA',
        nuit: '400000026',
        email: `for-26-${sufixo}@test.mz`,
      },
    });
    fornecedorId = f.id;

    const pgc123 = await db.contaPGC.findFirst({ where: { tenantId: TENANT, codigo: '123' } });
    expect(pgc123, 'ContaPGC 123 no bootstrap').not.toBeNull();
    const cb = await db.contaBancaria.create({
      data: {
        tenantId: TENANT, banco: 'Banco 26', agencia: '0001', numeroConta: `CORR-26-${sufixo}`,
        tipoConta: 'CORRENTE', contaContabilId: pgc123.id, ativo: true,
      },
    });
    contaBancariaId = cb.id;

    // Sessão de caixa ABERTA do próprio utilizador: a única razão para recusar o numerário é a permissão.
    const sc: any = await runCtx(CTX, () => caixa.abrirSessao({ fundoInicial: 1000 }, CTX));
    sessaoCaixaId = sc.id;
  }, 180_000);

  async function contaAberta(): Promise<string> {
    const agora = new Date();
    const c = await db.contaPagar.create({
      data: {
        tenantId: TENANT,
        numero: `CP-26-${sufixo}-${++n}`,
        fornecedorId,
        descricao: `Conta 26 n.º ${n}`,
        valorOriginal: '500',
        valorPago: '0',
        valorRestante: '500',
        dataEmissao: agora,
        dataVencimento: new Date(agora.getTime() + 30 * 86_400_000),
        status: 'ABERTA',
      },
    });
    return c.id;
  }

  const pagar = (contaPagarId: string, forma: 'NUMERARIO' | 'TRANSFERENCIA_BANCARIA', ctx: any) =>
    runCtx(CTX, () =>
      svc.registarPagamento(
        {
          contaPagarId,
          valor: 200,
          dataPagamento: new Date(),
          formaPagamento: forma,
          ...(forma === 'NUMERARIO' ? {} : { contaBancariaId }),
        },
        ctx,
      ),
    );

  async function capturarErro(fn: () => Promise<unknown>): Promise<any> {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    throw new Error('esperava-se uma recusa, mas o pagamento passou');
  }

  const movimentosDaSessao = () =>
    db.movimentoCaixa.count({ where: { tenantId: TENANT, sessaoCaixaId, tipo: 'PAGAMENTO' } });

  async function esperarRecusaSemEscrita(ctx: any) {
    const contaId = await contaAberta();
    const movsAntes = await movimentosDaSessao();

    const e = await capturarErro(() => pagar(contaId, 'NUMERARIO', ctx));
    expect(e?.name, String(e?.stack ?? e)).toBe('BusinessRuleError');
    expect(e.code).toBe('MEIO_PAGAMENTO_SEM_PERMISSAO');

    expect(await db.pagamento.count({ where: { tenantId: TENANT, contaPagarId: contaId } }), 'Pagamento gravado').toBe(0);
    expect(await movimentosDaSessao(), 'MovimentoCaixa PAGAMENTO gravado').toBe(movsAntes);
    expect(
      await db.movimentoCaixa.count({ where: { tenantId: TENANT, documentoOrigemTipo: 'Pagamento', descricao: { contains: `Conta 26 n.º ${n}` } } }),
      'movimento de caixa desta conta',
    ).toBe(0);
    const conta = await db.contaPagar.findFirst({ where: { id: contaId, tenantId: TENANT } });
    expect(conta.status).toBe('ABERTA');
    expect(Number(String(conta.valorPago))).toBe(0);
    expect(Number(String(conta.valorRestante))).toBe(500);
  }

  it('a: NUMERARIO com ctx.permissions sem caixa:operar → MEIO_PAGAMENTO_SEM_PERMISSAO, nada escrito', async () => {
    await esperarRecusaSemEscrita({
      ...CTX,
      permissions: new Set(['compras:pagamento:registar', 'financas:banca:escrita', 'caixa:ver']),
    });
  });

  it('b: NUMERARIO sem ctx.permissions nenhuma → MEIO_PAGAMENTO_SEM_PERMISSAO, nada escrito', async () => {
    await esperarRecusaSemEscrita({ ...CTX });
  });

  it('c: NUMERARIO com caixa:operar → passa, um Pagamento e um MovimentoCaixa PAGAMENTO na sessão própria', async () => {
    const contaId = await contaAberta();
    const movsAntes = await movimentosDaSessao();

    await pagar(contaId, 'NUMERARIO', {
      ...CTX,
      permissions: new Set(['compras:pagamento:registar', 'caixa:operar']),
    });

    const pagamentos = await db.pagamento.findMany({ where: { tenantId: TENANT, contaPagarId: contaId } });
    expect(pagamentos).toHaveLength(1);
    expect(await movimentosDaSessao()).toBe(movsAntes + 1);
    const mov = await db.movimentoCaixa.findFirst({
      where: { tenantId: TENANT, documentoOrigemTipo: 'Pagamento', documentoOrigemId: pagamentos[0].id },
    });
    expect(mov, 'MovimentoCaixa do pagamento').not.toBeNull();
    expect(mov.sessaoCaixaId).toBe(sessaoCaixaId);
    const conta = await db.contaPagar.findFirst({ where: { id: contaId, tenantId: TENANT } });
    expect(conta.status).toBe('PARCIALMENTE_PAGA');
    expect(Number(String(conta.valorPago))).toBeCloseTo(200, 2);
  });

  it('d: TRANSFERENCIA_BANCARIA sem caixa:operar → passa, sem movimento de caixa', async () => {
    const contaId = await contaAberta();
    const movsAntes = await movimentosDaSessao();

    await pagar(contaId, 'TRANSFERENCIA_BANCARIA', {
      ...CTX,
      permissions: new Set(['compras:pagamento:registar', 'financas:banca:escrita']),
    });

    const pagamentos = await db.pagamento.findMany({ where: { tenantId: TENANT, contaPagarId: contaId } });
    expect(pagamentos).toHaveLength(1);
    expect(await movimentosDaSessao()).toBe(movsAntes);
  });
});
