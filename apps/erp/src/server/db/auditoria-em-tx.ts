import 'server-only';
import type { Prisma } from '@prisma/client';
import { getRequestContext } from '@/server/observability/context';
import type { Ctx } from '@/server/services/types';

/**
 * Trilho de auditoria escrito EXPLICITAMENTE na transacção do chamador (ADR-0015 §1, #708).
 *
 * A `audit-extension` só vê escritas singulares do cliente estendido, e grava o `AuditLog` pelo
 * cliente cru — fora da transacção da mutação. Para os modelos de `AUDITORIA_EXPLICITA` (documentos
 * fiscais, caixa, payroll), escritos pelo `prismaBase`, em lote ou num `tx` que pode ser de qualquer
 * dos dois clientes, quem escreve chama este helper na MESMA tx: se a tx fizer rollback, o trilho
 * vai com ela; se o trilho falhar, a operação falha.
 *
 * O formato é o da extensão: `action` CREATE/UPDATE/DELETE, `data = { before, after }` com o estado
 * anterior e posterior. `operacao` (EMITIR, PAGAR, ANULAR…) acrescenta a intenção de negócio.
 * Sem redacção — a extensão também não a faz (ponto aberto do #708, ADR-0015 §3).
 */
export interface RegistoAuditoria {
  entidade: string;
  entidadeId: string;
  accao: 'CREATE' | 'UPDATE' | 'DELETE';
  antes?: unknown;
  depois?: unknown;
  /** Intenção de negócio, em maiúsculas (ex.: `EMITIR`, `PAGAR`, `ANULAR`). */
  operacao?: string;
}

/** `Decimal`→string, `Date`→ISO — o que o Prisma faria ao gravar o `Json`, feito aqui uma vez. */
function paraJson(valor: unknown): Prisma.InputJsonValue | null {
  if (valor === undefined || valor === null) return null;
  return JSON.parse(JSON.stringify(valor)) as Prisma.InputJsonValue;
}

export async function registarAuditoriaEmTx(
  tx: Prisma.TransactionClient,
  registos: RegistoAuditoria | readonly RegistoAuditoria[],
  ctx: Ctx,
): Promise<void> {
  const lista = Array.isArray(registos) ? registos : [registos as RegistoAuditoria];
  if (lista.length === 0) return;

  // Autor resolvido no tenant: um `userId` técnico (ex.: o `'cron'` dos automáticos) não é
  // `User` e partiria a FK — fica `null`, e o registo continua a existir.
  const autor = await tx.user.findFirst({
    where: { id: ctx.userId, tenantId: ctx.tenantId },
    select: { id: true, keycloakSub: true },
  });
  const comum = {
    tenantId: ctx.tenantId,
    userId: autor?.id ?? null,
    keycloakSub: autor?.keycloakSub ?? null,
    requestId: getRequestContext()?.requestId ?? null,
  };

  await tx.auditLog.createMany({
    data: lista.map((r) => ({
      ...comum,
      entity: r.entidade,
      entityId: r.entidadeId,
      action: r.accao,
      data: {
        before: paraJson(r.antes),
        after: paraJson(r.depois),
        ...(r.operacao ? { operacao: r.operacao } : {}),
      },
    })),
  });
}
