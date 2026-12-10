/**
 * O cast de `src/server/db/client.ts` (#748) diz que o cliente estendido tem o tipo do
 * `PrismaClient` menos o `$on`. Só é verdade enquanto as extensões tiverem apenas `query`: com
 * `result` (campos a mais ou com outro tipo), `model` ou `client` (métodos a mais), o compilador
 * continuaria a ver o `PrismaClient` sem extensões e mentiria a todos os serviços.
 * Única excepção (#749): `transaccao-auditada` substitui o `$transaction`, com a mesma assinatura —
 * e só essa chave.
 *
 * O teste carrega o `client.ts` real com um cliente base que grava o que cada `$extends` recebe —
 * apanha também uma quarta extensão, não só as três de hoje. Não toca na base.
 *
 * Escrito pelo VERIFICADOR distinto.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

type Definicao = { name?: string } & Record<string, unknown>;

/** `Prisma.defineExtension` devolve uma função `(cliente) => cliente.$extends(definição)`. */
function clienteGravador(definicoes: Definicao[]) {
  const cliente = {
    $extends(extensao: Definicao | ((c: unknown) => unknown)): unknown {
      if (typeof extensao === 'function') return extensao(cliente);
      definicoes.push(extensao);
      // Como o Prisma: os métodos de `client` ficam no cliente devolvido, não no original.
      return extensao.client ? { ...cliente, ...(extensao.client as object) } : cliente;
    },
  };
  return cliente;
}

const global = globalThis as { prismaBase?: unknown };
const baseOriginal = global.prismaBase;
const definicoes: Definicao[] = [];
let gravador: unknown;
let exportado: { prisma: unknown; prismaBase: unknown };

beforeAll(async () => {
  // O `client.ts` reutiliza `globalThis.prismaBase` fora de produção: é por aí que entra o gravador.
  gravador = clienteGravador(definicoes);
  global.prismaBase = gravador;
  vi.resetModules();
  exportado = await import('../client');
});

afterAll(() => {
  if (baseOriginal === undefined) delete global.prismaBase;
  else global.prismaBase = baseOriginal;
  vi.resetModules();
});

describe('extensões do cliente Prisma (#748)', () => {
  it('o client.ts usou o gravador (senão o resto não prova nada)', () => {
    expect(exportado.prismaBase).toBe(gravador);
    const { $transaction, ...resto } = exportado.prisma as Record<string, unknown>;
    expect(resto).toEqual(gravador);
    expect($transaction).toBe((definicoes.at(-1)?.client as Record<string, unknown>).$transaction);
  });

  it('são a de tenant, a de auditoria e a do `$transaction`, por esta ordem', () => {
    expect(definicoes.map((d) => d.name)).toEqual(['multi-tenant', 'audit', 'transaccao-auditada']);
  });

  it('só têm `query` (e a última só `client`): nada de `result` nem `model`, que o tipo ClienteEstendido não vê', () => {
    const componentes = definicoes.map((d) => [d.name, Object.keys(d).filter((k) => k !== 'name')]);
    expect(componentes).toEqual([
      ['multi-tenant', ['query']],
      ['audit', ['query']],
      ['transaccao-auditada', ['client']],
    ]);
  });

  it('a única chave que acrescenta ao cliente é `$transaction` (#749)', () => {
    expect(definicoes.flatMap((d) => Object.keys((d.client as object) ?? {}))).toEqual(['$transaction']);
  });
});
