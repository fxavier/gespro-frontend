/**
 * Oráculo da issue #720 — as acções fiscais críticas recusam quem não tem a permissão.
 *
 * Contra Postgres real (Testcontainers), pela Server Action REAL (`createSafeAction` inteiro),
 * com as permissões dos papéis de sistema do seed (`SYSTEM_ROLES` de `prisma/seed/rbac.ts`,
 * não uma lista escrita aqui). A matriz aprovada (`MATRIZ`, abaixo):
 *
 *   acção                 OPERADOR        LEITURA
 *   emitirFatura          SEM_PERMISSAO   SEM_PERMISSAO
 *   emitirNotaCredito     SEM_PERMISSAO   SEM_PERMISSAO
 *   criarVenda (POS)      ok              SEM_PERMISSAO
 *   fecharPeriodo         SEM_PERMISSAO   SEM_PERMISSAO
 *   apurarIvaAction       SEM_PERMISSAO   SEM_PERMISSAO
 *
 * Cada recusa não escreve NADA no tenant (fotografia antes/depois).
 *
 * DECISÃO HUMANA (#720, 2026-12-08) sobre a venda POS: «o OPERADOR OPERA o POS — vender e
 * emitir a Factura-Recibo é o trabalho dele». `criarVenda` passou a exigir `pos:operar` (a
 * permissão do ecrã /pos e das outras actions do POS) em vez de `vendas:criar`. O furo que isso
 * fecha tem caso próprio: uma sessão com `vendas:criar` mas SEM `pos:operar` → SEM_PERMISSAO.
 *
 * Os inputs são VÁLIDOS e apontam para dados reais do tenant (cliente, factura original,
 * período, sessão POS, produto com stock): o controlo positivo no fim corre as mesmas chamadas
 * com a sessão do ADMIN e mostra que passam a porta — a única coisa que travou o OPERADOR e o
 * LEITURA foi a permissão, não um input partido. Sem o controlo, um teste negativo passaria
 * com qualquer erro.
 *
 * A sessão (`@/lib/auth`) é o único duplo, mutável por `vi.hoisted`; `next/cache` dobrado
 * porque o `updateTag` exige um pedido Next. Tudo o resto é real.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo verificador (doutrina docs/agentic/00-doutrina-loop-e-grafo.md); um agente autor
 * que o altere para passar é BLOCKER.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { randomInt, randomUUID } from 'node:crypto';
import { SYSTEM_ROLES } from '../../prisma/seed/rbac';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

type Papel = 'ADMIN' | 'OPERADOR' | 'LEITURA';

const h = vi.hoisted(() => ({
  sessao: null as null | {
    user: { id: string; tenantId: string; permissions: string[]; acesso: 'aberto'; emailVerificado: boolean };
  },
}));
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => h.sessao) }));
vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
  unstable_cache: (fn: unknown) => fn,
}));

type Resultado = { ok: boolean; data?: any; error?: { code: string; message: string } };

function permissoesDoPapel(papel: Papel): string[] {
  const r = SYSTEM_ROLES.find((s) => s.nome === papel);
  if (!r) throw new Error(`papel ${papel} não existe no seed`);
  return [...r.permissionCodes];
}

describe.skipIf(skip)('#720 — acções fiscais críticas recusam OPERADOR e LEITURA — DB efémera', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let accoes: Record<string, (input: unknown) => Promise<Resultado>>;

  // NUIT/ids aleatórios: dois arranques no mesmo milissegundo não colidem (#783).
  const sufixo = `${Date.now().toString(36)}${randomUUID().slice(0, 6)}`;
  const TENANT = `tenant-rbac720-${sufixo}`;
  // CreateVendaSchema exige cuid em vendedorId: forma `c` + alfanuméricos.
  const USER_ID = `crbac720${sufixo.replace(/[^a-z0-9]/g, '')}`;

  const ref = {} as {
    clienteId: string;
    produtoId: string;
    localizacaoId: string;
    sessaoCaixaId: string;
    sessaoPOSId: string;
    faturaOriginalId: string;
    periodoId: string;
  };

  function sessaoComo(papel: Papel) {
    h.sessao = {
      user: { id: USER_ID, tenantId: TENANT, permissions: permissoesDoPapel(papel), acesso: 'aberto', emailVerificado: true },
    };
  }

  /** Tudo o que estas acções podem escrever, só deste tenant. */
  async function fotografia() {
    const w = { where: { tenantId: TENANT } };
    const series = await db.serieDocumento.findMany({ ...w, select: { tipo: true, ano: true, proximoNumero: true }, orderBy: [{ tipo: 'asc' }, { ano: 'asc' }] });
    const periodos = await db.periodoContabil.findMany({ ...w, select: { id: true, estado: true }, orderBy: { id: 'asc' } });
    const saldos = await db.saldoStock.findMany({ ...w, select: { id: true, saldo: true, saldoReservado: true }, orderBy: { id: 'asc' } });
    return {
      faturas: await db.fatura.count(w),
      linhasFatura: await db.linhaFatura.count(w),
      notasCredito: await db.notaCredito.count(w),
      linhasNotaCredito: await db.linhaNotaCredito.count(w),
      vendas: await db.venda.count(w),
      lancamentos: await db.lancamento.count(w),
      apuramentosIva: await db.apuramentoIva.count(w),
      movimentosCaixa: await db.movimentoCaixa.count(w),
      movimentosStock: await db.movimentoStock.count(w),
      auditoria: await db.auditLog.count(w),
      series: series.map((s: any) => `${s.tipo}/${s.ano}:${s.proximoNumero}`),
      periodos: periodos.map((p: any) => `${p.id}:${p.estado}`),
      saldos: saldos.map((s: any) => `${s.id}:${s.saldo}:${s.saldoReservado}`),
    };
  }

  /** As cinco chamadas, com input válido sobre dados reais. */
  const CASOS: Array<{ accao: string; permissao: string; input: () => unknown }> = [
    {
      accao: 'emitirFatura',
      permissao: 'faturacao:fatura:emitir',
      input: () => ({
        clienteId: ref.clienteId,
        dataEmissao: new Date(),
        dataVencimento: new Date(Date.now() + 30 * 86_400_000),
        linhas: [{ descricao: 'Serviço #720', quantidade: 1, precoUnitario: 1000, taxaIva: 0.16 }],
      }),
    },
    {
      accao: 'emitirNotaCredito',
      permissao: 'faturacao:nc:emitir',
      input: () => ({
        faturaOriginalId: ref.faturaOriginalId,
        motivo: 'Correcção #720',
        dataEmissao: new Date(),
        linhas: [{ descricao: 'Serviço #720', quantidade: 1, precoUnitario: 100, taxaIva: 0.16 }],
      }),
    },
    {
      accao: 'criarVenda',
      permissao: 'pos:operar',
      input: () => ({
        origem: 'POS',
        vendedorId: USER_ID,
        sessaoPOSId: ref.sessaoPOSId,
        sessaoCaixaId: ref.sessaoCaixaId,
        localizacaoOrigemId: ref.localizacaoId,
        itens: [{ produtoId: ref.produtoId, nomeProduto: 'Artigo #720', quantidade: 1, precoUnitario: 1000, desconto: 0, taxaIva: 0.16 }],
        pagamentos: [{ tipo: 'DINHEIRO', valor: 1160 }],
      }),
    },
    // Fechar e apurar por último: no controlo positivo, o apuramento tranca o período a
    // documentos novos (PERIODO_IVA_APURADO).
    { accao: 'fecharPeriodo', permissao: 'financas:fechar_periodo', input: () => ({ id: ref.periodoId }) },
    { accao: 'apurarIvaAction', permissao: 'financas:iva:apurar', input: () => ({ periodoId: ref.periodoId }) },
  ];

  async function correr(accao: string, input: unknown): Promise<Resultado> {
    const fn = accoes[accao];
    expect(typeof fn, `Server Action ${accao} existe`).toBe('function');
    return fn(input);
  }

  function sessaoComPermissoes(permissions: string[]) {
    h.sessao = { user: { id: USER_ID, tenantId: TENANT, permissions, acesso: 'aberto', emailVerificado: true } };
  }

  async function esperarRecusa(quem: string, caso: (typeof CASOS)[number]) {
    const antes = await fotografia();
    const r = await correr(caso.accao, caso.input());
    expect(r.ok, `${quem} × ${caso.accao}: tinha de ser recusado`).toBe(false);
    expect(r.error?.code, `${quem} × ${caso.accao}: ${r.error?.message}`).toBe('SEM_PERMISSAO');
    expect(await fotografia(), `${quem} × ${caso.accao}: nada escrito`).toEqual(antes);
  }

  /** Matriz aprovada (ver cabeçalho). Só o OPERADOR × criarVenda passa — decisão humana #720. */
  const MATRIZ: Record<'OPERADOR' | 'LEITURA', Record<string, 'ok' | 'SEM_PERMISSAO'>> = {
    OPERADOR: {
      emitirFatura: 'SEM_PERMISSAO',
      emitirNotaCredito: 'SEM_PERMISSAO',
      criarVenda: 'ok',
      fecharPeriodo: 'SEM_PERMISSAO',
      apurarIvaAction: 'SEM_PERMISSAO',
    },
    LEITURA: {
      emitirFatura: 'SEM_PERMISSAO',
      emitirNotaCredito: 'SEM_PERMISSAO',
      criarVenda: 'SEM_PERMISSAO',
      fecharPeriodo: 'SEM_PERMISSAO',
      apurarIvaAction: 'SEM_PERMISSAO',
    },
  };

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
    const caixa = await import('@/server/services/financas/caixa.service');
    const fat = await import('@/server/services/financas/faturacao.service');
    const val = await import('@/lib/validations/faturacao');
    accoes = {
      ...((await import('@/server/actions/faturacao.actions')) as any),
      ...((await import('@/server/actions/contabilidade.actions')) as any),
      ...((await import('@/server/actions/financas-iva.actions')) as any),
      ...((await import('@/server/actions/vendas.actions')) as any),
    };

    const ctx = { tenantId: TENANT, userId: USER_ID };
    await db.tenant.create({
      data: { id: TENANT, nome: 'Tenant #720', slug: `rbac720-${sufixo}`, nuit: String(randomInt(100_000_000, 999_999_999)) },
    });
    await db.user.create({
      data: { id: USER_ID, tenantId: TENANT, email: `rbac720-${sufixo}@test.mz`, nome: 'Utilizador #720', keycloakSub: `kc-rbac720-${sufixo}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });
    await db.configuracaoFiscal.create({ data: { tenantId: TENANT, regimeIva: 'NORMAL' } });

    const categoria = await db.categoriaProduto.create({ data: { tenantId: TENANT, nome: 'Mercadorias' } });
    const loc = await db.localizacao.create({
      data: { tenantId: TENANT, codigo: `ARM-720-${sufixo}`, nome: 'Armazém', tipo: 'ARMAZEM', ativa: true },
    });
    const produto = await db.produto.create({
      data: {
        tenantId: TENANT,
        sku: `SKU-720-${sufixo}`,
        nome: 'Artigo #720',
        categoriaId: categoria.id,
        unidadeMedida: 'UN',
        precoVenda: 1000,
        precoCompra: 700,
        margemLucro: 0.3,
        taxaIva: 0.16,
      },
    });
    await db.saldoStock.create({
      data: { tenantId: TENANT, produtoId: produto.id, varianteProdutoId: '', localizacaoId: loc.id, saldo: 100, saldoReservado: 0 },
    });
    const cliente = await db.cliente.create({
      data: {
        tenantId: TENANT,
        nome: 'Cliente #720',
        tipo: 'JURIDICA',
        nuit: String(randomInt(400_000_000, 499_999_999)),
        email: `cliente-720-${sufixo}@test.mz`,
        telefone: '840000720',
        codigo: `CLI-720-${sufixo}`,
      },
    });

    h.sessao = { user: { id: USER_ID, tenantId: TENANT, permissions: [], acesso: 'aberto', emailVerificado: true } };
    const sc: any = await runCtx(ctx, () => caixa.abrirSessao({ fundoInicial: 5000 }, ctx));
    const sp = await db.sessaoPOS.create({ data: { tenantId: TENANT, vendedorId: USER_ID, sessaoCaixaId: sc.id, status: 'ABERTA' } });

    // Factura original (para a NC) e o período em que ela lançou (para fechar/apurar).
    const hoje = new Date();
    const original: any = await runCtx(ctx, () =>
      fat.emitirFatura(
        val.EmitirFaturaSchema.parse({
          clienteId: cliente.id,
          dataEmissao: hoje,
          dataVencimento: new Date(hoje.getTime() + 30 * 86_400_000),
          linhas: [{ descricao: 'Original #720', quantidade: 5, precoUnitario: 1000, taxaIva: 0.16 }],
        }),
        ctx,
      ),
    );
    const lanc = await db.lancamento.findFirst({ where: { tenantId: TENANT, id: original.lancamentoId } });
    expect(lanc?.periodoId, 'pré-condição: a factura original lançou num período').toBeTruthy();
    h.sessao = null;

    Object.assign(ref, {
      clienteId: cliente.id,
      produtoId: produto.id,
      localizacaoId: loc.id,
      sessaoCaixaId: sc.id,
      sessaoPOSId: sp.id,
      faturaOriginalId: original.id,
      periodoId: lanc.periodoId,
    });
  }, 120_000);

  // ── Matriz OPERADOR / LEITURA ───────────────────────────────────────────────

  for (const papel of ['OPERADOR', 'LEITURA'] as const) {
    for (const caso of CASOS) {
      if (MATRIZ[papel][caso.accao] === 'SEM_PERMISSAO') {
        it(`${papel} × ${caso.accao} → SEM_PERMISSAO, nada escrito`, async () => {
          sessaoComo(papel);
          await esperarRecusa(papel, caso);
        });
      } else {
        // Decisão humana #720: «o OPERADOR OPERA o POS — vender e emitir a Factura-Recibo é o
        // trabalho dele». Afirmação positiva explícita: a venda é gravada, com o documento.
        it(`${papel} × ${caso.accao} → ok: vende no POS e emite a Factura-Recibo (decisão #720)`, async () => {
          sessaoComo(papel);
          const antes = await fotografia();
          const r = await correr(caso.accao, caso.input());
          expect(r.ok, `${papel} × ${caso.accao}: ${r.error?.code} ${r.error?.message}`).toBe(true);
          const depois = await fotografia();
          expect(depois.vendas).toBe(antes.vendas + 1);
          expect(depois.faturas, 'a Factura-Recibo da venda POS').toBe(antes.faturas + 1);
        });
      }
    }
  }

  it('o furo fechado: sessão com `vendas:criar` mas SEM `pos:operar` → criarVenda SEM_PERMISSAO, nada escrito', async () => {
    // O OPERADOR do seed sem `pos:operar`: continua a ter `vendas:criar` (pré-condição).
    const perms = permissoesDoPapel('OPERADOR').filter((p) => p !== 'pos:operar');
    expect(perms, 'pré-condição: a sessão tem vendas:criar').toContain('vendas:criar');
    expect(perms, 'pré-condição: a sessão não tem pos:operar').not.toContain('pos:operar');
    sessaoComPermissoes(perms);
    await esperarRecusa('vendas:criar sem pos:operar', CASOS.find((c) => c.accao === 'criarVenda')!);
  });

  it('a matriz bate com o seed: os únicos pares com a permissão são os «ok» da matriz (OPERADOR × criarVenda)', () => {
    const comPermissao = (['OPERADOR', 'LEITURA'] as const).flatMap((p) =>
      CASOS.filter((c) => permissoesDoPapel(p).includes(c.permissao)).map((c) => `${p} × ${c.accao}`),
    );
    const okNaMatriz = (['OPERADOR', 'LEITURA'] as const).flatMap((p) =>
      CASOS.filter((c) => MATRIZ[p][c.accao] === 'ok').map((c) => `${p} × ${c.accao}`),
    );
    expect(comPermissao).toEqual(['OPERADOR × criarVenda']);
    expect(okNaMatriz).toEqual(comPermissao);
  });

  // ── Controlo positivo: com as permissões do ADMIN, as mesmas chamadas passam a porta ──

  it('controlo: ADMIN com os mesmos inputs passa a porta e a acção corre (os inputs são bons)', async () => {
    const antes = await fotografia();
    for (const caso of CASOS) {
      sessaoComo('ADMIN');
      const r = await correr(caso.accao, caso.input());
      expect(r.ok, `${caso.accao} como ADMIN: ${r.error?.code} ${r.error?.message}`).toBe(true);
    }
    const depois = await fotografia();
    expect(depois.faturas, 'emitirFatura (+1) e a Factura-Recibo da venda POS (+1)').toBe(antes.faturas + 2);
    expect(depois.notasCredito).toBe(antes.notasCredito + 1);
    expect(depois.vendas).toBe(antes.vendas + 1);
    expect(depois.apuramentosIva).toBe(antes.apuramentosIva + 1);
  });
});
