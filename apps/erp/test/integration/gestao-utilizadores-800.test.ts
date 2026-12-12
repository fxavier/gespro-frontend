/**
 * Oráculo do #800 (parte 2) — rebaixar através de um papel partilhado.
 *
 * Escrito pelo verificador; quem implementa não o altera (BLOCKER).
 *
 * O defeito: `actualizarRole` e `removerRole` só verificavam as permissões do PAPEL (#706), não
 * as de quem o tem. Um GESTOR que domina o papel R tirava-lhe permissões (ou removia-o) e, com
 * isso, rebaixava um utilizador que NÃO domina — alguém que, além de R, tem permissões de outro
 * papel que o GESTOR não tem.
 *
 * Contrato:
 *   T1 `actualizarRole(R, { permissionCodes })` pelo GESTOR, com um titular de R não dominado →
 *      `BusinessRuleError('PERMISSAO_NAO_DELEGAVEL')`, antes de qualquer escrita: R, os papéis
 *      do titular e o trilho (`AuditLog`) ficam como estavam.
 *   T2 `removerRole(R)` nas mesmas condições → a mesma recusa; R continua a existir e o titular
 *      continua a tê-lo.
 *   T3 Só mudar o nome (sem `permissionCodes`) não verifica titulares: passa.
 *   T4 Um titular INACTIVO conta (reactivá-lo devolvia-lhe o papel rebaixado): recusa.
 *   T5 Um titular ELIMINADO (`deletedAt`) não conta: passa.
 *   T6 Com todos os titulares dominados, o GESTOR muda as permissões e remove o papel.
 *   T7 Controlo: o ADMIN (que domina o titular) faz o que ao GESTOR foi recusado em T1/T2 — a
 *      recusa é por causa do titular, não do papel.
 *
 * Papéis e permissões REAIS do seed (`seedRbac`). Keycloak e sessão dobrados; Postgres real e efémero.
 * Requer: Docker em execução + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

const kc = vi.hoisted(() => ({
  garantirUtilizador: vi.fn(async () => ({ sub: `kc-g800-${Date.now()}`, criado: true })),
  dispararEmailAccoes: vi.fn(async () => true),
  definirActivo: vi.fn(async (_sub: string, _ativo: boolean) => undefined),
  definirPalavraPasse: vi.fn(async (_sub: string, _pp: string, _o?: unknown) => undefined),
  dispararRecuperacaoPalavraPasse: vi.fn(async (_sub: string) => true),
  procurarPorEmail: vi.fn(async () => null),
  eliminarUtilizador: vi.fn(async () => undefined),
}));
vi.mock('@/server/auth/keycloak', () => ({
  ErroKeycloak: class ErroKeycloak extends Error {},
  ...kc,
}));

const sessao = vi.hoisted(() => ({
  actual: { id: 'ninguem', tenantId: 'x', permissions: [] as string[], emailVerificado: true },
}));
vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { ...sessao.actual } })),
}));

describe.skipIf(skip)('#800 — papel partilhado não rebaixa quem o actor não domina — DB efémera', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let svc: any; // userAdminService
  let rbac: typeof import('../../prisma/seed/rbac');
  const permsDe = (nome: string): string[] =>
    rbac.SYSTEM_ROLES.find((r) => r.nome === nome)!.permissionCodes;

  const sufixo = Date.now();
  const TENANT = `tenant-g800-${sufixo}`;

  const ids: Record<string, string> = {};
  const papeis: Record<string, string> = {};
  /** Duas permissões que o GESTOR tem (o papel partilhado fica dominado por ele). */
  let p1: string;
  let p2: string;
  /** Uma permissão que o ADMIN tem e o GESTOR não. */
  let soAdmin: string;

  type Actor = 'admin' | 'gestor';
  async function como(actor: Actor, fn: (s: any, ctx: any) => Promise<any>): Promise<any> {
    const perms = actor === 'gestor' ? permsDe('GESTOR') : permsDe('ADMIN');
    const userId = ids[actor];
    sessao.actual = { id: userId, tenantId: TENANT, permissions: [...perms], emailVerificado: true };
    const ctx = { tenantId: TENANT, userId, permissions: new Set(perms) };
    return runCtx({ tenantId: TENANT, userId }, () => fn(svc, ctx));
  }

  async function capturarErro(fn: () => Promise<unknown>): Promise<any> {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    return undefined;
  }

  function esperaRecusa(erro: any, contexto: string) {
    expect(erro, `${contexto}: tinha de ser recusado`).toBeDefined();
    expect(erro?.name, `${contexto}: erro de regra de negócio, não 500`).toBe('BusinessRuleError');
    expect(erro?.code, contexto).toBe('PERMISSAO_NAO_DELEGAVEL');
  }

  async function estadoRole(roleId: string) {
    const r = await db.role.findUnique({
      where: { id: roleId },
      include: { permissions: { include: { permission: true } }, users: true },
    });
    if (!r) return null;
    return {
      nome: r.nome,
      codes: r.permissions.map((rp: any) => rp.permission.code).sort(),
      titulares: r.users.map((ur: any) => ur.userId).sort(),
    };
  }

  const contarTrilho = () => db.auditLog.count({ where: { tenantId: TENANT } });

  async function novoPapel(rotulo: string, codes: string[]) {
    const r = await db.role.create({ data: { tenantId: TENANT, nome: `${rotulo}_${sufixo}` } });
    const perms = await db.permission.findMany({ where: { code: { in: codes } } });
    expect(perms).toHaveLength(codes.length);
    await db.rolePermission.createMany({
      data: perms.map((p: any) => ({ roleId: r.id, permissionId: p.id })),
    });
    return r.id as string;
  }

  async function novoUser(
    rotulo: string,
    roleIds: string[],
    opcoes: { ativo?: boolean; eliminado?: boolean } = {},
  ) {
    const u = await db.user.create({
      data: {
        id: `user-g800-${rotulo}-${sufixo}`,
        tenantId: TENANT,
        email: `g800-${rotulo}-${sufixo}@test.mz`,
        nome: rotulo,
        ativo: opcoes.ativo ?? true,
        deletedAt: opcoes.eliminado ? new Date() : null,
        keycloakSub: `kc-g800-${rotulo}-${sufixo}`,
      },
    });
    await db.userRole.createMany({ data: roleIds.map((roleId) => ({ userId: u.id, roleId })) });
    return u.id as string;
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ userAdminService: svc } = await import('@/server/services/plataforma/user-admin.service'));
    rbac = await import('../../prisma/seed/rbac');

    // Pré-condição: o GESTOR gere papéis e NÃO tem tudo o que o ADMIN tem.
    const gestor = new Set(permsDe('GESTOR'));
    expect(gestor.has('admin:gerir_roles')).toBe(true);
    const alheias = permsDe('ADMIN').filter((c) => !gestor.has(c));
    expect(alheias.length).toBeGreaterThan(0);
    soAdmin = alheias.includes('financas:fechar_periodo') ? 'financas:fechar_periodo' : alheias[0];
    const dele = permsDe('GESTOR').filter((c) => !c.startsWith('admin:'));
    expect(dele.length).toBeGreaterThanOrEqual(2);
    [p1, p2] = dele;

    await db.tenant.create({
      data: { id: TENANT, nome: `Tenant g800-${sufixo}`, slug: `g800-${sufixo}`, nuit: await nuitUnico(db) },
    });
    const roles = await rbac.seedRbac(db, TENANT);
    for (const r of roles) if (r.nome === 'ADMIN' || r.nome === 'GESTOR') papeis[r.nome] = r.id;

    // O papel que dá ao titular aquilo que o GESTOR não tem.
    papeis.EXTRA = await novoPapel('EXTRA', [soAdmin]);

    // Papéis partilhados — todos dominados pelo GESTOR (só p1/p2). Um por caso, sem ordem entre eles.
    for (const r of ['T1', 'T2', 'T3', 'T4', 'T5A', 'T5B', 'T6A', 'T6B', 'T7A', 'T7B']) {
      papeis[r] = await novoPapel(`PARTILHADO_${r}`, [p1, p2]);
    }

    ids.admin = await novoUser('admin', [papeis.ADMIN]);
    ids.gestor = await novoUser('gestor', [papeis.GESTOR]);

    // Titulares NÃO dominados pelo GESTOR: o papel partilhado + o EXTRA.
    for (const r of ['T1', 'T2', 'T3', 'T7A', 'T7B']) {
      ids[`titular${r}`] = await novoUser(`titular-${r.toLowerCase()}`, [papeis[r], papeis.EXTRA]);
    }
    ids.titularT4 = await novoUser('titular-t4-inactivo', [papeis.T4, papeis.EXTRA], { ativo: false });
    ids.titularT5A = await novoUser('titular-t5a-eliminado', [papeis.T5A, papeis.EXTRA], { eliminado: true });
    ids.titularT5B = await novoUser('titular-t5b-eliminado', [papeis.T5B, papeis.EXTRA], { eliminado: true });

    // Titulares dominados: só o papel partilhado.
    ids.titularT6A = await novoUser('titular-t6a', [papeis.T6A]);
    ids.titularT6B = await novoUser('titular-t6b', [papeis.T6B]);
  });

  afterAll(async () => {
    if (db) await db.$disconnect();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('T1: GESTOR tira permissões a um papel cujo titular não domina → recusado, nada escrito', async () => {
    const antes = await estadoRole(papeis.T1);
    const trilho = await contarTrilho();
    const erro = await capturarErro(() =>
      como('gestor', (s, ctx) => s.actualizarRole(papeis.T1, { permissionCodes: [p1] }, ctx)),
    );
    esperaRecusa(erro, 'actualizarRole(T1, permissões)');
    expect(await estadoRole(papeis.T1)).toEqual(antes);
    expect(antes!.titulares).toEqual([ids.titularT1]);
    expect(await contarTrilho()).toBe(trilho);
  });

  it('T1: …e também quando as permissões novas são as mesmas (não há «sem efeito» que passe)', async () => {
    const antes = await estadoRole(papeis.T1);
    const erro = await capturarErro(() =>
      como('gestor', (s, ctx) => s.actualizarRole(papeis.T1, { permissionCodes: [p1, p2], nome: 'X' }, ctx)),
    );
    esperaRecusa(erro, 'actualizarRole(T1, permissões iguais + nome)');
    expect(await estadoRole(papeis.T1)).toEqual(antes);
  });

  it('T2: GESTOR remove um papel cujo titular não domina → recusado, o papel e a titularidade ficam', async () => {
    const antes = await estadoRole(papeis.T2);
    const trilho = await contarTrilho();
    const erro = await capturarErro(() => como('gestor', (s, ctx) => s.removerRole(papeis.T2, ctx)));
    esperaRecusa(erro, 'removerRole(T2)');
    expect(await estadoRole(papeis.T2)).toEqual(antes);
    expect(antes!.titulares).toEqual([ids.titularT2]);
    expect(await contarTrilho()).toBe(trilho);
  });

  it('T3: GESTOR só renomeia o papel partilhado → passa (o nome não muda permissões)', async () => {
    const nome = `RENOMEADO_T3_${sufixo}`;
    await como('gestor', (s, ctx) => s.actualizarRole(papeis.T3, { nome }, ctx));
    const depois = await estadoRole(papeis.T3);
    expect(depois!.nome).toBe(nome);
    expect(depois!.codes).toEqual([p1, p2].sort());
    expect(depois!.titulares).toEqual([ids.titularT3]);
  });

  it('T4: um titular INACTIVO não dominado também conta → recusado', async () => {
    const antes = await estadoRole(papeis.T4);
    const erroA = await capturarErro(() =>
      como('gestor', (s, ctx) => s.actualizarRole(papeis.T4, { permissionCodes: [p1] }, ctx)),
    );
    esperaRecusa(erroA, 'actualizarRole(T4, titular inactivo)');
    const erroR = await capturarErro(() => como('gestor', (s, ctx) => s.removerRole(papeis.T4, ctx)));
    esperaRecusa(erroR, 'removerRole(T4, titular inactivo)');
    expect(await estadoRole(papeis.T4)).toEqual(antes);
  });

  it('T5: um titular ELIMINADO não conta → passa', async () => {
    await como('gestor', (s, ctx) => s.actualizarRole(papeis.T5A, { permissionCodes: [p1] }, ctx));
    expect((await estadoRole(papeis.T5A))!.codes).toEqual([p1]);

    await como('gestor', (s, ctx) => s.removerRole(papeis.T5B, ctx));
    expect(await estadoRole(papeis.T5B)).toBeNull();
  });

  it('T6: com todos os titulares dominados o GESTOR muda as permissões e remove o papel', async () => {
    await como('gestor', (s, ctx) => s.actualizarRole(papeis.T6A, { permissionCodes: [p2] }, ctx));
    expect(await estadoRole(papeis.T6A)).toMatchObject({ codes: [p2], titulares: [ids.titularT6A] });

    await como('gestor', (s, ctx) => s.removerRole(papeis.T6B, ctx));
    expect(await estadoRole(papeis.T6B)).toBeNull();
  });

  it('T7: o ADMIN, que domina o titular, faz o que ao GESTOR foi recusado', async () => {
    await como('admin', (s, ctx) => s.actualizarRole(papeis.T7A, { permissionCodes: [p1] }, ctx));
    expect(await estadoRole(papeis.T7A)).toMatchObject({ codes: [p1], titulares: [ids.titularT7A] });

    await como('admin', (s, ctx) => s.removerRole(papeis.T7B, ctx));
    expect(await estadoRole(papeis.T7B)).toBeNull();
  });
});
