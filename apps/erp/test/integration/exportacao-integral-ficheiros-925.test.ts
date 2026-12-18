/**
 * Issue #925 — pela rota, com a base real e o adaptador de armazenamento `local` real:
 *
 *   GET /api/conta/exportacao-integral → ZIP em streaming (corpo `ReadableStream`) que leva, além
 *   dos CSV, cada ficheiro carregado do tenant em `documentos/<key>`, e nenhum de outro tenant.
 *   Continua a responder em `leitura` (GET) e a exigir `assinatura:gerir`.
 *
 * Só se dobra `@/lib/auth`. Requer Docker + @testcontainers/postgresql.
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { strFromU8, unzipSync } from 'fflate';
import type { DbIntegracao } from './helpers/db';
import { nuitUnico } from './helpers/nuit';

const mocks = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock('@/lib/auth', () => ({ auth: mocks.auth }));

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

type Rota = (req: NextRequest, segmento: { params: Promise<Record<string, string>> }) => Promise<Response>;

describe.skipIf(skip)('#925 — exportação integral com os ficheiros carregados (DB efémera, storage local)', () => {
  let db: DbIntegracao;
  let GET: Rota;
  let dir: string;
  const TS = Date.now();
  const A = `t-exp925-a-${TS}`;
  const B = `t-exp925-b-${TS}`;
  const USER = `u-exp925-${TS}`;

  const objectosA: Record<string, Uint8Array> = {
    [`tenant/${A}/fornecedor/f1/u1-contrato.pdf`]: new TextEncoder().encode('%PDF-1.7 contrato 925'),
    [`tenant/${A}/colaborador/c1/u2-bi.png`]: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3, 255]),
  };

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gespro-int-925-'));
    process.env.STORAGE_DRIVER = 'local';
    process.env.STORAGE_LOCAL_DIR = dir;

    ({ prismaBase: db } = await import('@/server/db/client'));
    GET = ((await import('@/app/api/conta/exportacao-integral/route')) as unknown as { GET: Rota }).GET;

    for (const id of [A, B]) {
      await db.tenant.create({ data: { id, nome: `Tenant ${id}`, slug: id, nuit: await nuitUnico(db) } });
    }
    await db.user.create({
      data: { id: USER, tenantId: A, email: `${USER}@test.mz`, nome: 'Admin', keycloakSub: `kc-${USER}` },
    });

    const { guardarObjetoLocal } = await import('@/lib/storage/objeto/local');
    for (const [k, b] of Object.entries(objectosA)) await guardarObjetoLocal(k, b, 'application/octet-stream');
    await guardarObjetoLocal(`tenant/${B}/fornecedor/f9/u9-alheio.pdf`, new TextEncoder().encode('alheio'), 'application/pdf');
  }, 120_000);

  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  function exportar(acesso: string, permissions = ['assinatura:gerir']) {
    mocks.auth.mockResolvedValue({
      user: { id: USER, tenantId: A, permissions, acesso, emailVerificado: true, name: 'Admin', email: 'a@test.mz' },
    });
    return GET(new NextRequest('http://localhost:3000/api/conta/exportacao-integral'), { params: Promise.resolve({}) });
  }

  it('em `leitura`: o corpo é um stream e o ZIP traz os ficheiros do tenant, e só esses', async () => {
    const res = await exportar('leitura');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toMatch(/^application\/zip/);
    expect(res.body).toBeInstanceOf(ReadableStream);

    const ficheiros = unzipSync(new Uint8Array(await res.arrayBuffer()));
    for (const [k, b] of Object.entries(objectosA)) expect(ficheiros[`documentos/${k}`], k).toEqual(b);
    const documentos = Object.keys(ficheiros).filter((n) => n.startsWith('documentos/'));
    expect(documentos.sort()).toEqual(Object.keys(objectosA).map((k) => `documentos/${k}`).sort());

    const manifesto = JSON.parse(strFromU8(ficheiros['manifesto.json'])) as {
      tenantId: string;
      documentos: Array<{ key: string; bytes: number }>;
    };
    expect(manifesto.tenantId).toBe(A);
    expect(manifesto.documentos.map((d) => d.key).sort()).toEqual(Object.keys(objectosA).sort());
    expect(ficheiros['dados/Tenant.csv']).toBeDefined();
    for (const [nome, bytes] of Object.entries(ficheiros)) {
      expect(strFromU8(bytes).includes(B), `${nome} não traz o tenant B`).toBe(false);
    }
  }, 120_000);

  it('sem `assinatura:gerir` → 403', async () => {
    const res = await exportar('aberto', ['assinatura:ver']);
    expect(res.status).toBe(403);
  });
});
