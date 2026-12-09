/**
 * Issue #725 (ARQ-10) — o estado activo/inactivo da listagem de plataforma deriva do dono,
 * `Tenant.deletedAt`, e não de uma cópia em `ConfiguracaoFiscal` (coluna `statusAtivo`, removida).
 *
 * Contrato (`tenantAdminService.listar`, filtro `ativo`):
 *   L1 tenant desactivado (`desactivar`) aparece em `listar({ ativo: false })` e NÃO em
 *      `listar({})` nem em `listar({ ativo: true })`;
 *   L2 reactivado (`reactivar`), faz o inverso;
 *   L3 o `deletedAt` escrito por outro caminho (script, compensação) chega à listagem na mesma —
 *      é o defeito que a cópia permitia: a listagem divergia do acesso real.
 *
 * Os tenants do teste partilham um prefixo de nome único e a pesquisa (`search`) restringe a
 * listagem a eles, para a base de integração (partilhada pela suite) não interferir.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { nuitUnico } from './helpers/nuit';
import { apagarTrilho } from '../helpers/apagar-trilho';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

describe.skipIf(skip)('#725 — listar tenants por activo/inactivo deriva de Tenant.deletedAt', () => {
  let db: any;
  let svc: typeof import('@/server/services/plataforma/tenant-admin.service').tenantAdminService;

  const sufixo = `${Date.now()}`;
  const PREFIXO = `Lista725 ${sufixo}`;
  const ALVO = `clt725a${sufixo}`;
  const CONTROLO = `clt725b${sufixo}`;

  /** Ids dos tenants do teste devolvidos por `listar(filtro)`. */
  const ids = async (filtro: { ativo?: boolean }) => {
    const pagina = await svc.listar({ search: PREFIXO, take: 100, ...filtro });
    return pagina.items.map((t) => t.id).sort();
  };

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ tenantAdminService: svc } = await import('@/server/services/plataforma/tenant-admin.service'));
    for (const id of [ALVO, CONTROLO]) {
      await db.tenant.create({
        data: { id, nome: `${PREFIXO} ${id}`, slug: `l725-${id}`, nuit: await nuitUnico(db) },
      });
      await db.configuracaoFiscal.create({ data: { tenantId: id, regimeIva: 'NORMAL', taxaIvaDefault: 0.16 } });
    }
  });

  afterAll(async () => {
    if (!db) return;
    const todos = [ALVO, CONTROLO];
    await apagarTrilho(db, todos);
    await db.configuracaoFiscal.deleteMany({ where: { tenantId: { in: todos } } });
    await db.tenant.deleteMany({ where: { id: { in: todos } } });
  });

  it('partida: os dois activos — em `{}` e `{ ativo: true }`, nenhum em `{ ativo: false }`', async () => {
    expect(await ids({})).toEqual([ALVO, CONTROLO].sort());
    expect(await ids({ ativo: true })).toEqual([ALVO, CONTROLO].sort());
    expect(await ids({ ativo: false })).toEqual([]);
  });

  it('L1: desactivado → só em `{ ativo: false }`', async () => {
    await svc.desactivar(ALVO);
    expect((await db.tenant.findFirst({ where: { id: ALVO } })).deletedAt).not.toBeNull();

    expect(await ids({ ativo: false })).toEqual([ALVO]);
    expect(await ids({})).toEqual([CONTROLO]);
    expect(await ids({ ativo: true })).toEqual([CONTROLO]);

    // A linha da listagem não traz a cópia removida.
    const pagina = await svc.listar({ search: PREFIXO, take: 100, ativo: false });
    expect(JSON.stringify(pagina.items)).not.toContain('statusAtivo');
  });

  it('L2: reactivado → volta a `{}`/`{ ativo: true }` e sai de `{ ativo: false }`', async () => {
    await svc.reactivar(ALVO);
    expect((await db.tenant.findFirst({ where: { id: ALVO } })).deletedAt).toBeNull();

    expect(await ids({ ativo: false })).toEqual([]);
    expect(await ids({})).toEqual([ALVO, CONTROLO].sort());
    expect(await ids({ ativo: true })).toEqual([ALVO, CONTROLO].sort());
  });

  it('L3: `deletedAt` escrito por outro caminho chega à listagem (sem cópia a divergir)', async () => {
    await db.tenant.update({ where: { id: CONTROLO }, data: { deletedAt: new Date() } });
    expect(await ids({ ativo: false })).toEqual([CONTROLO]);
    expect(await ids({})).toEqual([ALVO]);

    await db.tenant.update({ where: { id: CONTROLO }, data: { deletedAt: null } });
    expect(await ids({ ativo: false })).toEqual([]);
    expect(await ids({ ativo: true })).toEqual([ALVO, CONTROLO].sort());
  });
});
