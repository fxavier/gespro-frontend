/**
 * Oráculo da issue #937 — o NUIT do emitente fica congelado no documento fiscal.
 *
 * O hash de FT/FR/NC/ND (ADR-0054) inclui o NUIT do emitente. Lido de `Tenant.nuit` no acto da
 * verificação, mudar o NUIT do tenant fazia o verificador diário acusar HASH_DIVERGENTE em TODOS os
 * documentos anteriores — falso alarme que falha o cron.
 *
 * Contrato:
 *   (C) Cada documento grava `nuitEmitente` = NUIT do tenant no acto da emissão.
 *   (V) Mudar `Tenant.nuit` não produz divergências: o verificador usa o NUIT do documento; os
 *       documentos emitidos depois da mudança encadeiam com o NUIT novo e também verificam.
 *   (T) Alterar `nuitEmitente` de um documento emitido é recusado pelo trigger.
 *
 * Requer: Docker + Testcontainers. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

const DATA = new Date();
DATA.setUTCHours(10, 0, 0, 0);

class Ensaio extends Error {}

const LINHAS = [
  { descricao: 'Mercadoria A', quantidade: 2, precoUnitario: 500, taxaIva: 0.16 },
  { descricao: 'Mercadoria B', quantidade: 1, precoUnitario: 80, taxaIva: 0.16 },
];

describe.skipIf(skip)('#937 — NUIT do emitente congelado no documento — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let fat: typeof import('@/server/services/financas/faturacao.service');
  let integ: typeof import('@/server/services/financas/integridade-fiscal.service');
  let val: typeof import('@/lib/validations/faturacao');

  const sufixo = Date.now();
  const TENANT = `tenant-integ-937-${sufixo}`;
  const USER = `user-integ-937-${sufixo}`;
  const ctx = { tenantId: TENANT, userId: USER };
  let clienteId: string;
  let nuitOriginal: string;
  const noCtx = <T>(fn: () => Promise<T>) => runCtx(ctx, fn);

  function inputFatura() {
    return val.EmitirFaturaSchema.parse({
      clienteId,
      dataEmissao: DATA,
      dataVencimento: new Date(DATA.getTime() + 30 * 86_400_000),
      linhas: LINHAS,
    });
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
        { timeout: 60_000 },
      ),
    ).rejects.toBeInstanceOf(Ensaio);
    return r as T;
  }

  async function recusado(sql: string, ...params: unknown[]) {
    await expect(db.$transaction((tx: any) => tx.$executeRawUnsafe(sql, ...params))).rejects.toThrow(
      /DOCUMENTO_FISCAL_IMUTAVEL/,
    );
  }

  let ft: any;
  let fr: any;
  let nc: any;
  let nd: any;

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    fat = await import('@/server/services/financas/faturacao.service');
    integ = await import('@/server/services/financas/integridade-fiscal.service');
    val = await import('@/lib/validations/faturacao');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    nuitOriginal = await nuitUnico(db);
    await db.tenant.create({
      data: { id: TENANT, nome: 'Tenant NUIT 937', slug: `integ-937-${sufixo}`, nuit: nuitOriginal },
    });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `integ-937-${sufixo}@test.mz`, nome: 'Utilizador', keycloakSub: `kc-integ-937-${sufixo}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });
    const cliente = await db.cliente.create({
      data: {
        tenantId: TENANT,
        nome: 'Cliente NUIT 937',
        tipo: 'JURIDICA',
        nuit: '400000937',
        email: `cliente-937-${sufixo}@test.mz`,
        telefone: '840000937',
        codigo: `CLI-937-${sufixo}`,
      },
    });
    clienteId = cliente.id;

    ft = await noCtx(() => db.$transaction((tx: any) => fat.emitirDocumentoEmTx(tx, inputFatura(), ctx), { timeout: 30_000 }));
    fr = await noCtx(() =>
      db.$transaction((tx: any) => fat.emitirDocumentoEmTx(tx, inputFatura(), ctx, { tipoSerie: 'FATURA_RECIBO' }), {
        timeout: 30_000,
      }),
    );
    nc = await noCtx(() =>
      fat.emitirNotaCredito(
        val.EmitirNotaCreditoSchema.parse({ faturaOriginalId: ft.id, motivo: 'Devolução', dataEmissao: DATA, linhas: [LINHAS[1]] }),
        ctx,
      ),
    );
    nd = await noCtx(() =>
      fat.emitirNotaDebito(
        val.EmitirNotaDebitoSchema.parse({ clienteId, motivo: 'Acerto de preço', dataEmissao: DATA, linhas: [LINHAS[1]] }),
        ctx,
      ),
    );
  }, 180_000);

  it('(V) mudar o NUIT do tenant não faz o verificador acusar os documentos anteriores', async () => {
    const nuitNovo = await nuitUnico(db);
    const r = await ensaio(async (tx) => {
      await tx.tenant.update({ where: { id: TENANT }, data: { nuit: nuitNovo } });
      return integ.verificarIntegridadeFiscal(TENANT, tx);
    });
    expect(r.divergencias).toEqual([]);
    expect(r.documentosVerificados).toBe(4);
  });

  it('(V) documentos emitidos depois da mudança encadeiam com o NUIT novo e a cadeia continua a verificar', async () => {
    const nuitNovo = await nuitUnico(db);
    const { r, novo } = await ensaio(async (tx) => {
      await tx.tenant.update({ where: { id: TENANT }, data: { nuit: nuitNovo } });
      const emitido = await noCtx(() => fat.emitirDocumentoEmTx(tx, inputFatura(), ctx));
      const novo = await tx.fatura.findFirst({ where: { id: (emitido as any).id, tenantId: TENANT } });
      return { r: await integ.verificarIntegridadeFiscal(TENANT, tx), novo };
    });
    expect(novo.nuitEmitente).toBe(nuitNovo);
    expect(r.divergencias).toEqual([]);
    expect(r.documentosVerificados).toBe(5);
  });

  it('(C) cada documento congela o NUIT do emitente no acto da emissão', async () => {
    const docs = [
      await db.fatura.findFirst({ where: { id: ft.id, tenantId: TENANT } }),
      await db.fatura.findFirst({ where: { id: fr.id, tenantId: TENANT } }),
      await db.notaCredito.findFirst({ where: { id: nc.id, tenantId: TENANT } }),
      await db.notaDebito.findFirst({ where: { id: nd.id, tenantId: TENANT } }),
    ];
    for (const d of docs) expect(d.nuitEmitente, d.numero).toBe(nuitOriginal);
  });

  it('(T) alterar o NUIT congelado de FT, NC e ND por SQL é recusado', async () => {
    await recusado(`UPDATE "Fatura" SET "nuitEmitente" = '999999999' WHERE id = $1`, ft.id);
    await recusado(`UPDATE "NotaCredito" SET "nuitEmitente" = '999999999' WHERE id = $1`, nc.id);
    await recusado(`UPDATE "NotaDebito" SET "nuitEmitente" = NULL WHERE id = $1`, nd.id);
  });

  it('(V) NUIT congelado adulterado com o trigger desligado é detectado', async () => {
    const r = await ensaio(async (tx) => {
      await tx.$executeRawUnsafe(`ALTER TABLE "NotaCredito" DISABLE TRIGGER USER`);
      await tx.$executeRawUnsafe(`UPDATE "NotaCredito" SET "nuitEmitente" = '999999999' WHERE id = $1`, nc.id);
      return (await integ.verificarIntegridadeFiscal(TENANT, tx)).divergencias.map((d) => d.numero);
    });
    expect(r).toEqual([nc.numero]);
  });
});
