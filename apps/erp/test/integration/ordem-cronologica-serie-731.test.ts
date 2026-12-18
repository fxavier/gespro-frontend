/**
 * #731 — dentro de uma série, o documento fiscal n+1 nunca tem data anterior à do documento n.
 *
 * O hash encadeado (#336) segue a ordem dos números, não a das datas: sem esta regra, a factura
 * FAT/2026/000002 podia sair datada de antes da FAT/2026/000001. Com a série trancada (FOR UPDATE
 * da numeração), a emissão é recusada com DATA_ANTERIOR_AO_ULTIMO_DOCUMENTO_DA_SERIE e a
 * transacção inteira reverte — o número não se gasta.
 *
 * O dia que conta é o civil de Maputo: no mesmo dia, uma hora anterior passa (a factura manual
 * datada de hoje ao meio-dia depois de uma venda POS de hoje às 15h).
 *
 * Calendário (2026, períodos abertos):
 *   - 2026-03-10 — factura de base das NC;
 *   - 2026-05-20 — o último documento de cada série;
 *   - 2026-05-19 — o dia anterior, recusado;
 *   - 2026-05-20 00:30 de Maputo (22:30Z do dia 19) — mesmo dia civil, aceite.
 *
 * Requer: Docker em execução + @testcontainers/postgresql
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

describe.skipIf(skip)('#731 — ordem cronológica dentro da série — DB efémera (Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let fat: any;
  let val: typeof import('@/lib/validations/faturacao');

  const sufixo = Date.now();
  const TENANT = `tenant-ordem-731-${sufixo}`;
  const USER = `user-ordem-731-${sufixo}`;
  const ctx = { tenantId: TENANT, userId: USER, permissions: new Set<string>() };
  const noCtx = <T>(fn: () => Promise<T>) => runCtx(ctx, fn);

  const BASE = new Date('2026-03-10T10:00:00Z');
  const ULTIMO = new Date('2026-05-20T10:00:00Z');
  const VESPERA = new Date('2026-05-19T10:00:00Z');
  // 00:30 de 20 de Maio em Maputo (UTC+2): instante anterior ao ULTIMO, mesmo dia civil.
  const MESMO_DIA_MAIS_CEDO = new Date('2026-05-19T22:30:00Z');

  let clienteId: string;
  let faturaBaseId: string;

  async function capturarErro(fn: () => Promise<unknown>): Promise<any> {
    try {
      await fn();
    } catch (e) {
      return e;
    }
    return undefined;
  }

  const linha = { descricao: 'Serviço', quantidade: 1, precoUnitario: 100, taxaIva: 0.16 };

  const emitirFatura = (data: Date) =>
    noCtx(() =>
      fat.emitirFatura(
        val.EmitirFaturaSchema.parse({ clienteId, dataEmissao: data, dataVencimento: ULTIMO > data ? ULTIMO : data, linhas: [linha] }),
        ctx,
      ),
    ) as Promise<any>;

  const emitirNC = (data: Date) =>
    noCtx(() =>
      fat.emitirNotaCredito(
        val.EmitirNotaCreditoSchema.parse({
          faturaOriginalId: faturaBaseId,
          motivo: 'Desconto',
          dataEmissao: data,
          linhas: [{ ...linha, precoUnitario: 1 }],
        }),
        ctx,
      ),
    ) as Promise<any>;

  const emitirND = (data: Date) =>
    noCtx(() =>
      fat.emitirNotaDebito(
        val.EmitirNotaDebitoSchema.parse({ clienteId, motivo: 'Acerto de preço', dataEmissao: data, linhas: [linha] }),
        ctx,
      ),
    ) as Promise<any>;

  const emissoes = { factura: emitirFatura, 'nota de crédito': emitirNC, 'nota de débito': emitirND } as const;
  const tipos = Object.keys(emissoes) as Array<keyof typeof emissoes>;

  const contagens = async () => ({
    faturas: await db.fatura.count({ where: { tenantId: TENANT } }),
    ncs: await db.notaCredito.count({ where: { tenantId: TENANT } }),
    nds: await db.notaDebito.count({ where: { tenantId: TENANT } }),
    lancamentos: await db.lancamento.count({ where: { tenantId: TENANT } }),
    series: Object.fromEntries(
      (await db.serieDocumento.findMany({ where: { tenantId: TENANT }, select: { tipo: true, ano: true, proximoNumero: true } })).map(
        (s: any) => [`${s.tipo}-${s.ano}`, s.proximoNumero],
      ),
    ),
  });

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    fat = await import('@/server/services/financas/faturacao.service');
    val = await import('@/lib/validations/faturacao');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant Ordem 731', slug: `ordem-731-${sufixo}`, nuit: await nuitUnico(db) } });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `ordem-731-${sufixo}@test.mz`, nome: 'Facturador', keycloakSub: `kc-${USER}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    clienteId = (
      await db.cliente.create({
        data: {
          tenantId: TENANT, nome: 'Cliente 731', tipo: 'JURIDICA', nuit: '400000731',
          email: `cliente-731-${sufixo}@test.mz`, telefone: '840000731', codigo: `CLI-731-${sufixo}`,
        },
      })
    ).id;

    faturaBaseId = (await emitirFatura(BASE)).id;
    // O último documento de cada série, todos no mesmo dia.
    for (const t of tipos) await emissoes[t](ULTIMO);
  }, 180_000);

  it.each(tipos)(
    '%s com data anterior à do último documento da série ⇒ DATA_ANTERIOR_AO_ULTIMO_DOCUMENTO_DA_SERIE, sem número gasto nem nada escrito',
    async (tipo) => {
      const antes = await contagens();
      const erro = await capturarErro(() => emissoes[tipo](VESPERA));
      expect(erro?.code, `veio: ${erro?.code ?? 'nada'} ${erro?.message ?? ''}`).toBe('DATA_ANTERIOR_AO_ULTIMO_DOCUMENTO_DA_SERIE');
      // A mensagem diz as duas datas, em dia civil de Maputo.
      expect(erro?.message).toContain('19/05/2026');
      expect(erro?.message).toContain('20/05/2026');
      expect(await contagens()).toEqual(antes);
    },
  );

  it.each(tipos)('%s no mesmo dia civil (Maputo), a uma hora anterior, é aceite', async (tipo) => {
    const doc = await emissoes[tipo](MESMO_DIA_MAIS_CEDO);
    expect(doc.numero).toBeTruthy();
  });

  it('a ordem é por série: a Factura-Recibo (outra série) ainda pode sair com a data da véspera', async () => {
    const fr: any = await noCtx(() =>
      db.$transaction(
        (tx: any) =>
          fat.emitirDocumentoEmTx(
            tx,
            val.EmitirFaturaSchema.parse({ clienteId, dataEmissao: VESPERA, dataVencimento: VESPERA, linhas: [linha] }),
            ctx,
            { tipoSerie: 'FATURA_RECIBO' },
          ),
        { timeout: 30_000 },
      ),
    );
    expect(fr.numero).toBeTruthy();
  });

  it('data posterior à do último documento continua a passar', async () => {
    const f = await emitirFatura(new Date('2026-05-21T10:00:00Z'));
    expect(f.numero).toBeTruthy();
  });
});
