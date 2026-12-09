/**
 * Oráculo da composição dos ganchos de finanças (#744, ARQ-02) — SEM depender dos `setupFiles`.
 *
 * O risco: os `setupFiles` das duas configs do vitest carregam `src/server/composicao.ts`, logo
 * qualquer teste passa mesmo que nenhum ponto de entrada de PRODUÇÃO a carregue — e em produção o
 * fecho de caixa e a emissão rebentariam com `GANCHOS_FINANCAS_NAO_REGISTADOS`.
 *
 * Como se tira o `setupFiles` da equação: o registo é estado do módulo `ganchos.interface.ts`.
 * `vi.resetModules()` deita fora o grafo de módulos (o do setup incluído); o import seguinte de
 * `ganchos.interface` é uma instância NOVA, sem nada registado. A partir daí só conta o que o
 * import do ponto de entrada real traz consigo.
 *
 * Os unitários correm com `DATABASE_URL` apontado a uma porta inalcançável: nada aqui toca a base
 * (importar o cliente Prisma não liga).
 *
 * Escrito pelo VERIFICADOR distinto; quem escreve a composição não escreve isto.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

// O `next-auth` real não carrega fora do Next (resolve `next/server` sem extensão). A sessão é uma
// folha que nada tem a ver com a composição: dobra-se só ela, tal como os outros testes do pipeline.
vi.mock('@/lib/auth', () => ({ auth: vi.fn() }));

type ModuloGanchos =typeof import('@/server/services/financas/ganchos.interface');

async function ganchosFrescos(): Promise<ModuloGanchos> {
  return import('@/server/services/financas/ganchos.interface');
}

function exigeRegistados(g: ModuloGanchos) {
  expect(typeof g.ganchosCaixa().fecharSessoesPOSDoCaixaEmTx).toBe('function');
  expect(typeof g.ganchosFaturacao().registarHistoricoTransacaoEmTx).toBe('function');
}

beforeEach(() => {
  vi.resetModules();
});

describe('#744 — sem composição, finanças recusa alto', () => {
  it('(a) ganchosCaixa() e ganchosFaturacao() lançam GANCHOS_FINANCAS_NAO_REGISTADOS', async () => {
    const g = await ganchosFrescos();
    expect(() => g.ganchosCaixa()).toThrow(/GANCHOS_FINANCAS_NAO_REGISTADOS/);
    expect(() => g.ganchosFaturacao()).toThrow(/GANCHOS_FINANCAS_NAO_REGISTADOS/);
  });

  it('importar caixa.service e faturacao.service sozinhos NÃO regista (finanças não conhece o comercial)', async () => {
    await import('@/server/services/financas/caixa.service');
    await import('@/server/services/financas/faturacao.service');
    const g = await ganchosFrescos();
    expect(() => g.ganchosCaixa()).toThrow(/GANCHOS_FINANCAS_NAO_REGISTADOS/);
    expect(() => g.ganchosFaturacao()).toThrow(/GANCHOS_FINANCAS_NAO_REGISTADOS/);
  });
});

describe('#744 — cada ponto de entrada de produção regista os dois ganchos por si só', () => {
  it('(b) importar só @/server/safe-action (todas as Server Actions)', async () => {
    await import('@/server/safe-action');
    exigeRegistados(await ganchosFrescos());
  });

  it('(c) importar só @/lib/api/with-api (todas as Route Handlers, crons incluídos)', async () => {
    await import('@/lib/api/with-api');
    exigeRegistados(await ganchosFrescos());
  });

  it('(d) importar só @/server/services/comercial/index (a composição do comercial)', async () => {
    await import('@/server/services/comercial/index');
    exigeRegistados(await ganchosFrescos());
  });

  it('os ganchos registados são as implementações publicadas pelo comercial, não duplos', async () => {
    await import('@/server/safe-action');
    const g = await ganchosFrescos();
    const { fecharSessoesPOSDoCaixaEmTx } = await import('@/server/services/comercial/sessao-pos-caixa');
    const { registarHistoricoTransacaoEmTx } = await import('@/server/services/comercial/historico-transacao');
    expect(g.ganchosCaixa().fecharSessoesPOSDoCaixaEmTx).toBe(fecharSessoesPOSDoCaixaEmTx);
    expect(g.ganchosFaturacao().registarHistoricoTransacaoEmTx).toBe(registarHistoricoTransacaoEmTx);
  });
});
