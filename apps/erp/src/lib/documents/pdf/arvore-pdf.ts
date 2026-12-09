/**
 * Expansão de um documento `@react-pdf` numa árvore serializável (#713, PERF-06).
 *
 * O caro no react-pdf é o LAYOUT (yoga + medição de texto + pdfkit): ~3,7 ms por linha de
 * tabela, CPU síncrona. Chamar os componentes-função é barato. Por isso o fio principal
 * expande aqui o elemento até só restarem primitivos do react-pdf (`'DOCUMENT'`, `'PAGE'`,
 * `'VIEW'`, `'TEXT'`… — strings, em `@react-pdf/primitives`) com props simples, e o worker
 * (`pdf-worker.mjs`) recria os elementos e faz o layout. O worker não precisa de ver o código
 * dos documentos — só `react` e `@react-pdf/renderer` — e é isso que o deixa viver fora do
 * bundler, num ficheiro que o standalone copia tal e qual.
 *
 * Limites (recusa com erro, nunca em silêncio): componentes com hooks/contexto, `memo`/
 * `forwardRef`, e props-função. A única função aceite é o `render` de numeração de páginas que
 * devolve texto: é transportado como modelo com marcas no lugar de `pageNumber`/`totalPages`.
 */
import type { ReactElement, ReactNode } from 'react';

export const MARCA_PAGINA = '\u0001PAGINA\u0001';
export const MARCA_TOTAL = '\u0001TOTAL\u0001';

/** Nó da árvore: texto, ou primitivo do react-pdf com props e filhos. */
export type NoPdf = string | { t: string; p: Record<string, unknown>; c: NoPdf[] };

const FRAGMENTO = Symbol.for('react.fragment');

function ehElemento(x: unknown): x is ReactElement<Record<string, unknown>> {
  return typeof x === 'object' && x !== null && '$$typeof' in x && 'type' in x && 'props' in x;
}

type RenderPagina = (a: Record<string, unknown>) => unknown;

const chamarRender = (render: RenderPagina, pagina: unknown, total: unknown): unknown =>
  render({ pageNumber: pagina, totalPages: total, subPageNumber: pagina, subPageTotalPages: total });

const preencher = (modelo: string, pagina: number, total: number): string =>
  modelo.split(MARCA_PAGINA).join(String(pagina)).split(MARCA_TOTAL).join(String(total));

/**
 * Pares de prova: igual (1 de 1), diferente, e com vários dígitos. Um `render` que COMPARA
 * (`pageNumber === totalPages`, `pageNumber > 1`) ou CALCULA (`pageNumber + 1`) com os números
 * dá, com as marcas, um modelo que não reproduz pelo menos um destes resultados.
 */
const PROVAS: ReadonlyArray<readonly [number, number]> = [[1, 1], [2, 5], [12, 30]];

/**
 * O `render` de numeração vira um modelo com marcas no lugar dos números. Só é aceite se for uma
 * SUBSTITUIÇÃO TEXTUAL pura: o modelo preenchido com cada par de prova tem de dar exactamente o
 * que o `render` devolve com esses números. Lógica com os números (condições, contas, plurais)
 * não atravessa para o worker — e sairia errada em silêncio —, por isso é recusada aqui.
 * Limite residual: lógica que só divirja fora dos pares de prova (ex.: «a partir da página 40»)
 * passa sem ser vista.
 */
function modeloDoRender(tipo: string, render: RenderPagina): string {
  const modelo = chamarRender(render, MARCA_PAGINA, MARCA_TOTAL);
  if (typeof modelo !== 'string') throw new Error(`arvore-pdf: o render de <${tipo}> tem de devolver texto`);
  for (const [pagina, total] of PROVAS) {
    const real = chamarRender(render, pagina, total);
    if (real !== preencher(modelo, pagina, total)) {
      throw new Error(
        `arvore-pdf: o render de <${tipo}> faz contas ou decisões com pageNumber/totalPages ` +
          `(com ${pagina} de ${total} devolve ${JSON.stringify(real)}); só é aceite interpolação de texto`,
      );
    }
  }
  return modelo;
}

function serializarProps(tipo: string, props: Record<string, unknown>): Record<string, unknown> {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(props)) {
    if (k === 'children' || v === undefined) continue;
    if (typeof v === 'function') {
      if (k !== 'render') throw new Error(`arvore-pdf: prop-função «${k}» em <${tipo}> não é serializável`);
      r[k] = { modelo: modeloDoRender(tipo, v as RenderPagina) };
      continue;
    }
    r[k] = v;
  }
  return r;
}

function expandir(no: ReactNode, saida: NoPdf[]): void {
  if (no === null || no === undefined || typeof no === 'boolean') return;
  if (typeof no === 'string' || typeof no === 'number' || typeof no === 'bigint') {
    saida.push(String(no));
    return;
  }
  if (Array.isArray(no)) {
    for (const filho of no) expandir(filho as ReactNode, saida);
    return;
  }
  if (!ehElemento(no)) throw new Error('arvore-pdf: nó não suportado (só elementos, texto e listas)');

  const { type, props } = no;
  if ((type as unknown) === FRAGMENTO) {
    expandir(props.children as ReactNode, saida);
    return;
  }
  if (typeof type === 'string') {
    const c: NoPdf[] = [];
    expandir(props.children as ReactNode, c);
    saida.push({ t: type, p: serializarProps(type, props), c });
    return;
  }
  if (typeof type === 'function') {
    // Componentes-função sem hooks: chamar é render. Classes não existem nos documentos.
    expandir((type as (p: Record<string, unknown>) => ReactNode)(props), saida);
    return;
  }
  throw new Error('arvore-pdf: tipo de elemento não suportado (memo/forwardRef/contexto)');
}

const cederVez = () => new Promise<void>((r) => setImmediate(r));

/**
 * Expande o documento até aos primitivos do react-pdf. A raiz tem de dar um `<Document>`.
 *
 * Mesmo sem layout, expandir é trabalho (formatar milhares de valores): ~220 ms para um
 * balancete de 3000 linhas. Por isso cede a vez ao event loop entre cada filho do
 * `<Document>` (as páginas), e nenhum troço segura o processo mais do que uma página.
 */
export async function serializarArvorePdf(documento: ReactElement): Promise<NoPdf> {
  let raiz: ReactNode = documento;
  // Desembrulha os componentes da raiz até chegar ao primitivo.
  while (ehElemento(raiz) && typeof raiz.type === 'function') {
    raiz = (raiz.type as (p: Record<string, unknown>) => ReactNode)(raiz.props);
  }
  if (!ehElemento(raiz) || raiz.type !== 'DOCUMENT') {
    throw new Error('arvore-pdf: a raiz do documento tem de ser um <Document> do react-pdf');
  }
  const filhos: ReactNode[] = [];
  const achatar = (n: ReactNode): void => {
    if (Array.isArray(n)) n.forEach((x) => achatar(x as ReactNode));
    else if (ehElemento(n) && (n.type as unknown) === FRAGMENTO) achatar(n.props.children as ReactNode);
    else filhos.push(n);
  };
  achatar(raiz.props.children as ReactNode);
  const c: NoPdf[] = [];
  for (const filho of filhos) {
    expandir(filho, c);
    await cederVez();
  }
  return { t: 'DOCUMENT', p: serializarProps('DOCUMENT', raiz.props), c };
}
