/**
 * Fixture do verificador da #713 (não é teste: o vitest só recolhe `*.test.ts`).
 *
 * Um balancete com `n` linhas MOSTRADAS — por classe, uma agregadora, folhas e um subtotal —,
 * no formato `DadosBalancetePdf` de `balancete-pdf.tsx`. Nomes distintos e valores com cêntimos
 * distintos, para que a comparação de texto entre dois PDF não passe por coincidência.
 */
import { Prisma, type ClassePGC } from '@prisma/client';
import type { LinhaHierarquica, TotaisBV } from '@/server/services/financas/balancete-verificacao';
import { MAX_LINHAS_PDF_BALANCETE } from '@/lib/documents/balancete-paginas';

const D = (v: string | number) => new Prisma.Decimal(v);
const CAMPOS = ['movD', 'movC', 'acumD', 'acumC', 'saldoDevedor', 'saldoCredor'] as const;
const zero = (): TotaisBV => ({ movD: D(0), movC: D(0), acumD: D(0), acumC: D(0), saldoDevedor: D(0), saldoCredor: D(0) });

export const ENTIDADE = { nome: 'Mercearia Verificador Lda', nuit: '400713713' };
export const EMISSAO = { em: new Date('2026-12-09T08:00:00.000Z'), por: 'Verificador 713' };

function somar(ls: LinhaHierarquica[]): TotaisBV {
  const r = zero();
  for (const l of ls) {
    if (!(l.tipo === 'CONTA' && !l.agregadora)) continue;
    for (const k of CAMPOS) r[k] = r[k].plus(l[k]);
  }
  return r;
}

function conta(i: number, classe: ClassePGC, nivel: number, agregadora: boolean, v: TotaisBV): LinhaHierarquica {
  return {
    conta: {
      id: `v713-${i}`,
      codigo: `${classe.slice(-1)}${String(i).padStart(5, '0')}`,
      nome: `Conta verificador ${String(i).padStart(5, '0')} q`,
      classe,
      natureza: 'DEVEDORA',
      nivel,
      contaMaeId: null,
      aceitaLancamento: !agregadora,
    },
    implicita: false,
    ...v,
    contraNatureza: false,
    tipo: 'CONTA',
    nivel,
    agregadora,
    classe,
    maeMostradaId: null,
    profundidade: nivel - 1,
  } as LinhaHierarquica;
}

/** `n` linhas mostradas (por omissão o tecto do PDF interactivo, 3000). */
export function dadosBalancete(n: number = MAX_LINHAS_PDF_BALANCETE) {
  const classes: ClassePGC[] = ['CLASSE_1', 'CLASSE_2', 'CLASSE_3', 'CLASSE_4', 'CLASSE_6', 'CLASSE_7'];
  const porClasse = Math.floor(n / classes.length);
  const linhas: LinhaHierarquica[] = [];
  let i = 0;
  for (const [ci, classe] of classes.entries()) {
    const alvo = ci === classes.length - 1 ? n - linhas.length : porClasse;
    const folhas: LinhaHierarquica[] = [];
    for (let j = 0; j < alvo - 2; j++) {
      i += 1;
      const a = (1000 + i * 37.11).toFixed(2);
      const b = (i % 5 === 0 ? 0 : 200 + i * 3.07).toFixed(2);
      folhas.push(
        conta(i, classe, 2, false, {
          movD: D(a), movC: D(b), acumD: D((Number(a) * 2).toFixed(2)), acumC: D(b),
          saldoDevedor: D(i % 2 ? a : 0), saldoCredor: D(i % 2 ? 0 : b),
        }),
      );
    }
    const s = somar(folhas);
    i += 1;
    linhas.push(conta(i, classe, 1, true, s), ...folhas, {
      conta: null, implicita: false, ...s, contraNatureza: false,
      tipo: 'SUBTOTAL_CLASSE', nivel: 1, agregadora: false, classe, maeMostradaId: null, profundidade: 0,
    } as LinhaHierarquica);
  }
  return {
    entidade: ENTIDADE,
    exercicio: '2026',
    periodoInicial: 1,
    periodoFinal: 12,
    incluir13: false,
    tipo: 'AMBOS' as const,
    filtros: '',
    filtrosTiramLinhas: false,
    linhas,
    totais: somar(linhas),
    equilibrio: { movimento: true, acumulado: true, saldo: true },
  };
}

/** Número de páginas físicas (`/Type /Page`, não `/Pages`). */
export function paginasFisicas(pdf: Uint8Array): number {
  return (Buffer.from(pdf).toString('latin1').match(/\/Type\s*\/Page(?!s)\b/g) ?? []).length;
}

/**
 * Troços de texto de TODOS os streams, stream a stream. O `trocosDoPdf` de `pdf-texto.ts`, sobre
 * o PDF inteiro, salta streams (a regex volta a casar o «stream» do «endstream»); isolar cada
 * stream antes — como faz o `textoPorPagina` do oráculo #286 — vê-os todos.
 */
export function trocosPorStream(pdf: Uint8Array, trocos: (b: Uint8Array) => string[]): string[] {
  return streamsDeTexto(pdf, trocos).flat();
}

/**
 * Os troços de cada stream com texto, um array por stream. O pdfkit não garante a mesma ORDEM
 * dos streams de conteúdo entre dois renders (no worker e em processo saem por outra ordem), por
 * isso a paridade compara o multiconjunto dos streams — cada stream de página leva o seu
 * «Página x de N», logo isto é a comparação página a página.
 */
export function streamsDeTexto(pdf: Uint8Array, trocos: (b: Uint8Array) => string[]): string[][] {
  const buf = Buffer.from(pdf);
  const bruto = buf.toString('latin1');
  const out: string[][] = [];
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(bruto))) {
    const ini = m.index + m[0].length;
    const fim = bruto.indexOf('endstream', ini);
    if (fim < 0) break;
    const isolado = Buffer.concat([Buffer.from('stream\n', 'latin1'), buf.subarray(ini, fim), Buffer.from('endstream', 'latin1')]);
    const t = trocos(new Uint8Array(isolado));
    if (t.length > 0) out.push(t);
    re.lastIndex = fim + 'endstream'.length;
  }
  return out;
}
