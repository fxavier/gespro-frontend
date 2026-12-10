/**
 * Que coluna violou a unicidade (P2002)? — leitura única de todas as formas que o Prisma e o
 * `@prisma/adapter-pg` já usaram para o dizer (#761).
 *
 * - sem driver-adapter: `meta.target`, lista de campos ou nome da constraint;
 * - adapter-pg ≤ 7.8: `meta.driverAdapterError.cause.constraint.fields` (`['"tenantId"','codigo']`);
 * - adapter-pg ≥ 7.10: `meta.driverAdapterError.cause.constraint.index` com o NOME da constraint
 *   (`Fornecedor_tenantId_codigo_key`) sempre que o Postgres o dá — isto é, sempre num `@@unique`;
 * - em último recurso, o nome entre aspas na mensagem original do Postgres e os identificadores
 *   entre crases na mensagem do Prisma.
 *
 * Cada fonte parte-se em palavras por tudo o que não é letra ou dígito (`_`, aspas, vírgulas), e a
 * coluna compara-se com a palavra INTEIRA: `codigo` não casa com `codigoBarras`, nem `nuit` com
 * `codigo`. Um P2002 noutra coluna devolve `false` — quem chama relança-o como antes.
 */
import 'server-only';

import { Prisma } from '@prisma/client';

const PALAVRAS = /[A-Za-z0-9]+/g;

function palavras(valor: unknown): string[] {
  if (Array.isArray(valor)) return valor.flatMap(palavras);
  if (typeof valor !== 'string') return [];
  return valor.match(PALAVRAS) ?? [];
}

/**
 * Palavras que identificam a unicidade violada (campos e nome da constraint), ou `null` se `e` não
 * for um P2002.
 */
export function camposDaUnicidade(e: unknown): Set<string> | null {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') return null;
  const meta = (e.meta ?? {}) as Record<string, unknown>;
  const causa = (meta.driverAdapterError as { cause?: Record<string, unknown> } | undefined)?.cause;
  const constraint = (causa?.constraint ?? {}) as { fields?: unknown; index?: unknown };
  const originalMessage = typeof causa?.originalMessage === 'string' ? causa.originalMessage : '';
  const nomeNaMensagem = originalMessage.match(/unique constraint "([^"]+)"/)?.[1];
  // Só a cauda «Unique constraint failed on the …»: o início da mensagem cita a chamada
  // (`prisma.fornecedor.create()`), cujas palavras não são colunas.
  const cauda = e.message.split(/Unique constraint failed on the/i)[1] ?? '';
  const entreCrases = [...cauda.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

  return new Set([
    ...palavras(meta.target),
    ...palavras(constraint.fields),
    ...palavras(constraint.index),
    ...palavras(nomeNaMensagem),
    ...palavras(entreCrases),
  ]);
}

/** `e` é um P2002 — e, se `campo` for dado, na unicidade que inclui essa coluna. */
export function violaUnicidade(e: unknown, campo?: string): boolean {
  const campos = camposDaUnicidade(e);
  if (!campos) return false;
  return campo === undefined || campos.has(campo);
}
