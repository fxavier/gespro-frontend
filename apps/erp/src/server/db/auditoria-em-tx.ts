import 'server-only';
import type { Prisma } from '@prisma/client';
import { getRequestContext } from '@/server/observability/context';
import { redactObject } from '@/server/observability/logger';
import type { Ctx } from '@/server/services/types';

/**
 * Trilho de auditoria escrito EXPLICITAMENTE na transacção do chamador (ADR-0015 §1, #708).
 *
 * A `audit-extension` só vê escritas singulares do cliente estendido. Para os modelos de
 * `AUDITORIA_EXPLICITA` (documentos fiscais, caixa, payroll), escritos pelo `prismaBase`, em lote ou num `tx` que pode ser de qualquer
 * dos dois clientes, quem escreve chama este helper na MESMA tx: se a tx fizer rollback, o trilho
 * vai com ela; se o trilho falhar, a operação falha.
 *
 * O formato é o da extensão: `action` CREATE/UPDATE/DELETE, `data = { before, after }` com o estado
 * anterior e posterior. `operacao` (EMITIR, PAGAR, ANULAR…) acrescenta a intenção de negócio.
 * O `before`/`after` passa pela redacção do logger (`redigirParaAuditoria`, ADR-0015 §3) — o mesmo
 * ponto que a extensão usa.
 */
export interface RegistoAuditoria {
  entidade: string;
  entidadeId: string | null;
  accao: 'CREATE' | 'UPDATE' | 'DELETE';
  antes?: unknown;
  depois?: unknown;
  /** Intenção de negócio, em maiúsculas (ex.: `EMITIR`, `PAGAR`, `ANULAR`). */
  operacao?: string;
}

/**
 * O NUIT do Tenant e da ConfiguracaoFiscal é o do EMITENTE — identificação fiscal da empresa, não
 * dado pessoal, e o que o trilho do #177 tem de provar. Nestas entidades a chave `nuit` não se redige.
 */
const PRESERVAR_POR_ENTIDADE: Readonly<Record<string, ReadonlySet<string>>> = {
  Tenant: new Set(['nuit']),
  ConfiguracaoFiscal: new Set(['nuit']),
};

/**
 * Chaves redigidas SÓ nesta entidade (#834, ADR-0054 §1). `nome`, `email` e `telefone` são dados de
 * negócio num cliente ou fornecedor, e não podem entrar na lista global do logger. Na ficha do
 * colaborador são dados pessoais: o `AuditLog` é append-only, e o que lá ficasse em claro
 * sobreviveria a qualquer anonimização. O trilho guarda o `codigo` e o id, que bastam para saber
 * de quem é o acto.
 */
const REDIGIR_POR_ENTIDADE: Readonly<Record<string, ReadonlySet<string>>> = {
  Colaborador: new Set([
    'nome', 'dataNascimento', 'naturalidadeDistrito',
    'email', 'telefone', 'telefoneAlternativo',
    'enderecoRua', 'enderecoNumero', 'enderecoBairro', 'enderecoCidade', 'enderecoProvincia',
    'enderecoCodigoPostal',
    'emergenciaNome', 'emergenciaParentesco', 'emergenciaTelefone',
    'fotoUrl', 'observacoes',
  ]),
};

/**
 * Ponto ÚNICO de redacção do trilho (ADR-0015 §3), partilhado pela `audit-extension` e por
 * `registarAuditoriaEmTx`: normaliza para JSON (`Decimal`→string, `Date`→ISO, o que o Prisma faria
 * ao gravar o `Json`) e redige com o redactor do logger. `undefined`/`null` passam como estão.
 */
export function redigirParaAuditoria(entidade: string, valor: unknown): Prisma.InputJsonValue | null | undefined {
  if (valor === undefined) return undefined;
  if (valor === null) return null;
  const json = JSON.parse(JSON.stringify(valor)) as unknown;
  const redigido = redactObject(json, 0, PRESERVAR_POR_ENTIDADE[entidade]);
  const extra = REDIGIR_POR_ENTIDADE[entidade];
  if (!extra || redigido === null || typeof redigido !== 'object' || Array.isArray(redigido)) {
    return redigido as Prisma.InputJsonValue;
  }
  const saida: Record<string, unknown> = { ...(redigido as Record<string, unknown>) };
  for (const chave of Object.keys(saida)) if (extra.has(chave)) saida[chave] = '[REDACTED]';
  return saida as Prisma.InputJsonValue;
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
  await gravarTrilhoEmTx(tx, lista, ctx.tenantId, autor);
}

/** Autor do acto, já resolvido no tenant; `null` sem sessão (cron, seed, `userId` técnico). */
export type AutorAuditoria = { id: string; keycloakSub: string } | null;

/** Única escrita de `AuditLog` fora dos dois serviços do exercício: helper e `audit-extension`. */
export async function gravarTrilhoEmTx(
  tx: Pick<Prisma.TransactionClient, 'auditLog'>,
  lista: readonly RegistoAuditoria[],
  tenantId: string,
  autor: AutorAuditoria,
): Promise<void> {
  const comum = {
    tenantId,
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
        before: redigirParaAuditoria(r.entidade, r.antes) ?? null,
        after: redigirParaAuditoria(r.entidade, r.depois) ?? null,
        ...(r.operacao ? { operacao: r.operacao } : {}),
      },
    })),
  });
}
