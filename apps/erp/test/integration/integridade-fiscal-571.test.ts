/**
 * Oráculo da issue #571 — integridade dos documentos fiscais.
 *
 * Contrato:
 *   (H) NC e ND gravam `hashValidacao` sha256 encadeado por série, como a Factura (#336).
 *   (T) Um trigger Postgres recusa `UPDATE` dos campos fiscais (valores, número, série, data,
 *       NUIT) de Fatura, NotaCredito, NotaDebito e das suas linhas — por SQL directo também.
 *       As transições legítimas (estado, totalPago, lançamentos) continuam a passar.
 *   (V) `verificarIntegridadeFiscal` recalcula a cadeia de FT, FR, NC e ND: zero divergências num
 *       tenant íntegro; aponta o documento cujo hash ou conteúdo foi adulterado (mesmo com o
 *       trigger desligado, que é o que faz quem tem DDL).
 *
 * Requer: Docker + Testcontainers. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

const SHA256_HEX = /^[0-9a-f]{64}$/;
const DATA = new Date();
DATA.setUTCHours(10, 0, 0, 0);

class Ensaio extends Error {}

const LINHAS = [
  { descricao: 'Mercadoria A', quantidade: 2, precoUnitario: 500, taxaIva: 0.16 },
  { descricao: 'Mercadoria B', quantidade: 3, precoUnitario: 33.33, taxaIva: 0.16 },
  { descricao: 'Serviço isento', quantidade: 1, precoUnitario: 120, taxaIva: 0, motivoIsencao: 'Isento — art. 9.º CIVA' },
];

describe.skipIf(skip)('#571 — integridade dos documentos fiscais — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let fat: typeof import('@/server/services/financas/faturacao.service');
  let integ: typeof import('@/server/services/financas/integridade-fiscal.service');
  let val: typeof import('@/lib/validations/faturacao');

  const sufixo = Date.now();
  const TENANT = `tenant-integ-571-${sufixo}`;
  const USER = `user-integ-571-${sufixo}`;
  const ctx = { tenantId: TENANT, userId: USER };
  let clienteId: string;
  const noCtx = <T>(fn: () => Promise<T>) => runCtx(ctx, fn);

  async function emitirFatura(tipoSerie: 'FATURA' | 'FATURA_RECIBO' = 'FATURA') {
    const input = val.EmitirFaturaSchema.parse({
      clienteId,
      dataEmissao: DATA,
      dataVencimento: new Date(DATA.getTime() + 30 * 86_400_000),
      linhas: LINHAS,
    });
    return noCtx(() =>
      db.$transaction((tx: any) => fat.emitirDocumentoEmTx(tx, input, ctx, tipoSerie === 'FATURA' ? undefined : { tipoSerie }), {
        timeout: 30_000,
      }),
    ) as Promise<any>;
  }

  async function emitirNC(faturaOriginalId: string) {
    const input = val.EmitirNotaCreditoSchema.parse({
      faturaOriginalId,
      motivo: 'Devolução parcial',
      dataEmissao: DATA,
      linhas: [LINHAS[0], { ...LINHAS[2] }],
    });
    return noCtx(() => fat.emitirNotaCredito(input, ctx)) as Promise<any>;
  }

  async function emitirND(faturaReferenciaId?: string) {
    const input = val.EmitirNotaDebitoSchema.parse({
      clienteId,
      faturaReferenciaId,
      motivo: 'Acerto de preço',
      dataEmissao: DATA,
      linhas: [LINHAS[1]],
    });
    return noCtx(() => fat.emitirNotaDebito(input, ctx)) as Promise<any>;
  }

  /** Corre `fn` numa tx que se desfaz sempre; devolve o resultado de `fn`. */
  async function ensaio<T>(fn: (tx: any) => Promise<T>): Promise<T> {
    let r: T | undefined;
    await expect(
      db.$transaction(
        async (tx: any) => {
          r = await fn(tx);
          throw new Ensaio();
        },
        { timeout: 30_000 },
      ),
    ).rejects.toBeInstanceOf(Ensaio);
    return r as T;
  }

  /** Espera que o SQL seja recusado pelo trigger (numa tx desfeita). */
  async function recusado(sql: string, ...params: unknown[]) {
    await expect(db.$transaction((tx: any) => tx.$executeRawUnsafe(sql, ...params))).rejects.toThrow(
      /DOCUMENTO_FISCAL_IMUTAVEL/,
    );
  }

  let ft1: any;
  let ft2: any;
  let fr1: any;
  let nc1: any;
  let nc2: any;
  let nd1: any;
  let nd2: any;

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    fat = await import('@/server/services/financas/faturacao.service');
    integ = await import('@/server/services/financas/integridade-fiscal.service');
    val = await import('@/lib/validations/faturacao');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({
      data: { id: TENANT, nome: 'Tenant Integridade 571', slug: `integ-571-${sufixo}`, nuit: await nuitUnico(db) },
    });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `integ-571-${sufixo}@test.mz`, nome: 'Utilizador', keycloakSub: `kc-integ-571-${sufixo}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });
    const cliente = await db.cliente.create({
      data: {
        tenantId: TENANT,
        nome: 'Cliente Integridade',
        tipo: 'JURIDICA',
        nuit: '400000571',
        email: `cliente-integ-${sufixo}@test.mz`,
        telefone: '840000571',
        codigo: `CLI-INTEG-${sufixo}`,
      },
    });
    clienteId = cliente.id;

    ft1 = await emitirFatura();
    ft2 = await emitirFatura();
    fr1 = await emitirFatura('FATURA_RECIBO');
    nc1 = await emitirNC(ft1.id);
    nc2 = await emitirNC(ft2.id);
    nd1 = await emitirND(ft1.id);
    nd2 = await emitirND();
  }, 180_000);

  // ---------------------------------------------------------------------------
  // (H) NC e ND com hash encadeado
  // ---------------------------------------------------------------------------

  it('(H) NC e ND gravam hashValidacao sha256, distintos entre si', async () => {
    const ncs = await db.notaCredito.findMany({ where: { tenantId: TENANT }, orderBy: { numero: 'asc' } });
    const nds = await db.notaDebito.findMany({ where: { tenantId: TENANT }, orderBy: { numero: 'asc' } });
    expect(ncs).toHaveLength(2);
    expect(nds).toHaveLength(2);
    for (const d of [...ncs, ...nds]) expect(d.hashValidacao, `${d.numero} sem hash`).toEqual(expect.stringMatching(SHA256_HEX));
    expect(new Set([...ncs, ...nds].map((d: any) => d.hashValidacao)).size).toBe(4);
  });

  it('(H) o NUIT do adquirente fica congelado na ND', async () => {
    const nd = await db.notaDebito.findFirst({ where: { id: nd1.id, tenantId: TENANT } });
    expect(nd.nuitCliente).toBe('400000571');
  });

  it('(H) o hash de uma NC depende do hash da NC anterior da mesma série', async () => {
    const outro = await ensaio(async (tx) => {
      await tx.notaCredito.update({ where: { id: nc1.id }, data: { hashValidacao: '0'.repeat(64) } });
      const relatorio = await integ.verificarIntegridadeFiscal(TENANT, tx);
      return relatorio.divergencias.map((d) => d.numero);
    });
    // Adulterar o hash da NC1 denuncia a NC1 (hash ≠ recalculado) e a NC2 (encadeada nela).
    expect(outro).toEqual(expect.arrayContaining([nc1.numero, nc2.numero]));
  });

  // ---------------------------------------------------------------------------
  // (T) Trigger
  // ---------------------------------------------------------------------------

  it('(T) alterar o total de uma factura emitida por SQL é recusado', async () => {
    await recusado(`UPDATE "Fatura" SET total = total + 1 WHERE id = $1`, ft1.id);
    await recusado(`UPDATE "Fatura" SET "ivaTotal" = 0 WHERE id = $1`, ft1.id);
    await recusado(`UPDATE "Fatura" SET numero = numero || 'X' WHERE id = $1`, ft1.id);
    await recusado(`UPDATE "Fatura" SET "dataEmissao" = "dataEmissao" - interval '1 day' WHERE id = $1`, ft1.id);
    await recusado(`UPDATE "Fatura" SET "nuitCliente" = '999999999' WHERE id = $1`, ft1.id);
  });

  it('(T) alterar valores de NC, ND e das linhas é recusado', async () => {
    await recusado(`UPDATE "NotaCredito" SET total = 1 WHERE id = $1`, nc1.id);
    await recusado(`UPDATE "NotaDebito" SET subtotal = 1 WHERE id = $1`, nd1.id);
    await recusado(`UPDATE "LinhaFatura" SET "precoUnitario" = 1 WHERE "faturaId" = $1`, ft1.id);
    await recusado(`UPDATE "LinhaNotaCredito" SET quantidade = 9 WHERE "notaCreditoId" = $1`, nc1.id);
    await recusado(`UPDATE "LinhaNotaDebito" SET descricao = 'outra' WHERE "notaDebitoId" = $1`, nd1.id);
  });

  it('(T) as transições legítimas continuam a passar (estado, totalPago, lançamento)', async () => {
    const n = await ensaio(async (tx) => {
      const a = await tx.$executeRawUnsafe(
        `UPDATE "Fatura" SET status = 'PARCIALMENTE_PAGA', "totalPago" = 10, "dataVencimento" = "dataVencimento" - interval '1 day' WHERE id = $1`,
        ft2.id,
      );
      const b = await tx.$executeRawUnsafe(`UPDATE "NotaCredito" SET status = 'CANCELADA', "motivoCancelamento" = 'x' WHERE id = $1`, nc2.id);
      const c = await tx.$executeRawUnsafe(`UPDATE "NotaDebito" SET status = 'LIQUIDADA' WHERE id = $1`, nd2.id);
      // Reescrever o mesmo valor não é alteração.
      const d = await tx.$executeRawUnsafe(`UPDATE "Fatura" SET total = total WHERE id = $1`, ft2.id);
      return a + b + c + d;
    });
    expect(n).toBe(4);
  });

  // ---------------------------------------------------------------------------
  // (V) Verificador
  // ---------------------------------------------------------------------------

  it('(V) tenant íntegro: FT, FR, NC e ND verificados, zero divergências', async () => {
    const r = await integ.verificarIntegridadeFiscal(TENANT);
    expect(r.divergencias).toEqual([]);
    expect(r.documentosVerificados).toBe(7);
    expect(r.semHash).toBe(0);
  });

  it('(V) total adulterado com o trigger desligado (quem tem DDL) é detectado no documento certo', async () => {
    const numeros = await ensaio(async (tx) => {
      await tx.$executeRawUnsafe(`ALTER TABLE "Fatura" DISABLE TRIGGER USER`);
      await tx.$executeRawUnsafe(`UPDATE "Fatura" SET total = total + 1 WHERE id = $1`, fr1.id);
      const r = await integ.verificarIntegridadeFiscal(TENANT, tx);
      return r.divergencias.map((d) => `${d.tipo}:${d.numero}:${d.motivo}`);
    });
    expect(numeros).toEqual([`Fatura:${fr1.numero}:HASH_DIVERGENTE`]);
  });

  it('(V) moeda (fora do trigger da Factura) e linha apagada são detectadas', async () => {
    const r1 = await ensaio(async (tx) => {
      await tx.$executeRawUnsafe(`UPDATE "Fatura" SET moeda = 'USD' WHERE id = $1`, ft2.id);
      return (await integ.verificarIntegridadeFiscal(TENANT, tx)).divergencias.map((d) => d.numero);
    });
    expect(r1).toContain(ft2.numero);

    const r2 = await ensaio(async (tx) => {
      const [l] = await tx.$queryRawUnsafe(`SELECT id FROM "LinhaNotaDebito" WHERE "notaDebitoId" = $1 LIMIT 1`, nd2.id);
      await tx.$executeRawUnsafe(`DELETE FROM "LinhaNotaDebito" WHERE id = $1`, l.id);
      return (await integ.verificarIntegridadeFiscal(TENANT, tx)).divergencias.map((d) => d.numero);
    });
    expect(r2).toEqual([nd2.numero]);
  });

  it('(V) hash apagado depois de a cadeia ter começado é HASH_EM_FALTA', async () => {
    const r = await ensaio(async (tx) => {
      await tx.$executeRawUnsafe(`UPDATE "NotaDebito" SET "hashValidacao" = NULL WHERE id = $1`, nd2.id);
      return (await integ.verificarIntegridadeFiscal(TENANT, tx)).divergencias.map((d) => `${d.numero}:${d.motivo}`);
    });
    expect(r).toEqual([`${nd2.numero}:HASH_EM_FALTA`]);
  });
});
