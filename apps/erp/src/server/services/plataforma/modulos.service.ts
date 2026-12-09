/**
 * Spec 26 / ADR-0051 §2–§6 — serviço de módulos por tenant.
 * Escritor das transições de ligação (ligar/desligar) e da marcação de primeiro uso.
 */
import 'server-only';
import {
  MODULOS,
  estadoModulos,
  type CodigoModulo,
  type EstadoModulo,
} from '@/lib/modulos';
import { BusinessRuleError } from '@/lib/errors';
import { prisma, prismaBase } from '@/server/db/client';
import type { Ctx, TxClient } from '@/server/services/types';
import { lerEntradasEstado } from '@/server/modulos/estado';

// ── helpers internos ──────────────────────────────────────────────────────────

/** Dependentes transitivos de `m` no catálogo que têm estado ACTIVO, ordenados. */
function dependentesTransitivos(m: CodigoModulo): CodigoModulo[] {
  const r = new Set<CodigoModulo>();
  const visitar = (x: CodigoModulo) => {
    for (const d of Object.keys(MODULOS) as CodigoModulo[]) {
      if (MODULOS[d].dependeDe.includes(x) && !r.has(d)) {
        r.add(d);
        visitar(d);
      }
    }
  };
  visitar(m);
  return [...r].sort();
}

/**
 * Fecho não-Núcleo das dependências de `m` (inclui `m`).
 * Usado por `marcarModuloUsado` para o invariante I9.
 */
function fechoNaoNucleo(codigo: CodigoModulo): Set<CodigoModulo> {
  const r = new Set<CodigoModulo>();
  const visitar = (m: CodigoModulo) => {
    if (r.has(m) || MODULOS[m].nucleo) return;
    r.add(m);
    for (const d of MODULOS[m].dependeDe) visitar(d as CodigoModulo);
  };
  visitar(codigo);
  return r;
}

// ── pré-condições de desligar ─────────────────────────────────────────────────

/**
 * Funções de pré-condição: cada uma recebe `(tx, tenantId)` e devolve o código de erro
 * se a condição não for satisfeita, ou `null` se puder desligar.
 * Executadas dentro da mesma `prisma.$transaction` que faz a escrita.
 */
export const PRE_CONDICOES_DESLIGAR: Partial<Record<CodigoModulo, (tx: TxClient, tenantId: string) => Promise<string | null>>> = {
  CAIXA: async (tx, tenantId) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "SessaoCaixa"
      WHERE "tenantId" = ${tenantId} AND status = 'ABERTA'
      LIMIT 1
    `;
    return rows.length > 0 ? 'SESSAO_CAIXA_ABERTA' : null;
  },

  TESOURARIA: async (tx, tenantId) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "PeriodoReconciliacao"
      WHERE "tenantId" = ${tenantId} AND estado IN ('ABERTO', 'EM_RECONCILIACAO')
      LIMIT 1
    `;
    return rows.length > 0 ? 'RECONCILIACAO_EM_ANDAMENTO' : null;
  },

  VENDAS_POS: async (tx, tenantId) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "ReservaStock"
      WHERE "tenantId" = ${tenantId}
        AND status = 'ATIVA'
        AND "documentoReferenciaTipo" = 'Venda'
      LIMIT 1
    `;
    return rows.length > 0 ? 'RESERVAS_STOCK_ACTIVAS' : null;
  },

  PRODUCAO: async (tx, tenantId) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "ReservaStock"
      WHERE "tenantId" = ${tenantId}
        AND status = 'ATIVA'
        AND "documentoReferenciaTipo" = 'OrdemProducao'
      LIMIT 1
    `;
    return rows.length > 0 ? 'RESERVAS_STOCK_ACTIVAS' : null;
  },
};

// ── funções públicas ──────────────────────────────────────────────────────────

/** Os 15 módulos com nome, dependeDe e estado efectivo para o tenant do ctx. */
export async function listarModulosDoTenant(
  ctx: Ctx,
): Promise<{ codigo: CodigoModulo; nome: string; dependeDe: readonly CodigoModulo[]; estado: EstadoModulo }[]> {
  const entradas = await lerEntradasEstado(ctx.tenantId);
  const estados = estadoModulos(entradas);
  return (Object.keys(MODULOS) as CodigoModulo[]).map((c) => ({
    codigo: c,
    nome: MODULOS[c].nome,
    dependeDe: MODULOS[c].dependeDe,
    estado: estados[c],
  }));
}

/**
 * Desliga o módulo no tenant.
 * Erros: MODULO_DESCONHECIDO · MODULO_NUCLEO · MODULO_COM_DEPENDENTES · pré-condição.
 * Idempotente: já DESLIGADO (ligado=false na BD) → sem erro, sem AuditLog.
 */
export async function desligarModulo(ctx: Ctx, codigo: CodigoModulo, _motivo?: string): Promise<void> {
  if (!Object.hasOwn(MODULOS, codigo)) {
    throw new BusinessRuleError('MODULO_DESCONHECIDO', `Módulo '${codigo}' não existe no catálogo.`);
  }
  if (MODULOS[codigo].nucleo) {
    throw new BusinessRuleError('MODULO_NUCLEO', 'O módulo Núcleo não pode ser desligado.');
  }

  await prisma.$transaction(async (rawTx) => {
    const tx = rawTx as unknown as TxClient;

    // Lock de concorrência: serializa desligar/ligar do mesmo tenant.
    // Mesmo padrão de compras.service.ts:369-370.
    //
    // Invariante de ordem de trancas (ADR-0051 §5):
    //   Encomenda/OrdemProducao → advisory modulos (partilhada) → SaldoStock
    //
    // Esta tx exclusiva só faz SELECT simples e escreve em ModuloTenant e no trilho (#749) — nunca
    // espera por linhas de negócio; é isso que torna seguro tomar a partilhada
    // (trancarModulosPartilhado) a meio de uma tx que já trancou
    // Encomenda/OrdemProducao (reservarStock).
    const lockKey = 'modulos:' + ctx.tenantId;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}::text))`;

    // Estado actual dentro da tx (leitura consistente após lock).
    const entradas = await lerEntradasEstado(ctx.tenantId, tx);
    const estadoAtual = estadoModulos(entradas);

    // MODULO_COM_DEPENDENTES verificado ANTES das pré-condições (decisão do orquestrador).
    const dependentesActivos = dependentesTransitivos(codigo).filter((d) => estadoAtual[d] === 'ACTIVO');
    if (dependentesActivos.length > 0) {
      throw new BusinessRuleError(
        'MODULO_COM_DEPENDENTES',
        `Dependentes activos impedem desligar ${codigo}: ${dependentesActivos.join(', ')}.`,
        { dependentes: dependentesActivos },
      );
    }

    // Pré-condição (indexada pelo CÓDIGO DO MÓDULO, não pelo código de erro).
    const fnPre = PRE_CONDICOES_DESLIGAR[codigo];
    if (fnPre) {
      const code = await fnPre(tx, ctx.tenantId);
      if (code) throw new BusinessRuleError(code, `Pré-condição para desligar ${codigo}.`);
    }

    // Idempotência: linha já desligada → sem escrita, sem AuditLog.
    const linhaExistente = await tx.moduloTenant.findUnique({
      where: { tenantId_modulo: { tenantId: ctx.tenantId, modulo: codigo } },
      select: { ligado: true },
    });

    if (linhaExistente?.ligado === false) return;

    if (linhaExistente) {
      await tx.moduloTenant.update({
        where: { tenantId_modulo: { tenantId: ctx.tenantId, modulo: codigo } },
        data: { ligado: false, alteradoPorUserId: ctx.userId },
      });
    } else {
      await tx.moduloTenant.create({
        data: {
          tenantId: ctx.tenantId,
          modulo: codigo,
          ligado: false,
          alteradoPorUserId: ctx.userId,
        },
      });
    }
  });
}

/**
 * Liga o módulo no tenant.
 * Erros: MODULO_DESCONHECIDO · MODULO_SEM_DIREITO · MODULO_DEPENDENCIA_INACTIVA.
 * Idempotente: já ACTIVO (incluindo NUCLEO) → sem erro, sem AuditLog.
 */
export async function ligarModulo(ctx: Ctx, codigo: CodigoModulo, _motivo?: string): Promise<void> {
  if (!Object.hasOwn(MODULOS, codigo)) {
    throw new BusinessRuleError('MODULO_DESCONHECIDO', `Módulo '${codigo}' não existe no catálogo.`);
  }

  await prisma.$transaction(async (rawTx) => {
    const tx = rawTx as unknown as TxClient;

    // Lock de concorrência: mesma chave que desligarModulo — serializa ambas as direcções.
    // Invariante de ordem: ver desligarModulo acima.
    const lockKey = 'modulos:' + ctx.tenantId;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}::text))`;

    const entradas = await lerEntradasEstado(ctx.tenantId, tx);
    const estadoAtual = estadoModulos(entradas);

    // Idempotente: já ACTIVO (ou NUCLEO que é sempre ACTIVO) → sem efeito.
    if (estadoAtual[codigo] === 'ACTIVO') return;

    // Verificar direito.
    if (!entradas.direito.has(codigo)) {
      throw new BusinessRuleError('MODULO_SEM_DIREITO', `Sem direito ao módulo '${codigo}' no plano actual.`);
    }

    // Verificar que todas as dependências estão ACTIVO.
    const depsInactivas = (MODULOS[codigo].dependeDe as readonly CodigoModulo[])
      .filter((d) => estadoAtual[d] !== 'ACTIVO')
      .sort();
    if (depsInactivas.length > 0) {
      throw new BusinessRuleError(
        'MODULO_DEPENDENCIA_INACTIVA',
        `Dependências inactivas impedem ligar ${codigo}: ${depsInactivas.join(', ')}.`,
        { dependencias: depsInactivas },
      );
    }

    // Sem linha ou já ligado (mudança concorrente) → sem efeito.
    const linhaExistente = await tx.moduloTenant.findUnique({
      where: { tenantId_modulo: { tenantId: ctx.tenantId, modulo: codigo } },
      select: { ligado: true },
    });

    if (!linhaExistente || linhaExistente.ligado) return;

    await tx.moduloTenant.update({
      where: { tenantId_modulo: { tenantId: ctx.tenantId, modulo: codigo } },
      data: { ligado: true, alteradoPorUserId: ctx.userId },
    });
  });
}

/**
 * Marca o primeiro uso do módulo e do fecho das suas dependências não-Núcleo (I9).
 * Idempotente: `primeiraActivacaoEm` já preenchida → não muda. `ligado` nunca é alterado.
 * Não auditado (escrita cru via `prismaBase.$executeRaw`).
 * Atómico: single INSERT…SELECT…FROM unnest(…) — se qualquer linha falhar, nenhuma fica gravada.
 */
export async function marcarModuloUsado(tenantId: string, codigo: CodigoModulo): Promise<void> {
  if (!Object.hasOwn(MODULOS, codigo)) return;
  const fecho = fechoNaoNucleo(codigo);
  if (fecho.size === 0) return;
  const modulos = [...fecho];
  const now = new Date();
  // gen_random_uuid() gera UUIDs v4 no Postgres — formato misto (cuid padrão Prisma,
  // uuid em seeds manuais e contas PGC); precedente: prisma/seed/data/plano-contas-pgc.json.
  await prismaBase.$executeRaw`
    INSERT INTO "ModuloTenant" (id, "tenantId", modulo, ligado, "primeiraActivacaoEm", "createdAt", "updatedAt")
    SELECT gen_random_uuid()::text, ${tenantId}, m, true, ${now}, ${now}, ${now}
    FROM unnest(${modulos}::text[]) AS m
    ON CONFLICT ("tenantId", modulo) DO UPDATE SET
      "primeiraActivacaoEm" = COALESCE("ModuloTenant"."primeiraActivacaoEm", EXCLUDED."primeiraActivacaoEm"),
      "updatedAt" = CASE
        WHEN "ModuloTenant"."primeiraActivacaoEm" IS NULL THEN EXCLUDED."updatedAt"
        ELSE "ModuloTenant"."updatedAt"
      END
  `;
}
