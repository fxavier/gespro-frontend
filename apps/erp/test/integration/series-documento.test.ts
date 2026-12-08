/**
 * Teste de integração — séries de documento (#149, ticket 4.4)
 *
 * Contra Postgres real (Testcontainers), prova o que o duplo em memória não pode:
 *   (a) o índice parcial `SerieDocumento_activa_unica` recusa uma segunda série
 *       activa por (tenantId, tipo, ano) — é a rede de S1 por baixo do serviço;
 *   (b) duas `criarSerie` concorrentes do mesmo tipo+ano (prefixos diferentes):
 *       exactamente uma passa e a outra falha com SERIE_ACTIVA_EXISTENTE — a
 *       tranca `pg_advisory_xact_lock` serializa-as e a segunda vê a primeira.
 *       Sem a tranca, ambas passariam a verificação e a segunda cairia no
 *       índice parcial como P2002 (⇒ SERIE_DUPLICADA ou erro cru): código errado.
 *       Determinista (#722): o árbitro segura a MESMA advisory e só a liberta com
 *       as duas criações à espera dela.
 *   (c) N = 8 emissões de factura concorrentes, pelo núcleo real (`emitirDocumentoEmTx`):
 *       todas passam e os números são exactamente {1..N}, sem duplicados nem
 *       lacunas, e a série fica em N+1. O árbitro segura a linha da série e só a
 *       liberta com as N emissões bloqueadas — sem a numeração atómica, todas
 *       leriam o mesmo `proximoNumero`.
 *
 * Requer: Docker em execução + @testcontainers/postgresql
 * Degrada graciosamente: SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { comLinhaSegura, comTrancaSegura, criarArbitro } from './helpers/corrida';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

// A sessão é fronteira, não domínio — o módulo de faturação importa-a.
vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

/** Ano civil corrente em Africa/Maputo (UTC+2, sem hora de Verão) — oráculo próprio. */
function anoCorrenteMaputo(): number {
  return new Date(Date.now() + 2 * 3_600_000).getUTCFullYear();
}

/**
 * A audit-extension grava `SerieDocumento` em fire-and-forget: a última escrita pode chegar
 * depois de um `deleteMany` único e prender o `User`/`Tenant` por FK. Apaga até duas voltas
 * seguidas sem linhas (com uma pausa entre elas), com tecto de tentativas.
 */
async function apagarAuditoria(db: any, where: Record<string, unknown>): Promise<void> {
  let vaziasSeguidas = 0;
  for (let i = 0; i < 20 && vaziasSeguidas < 2; i += 1) {
    const { count } = await db.auditLog.deleteMany({ where });
    vaziasSeguidas = count === 0 ? vaziasSeguidas + 1 : 0;
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe.skipIf(skip)('Séries de documento — DB efémera (Testcontainers)', () => {
  let db: any;
  let arbitro: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let fat: typeof import('@/server/services/financas/faturacao.service');

  const sufixo = Date.now();
  const TENANT_A = `tenant-series-a-${sufixo}`;
  const TENANT_B = `tenant-series-b-${sufixo}`;
  const TENANT_C = `tenant-series-c-${sufixo}`;
  // O `userId` do contexto tem de existir: a audit-extension grava `AuditLog.userId` com FK
  // para `User` (sem ele, a escrita de auditoria falhava a FK em fire-and-forget).
  const USER_ID = `user-series-${sufixo}`;
  const ANO = anoCorrenteMaputo();

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    fat = await import('@/server/services/financas/faturacao.service');
    arbitro = criarArbitro();

    await db.tenant.create({
      data: { id: TENANT_A, nome: 'Tenant Séries A', slug: `series-a-${sufixo}`, nuit: await nuitUnico(db) },
    });
    await db.tenant.create({
      data: { id: TENANT_B, nome: 'Tenant Séries B', slug: `series-b-${sufixo}`, nuit: await nuitUnico(db) },
    });
    await db.user.create({
      data: { id: USER_ID, tenantId: TENANT_A, nome: 'Utilizador Séries', email: `user-series-${sufixo}@test.mz`, keycloakSub: `kc-user-series-${sufixo}` },
    });
  });

  afterAll(async () => {
    if (arbitro) await arbitro.$disconnect();
    if (!db) return;
    await db.serieDocumento.deleteMany({ where: { tenantId: { in: [TENANT_A, TENANT_B] } } });
    await apagarAuditoria(db, { OR: [{ tenantId: { in: [TENANT_A, TENANT_B] } }, { userId: USER_ID }] });
    await db.user.deleteMany({ where: { id: USER_ID } });
    await db.tenant.deleteMany({ where: { id: { in: [TENANT_A, TENANT_B] } } });
  });

  // -------------------------------------------------------------------------
  // (a) índice parcial
  // -------------------------------------------------------------------------

  it('(a) o índice parcial recusa uma 2.ª activa por tenant+tipo+ano; inactiva e outro tenant passam', async () => {
    const base = { tipo: 'NOTA_DEBITO', ano: 2024 };
    await db.serieDocumento.create({ data: { ...base, tenantId: TENANT_A, prefixo: 'ND', ativo: true } });

    // Segunda activa, prefixo diferente (o @@unique com prefixo não a apanha): só o índice parcial.
    let erro: unknown;
    try {
      await db.serieDocumento.create({ data: { ...base, tenantId: TENANT_A, prefixo: 'ND2', ativo: true } });
    } catch (e) {
      erro = e;
    }
    expect(erro).toBeDefined();
    expect((erro as { code?: string }).code).toBe('P2002');

    // Inactiva no mesmo tipo+ano: permitida.
    await db.serieDocumento.create({ data: { ...base, tenantId: TENANT_A, prefixo: 'ND3', ativo: false } });
    // Activa no mesmo tipo+ano noutro tenant: permitida.
    await db.serieDocumento.create({ data: { ...base, tenantId: TENANT_B, prefixo: 'ND', ativo: true } });

    // Reactivar a inactiva com outra activa: o índice recusa também no UPDATE.
    let erroUpdate: unknown;
    try {
      await db.serieDocumento.updateMany({
        where: { tenantId: TENANT_A, tipo: 'NOTA_DEBITO', ano: 2024, prefixo: 'ND3' },
        data: { ativo: true },
      });
    } catch (e) {
      erroUpdate = e;
    }
    expect(erroUpdate).toBeDefined();

    const activas = await db.serieDocumento.count({
      where: { tenantId: TENANT_A, tipo: 'NOTA_DEBITO', ano: 2024, ativo: true },
    });
    expect(activas).toBe(1);
  });

  // -------------------------------------------------------------------------
  // (b) concorrência no serviço
  // -------------------------------------------------------------------------

  it('(b) duas criarSerie concorrentes do mesmo tipo+ano: exactamente uma passa, a outra SERIE_ACTIVA_EXISTENTE', async () => {
    const ctx = { tenantId: TENANT_A, userId: USER_ID };
    const criar = (prefixo: string) =>
      runCtx(ctx, () => fat.criarSerie({ tipo: 'PROFORMA', prefixo, ano: ANO, numeroInicial: 1 }, ctx));

    // A mesma chave da `trancarTipoAno` do serviço (contrato observado: tenant+tipo+ano).
    const { resultados, bloqueados } = await comTrancaSegura(
      arbitro,
      (tx) =>
        tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('series:' || ${TENANT_A}::text || ':' || 'PROFORMA' || ':' || ${String(ANO)}::text, 0))`,
      2,
      () => [criar('PRA'), criar('PRB')],
    );

    const cumpridas = resultados.filter((r) => r.status === 'fulfilled');
    const rejeitadas = resultados.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(cumpridas).toHaveLength(1);
    expect(rejeitadas).toHaveLength(1);
    expect((rejeitadas[0].reason as { code?: string }).code).toBe('SERIE_ACTIVA_EXISTENTE');

    const linhas = await db.serieDocumento.findMany({
      where: { tenantId: TENANT_A, tipo: 'PROFORMA', ano: ANO },
    });
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ ativo: true, numeroInicial: 1, proximoNumero: 1, formatoNumero: '{prefixo}/{ano}/{numero:06}' });
    expect(bloqueados, 'criações bloqueadas pelo árbitro').toBeGreaterThanOrEqual(2);
  });

  // -------------------------------------------------------------------------
  // (c) numeração sem lacunas sob concorrência, pelo caminho real de emissão
  // -------------------------------------------------------------------------

  it('(c) 8 emissões de factura concorrentes → números {1..8}, sem duplicados, série em 9', async () => {
    const N = 8;
    const USER_C = `user-series-c-${sufixo}`;
    const ctx = { tenantId: TENANT_C, userId: USER_C };
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
    const { resolverPeriodo } = await import('@/server/services/financas/contabilidade.service');
    const { EmitirFaturaSchema } = await import('@/lib/validations/faturacao');

    await db.tenant.create({ data: { id: TENANT_C, nome: 'Tenant Séries C', slug: `series-c-${sufixo}`, nuit: await nuitUnico(db) } });
    await db.user.create({
      data: { id: USER_C, tenantId: TENANT_C, nome: 'Emissor', email: `${USER_C}@test.mz`, keycloakSub: `kc-${USER_C}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT_C), { timeout: 60_000 });
    const cliente = await db.cliente.create({
      data: {
        tenantId: TENANT_C, nome: 'Cliente Séries', tipo: 'JURIDICA', nuit: await nuitUnico(db),
        email: `cli-series-${sufixo}@test.mz`, telefone: '840000149', codigo: `CLI-SER-${sufixo}`,
      },
    });
    const agora = new Date();
    // O exercício e o período de hoje existem antes da corrida: o primeiro lançamento cria-os
    // (`upsert`), e essa corrida — P2002 no exercício — não é a da numeração.
    await db.$transaction((tx: any) => resolverPeriodo(tx, agora, TENANT_C, USER_C));
    const serie = await db.serieDocumento.findFirst({
      where: { tenantId: TENANT_C, tipo: 'FATURA', ano: ANO, ativo: true },
    });
    expect(serie, 'pré-condição: série FATURA do ano no bootstrap').toBeTruthy();
    expect(serie.proximoNumero, 'pré-condição: série por usar').toBe(1);

    // O núcleo real da emissão (`emitirDocumentoEmTx`, o mesmo que `emitirFatura` e o POS chamam),
    // na transacção que o `emitirFatura` lhe abre. O travão de e-mail do `emitirFatura` fica de fora:
    // o seu `await import('@/lib/auth')` (duplo do Vitest) falha ao ser carregado em paralelo por N
    // chamadas — uma corrida do carregador de módulos do Vitest, não do produto.
    const emitir = (k: number) =>
      runCtx(ctx, () =>
        db.$transaction((tx: any) =>
          fat.emitirDocumentoEmTx(
            tx,
            EmitirFaturaSchema.parse({
              clienteId: cliente.id,
              dataEmissao: agora,
              dataVencimento: new Date(agora.getTime() + 30 * 86_400_000),
              linhas: [{ descricao: `Linha ${k}`, quantidade: 1, precoUnitario: 100 + k, taxaIva: 0.16 }],
            }),
            ctx,
          ),
        ),
      );

    const { resultados, bloqueados } = await comLinhaSegura(arbitro, 'SerieDocumento', serie.id, N, () =>
      Array.from({ length: N }, (_, k) => emitir(k)),
    );

    const falhas = resultados
      .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      .map((r) => r.reason?.code ?? r.reason?.message);
    expect(falhas, 'emissões recusadas').toEqual([]);
    const faturas = await db.fatura.findMany({ where: { tenantId: TENANT_C }, select: { numero: true } });
    const seq = faturas.map((f: { numero: string }) => Number(f.numero.split('/').pop())).sort((a: number, b: number) => a - b);
    expect(seq, 'números contíguos 1..N, sem duplicados').toEqual(Array.from({ length: N }, (_, k) => k + 1));
    const depois = await db.serieDocumento.findFirst({ where: { id: serie.id } });
    expect(depois.proximoNumero, 'a série avança exactamente N').toBe(N + 1);
    expect(bloqueados, 'emissões bloqueadas pelo árbitro').toBeGreaterThanOrEqual(N);
  }, 120_000);
});
