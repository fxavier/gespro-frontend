/**
 * Spec 26 / ADR-0051 §4 — permissões efectivas do papel interseccionadas com os módulos do tenant.
 * Módulo neutro: sem `server-only` nem `'use client'`.
 */

import { type CodigoModulo, type EstadoModulo, moduloDaPermissao } from '@/lib/modulos';

const SUFIXOS_LEITURA = new Set(['ver', 'leitura', 'read', 'exportar', 'listar']);

/** Devolve `true` se a permissão é de leitura pelo último segmento `:`. */
export function eLeituraPermissao(code: string): boolean {
  const ultimo = code.split(':').at(-1) ?? '';
  return SUFIXOS_LEITURA.has(ultimo);
}

/**
 * Filtra as permissões efectivas segundo o estado dos módulos (ADR-0051 §4):
 *   resultado = { p | estado(módulo(p)) = ACTIVO }
 *             ∪ { p | estado(módulo(p)) = LEITURA ∧ eLeituraPermissao(p) }
 * Permissão sem módulo → excluída.
 */
export function permissoesEfectivas(
  permissoes: Iterable<string>,
  estados: Readonly<Record<CodigoModulo, EstadoModulo>>,
): Set<string> {
  const resultado = new Set<string>();
  for (const p of permissoes) {
    const m = moduloDaPermissao(p);
    if (m === null) continue;
    const estado = estados[m];
    if (estado === 'ACTIVO') {
      resultado.add(p);
    } else if (estado === 'LEITURA' && eLeituraPermissao(p)) {
      resultado.add(p);
    }
  }
  return resultado;
}
