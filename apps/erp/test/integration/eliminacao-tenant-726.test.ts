/**
 * Oráculo #726 — eliminação de um tenant A PEDIDO do cliente (ADR-0027 §7: nada se apaga por
 * temporizador; apagar é um acto pedido, explícito). Executa-o a operação GestPro pelo
 * `scripts/eliminar-tenant.ts`, seguindo `docs/runbooks/eliminacao-tenant.md`.
 *
 * Regras fixadas aqui:
 *   - a confirmação tem de repetir o slug (`CONFIRMACAO_NAO_CONFERE`);
 *   - uma subscrição viva (TRIAL/ATIVA) recusa (`ASSINATURA_VIVA`) — cancela-se primeiro;
 *   - acesso aberto recusa (`TENANT_COM_ACESSO_ABERTO`) — tenant sem Assinatura tem de estar
 *     desactivado pela GestPro;
 *   - a simulação devolve as linhas por tabela e não apaga nada;
 *   - a eliminação apaga TUDO numa tx (resíduo medido pelo `Prisma.dmmf`, não pelo código testado),
 *     deixa uma linha em `AuditoriaPlataforma` com autor e referência do pedido e sem PII, e só
 *     depois do commit elimina as identidades do Keycloak; uma falha no Keycloak não desfaz a base
 *     e o sub fica no resultado para o operador.
 *
 * Requer Docker. Com `SKIP_INTEGRATION=true` todos os casos saltam.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { delegateDe, type DbIntegracao } from './helpers/db';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

/** O `antes` do trilho de plataforma de um tenant apagado (Json na base). */
type AntesTenant = { id: string; linhas: Record<string, number> };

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
      const sub = `kc-726-${identidades.size + 1}-${Date.now()}`;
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

const TS = Date.now();
const SENHA = 'Eliminar-726-Segura!';
const AUTOR = 'operador:726';
const PEDIDO = 'PED-726-001';
let seq = 0;

describe.skipIf(skip)('#726 — eliminação de tenant a pedido do cliente', () => {
  let db: DbIntegracao;
  let eliminar: typeof import('@/server/services/plataforma/eliminacao-tenant.service').eliminarTenantAPedido;
  let registarTenant: typeof import('@/server/provisioning/registo-publico').registarTenant;
  let modelos: { nome: string; tabela: string }[];

  beforeAll(async () => {
    process.env.CAPTCHA_PROVIDER = 'none';
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ registarTenant } = await import('@/server/provisioning/registo-publico'));
    ({ eliminarTenantAPedido: eliminar } = await import('@/server/services/plataforma/eliminacao-tenant.service'));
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

  async function tenantRegistado(): Promise<Cenario> {
    seq += 1;
    const nuit = await nuitUnico(db);
    const email = `elim-726.${TS}.${seq}@exemplo.mz`;
    const r = await registarTenant(
      {
        empresa: { nome: `Eliminar 726 ${TS}-${seq}`, nuit },
        admin: { nome: `Admin Setecentos ${seq}`, email },
        senha: SENHA,
        confirmacao: SENHA,
        planoId: 'PROFISSIONAL',
        provincia: 'Maputo Cidade',
        captchaToken: 'dev',
        aceitaTermos: true,
      },
      { ip: `41.72.6.${seq}`, idempotencyKey: `chave-726-${TS}-${seq}` },
    );
    expect(r.ok, `registo: ${JSON.stringify(r)}`).toBe(true);
    const admin = (await db.user.findFirst({ where: { email }, select: { id: true, tenantId: true } }))!;
    const tenantId = admin.tenantId as string;
    await db.user.update({ where: { id: admin.id }, data: { primeiroAcessoEm: new Date() } });
    await db.auditLog.create({
      data: { tenantId, userId: admin.id, action: 'CREATE', entity: 'Teste726', entityId: `x-${seq}`, data: { email } },
    });
    if ((await db.assinatura.count({ where: { tenantId } })) === 0) {
      await db.assinatura.create({
        data: { tenantId, planoAssinatura: 'PROFISSIONAL', trialFim: new Date(Date.now() + 86_400_000) },
      });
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

  const emLeitura = (tenantId: string) =>
    db.assinatura.update({ where: { tenantId }, data: { estado: 'LEITURA', leituraFim: new Date(Date.now() + 86_400_000) } });

  const auditoriaDe = (slug: string) => db.auditoriaPlataforma.findMany({ where: { entidade: 'Tenant', codigo: slug } });

  const pedido = (slug: string, extra: Partial<{ confirmacao: string; simular: boolean }> = {}) => ({
    slug,
    confirmacao: extra.confirmacao ?? slug,
    autor: AUTOR,
    pedido: PEDIDO,
    simular: extra.simular ?? false,
  });

  it('recusa slug inexistente, confirmação diferente, subscrição viva e acesso aberto — sem apagar nada', async () => {
    const t = await tenantRegistado();
    const antes = await contagens(t);

    await expect(eliminar(pedido(`nao-existe-${TS}`))).rejects.toMatchObject({ code: 'NAO_ENCONTRADO' });
    await expect(eliminar(pedido(t.slug, { confirmacao: `${t.slug}-x` }))).rejects.toMatchObject({
      code: 'CONFIRMACAO_NAO_CONFERE',
    });
    // Subscrição viva (TRIAL do registo): mesmo desactivado pela GestPro, recusa — continuaria a cobrar.
    await db.tenant.update({ where: { id: t.tenantId }, data: { deletedAt: new Date() } });
    await expect(eliminar(pedido(t.slug))).rejects.toMatchObject({ code: 'ASSINATURA_VIVA' });
    await db.tenant.update({ where: { id: t.tenantId }, data: { deletedAt: null } });
    // Sem Assinatura e sem desactivação: o acesso está aberto.
    await db.assinatura.delete({ where: { tenantId: t.tenantId } });
    await expect(eliminar(pedido(t.slug))).rejects.toMatchObject({ code: 'TENANT_COM_ACESSO_ABERTO' });
    await expect(eliminar({ ...pedido(t.slug), pedido: '  ' })).rejects.toMatchObject({ code: 'PEDIDO_SEM_REFERENCIA' });

    const { Assinatura: _a, ...semAssinatura } = antes;
    expect(await contagens(t)).toEqual(semAssinatura);
    expect(kc.eliminarUtilizador).not.toHaveBeenCalled();
    expect(await auditoriaDe(t.slug)).toHaveLength(0);

    // Arruma: desactivado pela GestPro passa a ser elegível.
    await db.tenant.update({ where: { id: t.tenantId }, data: { deletedAt: new Date() } });
    const r = await eliminar(pedido(t.slug));
    expect(r.linhas.Tenant).toBe(1);
    expect(await contagens(t)).toEqual({});
  });

  it('simula sem apagar, depois elimina tudo; vizinho intacto; Keycloak depois do commit; trilho sem PII', async () => {
    const alvo = await tenantRegistado();
    const vizinho = await tenantRegistado();
    await emLeitura(alvo.tenantId);
    const antesAlvo = await contagens(alvo);
    expect(antesAlvo.ContaPGC, 'plano de contas do bootstrap').toBeGreaterThan(400);
    expect(antesAlvo.AuditLog ?? 0).toBeGreaterThanOrEqual(1);
    const antesVizinho = await contagens(vizinho);

    const s = await eliminar(pedido(alvo.slug, { simular: true }));
    expect(s.simulado).toBe(true);
    expect(s.linhas).toEqual(antesAlvo);
    expect(await contagens(alvo), 'a simulação não apaga').toEqual(antesAlvo);
    expect(kc.eliminarUtilizador).not.toHaveBeenCalled();
    expect(await auditoriaDe(alvo.slug)).toHaveLength(0);

    const chamadas: { sub: string; tenantNaBase: number }[] = [];
    kc.eliminarUtilizador.mockImplementation(async (sub: string) => {
      chamadas.push({ sub, tenantNaBase: await db.tenant.count({ where: { id: alvo.tenantId } }) });
    });

    const r = await eliminar(pedido(alvo.slug));
    expect(r.simulado).toBe(false);
    expect(r.linhas).toEqual(antesAlvo);
    expect(r.identidadesPorEliminar).toEqual([]);
    expect(await contagens(alvo), 'resíduo do alvo').toEqual({});
    expect(await contagens(vizinho), 'vizinho intacto').toEqual(antesVizinho);

    expect(chamadas.map((c) => c.sub).sort()).toEqual([...alvo.subs].sort());
    for (const c of chamadas) expect(c.tenantNaBase, 'Keycloak só depois do commit').toBe(0);

    const linhas = await auditoriaDe(alvo.slug);
    expect(linhas).toHaveLength(1);
    const [a] = linhas;
    expect(a).toMatchObject({ acao: 'APAGAR', entidade: 'Tenant', codigo: alvo.slug, keycloakSub: AUTOR });
    expect(a.antes).toMatchObject({ id: alvo.tenantId, motivo: 'PEDIDO_DO_CLIENTE', pedido: PEDIDO });
    expect((a.antes as AntesTenant).linhas).toEqual(antesAlvo);
    const json = JSON.stringify(a);
    for (const e of alvo.emails) expect(json, 'e-mail no trilho').not.toContain(e);
    for (const n of alvo.nomes) expect(json, 'nome no trilho').not.toContain(n);

    // Segunda vez: já não existe.
    await expect(eliminar(pedido(alvo.slug))).rejects.toMatchObject({ code: 'NAO_ENCONTRADO' });

    await emLeitura(vizinho.tenantId);
    await eliminar(pedido(vizinho.slug));
  });

  it('falha do Keycloak não desfaz a base: o sub fica no resultado para o operador', async () => {
    const t = await tenantRegistado();
    await emLeitura(t.tenantId);
    kc.eliminarUtilizador.mockImplementation(async () => {
      throw new Error('keycloak em baixo');
    });
    const r = await eliminar(pedido(t.slug));
    expect(await contagens(t)).toEqual({});
    expect([...r.identidadesPorEliminar].sort()).toEqual([...t.subs].sort());
  });
});
