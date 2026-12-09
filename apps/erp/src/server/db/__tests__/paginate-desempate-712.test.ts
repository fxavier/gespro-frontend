/**
 * Oráculo — issue #712 (D4): o `paginate` desempata sempre pelo `id`.
 *
 * Contrato:
 *   - `comDesempate(orderBy)` acrescenta `{ id }` no FIM, na direcção da última chave
 *     (`desc` → `desc`, `asc` → `asc`, `{ sort: 'desc', nulls }` → `desc`, relação aninhada →
 *     a direcção da folha);
 *   - não duplica o `id` se ele já estiver na ordem (em qualquer posição), e não lhe muda a direcção;
 *   - aceita um objecto ou um array, e não muta a entrada;
 *   - sem `orderBy`, a ordem é `[{ id: 'asc' }]`;
 *   - `paginate` passa ao `findMany` o `orderBy` final (já com o `id`) e `take + 1`; com cursor,
 *     `cursor: { id }` e `skip: 1`; o `nextCursor` é o id do último item devolvido, ou `null` se o
 *     `findMany` não devolveu mais do que `take`.
 *
 * Escrito pelo verificador do #712; um agente de implementação que o altere é BLOCKER.
 */
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { comDesempate, paginate } from '../paginate';

describe('comDesempate (#712)', () => {
  it('desc: acrescenta { id: "desc" } no fim', () => {
    expect(comDesempate({ createdAt: 'desc' })).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
  });

  it('asc: acrescenta { id: "asc" } no fim', () => {
    expect(comDesempate({ nome: 'asc' })).toEqual([{ nome: 'asc' }, { id: 'asc' }]);
  });

  it('array: segue a direcção da ÚLTIMA chave, não da primeira', () => {
    expect(comDesempate([{ status: 'asc' }, { dataEmissao: 'desc' }])).toEqual([
      { status: 'asc' },
      { dataEmissao: 'desc' },
      { id: 'desc' },
    ]);
    expect(comDesempate([{ dataEmissao: 'desc' }, { nome: 'asc' }])).toEqual([
      { dataEmissao: 'desc' },
      { nome: 'asc' },
      { id: 'asc' },
    ]);
  });

  it('forma { sort, nulls } e relação aninhada: lê a direcção da folha', () => {
    expect(comDesempate({ dataPagamento: { sort: 'desc', nulls: 'last' } })).toEqual([
      { dataPagamento: { sort: 'desc', nulls: 'last' } },
      { id: 'desc' },
    ]);
    expect(comDesempate({ produto: { nome: 'desc' } })).toEqual([{ produto: { nome: 'desc' } }, { id: 'desc' }]);
  });

  it('não duplica o id se já lá estiver, nem lhe muda a direcção', () => {
    expect(comDesempate({ id: 'asc' })).toEqual([{ id: 'asc' }]);
    expect(comDesempate([{ createdAt: 'desc' }, { id: 'asc' }])).toEqual([{ createdAt: 'desc' }, { id: 'asc' }]);
    expect(comDesempate([{ id: 'desc' }, { createdAt: 'asc' }])).toEqual([{ id: 'desc' }, { createdAt: 'asc' }]);
  });

  it('sem orderBy (ou array vazio): ordena só pelo id ascendente', () => {
    expect(comDesempate()).toEqual([{ id: 'asc' }]);
    expect(comDesempate([])).toEqual([{ id: 'asc' }]);
  });

  it('não muta a entrada', () => {
    const entrada = [{ createdAt: 'desc' as const }];
    const copia = structuredClone(entrada);
    comDesempate(entrada);
    expect(entrada).toEqual(copia);
  });

  it('propriedade: o id aparece exactamente uma vez, no fim, na direcção da última chave', () => {
    const chave = fc.constantFrom('createdAt', 'nome', 'dataEmissao', 'codigo', 'status');
    const sentido = fc.constantFrom('asc' as const, 'desc' as const);
    fc.assert(
      fc.property(fc.array(fc.tuple(chave, sentido), { minLength: 1, maxLength: 4 }), (pares) => {
        const ordem = pares.map(([k, s]) => ({ [k]: s }));
        const r = comDesempate(ordem) as Record<string, unknown>[];
        expect(r.slice(0, -1)).toEqual(ordem);
        expect(r.filter((o) => 'id' in o)).toHaveLength(1);
        expect(r[r.length - 1]).toEqual({ id: pares[pares.length - 1][1] });
      }),
    );
  });
});

describe('paginate passa ao findMany a ordem final e take+1 (#712)', () => {
  it('sem cursor: take+1, orderBy com o id, sem cursor/skip', async () => {
    const findMany = vi.fn(async () => [] as { id: string }[]);
    await paginate(findMany, { take: 20, orderBy: { createdAt: 'desc' } });
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith({ take: 21, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  });

  it('com cursor: cursor { id } e skip 1, mesma ordem final', async () => {
    const findMany = vi.fn(async () => [] as { id: string }[]);
    await paginate(findMany, { cursor: 'c-7', take: 5, orderBy: [{ nome: 'asc' }] });
    expect(findMany).toHaveBeenCalledWith({
      take: 6,
      orderBy: [{ nome: 'asc' }, { id: 'asc' }],
      cursor: { id: 'c-7' },
      skip: 1,
    });
  });

  it('sem orderBy: o findMany recebe [{ id: "asc" }]; take por omissão 20 → 21', async () => {
    const findMany = vi.fn(async () => [] as { id: string }[]);
    await paginate(findMany);
    expect(findMany).toHaveBeenCalledWith({ take: 21, orderBy: [{ id: 'asc' }] });
  });

  it('nextCursor: id do último item quando vem take+1; null quando vem ≤ take; nunca devolve a linha extra', async () => {
    const linhas = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}` }));
    const cheia = await paginate(async () => linhas(4), { take: 3, orderBy: { createdAt: 'desc' } });
    expect(cheia.items.map((r) => r.id)).toEqual(['r0', 'r1', 'r2']);
    expect(cheia.nextCursor).toBe('r2');

    const exacta = await paginate(async () => linhas(3), { take: 3, orderBy: { createdAt: 'desc' } });
    expect(exacta.items).toHaveLength(3);
    expect(exacta.nextCursor).toBeNull();

    const vazia = await paginate(async () => [], { take: 3 });
    expect(vazia).toEqual({ items: [], nextCursor: null });
  });
});
