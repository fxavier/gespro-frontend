/**
 * Oráculo da issue #721 (spec 25 R4.3) — a cadeia de hash segue o número INTEIRO da série.
 *
 * `numero` é texto formatado (`FR/2026/000123`). Acima de 999 999 o `{numero:06}` deixa de
 * preencher e `FR/2026/1000000` < `FR/2026/999999` em texto. Contrato:
 *   (E) a emissão de Fatura/FR encadeia com o documento de número inteiro anterior;
 *   (N) idem para NC/ND (`selarDocumentoEmTx`);
 *   (V) o verificador (`verificarIntegridadeFiscal`) percorre a série pela mesma ordem e não acusa
 *       divergência num tenant íntegro que passou de 999 999.
 *
 * Requer: Docker + Testcontainers. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

class Ensaio extends Error {}

// Data fixa: dois ensaios só são comparáveis com o mesmo conteúdo (a data entra no hash).
const DATA = new Date();
DATA.setUTCHours(10, 0, 0, 0);
const LINHAS = [{ descricao: 'Mercadoria', quantidade: 1, precoUnitario: 100, taxaIva: 0.16 }];

describe.skipIf(skip)('#721 — cadeia de hash pelo número inteiro — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let fat: any;
  let integ: typeof import('@/server/services/financas/integridade-fiscal.service');
  let val: typeof import('@/lib/validations/faturacao');

  const sufixo = Date.now();
  const TENANT = `tenant-cadeia-721-${sufixo}`;
  const USER = `user-cadeia-721-${sufixo}`;
  const ctx = { tenantId: TENANT, userId: USER };
  let clienteId: string;
  const noCtx = (fn: () => Promise<any>): Promise<any> => runCtx(ctx, fn);

  const faturaInput = () =>
    val.EmitirFaturaSchema.parse({
      clienteId,
      dataEmissao: DATA,
      dataVencimento: new Date(DATA.getTime() + 30 * 86_400_000),
      linhas: LINHAS,
    });
  const emitirFR = (tx: any) => fat.emitirDocumentoEmTx(tx, faturaInput(), ctx, { tipoSerie: 'FATURA_RECIBO' });
  const emitirNC = (faturaOriginalId: string) =>
    noCtx(() =>
      fat.emitirNotaCredito(
        val.EmitirNotaCreditoSchema.parse({ faturaOriginalId, motivo: 'Correcção', dataEmissao: DATA, linhas: LINHAS }),
        ctx,
      ),
    );

  /** Salta a série activa do tipo para `n` (sem documentos ainda nesse tipo). */
  const saltarSerie = (tipo: string, n: number) =>
    db.$executeRawUnsafe(
      `UPDATE "SerieDocumento" SET "proximoNumero" = $1 WHERE "tenantId" = $2 AND tipo::text = $3 AND ativo = true`,
      n,
      TENANT,
      tipo,
    );

  /** Corre `fn` numa tx desfeita; devolve o resultado. */
  async function ensaio<T>(fn: (tx: any) => Promise<T>): Promise<T> {
    let r: T | undefined;
    await noCtx(() =>
      db.$transaction(
        async (tx: any) => {
          r = await fn(tx);
          throw new Ensaio();
        },
        { timeout: 30_000 },
      ),
    ).catch((e: unknown) => {
      if (!(e instanceof Ensaio)) throw e;
    });
    return r as T;
  }

  /** Adultera um hash como quem tem DDL: o trigger do #571 recusa-o à aplicação. */
  async function adulterar(tx: any, tabela: 'Fatura' | 'NotaCredito', id: string) {
    await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
    await tx.$executeRawUnsafe(`UPDATE "${tabela}" SET "hashValidacao" = repeat('0', 64) WHERE id = $1`, id);
    await tx.$executeRawUnsafe('SET LOCAL session_replication_role = origin');
  }

  let fr1000000: any;
  let nc1000000: any;

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    fat = await import('@/server/services/financas/faturacao.service');
    integ = await import('@/server/services/financas/integridade-fiscal.service');
    val = await import('@/lib/validations/faturacao');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({
      data: { id: TENANT, nome: 'Tenant Cadeia 721', slug: `cadeia-721-${sufixo}`, nuit: await nuitUnico(db) },
    });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `cadeia-721-${sufixo}@test.mz`, nome: 'U', keycloakSub: `kc-cadeia-721-${sufixo}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });
    const cliente = await db.cliente.create({
      data: {
        tenantId: TENANT, nome: 'Cliente 721', tipo: 'JURIDICA', nuit: '400000721',
        email: `cliente-721-${sufixo}@test.mz`, telefone: '840000721', codigo: `CLI-721-${sufixo}`,
      },
    });
    clienteId = cliente.id;

    await saltarSerie('FATURA_RECIBO', 999_999);
    await saltarSerie('NOTA_CREDITO', 999_999);
    const emitir = () => noCtx(() => db.$transaction((tx: any) => emitirFR(tx), { timeout: 30_000 }));
    const fr999999 = await emitir();
    fr1000000 = await emitir();
    // Factura a crédito com valor para três NC.
    const original = await noCtx(() =>
      fat.emitirFatura(
        val.EmitirFaturaSchema.parse({
          clienteId,
          dataEmissao: DATA,
          dataVencimento: new Date(DATA.getTime() + 30 * 86_400_000),
          linhas: [{ ...LINHAS[0], quantidade: 10 }],
        }),
        ctx,
      ),
    );
    await emitirNC(original.id); // …/999999
    nc1000000 = await emitirNC(original.id);
    expect(fr999999.numero).toMatch(/\/999999$/);
    expect(fr1000000.numero).toMatch(/\/1000000$/);
    expect(nc1000000.numero).toMatch(/\/1000000$/);
  }, 120_000);

  it('(E) a FR …/1000001 encadeia com a …/1000000, não com a …/999999 (ordem textual)', async () => {
    const hashDe = async (adulterado: boolean) =>
      ensaio(async (tx) => {
        if (adulterado) await adulterar(tx, 'Fatura', fr1000000.id);
        const f: any = await emitirFR(tx);
        return (await tx.fatura.findFirst({ where: { id: f.id, tenantId: TENANT } })).hashValidacao as string;
      });
    const base = await hashDe(false);
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashDe(true), 'o hash da …/1000001 não depende do da …/1000000').not.toBe(base);
  });

  it('(N) a NC …/1000001 encadeia com a …/1000000', async () => {
    const original = await db.fatura.findFirst({ where: { tenantId: TENANT, serieDocumento: { tipo: 'FATURA' } } });
    const hashDe = async (adulterado: boolean) =>
      ensaio(async (tx) => {
        if (adulterado) await adulterar(tx, 'NotaCredito', nc1000000.id);
        // Duplica a emissão sem a sessão (o travão do e-mail é do wrapper): núcleo em tx.
        const nc: any = await fat.emitirNotaCreditoEmTx(
          tx,
          val.EmitirNotaCreditoSchema.parse({ faturaOriginalId: original.id, motivo: 'Correcção', dataEmissao: DATA, linhas: LINHAS }),
          ctx,
        );
        return (await tx.notaCredito.findFirst({ where: { id: nc.id, tenantId: TENANT } })).hashValidacao as string;
      });
    const base = await hashDe(false);
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashDe(true), 'o hash da NC …/1000001 não depende do da …/1000000').not.toBe(base);
  });

  it('(V) o verificador não acusa nada numa série que passou de 999 999', async () => {
    // Mais um de cada, já do outro lado: 999999 → 1000000 → 1000001.
    await noCtx(() => db.$transaction((tx: any) => emitirFR(tx), { timeout: 30_000 }));
    const original = await db.fatura.findFirst({ where: { tenantId: TENANT, serieDocumento: { tipo: 'FATURA' } } });
    await emitirNC(original.id);
    const r = await integ.verificarIntegridadeFiscal(TENANT, db);
    expect(r.divergencias).toEqual([]);
    expect(r.documentosVerificados).toBeGreaterThanOrEqual(7);
  });
});
