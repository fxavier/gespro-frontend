/**
 * ORÁCULO — semáforo global e ciclo de vida dos workers (#713, PERF-06), escrito pelo VERIFICADOR.
 * NUNCA `vitest -u`; um agente de implementação que altere este ficheiro é BLOCKER.
 *
 * Contrato (`src/lib/trabalho-isolado.ts`, `executarIsolado(tipo, dados)`):
 *  (b) com `<P>_CONCORRENCIA=1` o segundo trabalho ESPERA pelo primeiro (não corre em paralelo);
 *      com 2, correm em paralelo; passado `<P>_ESPERA_MS` à espera → `AppError` 503 com o código
 *      e a mensagem `ocupado` do tipo;
 *  (c) passado `<P>_TECTO_MS` o worker é MORTO (mesmo preso em CPU), o pedido falha com 503
 *      `demorado`, e o semáforo fica livre — o pedido seguinte passa, num worker novo;
 *  (d) worker que sai, rebenta ou responde `ok: false` → o pedido falha já (não fica pendurado)
 *      e o semáforo é libertado, incluindo para quem já estava na fila.
 *
 * Usa um worker de controlo (`fixtures/worker-controlado-713.mjs`) para provocar cada caminho
 * de forma determinista; o caminho real do PDF (`PDF_OCUPADO`, `PDF_DEMOROU_DEMASIADO`) prova-se
 * em `documents/pdf/__tests__/render-isolado-713.test.ts`.
 *
 * O semáforo é por `tipo.worker` e por processo (globalThis). Para cada teste começar com uma
 * fila vazia, cada um usa uma grafia própria do MESMO ficheiro (`./` repetidos, que o
 * `path.join` normaliza) — a chave muda, o worker é o mesmo.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { executarIsolado, type TipoTrabalho } from '@/lib/trabalho-isolado';
import { AppError } from '@/lib/errors';

let n = 0;
function tipo(prefixo: string): TipoTrabalho {
  n += 1;
  return {
    worker: `__tests__/fixtures/${'./'.repeat(n)}worker-controlado-713.mjs`,
    prefixo,
    omissoes: { concorrencia: 1, esperaMs: 20_000, tectoMs: 120_000 },
    ocupado: { codigo: 'CONTROLO_OCUPADO', mensagem: 'Ocupado (controlo).' },
    demorado: { codigo: 'CONTROLO_DEMOROU', mensagem: 'Demorou (controlo).' },
  };
}

type Marca = { threadId: number; inicio: number; fim: number };
const ler = (b: Uint8Array): Marca => JSON.parse(new TextDecoder().decode(b)) as Marca;
const correr = async (t: TipoTrabalho, dados: Record<string, unknown>) => ler(await executarIsolado(t, dados));

const P = 'TRAB_713';
const envs = ['CONCORRENCIA', 'ESPERA_MS', 'TECTO_MS'].map((s) => `${P}_${s}`);
function env(v: Partial<Record<'CONCORRENCIA' | 'ESPERA_MS' | 'TECTO_MS', number>>) {
  for (const [k, x] of Object.entries(v)) process.env[`${P}_${k}`] = String(x);
}
afterEach(() => {
  for (const k of envs) delete process.env[k];
});

/** Espera a rejeição e devolve-a, falhando se a promessa cumprir. */
async function rejeicao(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('esperava-se uma rejeição e a promessa cumpriu');
}

describe('(b) semáforo — concorrência', () => {
  it('com CONCORRENCIA=1 o segundo trabalho só começa depois de o primeiro acabar', async () => {
    env({ CONCORRENCIA: 1 });
    const t = tipo(P);
    const [a, b] = await Promise.all([correr(t, { accao: 'dormir', ms: 400 }), correr(t, { accao: 'dormir', ms: 50 })]);
    expect(b.inicio).toBeGreaterThanOrEqual(a.fim);
  }, 10_000);

  it('com CONCORRENCIA=2 os dois correm em simultâneo (em workers distintos)', async () => {
    env({ CONCORRENCIA: 2 });
    const t = tipo(P);
    const [a, b] = await Promise.all([correr(t, { accao: 'dormir', ms: 400 }), correr(t, { accao: 'dormir', ms: 400 })]);
    expect(a.threadId).not.toBe(b.threadId);
    expect(b.inicio).toBeLessThan(a.fim);
    expect(a.inicio).toBeLessThan(b.fim);
  }, 10_000);

  it('a omissão (sem variável) é 1', async () => {
    const t = tipo(P);
    const [a, b] = await Promise.all([correr(t, { accao: 'dormir', ms: 300 }), correr(t, { accao: 'dormir', ms: 10 })]);
    expect(b.inicio).toBeGreaterThanOrEqual(a.fim);
  }, 10_000);
});

describe('(b) semáforo — espera esgotada', () => {
  it('passado ESPERA_MS o pedido em fila recebe 503 com o código/mensagem do tipo; o primeiro conclui', async () => {
    env({ CONCORRENCIA: 1, ESPERA_MS: 200 });
    const t = tipo(P);
    const primeiro = correr(t, { accao: 'dormir', ms: 1500 });
    const t0 = Date.now();
    const e = await rejeicao(correr(t, { accao: 'eco' }));
    const esperou = Date.now() - t0;
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ code: 'CONTROLO_OCUPADO', status: 503, message: 'Ocupado (controlo).' });
    expect(esperou).toBeGreaterThanOrEqual(180);
    expect(esperou).toBeLessThan(1400); // recusado ANTES de o primeiro acabar
    await expect(primeiro).resolves.toBeDefined();
    // O pedido que desistiu não ficou com a vez: o seguinte passa logo.
    await expect(correr(t, { accao: 'eco' })).resolves.toBeDefined();
  }, 10_000);

  it('quem espera menos do que ESPERA_MS é servido', async () => {
    env({ CONCORRENCIA: 1, ESPERA_MS: 2000 });
    const t = tipo(P);
    const [a, b] = await Promise.all([correr(t, { accao: 'dormir', ms: 300 }), correr(t, { accao: 'eco' })]);
    expect(b.inicio).toBeGreaterThanOrEqual(a.fim);
  }, 10_000);
});

describe('(c) tecto por trabalho', () => {
  it('um worker preso em CPU para lá de TECTO_MS é morto: 503 «demorado», a horas, e o seguinte passa num worker novo', async () => {
    env({ CONCORRENCIA: 1, TECTO_MS: 300, ESPERA_MS: 1000 });
    const t = tipo(P);
    const antes = await correr(t, { accao: 'eco' });
    const t0 = Date.now();
    const e = await rejeicao(correr(t, { accao: 'ocupar', ms: 8000 }));
    const levou = Date.now() - t0;
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ code: 'CONTROLO_DEMOROU', status: 503, message: 'Demorou (controlo).' });
    expect(levou).toBeGreaterThanOrEqual(280);
    expect(levou).toBeLessThan(3000); // não esperou pelos 8 s do worker
    // Semáforo livre (ESPERA_MS=1000 < 8 s: se a vez não fosse libertada, isto dava «ocupado»)
    // e o worker preso foi substituído (outro threadId).
    const depois = await correr(t, { accao: 'eco' });
    expect(depois.threadId).not.toBe(antes.threadId);
  }, 20_000);

  it('quem estava na fila durante o tecto é servido logo a seguir', async () => {
    env({ CONCORRENCIA: 1, TECTO_MS: 300, ESPERA_MS: 2000 });
    const t = tipo(P);
    const preso = rejeicao(correr(t, { accao: 'ocupar', ms: 8000 }));
    const naFila = correr(t, { accao: 'eco' });
    await expect(preso).resolves.toMatchObject({ code: 'CONTROLO_DEMOROU' });
    await expect(naFila).resolves.toBeDefined();
  }, 20_000);
});

describe('(d) worker que rebenta', () => {
  for (const accao of ['sair', 'lancar', 'recusar'] as const) {
    it(`«${accao}»: o pedido falha sem ficar pendurado e o semáforo é libertado`, async () => {
      env({ CONCORRENCIA: 1, ESPERA_MS: 1500 });
      const t = tipo(P);
      const t0 = Date.now();
      const falhado = rejeicao(correr(t, { accao }));
      const naFila = correr(t, { accao: 'eco' });
      const e = await falhado;
      expect(e).toBeInstanceOf(Error);
      expect(e).not.toBeInstanceOf(AppError); // não é «ocupado»/«demorado»: é a falha do worker
      expect(Date.now() - t0).toBeLessThan(1500);
      await expect(naFila).resolves.toBeDefined();
      // E depois de tudo, um pedido isolado também passa.
      await expect(correr(t, { accao: 'eco' })).resolves.toBeDefined();
    }, 10_000);
  }
});
