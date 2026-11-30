import 'server-only';
import { Prisma, type PrismaClient } from '@prisma/client';
import { getTenantContext } from './tenant-extension';

// Prisma.InputJsonValue é exportado pelo cliente gerado.
type JsonSafe = Prisma.InputJsonValue;

// ---------------------------------------------------------------------------
// Modelos que são auditados. Domínios acrescentam os seus após merge.
// ---------------------------------------------------------------------------
export const AUDIT_MODELS = new Set<string>([
  'User', 'Role', 'Permission', 'UserRole', 'RolePermission',
  // ADR-0038 (RF §18). Só `create`/`update`/`delete` de UMA linha são interceptados:
  // as escritas em lote (`createMany`/`updateMany`) do motor e da importação não
  // passam aqui — o trilho delas é a própria CorrespondenciaBancaria, append-only.
  'CorrespondenciaBancaria', 'PeriodoReconciliacao', 'ImportacaoExtracto',
  'MovimentoBancario', 'MovimentoContabilistico', 'RegraSugestaoLancamento',
  // ADR-0039 §1 — mudar a conta de uma natureza muda onde as ND seguintes creditam.
  'ContaNaturezaNotaDebito',
  // ADR-0041 §4 — mudar a conta de um meio muda onde as vendas POS seguintes debitam.
  'ContaMeioPagamentoPOS',
  // ADR-0037 E1 (nó `config` do grafo dfc) — a classificação da DFC e as suas
  // versões/validações. As escritas do serviço são singulares de propósito.
  'RubricaFluxoCaixa', 'MapeamentoContaFluxo', 'VersaoMapeamentoFluxo',
  // #149 — criar, editar, (des)activar e eliminar séries muda a numeração fiscal.
  'SerieDocumento',
  // #148 — cancelar/liquidar NC e cancelar proforma/cotação são escritas singulares.
  'NotaCredito', 'Proforma', 'CotacaoComercial',
  // #137 — editar e anular um rascunho escrevem pelo cliente estendido, uma linha
  // de cada vez. Criar e os automáticos continuam pelo `prismaBase` (dívida, D5).
  'Lancamento', 'PartidaLancamento',
  // ADR-0035 §8 — encerrar, reabrir e encerrar em definitivo o exercício ficam no
  // trilho, na mesma transacção (ver CRITICAL_ENTITIES). Hoje os três modelos são
  // escritos pelo `prismaBase`, que esta extensão não vê: o trilho deles é escrito
  // explicitamente por `encerramento-exercicio.service.ts` (#366). A presença aqui
  // fica para qualquer escrita futura pelo cliente estendido. A aplicação do resultado
  // (#364) idem, pelo `aplicacao-resultado.service.ts`.
  'ExercicioContabil', 'EncerramentoExercicio', 'ReaberturaExercicio', 'AplicacaoResultado',
  // #177 — nome, NUIT, morada e regime de IVA saem no emitente do PDF fiscal. Hoje só o
  // `actualizarDadosEmpresa` escreve estes dois pelo cliente estendido; o resto é `prismaBase`.
  'Tenant', 'ConfiguracaoFiscal',
  // #465 — (des)activar uma conta bancária tira-a dos pagamentos, do POS e da reconciliação.
  'ContaBancaria',
  // #142 — (des)activar uma conta do plano tira-a ou devolve-a aos lançamentos.
  'ContaPGC',
  // Spec 26 / ADR-0051 §5 — ligar/desligar um módulo muda o conjunto de permissões do tenant.
  'ModuloTenant',
]);

/**
 * Entidades críticas: auditoria escrita na MESMA transacção da mutação.
 * Resto é assíncrono (fire-and-forget com log de erro).
 */
export const CRITICAL_ENTITIES = new Set<string>([
  // Serão adicionados na Wave 2: 'LancamentoContabil', 'Fatura', 'MovimentoCaixa'
  'User', 'Role',
  'CorrespondenciaBancaria', 'PeriodoReconciliacao',
  // ADR-0035 §8 — o encerramento e a reabertura do exercício; §5 — a aplicação do resultado.
  'ExercicioContabil', 'EncerramentoExercicio', 'ReaberturaExercicio', 'AplicacaoResultado',
  // NÃO entram 'Tenant'/'ConfiguracaoFiscal' (#177): o AuditLog tem FK para o Tenant e é
  // escrito fora da tx; esperar por ele com a linha do Tenant trancada pela mesma tx é um
  // bloqueio até ao timeout. Ficam assíncronos e escrevem depois do commit.
]);

// ---------------------------------------------------------------------------
// Utilitário: converte PascalCase (model name) → camelCase (delegate key).
// ---------------------------------------------------------------------------
function toCamelCase(model: string): string {
  return model.charAt(0).toLowerCase() + model.slice(1);
}

// ---------------------------------------------------------------------------
// Factory — recebe o cliente base para escrever AuditLog sem circular dep.
// ---------------------------------------------------------------------------
export function createAuditExtension(base: PrismaClient) {
  return Prisma.defineExtension({
    name: 'audit',
    query: {
      $allModels: {
        // ------------------------------------------------------------------
        // CREATE — regista o novo registo.
        // ------------------------------------------------------------------
        async create({ model, args, query }) {
          const result = await query(args);
          if (!model || !AUDIT_MODELS.has(model)) return result;
          const ctx = getTenantContext();
          if (!ctx) return result;

          const write = base.auditLog.create({
            data: {
              tenantId: ctx.tenantId,
              userId: ctx.userId,
              entity: model,
              entityId: (result as { id?: string }).id,
              action: 'CREATE',
              data: { after: result as JsonSafe },
            },
          });

          if (CRITICAL_ENTITIES.has(model)) {
            await write;
          } else {
            write.catch((e) => console.error('[audit-extension] create log failed', e));
          }

          return result;
        },

        // ------------------------------------------------------------------
        // UPDATE — captura antes/depois.
        // ------------------------------------------------------------------
        async update({ model, args, query }) {
          if (!model || !AUDIT_MODELS.has(model)) return query(args);
          const ctx = getTenantContext();

          // Busca estado anterior via modelo dinâmico (base sem extensão).
          let before: unknown = undefined;
          try {
            const delegate = (base as unknown as Record<string, { findFirst: (a: unknown) => Promise<unknown> }>)[toCamelCase(model)];
            if (delegate && args.where) {
              before = await delegate.findFirst({ where: args.where });
            }
          } catch { /* silencioso — auditoria não bloqueia mutação */ }

          const result = await query(args);
          if (!ctx) return result;

          const write = base.auditLog.create({
            data: {
              tenantId: ctx.tenantId,
              userId: ctx.userId,
              entity: model,
              entityId: (result as { id?: string }).id,
              action: 'UPDATE',
              data: { before: before as JsonSafe, after: result as JsonSafe },
            },
          });

          if (CRITICAL_ENTITIES.has(model)) {
            await write;
          } else {
            write.catch((e) => console.error('[audit-extension] update log failed', e));
          }

          return result;
        },

        // ------------------------------------------------------------------
        // DELETE — captura o registo antes de apagar.
        // ------------------------------------------------------------------
        async delete({ model, args, query }) {
          if (!model || !AUDIT_MODELS.has(model)) return query(args);
          const ctx = getTenantContext();

          let before: unknown = undefined;
          try {
            const delegate = (base as unknown as Record<string, { findFirst: (a: unknown) => Promise<unknown> }>)[toCamelCase(model)];
            if (delegate && args.where) {
              before = await delegate.findFirst({ where: args.where });
            }
          } catch { /* silencioso */ }

          const result = await query(args);
          if (!ctx) return result;

          const entityId = (before as { id?: string })?.id ?? (result as { id?: string })?.id;

          const write = base.auditLog.create({
            data: {
              tenantId: ctx.tenantId,
              userId: ctx.userId,
              entity: model,
              entityId,
              action: 'DELETE',
              data: { before: before as JsonSafe, after: null },
            },
          });

          if (CRITICAL_ENTITIES.has(model)) {
            await write;
          } else {
            write.catch((e) => console.error('[audit-extension] delete log failed', e));
          }

          return result;
        },
      },
    },
  });
}
