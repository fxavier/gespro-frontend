/**
 * Oráculo da issue #941 — o verificador de integridade fiscal (#571) lê por lotes.
 *
 * Antes lia todas as FT/NC/ND do tenant num só `findMany` com `include` das linhas: o Prisma passava
 * os ids de TODOS os documentos como parâmetros do `IN` das linhas e, acima do limite do Postgres
 * (32 767 parâmetros), rebentava com `P2029` — o cron diário falhava sem verificar nada (perf-001).
 *
 * Contrato:
 *   (L) num tenant com mais documentos do que o limite de parâmetros, o verificador termina e conta-os;
 *   (B) nenhuma leitura de documentos traz mais do que o lote (memória limitada por tenant);
 *   (C) a cadeia atravessa a fronteira entre lotes: com lote 2, um tenant íntegro não tem divergências
 *       e um documento adulterado a meio é apontado — o mesmo relatório que sem lotes.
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

const DATA = new Date();
DATA.setUTCHours(10, 0, 0, 0);
const LINHAS = [
  { descricao: 'Mercadoria A', quantidade: 2, precoUnitario: 500, taxaIva: 0.16 },
  { descricao: 'Mercadoria B', quantidade: 1, precoUnitario: 80, taxaIva: 0.16 },
];
/** Acima do limite de parâmetros do Postgres (32 767). */
const VOLUME = 33_000;

describe.skipIf(skip)('#941 — verificador de integridade fiscal por lotes — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let fat: typeof import('@/server/services/financas/faturacao.service');
  let integ: typeof import('@/server/services/financas/integridade-fiscal.service');
  let val: typeof import('@/lib/validations/faturacao');
  const sufixo = Date.now();

  async function criarTenant(nome: string) {
    const TENANT = `tenant-lotes-941-${nome}-${sufixo}`;
    const USER = `user-lotes-941-${nome}-${sufixo}`;
    await db.tenant.create({
      data: { id: TENANT, nome: `Tenant Lotes 941 ${nome}`, slug: `lotes-941-${nome}-${sufixo}`, nuit: await nuitUnico(db) },
    });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `lotes-941-${nome}-${sufixo}@test.mz`, nome: 'U', keycloakSub: `kc-lotes-941-${nome}-${sufixo}` },
    });
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });
    const cliente = await db.cliente.create({
      data: {
        tenantId: TENANT, nome: 'Cliente 941', tipo: 'JURIDICA', nuit: '400000941',
        email: `cliente-941-${nome}-${sufixo}@test.mz`, telefone: '840000941', codigo: `CLI-941-${nome}-${sufixo}`,
      },
    });
    return { ctx: { tenantId: TENANT, userId: USER }, clienteId: cliente.id as string };
  }

  /** O `db` com as leituras de documentos espiadas: regista o maior número de documentos de uma leitura. */
  function espiado(alvo: any) {
    const espia = { maior: 0 };
    const embrulhar = (modelo: any) => ({
      findMany: async (args: any) => {
        const r = await modelo.findMany(args);
        espia.maior = Math.max(espia.maior, r.length);
        return r;
      },
    });
    const embrulhados: Record<string, unknown> = {
      fatura: embrulhar(alvo.fatura),
      notaCredito: embrulhar(alvo.notaCredito),
      notaDebito: embrulhar(alvo.notaDebito),
    };
    const proxy = new Proxy(alvo, {
      get(t, p) {
        if (typeof p === 'string' && p in embrulhados) return embrulhados[p];
        const v = t[p];
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    return { proxy, espia };
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    fat = await import('@/server/services/financas/faturacao.service');
    integ = await import('@/server/services/financas/integridade-fiscal.service');
    val = await import('@/lib/validations/faturacao');
  }, 60_000);

  it('(L) tenant com mais facturas do que o limite de parâmetros: verifica tudo, sem P2029', async () => {
    const { ctx, clienteId } = await criarTenant('volume');
    // Facturas anteriores ao hash (#336), inseridas por SQL como um tenant antigo de volume.
    await db.$executeRawUnsafe(
      `INSERT INTO "Fatura" (id, "tenantId", "serieDocumentoId", numero, "clienteId", subtotal, "baseIva", "ivaTotal", total,
                             status, "dataEmissao", "dataVencimento", "emitidoPorId", "updatedAt")
       SELECT 'ft941-' || g || '-' || $4, $1, s.id, 'VOL/' || g, $2, 100, 100, 16, 116,
              'EMITIDA', $5, $5, $3, now()
         FROM generate_series(1, ${VOLUME}) g
        CROSS JOIN (SELECT id FROM "SerieDocumento"
                     WHERE "tenantId" = $1 AND tipo = 'FATURA' AND ativo = true ORDER BY id LIMIT 1) s`,
      ctx.tenantId,
      clienteId,
      ctx.userId,
      sufixo,
      new Date(DATA.getTime() - 86_400_000),
    );
    // E, depois delas, uma factura já com hash: a cadeia começa aí e tem de bater.
    await runCtx(ctx, () =>
      fat.emitirFatura(
        val.EmitirFaturaSchema.parse({
          clienteId, dataEmissao: DATA, dataVencimento: new Date(DATA.getTime() + 30 * 86_400_000), linhas: LINHAS,
        }),
        ctx,
      ),
    );

    const r = await integ.verificarIntegridadeFiscal(ctx.tenantId);
    expect(r.semHash).toBe(VOLUME);
    expect(r.documentosVerificados).toBe(1);
    expect(r.divergencias).toEqual([]);
  }, 300_000);

  describe('cadeia entre lotes', () => {
    let ctx: { tenantId: string; userId: string };
    const fts: any[] = [];
    const ncs: any[] = [];

    beforeAll(async () => {
      let clienteId: string;
      ({ ctx, clienteId } = await criarTenant('cadeia'));
      for (let i = 0; i < 5; i++) {
        fts.push(
          await runCtx(ctx, () =>
            fat.emitirFatura(
              val.EmitirFaturaSchema.parse({
                clienteId, dataEmissao: DATA, dataVencimento: new Date(DATA.getTime() + 30 * 86_400_000),
                linhas: [{ ...LINHAS[0], quantidade: 10 }, LINHAS[1]],
              }),
              ctx,
            ),
          ),
        );
      }
      for (let i = 0; i < 3; i++) {
        ncs.push(
          await runCtx(ctx, () =>
            fat.emitirNotaCredito(
              val.EmitirNotaCreditoSchema.parse({
                faturaOriginalId: fts[0].id, motivo: 'Devolução', dataEmissao: DATA, linhas: [LINHAS[0]],
              }),
              ctx,
            ),
          ),
        );
      }
    }, 180_000);

    it('(B)(C) íntegro com lote 2: nenhuma leitura passa do lote e não há divergências', async () => {
      const { proxy, espia } = espiado(db);
      const r = await integ.verificarIntegridadeFiscal(ctx.tenantId, proxy, { tamanhoLote: 2 });
      expect(r).toEqual({ documentosVerificados: 8, semHash: 0, divergencias: [] });
      expect(espia.maior).toBeGreaterThan(0);
      expect(espia.maior).toBeLessThanOrEqual(2);
    });

    it('(C) adulterar a 4.ª FT e a 3.ª NC (noutro lote) aponta-as — o mesmo relatório que sem lotes', async () => {
      const relatorios = await db
        .$transaction(
          async (tx: any) => {
            await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
            await tx.$executeRawUnsafe(`UPDATE "Fatura" SET total = total + 1 WHERE id = $1`, fts[3].id);
            await tx.$executeRawUnsafe(`UPDATE "NotaCredito" SET "hashValidacao" = repeat('0', 64) WHERE id = $1`, ncs[2].id);
            await tx.$executeRawUnsafe('SET LOCAL session_replication_role = origin');
            const emLotes = await integ.verificarIntegridadeFiscal(ctx.tenantId, tx, { tamanhoLote: 2 });
            const deUmaVez = await integ.verificarIntegridadeFiscal(ctx.tenantId, tx, { tamanhoLote: 1000 });
            throw Object.assign(new Ensaio(), { emLotes, deUmaVez });
          },
          { timeout: 30_000 },
        )
        .catch((e: any) => {
          if (!(e instanceof Ensaio)) throw e;
          return e as any;
        });
      expect(relatorios.emLotes.divergencias.map((d: any) => `${d.tipo}:${d.numero}`)).toEqual([
        `Fatura:${fts[3].numero}`,
        `NotaCredito:${ncs[2].numero}`,
      ]);
      expect(relatorios.emLotes).toEqual(relatorios.deUmaVez);
    });
  });
});
