/**
 * Oráculo — issue #761, contra o adapter REAL: um 23505 do Postgres, atravessando o cliente Prisma e
 * o `@prisma/adapter-pg` instalados, chega a `violaUnicidade` com a coluna certa — seja qual for a
 * forma do `meta` que esta versão do adapter escolher.
 *
 * Casos: Fornecedor `@@unique([tenantId, codigo])` vs `@@unique([tenantId, nuit])` (as duas
 * unicidades do mesmo create, que é o que o `comCodigoUnico` tem de distinguir), e Tenant `slug` vs
 * `nuit` (o provisionamento).
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo verificador do #761; um agente de implementação que o altere é BLOCKER.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

describe.skipIf(skip)('violaUnicidade sobre o adapter-pg real (#761)', () => {
  let db: any;
  let violaUnicidade: (typeof import('@/server/db/unicidade'))['violaUnicidade'];
  let Prisma: typeof import('@prisma/client').Prisma;

  const sufixo = Date.now();
  const TENANT = `tenant-uni-761-${sufixo}`;
  let nuitTenant = '';
  const nuitDe = (n: number) => `4${String(sufixo + n).slice(-8)}`;

  async function capturar(fn: () => Promise<unknown>): Promise<any> {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    throw new Error('a escrita devia ter violado uma unicidade');
  }

  const fornecedor = (codigo: string, nuit: string) =>
    db.fornecedor.create({
      data: { tenantId: TENANT, codigo, nome: `F ${codigo}`, tipo: 'PESSOA_JURIDICA', nuit, email: `${codigo}@t.mz` },
    });

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ violaUnicidade } = await import('@/server/db/unicidade'));
    ({ Prisma } = await import('@prisma/client'));
    nuitTenant = await nuitUnico(db);
    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant 761', slug: `uni-761-${sufixo}`, nuit: nuitTenant } });
    await fornecedor(`FOR-761-${sufixo}`, nuitDe(1));
  });

  function p2002(e: any) {
    expect(e, String(e)).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect(e.code).toBe('P2002');
    // Evidência: a forma que esta versão do adapter dá (fica no relatório do verificador).
    console.info('[#761] meta =', JSON.stringify(e.meta));
  }

  it('Fornecedor: código repetido → codigo, nunca nuit', async () => {
    const e = await capturar(() => fornecedor(`FOR-761-${sufixo}`, nuitDe(2)));
    p2002(e);
    expect(violaUnicidade(e, 'codigo')).toBe(true);
    expect(violaUnicidade(e, 'nuit')).toBe(false);
    expect(violaUnicidade(e)).toBe(true);
  });

  it('Fornecedor: NUIT repetido → nuit, nunca codigo', async () => {
    const e = await capturar(() => fornecedor(`FOR-761-B-${sufixo}`, nuitDe(1)));
    p2002(e);
    expect(violaUnicidade(e, 'nuit')).toBe(true);
    expect(violaUnicidade(e, 'codigo')).toBe(false);
  });

  it('Tenant: slug repetido → slug; NUIT repetido → nuit', async () => {
    const eSlug = await capturar(() =>
      db.tenant.create({ data: { nome: 'Outro', slug: `uni-761-${sufixo}`, nuit: nuitDe(3) } }),
    );
    p2002(eSlug);
    expect(violaUnicidade(eSlug, 'slug')).toBe(true);
    expect(violaUnicidade(eSlug, 'nuit')).toBe(false);

    const eNuit = await capturar(() =>
      db.tenant.create({ data: { nome: 'Outro', slug: `uni-761-b-${sufixo}`, nuit: nuitTenant } }),
    );
    p2002(eNuit);
    expect(violaUnicidade(eNuit, 'nuit')).toBe(true);
    expect(violaUnicidade(eNuit, 'slug')).toBe(false);
  });

  it('dentro de uma $transaction interactiva a forma é a mesma', async () => {
    const e = await capturar(() =>
      db.$transaction((tx: any) =>
        tx.fornecedor.create({
          data: { tenantId: TENANT, codigo: `FOR-761-${sufixo}`, nome: 'F', tipo: 'PESSOA_JURIDICA', nuit: nuitDe(4), email: 'x@t.mz' },
        }),
      ),
    );
    p2002(e);
    expect(violaUnicidade(e, 'codigo')).toBe(true);
    expect(violaUnicidade(e, 'nuit')).toBe(false);
  });
});
