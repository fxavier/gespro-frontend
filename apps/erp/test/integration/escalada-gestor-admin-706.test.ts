/**
 * Oráculo do #706 (SEC-01) — quem gere utilizadores e papéis só gere quem DOMINA.
 *
 * Escrito pelo verificador; quem implementa não o altera (BLOCKER).
 *
 * O defeito: a regra do #181 («só delega o que tem») cobria apenas a concessão. Um GESTOR (que
 * leva `admin:gerir_utilizadores` e `admin:gerir_roles` do seed RBAC) repunha a palavra-passe de
 * um ADMIN, recebia a temporária e entrava como ADMIN; ou rebaixava os ADMIN, retirando-lhes o
 * papel ou reescrevendo as permissões do papel de sistema `ADMIN`.
 *
 * Contrato:
 *   G1 Com o GESTOR como actor, sobre um ADMIN (ou o papel ADMIN), cada uma destas operações é
 *      recusada com `BusinessRuleError('PERMISSAO_NAO_DELEGAVEL')`, SEM chamada ao Keycloak e
 *      SEM escrita na base: `reporPalavraPasse`, `actualizarUtilizador`, `desactivarUtilizador`,
 *      `reactivarUtilizador`, `atribuirRoles` (retirar o ADMIN), `actualizarRole` (permissões
 *      ou nome) e `removerRole` (papel não-sistema com permissões que o GESTOR não tem).
 *   G2 O GESTOR continua a gerir quem domina: repõe a palavra-passe do OPERADOR (Keycloak chamado).
 *      Desde o #800 a reposição envia ao PRÓPRIO a ligação UPDATE_PASSWORD e não devolve nada ao
 *      actor (`dispararRecuperacaoPalavraPasse`); «sem Keycloak» inclui esse envio.
 *   G3 O ADMIN continua a conseguir tudo isto (há dois ADMIN, para o ULTIMO_ADMIN não morder).
 *   G4 Isolamento: um actor de outro tenant recebe 404 (NotFoundError), sem Keycloak.
 *   G5 Um actor desactivado na base (`ativo = false`) não domina ninguém, mesmo com a sessão
 *      ainda viva (janela de 15 minutos do JWT): `PERMISSAO_NAO_DELEGAVEL`, sem Keycloak.
 *
 * Papéis e permissões REAIS do seed (`seedRbac` de `prisma/seed/rbac.ts`), não códigos sintéticos:
 * se o seed passar a dar ao GESTOR tudo o que o ADMIN tem, G1 deixa de provar o que deve e cai.
 *
 * Keycloak e sessão dobrados; Postgres real e efémero.
 * Requer: Docker em execução + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

/** Keycloak em memória — conta cada escrita para provar «antes do Keycloak». */
const kc = vi.hoisted(() => ({
  garantirUtilizador: vi.fn(async () => ({ sub: `kc-esc706-${Date.now()}`, criado: true })),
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

/** Sessão mutável: o actor do caso, com e-mail confirmado (o travão do ADR-0031 não é o alvo). */
const sessao = vi.hoisted(() => ({
  actual: { id: 'ninguem', tenantId: 'x', permissions: [] as string[], emailVerificado: true },
}));
vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { ...sessao.actual } })),
}));

describe.skipIf(skip)('#706 — GESTOR não toma a conta de um ADMIN — DB efémera', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let svc: any; // userAdminService
  let rbac: typeof import('../../prisma/seed/rbac');
  const permsDe = (nome: string): string[] =>
    rbac.SYSTEM_ROLES.find((r) => r.nome === nome)!.permissionCodes;

  const sufixo = Date.now();
  const TENANT = `tenant-esc706-${sufixo}`;
  const OUTRO = `tenant-esc706-outro-${sufixo}`;

  const ids = {} as Record<
    'admin1' | 'admin2' | 'adminInactivo' | 'adminDesligado' | 'gestor' | 'operador' | 'intruso',
    string
  >;
  const papeis = {} as Record<'ADMIN' | 'GESTOR' | 'OPERADOR' | 'SO_ADMIN', string>;

  type Actor = 'admin2' | 'adminDesligado' | 'gestor' | 'intruso';
  function ctxDe(actor: Actor): any {
    const userId = ids[actor];
    const tenantId = actor === 'intruso' ? OUTRO : TENANT;
    const perms = actor === 'gestor' ? permsDe('GESTOR') : permsDe('ADMIN');
    sessao.actual = { id: userId, tenantId, permissions: [...perms], emailVerificado: true };
    return { tenantId, userId, permissions: new Set(perms) };
  }

  async function como(actor: Actor, fn: (svc: any, ctx: any) => Promise<any>): Promise<any> {
    const ctx = ctxDe(actor);
    return runCtx({ tenantId: ctx.tenantId, userId: ctx.userId }, () => fn(svc, ctx));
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

  function esperaKeycloakIntacto(contexto: string) {
    expect(kc.definirPalavraPasse, `${contexto}: Keycloak (palavra-passe)`).not.toHaveBeenCalled();
    expect(kc.dispararRecuperacaoPalavraPasse, `${contexto}: Keycloak (ligação de reposição)`).not.toHaveBeenCalled();
    expect(kc.definirActivo, `${contexto}: Keycloak (activo)`).not.toHaveBeenCalled();
    expect(kc.garantirUtilizador, `${contexto}: Keycloak (identidade)`).not.toHaveBeenCalled();
  }

  /** Fotografia do que a recusa não pode ter mudado. */
  async function estadoUser(userId: string) {
    const u = await db.user.findUnique({
      where: { id: userId },
      include: { roles: true },
    });
    return {
      nome: u.nome,
      ativo: u.ativo,
      deletedAt: u.deletedAt,
      roles: u.roles.map((ur: any) => ur.roleId).sort(),
    };
  }

  async function estadoRole(roleId: string) {
    const r = await db.role.findUnique({
      where: { id: roleId },
      include: { permissions: { include: { permission: true } } },
    });
    if (!r) return null;
    return {
      nome: r.nome,
      descricao: r.descricao,
      codes: r.permissions.map((rp: any) => rp.permission.code).sort(),
    };
  }

  async function novoUser(rotulo: string, tenantId: string, roleIds: string[], ativo = true) {
    const u = await db.user.create({
      data: {
        id: `user-esc706-${rotulo}-${sufixo}`,
        tenantId,
        email: `esc706-${rotulo}-${sufixo}@test.mz`,
        nome: rotulo,
        ativo,
        keycloakSub: `kc-esc706-${rotulo}-${sufixo}`,
      },
    });
    await db.userRole.createMany({ data: roleIds.map((roleId) => ({ userId: u.id, roleId })) });
    return u.id as string;
  }

  /** Uma permissão que o ADMIN tem e o GESTOR não (o seed restringe-a). */
  let soAdmin: string;

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ userAdminService: svc } = await import('@/server/services/plataforma/user-admin.service'));
    rbac = await import('../../prisma/seed/rbac');

    // Pré-condição do oráculo: o seed dá ao GESTOR a gestão de utilizadores e de papéis e NÃO
    // lhe dá tudo o que o ADMIN tem. Sem isto os casos G1 não provam nada.
    const gestor = new Set(permsDe('GESTOR'));
    expect(gestor.has('admin:gerir_utilizadores')).toBe(true);
    expect(gestor.has('admin:gerir_roles')).toBe(true);
    const alheias = permsDe('ADMIN').filter((c) => !gestor.has(c));
    expect(alheias.length).toBeGreaterThan(0);
    soAdmin = alheias.includes('financas:fechar_periodo') ? 'financas:fechar_periodo' : alheias[0];

    for (const [id, slug] of [
      [TENANT, `esc706-${sufixo}`],
      [OUTRO, `esc706-outro-${sufixo}`],
    ]) {
      await db.tenant.create({ data: { id, nome: `Tenant ${slug}`, slug, nuit: await nuitUnico(db) } });
    }

    const roles = await rbac.seedRbac(db, TENANT);
    for (const r of roles) if (r.nome in { ADMIN: 1, GESTOR: 1, OPERADOR: 1 }) (papeis as any)[r.nome] = r.id;
    const rolesOutro = await rbac.seedRbac(db, OUTRO);
    const adminOutro = rolesOutro.find((r: any) => r.nome === 'ADMIN')!.id;

    // Papel NÃO-sistema com uma permissão que o GESTOR não tem — para o removerRole.
    const perm = await db.permission.findUnique({ where: { code: soAdmin } });
    const so = await db.role.create({ data: { tenantId: TENANT, nome: `SO_ADMIN_${sufixo}` } });
    await db.rolePermission.create({ data: { roleId: so.id, permissionId: perm.id } });
    papeis.SO_ADMIN = so.id;

    ids.admin1 = await novoUser('admin1', TENANT, [papeis.ADMIN]);
    ids.admin2 = await novoUser('admin2', TENANT, [papeis.ADMIN]);
    ids.adminInactivo = await novoUser('admininactivo', TENANT, [papeis.ADMIN], false);
    // Actor do G5: ADMIN desactivado na base, com a sessão (JWT) ainda viva.
    ids.adminDesligado = await novoUser('admindesligado', TENANT, [papeis.ADMIN], false);
    ids.gestor = await novoUser('gestor', TENANT, [papeis.GESTOR]);
    ids.operador = await novoUser('operador', TENANT, [papeis.OPERADOR]);
    ids.intruso = await novoUser('intruso', OUTRO, [adminOutro]);
  });

  afterAll(async () => {
    if (db) await db.$disconnect();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── G1 o GESTOR não toca num ADMIN ─────────────────────────────────────────

  it('G1: GESTOR repõe a palavra-passe de um ADMIN → recusado, sem Keycloak', async () => {
    const antes = await estadoUser(ids.admin1);
    const erro = await capturarErro(() => como('gestor', (s, ctx) => s.reporPalavraPasse(ids.admin1, ctx)));
    esperaRecusa(erro, 'reporPalavraPasse(admin1)');
    esperaKeycloakIntacto('reporPalavraPasse(admin1)');
    expect(await estadoUser(ids.admin1)).toEqual(antes);
  });

  it('G1: GESTOR muda o nome de um ADMIN → recusado, nada escrito', async () => {
    const antes = await estadoUser(ids.admin1);
    const erro = await capturarErro(() =>
      como('gestor', (s, ctx) => s.actualizarUtilizador(ids.admin1, { nome: 'Sequestrado' }, ctx)),
    );
    esperaRecusa(erro, 'actualizarUtilizador(admin1)');
    esperaKeycloakIntacto('actualizarUtilizador(admin1)');
    expect(await estadoUser(ids.admin1)).toEqual(antes);
  });

  it('G1: GESTOR desactiva um ADMIN → recusado, continua activo', async () => {
    const antes = await estadoUser(ids.admin1);
    const erro = await capturarErro(() => como('gestor', (s, ctx) => s.desactivarUtilizador(ids.admin1, ctx)));
    esperaRecusa(erro, 'desactivarUtilizador(admin1)');
    esperaKeycloakIntacto('desactivarUtilizador(admin1)');
    expect(await estadoUser(ids.admin1)).toEqual(antes);
    expect(antes.ativo).toBe(true);
  });

  it('G1: GESTOR reactiva um ADMIN inactivo → recusado, continua inactivo', async () => {
    const antes = await estadoUser(ids.adminInactivo);
    const erro = await capturarErro(() =>
      como('gestor', (s, ctx) => s.reactivarUtilizador(ids.adminInactivo, ctx)),
    );
    esperaRecusa(erro, 'reactivarUtilizador(adminInactivo)');
    esperaKeycloakIntacto('reactivarUtilizador(adminInactivo)');
    expect(await estadoUser(ids.adminInactivo)).toEqual(antes);
    expect(antes.ativo).toBe(false);
  });

  it('G1: GESTOR retira o ADMIN a outro administrador (→ [GESTOR]) → recusado, papéis intactos', async () => {
    const antes = await estadoUser(ids.admin1);
    const erro = await capturarErro(() =>
      como('gestor', (s, ctx) => s.atribuirRoles({ userId: ids.admin1, roleIds: [papeis.GESTOR] }, ctx)),
    );
    esperaRecusa(erro, 'atribuirRoles(admin1 → GESTOR)');
    expect(await estadoUser(ids.admin1)).toEqual(antes);
    expect(antes.roles).toEqual([papeis.ADMIN]);
  });

  it('G1: GESTOR reescreve as permissões do papel ADMIN para um subconjunto das suas → recusado', async () => {
    const antes = await estadoRole(papeis.ADMIN);
    const subconjunto = ['admin:gerir_utilizadores', 'admin:gerir_roles'];
    const erro = await capturarErro(() =>
      como('gestor', (s, ctx) => s.actualizarRole(papeis.ADMIN, { permissionCodes: subconjunto }, ctx)),
    );
    esperaRecusa(erro, 'actualizarRole(ADMIN, permissões)');
    expect(await estadoRole(papeis.ADMIN)).toEqual(antes);
  });

  it('G1: GESTOR renomeia o papel ADMIN → recusado', async () => {
    const antes = await estadoRole(papeis.ADMIN);
    const erro = await capturarErro(() =>
      como('gestor', (s, ctx) => s.actualizarRole(papeis.ADMIN, { nome: 'JA_NAO_ADMIN' }, ctx)),
    );
    esperaRecusa(erro, 'actualizarRole(ADMIN, nome)');
    expect(await estadoRole(papeis.ADMIN)).toEqual(antes);
  });

  it('G1: GESTOR remove um papel com permissões que não tem → recusado, o papel fica', async () => {
    const antes = await estadoRole(papeis.SO_ADMIN);
    const erro = await capturarErro(() => como('gestor', (s, ctx) => s.removerRole(papeis.SO_ADMIN, ctx)));
    esperaRecusa(erro, 'removerRole(SO_ADMIN)');
    expect(await estadoRole(papeis.SO_ADMIN)).toEqual(antes);
  });

  // ── G2 o GESTOR gere quem domina ───────────────────────────────────────────

  it('G2: GESTOR repõe a palavra-passe do OPERADOR (dominado) → passa e chama o Keycloak', async () => {
    // #800: a ligação vai para o operador; ao GESTOR não volta palavra-passe nenhuma.
    const devolvido = await como('gestor', (s, ctx) => s.reporPalavraPasse(ids.operador, ctx));
    expect(devolvido).toBeUndefined();
    expect(kc.dispararRecuperacaoPalavraPasse).toHaveBeenCalledOnce();
    expect(kc.dispararRecuperacaoPalavraPasse).toHaveBeenCalledWith(`kc-esc706-operador-${sufixo}`);
    expect(kc.definirPalavraPasse).not.toHaveBeenCalled();
  });

  // ── G4 isolamento ──────────────────────────────────────────────────────────

  it('G4: ADMIN de outro tenant sobre um ADMIN daqui → 404, sem Keycloak nem escrita', async () => {
    const antesU = await estadoUser(ids.admin1);
    const antesR = await estadoRole(papeis.ADMIN);
    const casos: [string, (s: any, ctx: any) => Promise<unknown>][] = [
      ['reporPalavraPasse', (s, ctx) => s.reporPalavraPasse(ids.admin1, ctx)],
      ['actualizarUtilizador', (s, ctx) => s.actualizarUtilizador(ids.admin1, { nome: 'X' }, ctx)],
      ['desactivarUtilizador', (s, ctx) => s.desactivarUtilizador(ids.admin1, ctx)],
      ['atribuirRoles', (s, ctx) => s.atribuirRoles({ userId: ids.admin1, roleIds: [] }, ctx)],
      ['actualizarRole', (s, ctx) => s.actualizarRole(papeis.ADMIN, { nome: 'X' }, ctx)],
    ];
    for (const [nome, fn] of casos) {
      const erro = await capturarErro(() => como('intruso', fn));
      expect(erro, nome).toBeDefined();
      expect(erro?.name, nome).toBe('NotFoundError');
    }
    esperaKeycloakIntacto('intruso');
    expect(await estadoUser(ids.admin1)).toEqual(antesU);
    expect(await estadoRole(papeis.ADMIN)).toEqual(antesR);
  });

  // ── G5 um actor desactivado não domina ninguém ─────────────────────────────

  it('G5: ADMIN desactivado (sessão ainda viva) repõe a palavra-passe do OPERADOR → recusado, sem Keycloak', async () => {
    expect((await estadoUser(ids.adminDesligado)).ativo).toBe(false);
    const antes = await estadoUser(ids.operador);
    const erro = await capturarErro(() =>
      como('adminDesligado', (s, ctx) => s.reporPalavraPasse(ids.operador, ctx)),
    );
    esperaRecusa(erro, 'reporPalavraPasse por actor inactivo');
    esperaKeycloakIntacto('reporPalavraPasse por actor inactivo');
    expect(await estadoUser(ids.operador)).toEqual(antes);
  });

  // ── G3 o ADMIN continua a conseguir tudo ───────────────────────────────────

  it('G3: ADMIN repõe a palavra-passe de outro ADMIN → passa', async () => {
    const devolvido = await como('admin2', (s, ctx) => s.reporPalavraPasse(ids.admin1, ctx));
    expect(devolvido).toBeUndefined(); // #800
    expect(kc.dispararRecuperacaoPalavraPasse).toHaveBeenCalledWith(`kc-esc706-admin1-${sufixo}`);
    expect(kc.definirPalavraPasse).not.toHaveBeenCalled();
  });

  it('G3: ADMIN muda o nome, desactiva e reactiva outro ADMIN → passa', async () => {
    await como('admin2', (s, ctx) => s.actualizarUtilizador(ids.admin1, { nome: 'Admin Um' }, ctx));
    expect((await estadoUser(ids.admin1)).nome).toBe('Admin Um');

    await como('admin2', (s, ctx) => s.desactivarUtilizador(ids.admin1, ctx));
    expect((await estadoUser(ids.admin1)).ativo).toBe(false);
    expect(kc.definirActivo).toHaveBeenLastCalledWith(`kc-esc706-admin1-${sufixo}`, false);

    await como('admin2', (s, ctx) => s.reactivarUtilizador(ids.admin1, ctx));
    expect((await estadoUser(ids.admin1)).ativo).toBe(true);
    expect(kc.definirActivo).toHaveBeenLastCalledWith(`kc-esc706-admin1-${sufixo}`, true);

    await como('admin2', (s, ctx) => s.reactivarUtilizador(ids.adminInactivo, ctx));
    expect((await estadoUser(ids.adminInactivo)).ativo).toBe(true);
  });

  it('G3: ADMIN retira o ADMIN a outro administrador (há mais admins) → passa', async () => {
    await como('admin2', (s, ctx) => s.atribuirRoles({ userId: ids.admin1, roleIds: [papeis.GESTOR] }, ctx));
    expect((await estadoUser(ids.admin1)).roles).toEqual([papeis.GESTOR]);
  });

  it('G3: ADMIN remove um papel não-sistema com permissões que o GESTOR não tem → passa', async () => {
    await como('admin2', (s, ctx) => s.removerRole(papeis.SO_ADMIN, ctx));
    expect(await estadoRole(papeis.SO_ADMIN)).toBeNull();
  });

  it('G3: ADMIN renomeia e reescreve as permissões do papel ADMIN → passa', async () => {
    const nomeNovo = `ADMIN_RENOMEADO_${sufixo}`;
    await como('admin2', (s, ctx) => s.actualizarRole(papeis.ADMIN, { nome: nomeNovo }, ctx));
    expect((await estadoRole(papeis.ADMIN))!.nome).toBe(nomeNovo);
    // Repõe o nome: a guarda ULTIMO_ADMIN e o resto do serviço reconhecem o ADMIN pelo nome.
    await como('admin2', (s, ctx) => s.actualizarRole(papeis.ADMIN, { nome: 'ADMIN' }, ctx));
    expect((await estadoRole(papeis.ADMIN))!.nome).toBe('ADMIN');

    // Por último: depois disto o papel ADMIN deixa de ter tudo.
    const subconjunto = ['admin:gerir_roles', 'admin:gerir_utilizadores'];
    await como('admin2', (s, ctx) => s.actualizarRole(papeis.ADMIN, { permissionCodes: subconjunto }, ctx));
    expect((await estadoRole(papeis.ADMIN))!.codes).toEqual([...subconjunto].sort());
  });
});
