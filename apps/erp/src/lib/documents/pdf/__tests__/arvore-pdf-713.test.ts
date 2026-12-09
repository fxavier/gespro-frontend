/**
 * ORÁCULO — `serializarArvorePdf` (#713, PERF-06), escrito pelo VERIFICADOR.
 * NUNCA `vitest -u`; um agente de implementação que altere este ficheiro é BLOCKER.
 *
 * O fio principal expande o documento até aos primitivos do react-pdf e manda a árvore para o
 * worker. O que não sobrevive a essa viagem tem de ser RECUSADO COM ERRO, nunca perdido em
 * silêncio: componentes com hooks, `memo`, `forwardRef`, providers de contexto, props-função
 * (excepto o `render` de numeração de páginas que devolve texto) e raiz que não seja `<Document>`.
 * O `render` de numeração sobrevive: no PDF do worker cada página mostra o seu número e o total.
 */
import React from 'react';
import { Document, Page, Text, View } from '@react-pdf/renderer';
import { beforeAll, describe, expect, it } from 'vitest';
import { serializarArvorePdf } from '@/lib/documents/pdf/arvore-pdf';
import { renderPdfIsolado } from '@/lib/documents/pdf/render-isolado';
import { compactar, garantirExtractor, trocosDoPdf } from '@/app/api/contabilidade/dfc/export/__tests__/pdf-texto';
import { trocosPorStream } from './fixture-balancete-713';

const h = React.createElement;
const doc = (...filhos: React.ReactNode[]) => h(Document, null, h(Page, { size: 'A4' }, ...filhos));

beforeAll(async () => {
  await garantirExtractor();
}, 30_000);

describe('recusa com erro o que não atravessa para o worker', () => {
  it('componente com hooks', async () => {
    function ComEstado() {
      const [v] = React.useState('x');
      return h(Text, null, v);
    }
    await expect(serializarArvorePdf(doc(h(ComEstado)))).rejects.toThrow();
  });

  it('componente com useContext', async () => {
    const Ctx = React.createContext('a');
    function LeContexto() {
      return h(Text, null, React.useContext(Ctx));
    }
    await expect(serializarArvorePdf(doc(h(LeContexto)))).rejects.toThrow();
  });

  it('memo', async () => {
    const M = React.memo(function Memo() {
      return h(Text, null, 'memo');
    });
    await expect(serializarArvorePdf(doc(h(M)))).rejects.toThrow(/memo|forwardRef|não suportado/);
  });

  it('forwardRef', async () => {
    const F = React.forwardRef<unknown, object>(function ComRef() {
      return h(Text, null, 'ref');
    });
    await expect(serializarArvorePdf(doc(h(F)))).rejects.toThrow(/memo|forwardRef|não suportado/);
  });

  it('provider de contexto', async () => {
    const Ctx = React.createContext('a');
    await expect(serializarArvorePdf(doc(h(Ctx.Provider, { value: 'b' }, h(Text, null, 'x'))))).rejects.toThrow();
  });

  it('prop-função que não é o render de página', async () => {
    const fn = () => undefined;
    await expect(serializarArvorePdf(doc(h(View, { onRender: fn } as never, h(Text, null, 'x'))))).rejects.toThrow(
      /prop-função «onRender»/,
    );
  });

  it('render que não devolve texto', async () => {
    const render = () => h(Text, null, 'x');
    await expect(serializarArvorePdf(doc(h(Text, { render } as never)))).rejects.toThrow(/render.*texto/);
  });

  it('render que DECIDE com os números (pageNumber === totalPages ? …) — sairia vazio em silêncio', async () => {
    const render = ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
      pageNumber === totalPages ? 'Última página' : '';
    await expect(serializarArvorePdf(doc(h(Text, { render } as never)))).rejects.toThrow(/render/);
  });

  it('render que CALCULA com os números (`Folha ${pageNumber + 1}`) — sairia «Folha 11» em silêncio', async () => {
    const render = ({ pageNumber }: { pageNumber: number }) => `Folha ${pageNumber + 1}`;
    await expect(serializarArvorePdf(doc(h(Text, { render } as never)))).rejects.toThrow(/render/);
  });

  it('render de interpolação pura («Página x de N», «x/N») continua aceite', async () => {
    const r1 = ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) => `Página ${pageNumber} de ${totalPages}`;
    const r2 = ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) => `${pageNumber}/${totalPages}`;
    await expect(serializarArvorePdf(doc(h(Text, { render: r1 } as never), h(Text, { render: r2 } as never)))).resolves.toBeDefined();
  });

  it('raiz que não é <Document>', async () => {
    await expect(serializarArvorePdf(h(Page, null, h(Text, null, 'x')) as never)).rejects.toThrow(/Document/);
  });
});

describe('o que é aceite', () => {
  it('componentes-função sem hooks e fragmentos expandem até aos primitivos', async () => {
    const Linha = ({ t }: { t: string }) => h(View, null, h(Text, null, t));
    const arvore = await serializarArvorePdf(doc(h(React.Fragment, null, h(Linha, { t: 'a' }), h(Linha, { t: 'b' })), 7));
    const tipos: string[] = [];
    const visitar = (n: unknown) => {
      if (typeof n === 'string') return;
      const no = n as { t: string; c: unknown[] };
      tipos.push(no.t);
      no.c.forEach(visitar);
    };
    visitar(arvore);
    expect(new Set(tipos)).toEqual(new Set(['DOCUMENT', 'PAGE', 'VIEW', 'TEXT']));
    expect(JSON.parse(JSON.stringify(arvore))).toEqual(arvore); // serializável
  });

  it('o render de numeração sobrevive: cada página do PDF do worker diz «x de N»', async () => {
    const pagina = (i: number) =>
      h(
        Page,
        { key: i, size: 'A4' },
        h(Text, null, `Conteúdo ${i}`),
        h(Text, { fixed: true, render: ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) => `Folha ${pageNumber} de ${totalPages}` } as never),
      );
    const pdf = await renderPdfIsolado(h(Document, null, pagina(1), pagina(2), pagina(3)));
    const texto = compactar(trocosPorStream(pdf, trocosDoPdf).join(''));
    for (let i = 1; i <= 3; i++) expect(texto).toContain(`folha${i}de3`);
    expect(texto).not.toMatch(/\u0001/);
  }, 60_000);
});
