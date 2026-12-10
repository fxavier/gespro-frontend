/**
 * Tranca de módulos partilhada (ADR-0051 §5).
 *
 * `desligarModulo` / `ligarModulo` tomam `pg_advisory_xact_lock` (exclusiva).
 * As operações que precisam de garantir que o módulo não é desligado enquanto
 * estão em curso tomam `pg_advisory_xact_lock_shared` (partilhada):
 * compatível com outras escritas simultâneas do mesmo módulo, incompatível com
 * o lock exclusivo do desligar — fechando a janela da pré-condição (nó 1.4).
 *
 * Invariante de ordem de trancas:
 *   Encomenda/OrdemProducao → advisory modulos (partilhada) → SaldoStock
 * Quem reserva vários artigos chama-a antes de `trancarSaldosStock`; a de `reservarStock` já é imediata.
 *
 * A tx que segura a tranca EXCLUSIVA (ligar/desligar) só faz SELECT simples e
 * escreve em ModuloTenant — nunca espera por linhas de negócio; é isso que
 * torna seguro tomar a partilhada a meio de uma tx que já trancou
 * Encomenda/OrdemProducao (reservarStock).
 *
 * Uso: chamada pela tx de caixa.abrirSessao, stock.reservarStock e
 * reconciliacao.abrirPeriodo, antes de aceder a SaldoStock.
 */
import type { TxClient } from '@/server/services/types';

export async function trancarModulosPartilhado(tx: TxClient, tenantId: string): Promise<void> {
  // A chave tem de ser idêntica à usada em desligarModulo (modulos.service.ts).
  const lockKey = 'modulos:' + tenantId;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${lockKey}::text))`;
}
