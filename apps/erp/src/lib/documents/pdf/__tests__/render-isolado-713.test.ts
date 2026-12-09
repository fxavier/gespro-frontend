/**
 * ORÁCULO — PDF fora do event loop (#713, PERF-06), escrito pelo VERIFICADOR.
 * NUNCA `vitest -u`; um agente de implementação que altere este ficheiro é BLOCKER.
 *
 * (a) Um balancete de 3000 linhas (o tecto do PDF interactivo) gerado pela função REAL
 *     (`renderBalancetePdf`) não segura o fio principal: o maior intervalo de um `setInterval`
 *     de controlo (5 ms) e o máximo do `monitorEventLoopDelay` ficam abaixo de 200 ms.
 *     Limite: em processo o mesmo documento parava o loop ~11 s; no worker o autor mediu ~40 ms
 *     (a cópia da árvore para o worker). 200 ms dá 5× de folga para CI carregado/GC e continua
 *     ~50× abaixo do defeito — e é o mesmo limiar do alerta `gespro-event-loop-bloqueado`.
 *     Guarda contra o vácuo: o render tem de demorar > 1 s (houve mesmo trabalho pesado
 *     durante a medição) e o PDF tem de ter as páginas todas.
 * (b) Caminho real: com `PDF_RENDER_CONCORRENCIA=1`, um segundo PDF que espere mais do que
 *     `PDF_RENDER_ESPERA_MS` recebe `AppError` 503 `PDF_OCUPADO` com mensagem em pt-PT; o
 *     primeiro conclui.
 * (c) Caminho real: passado `PDF_RENDER_TECTO_MS` o render falha com 503
 *     `PDF_DEMOROU_DEMASIADO` (pt-PT) sem esperar pelo layout, e o PDF seguinte passa.
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '@/lib/errors';
import { dadosBalancete, EMISSAO, paginasFisicas } from './fixture-balancete-713';

const documento = () => import('@/lib/documents/pdf/balancete-pdf');

const ENV = ['PDF_RENDER_CONCORRENCIA', 'PDF_RENDER_ESPERA_MS', 'PDF_RENDER_TECTO_MS'];
afterEach(() => {
  for (const k of ENV) delete process.env[k];
});

const ePdf = (b: Uint8Array) => Buffer.from(b.subarray(0, 5)).toString('latin1') === '%PDF-';

async function rejeicao(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('esperava-se uma rejeição e a promessa cumpriu');
}

beforeAll(async () => {
  // Aquece: o import do módulo e o arranque do worker não contam para a medição.
  const { renderBalancetePdf } = await documento();
  expect(ePdf(await renderBalancetePdf(dadosBalancete(30) as never, EMISSAO))).toBe(true);
}, 60_000);

describe('(a) o event loop não fica parado com um balancete de 3000 linhas', () => {
  it('maior bloqueio < 200 ms (setInterval de controlo e monitorEventLoopDelay)', async () => {
    const { renderBalancetePdf } = await documento();
    const dados = dadosBalancete(3000);
    expect(dados.linhas).toHaveLength(3000);

    const hist = monitorEventLoopDelay({ resolution: 10 });
    let maiorIntervalo = 0;
    let anterior = performance.now();
    const relogio = setInterval(() => {
      const agora = performance.now();
      maiorIntervalo = Math.max(maiorIntervalo, agora - anterior);
      anterior = agora;
    }, 5);
    hist.enable();
    const t0 = performance.now();
    let pdf: Uint8Array;
    try {
      pdf = await renderBalancetePdf(dados as never, EMISSAO);
    } finally {
      hist.disable();
      clearInterval(relogio);
    }
    const duracao = performance.now() - t0;
    const maxHistMs = hist.max / 1e6;
    console.info(`[#713 (a)] render ${duracao.toFixed(0)} ms · maior intervalo ${maiorIntervalo.toFixed(1)} ms · max ELD ${maxHistMs.toFixed(1)} ms`);

    expect(ePdf(pdf)).toBe(true);
    expect(paginasFisicas(pdf)).toBeGreaterThan(40); // 3000 linhas a ≤ 70 por página
    expect(duracao, 'guarda contra o vácuo: o layout de 3000 linhas é pesado').toBeGreaterThan(1000);
    expect(maiorIntervalo).toBeLessThan(200);
    expect(maxHistMs).toBeLessThan(200);
  }, 180_000);
});

describe('(b) semáforo real do PDF — PDF_OCUPADO', () => {
  it('o segundo PDF, passado PDF_RENDER_ESPERA_MS, recebe 503 PDF_OCUPADO em pt-PT; o primeiro conclui', async () => {
    process.env.PDF_RENDER_CONCORRENCIA = '1';
    process.env.PDF_RENDER_ESPERA_MS = '300';
    const { renderBalancetePdf } = await documento();
    const grande = renderBalancetePdf(dadosBalancete(1500) as never, EMISSAO);
    // Deixa o grande expandir e tomar a vez antes de o segundo chegar.
    await new Promise((r) => setTimeout(r, 400));
    const t0 = Date.now();
    const e = await rejeicao(renderBalancetePdf(dadosBalancete(10) as never, EMISSAO));
    const esperou = Date.now() - t0;
    expect(e).toBeInstanceOf(AppError);
    const err = e as AppError;
    expect(err.code).toBe('PDF_OCUPADO');
    expect(err.status).toBe(503);
    expect(err.message).toMatch(/PDF/);
    expect(err.message).toMatch(/tente de novo/i);
    expect(err.message).toMatch(/CSV|Excel/);
    expect(err.message).not.toMatch(/\b(busy|try again|please|error)\b/i);
    expect(esperou).toBeGreaterThanOrEqual(250);
    expect(ePdf(await grande)).toBe(true);
    // Vez devolvida: o seguinte passa.
    expect(ePdf(await renderBalancetePdf(dadosBalancete(10) as never, EMISSAO))).toBe(true);
  }, 180_000);
});

describe('(c) tecto real do PDF — PDF_DEMOROU_DEMASIADO', () => {
  it('passado PDF_RENDER_TECTO_MS falha com 503 em pt-PT, sem esperar pelo layout, e o seguinte passa', async () => {
    process.env.PDF_RENDER_TECTO_MS = '200';
    const { renderBalancetePdf } = await documento();
    const t0 = Date.now();
    const e = await rejeicao(renderBalancetePdf(dadosBalancete(3000) as never, EMISSAO));
    const levou = Date.now() - t0;
    expect(e).toBeInstanceOf(AppError);
    const err = e as AppError;
    expect(err.code).toBe('PDF_DEMOROU_DEMASIADO');
    expect(err.status).toBe(503);
    expect(err.message).toMatch(/demorou demasiado/i);
    expect(err.message).toMatch(/CSV|Excel/);
    expect(levou).toBeLessThan(5000); // o layout de 3000 linhas leva ~11 s
    delete process.env.PDF_RENDER_TECTO_MS;
    expect(ePdf(await renderBalancetePdf(dadosBalancete(10) as never, EMISSAO))).toBe(true);
  }, 180_000);
});
