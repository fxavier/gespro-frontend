/**
 * Oráculo — issue #659: o inventário físico aceitava uma `localizacaoEncontradaId` de outro tenant
 * na contagem e, ao reconciliar, mudava a localização do activo para esse local alheio.
 *
 * Contrato:
 *   - registar contagem no tenant A com `localizacaoEncontradaId` do tenant B → `NAO_ENCONTRADO`
 *     (404), e a contagem fica como estava (sem local encontrado, sem data de contagem);
 *   - uma contagem de A que (por dados antigos) aponte para um local de B não move o activo:
 *     reconciliar pode recusar ou passar, mas o `Ativo.localizacaoId` continua o local de A e não
 *     nasce nenhuma `MovimentacaoAtivo` com destino no local de B;
 *   - o fluxo normal em A continua: contar noutro local de A marca a discrepância, e reconciliar o
 *     inventário CONCLUIDO move o activo para esse local;
 *   - abater (registarAbate) no tenant A um activo do tenant B → `NAO_ENCONTRADO` e o activo de B
 *     não muda de estado.
 *
 * Sessão (`@/lib/auth`) e `next/cache` são os únicos duplos; actions, serviços e Postgres são reais.
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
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

describe.skipIf(skip)('Inventário físico — isolamento entre tenants (#659)', () => {
  let db: any;
  let actions: Record<string, Action>;

  const sufixo = Date.now();
  const TENANT = `tenant-inv-659-a-${sufixo}`;
  const OUTRO = `tenant-inv-659-b-${sufixo}`;
  const USER = `cuser659${sufixo}a`;
  const USER_OUTRO = `cuser659${sufixo}b`;
  let seq = 0;

  const cat: Record<string, string> = {};
  const loc: Record<string, string> = {};
  let loc2A: string; // segundo local do tenant A (destino legítimo de uma discrepância)

  const action = (nome: string): Action => {
    const fn = actions[nome];
    expect(typeof fn, `${nome} não está exportada`).toBe('function');
    return fn;
  };

  async function criarAtivo(tenantId: string, estado = 'EM_USO'): Promise<string> {
    seq++;
    return (
      await db.ativo.create({
        data: {
          tenantId,
          codigoInterno: `AT-659-${sufixo}-${seq}`,
          nome: `Activo #659 ${seq}`,
          categoriaId: cat[tenantId],
          localizacaoId: loc[tenantId],
          dataAquisicao: new Date('2025-01-10T10:00:00Z'),
          valorCompra: 10000,
          vidaUtilAnos: 4,
          metodoAmortizacao: 'LINEAR',
          estado,
          criadoPor: tenantId === TENANT ? USER : USER_OUTRO,
        },
      })
    ).id;
  }

  /** Inventário do tenant A no estado pedido, com uma contagem por contar do activo dado. */
  async function inventarioComContagem(ativoId: string, status: string, contagem: Record<string, unknown> = {}) {
    seq++;
    const inv = await db.inventarioFisico.create({
      data: {
        tenantId: TENANT,
        codigo: `INV-659-${sufixo}-${seq}`,
        titulo: `Inventário #659 ${seq}`,
        status,
        dataInicio: new Date('2026-11-01T10:00:00Z'),
        responsavelId: USER,
        localizacoesIncluidas: [],
        categoriasIncluidas: [],
        criadoPor: USER,
      },
    });
    const cont = await db.contagemInventario.create({
      data: {
        tenantId: TENANT,
        inventarioId: inv.id,
        ativoId,
        localizacaoEsperadaId: loc[TENANT],
        estadoEsperado: 'EM_USO',
        ...contagem,
      },
    });
    return { inventarioId: inv.id as string, contagemId: cont.id as string };
  }

  const ativoDe = (id: string) => db.ativo.findUnique({ where: { id } });
  const contagemDe = (id: string) => db.contagemInventario.findUnique({ where: { id } });

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    actions = (await import('@/server/actions/inventario.actions')) as unknown as typeof actions;

    for (const [id, tag] of [[TENANT, 'a'], [OUTRO, 'b']] as const) {
      await db.tenant.create({
        data: { id, nome: `Tenant #659 ${tag}`, slug: `inv-659-${tag}-${sufixo}`, nuit: await nuitUnico(db) },
      });
    }
    for (const [id, tenantId, tag] of [[USER, TENANT, 'a'], [USER_OUTRO, OUTRO, 'b']] as const) {
      await db.user.create({
        data: { id, tenantId, email: `inv-659-${tag}-${sufixo}@test.mz`, nome: `Utilizador ${tag}`, keycloakSub: `kc-inv-659-${tag}-${sufixo}` },
      });
    }
    for (const tenantId of [TENANT, OUTRO]) {
      loc[tenantId] = (
        await db.localizacao.create({
          data: { tenantId, codigo: `LOC-659-${tenantId}`, nome: 'Armazém', tipo: 'SALA', ativa: true },
        })
      ).id;
      cat[tenantId] = (
        await db.categoriaAtivo.create({
          data: { tenantId, codigo: `CAT-659-${tenantId}`, nome: 'Equipamento', vidaUtilAnos: 4 },
        })
      ).id;
    }
    loc2A = (
      await db.localizacao.create({
        data: { tenantId: TENANT, codigo: `LOC-659-${TENANT}-2`, nome: 'Escritório', tipo: 'SALA', ativa: true },
      })
    ).id;
  }, 120_000);

  beforeEach(() => {
    h.sessao = {
      user: {
        id: USER,
        tenantId: TENANT,
        permissions: ['inventario:read', 'inventario:write', 'inventario:admin', 'ativos:read', 'ativos:write', 'ativos:admin'],
        acesso: 'aberto',
      },
    };
  });

  it('registar contagem no tenant A com local do tenant B → NAO_ENCONTRADO, contagem inalterada', async () => {
    const meu = await criarAtivo(TENANT);
    const { contagemId } = await inventarioComContagem(meu, 'EM_ANDAMENTO');

    const r = await action('registarContagemAction')({
      itemId: contagemId,
      encontrado: true,
      localizacaoEncontradaId: loc[OUTRO],
    });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.error?.code).toBe('NAO_ENCONTRADO');

    const c = await contagemDe(contagemId);
    expect(c.localizacaoEncontradaId).toBeNull();
    expect(c.dataContagem).toBeNull();
    expect(c.temDiscrepancia).toBe(false);
  });

  it('contagem antiga de A apontada a local de B: reconciliar não move o activo para o local de B', async () => {
    const meu = await criarAtivo(TENANT);
    // Dado antigo (anterior à correcção): gravado pelo client cru, como o serviço o gravava.
    const { inventarioId } = await inventarioComContagem(meu, 'CONCLUIDO', {
      encontrado: true,
      localizacaoEncontradaId: loc[OUTRO],
      dataContagem: new Date(),
      contadoPorId: USER,
      temDiscrepancia: true,
      ajusteRealizado: false,
    });

    // Recusar ou passar são ambos aceitáveis; o que não pode é o activo ir parar ao local de B.
    await action('reconciliarInventarioAction')({ inventarioId });

    expect((await ativoDe(meu)).localizacaoId).toBe(loc[TENANT]);
    expect(
      await db.movimentacaoAtivo.count({ where: { ativoId: meu, localizacaoDestinoId: loc[OUTRO] } }),
    ).toBe(0);
  });

  it('fluxo normal em A: contar noutro local de A marca discrepância; reconciliar move o activo', async () => {
    const meu = await criarAtivo(TENANT);
    const { inventarioId, contagemId } = await inventarioComContagem(meu, 'EM_ANDAMENTO');

    const r = await action('registarContagemAction')({
      itemId: contagemId,
      encontrado: true,
      localizacaoEncontradaId: loc2A,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const c = await contagemDe(contagemId);
    expect(c.localizacaoEncontradaId).toBe(loc2A);
    expect(c.temDiscrepancia).toBe(true);
    expect(c.dataContagem).not.toBeNull();

    const t = await action('transitarStatusInventarioFisicoAction')({ inventarioId, novoStatus: 'CONCLUIDO' });
    expect(t.ok, JSON.stringify(t)).toBe(true);

    const rec = await action('reconciliarInventarioAction')({ inventarioId });
    expect(rec.ok, JSON.stringify(rec)).toBe(true);
    expect((await ativoDe(meu)).localizacaoId).toBe(loc2A);
    expect(
      await db.movimentacaoAtivo.count({ where: { ativoId: meu, tipo: 'AJUSTE', localizacaoDestinoId: loc2A } }),
    ).toBe(1);
    expect((await contagemDe(contagemId)).ajusteRealizado).toBe(true);
  });

  it('abater no tenant A um activo do tenant B → NAO_ENCONTRADO e o activo de B não muda', async () => {
    const alheio = await criarAtivo(OUTRO, 'EM_USO');

    const r = await action('registarAbateAtivoAction')({ ativoId: alheio, motivo: 'Abate #659' });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.error?.code).toBe('NAO_ENCONTRADO');
    expect((await ativoDe(alheio)).estado).toBe('EM_USO');
    expect(await db.movimentacaoAtivo.count({ where: { ativoId: alheio } })).toBe(0);
  });
});
