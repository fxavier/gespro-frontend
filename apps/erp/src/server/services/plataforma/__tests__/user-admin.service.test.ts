import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => {
  // #98: o limite do plano lê a Assinatura (ausente = ilimitado) e conta os
  // `User` activos — pode fazê-lo no client cru ou numa tx. Ambos dobrados;
  // por omissão sem Assinatura, para que estes testes continuem a exercitar o
  // que exercitavam. Os limites têm o seu oráculo em
  // test/integration/limites-plano-98.test.ts.
  const assinaturaFind = vi.fn(async () => null);
  // #737: as escritas de `User`/`Role` passaram para dentro da tx (com o trilho na mesma tx).
  // O duplo do `tx` partilha com o cliente cru os MESMOS `vi.fn` de update/delete, para que as
  // afirmações sobre a escrita (`userUpdate`, `roleDelete`) continuem a provar que ela aconteceu
  // — agora dentro da tx. As leituras do `registarAuditoriaEmTx` (actor) e do «depois»/afectados
  // usam a mesma regra do cliente cru (ver `eChamador`); o trilho em si tem o seu oráculo em
  // test/integration/auditoria-identidade-737.test.ts.
  const userFindFirst = vi.fn();
  const userUpdate = vi.fn();
  const roleFindFirst = vi.fn();
  const roleDelete = vi.fn();
  const auditLogCreateMany = vi.fn(async () => ({ count: 1 }));
  const mockTx = {
    // #961: a tranca `FOR NO KEY UPDATE` do `actualizarUtilizador` — o duplo só a aceita.
    $queryRaw: vi.fn(async () => []),
    user: {
      create: vi.fn(),
      count: vi.fn(async () => 1),
      update: userUpdate,
      findFirst: vi.fn((args: any) =>
        args?.where?.id === 'caller-id'
          ? Promise.resolve({ id: 'caller-id', keycloakSub: 'kc-sub-caller' })
          : userFindFirst(args),
      ),
    },
    assinatura: { findUnique: assinaturaFind, findFirst: assinaturaFind },
    userRole: { createMany: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn(async () => []) },
    role: { create: vi.fn(), update: vi.fn(), delete: roleDelete, findFirst: roleFindFirst },
    rolePermission: { createMany: vi.fn(), deleteMany: vi.fn() },
    auditLog: { createMany: auditLogCreateMany },
  };
  return {
    mockTx,
    assinaturaFind,
    userFindFirst,
    userFindMany: vi.fn(),
    userCount: vi.fn(), // Wave 3: contarAdminsAtivos
    userUpdate,
    roleFindFirst,
    roleFindMany: vi.fn(),
    roleDelete,
    auditLogCreateMany,
    permFindMany: vi.fn(),
    $transaction: vi.fn(async (fn: (tx: typeof mockTx) => unknown) => fn(mockTx)),
  };
});

// Keycloak Admin API — dublada: os unitários não tocam em rede (ADR-0013 §6).
const kc = vi.hoisted(() => ({
  garantirUtilizador: vi.fn(async () => ({ sub: 'kc-sub-novo', criado: true })),
  dispararEmailAccoes: vi.fn(async () => true),
  definirActivo: vi.fn(async () => undefined),
  definirPalavraPasse: vi.fn(async () => undefined),
  // #800: a reposição envia ao próprio a ligação UPDATE_PASSWORD; `false` = o Keycloak recusou.
  dispararRecuperacaoPalavraPasse: vi.fn(async (_sub: string) => true),
  eliminarUtilizador: vi.fn(async () => undefined),
}));
vi.mock('@/server/auth/keycloak', () => kc);

// Sessão — o travão do ADR-0031 (criar/reactivar exige e-mail confirmado) lê
// `session.user.emailVerificado`. `@/lib/auth` não carrega fora do runtime do
// Next, portanto é dublada. Por omissão CONFIRMADO, para que os testes que já
// existiam continuem a exercitar o que exercitavam; o travão tem os seus.
const sessao = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock('@/lib/auth', () => sessao);

function comEmail(emailVerificado: boolean | undefined) {
  sessao.auth.mockResolvedValue({
    user: { id: 'caller-id', tenantId: 'tenant-1', permissions: CALLER_PERMS, emailVerificado },
  });
}

// #181: o actor só delega o que tem. O chamador destes testes é um ADMIN com todas
// as permissões que os casos usam — coerente nas três fontes possíveis (BD, sessão
// e `ctx.permissions` do createSafeAction), para que os casos continuem a exercitar
// o que exercitavam. O travão tem o seu oráculo em
// test/integration/papeis-escalada-181.test.ts.
const caller = vi.hoisted(() => {
  const perms = [
    { id: 'perm-1', code: 'vendas:ver', descricao: null },
    { id: 'perm-2', code: 'vendas:criar', descricao: null },
  ];
  const role = {
    id: 'role-caller',
    tenantId: 'tenant-1',
    nome: 'ADMIN',
    descricao: null,
    isSystem: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    permissions: perms.map((permission) => ({ permission })),
  };
  const user = {
    id: 'caller-id',
    tenantId: 'tenant-1',
    keycloakSub: 'kc-sub-caller',
    nome: 'Administrador',
    email: 'admin@demo.mz',
    ativo: true,
    primeiroAcessoEm: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    roles: [{ role, roleId: role.id, userId: 'caller-id' }],
  };
  return { perms, role, user };
});
const CALLER_PERMS = caller.perms.map((p) => p.code);
// Leituras do PRÓPRIO actor (where.id === 'caller-id') devolvem sempre o ADMIN e não
// consomem as respostas enfileiradas dos casos; tudo o resto vai ao mock do caso.
const eChamador = (args: any) => args?.where?.id === 'caller-id';

vi.mock('@/server/db/client', () => ({
  prismaBase: {
    user: {
      findFirst: vi.fn((args: any) => (eChamador(args) ? Promise.resolve(caller.user) : mocks.userFindFirst(args))),
      findUnique: vi.fn((args: any) => (eChamador(args) ? Promise.resolve(caller.user) : mocks.userFindFirst(args))),
      findMany: mocks.userFindMany,
      count: mocks.userCount,
      update: mocks.userUpdate,
    },
    role: {
      findFirst: mocks.roleFindFirst,
      findMany: mocks.roleFindMany,
      delete: mocks.roleDelete,
    },
    permission: { findMany: mocks.permFindMany },
    assinatura: { findUnique: mocks.assinaturaFind, findFirst: mocks.assinaturaFind },
    userRole: {
      upsert: vi.fn(),
      deleteMany: vi.fn(),
      createMany: vi.fn(),
      findMany: vi.fn(async () => caller.user.roles),
    },
    rolePermission: {
      deleteMany: vi.fn(),
      createMany: vi.fn(),
      findMany: vi.fn(async () =>
        caller.perms.map((permission) => ({ roleId: caller.role.id, permissionId: permission.id, permission })),
      ),
    },
    $transaction: mocks.$transaction,
  },
}));

import { userAdminService } from '../user-admin.service';
import { NotFoundError, BusinessRuleError } from '@/lib/errors';

// `permissions` é a forma do ActionCtx que o createSafeAction passa ao handler.
const CTX = { tenantId: 'tenant-1', userId: 'caller-id', permissions: new Set(CALLER_PERMS) };

const PERM_VER = { id: 'perm-1', code: 'vendas:ver', descricao: null };
const PERM_CRIAR = { id: 'perm-2', code: 'vendas:criar', descricao: null };

const DEMO_ROLE = {
  id: 'role-1',
  tenantId: 'tenant-1',
  nome: 'VENDEDOR',
  descricao: null,
  isSystem: false,
  createdAt: new Date(),
  updatedAt: new Date(),
  permissions: [{ permission: PERM_VER }],
};

const SYSTEM_ROLE = { ...DEMO_ROLE, id: 'role-sys', nome: 'ADMIN', isSystem: true };

const DEMO_USER = {
  id: 'user-42',
  tenantId: 'tenant-1',
  keycloakSub: 'kc-sub-42',
  nome: 'Alice',
  email: 'alice@demo.mz',
  ativo: true,
  primeiroAcessoEm: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  deletedAt: null,
  roles: [{ role: DEMO_ROLE }],
};

beforeEach(() => {
  vi.clearAllMocks();
  comEmail(true);
  mocks.userFindFirst.mockResolvedValue(DEMO_USER);
  mocks.roleFindFirst.mockResolvedValue(DEMO_ROLE);
  mocks.permFindMany.mockResolvedValue([PERM_VER, PERM_CRIAR]);
  // Por defeito: há 2 admins activos → guard não dispara
  mocks.userCount.mockResolvedValue(2);
  // #800: actualizarRole/removerRole lêem os titulares do papel — por omissão nenhum. O travão
  // tem o seu oráculo em test/integration/gestao-utilizadores-800.test.ts.
  mocks.userFindMany.mockResolvedValue([]);
  kc.dispararRecuperacaoPalavraPasse.mockResolvedValue(true);
  mocks.$transaction.mockImplementation(async (fn: (tx: typeof mocks.mockTx) => unknown) => fn(mocks.mockTx));
});

describe('userAdminService.obterUtilizador', () => {
  it('mapeia roles e permissões correctamente', async () => {
    const row = await userAdminService.obterUtilizador('user-42', CTX);
    expect(row.roles).toHaveLength(1);
    expect(row.roles[0].nome).toBe('VENDEDOR');
    expect(row.permissoes).toContain('vendas:ver');
  });

  it('lança NotFoundError se utilizador não existe no tenant', async () => {
    mocks.userFindFirst.mockResolvedValue(null);
    await expect(userAdminService.obterUtilizador('x', CTX)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('userAdminService.criarUtilizador', () => {
  it('convida: Keycloak PRIMEIRO, depois tx local, depois e-mail de acções (ADR-0013 §5-bis)', async () => {
    mocks.userFindFirst.mockResolvedValueOnce(null); // sem duplicado email (global)
    mocks.roleFindMany.mockResolvedValue([DEMO_ROLE]);
    mocks.mockTx.user.create.mockResolvedValue(DEMO_USER);
    mocks.mockTx.userRole.createMany.mockResolvedValue({ count: 1 });
    mocks.userFindFirst.mockResolvedValueOnce(DEMO_USER); // fetchUser após criar

    const { utilizador, palavraPasseInicial } = await userAdminService.criarUtilizador(
      { nome: 'Alice', email: 'alice@demo.mz', roleIds: ['role-1'], ativo: true, metodoAcesso: 'convite' },
      CTX,
    );
    // Convite por e-mail: as acções são escolha explícita (sem omissão), e
    // aqui a verificação PENDENTE é a certa — é o clique no e-mail que prova
    // o endereço de quem foi convidado.
    expect(kc.garantirUtilizador).toHaveBeenCalledWith({
      email: 'alice@demo.mz',
      nome: 'Alice',
      accoes: ['VERIFY_EMAIL', 'UPDATE_PASSWORD'],
      emailVerificado: false,
    });
    expect(mocks.$transaction).toHaveBeenCalledOnce();
    // O user local nasce com o sub devolvido pelo Keycloak
    expect(mocks.mockTx.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ keycloakSub: 'kc-sub-novo' }),
      }),
    );
    // Keycloak antes da transacção — a ordem inversa deixaria User sem identidade
    expect(kc.garantirUtilizador.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.$transaction.mock.invocationCallOrder[0],
    );
    expect(kc.dispararEmailAccoes).toHaveBeenCalledWith('kc-sub-novo');
    expect(utilizador.email).toBe('alice@demo.mz');
    // No modo convite não se gera palavra-passe nenhuma.
    expect(palavraPasseInicial).toBeNull();
    expect(kc.definirPalavraPasse).not.toHaveBeenCalled();
  });

  it('recusa e-mail já registado — unicidade GLOBAL, com a mensagem das duas empresas', async () => {
    mocks.userFindFirst.mockResolvedValue(DEMO_USER);
    await expect(
      userAdminService.criarUtilizador(
        { nome: 'X', email: 'alice@demo.mz', roleIds: ['role-1'], ativo: true, metodoAcesso: 'convite' },
        CTX,
      ),
    ).rejects.toMatchObject({
      code: 'EMAIL_JA_REGISTADO',
      message: expect.stringContaining('dois endereços de e-mail'),
    });
    expect(kc.garantirUtilizador).not.toHaveBeenCalled();
  });

  it('lança NotFoundError se roleId não existe no tenant (sem tocar no Keycloak)', async () => {
    mocks.userFindFirst.mockResolvedValueOnce(null); // sem duplicado email
    mocks.roleFindMany.mockResolvedValue([]);
    await expect(
      userAdminService.criarUtilizador(
        { nome: 'X', email: 'x@x.com', roleIds: ['role-nao-existe'], ativo: true, metodoAcesso: 'convite' },
        CTX,
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(kc.garantirUtilizador).not.toHaveBeenCalled();
  });

  // #549: uma identidade que já existia no realm sem `User` local (p.ex. a do
  // administrador de plataforma) não é do ADMIN do tenant — nem para lhe pôr
  // palavra-passe, nem para a ligar a um `User` dele e mandar-lhe e-mail.
  it.each(['palavra-passe', 'convite'] as const)(
    'recusa identidade Keycloak preexistente (modo %s) sem escrever nada',
    async (metodoAcesso) => {
      mocks.userFindFirst.mockResolvedValueOnce(null); // sem User local com o e-mail
      mocks.roleFindMany.mockResolvedValue([DEMO_ROLE]);
      kc.garantirUtilizador.mockResolvedValueOnce({ sub: 'kc-plataforma-admin', criado: false });

      await expect(
        userAdminService.criarUtilizador(
          { nome: 'X', email: 'plataforma@gespro.mz', roleIds: ['role-1'], ativo: true, metodoAcesso },
          CTX,
        ),
      ).rejects.toMatchObject({ code: 'EMAIL_JA_REGISTADO' });
      expect(kc.definirPalavraPasse).not.toHaveBeenCalled();
      expect(mocks.$transaction).not.toHaveBeenCalled();
      expect(mocks.mockTx.user.create).not.toHaveBeenCalled();
      expect(kc.dispararEmailAccoes).not.toHaveBeenCalled();
      // Não é nossa: não se apaga.
      expect(kc.eliminarUtilizador).not.toHaveBeenCalled();
    },
  );

  it('falha da tx depois de criar a identidade → apaga-a e relança o erro original', async () => {
    mocks.userFindFirst.mockResolvedValueOnce(null); // sem duplicado email
    mocks.userFindFirst.mockResolvedValueOnce(null); // ninguém referencia o sub
    mocks.roleFindMany.mockResolvedValue([DEMO_ROLE]);
    const erro = new Error('tx caiu');
    mocks.$transaction.mockRejectedValueOnce(erro);

    await expect(
      userAdminService.criarUtilizador(
        { nome: 'Alice', email: 'alice@demo.mz', roleIds: ['role-1'], ativo: true, metodoAcesso: 'convite' },
        CTX,
      ),
    ).rejects.toBe(erro);
    expect(kc.eliminarUtilizador).toHaveBeenCalledWith('kc-sub-novo');
    expect(kc.dispararEmailAccoes).not.toHaveBeenCalled();
  });

  it('falha ao definir a palavra-passe → apaga a identidade, sem tx, e relança o erro original', async () => {
    mocks.userFindFirst.mockResolvedValueOnce(null);
    mocks.userFindFirst.mockResolvedValueOnce(null);
    mocks.roleFindMany.mockResolvedValue([DEMO_ROLE]);
    const erro = new Error('keycloak caiu');
    kc.definirPalavraPasse.mockRejectedValueOnce(erro);

    await expect(
      userAdminService.criarUtilizador(
        { nome: 'Alice', email: 'alice@demo.mz', roleIds: ['role-1'], ativo: true, metodoAcesso: 'palavra-passe' },
        CTX,
      ),
    ).rejects.toBe(erro);
    expect(kc.eliminarUtilizador).toHaveBeenCalledWith('kc-sub-novo');
    expect(mocks.$transaction).not.toHaveBeenCalled();
  });

  it('a remoção da identidade também falha → continua a relançar o erro original', async () => {
    mocks.userFindFirst.mockResolvedValueOnce(null);
    mocks.userFindFirst.mockResolvedValueOnce(null);
    mocks.roleFindMany.mockResolvedValue([DEMO_ROLE]);
    const erro = new Error('tx caiu');
    mocks.$transaction.mockRejectedValueOnce(erro);
    kc.eliminarUtilizador.mockRejectedValueOnce(new Error('keycloak caiu'));

    await expect(
      userAdminService.criarUtilizador(
        { nome: 'Alice', email: 'alice@demo.mz', roleIds: ['role-1'], ativo: true, metodoAcesso: 'convite' },
        CTX,
      ),
    ).rejects.toBe(erro);
  });

  it('não apaga a identidade se um User já referencia o sub (corrida)', async () => {
    mocks.userFindFirst.mockResolvedValueOnce(null); // sem duplicado email
    mocks.userFindFirst.mockResolvedValueOnce({ id: 'user-outro' }); // o sub já tem dono
    mocks.roleFindMany.mockResolvedValue([DEMO_ROLE]);
    const erro = new Error('tx caiu');
    mocks.$transaction.mockRejectedValueOnce(erro);

    await expect(
      userAdminService.criarUtilizador(
        { nome: 'Alice', email: 'alice@demo.mz', roleIds: ['role-1'], ativo: true, metodoAcesso: 'convite' },
        CTX,
      ),
    ).rejects.toBe(erro);
    expect(kc.eliminarUtilizador).not.toHaveBeenCalled();
  });
});

describe('userAdminService.criarUtilizador — modo palavra-passe (ADR-0030)', () => {
  it('cria sem VERIFY_EMAIL, define temporária e não envia e-mail nenhum', async () => {
    mocks.userFindFirst.mockResolvedValueOnce(null);
    mocks.roleFindMany.mockResolvedValue([DEMO_ROLE]);
    mocks.mockTx.user.create.mockResolvedValue(DEMO_USER);
    mocks.mockTx.userRole.createMany.mockResolvedValue({ count: 1 });
    mocks.userFindFirst.mockResolvedValueOnce(DEMO_USER);

    const { palavraPasseInicial } = await userAdminService.criarUtilizador(
      {
        nome: 'Alice',
        email: 'alice@demo.mz',
        roleIds: ['role-1'],
        ativo: true,
        metodoAcesso: 'palavra-passe',
      },
      CTX,
    );

    // Com VERIFY_EMAIL pendente o direct grant recusaria à mesma: a conta
    // nasce com o e-mail dado por bom e só a mudança de palavra-passe pendente.
    expect(kc.garantirUtilizador).toHaveBeenCalledWith({
      email: 'alice@demo.mz',
      nome: 'Alice',
      accoes: ['UPDATE_PASSWORD'],
      emailVerificado: true,
    });
    expect(palavraPasseInicial).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);
    expect(kc.definirPalavraPasse).toHaveBeenCalledWith('kc-sub-novo', palavraPasseInicial, {
      temporaria: true,
    });
    expect(kc.dispararEmailAccoes).not.toHaveBeenCalled();
  });
});

describe('userAdminService.reporPalavraPasse (#800: ligação por e-mail, nada volta ao actor)', () => {
  it('envia ao próprio a ligação de reposição, não devolve palavra-passe nem a escreve', async () => {
    mocks.userFindFirst.mockResolvedValue(DEMO_USER);

    const devolvido = await userAdminService.reporPalavraPasse(DEMO_USER.id, CTX);

    expect(devolvido).toBeUndefined();
    expect(kc.dispararRecuperacaoPalavraPasse).toHaveBeenCalledOnce();
    expect(kc.dispararRecuperacaoPalavraPasse).toHaveBeenCalledWith(DEMO_USER.keycloakSub);
    // A temporária devolvida era o que deixava um par entrar como o outro.
    expect(kc.definirPalavraPasse).not.toHaveBeenCalled();
    expect(kc.dispararEmailAccoes).not.toHaveBeenCalled();
  });

  it('grava o trilho REPOR_PALAVRA_PASSE com «ligação enviada», sem mudança obrigatória', async () => {
    mocks.userFindFirst.mockResolvedValue(DEMO_USER);

    await userAdminService.reporPalavraPasse(DEMO_USER.id, CTX);

    expect(mocks.auditLogCreateMany).toHaveBeenCalledOnce();
    const linhas = (mocks.auditLogCreateMany.mock.calls[0] as any[])[0].data;
    const linha = Array.isArray(linhas) ? linhas : [linhas];
    expect(linha).toHaveLength(1);
    expect(linha[0]).toMatchObject({ entity: 'User', entityId: DEMO_USER.id, action: 'UPDATE' });
    expect(linha[0].data.operacao).toBe('REPOR_PALAVRA_PASSE');
    expect(linha[0].data.after).toMatchObject({ ligacaoDeReposicaoEnviada: true });
    expect(linha[0].data.after).not.toHaveProperty('mudancaObrigatoriaNoAcesso');
    // A ordem: primeiro o Keycloak aceita o pedido, só depois o trilho.
    expect(kc.dispararRecuperacaoPalavraPasse.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.auditLogCreateMany.mock.invocationCallOrder[0],
    );
  });

  it('o Keycloak recusa o envio → ENVIO_REPOSICAO_FALHOU e nenhum trilho', async () => {
    mocks.userFindFirst.mockResolvedValue(DEMO_USER);
    kc.dispararRecuperacaoPalavraPasse.mockResolvedValue(false);

    await expect(userAdminService.reporPalavraPasse(DEMO_USER.id, CTX)).rejects.toMatchObject({
      name: 'BusinessRuleError',
      code: 'ENVIO_REPOSICAO_FALHOU',
    });
    expect(mocks.auditLogCreateMany).not.toHaveBeenCalled();
    expect(kc.definirPalavraPasse).not.toHaveBeenCalled();
  });

  it('não repõe a de um utilizador de outro tenant', async () => {
    mocks.userFindFirst.mockResolvedValue(null);
    await expect(userAdminService.reporPalavraPasse('outro', CTX)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(kc.dispararRecuperacaoPalavraPasse).not.toHaveBeenCalled();
    expect(kc.definirPalavraPasse).not.toHaveBeenCalled();
  });
});

describe('userAdminService.desactivarUtilizador', () => {
  it('lança BusinessRuleError ao auto-desactivar', async () => {
    mocks.userFindFirst.mockResolvedValue({ ...DEMO_USER, id: 'caller-id' });
    await expect(
      userAdminService.desactivarUtilizador('caller-id', CTX),
    ).rejects.toBeInstanceOf(BusinessRuleError);
  });

  it('desactiva NOS DOIS lados: Keycloak (com logout de sessões) e Postgres', async () => {
    const userSemAdmin = { ...DEMO_USER, roles: [] }; // sem role ADMIN
    mocks.userFindFirst.mockResolvedValue(userSemAdmin);
    mocks.userUpdate.mockResolvedValue(DEMO_USER);
    await expect(
      userAdminService.desactivarUtilizador('user-42', CTX),
    ).resolves.toBeUndefined();
    expect(kc.definirActivo).toHaveBeenCalledWith('kc-sub-42', false);
    expect(mocks.userUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ ativo: false }) }),
    );
    // #179: desactivar é reversível — não marca o utilizador como eliminado.
    expect(mocks.userUpdate.mock.calls[0][0].data).not.toHaveProperty('deletedAt');
  });

  it('Wave 3: lança ULTIMO_ADMIN ao desactivar o único admin activo', async () => {
    const adminUser = {
      ...DEMO_USER,
      id: 'user-42',
      roles: [{ role: { ...DEMO_ROLE, nome: 'ADMIN' } }],
    };
    mocks.userFindFirst.mockResolvedValue(adminUser);
    // Após excluir user-42, há 0 admins restantes
    mocks.userCount.mockResolvedValue(0);

    await expect(
      userAdminService.desactivarUtilizador('user-42', CTX),
    ).rejects.toMatchObject({ code: 'ULTIMO_ADMIN' });
  });

  it('Wave 3: desactiva admin quando há outro admin activo', async () => {
    const adminUser = {
      ...DEMO_USER,
      id: 'user-42',
      roles: [{ role: { ...DEMO_ROLE, nome: 'ADMIN' } }],
    };
    mocks.userFindFirst.mockResolvedValue(adminUser);
    // Há 1 outro admin activo (depois de excluir user-42)
    mocks.userCount.mockResolvedValue(1);
    mocks.userUpdate.mockResolvedValue(DEMO_USER);

    await expect(
      userAdminService.desactivarUtilizador('user-42', CTX),
    ).resolves.toBeUndefined();
  });
});

describe('userAdminService.atribuirRoles', () => {
  it('substitui roles em transacção (delete + createMany)', async () => {
    mocks.roleFindMany.mockResolvedValue([DEMO_ROLE]);
    mocks.mockTx.userRole.deleteMany.mockResolvedValue({ count: 1 });
    mocks.mockTx.userRole.createMany.mockResolvedValue({ count: 1 });
    mocks.userFindFirst.mockResolvedValue(DEMO_USER); // findUser + fetchUser após atribuir

    const row = await userAdminService.atribuirRoles(
      { userId: 'user-42', roleIds: ['role-1'] },
      CTX,
    );
    expect(mocks.$transaction).toHaveBeenCalledOnce();
    expect(row.roles[0].id).toBe('role-1');
  });
});

describe('userAdminService.criarRole', () => {
  it('cria role com permissões em transacção', async () => {
    mocks.roleFindFirst.mockResolvedValueOnce(null); // sem duplicado
    mocks.mockTx.role.create.mockResolvedValue(DEMO_ROLE);
    mocks.mockTx.rolePermission.createMany.mockResolvedValue({ count: 2 });
    mocks.roleFindFirst.mockResolvedValueOnce(DEMO_ROLE); // findRole após criar

    const row = await userAdminService.criarRole(
      { nome: 'VENDEDOR', permissionCodes: ['vendas:ver', 'vendas:criar'] },
      CTX,
    );
    expect(row.nome).toBe('VENDEDOR');
  });

  it('lança BusinessRuleError em nome duplicado', async () => {
    mocks.roleFindFirst.mockResolvedValue(DEMO_ROLE);
    await expect(
      userAdminService.criarRole({ nome: 'VENDEDOR', permissionCodes: [] }, CTX),
    ).rejects.toBeInstanceOf(BusinessRuleError);
  });
});

describe('userAdminService.removerRole', () => {
  it('lança BusinessRuleError para roles de sistema', async () => {
    mocks.roleFindFirst.mockResolvedValue(SYSTEM_ROLE);
    await expect(userAdminService.removerRole('role-sys', CTX)).rejects.toBeInstanceOf(BusinessRuleError);
  });

  it('elimina role personalizado quando há admins noutros papéis', async () => {
    // userCount: adminsRestantes (excludeRoleId) = 2, totalAdmins = 2 → OK
    mocks.userCount.mockResolvedValueOnce(2).mockResolvedValueOnce(2);
    mocks.roleDelete.mockResolvedValue(DEMO_ROLE);
    await expect(userAdminService.removerRole('role-1', CTX)).resolves.toBeUndefined();
  });

  it('Wave 3: lança ULTIMO_ADMIN ao remover o único papel que confere acesso admin', async () => {
    // totalAdmins = 1, adminsRestantes (após excluir roleId) = 0
    mocks.userCount
      .mockResolvedValueOnce(0) // adminsRestantes com excludeRoleId
      .mockResolvedValueOnce(1); // totalAdmins

    await expect(
      userAdminService.removerRole('role-1', CTX),
    ).rejects.toMatchObject({ code: 'ULTIMO_ADMIN' });
  });

  it('Wave 3: não lança ULTIMO_ADMIN quando não há admins (totalAdmins = 0)', async () => {
    // Se já não há admins, a condição "totalAdmins > 0 && adminsRestantes === 0" é falsa
    mocks.userCount
      .mockResolvedValueOnce(0) // adminsRestantes
      .mockResolvedValueOnce(0); // totalAdmins
    mocks.roleDelete.mockResolvedValue(DEMO_ROLE);

    await expect(userAdminService.removerRole('role-1', CTX)).resolves.toBeUndefined();
  });
});

describe('userAdminService.listarPermissoes', () => {
  it('retorna lista de permissões sem filtro de tenant', async () => {
    mocks.permFindMany.mockResolvedValue([PERM_VER]);
    const perms = await userAdminService.listarPermissoes();
    expect(perms[0].code).toBe('vendas:ver');
  });
});

// ---------------------------------------------------------------------------
// Travão do ADR-0031 — criar ou reactivar `User` exige e-mail confirmado
// (spec 21, tarefas 5.2 e 5.4). Transição nos DOIS sentidos.
// ---------------------------------------------------------------------------

const CODIGO_TRAVAO = 'EMAIL_POR_CONFIRMAR_UTILIZADORES';

const NOVO_UTILIZADOR = {
  nome: 'Bruno',
  email: 'bruno@demo.mz',
  roleIds: ['role-1'],
  ativo: true,
  metodoAcesso: 'convite' as const,
};

/**
 * Estado de partida para criar: sem duplicado, papel válido, tx a responder.
 *
 * Sem `mockResolvedValueOnce`: quando o travão recusa, as respostas enfileiradas
 * não chegam a ser consumidas e `vi.clearAllMocks()` não esvazia a fila — o
 * resto do ficheiro herdaria-as. Um contador local não deixa resíduo.
 */
function prepararCriacao() {
  let leitura = 0;
  // 1.ª leitura: verificação de e-mail duplicado (tem de ser nula).
  // 2.ª leitura: releitura do utilizador acabado de criar.
  mocks.userFindFirst.mockImplementation(async () => (leitura++ === 0 ? null : DEMO_USER));
  mocks.roleFindMany.mockResolvedValue([DEMO_ROLE]);
  mocks.mockTx.user.create.mockResolvedValue(DEMO_USER);
  mocks.mockTx.userRole.createMany.mockResolvedValue({ count: 1 });
}

describe('travão ADR-0031 — criar utilizador com o endereço POR CONFIRMAR', () => {
  it('é recusado com o código estável, e antes de tocar no Keycloak ou em Postgres', async () => {
    comEmail(false);
    prepararCriacao();

    await expect(userAdminService.criarUtilizador(NOVO_UTILIZADOR, CTX)).rejects.toMatchObject({
      code: CODIGO_TRAVAO,
      status: 409,
    });
    // Nada avançou: nem identidade no realm, nem transacção local, nem e-mail.
    expect(kc.garantirUtilizador).not.toHaveBeenCalled();
    expect(mocks.$transaction).not.toHaveBeenCalled();
    expect(kc.dispararEmailAccoes).not.toHaveBeenCalled();
  });

  it('recusa também no modo palavra-passe — o vector é o convite, não o transporte', async () => {
    comEmail(false);
    prepararCriacao();
    await expect(
      userAdminService.criarUtilizador(
        { ...NOVO_UTILIZADOR, metodoAcesso: 'palavra-passe' },
        CTX,
      ),
    ).rejects.toMatchObject({ code: CODIGO_TRAVAO });
    expect(kc.definirPalavraPasse).not.toHaveBeenCalled();
  });

  it('sessão inexistente conta como por confirmar (fail-closed)', async () => {
    sessao.auth.mockResolvedValue(null);
    prepararCriacao();
    await expect(userAdminService.criarUtilizador(NOVO_UTILIZADOR, CTX)).rejects.toMatchObject({
      code: CODIGO_TRAVAO,
    });
  });

  it('claim ausente conta como por confirmar (fail-closed) — JWT anterior ao ADR-0031', async () => {
    comEmail(undefined);
    prepararCriacao();
    await expect(userAdminService.criarUtilizador(NOVO_UTILIZADOR, CTX)).rejects.toMatchObject({
      code: CODIGO_TRAVAO,
    });
  });

  it('a mensagem nomeia a causa, o caminho, e a janela de 15 minutos do ADR-0011', async () => {
    comEmail(false);
    prepararCriacao();
    const erro = (await userAdminService
      .criarUtilizador(NOVO_UTILIZADOR, CTX)
      .catch((e: Error) => e)) as Error;
    expect(erro.message).toMatch(/criar utilizadores/i);
    expect(erro.message).toMatch(/confirmar o endereço de e-mail/i);
    expect(erro.message).toMatch(/liga(ção|cao) de confirma/i);
    expect(erro.message).toMatch(/reenvia/i);
    // Quem confirmou há pouco continua a bater no travão até à re-resolução:
    // a mensagem tem de o dizer, senão está a afirmar-lhe uma coisa falsa.
    expect(erro.message).toMatch(/15/);
    expect(erro.message).toMatch(/iniciar sess(ã|a)o outra vez/i);
  });
});

describe('travão ADR-0031 — criar utilizador com o endereço CONFIRMADO', () => {
  it('passa: identidade criada e transacção local aberta', async () => {
    comEmail(true);
    prepararCriacao();
    const { utilizador } = await userAdminService.criarUtilizador(NOVO_UTILIZADOR, CTX);
    expect(utilizador.email).toBe('alice@demo.mz');
    expect(kc.garantirUtilizador).toHaveBeenCalledOnce();
    expect(mocks.$transaction).toHaveBeenCalledOnce();
  });
});

describe('travão ADR-0031 — reactivar utilizador', () => {
  const INACTIVO = { ...DEMO_USER, ativo: false };

  it('reactivar é recusado com o endereço por confirmar — reactivar conta como criar', async () => {
    comEmail(false);
    mocks.userFindFirst.mockResolvedValue(INACTIVO);
    await expect(
      userAdminService.actualizarUtilizador('user-42', { ativo: true }, CTX),
    ).rejects.toMatchObject({ code: CODIGO_TRAVAO, status: 409 });
    // Nem no realm nem em Postgres: o caminho desactivar→reactivar não pode ser
    // a porta das traseiras do travão da criação.
    expect(kc.definirActivo).not.toHaveBeenCalled();
    expect(mocks.userUpdate).not.toHaveBeenCalled();
  });

  it('a mensagem fala de REACTIVAR, não de criar', async () => {
    comEmail(false);
    mocks.userFindFirst.mockResolvedValue(INACTIVO);
    const erro = (await userAdminService
      .actualizarUtilizador('user-42', { ativo: true }, CTX)
      .catch((e: Error) => e)) as Error;
    expect(erro.message).toMatch(/reactivar utilizadores/i);
  });

  it('reactivar passa com o endereço confirmado', async () => {
    comEmail(true);
    mocks.userFindFirst.mockResolvedValue(INACTIVO);
    mocks.userUpdate.mockResolvedValue(DEMO_USER);
    await expect(
      userAdminService.actualizarUtilizador('user-42', { ativo: true }, CTX),
    ).resolves.toBeTruthy();
    expect(kc.definirActivo).toHaveBeenCalledWith('kc-sub-42', true);
  });
});

describe('travão ADR-0031 — o que NÃO é criar nem reactivar continua a passar', () => {
  it('DESACTIVAR passa com o endereço por confirmar — um estado sem saída é uma armadilha', async () => {
    comEmail(false);
    mocks.userFindFirst.mockResolvedValue(DEMO_USER);
    mocks.userUpdate.mockResolvedValue({ ...DEMO_USER, ativo: false });
    await expect(
      userAdminService.actualizarUtilizador('user-42', { ativo: false }, CTX),
    ).resolves.toBeTruthy();
    expect(kc.definirActivo).toHaveBeenCalledWith('kc-sub-42', false);
  });

  it('desactivar pela via dedicada passa com o endereço por confirmar', async () => {
    comEmail(false);
    mocks.userFindFirst.mockResolvedValue({ ...DEMO_USER, roles: [] });
    mocks.userUpdate.mockResolvedValue(DEMO_USER);
    await expect(userAdminService.desactivarUtilizador('user-42', CTX)).resolves.toBeUndefined();
  });

  it('mudar o nome passa com o endereço por confirmar', async () => {
    comEmail(false);
    mocks.userFindFirst.mockResolvedValue(DEMO_USER);
    mocks.userUpdate.mockResolvedValue(DEMO_USER);
    await expect(
      userAdminService.actualizarUtilizador('user-42', { nome: 'Alice Silva' }, CTX),
    ).resolves.toBeTruthy();
  });

  it('atribuir papéis a quem já existe passa com o endereço por confirmar', async () => {
    comEmail(false);
    mocks.userFindFirst.mockResolvedValue(DEMO_USER);
    mocks.roleFindMany.mockResolvedValue([DEMO_ROLE]);
    await expect(
      userAdminService.atribuirRoles({ userId: 'user-42', roleIds: ['role-1'] }, CTX),
    ).resolves.toBeTruthy();
  });

  it('repor a palavra-passe de quem já existe passa com o endereço por confirmar', async () => {
    comEmail(false);
    mocks.userFindFirst.mockResolvedValue(DEMO_USER);
    await expect(userAdminService.reporPalavraPasse('user-42', CTX)).resolves.toBeUndefined();
    expect(kc.dispararRecuperacaoPalavraPasse).toHaveBeenCalledWith('kc-sub-42');
  });
});
