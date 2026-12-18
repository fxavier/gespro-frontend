import 'server-only';

/**
 * Import tardio de `@/lib/auth`, partilhado (#933).
 *
 * `@/lib/auth` arrasta o next-auth inteiro; quem só às vezes precisa da sessão
 * (rotas `public` do `withApi`, travões de e-mail em serviços lidos por todo o
 * lado) carrega-o à primeira chamada e não no import do módulo.
 *
 * Porquê um só `import()` e não um `await import('@/lib/auth')` em cada função:
 * no Vitest (4.1.x), dois `import()` concorrentes de um módulo com `vi.mock`
 * feitos a partir do MESMO módulo partilham a pilha de chamadas do carregador;
 * o primeiro empurra o id do mock para lá enquanto espera pela fábrica, e o
 * segundo, ao vê-lo, toma-se por auto-import da fábrica e carrega o módulo REAL
 * (`ERR_MODULE_NOT_FOUND` em `next/server`). O próprio Vitest avisa no código:
 * «this will not work if user does Promise.all(import(), import())». Aquecer o
 * import não chega — a verificação corre em cada `import()`. Guardar a promessa
 * faz com que, por instância deste módulo, haja um único `import()`: as
 * chamadas concorrentes esperam pela mesma. Em produção o efeito é nulo (o
 * runtime já guarda o módulo); se o import falhar, a promessa é largada e a
 * chamada seguinte tenta de novo.
 */
let carregamento: Promise<typeof import('@/lib/auth')> | undefined;

export function carregarAuth(): Promise<typeof import('@/lib/auth')> {
  carregamento ??= import('@/lib/auth').catch((erro: unknown) => {
    carregamento = undefined;
    throw erro;
  });
  return carregamento;
}
