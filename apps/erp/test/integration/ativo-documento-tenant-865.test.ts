/**
 * Oráculo — issue #865: registar um documento de activo com o `ativoId` de outro tenant criava o
 * documento no tenant da sessão pendurado num activo alheio (a regra da pasta do #833 usa esse
 * mesmo id, logo uma key `tenant/{A}/ativo/{id de B}/…` ou uma ligação http passavam).
 *
 * Contrato (pela action, com o filtro de tenant real):
 *   - `ativoId` do tenant B, com ligação http ou com key da pasta → `NAO_ENCONTRADO`, nenhum
 *     `DocumentoAtivo` aponta para o activo de B;
 *   - `ativoId` inexistente → `NAO_ENCONTRADO` (não um erro de FK);
 *   - `ativoId` do próprio tenant → documento criado no tenant A.
 *
 * Sessão (`@/lib/auth`) e `next/cache` são os únicos duplos; actions, serviços e Postgres são reais.
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo verificador da #865; um agente de implementação que o altere é BLOCKER.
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

describe.skipIf(skip)('Documento de activo — o activo tem de ser do tenant (#865)', () => {
  let db: any;
  let adicionar: Action;
  let derivarKey: typeof import('@/lib/storage/objeto').derivarKey;
  let keyParaUrlRef: typeof import('@/lib/storage/objeto').keyParaUrlRef;

  const sufixo = Date.now();
  const TENANT = `tenant-doc-865-a-${sufixo}`;
  const OUTRO = `tenant-doc-865-b-${sufixo}`;
  const USER = `cuser865${sufixo}a`;
  const USER_OUTRO = `cuser865${sufixo}b`;
  let seq = 0;

  const cat: Record<string, string> = {};
  const loc: Record<string, string> = {};

  async function criarAtivo(tenantId: string): Promise<string> {
    seq++;
    return (
      await db.ativo.create({
        data: {
          tenantId,
          codigoInterno: `AT-865-${sufixo}-${seq}`,
          nome: `Activo #865 ${seq}`,
          categoriaId: cat[tenantId],
          localizacaoId: loc[tenantId],
          dataAquisicao: new Date('2025-01-10T10:00:00Z'),
          valorCompra: 10000,
          vidaUtilAnos: 4,
          metodoAmortizacao: 'LINEAR',
          estado: 'EM_USO',
          criadoPor: tenantId === TENANT ? USER : USER_OUTRO,
        },
      })
    ).id;
  }

  const documentosDe = (ativoId: string) => db.documentoAtivo.count({ where: { ativoId } });

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ derivarKey, keyParaUrlRef } = await import('@/lib/storage/objeto'));
    const actions = (await import('@/server/actions/inventario.actions')) as unknown as Record<string, Action>;
    adicionar = actions.adicionarDocumentoAtivoAction;
    expect(typeof adicionar).toBe('function');

    for (const [id, tag] of [[TENANT, 'a'], [OUTRO, 'b']] as const) {
      await db.tenant.create({
        data: { id, nome: `Tenant #865 ${tag}`, slug: `doc-865-${tag}-${sufixo}`, nuit: await nuitUnico(db) },
      });
    }
    for (const [id, tenantId, tag] of [[USER, TENANT, 'a'], [USER_OUTRO, OUTRO, 'b']] as const) {
      await db.user.create({
        data: { id, tenantId, email: `doc-865-${tag}-${sufixo}@test.mz`, nome: `Utilizador ${tag}`, keycloakSub: `kc-doc-865-${tag}-${sufixo}` },
      });
    }
    for (const tenantId of [TENANT, OUTRO]) {
      loc[tenantId] = (
        await db.localizacao.create({
          data: { tenantId, codigo: `LOC-865-${tenantId}`, nome: 'Armazém', tipo: 'SALA', ativa: true },
        })
      ).id;
      cat[tenantId] = (
        await db.categoriaAtivo.create({
          data: { tenantId, codigo: `CAT-865-${tenantId}`, nome: 'Equipamento', vidaUtilAnos: 4 },
        })
      ).id;
    }
  }, 120_000);

  beforeEach(() => {
    h.sessao = { user: { id: USER, tenantId: TENANT, permissions: ['ativos:read', 'ativos:write'], acesso: 'aberto' } };
  });

  it('activo do tenant B com ligação http → NAO_ENCONTRADO, nada escrito', async () => {
    const alheio = await criarAtivo(OUTRO);
    const r = await adicionar({ ativoId: alheio, nome: 'Manual', tipo: 'MANUAL', url: 'https://fabricante.example.mz/manual.pdf' });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.error?.code).toBe('NAO_ENCONTRADO');
    expect(await documentosDe(alheio)).toBe(0);
  });

  it('activo do tenant B com key da pasta (no tenant A) para esse id → NAO_ENCONTRADO, nada escrito', async () => {
    const alheio = await criarAtivo(OUTRO);
    const key = derivarKey({ tenantId: TENANT, recurso: 'ativo', recursoId: alheio, nome: 'manual.pdf' });
    const r = await adicionar({ ativoId: alheio, nome: 'Manual', tipo: 'MANUAL', url: keyParaUrlRef(key), storageKey: key });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.error?.code).toBe('NAO_ENCONTRADO');
    expect(await documentosDe(alheio)).toBe(0);
  });

  it('activo inexistente → NAO_ENCONTRADO (não um erro de FK)', async () => {
    const inexistente = `cnaoexiste865${sufixo}`;
    const r = await adicionar({ ativoId: inexistente, nome: 'Manual', tipo: 'MANUAL', url: 'https://fabricante.example.mz/manual.pdf' });
    expect(r.ok, JSON.stringify(r)).toBe(false);
    expect(r.error?.code).toBe('NAO_ENCONTRADO');
    expect(await documentosDe(inexistente)).toBe(0);
  });

  it('activo do próprio tenant → documento criado no tenant A', async () => {
    const meu = await criarAtivo(TENANT);
    const key = derivarKey({ tenantId: TENANT, recurso: 'ativo', recursoId: meu, nome: 'Manual de utilização.pdf' });
    const r = await adicionar({ ativoId: meu, nome: 'Manual', tipo: 'MANUAL', url: keyParaUrlRef(key), storageKey: key });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const doc = await db.documentoAtivo.findFirst({ where: { ativoId: meu } });
    expect(doc).toMatchObject({ tenantId: TENANT, storageKey: key });
  });
});
