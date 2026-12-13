/**
 * Oráculo — issue #869 (ponto 3): a categoria de uma regra POR_CATEGORIA corrige-se depois de criada,
 * e vem do cliente — por isso tem de ser do tenant.
 *
 * Contrato:
 *   - criar regra no tenant A com `categoriaId` do tenant B → `NAO_ENCONTRADO` (404), nada escrito;
 *   - actualizar `categoriaId` numa regra que não é POR_CATEGORIA → `CATEGORIA_SO_POR_CATEGORIA`, inalterada;
 *   - actualizar uma POR_CATEGORIA para a categoria do tenant B → `NAO_ENCONTRADO`, categoria inalterada;
 *   - actualizar uma POR_CATEGORIA para outra categoria do próprio tenant → ok e gravada.
 *
 * Sessão (`@/lib/auth`) e `next/cache` são os únicos duplos; actions, serviços e Postgres são reais.
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo verificador; um agente de implementação que o altere é BLOCKER.
 */

import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

const h = vi.hoisted(() => ({
  sessao: null as null | {
    user: { id: string; tenantId: string; permissions: string[]; acesso: 'aberto' | 'leitura' | 'fechado' };
  },
}));
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => h.sessao) }));
vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
  unstable_cache: (fn: unknown) => fn,
}));

type Resultado<T = any> = { ok: boolean; data?: T; error?: { code: string; message: string } };
type Action = (input: unknown) => Promise<Resultado>;

describe.skipIf(skip)('Regra de comissão — categoria do tenant e só em POR_CATEGORIA (#869)', () => {
  let db: any;
  let actions: Record<string, Action>;

  const sufixo = Date.now();
  const TENANT = `tenant-rc-869-a-${sufixo}`;
  const OUTRO = `tenant-rc-869-b-${sufixo}`;
  const USER = `cuser869${sufixo}a`;
  const USER_OUTRO = `cuser869${sufixo}b`;

  let catMinha: string;
  let catMinha2: string;
  let catAlheia: string;

  const action = (nome: string): Action => {
    const fn = actions[nome];
    expect(typeof fn, `${nome} não está exportada`).toBe('function');
    return fn;
  };

  const dadosRegra = (extra: Record<string, unknown> = {}) => ({
    nome: `Regra #869 ${Math.random().toString(36).slice(2, 8)}`,
    tipo: 'POR_CATEGORIA',
    categoriaId: catMinha,
    percentualBase: 10,
    prioridade: 1,
    descricao: 'Oráculo #869',
    ...extra,
  });

  async function criarRegraBd(tipo: string, categoriaId: string | null): Promise<string> {
    return (
      await db.regraComissao.create({
        data: {
          tenantId: TENANT,
          nome: `Regra BD #869 ${tipo}`,
          tipo,
          categoriaId,
          percentualBase: 5,
          prioridade: 1,
          descricao: 'Oráculo #869',
        },
      })
    ).id;
  }

  const categoriaDe = async (id: string) => (await db.regraComissao.findUnique({ where: { id } })).categoriaId;

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    actions = (await import('@/server/actions/comissoes.actions')) as unknown as typeof actions;

    for (const [id, tag] of [[TENANT, 'a'], [OUTRO, 'b']] as const) {
      await db.tenant.create({
        data: { id, nome: `Tenant #869 ${tag}`, slug: `rc-869-${tag}-${sufixo}`, nuit: await nuitUnico(db) },
      });
    }
    for (const [id, tenantId, tag] of [[USER, TENANT, 'a'], [USER_OUTRO, OUTRO, 'b']] as const) {
      await db.user.create({
        data: { id, tenantId, email: `rc-869-${tag}-${sufixo}@test.mz`, nome: `Utilizador ${tag}`, keycloakSub: `kc-rc-869-${tag}-${sufixo}` },
      });
    }
    catMinha = (await db.categoriaProduto.create({ data: { tenantId: TENANT, nome: 'Premium' } })).id;
    catMinha2 = (await db.categoriaProduto.create({ data: { tenantId: TENANT, nome: 'Básico' } })).id;
    catAlheia = (await db.categoriaProduto.create({ data: { tenantId: OUTRO, nome: 'Alheia' } })).id;
  }, 120_000);

  beforeEach(() => {
    h.sessao = { user: { id: USER, tenantId: TENANT, permissions: ['comissoes:gerir'], acesso: 'aberto' } };
  });

  it('controlo: criar POR_CATEGORIA com categoria do próprio tenant → ok', async () => {
    const r = await action('criarRegraComissao')(dadosRegra());
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await categoriaDe(r.data.id)).toBe(catMinha);
  });

  it('criar com categoria de outro tenant → NAO_ENCONTRADO, nada escrito', async () => {
    const antes = await db.regraComissao.count({ where: { tenantId: TENANT } });
    const r = await action('criarRegraComissao')(dadosRegra({ categoriaId: catAlheia }));
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.error?.code).toBe('NAO_ENCONTRADO');
    expect(await db.regraComissao.count({ where: { tenantId: TENANT } })).toBe(antes);
    expect(await db.regraComissao.count({ where: { categoriaId: catAlheia } })).toBe(0);
  });

  it('actualizar categoriaId numa FIXA → CATEGORIA_SO_POR_CATEGORIA, inalterada', async () => {
    const fixa = await criarRegraBd('FIXA', null);
    const r = await action('atualizarRegraComissao')({ id: fixa, data: { categoriaId: catMinha } });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.error?.code).toBe('CATEGORIA_SO_POR_CATEGORIA');
    expect(await categoriaDe(fixa)).toBeNull();
  });

  it('actualizar POR_CATEGORIA para categoria de outro tenant → NAO_ENCONTRADO, inalterada', async () => {
    const regra = await criarRegraBd('POR_CATEGORIA', catMinha);
    const r = await action('atualizarRegraComissao')({ id: regra, data: { categoriaId: catAlheia } });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.error?.code).toBe('NAO_ENCONTRADO');
    expect(await categoriaDe(regra)).toBe(catMinha);
  });

  it('POR_CATEGORIA antiga sem categoria: categoria alheia recusada, a própria gravada', async () => {
    const antiga = await criarRegraBd('POR_CATEGORIA', null);
    const recusa = await action('atualizarRegraComissao')({ id: antiga, data: { categoriaId: catAlheia } });
    expect(recusa.error?.code).toBe('NAO_ENCONTRADO');
    expect(await categoriaDe(antiga)).toBeNull();

    const r = await action('atualizarRegraComissao')({ id: antiga, data: { categoriaId: catMinha2 } });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await categoriaDe(antiga)).toBe(catMinha2);
  });

  it('actualizar POR_CATEGORIA para outra categoria do próprio tenant → ok e gravada', async () => {
    const regra = await criarRegraBd('POR_CATEGORIA', catMinha);
    const r = await action('atualizarRegraComissao')({ id: regra, data: { categoriaId: catMinha2 } });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await categoriaDe(regra)).toBe(catMinha2);
  });
});
