/**
 * Spec 26 / ADR-0051 §2–§3 — estado efectivo dos módulos por tenant.
 * Server-only: lê da base de dados.
 */
import 'server-only';
import { cache } from 'react';
import {
  MODULOS,
  estadoModulos,
  type CodigoModulo,
  type EstadoModulo,
} from '@/lib/modulos';
import { prismaBase } from '@/server/db/client';
import type { TxClient } from '@/server/services/types';

/** Entradas para o cálculo do estado: obtidas da base de dados por `lerEntradasEstado`. */
export interface EntradaEstado {
  direito: Set<CodigoModulo>;
  desligados: Set<CodigoModulo>;
  jaUsados: Set<CodigoModulo>;
}

const CODIGOS = new Set(Object.keys(MODULOS) as CodigoModulo[]);
// Módulos não-Núcleo para o caso de tenant sem Assinatura (ADR-0051 §2 emendado — iteração 3).
const NAO_NUCLEO = (Object.keys(MODULOS) as CodigoModulo[]).filter((c) => !MODULOS[c].nucleo);

/**
 * Lê da base as três entradas necessárias ao cálculo do estado.
 * Filtra códigos fora do catálogo (lixo de migrações futuras ou de testes).
 *
 * @param db — por omissão `prismaBase`; passa `tx` (TxClient) quando chamado dentro de uma
 *             `$transaction` (ex.: desligarModulo/ligarModulo) para garantir leitura consistente.
 */
export async function lerEntradasEstado(
  tenantId: string,
  db: TxClient | typeof prismaBase = prismaBase,
): Promise<EntradaEstado> {
  const [assinatura, linhas] = await Promise.all([
    db.assinatura.findFirst({ where: { tenantId } }),
    db.moduloTenant.findMany({ where: { tenantId } }),
  ]);

  let direitoArr: CodigoModulo[];
  if (assinatura) {
    const planModules = await db.planoModulo.findMany({
      where: { planoCodigo: assinatura.planoAssinatura },
      select: { modulo: true },
    });
    direitoArr = planModules
      .map((m) => m.modulo)
      .filter((m) => CODIGOS.has(m as CodigoModulo)) as CodigoModulo[];
  } else {
    // Sem Assinatura → direito a todos os módulos não-Núcleo.
    direitoArr = NAO_NUCLEO;
  }

  const direito = new Set<CodigoModulo>(direitoArr);
  const desligados = new Set<CodigoModulo>(
    linhas
      .filter((l) => !l.ligado && CODIGOS.has(l.modulo as CodigoModulo))
      .map((l) => l.modulo as CodigoModulo),
  );
  const jaUsados = new Set<CodigoModulo>(
    linhas
      .filter((l) => l.primeiraActivacaoEm !== null && CODIGOS.has(l.modulo as CodigoModulo))
      .map((l) => l.modulo as CodigoModulo),
  );

  return { direito, desligados, jaUsados };
}

/**
 * Contexto completo dos módulos para o tenant (estados + jaUsados).
 * Memoizado por pedido via React.cache; lê a base uma só vez.
 */
export const contextoModulos = cache(async (tenantId: string) => {
  const e = await lerEntradasEstado(tenantId);
  return { estados: estadoModulos(e), jaUsados: e.jaUsados };
});

/**
 * Estado efectivo de todos os módulos para o tenant.
 * Memoizado por pedido via React.cache (I/O só uma vez por render).
 */
export const estadoDoTenant = async (tenantId: string): Promise<Record<CodigoModulo, EstadoModulo>> =>
  (await contextoModulos(tenantId)).estados;
