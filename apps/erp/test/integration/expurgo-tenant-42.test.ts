/**
 * Oráculo #42 — o expurgo de registos não verificados apaga o tenant INTEIRO na base, numa só
 * transacção, e só depois do commit toca nas identidades do Keycloak.
 *
 * Decisões do humano: (1) a base primeiro, o Keycloak depois; (2) o `AuditLog` do tenant sai com
 * ele e fica uma linha em `AuditoriaPlataforma` (APAGAR, `Tenant`, código = slug, autor
 * `sistema:expurgo`, `antes` com id, criadoEm e linhas por tabela — sem e-mails nem nomes).
 *
 * O tenant nasce pelo caminho real (`registarTenant`, Keycloak dobrado — molde
 * `e2e-limpar-tenant-373.test.ts`), com lançamentos confirmados (FKs partidas → lançamento →
 * período → exercício, PGC auto-referenciado), um segundo utilizador, `AuditLog` e `Assinatura`.
 * O resíduo é medido aqui por conta própria a partir do `Prisma.dmmf` — nunca pelo código testado.
 *
 * Requer Docker. Com `SKIP_INTEGRATION=true` todos os casos saltam.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { delegateDe, type DbIntegracao } from './helpers/db';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

/** O `antes` do trilho de plataforma de um tenant apagado (Json na base). */
type AntesTenant = { id: string; linhas: Record<string, number> };

/** O que o teste de diagnóstico lê de um erro do Prisma (forma livre: é isso que ele investiga). */
type ErroPrisma = {
  name?: string;
  code?: string;
  meta?: { code?: string; driverAdapterError?: { cause?: { originalCode?: string; kind?: string } } };
};

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

const kc = vi.hoisted(() => {
  const identidades = new Map<string, { sub: string }>();
  return {
    identidades,
    procurarPorEmail: vi.fn(async (email: string) => {
      const u = identidades.get(email);
      return u ? { id: u.sub, email } : null;
    }),
    garantirUtilizador: vi.fn(async (input: { email: string }) => {
      const existente = identidades.get(input.email);
      if (existente) return { sub: existente.sub, criado: false };
      const sub = `kc-42-${identidades.size + 1}-${Date.now()}`;
      identidades.set(input.email, { sub });
      return { sub, criado: true };
    }),
    definirPalavraPasse: vi.fn(async () => {}),
    eliminarUtilizador: vi.fn(async (_sub: string) => {}),
  };
});

vi.mock('@/server/auth/keycloak', () => ({
  ErroKeycloak: class ErroKeycloak extends Error {},
  procurarPorEmail: kc.procurarPorEmail,
  garantirUtilizador: kc.garantirUtilizador,
  definirPalavraPasse: kc.definirPalavraPasse,
  eliminarUtilizador: kc.eliminarUtilizador,
}));

vi.mock('@/server/services/plataforma/assinatura.service', () => ({
  criarSubscricaoTrial: vi.fn(async () => ({ criada: false })),
}));

/** Injecção de falha: depois de o apagamento real correr, lança (a tx tem de desfazer tudo). */
const injeccao = vi.hoisted(() => ({ falharDepoisDeApagar: false }));
vi.mock('@/server/provisioning/apagar-tenant', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/server/provisioning/apagar-tenant')>();
  return {
    ...real,
    apagarTenantEmTx: vi.fn(async (tx: unknown, tenantId: string) => {
      const r = await real.apagarTenantEmTx(tx as never, tenantId);
      if (injeccao.falharDepoisDeApagar) throw new Error('falha injectada #42 depois de apagar');
      return r;
    }),
  };
});

const TS = Date.now();
const SENHA = 'Expurgo-42-Segura!';
const OITO_DIAS = 8 * 24 * 60 * 60 * 1000;
let seq = 0;

describe.skipIf(skip)('#42 — expurgo de tenants não verificados contra Postgres real', () => {
  let db: DbIntegracao;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let contab: typeof import('@/server/services/financas/contabilidade.service');
  let registarTenant: typeof import('@/server/provisioning/registo-publico').registarTenant;
  let expurgar: typeof import('@/server/services/plataforma/expurgo.service').expurgarRegistosNaoVerificados;
  let modelos: { nome: string; tabela: string }[];

  beforeAll(async () => {
    process.env.CAPTCHA_PROVIDER = 'none';
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    contab = await import('@/server/services/financas/contabilidade.service');
    ({ registarTenant } = await import('@/server/provisioning/registo-publico'));
    ({ expurgarRegistosNaoVerificados: expurgar } = await import('@/server/services/plataforma/expurgo.service'));
    const { Prisma } = await import('@prisma/client');
    modelos = Prisma.dmmf.datamodel.models
      .filter((m) => m.fields.some((f) => f.name === 'tenantId'))
      .map((m) => ({ nome: m.name, tabela: m.dbName ?? m.name }));
  });

  afterAll(async () => {
    if (db) await db.$disconnect();
  });

  beforeEach(() => {
    kc.eliminarUtilizador.mockReset();
    kc.eliminarUtilizador.mockImplementation(async () => {});
    injeccao.falharDepoisDeApagar = false;
  });

  interface Cenario {
    tenantId: string;
    slug: string;
    emails: string[];
    nomes: string[];
    subs: string[];
    users: string[];
    roles: string[];
  }

  /** Regista um tenant pelo caminho real e enche-o: lançamentos, 2.º utilizador, AuditLog, Assinatura. */
  async function tenantRegistado(opts: { recuar?: boolean } = {}): Promise<Cenario> {
    seq += 1;
    const nuit = await nuitUnico(db);
    const email = `expurgo-42.${TS}.${seq}@exemplo.mz`;
    const nomeAdmin = `Admin Quarenta-e-Dois ${seq}`;
    const r = await registarTenant(
      {
        empresa: { nome: `Expurgo 42 ${TS}-${seq}`, nuit },
        admin: { nome: nomeAdmin, email },
        senha: SENHA,
        confirmacao: SENHA,
        planoId: 'PROFISSIONAL',
        provincia: 'Maputo Cidade',
        captchaToken: 'dev',
        aceitaTermos: true,
      },
      { ip: `41.42.0.${seq}`, idempotencyKey: `chave-42-${TS}-${seq}` },
    );
    expect(r.ok, `registo: ${JSON.stringify(r)}`).toBe(true);

    const admin = (await db.user.findFirst({ where: { email }, select: { id: true, tenantId: true } }))!;
    expect(admin, 'o registo cria o utilizador').toBeTruthy();
    const tenantId = admin.tenantId as string;
    const ctx = { tenantId, userId: admin.id as string };

    // 2.º utilizador, com papel.
    const email2 = `operador-42.${TS}.${seq}@exemplo.mz`;
    const nome2 = `Operadora Expurgável ${seq}`;
    const sub2 = `kc-42-op-${TS}-${seq}`;
    kc.identidades.set(email2, { sub: sub2 });
    const op = await db.user.create({ data: { tenantId, email: email2, nome: nome2, keycloakSub: sub2 } });
    const papel = (await db.role.findFirst({ where: { tenantId }, select: { id: true } }))!;
    await db.userRole.create({ data: { userId: op.id, roleId: papel.id } });

    await db.auditLog.create({
      data: { tenantId, userId: admin.id, action: 'CREATE', entity: 'Teste42', entityId: `x-${seq}`, data: { email } },
    });
    // O registo já pode ter criado a Assinatura (trial); garante que existe.
    if ((await db.assinatura.count({ where: { tenantId } })) === 0) {
      await db.assinatura.create({
        data: { tenantId, planoAssinatura: 'PROFISSIONAL', trialFim: new Date(Date.now() + OITO_DIAS) },
      });
    }

    let doc = 0;
    for (const [debito, credito, valor] of [
      ['111', '711', '1000'],
      ['622', '111', '300'],
    ] as const) {
      await runCtx(ctx, () =>
        db.$transaction((tx) =>
          contab.registarLancamentoContabilistico(
            tx,
            {
              data: new Date(),
              diarioTipo: 'OPERACOES',
              origem: 'AJUSTE',
              documentoOrigemId: `doc-42-${seq}-${++doc}`,
              documentoOrigemTipo: 'Teste42',
              historico: `Teste 42 ${debito}/${credito} ${valor}`,
              partidas: [
                { contaCodigo: debito, tipo: 'DEBITO', valor },
                { contaCodigo: credito, tipo: 'CREDITO', valor },
              ],
            },
            ctx,
          ),
        ),
      );
    }

    if (opts.recuar) {
      await db.tenant.update({ where: { id: tenantId }, data: { createdAt: new Date(Date.now() - OITO_DIAS) } });
    }

    const t = (await db.tenant.findUnique({ where: { id: tenantId }, select: { slug: true } }))!;
    const us = await db.user.findMany({ where: { tenantId }, select: { id: true, keycloakSub: true, email: true, nome: true } });
    const roles = (await db.role.findMany({ where: { tenantId }, select: { id: true } })).map((x) => x.id);
    return {
      tenantId,
      slug: t.slug,
      emails: us.map((u) => u.email),
      nomes: us.map((u) => u.nome),
      subs: us.map((u) => u.keycloakSub),
      users: us.map((u) => u.id),
      roles,
    };
  }

  /** Contagem por TABELA com `tenantId` + junções sem `tenantId` (pelos ids lidos antes) + o Tenant. */
  async function contagens(c: Pick<Cenario, 'tenantId' | 'users' | 'roles'>) {
    const n: Record<string, number> = {};
    for (const m of modelos) {
      const k = await delegateDe(db, m.nome).count({ where: { tenantId: c.tenantId } });
      if (k > 0) n[m.tabela] = k;
    }
    const ur = await db.userRole.count({ where: { userId: { in: c.users } } });
    if (ur > 0) n.UserRole = ur;
    const rp = await db.rolePermission.count({ where: { roleId: { in: c.roles } } });
    if (rp > 0) n.RolePermission = rp;
    const t = await db.tenant.count({ where: { id: c.tenantId } });
    if (t > 0) n.Tenant = t;
    return n;
  }

  /** Elegíveis pelo critério do ADR-0016, calculado aqui (pré-condição: o cenário é o que se pensa). */
  async function elegiveis(): Promise<string[]> {
    const ts = await db.tenant.findMany({
      where: {
        createdAt: { lt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
        users: { none: { primeiroAcessoEm: { not: null } } },
      },
      select: { id: true },
    });
    return ts.map((t) => t.id).sort();
  }

  const auditoriaDe = (slug: string) =>
    db.auditoriaPlataforma.findMany({ where: { entidade: 'Tenant', codigo: slug } });

  it('a/b/e — expurga o tenant inteiro, Keycloak só depois do commit, uma linha sem PII no trilho; vizinho igual', async () => {
    const alvo = await tenantRegistado({ recuar: true });
    const vizinho = await tenantRegistado();
    expect(await elegiveis(), 'pré-condição: só o alvo é elegível').toEqual([alvo.tenantId]);

    const antesAlvo = await contagens(alvo);
    expect(antesAlvo.ContaPGC, 'plano de contas do bootstrap').toBeGreaterThan(400);
    expect(antesAlvo.Lancamento ?? 0).toBeGreaterThanOrEqual(2);
    expect(antesAlvo.PartidaLancamento ?? 0).toBeGreaterThanOrEqual(4);
    expect(antesAlvo.User, 'admin + operador').toBe(2);
    expect(antesAlvo.UserRole ?? 0).toBeGreaterThanOrEqual(2);
    expect(antesAlvo.RolePermission ?? 0).toBeGreaterThan(0);
    expect(antesAlvo.AuditLog ?? 0).toBeGreaterThanOrEqual(1);
    expect(antesAlvo.Assinatura).toBe(1);
    const antesVizinho = await contagens(vizinho);

    // (b) no momento de cada chamada ao Keycloak, o tenant já não existe na base (commit feito).
    const chamadas: { sub: string; tenantNaBase: number; usersNaBase: number }[] = [];
    kc.eliminarUtilizador.mockImplementation(async (sub: string) => {
      chamadas.push({
        sub,
        tenantNaBase: await db.tenant.count({ where: { id: alvo.tenantId } }),
        usersNaBase: await db.user.count({ where: { keycloakSub: sub } }),
      });
    });

    const r = await expurgar();

    // (a)
    expect({ el: r.elegiveisEncontrados, ex: r.expurgados, f: r.falhas }).toEqual({ el: 1, ex: 1, f: 0 });
    expect(await contagens(alvo), 'resíduo do alvo').toEqual({});
    expect(await contagens(vizinho), 'vizinho intacto, tabela a tabela').toEqual(antesVizinho);

    // (b)
    expect(chamadas.map((c) => c.sub).sort()).toEqual([...alvo.subs].sort());
    for (const c of chamadas) expect(c, 'Keycloak chamado antes do commit').toMatchObject({ tenantNaBase: 0, usersNaBase: 0 });

    // (e)
    const linhas = await auditoriaDe(alvo.slug);
    expect(linhas).toHaveLength(1);
    const [a] = linhas;
    expect(a).toMatchObject({ acao: 'APAGAR', entidade: 'Tenant', codigo: alvo.slug, keycloakSub: 'sistema:expurgo' });
    expect((a.antes as AntesTenant).id).toBe(alvo.tenantId);
    expect((a.antes as AntesTenant).linhas.Tenant).toBe(1);
    expect((a.antes as AntesTenant).linhas, 'linhas apagadas por tabela = as que o tenant tinha').toEqual(antesAlvo);
    const json = JSON.stringify(a);
    for (const e of alvo.emails) expect(json, 'e-mail no trilho').not.toContain(e);
    for (const n of alvo.nomes) expect(json, 'nome no trilho').not.toContain(n);
  });

  it('f — idempotente: a segunda corrida não expurga nada e não falha', async () => {
    expect(await elegiveis()).toEqual([]);
    const r = await expurgar();
    expect({ ex: r.expurgados, f: r.falhas }).toEqual({ ex: 0, f: 0 });
    expect(kc.eliminarUtilizador).not.toHaveBeenCalled();
  });

  it('c — falha a meio do apagamento: nada apagado, Keycloak intocado, falhas=1, sem linha no trilho', async () => {
    const alvo = await tenantRegistado({ recuar: true });
    expect(await elegiveis()).toEqual([alvo.tenantId]);
    const antes = await contagens(alvo);

    // c1 — o apagamento real corre por inteiro e a tx rebenta depois.
    injeccao.falharDepoisDeApagar = true;
    const r1 = await expurgar();
    expect({ ex: r1.expurgados, f: r1.falhas }).toEqual({ ex: 0, f: 1 });
    expect(await contagens(alvo), 'c1: rollback total').toEqual(antes);
    expect(kc.eliminarUtilizador).not.toHaveBeenCalled();
    expect(await auditoriaDe(alvo.slug)).toHaveLength(0);
    injeccao.falharDepoisDeApagar = false;

    // c2 — um erro do Postgres que NÃO é de FK, a meio das passagens (trigger no efémero).
    await db.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION falha_42() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD."tenantId" = '${alvo.tenantId}' THEN RAISE EXCEPTION 'falha injectada 42' USING ERRCODE = 'P0001'; END IF;
        RETURN OLD;
      END $$`);
    await db.$executeRawUnsafe(
      `CREATE TRIGGER falha_42 BEFORE DELETE ON "PartidaLancamento" FOR EACH ROW EXECUTE FUNCTION falha_42()`,
    );
    try {
      const r2 = await expurgar();
      expect({ ex: r2.expurgados, f: r2.falhas }).toEqual({ ex: 0, f: 1 });
      expect(await contagens(alvo), 'c2: rollback total').toEqual(antes);
      expect(kc.eliminarUtilizador).not.toHaveBeenCalled();
      expect(await auditoriaDe(alvo.slug)).toHaveLength(0);
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS falha_42 ON "PartidaLancamento"`);
      await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS falha_42()`);
    }

    // Sem injecção, a corrida seguinte expurga-o (e limpa o cenário).
    const r3 = await expurgar();
    expect({ ex: r3.expurgados, f: r3.falhas }).toEqual({ ex: 1, f: 0 });
    expect(await contagens(alvo)).toEqual({});
  });

  it('d — quem já entrou, ou criado há < 7 dias, fica intacto e o Keycloak não é chamado', async () => {
    const entrou = await tenantRegistado({ recuar: true });
    await db.user.update({ where: { id: entrou.users[1] }, data: { primeiroAcessoEm: new Date() } });
    const recente = await tenantRegistado();
    expect(await elegiveis()).toEqual([]);
    const antesEntrou = await contagens(entrou);
    const antesRecente = await contagens(recente);

    const r = await expurgar();
    expect({ ex: r.expurgados, f: r.falhas }).toEqual({ ex: 0, f: 0 });
    expect(await contagens(entrou)).toEqual(antesEntrou);
    expect(await contagens(recente)).toEqual(antesRecente);
    expect(kc.eliminarUtilizador).not.toHaveBeenCalled();

    // Arruma: o «entrou» deixaria de ser filtrado só pelo acesso — tira-o da janela.
    await db.tenant.update({ where: { id: entrou.tenantId }, data: { createdAt: new Date() } });
  });

  it('d — corrida: alguém entra entre a leitura dos candidatos e a tx ⇒ o re-check dentro da tx trava', async () => {
    const alvo = await tenantRegistado({ recuar: true });
    expect(await elegiveis()).toEqual([alvo.tenantId]);
    const antes = await contagens(alvo);

    // O utilizador entra logo a seguir à leitura dos candidatos (fora da tx do expurgo).
    const original = db.tenant.findMany.bind(db.tenant);
    // O `findMany` devolve uma `PrismaPromise`; a espia devolve uma `Promise` — o serviço só a espera.
    const espia = vi.spyOn(db.tenant, 'findMany').mockImplementationOnce((async (args: Parameters<typeof original>[0]) => {
      const res = await original(args);
      await db.user.update({ where: { id: alvo.users[0] }, data: { primeiroAcessoEm: new Date() } });
      return res;
    }) as unknown as typeof original);
    try {
      const r = await expurgar();
      expect(espia, 'a espia apanhou a leitura dos candidatos').toHaveBeenCalled();
      expect({ el: r.elegiveisEncontrados, ex: r.expurgados, f: r.falhas }).toEqual({ el: 1, ex: 0, f: 0 });
    } finally {
      espia.mockRestore();
    }
    const depois = await contagens(alvo);
    expect(depois).toEqual(antes);
    expect(kc.eliminarUtilizador).not.toHaveBeenCalled();
    expect(await auditoriaDe(alvo.slug)).toHaveLength(0);

    await db.tenant.update({ where: { id: alvo.tenantId }, data: { createdAt: new Date() } });
  });

  it('forma real do 23503 vinda de $executeRawUnsafe (diagnóstico para violacaoDeFk)', async () => {
    const t = await tenantRegistado();
    let capturado = null as ErroPrisma | null;
    await db
      .$transaction(async (tx) => {
        try {
          await tx.$executeRawUnsafe(`DELETE FROM "ExercicioContabil" WHERE "tenantId" = $1`, t.tenantId);
        } catch (e) {
          capturado = e as ErroPrisma;
        }
        throw new Error('rollback');
      })
      .catch(() => {});
    expect(capturado, 'apagar o exercício com períodos tem de violar FK').toBeTruthy();
    const forma = {
      name: capturado!.name,
      code: capturado!.code,
      meta: capturado!.meta,
    };
    console.log('[#42] forma do 23503:', JSON.stringify(forma));
    const causa = forma.meta?.driverAdapterError?.cause;
    expect(
      forma.code === 'P2003' ||
        forma.meta?.code === '23503' ||
        causa?.originalCode === '23503' ||
        causa?.kind === 'ForeignKeyConstraintViolation',
      `forma não reconhecida: ${JSON.stringify(forma)}`,
    ).toBe(true);
    await db.tenant.update({ where: { id: t.tenantId }, data: { createdAt: new Date() } });
  });
});
