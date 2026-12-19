/**
 * #969 — as duas facturas de demonstração do `prisma/seed/financas.ts` (`seedFaturasDemo`)
 * tiram o número da SÉRIE e são de um cliente REAL do tenant.
 *
 * Antes: `numero: FAT/${ANO}/000001` e `000002` escritos à mão (e o `proximoNumero` só
 * incrementado depois), e `clienteId: 'DEMO-CLIENTE-001'`, um id que não existe. Só não
 * colidia porque, num tenant acabado de criar, a série está em 1 — com a série avançada, o
 * seed escrevia números que a série ainda vai dar ao próximo documento da UI
 * (`@@unique([tenantId, numero])`). CLAUDE.md: «O número nunca se inventa».
 *
 * O oráculo põe a série FATURA em 5 antes de semear: os números certos são 000005 e 000006,
 * e a série fica em 7. Os clientes têm de existir no tenant.
 *
 * Requer: Docker em execução + @testcontainers/postgresql
 * Degrada graciosamente: SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

describe.skipIf(skip)('#969 — seedFaturasDemo numera pela série e factura a clientes reais', () => {
  let db: any;
  let seedFaturasDemo: (typeof import('../../prisma/seed/financas'))['seedFaturasDemo'];

  const sufixo = Date.now();
  const TENANT = `tenant-seed-fat-969-${sufixo}`;
  const USER = `user-seed-fat-969-${sufixo}`;

  let serie: { id: string; prefixo: string; ano: number };

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ seedFaturasDemo } = await import('../../prisma/seed/financas'));
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({
      data: { id: TENANT, nome: 'Tenant seed facturas 969', slug: `seed-fat-969-${sufixo}`, nuit: await nuitUnico(db) },
    });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `seed-fat-969-${sufixo}@test.mz`, nome: 'Admin', keycloakSub: `kc-seed-fat-969-${sufixo}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    // Os clientes que o seed de comercial cria antes do funil (CLI-0001, CLI-0002).
    for (const codigo of ['CLI-0001', 'CLI-0002']) {
      await db.cliente.create({
        data: {
          tenantId: TENANT, codigo, nome: `Cliente ${codigo}`, tipo: 'JURIDICA',
          nuit: await nuitUnico(db), email: `${codigo.toLowerCase()}@test.mz`, telefone: '+258 84 000 0000',
        },
      });
    }

    // Série já usada: o próximo número a dar é o 5. A do ano das facturas (o seed data-as do
    // ano corrente): em Dezembro o bootstrap já cria também a do ano seguinte.
    serie = await db.serieDocumento.findFirstOrThrow({
      where: { tenantId: TENANT, tipo: 'FATURA', ano: new Date().getFullYear(), ativo: true },
      select: { id: true, prefixo: true, ano: true },
    });
    await db.serieDocumento.update({ where: { id: serie.id }, data: { proximoNumero: 5 } });

    await seedFaturasDemo(db, TENANT);
  }, 120_000);

  it('os números saem da série (5 e 6) e a série fica avançada para 7', async () => {
    const faturas = await db.fatura.findMany({
      where: { tenantId: TENANT },
      select: { numero: true },
      orderBy: { numero: 'asc' },
    });
    const n = (k: number) => `${serie.prefixo}/${serie.ano}/${String(k).padStart(6, '0')}`;
    expect(faturas.map((f: { numero: string }) => f.numero)).toEqual([n(5), n(6)]);

    const depois = await db.serieDocumento.findUniqueOrThrow({ where: { id: serie.id } });
    expect(depois.proximoNumero).toBe(7);
  });

  it('cada factura é de um cliente que existe no tenant', async () => {
    const faturas = await db.fatura.findMany({ where: { tenantId: TENANT }, select: { numero: true, clienteId: true } });
    expect(faturas.length).toBe(2);
    const clientes = await db.cliente.findMany({ where: { tenantId: TENANT }, select: { id: true } });
    const ids = new Set(clientes.map((c: { id: string }) => c.id));
    const orfas = faturas.filter((f: { clienteId: string }) => !ids.has(f.clienteId));
    expect(orfas).toEqual([]);
  });
});
