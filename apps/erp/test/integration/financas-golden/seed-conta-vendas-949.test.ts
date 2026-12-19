// ---------------------------------------------------------------------------
// #949 (seguimento do #917) — as linhas de factura que o SEED cria à mão (sem passar pelo
// `emitirDocumentoEmTx`) também gravam `LinhaFatura.contaVendasCodigo`, e gravam a conta que
// o lançamento de emissão dessa factura credita. Sem isto, uma nota de crédito sobre uma
// factura do seed caía no mapeamento família→conta em vigor (o comportamento anterior ao #917).
//
// Corre sobre o tenant `demo` semeado pelo `prisma/seed/index.ts` real na base efémera das
// goldens (`helpers/seed-demo-ancorado.ts`) — o mesmo seed do `pnpm db:seed`. Só leituras.
// ---------------------------------------------------------------------------
import { semBaseEfemera } from './helpers/base-efemera';
import { garantirSeedDemoAncorado } from './helpers/seed-demo-ancorado';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prismaBase } from '@/server/db/client';
import { resolverTenantDemo } from './helpers/dfc-golden';

describe.skipIf(semBaseEfemera)('#949 — seed: LinhaFatura.contaVendasCodigo', () => {
  let tenantId: string;

  beforeAll(async () => {
    await garantirSeedDemoAncorado();
    ({ tenantId } = await resolverTenantDemo());
  }, 600_000);

  afterAll(async () => {
    await prismaBase.$disconnect();
  });

  it('nenhuma linha de factura do seed fica sem conta de vendas', async () => {
    const total = await prismaBase.linhaFatura.count({ where: { tenantId } });
    expect(total, 'o seed não criou linhas de factura — o teste não prova nada').toBeGreaterThan(0);
    const semConta = await prismaBase.$queryRaw<Array<{ n: bigint }>>`
      SELECT count(*) AS n FROM "LinhaFatura" WHERE "tenantId" = ${tenantId} AND "contaVendasCodigo" IS NULL`;
    expect(Number(semConta[0]!.n)).toBe(0);
  });

  it('a conta de cada linha é uma das contas 71x que o lançamento de emissão da factura credita', async () => {
    // Emissão = origem VENDA, tipo 'Fatura' (o `demo-contabilidade` não liga `Fatura.lancamentoId`).
    const divergentes = await prismaBase.$queryRaw<Array<{ numero: string; conta: string | null; creditadas: string | null }>>`
      SELECT f.numero, lf."contaVendasCodigo" AS conta,
             (SELECT string_agg(DISTINCT c.codigo, ',')
                FROM "Lancamento" l
                JOIN "PartidaLancamento" p ON p."lancamentoId" = l.id AND p.tipo = 'CREDITO'
                JOIN "ContaPGC" c ON c.id = p."contaId" AND c.codigo LIKE '71%'
               WHERE l."tenantId" = f."tenantId" AND l."documentoOrigemId" = f.id
                 AND l.origem = 'VENDA' AND l."documentoOrigemTipo" = 'Fatura') AS creditadas
        FROM "LinhaFatura" lf
        JOIN "Fatura" f ON f.id = lf."faturaId"
       WHERE lf."tenantId" = ${tenantId}
         AND NOT EXISTS (
           SELECT 1
             FROM "Lancamento" l
             JOIN "PartidaLancamento" p ON p."lancamentoId" = l.id AND p.tipo = 'CREDITO'
             JOIN "ContaPGC" c ON c.id = p."contaId"
            WHERE l."tenantId" = f."tenantId" AND l."documentoOrigemId" = f.id
              AND l.origem = 'VENDA' AND l."documentoOrigemTipo" = 'Fatura'
              AND c.codigo = lf."contaVendasCodigo")
       LIMIT 10`;
    expect(divergentes).toEqual([]);
  });
});
