/**
 * Oráculo do #737 (SEC-03) — a gestão de utilizadores, papéis e palavras-passe fica no trilho.
 *
 * Escrito pelo verificador; quem implementa não o altera (BLOCKER).
 *
 * O defeito: o `user-admin.service` escreve tudo pelo `prismaBase`, que a `audit-extension` não vê.
 * Conceder e retirar papéis, reescrever as permissões de um papel, repor palavras-passe e
 * (des)activar utilizadores não deixavam `AuditLog` — uma escalada como a do #706 não deixava rasto.
 *
 * Contrato:
 *   A1 Cada uma de `atribuirRoles`, `actualizarRole`, `removerRole`, `reporPalavraPasse`,
 *      `desactivarUtilizador`, `criarUtilizador` e `criarRole` grava EXACTAMENTE UMA linha de
 *      `AuditLog` no tenant, com o actor (`userId` e `keycloakSub`), o alvo (`entity`/`entityId`),
 *      a `action` CREATE/UPDATE/DELETE, `data = { before, after, operacao }` com os retratos
 *      certos, e o `requestId` do pedido.
 *      (#800: a reposição deixou de gerar temporária — envia ao próprio a ligação UPDATE_PASSWORD; o
 *      «depois» marca `ligacaoDeReposicaoEnviada: true`.)
 *   A2 A palavra-passe (inicial da criação) não aparece em NENHUMA coluna
 *      de NENHUMA linha de `AuditLog` do tenant — o valor é o que o serviço devolveu e o que o
 *      Keycloak (dobrado) recebeu.
 *   A3 Uma operação recusada (`ULTIMO_ADMIN`; alvo não dominado do #706) não deixa linha nenhuma.
 *   A4 Atomicidade, dois sentidos:
 *      (a) a escrita do trilho falha (trigger BEFORE INSERT em `AuditLog`, só para o tenant
 *          reservado `FALHA`) → a escrita de negócio não fica gravada; a reposição falha e não
 *          devolve palavra-passe;
 *      (b) a escrita de negócio falha no COMMIT (CONSTRAINT TRIGGER deferido sobre `User`/`UserRole`,
 *          só para um alvo reservado) → não fica `AuditLog` órfão. Um trilho gravado por outra ligação
 *          (fora da tx), antes ou depois, sobrevive a este rollback — é isso que (a)+(b) apanham.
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

const kc = vi.hoisted(() => {
  let n = 0;
  return {
    garantirUtilizador: vi.fn(async () => ({ sub: `kc-aud737-novo-${Date.now()}-${++n}`, criado: true })),
    dispararEmailAccoes: vi.fn(async () => true),
    definirActivo: vi.fn(async (_sub: string, _ativo: boolean) => undefined),
    definirPalavraPasse: vi.fn(async (_sub: string, _pp: string, _o?: unknown) => undefined),
    dispararRecuperacaoPalavraPasse: vi.fn(async (_sub: string) => true),
    procurarPorEmail: vi.fn(async () => null),
    eliminarUtilizador: vi.fn(async (_sub: string) => undefined),
  };
});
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

describe.skipIf(skip)('#737 — trilho de auditoria da identidade — DB efémera', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let runReq: (typeof import('@/server/observability/context'))['runWithRequestContext'];
  let svc: any; // userAdminService
  let rbac: typeof import('../../prisma/seed/rbac');
  const permsDe = (nome: string): string[] =>
    rbac.SYSTEM_ROLES.find((r) => r.nome === nome)!.permissionCodes;

  const sufixo = Date.now();
  const TENANT = `tenant-aud737-${sufixo}`;
  const SOLO = `tenant-aud737-solo-${sufixo}`;
  const FALHA = `tenant-aud737-falha-${sufixo}`;

  type Actor = 'admin' | 'gestor' | 'solo' | 'adminFalha';
  const ids: Record<string, string> = {};
  const subs: Record<string, string> = {};
  const papeis: Record<string, string> = {};
  const papeisFalha: Record<string, string> = {};
  const papelSolo: Record<string, string> = {};

  const tenantDe = (a: Actor) => (a === 'solo' ? SOLO : a === 'adminFalha' ? FALHA : TENANT);

  async function como<T>(actor: Actor, fn: (s: any, ctx: any) => Promise<T>, requestId = `req-737-${actor}`) {
    const tenantId = tenantDe(actor);
    const perms = actor === 'gestor' ? permsDe('GESTOR') : permsDe('ADMIN');
    const userId = ids[actor];
    sessao.actual = { id: userId, tenantId, permissions: [...perms], emailVerificado: true };
    const ctx = { tenantId, userId, permissions: new Set(perms) };
    return runReq({ requestId, tenantId, userId }, () =>
      runCtx({ tenantId, userId }, () => fn(svc, ctx)),
    );
  }

  async function capturarErro(fn: () => Promise<unknown>): Promise<any> {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    return undefined;
  }

  const linhas = (tenantId: string) =>
    db.auditLog.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } });
  const contar = (tenantId: string) => db.auditLog.count({ where: { tenantId } });

  /** Corre `fn` e devolve as linhas NOVAS de `AuditLog` do tenant. */
  async function novasLinhas(tenantId: string, fn: () => Promise<unknown>) {
    const antes = new Set((await linhas(tenantId)).map((l: any) => l.id));
    const r = await fn();
    const depois = (await linhas(tenantId)).filter((l: any) => !antes.has(l.id));
    return { r, novas: depois };
  }

  async function novoUser(rotulo: string, tenantId: string, roleIds: string[], ativo = true) {
    const u = await db.user.create({
      data: {
        id: `user-aud737-${rotulo}-${sufixo}`,
        tenantId,
        email: `aud737-${rotulo}-${sufixo}@test.mz`,
        nome: `Pessoa ${rotulo}`,
        ativo,
        keycloakSub: `kc-aud737-${rotulo}-${sufixo}`,
      },
    });
    await db.userRole.createMany({ data: roleIds.map((roleId) => ({ userId: u.id, roleId })) });
    ids[rotulo] = u.id;
    subs[rotulo] = u.keycloakSub;
    return u.id as string;
  }

  async function papelCustom(tenantId: string, nome: string, codes: string[]) {
    const r = await db.role.create({ data: { tenantId, nome, descricao: `desc ${nome}` } });
    for (const code of codes) {
      const p = await db.permission.findUnique({ where: { code } });
      await db.rolePermission.create({ data: { roleId: r.id, permissionId: p.id } });
    }
    return r.id as string;
  }

  /** Retrato esperado de um utilizador (a allow-list do serviço). */
  function retrato(rotulo: string, papeisDe: { id: string; nome: string }[], ativo = true) {
    return {
      id: ids[rotulo],
      nome: `Pessoa ${rotulo}`,
      email: `aud737-${rotulo}-${sufixo}@test.mz`,
      ativo,
      papeis: papeisDe,
    };
  }

  function esperaLinha(l: any, esperado: { entity: string; entityId: string; action: string; actor: Actor; requestId: string }) {
    expect(l.entity).toBe(esperado.entity);
    expect(l.entityId).toBe(esperado.entityId);
    expect(l.action).toBe(esperado.action);
    expect(l.userId, 'actor').toBe(ids[esperado.actor]);
    expect(l.keycloakSub, 'actor (sub)').toBe(subs[esperado.actor]);
    expect(l.tenantId).toBe(tenantDe(esperado.actor));
    expect(l.requestId).toBe(esperado.requestId);
  }

  /** A2: o valor não aparece em nenhuma coluna de nenhuma linha do tenant. */
  async function esperaSemValor(tenantId: string, valor: string) {
    expect(valor.length, 'a palavra-passe tem de ser um valor reconhecível').toBeGreaterThanOrEqual(8);
    const todas = await linhas(tenantId);
    expect(todas.length).toBeGreaterThan(0);
    for (const l of todas) {
      expect(JSON.stringify(l), `AuditLog ${l.id} (${l.entity}/${l.action})`).not.toContain(valor);
    }
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ runWithRequestContext: runReq } = await import('@/server/observability/context'));
    ({ userAdminService: svc } = await import('@/server/services/plataforma/user-admin.service'));
    rbac = await import('../../prisma/seed/rbac');

    for (const [id, slug] of [
      [TENANT, `aud737-${sufixo}`],
      [SOLO, `aud737-solo-${sufixo}`],
      [FALHA, `aud737-falha-${sufixo}`],
    ]) {
      await db.tenant.create({ data: { id, nome: `Tenant ${slug}`, slug, nuit: await nuitUnico(db) } });
    }
    for (const r of await rbac.seedRbac(db, TENANT)) papeis[r.nome] = r.id;
    for (const r of await rbac.seedRbac(db, FALHA)) papeisFalha[r.nome] = r.id;
    for (const r of await rbac.seedRbac(db, SOLO)) papelSolo[r.nome] = r.id;

    // Tenant principal
    await novoUser('admin', TENANT, [papeis.ADMIN]);
    await novoUser('admin2', TENANT, [papeis.ADMIN]);
    await novoUser('gestor', TENANT, [papeis.GESTOR]);
    for (const r of ['opAtribuir', 'opRepor', 'opDesactivar', 'opRemover1', 'opRemover2', 'opCommit']) {
      await novoUser(r, TENANT, [papeis.OPERADOR]);
    }
    const [c1, c2, c3] = permsDe('OPERADOR');
    papeis.EDITAR = await papelCustom(TENANT, `EDITAR_${sufixo}`, [c1]);
    papeis.REMOVER = await papelCustom(TENANT, `REMOVER_${sufixo}`, [c2, c3]);
    await db.userRole.createMany({
      data: [
        { userId: ids.opRemover1, roleId: papeis.REMOVER },
        { userId: ids.opRemover2, roleId: papeis.REMOVER },
      ],
    });
    // #706: papel não-sistema com uma permissão que o GESTOR não tem.
    const soAdmin = permsDe('ADMIN').find((c) => !permsDe('GESTOR').includes(c))!;
    papeis.SO_ADMIN = await papelCustom(TENANT, `SO_ADMIN_${sufixo}`, [soAdmin]);

    // Tenant de um só administrador (ULTIMO_ADMIN)
    await novoUser('solo', SOLO, [papelSolo.ADMIN]);

    // Tenant FALHA: toda a escrita de AuditLog falha (A4a)
    await novoUser('adminFalha', FALHA, [papeisFalha.ADMIN]);
    await novoUser('admin2Falha', FALHA, [papeisFalha.ADMIN]);
    await novoUser('opFalha', FALHA, [papeisFalha.OPERADOR]);
    papeisFalha.EDITAR = await papelCustom(FALHA, `EDITAR_F_${sufixo}`, [c1]);
    papeisFalha.REMOVER = await papelCustom(FALHA, `REMOVER_F_${sufixo}`, [c2]);
    await db.userRole.create({ data: { userId: ids.opFalha, roleId: papeisFalha.REMOVER } });

    await db.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION falha_trilho_737() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'falha injectada no trilho (#737)'; END $$`);
    await db.$executeRawUnsafe(`
      CREATE TRIGGER falha_trilho_737 BEFORE INSERT ON "AuditLog"
      FOR EACH ROW WHEN (NEW."tenantId" = '${FALHA}') EXECUTE FUNCTION falha_trilho_737()`);

    // A4b: falha no COMMIT da escrita de negócio, só para o alvo `opCommit`.
    await db.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION falha_commit_737() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'falha injectada no COMMIT (#737)'; END $$`);
    await db.$executeRawUnsafe(`
      CREATE CONSTRAINT TRIGGER falha_commit_737_user AFTER UPDATE ON "User"
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
      WHEN (NEW.id = '${ids.opCommit}') EXECUTE FUNCTION falha_commit_737()`);
    await db.$executeRawUnsafe(`
      CREATE CONSTRAINT TRIGGER falha_commit_737_userrole AFTER INSERT ON "UserRole"
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
      WHEN (NEW."userId" = '${ids.opCommit}') EXECUTE FUNCTION falha_commit_737()`);
  }, 120_000);

  afterAll(async () => {
    if (!db) return;
    await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS falha_trilho_737 ON "AuditLog"');
    await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS falha_trilho_737()');
    await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS falha_commit_737_user ON "User"');
    await db.$executeRawUnsafe('DROP TRIGGER IF EXISTS falha_commit_737_userrole ON "UserRole"');
    await db.$executeRawUnsafe('DROP FUNCTION IF EXISTS falha_commit_737()');
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ── A1 uma linha por operação, com actor, alvo, antes/depois e operação ─────────────────────

  it('A1 atribuirRoles: User/UPDATE/ATRIBUIR_PAPEIS, papéis antes e depois', async () => {
    const { novas } = await novasLinhas(TENANT, () =>
      como('admin', (s, ctx) => s.atribuirRoles({ userId: ids.opAtribuir, roleIds: [papeis.GESTOR] }, ctx), 'req-737-atribuir'),
    );
    expect(novas).toHaveLength(1);
    const [l] = novas;
    esperaLinha(l, { entity: 'User', entityId: ids.opAtribuir, action: 'UPDATE', actor: 'admin', requestId: 'req-737-atribuir' });
    expect(l.data).toEqual({
      operacao: 'ATRIBUIR_PAPEIS',
      before: retrato('opAtribuir', [{ id: papeis.OPERADOR, nome: 'OPERADOR' }]),
      after: retrato('opAtribuir', [{ id: papeis.GESTOR, nome: 'GESTOR' }]),
    });
  });

  it('A1 actualizarRole: Role/UPDATE/ACTUALIZAR, nome e permissões antes e depois', async () => {
    const [c1, c2] = permsDe('OPERADOR');
    const { novas } = await novasLinhas(TENANT, () =>
      como(
        'admin',
        (s, ctx) => s.actualizarRole(papeis.EDITAR, { nome: `EDITADO_${sufixo}`, permissionCodes: [c2, c1] }, ctx),
        'req-737-papel',
      ),
    );
    expect(novas).toHaveLength(1);
    const [l] = novas;
    esperaLinha(l, { entity: 'Role', entityId: papeis.EDITAR, action: 'UPDATE', actor: 'admin', requestId: 'req-737-papel' });
    expect(l.data).toEqual({
      operacao: 'ACTUALIZAR',
      before: { id: papeis.EDITAR, nome: `EDITAR_${sufixo}`, descricao: `desc EDITAR_${sufixo}`, isSystem: false, permissoes: [c1] },
      after: {
        id: papeis.EDITAR,
        nome: `EDITADO_${sufixo}`,
        descricao: `desc EDITAR_${sufixo}`,
        isSystem: false,
        permissoes: [c1, c2].sort(),
      },
    });
  });

  it('A1 removerRole: Role/DELETE/REMOVER, o «antes» nomeia quem perde o papel', async () => {
    const [, c2, c3] = permsDe('OPERADOR');
    const { novas } = await novasLinhas(TENANT, () =>
      como('admin', (s, ctx) => s.removerRole(papeis.REMOVER, ctx), 'req-737-remover'),
    );
    expect(novas).toHaveLength(1);
    const [l] = novas;
    esperaLinha(l, { entity: 'Role', entityId: papeis.REMOVER, action: 'DELETE', actor: 'admin', requestId: 'req-737-remover' });
    expect(l.data).toEqual({
      operacao: 'REMOVER',
      before: {
        id: papeis.REMOVER,
        nome: `REMOVER_${sufixo}`,
        descricao: `desc REMOVER_${sufixo}`,
        isSystem: false,
        permissoes: [c2, c3].sort(),
        utilizadores: [ids.opRemover1, ids.opRemover2].sort(),
      },
      after: null,
    });
    expect(await db.role.findUnique({ where: { id: papeis.REMOVER } })).toBeNull();
  });

  it('A1 reporPalavraPasse (#800): User/UPDATE/REPOR_PALAVRA_PASSE, ligação enviada, nada devolvido', async () => {
    const { r: devolvido, novas } = await novasLinhas(TENANT, () =>
      como('admin', (s, ctx) => s.reporPalavraPasse(ids.opRepor, ctx), 'req-737-repor'),
    );
    expect(devolvido).toBeUndefined();
    expect(kc.dispararRecuperacaoPalavraPasse).toHaveBeenCalledWith(subs.opRepor);
    expect(kc.definirPalavraPasse).not.toHaveBeenCalled();
    expect(novas).toHaveLength(1);
    const [l] = novas;
    esperaLinha(l, { entity: 'User', entityId: ids.opRepor, action: 'UPDATE', actor: 'admin', requestId: 'req-737-repor' });
    const r = retrato('opRepor', [{ id: papeis.OPERADOR, nome: 'OPERADOR' }]);
    expect(l.data).toEqual({
      operacao: 'REPOR_PALAVRA_PASSE',
      before: r,
      after: { ...r, ligacaoDeReposicaoEnviada: true },
    });
  });

  it('A3 reporPalavraPasse (#800): o Keycloak recusa o envio → ENVIO_REPOSICAO_FALHOU, sem linha', async () => {
    kc.dispararRecuperacaoPalavraPasse.mockResolvedValueOnce(false);
    const antes = await contar(TENANT);
    const erro = await capturarErro(() => como('admin', (s, ctx) => s.reporPalavraPasse(ids.opRepor, ctx)));
    expect(erro?.name).toBe('BusinessRuleError');
    expect(erro?.code).toBe('ENVIO_REPOSICAO_FALHOU');
    expect(await contar(TENANT)).toBe(antes);
  });

  it('A1 desactivarUtilizador: User/UPDATE/DESACTIVAR, activo → inactivo', async () => {
    const { novas } = await novasLinhas(TENANT, () =>
      como('admin', (s, ctx) => s.desactivarUtilizador(ids.opDesactivar, ctx), 'req-737-desactivar'),
    );
    expect(novas).toHaveLength(1);
    const [l] = novas;
    esperaLinha(l, { entity: 'User', entityId: ids.opDesactivar, action: 'UPDATE', actor: 'admin', requestId: 'req-737-desactivar' });
    const papelOp = [{ id: papeis.OPERADOR, nome: 'OPERADOR' }];
    expect(l.data).toEqual({
      operacao: 'DESACTIVAR',
      before: retrato('opDesactivar', papelOp, true),
      after: retrato('opDesactivar', papelOp, false),
    });
  });

  it('A1+A2 criarUtilizador (palavra-passe): User/CREATE/CRIAR, sem a palavra-passe inicial', async () => {
    const email = `aud737-novo-pp-${sufixo}@test.mz`;
    const { r, novas } = await novasLinhas(TENANT, () =>
      como(
        'admin',
        (s, ctx) =>
          s.criarUtilizador(
            { nome: 'Nova Pessoa PP', email, roleIds: [papeis.OPERADOR], ativo: true, metodoAcesso: 'palavra-passe' },
            ctx,
          ),
        'req-737-criar-pp',
      ),
    );
    const { utilizador, palavraPasseInicial } = r as any;
    expect(typeof palavraPasseInicial).toBe('string');
    expect(kc.definirPalavraPasse).toHaveBeenCalledWith(expect.any(String), palavraPasseInicial, { temporaria: true });
    expect(novas).toHaveLength(1);
    const [l] = novas;
    expect(l.entity).toBe('User');
    expect(l.entityId).toBe(utilizador.id);
    expect(l.action).toBe('CREATE');
    expect(l.userId).toBe(ids.admin);
    expect(l.requestId).toBe('req-737-criar-pp');
    expect(l.data).toEqual({
      operacao: 'CRIAR',
      before: null,
      after: {
        id: utilizador.id,
        nome: 'Nova Pessoa PP',
        email,
        ativo: true,
        papeis: [{ id: papeis.OPERADOR, nome: 'OPERADOR' }],
        metodoAcesso: 'palavra-passe',
      },
    });
    await esperaSemValor(TENANT, palavraPasseInicial);
  });

  it('A1 criarUtilizador (convite): metodoAcesso convite', async () => {
    const email = `aud737-novo-conv-${sufixo}@test.mz`;
    const { r, novas } = await novasLinhas(TENANT, () =>
      como('admin', (s, ctx) =>
        s.criarUtilizador({ nome: 'Nova Pessoa Conv', email, roleIds: [papeis.OPERADOR], ativo: true, metodoAcesso: 'convite' }, ctx),
      ),
    );
    expect(novas).toHaveLength(1);
    expect(novas[0].entityId).toBe((r as any).utilizador.id);
    expect(novas[0].data.after.metodoAcesso).toBe('convite');
    expect(novas[0].data.operacao).toBe('CRIAR');
  });

  it('A1 criarRole: Role/CREATE/CRIAR, permissões ordenadas', async () => {
    const [c1, c2] = permsDe('OPERADOR');
    const nome = `NOVO_${sufixo}`;
    const { r, novas } = await novasLinhas(TENANT, () =>
      como('admin', (s, ctx) => s.criarRole({ nome, descricao: 'papel novo', permissionCodes: [c2, c1] }, ctx), 'req-737-criar-papel'),
    );
    const id = (r as any).id;
    expect(novas).toHaveLength(1);
    const [l] = novas;
    esperaLinha(l, { entity: 'Role', entityId: id, action: 'CREATE', actor: 'admin', requestId: 'req-737-criar-papel' });
    expect(l.data).toEqual({
      operacao: 'CRIAR',
      before: null,
      after: { id, nome, descricao: 'papel novo', isSystem: false, permissoes: [c1, c2].sort() },
    });
  });

  // ── A3 recusas não deixam linha ─────────────────────────────────────────────────────────────

  it('A3 ULTIMO_ADMIN: retirar o ADMIN ao único administrador → recusado, sem linha', async () => {
    const antes = await contar(SOLO);
    const erro = await capturarErro(() =>
      como('solo', (s, ctx) => s.atribuirRoles({ userId: ids.solo, roleIds: [papelSolo.OPERADOR] }, ctx)),
    );
    expect(erro?.code).toBe('ULTIMO_ADMIN');
    expect(await contar(SOLO)).toBe(antes);
  });

  it('A3 alvo não dominado (#706): o GESTOR sobre um ADMIN → recusado, sem linha', async () => {
    const antes = await contar(TENANT);
    const casos: [string, (s: any, ctx: any) => Promise<unknown>][] = [
      ['reporPalavraPasse', (s, ctx) => s.reporPalavraPasse(ids.admin, ctx)],
      ['desactivarUtilizador', (s, ctx) => s.desactivarUtilizador(ids.admin, ctx)],
      ['actualizarUtilizador', (s, ctx) => s.actualizarUtilizador(ids.admin, { nome: 'Sequestrado' }, ctx)],
      ['atribuirRoles', (s, ctx) => s.atribuirRoles({ userId: ids.admin, roleIds: [papeis.OPERADOR] }, ctx)],
      ['actualizarRole', (s, ctx) => s.actualizarRole(papeis.ADMIN, { nome: 'ADMIN_X' }, ctx)],
      ['removerRole', (s, ctx) => s.removerRole(papeis.SO_ADMIN, ctx)],
    ];
    for (const [nome, fn] of casos) {
      const erro = await capturarErro(() => como('gestor', fn));
      expect(erro?.code, nome).toBe('PERMISSAO_NAO_DELEGAVEL');
      expect(await contar(TENANT), `${nome}: nenhuma linha`).toBe(antes);
    }
    expect(kc.definirPalavraPasse).not.toHaveBeenCalled();
    expect(kc.dispararRecuperacaoPalavraPasse).not.toHaveBeenCalled();
    expect(kc.definirActivo).not.toHaveBeenCalled();
  });

  // ── A4a o trilho falha → a escrita de negócio não fica ─────────────────────────────────────

  describe('A4a — a escrita do trilho falha (tenant FALHA)', () => {
    async function estadoUser(id: string) {
      const u = await db.user.findUnique({ where: { id }, include: { roles: true } });
      return { nome: u.nome, ativo: u.ativo, roles: u.roles.map((ur: any) => ur.roleId).sort() };
    }
    async function estadoRole(id: string) {
      const r = await db.role.findUnique({ where: { id }, include: { permissions: true } });
      return r && { nome: r.nome, perms: r.permissions.map((p: any) => p.permissionId).sort() };
    }

    it('desactivarUtilizador: falha e o utilizador continua activo', async () => {
      const antes = await estadoUser(ids.opFalha);
      const erro = await capturarErro(() => como('adminFalha', (s, ctx) => s.desactivarUtilizador(ids.opFalha, ctx)));
      expect(erro).toBeDefined();
      expect(await estadoUser(ids.opFalha)).toEqual(antes);
      expect(antes.ativo).toBe(true);
    });

    it('actualizarUtilizador: falha e o nome fica', async () => {
      const antes = await estadoUser(ids.opFalha);
      const erro = await capturarErro(() =>
        como('adminFalha', (s, ctx) => s.actualizarUtilizador(ids.opFalha, { nome: 'Nome Novo' }, ctx)),
      );
      expect(erro).toBeDefined();
      expect(await estadoUser(ids.opFalha)).toEqual(antes);
    });

    it('atribuirRoles: falha e os papéis ficam', async () => {
      const antes = await estadoUser(ids.opFalha);
      const erro = await capturarErro(() =>
        como('adminFalha', (s, ctx) => s.atribuirRoles({ userId: ids.opFalha, roleIds: [papeisFalha.GESTOR] }, ctx)),
      );
      expect(erro).toBeDefined();
      expect(await estadoUser(ids.opFalha)).toEqual(antes);
    });

    it('reporPalavraPasse: falha (o envio já saiu, #737/#800) e não devolve nada', async () => {
      let devolvida: unknown = 'NADA';
      const erro = await capturarErro(async () => {
        devolvida = await como('adminFalha', (s, ctx) => s.reporPalavraPasse(ids.opFalha, ctx));
      });
      expect(erro).toBeDefined();
      expect(devolvida).toBe('NADA');
    });

    it('criarUtilizador: falha, o User não fica e a identidade criada é apagada', async () => {
      const email = `aud737-falha-novo-${sufixo}@test.mz`;
      const erro = await capturarErro(() =>
        como('adminFalha', (s, ctx) =>
          s.criarUtilizador(
            { nome: 'Nunca', email, roleIds: [papeisFalha.OPERADOR], ativo: true, metodoAcesso: 'palavra-passe' },
            ctx,
          ),
        ),
      );
      expect(erro).toBeDefined();
      expect(await db.user.findFirst({ where: { email } })).toBeNull();
      expect(kc.eliminarUtilizador).toHaveBeenCalledOnce();
    });

    it('criarRole: falha e o papel não fica', async () => {
      const nome = `NUNCA_${sufixo}`;
      const erro = await capturarErro(() =>
        como('adminFalha', (s, ctx) => s.criarRole({ nome, permissionCodes: [permsDe('OPERADOR')[0]] }, ctx)),
      );
      expect(erro).toBeDefined();
      expect(await db.role.findFirst({ where: { tenantId: FALHA, nome } })).toBeNull();
    });

    it('actualizarRole: falha e nome e permissões ficam', async () => {
      const antes = await estadoRole(papeisFalha.EDITAR);
      const erro = await capturarErro(() =>
        como('adminFalha', (s, ctx) =>
          s.actualizarRole(papeisFalha.EDITAR, { nome: 'X_FALHA', permissionCodes: permsDe('OPERADOR').slice(0, 3) }, ctx),
        ),
      );
      expect(erro).toBeDefined();
      expect(await estadoRole(papeisFalha.EDITAR)).toEqual(antes);
    });

    it('removerRole: falha e o papel (e quem o tem) fica', async () => {
      const antesUser = await estadoUser(ids.opFalha);
      const erro = await capturarErro(() => como('adminFalha', (s, ctx) => s.removerRole(papeisFalha.REMOVER, ctx)));
      expect(erro).toBeDefined();
      expect(await estadoRole(papeisFalha.REMOVER)).not.toBeNull();
      expect(await estadoUser(ids.opFalha)).toEqual(antesUser);
    });

    it('nenhuma linha no tenant FALHA (o trigger nunca deixou passar nada)', async () => {
      expect(await contar(FALHA)).toBe(0);
    });
  });

  // ── A4b a escrita de negócio falha no COMMIT → não fica trilho órfão ────────────────────────

  it('A4b desactivarUtilizador: o COMMIT falha → nem User inactivo nem AuditLog', async () => {
    const antes = await contar(TENANT);
    const erro = await capturarErro(() => como('admin', (s, ctx) => s.desactivarUtilizador(ids.opCommit, ctx)));
    expect(erro).toBeDefined();
    expect((await db.user.findUnique({ where: { id: ids.opCommit } })).ativo).toBe(true);
    expect(await contar(TENANT)).toBe(antes);
  });

  it('A4b atribuirRoles: o COMMIT falha → nem papéis novos nem AuditLog', async () => {
    const antes = await contar(TENANT);
    const erro = await capturarErro(() =>
      como('admin', (s, ctx) => s.atribuirRoles({ userId: ids.opCommit, roleIds: [papeis.GESTOR] }, ctx)),
    );
    expect(erro).toBeDefined();
    const roles = await db.userRole.findMany({ where: { userId: ids.opCommit } });
    expect(roles.map((r: any) => r.roleId)).toEqual([papeis.OPERADOR]);
    expect(await contar(TENANT)).toBe(antes);
  });
});
