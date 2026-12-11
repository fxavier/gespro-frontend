/**
 * Lançamentos de teste pelos ESCRITORES REAIS (#762).
 *
 * Um teste que precisa de um lançamento no razão não o insere pelo Prisma: passa pelos mesmos
 * caminhos que a produção — `registarLancamentoContabilistico` (automático, nasce LANCADO) ou
 * `criarLancamento` + `confirmarLancamento` (manual, RASCUNHO → LANCADO). Assim o período é
 * resolvido e trancado (`FOR SHARE`, recusa `PERIODO_FECHADO`), as partidas têm de equilibrar e o
 * número sai da sequência do diário/período — nunca de um literal. Um estado que os escritores
 * recusam (período já fechado, por exemplo) obtém-se pela ordem real: lançar primeiro e fechar
 * depois. O `gate-periodo` varre `test/` e só aceita escrita directa com a marca de excepção.
 *
 * Os módulos de serviço importam-se dentro das funções: o cliente Prisma só pode nascer depois de
 * o `globalSetup` ter exposto a base efémera.
 */
import type { Lancamento } from '@prisma/client';
import type { RegistarLancamentoContabilisticoInput } from '@/server/services/financas/contabilidade.interface';

type Ctx = { tenantId: string; userId: string };

/** Lançamento automático, LANCADO, por `registarLancamentoContabilistico` (na sua própria tx). */
export async function registarLancamentoReal(
  ctx: Ctx,
  input: RegistarLancamentoContabilisticoInput,
): Promise<Lancamento> {
  const { prismaBase } = await import('@/server/db/client');
  const { runWithTenantContext } = await import('@/server/db/tenant-extension');
  const { registarLancamentoContabilistico } = await import('@/server/services/financas/contabilidade.service');
  return runWithTenantContext(ctx, () =>
    prismaBase.$transaction((tx) => registarLancamentoContabilistico(tx, input, ctx)),
  );
}

/** Lançamento manual LANCADO: `criarLancamento` (RASCUNHO) e depois `confirmarLancamento`. */
export async function lancarManualConfirmado(
  ctx: Ctx,
  input: {
    data: Date;
    diarioId: string;
    historico: string;
    partidas: Array<{ contaId: string; tipo: 'DEBITO' | 'CREDITO'; valor: number }>;
  },
): Promise<Lancamento> {
  const { runWithTenantContext } = await import('@/server/db/tenant-extension');
  const contab = await import('@/server/services/financas/contabilidade.service');
  const { CriarLancamentoSchema } = await import('@/lib/validations/contabilidade');
  const dados = CriarLancamentoSchema.parse(input);
  return runWithTenantContext(ctx, async () => {
    const rascunho = await contab.criarLancamento(dados, ctx);
    return contab.confirmarLancamento(rascunho.id, ctx);
  });
}
