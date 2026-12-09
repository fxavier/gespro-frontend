import 'server-only';

export interface PageArgs {
  cursor?: string;
  take?: number;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

type Sentido = 'asc' | 'desc';

/** Uma entrada de `orderBy` do Prisma (`{ campo: 'desc' }`, `{ relacao: { campo: 'asc' } }`, `{ campo: { sort, nulls } }`). */
type EntradaOrdem = object;

type Elemento<O> = O extends readonly (infer E)[] ? E : O;

/** O `orderBy` final: o do chamador e, no fim, o `id` a desempatar. */
export type OrdemComDesempate<O> = (Elemento<O> | { id: Sentido })[];

/** O que o `findMany` do chamador recebe — e espalha (`...args`) sem escrever o seu próprio `orderBy`. */
export interface ArgsPagina<O> {
  take: number;
  cursor?: { id: string };
  skip?: number;
  orderBy: OrdemComDesempate<O>;
}

function sentidoDe(valor: unknown): Sentido | null {
  if (valor === 'asc' || valor === 'desc') return valor;
  if (valor && typeof valor === 'object') {
    const v = valor as Record<string, unknown>;
    if (v.sort === 'asc' || v.sort === 'desc') return v.sort;
    const entradas = Object.values(v);
    for (let i = entradas.length - 1; i >= 0; i--) {
      const s = sentidoDe(entradas[i]);
      if (s) return s;
    }
  }
  return null;
}

/**
 * Acrescenta `{ id }` ao `orderBy`, na direcção da última chave (#712, D4). Com
 * uma ordem não-única o Prisma não consegue posicionar o cursor em SQL: lê o
 * resto da tabela do tenant e aplica o `take` em memória (q06: 204 088 linhas
 * para uma página de 51), e a ordem entre páginas fica instável. Se o `id` já
 * lá estiver, devolve a ordem tal como veio.
 */
export function comDesempate<O extends EntradaOrdem | readonly EntradaOrdem[]>(
  orderBy?: O,
): OrdemComDesempate<O> {
  const lista = (orderBy === undefined ? [] : Array.isArray(orderBy) ? [...orderBy] : [orderBy]) as Elemento<O>[];
  if (lista.some((o) => Object.prototype.hasOwnProperty.call(o, 'id'))) return lista;
  const ultima = lista[lista.length - 1];
  return [...lista, { id: (ultima && sentidoDe(ultima)) ?? 'asc' }];
}

/**
 * Paginação por cursor (nunca `skip` grande); pedimos `take + 1` para saber se
 * há página seguinte. A ordem passa por aqui (`orderBy`), nunca pelo `findMany`
 * do chamador: o `paginate` acrescenta-lhe o `id` a desempatar e entrega-a em
 * `args.orderBy`, que o chamador espalha. Sem `orderBy`, ordena só pelo `id`.
 * O lint (`no-restricted-syntax` em `eslint.config.mjs`) recusa um `orderBy`
 * escrito à mão no `findMany` de um `paginate`.
 */
export async function paginate<T extends { id: string }, const O extends EntradaOrdem | readonly EntradaOrdem[] = never>(
  findMany: (a: ArgsPagina<O>) => Promise<T[]>,
  { cursor, take = 20, orderBy }: PageArgs & { orderBy?: O } = {},
): Promise<Page<T>> {
  const rows = await findMany({
    take: take + 1,
    orderBy: comDesempate(orderBy),
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const items = rows.slice(0, take);
  const nextCursor = rows.length > take ? items[items.length - 1].id : null;
  return { items, nextCursor };
}
