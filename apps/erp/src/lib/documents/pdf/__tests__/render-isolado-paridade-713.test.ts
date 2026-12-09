/**
 * ORÁCULO — paridade worker × processo (#713, PERF-06), escrito pelo VERIFICADOR.
 * NUNCA `vitest -u`; um agente de implementação que altere este ficheiro é BLOCKER.
 *
 * O PDF que sai do worker (`render*Pdf` → `renderPdfIsolado` → `pdf-worker.mjs`) tem de ser o
 * MESMO documento que o render em processo do mesmo componente (`renderToBuffer(<XDocument/>)`,
 * o caminho de antes da #713): os mesmos streams de texto, cada um com a mesma sequência de troços
 * (extractor calibrado `pdf-texto.ts`, o dos oráculos #286/#365/DFC), e o mesmo número de páginas
 * físicas. A ORDEM dos streams no ficheiro não se compara: o pdfkit não a mantém entre renders. Bytes não
 * se comparam (o pdfkit carimba `CreationDate`).
 *
 * A sequência de texto apanha também a numeração «Página x de N» e «x/N» — o `render` de
 * página é a única função que atravessa para o worker (modelo com marcas) e tem de dar o mesmo.
 *
 * Cobertos: balancete (várias páginas, com transporte), balanço e DRE. A DFC usa o mesmo
 * `renderPdfIsolado` e tem o oráculo de texto próprio pela rota (`export-dfc-handler.test.ts`).
 */
import React from 'react';
import { Prisma } from '@prisma/client';
import { renderToBuffer } from '@react-pdf/renderer';
import { beforeAll, describe, expect, it } from 'vitest';
import { garantirExtractor, trocosDoPdf } from '@/app/api/contabilidade/dfc/export/__tests__/pdf-texto';
import { dadosBalancete, EMISSAO, ENTIDADE, paginasFisicas, streamsDeTexto, trocosPorStream } from './fixture-balancete-713';

const texto = (pdf: Uint8Array) => trocosPorStream(pdf, trocosDoPdf);
/** Multiconjunto dos streams de texto (a ordem dos streams no ficheiro não é estável). */
const porStream = (pdf: Uint8Array) => streamsDeTexto(pdf, trocosDoPdf).map((t) => JSON.stringify(t)).sort();

const D = (v: string) => new Prisma.Decimal(v);
const h = React.createElement;

async function emProcesso(el: React.ReactElement): Promise<Uint8Array> {
  return new Uint8Array(await renderToBuffer(el as never));
}

function mesmoDocumento(worker: Uint8Array, processo: Uint8Array) {
  expect(Buffer.from(worker.subarray(0, 5)).toString('latin1')).toBe('%PDF-');
  expect(paginasFisicas(worker)).toBe(paginasFisicas(processo));
  const tw = porStream(worker);
  const tp = porStream(processo);
  expect(tw.length).toBeGreaterThan(0);
  expect(tw).toEqual(tp);
}

beforeAll(async () => {
  await garantirExtractor();
}, 30_000);

describe('paridade de texto e paginação: worker = processo', () => {
  it('balancete com várias páginas (transporte, «Página x de N»)', async () => {
    const { renderBalancetePdf, BalanceteDocument } = await import('@/lib/documents/pdf/balancete-pdf');
    const dados = dadosBalancete(400);
    const w = await renderBalancetePdf(dados as never, EMISSAO);
    const p = await emProcesso(h(BalanceteDocument, { dados: dados as never, emissao: EMISSAO }));
    expect(paginasFisicas(w)).toBeGreaterThanOrEqual(5);
    mesmoDocumento(w, p);
    // A numeração foi de facto resolvida página a página (e não ficou a marca).
    const todo = texto(w).join('');
    const n = paginasFisicas(w);
    for (let i = 1; i <= n; i++) expect(todo.replace(/\s+/g, '')).toContain(`Página${i}de${n}`);
    expect(todo).not.toMatch(/\u0001|PAGINA|TOTAL\u0001/);
  }, 120_000);

  it('balanço', async () => {
    const { renderBalancoPdf, BalancoDocument } = await import('@/lib/documents/pdf/balanco-pdf');
    const dados = {
      entidade: ENTIDADE,
      exercicio: '2026',
      periodoFinal: 13,
      balanco: {
        activo: { linhas: [{ codigo: '11', nome: 'Caixa', valor: D('700') }, { codigo: '12', nome: 'Bancos', valor: D('2000.55') }], total: D('2700.55') },
        capitalProprio: { linhas: [{ codigo: '52', nome: 'Capital social', valor: D('2000') }, { codigo: '88', nome: 'Resultado líquido do exercício', valor: D('600.55') }], total: D('2600.55') },
        passivo: { linhas: [{ codigo: '44', nome: 'Estado', valor: D('100') }], total: D('100') },
        resultadoDoPeriodo: D('0'),
        equilibrado: true,
      },
    };
    const w = await renderBalancoPdf(dados as never, EMISSAO);
    const p = await emProcesso(h(BalancoDocument, { dados: dados as never, emissao: EMISSAO }));
    mesmoDocumento(w, p);
  }, 60_000);

  it('DRE', async () => {
    const { renderDrePdf, DreDocument } = await import('@/lib/documents/pdf/dre-pdf');
    const dre = {
      dataInicio: new Date('2026-01-01T00:00:00.000+02:00'),
      dataFim: new Date('2026-12-31T23:59:59.999+02:00'),
      receitaBruta: D('1000'), deducoes: D('0'), receitaLiquida: D('1000'), custoProdutosVendidos: D('120.40'),
      lucroBruto: D('879.60'), despesasVendas: D('0'), despesasAdministrativas: D('300'), despesasGerais: D('0'),
      totalDespesasOperacionais: D('300'), lucroOperacional: D('579.60'), receitasFinanceiras: D('0'),
      despesasFinanceiras: D('0'), resultadoFinanceiro: D('0'), lucroAntesImpostos: D('579.60'), impostos: D('0'),
      lucroLiquido: D('579.60'),
    };
    const dados = { entidade: ENTIDADE, dre };
    const w = await renderDrePdf(dados as never, EMISSAO);
    const p = await emProcesso(h(DreDocument, { dados: dados as never, emissao: EMISSAO }));
    mesmoDocumento(w, p);
  }, 60_000);
});
