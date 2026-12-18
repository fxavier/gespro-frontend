/**
 * Oráculo — issue #827: contas bancárias noutra moeda recebiam lançamentos em MZN sem câmbio.
 *
 * Decisão (opção 1 da issue, a mesma da #824): só há contas bancárias em meticais até haver
 * câmbio. As contas noutra moeda que já existam ficam (nada se apaga), mas são recusadas como
 * destino de qualquer recebimento ou pagamento — que são sempre em MZN.
 *
 *   - criar (action e serviço) com moeda ≠ MZN é recusado e não grava nada;
 *   - actualizar uma conta para moeda ≠ MZN é recusado; passar uma conta antiga para MZN é aceite;
 *   - `resolverContaMeioPagamento` (recebimentos de facturas, liquidação de notas, contas a
 *     pagar, payroll) recusa uma conta noutra moeda com `MOEDA_NAO_SUPORTADA`;
 *   - os meios do POS: `definirContaMeioPagamentoPOS` recusa configurá-la e
 *     `resolverContasPagamentoPOS` recusa debitar uma configuração antiga que aponte para ela.
 *
 * Sessão (`@/lib/auth`) e `next/cache` são os únicos duplos. Molde: conta-bancaria-desactivar-465.
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

const h = vi.hoisted(() => ({
  sessao: null as null | {
    user: {
      id: string;
      tenantId: string;
      permissions: string[];
      acesso: 'aberto' | 'leitura' | 'fechado';
      emailVerificado: boolean;
    };
  },
}));
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => h.sessao) }));
vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
  unstable_cache: (fn: unknown) => fn,
}));

type Resultado = { ok: boolean; data?: unknown; error?: { code: string; message: string } };

describe.skipIf(skip)('Contas bancárias só em MZN (#827) — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let contab: any; // '@/server/services/financas/contabilidade.service'
  let actions: Record<string, (input: unknown) => Promise<Resultado>>;
  let mp: any; // '@/server/services/financas/meio-pagamento.service'

  const sufixo = Date.now();
  const TENANT = `tenant-cb-827-${sufixo}`;
  const USER = `user-cb-827-${sufixo}`;
  const ctx = { tenantId: TENANT, userId: USER };
  const noCtx = <T>(fn: () => Promise<T>) => runCtx(ctx, fn);

  let pgc121: { id: string };
  let contaUsd: { id: string };
  let carteiraUsd: { id: string };

  async function capturarErro(fn: () => Promise<unknown>): Promise<any> {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    return undefined;
  }

  const pagarCom = (forma: string, contaBancariaId: string) =>
    noCtx(() => db.$transaction((tx: any) => mp.resolverContaMeioPagamento(tx, { forma, contaBancariaId }, ctx)));

  const contar = () => db.contaBancaria.count({ where: { tenantId: TENANT } });

  /** Conta noutra moeda gravada antes da #827 — só se constrói pela base. */
  const contaAntiga = (banco: string, numero: string, tipoConta: string, moeda: string) =>
    db.contaBancaria.create({
      data: {
        tenantId: TENANT,
        banco,
        agencia: '0001',
        numeroConta: `${numero}-${sufixo}`,
        tipoConta,
        moeda,
        contaContabilId: pgc121.id,
      },
    });

  const dadosNova = (numero: string, moeda?: string) => ({
    banco: 'BCI',
    agencia: '0001',
    numeroConta: `${numero}-${sufixo}`,
    tipoConta: 'CORRENTE',
    contaContabilId: pgc121.id,
    ...(moeda !== undefined ? { moeda } : {}),
  });

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    contab = await import('@/server/services/financas/contabilidade.service');
    actions = (await import('@/server/actions/contabilidade.actions')) as unknown as typeof actions;
    mp = await import('@/server/services/financas/meio-pagamento.service');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({
      data: { id: TENANT, nome: 'Tenant contas bancárias 827', slug: `cb-827-${sufixo}`, nuit: await nuitUnico(db) },
    });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `cb-827-${sufixo}@test.mz`, nome: 'Financeiro', keycloakSub: `kc-cb-827-${sufixo}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });
    pgc121 = await db.contaPGC.findFirst({ where: { tenantId: TENANT, codigo: '121' } });
    expect(pgc121, 'ContaPGC 121').not.toBeNull();

    contaUsd = await contaAntiga('Standard Bank', 'USD-001', 'CORRENTE', 'USD');
    carteiraUsd = await contaAntiga('M-Pesa', 'USD-MOVEL', 'CARTEIRA_MOVEL', 'USD');

    h.sessao = {
      user: {
        id: USER,
        tenantId: TENANT,
        permissions: ['financas:banca:contas:escrita', 'financas:leitura'],
        acesso: 'aberto',
        emailVerificado: true,
      },
    };
  }, 90_000);

  // ── Criar / actualizar ────────────────────────────────────────────────────

  it('action: criar uma conta em USD é recusado e não grava nada', async () => {
    const antes = await contar();
    const r = await actions.criarContaBancaria(dadosNova('NOVA-USD', 'USD'));
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(await contar()).toBe(antes);
  });

  it('serviço: criar uma conta em EUR → MOEDA_NAO_SUPORTADA e não grava nada', async () => {
    const antes = await contar();
    const erro = await capturarErro(() => noCtx(() => contab.criarContaBancaria(dadosNova('NOVA-EUR', 'EUR'), ctx)));
    expect(erro, 'tinha de recusar').toBeDefined();
    expect(erro.code).toBe('MOEDA_NAO_SUPORTADA');
    expect(await contar()).toBe(antes);
  });

  it('action: criar sem moeda grava MZN', async () => {
    const r = await actions.criarContaBancaria(dadosNova('NOVA-MZN'));
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const conta = await db.contaBancaria.findFirst({ where: { tenantId: TENANT, numeroConta: `NOVA-MZN-${sufixo}` } });
    expect(conta.moeda).toBe('MZN');
  });

  it('action: passar uma conta MZN para USD é recusado e a moeda fica', async () => {
    const conta = await db.contaBancaria.findFirst({ where: { tenantId: TENANT, numeroConta: `NOVA-MZN-${sufixo}` } });
    const r = await actions.atualizarContaBancaria({ id: conta.id, moeda: 'USD' });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect((await db.contaBancaria.findUnique({ where: { id: conta.id } })).moeda).toBe('MZN');

    const erro = await capturarErro(() => noCtx(() => contab.atualizarContaBancaria({ id: conta.id, moeda: 'USD' }, ctx)));
    expect(erro?.code).toBe('MOEDA_NAO_SUPORTADA');
    expect((await db.contaBancaria.findUnique({ where: { id: conta.id } })).moeda).toBe('MZN');
  });

  // ── Contas antigas noutra moeda: nunca destino de dinheiro em MZN ─────────

  it('recebimento/pagamento por transferência numa conta USD → MOEDA_NAO_SUPORTADA', async () => {
    const erro = await capturarErro(() => pagarCom('TRANSFERENCIA_BANCARIA', contaUsd.id));
    expect(erro, 'tinha de recusar').toBeDefined();
    expect(erro.code).toBe('MOEDA_NAO_SUPORTADA');
  });

  it('meio POS: configurar uma carteira em USD → MOEDA_NAO_SUPORTADA e não grava', async () => {
    const erro = await capturarErro(() =>
      noCtx(() => mp.definirContaMeioPagamentoPOS({ metodo: 'MPESA', contaBancariaId: carteiraUsd.id }, ctx)),
    );
    expect(erro, 'tinha de recusar').toBeDefined();
    expect(erro.code).toBe('MOEDA_NAO_SUPORTADA');
    expect(await db.contaMeioPagamentoPOS.count({ where: { tenantId: TENANT } })).toBe(0);
  });

  it('meio POS: uma configuração antiga para uma conta USD não é debitada em silêncio', async () => {
    await db.contaMeioPagamentoPOS.create({
      data: { tenantId: TENANT, metodo: 'MPESA', contaBancariaId: carteiraUsd.id },
    });
    const erro = await capturarErro(() => noCtx(() => db.$transaction((tx: any) => mp.resolverContasPagamentoPOS(tx, ctx))));
    expect(erro, 'tinha de recusar').toBeDefined();
    expect(erro.code).toBe('MOEDA_NAO_SUPORTADA');
    await db.contaMeioPagamentoPOS.deleteMany({ where: { tenantId: TENANT } });
  });

  it('editar uma conta antiga sem mexer na moeda continua possível', async () => {
    const r = await actions.atualizarContaBancaria({ id: contaUsd.id, agencia: '0002' });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const depois = await db.contaBancaria.findUnique({ where: { id: contaUsd.id } });
    expect(depois.agencia).toBe('0002');
    expect(depois.moeda).toBe('USD');
  });

  it('passar a conta antiga para MZN é aceite e a conta volta a receber', async () => {
    const r = await actions.atualizarContaBancaria({ id: contaUsd.id, moeda: 'MZN' });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const meio: any = await pagarCom('TRANSFERENCIA_BANCARIA', contaUsd.id);
    expect(meio.contaCodigo).toBe('121');
    expect(meio.diarioTipo).toBe('BANCO');
  });
});
