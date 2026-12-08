/**
 * Oráculo da issue #39 (ADR-0027 §4) — Excedido: estar acima de um Limite do plano é um estado
 * tolerado e visível, nunca uma acção nossa.
 *
 * Escrito pelo VERIFICADOR; quem implementa não o altera (BLOCKER).
 *
 * Contrato:
 *   X1 `excessosDoPlano(tenantId)` devolve `[]` no limite e abaixo dele; acima, um `Excesso` por
 *      recurso com `{ recurso, planoNome, limite, activos, acima = activos - limite }`.
 *   X2 Contam só os activos: `User.ativo = true`; `Localizacao` ARMAZEM, `ativa`, sem `deletedAt`.
 *      Inactivos, apagados e outros tipos não contam. Outros tenants não contam.
 *   X3 Sem Assinatura, ou limite -1 → `[]`.
 *   D1 Descer de plano com utilizadores acima do limite do destino CONCLUI — pelo webhook
 *      `customer.subscription.updated` (Portal do Stripe) e pela edição de plataforma
 *      (`tenantAdminService.actualizar`) — e ninguém fica `ativo = false`. A seguir o tenant está
 *      Excedido (`excessosDoPlano` reporta) e criar mais um utilizador recusa
 *      `LIMITE_PLANO_UTILIZADORES`.
 *   D2 Baixar um limite no catálogo deixa os tenants nesse plano Excedidos, sem desactivar ninguém.
 *   S1 Desactivar até ao limite faz o excesso desaparecer; subir de plano também.
 *
 * Planos de teste com códigos `TX39_*` próprios (os de origem não se tocam); no `afterAll` as
 * Assinaturas voltam ao EMPRESARIAL e os planos de teste são apagados.
 *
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
    garantirUtilizador: vi.fn(async (input: { email: string }) => {
      n += 1;
      return { sub: `kc-x39-${n}-${Date.now()}-${input.email}`, criado: true };
    }),
    dispararEmailAccoes: vi.fn(async () => true),
    definirActivo: vi.fn(async () => undefined),
    definirPalavraPasse: vi.fn(async () => undefined),
    procurarPorEmail: vi.fn(async () => null),
    eliminarUtilizador: vi.fn(async () => undefined),
  };
});

vi.mock('@/server/auth/keycloak', () => ({
  ErroKeycloak: class ErroKeycloak extends Error {},
  ...kc,
}));

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({
    user: { id: 'caller', tenantId: 'x', permissions: [], emailVerificado: true },
  })),
}));

type T = { tenantId: string; userId: string; roleId: string; ctx: { tenantId: string; userId: string } };

describe.skipIf(skip)('#39 — Excedido: tolerado e visível — DB efémera', () => {
  let db: any;
  let excessosDoPlano: (tenantId: string) => Promise<any[]>;
  let users: any;
  let tenantAdmin: any;
  let processarEventoWebhook: (e: any) => Promise<any>;

  const sufixo = Date.now();
  const s6 = `${sufixo}`.slice(-6);
  let seq = 0;
  const criados: string[] = [];

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ excessosDoPlano } = await import('@/server/billing/limites-plano'));
    ({ userAdminService: users } = await import('@/server/services/plataforma/user-admin.service'));
    ({ tenantAdminService: tenantAdmin } = await import(
      '@/server/services/plataforma/tenant-admin.service'
    ));
    ({ processarEventoWebhook } = (await import(
      '@/server/services/plataforma/assinatura.service'
    )) as any);
  });

  afterAll(async () => {
    if (!db) return;
    await db.assinatura.updateMany({
      where: { planoAssinatura: { in: criados } },
      data: { planoAssinatura: 'EMPRESARIAL' },
    });
    await db.plano.deleteMany({ where: { codigo: { in: criados } } });
    await db.$disconnect();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ─── utilitários ────────────────────────────────────────────────────────────

  async function novoPlano(
    rotulo: string,
    limiteUtilizadores: number,
    limiteArmazens: number,
    over: Record<string, unknown> = {},
  ): Promise<{ codigo: string; nome: string }> {
    seq += 1;
    const codigo = `TX39_${rotulo}_${s6}${seq}`;
    const nome = `Plano X39 ${rotulo} ${s6}${seq}`;
    await db.plano.create({
      data: {
        codigo,
        nome,
        descricao: `Plano de teste ${rotulo}`,
        precoMensalUsd: '10.00',
        precoAnualUsd: '100.00',
        limiteUtilizadores,
        limiteArmazens,
        suporte: 'Email',
        funcionalidades: [],
        ordem: 60,
        ...over,
      },
    });
    criados.push(codigo);
    return { codigo, nome };
  }

  /** Tenant com um ADMIN activo. `plano: null` = sem Assinatura. */
  async function novoTenant(
    rotulo: string,
    plano: string | null,
    extra: Record<string, unknown> = {},
  ): Promise<T> {
    seq += 1;
    const tenantId = `tenant-x39-${rotulo}-${sufixo}-${seq}`;
    const userId = `user-x39-${rotulo}-${sufixo}-${seq}`;
    const slug = `x39-${rotulo}-${sufixo}-${seq}`;
    await db.tenant.create({
      data: { id: tenantId, nome: `X39 ${s6} ${rotulo} ${seq}`, slug, nuit: await nuitUnico(db) },
    });
    await db.configuracaoFiscal.create({ data: { tenantId } });
    if (plano) {
      await db.assinatura.create({
        data: {
          tenantId,
          planoAssinatura: plano,
          estado: 'ATIVA',
          trialFim: new Date(Date.now() - 86_400_000),
          ...extra,
        },
      });
    }
    const role = await db.role.create({ data: { tenantId, nome: 'ADMIN', isSystem: true } });
    await db.user.create({
      data: {
        id: userId,
        tenantId,
        email: `${userId}@x39.mz`,
        nome: 'Administrador',
        keycloakSub: `kc-${userId}`,
        roles: { create: [{ roleId: role.id }] },
      },
    });
    return { tenantId, userId, roleId: role.id, ctx: { tenantId, userId } };
  }

  async function maisUtilizadores(t: T, n: number, ativo = true): Promise<string[]> {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      seq += 1;
      const id = `u-x39-${sufixo}-${seq}`;
      await db.user.create({
        data: {
          id,
          tenantId: t.tenantId,
          email: `${id}@x39.mz`,
          nome: `Colaborador ${seq}`,
          keycloakSub: `kc-${id}`,
          ativo,
          roles: { create: [{ roleId: t.roleId }] },
        },
      });
      ids.push(id);
    }
    return ids;
  }

  async function armazem(t: T, opts: { tipo?: string; ativa?: boolean; deletedAt?: Date } = {}) {
    seq += 1;
    return db.localizacao.create({
      data: {
        tenantId: t.tenantId,
        codigo: `X${seq}`,
        nome: `Local ${seq}`,
        tipo: opts.tipo ?? 'ARMAZEM',
        ativa: opts.ativa ?? true,
        ...(opts.deletedAt ? { deletedAt: opts.deletedAt } : {}),
      },
    });
  }

  function convite(t: T, rotulo: string) {
    seq += 1;
    return {
      nome: `Novo ${rotulo}`,
      email: `novo-${rotulo}-${sufixo}-${seq}@x39.mz`,
      roleIds: [t.roleId],
      metodoAcesso: 'convite',
      ativo: true,
    };
  }

  const inactivos = (t: T) => db.user.count({ where: { tenantId: t.tenantId, ativo: false } });
  const activos = (t: T) => db.user.count({ where: { tenantId: t.tenantId, ativo: true } });

  async function erroDe(p: Promise<unknown>): Promise<any> {
    try {
      await p;
    } catch (e) {
      return e;
    }
    return null;
  }

  // ─── X1–X3 — excessosDoPlano ────────────────────────────────────────────────

  describe('X1 — no limite e abaixo não há excesso; acima, o excesso certo', () => {
    it('Básico (3 utilizadores, 1 armazém): abaixo e no limite → []', async () => {
      const abaixo = await novoTenant('x1-abaixo', 'BASICO'); // 1 utilizador, 0 armazéns
      await maisUtilizadores(abaixo, 1); // 2
      const noLimite = await novoTenant('x1-limite', 'BASICO');
      await maisUtilizadores(noLimite, 2); // 3
      await armazem(noLimite); // 1

      expect(await excessosDoPlano(abaixo.tenantId)).toEqual([]);
      expect(await excessosDoPlano(noLimite.tenantId)).toEqual([]);
    });

    it('Básico com 5 utilizadores activos → utilizadores: limite 3, activos 5, acima 2, plano Básico', async () => {
      const t = await novoTenant('x1-users', 'BASICO');
      await maisUtilizadores(t, 4); // 5

      expect(await excessosDoPlano(t.tenantId)).toEqual([
        { recurso: 'utilizadores', planoNome: 'Básico', limite: 3, activos: 5, acima: 2 },
      ]);
    });

    it('Básico com 4 armazéns activos → armazens: limite 1, activos 4, acima 3', async () => {
      const t = await novoTenant('x1-arm', 'BASICO');
      for (let i = 0; i < 4; i++) await armazem(t);

      expect(await excessosDoPlano(t.tenantId)).toEqual([
        { recurso: 'armazens', planoNome: 'Básico', limite: 1, activos: 4, acima: 3 },
      ]);
    });

    it('os dois recursos acima → dois excessos', async () => {
      const t = await novoTenant('x1-ambos', 'BASICO');
      await maisUtilizadores(t, 3); // 4
      await armazem(t);
      await armazem(t); // 2

      const r = await excessosDoPlano(t.tenantId);
      expect(r).toHaveLength(2);
      expect(r).toEqual(
        expect.arrayContaining([
          { recurso: 'utilizadores', planoNome: 'Básico', limite: 3, activos: 4, acima: 1 },
          { recurso: 'armazens', planoNome: 'Básico', limite: 1, activos: 2, acima: 1 },
        ]),
      );
    });
  });

  describe('X2 — só contam os activos do próprio tenant', () => {
    it('utilizadores inactivos não contam: 3 activos + 6 inactivos → []', async () => {
      const t = await novoTenant('x2-inact', 'BASICO');
      await maisUtilizadores(t, 2); // 3 activos
      await maisUtilizadores(t, 6, false);

      expect(await excessosDoPlano(t.tenantId)).toEqual([]);
    });

    it('armazéns inactivos, apagados e outros tipos não contam: 1 activo + resto → []', async () => {
      const t = await novoTenant('x2-arm', 'BASICO');
      await armazem(t);
      await armazem(t, { ativa: false });
      await armazem(t, { deletedAt: new Date() });
      await armazem(t, { tipo: 'FILIAL' });
      await armazem(t, { tipo: 'PRATELEIRA' });

      expect(await excessosDoPlano(t.tenantId)).toEqual([]);
    });

    it('os de outro tenant não contam', async () => {
      const outro = await novoTenant('x2-outro', 'BASICO');
      await maisUtilizadores(outro, 8);
      for (let i = 0; i < 3; i++) await armazem(outro);
      const t = await novoTenant('x2-meu', 'BASICO');

      expect(await excessosDoPlano(t.tenantId)).toEqual([]);
    });
  });

  describe('X3 — sem limite não há excesso', () => {
    it('tenant sem Assinatura → []', async () => {
      const t = await novoTenant('x3-sem', null);
      await maisUtilizadores(t, 20);
      for (let i = 0; i < 6; i++) await armazem(t);

      expect(await excessosDoPlano(t.tenantId)).toEqual([]);
    });

    it('limite -1 (Empresarial) → []', async () => {
      const t = await novoTenant('x3-emp', 'EMPRESARIAL');
      await maisUtilizadores(t, 20);
      for (let i = 0; i < 6; i++) await armazem(t);

      expect(await excessosDoPlano(t.tenantId)).toEqual([]);
    });

    it('-1 num recurso e limite no outro: só o limitado pode exceder', async () => {
      const p = await novoPlano('misto', -1, 1);
      const t = await novoTenant('x3-misto', p.codigo);
      await maisUtilizadores(t, 20);
      await armazem(t);
      await armazem(t);

      expect(await excessosDoPlano(t.tenantId)).toEqual([
        { recurso: 'armazens', planoNome: p.nome, limite: 1, activos: 2, acima: 1 },
      ]);
    });
  });

  // ─── D1 — descer de plano acima do limite conclui ───────────────────────────

  describe('D1 — descer de plano com utilizadores acima do limite do destino', () => {
    function subscricaoActualizada(sub: string, cus: string, priceId: string) {
      seq += 1;
      return {
        id: `evt_x39_${sufixo}_${seq}`,
        type: 'customer.subscription.updated',
        created: Math.floor(Date.now() / 1000),
        data: {
          object: {
            id: sub,
            customer: cus,
            status: 'active',
            items: { data: [{ price: { id: priceId } }] },
          },
        },
      };
    }

    it('pelo webhook (Portal do Stripe): conclui, ninguém é desactivado, fica Excedido e não cria mais', async () => {
      const destino = await novoPlano('pequeno', 3, -1, { stripePriceIdMensal: `price_x39_peq_${s6}` });
      seq += 1;
      const sub = `sub_x39_${sufixo}_${seq}`;
      const cus = `cus_x39_${sufixo}_${seq}`;
      const t = await novoTenant('d1-wh', 'PROFISSIONAL', {
        stripeSubscriptionId: sub,
        stripeCustomerId: cus,
      });
      await maisUtilizadores(t, 5); // 6 activos, dentro do Profissional (15)
      expect(await excessosDoPlano(t.tenantId)).toEqual([]);

      await processarEventoWebhook(subscricaoActualizada(sub, cus, `price_x39_peq_${s6}`));

      const a = await db.assinatura.findUnique({ where: { tenantId: t.tenantId } });
      expect(a.planoAssinatura, 'a descida de plano tem de concluir').toBe(destino.codigo);
      expect(a.estado).toBe('ATIVA');
      expect(await activos(t), 'nenhum utilizador é desactivado').toBe(6);
      expect(await inactivos(t)).toBe(0);
      expect(kc.definirActivo).not.toHaveBeenCalled();

      expect(await excessosDoPlano(t.tenantId)).toEqual([
        { recurso: 'utilizadores', planoNome: destino.nome, limite: 3, activos: 6, acima: 3 },
      ]);

      const e = await erroDe(users.criarUtilizador(convite(t, 'd1wh'), t.ctx));
      expect(e?.code).toBe('LIMITE_PLANO_UTILIZADORES');
      expect(await activos(t)).toBe(6);
    });

    it('pela edição de plataforma: conclui, ninguém é desactivado, fica Excedido e não cria mais', async () => {
      const t = await novoTenant('d1-plat', 'PROFISSIONAL');
      await maisUtilizadores(t, 4); // 5 activos

      await tenantAdmin.actualizar(t.tenantId, { planoAssinatura: 'BASICO' });

      const a = await db.assinatura.findUnique({ where: { tenantId: t.tenantId } });
      expect(a.planoAssinatura).toBe('BASICO');
      expect(await activos(t)).toBe(5);
      expect(await inactivos(t)).toBe(0);
      expect(kc.definirActivo).not.toHaveBeenCalled();

      expect(await excessosDoPlano(t.tenantId)).toEqual([
        { recurso: 'utilizadores', planoNome: 'Básico', limite: 3, activos: 5, acima: 2 },
      ]);
      const e = await erroDe(users.criarUtilizador(convite(t, 'd1plat'), t.ctx));
      expect(e?.code).toBe('LIMITE_PLANO_UTILIZADORES');
    });
  });

  // ─── D2 — baixar um limite no catálogo ──────────────────────────────────────

  describe('D2 — baixar um limite do catálogo sobre tenants antigos', () => {
    it('deixa-os Excedidos, sem desactivar ninguém, e a criação passa a recusar', async () => {
      const p = await novoPlano('catalogo', 10, -1);
      const t = await novoTenant('d2', p.codigo);
      await maisUtilizadores(t, 4); // 5 activos
      expect(await excessosDoPlano(t.tenantId)).toEqual([]);

      await db.plano.update({ where: { codigo: p.codigo }, data: { limiteUtilizadores: 2 } });

      expect(await excessosDoPlano(t.tenantId)).toEqual([
        { recurso: 'utilizadores', planoNome: p.nome, limite: 2, activos: 5, acima: 3 },
      ]);
      expect(await activos(t)).toBe(5);
      const e = await erroDe(users.criarUtilizador(convite(t, 'd2'), t.ctx));
      expect(e?.code).toBe('LIMITE_PLANO_UTILIZADORES');
    });
  });

  // ─── S1 — sair do estado ────────────────────────────────────────────────────

  describe('S1 — sair do Excedido restaura a criação sem intervenção', () => {
    it('desactivar até ao limite: o excesso encolhe, desaparece, e o convite seguinte passa ao libertar um lugar', async () => {
      const t = await novoTenant('s1-desact', 'BASICO');
      const [a, b, c] = await maisUtilizadores(t, 4); // 5 activos, acima 2

      await users.desactivarUtilizador(a, t.ctx);
      expect(await excessosDoPlano(t.tenantId)).toEqual([
        { recurso: 'utilizadores', planoNome: 'Básico', limite: 3, activos: 4, acima: 1 },
      ]);

      await users.desactivarUtilizador(b, t.ctx); // 3 = limite
      expect(await excessosDoPlano(t.tenantId)).toEqual([]);
      // No limite: ainda não cria (o limite é inclusivo)…
      expect((await erroDe(users.criarUtilizador(convite(t, 's1a'), t.ctx)))?.code).toBe(
        'LIMITE_PLANO_UTILIZADORES',
      );

      await users.desactivarUtilizador(c, t.ctx); // 2
      const r = await users.criarUtilizador(convite(t, 's1b'), t.ctx);
      expect(r.utilizador.ativo).toBe(true);
    });

    it('subir de plano: o excesso desaparece e a criação passa', async () => {
      const t = await novoTenant('s1-subir', 'BASICO');
      await maisUtilizadores(t, 4); // 5
      expect(await excessosDoPlano(t.tenantId)).toHaveLength(1);

      await tenantAdmin.actualizar(t.tenantId, { planoAssinatura: 'PROFISSIONAL' });

      expect(await excessosDoPlano(t.tenantId)).toEqual([]);
      const r = await users.criarUtilizador(convite(t, 's1sub'), t.ctx);
      expect(r.utilizador.ativo).toBe(true);
    });
  });
});
