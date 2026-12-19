// ---------------------------------------------------------------------------
// #969 — no tenant `demo` semeado pelo `prisma/seed/index.ts` real (o das goldens), todas as
// facturas são de um cliente que existe e nenhum número está à frente da série: o seed tira
// os números de `SerieDocumento.proximoNumero` e deixa-a avançada. Só leituras.
// (O caso da série já avançada prova-se em `test/integration/seed-faturas-demo-969.test.ts`.)
// ---------------------------------------------------------------------------
import { semBaseEfemera } from './helpers/base-efemera';
import { garantirSeedDemoAncorado } from './helpers/seed-demo-ancorado';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prismaBase } from '@/server/db/client';
import { resolverTenantDemo } from './helpers/dfc-golden';

describe.skipIf(semBaseEfemera)('#969 — seed: facturas numeradas pela série e de clientes reais', () => {
  let tenantId: string;

  beforeAll(async () => {
    await garantirSeedDemoAncorado();
    ({ tenantId } = await resolverTenantDemo());
  }, 600_000);

  afterAll(async () => {
    await prismaBase.$disconnect();
  });

  it('nenhuma factura aponta para um cliente inexistente', async () => {
    const total = await prismaBase.fatura.count({ where: { tenantId } });
    expect(total, 'o seed não criou facturas — o teste não prova nada').toBeGreaterThan(0);
    const orfas = await prismaBase.$queryRaw<Array<{ numero: string; clienteId: string }>>`
      SELECT f.numero, f."clienteId" FROM "Fatura" f
       WHERE f."tenantId" = ${tenantId}
         AND NOT EXISTS (SELECT 1 FROM "Cliente" c WHERE c.id = f."clienteId" AND c."tenantId" = f."tenantId")
       LIMIT 10`;
    expect(orfas).toEqual([]);
  });

  it('nenhum número de factura está à frente do proximoNumero da sua série', async () => {
    const aFrente = await prismaBase.$queryRaw<Array<{ numero: string; proximo: number }>>`
      SELECT f.numero, s."proximoNumero" AS proximo
        FROM "Fatura" f JOIN "SerieDocumento" s ON s.id = f."serieDocumentoId"
       WHERE f."tenantId" = ${tenantId}
         AND split_part(f.numero, '/', 3)::int >= s."proximoNumero"
       LIMIT 10`;
    expect(aFrente).toEqual([]);
  });
});
