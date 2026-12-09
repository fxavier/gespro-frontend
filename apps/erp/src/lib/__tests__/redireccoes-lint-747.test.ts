/**
 * #747 — os redireccionamentos das rotas antigas de emissão e as regras de lint que impedem a
 * volta do `cuid` do Zod e da taxa escrita à mão. Os dois vivem em configuração: sem estes
 * testes, apagá-los não parte nada.
 */
import path from 'node:path';
import { ESLint } from 'eslint';
import { unstable_getResponseFromNextConfig } from 'next/experimental/testing/server';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../../next.config';

const RAIZ = path.resolve(__dirname, '../../..');

describe('rotas antigas de emissão redireccionam (#747)', () => {
  const pedir = (caminho: string) =>
    unstable_getResponseFromNextConfig({ url: `http://erp.test${caminho}`, nextConfig });

  it.each([
    ['/vendas/faturas/nova', '/faturacao/nova'],
    ['/vendas/notas-credito/nova', '/faturacao/nota-credito/nova'],
  ])('%s → %s (307), com a query-string', async (origem, destino) => {
    const r = await pedir(`${origem}?clienteId=c1&nota=a%20b`);
    expect(r.status).toBe(307);
    const para = new URL(r.headers.get('location')!, 'http://erp.test');
    expect(para.pathname).toBe(destino);
    expect(Object.fromEntries(para.searchParams)).toEqual({ clienteId: 'c1', nota: 'a b' });
  });

  it.each(['/vendas/faturas', '/vendas/faturas/cmryxs0ig009dwg9kurri602u', '/vendas/notas-credito', '/vendas/notas-debito/nova'])(
    '%s fica onde está',
    async (caminho) => {
      expect((await pedir(caminho)).headers.get('location')).toBeNull();
    },
  );
});

describe('no-restricted-syntax (#747)', () => {
  const eslint = new ESLint({ cwd: RAIZ });

  /** Mensagens de `no-restricted-syntax` para o código, como se vivesse em `ficheiro`. */
  async function restricoes(codigo: string, ficheiro: string): Promise<string[]> {
    const [r] = await eslint.lintText(codigo, { filePath: path.join(RAIZ, ficheiro) });
    expect(r.fatalErrorCount).toBe(0);
    return r.messages.filter((m) => m.ruleId === 'no-restricted-syntax' && m.severity === 2).map((m) => m.message);
  }

  const CUID = "import { z } from 'zod';\nexport const s = z.string().cuid('x').optional();\n";
  const TAXA = "export const a = 0.16;\nexport const b = '0.16';\n";
  const ORDEM =
    "export const f = (db, paginate) => paginate((args) => db.x.findMany({ ...args, orderBy: { nome: 'asc' } }), {});\n";
  const SERVICO = 'src/server/services/exemplo.ts';
  const APP = 'src/app/exemplo/form.tsx';
  const TESTE = 'src/app/exemplo/__tests__/form.test.ts';

  it('`.cuid()` é erro em src e em src/app; num teste não', async () => {
    expect(await restricoes(CUID, SERVICO)).toEqual([expect.stringContaining('idEntidade()')]);
    expect(await restricoes(CUID, APP)).toEqual([expect.stringContaining('idEntidade()')]);
    expect(await restricoes(CUID, TESTE)).toEqual([]);
  }, 60_000);

  it('a taxa 0.16, número ou texto, é erro só em src/app', async () => {
    expect(await restricoes(TAXA, APP)).toEqual([
      expect.stringContaining('TAXA_IVA_NORMAL'),
      expect.stringContaining('TAXA_IVA_NORMAL'),
    ]);
    expect(await restricoes(TAXA, SERVICO)).toEqual([]);
    expect(await restricoes(TAXA, TESTE)).toEqual([]);
  }, 60_000);

  // No flat config a última entrada SUBSTITUI as anteriores: a regra do #712 tem de sobreviver às três.
  it.each([SERVICO, APP, TESTE])('o orderBy dentro do paginate (#712) continua a ser erro em %s', async (ficheiro) => {
    expect(await restricoes(ORDEM, ficheiro)).toEqual([expect.stringContaining('#712')]);
  }, 60_000);
});
