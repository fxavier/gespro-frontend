/**
 * ORÁCULO — XLSX grande fora do event loop (#713, PERF-06), escrito pelo VERIFICADOR.
 * NUNCA `vitest -u`; um agente de implementação que altere este ficheiro é BLOCKER.
 *
 * Contrato (`toXlsxIsolado`, `exportResponse`):
 *  - abaixo de 20 000 células escreve no fio de quem chama (NÃO usa o worker);
 *  - a partir de 20 000 células vai ao `reporting/xlsx-worker.mjs` pelo semáforo global;
 *  - nos dois casos o livro é o MESMO que o do caminho síncrono (`toXlsx`): mesmas folhas,
 *    mesmo intervalo e, célula a célula, mesmo tipo (`t`), valor (`v`) e formato (`z`) —
 *    incluindo os decimais como número com `#,##0.00` (#300) e o texto lossless > 15 dígitos;
 *  - `exportResponse(ds, 'xlsx')` devolve esse mesmo livro.
 */
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Dataset } from '../dataset';

const espiao = vi.hoisted(() => ({ executar: vi.fn() }));
vi.mock('@/lib/trabalho-isolado', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/trabalho-isolado')>();
  espiao.executar.mockImplementation(real.executarIsolado);
  return { ...real, executarIsolado: espiao.executar };
});

const { toXlsxIsolado } = await import('../xlsx-isolado');
const { toXlsx } = await import('../xlsx');
const { exportResponse } = await import('../index');

const D = (v: string) => new Prisma.Decimal(v);

function dataset(linhas: number, colunas = 8): Dataset {
  const cols = [
    { key: 'codigo', header: 'Código', type: 'text' as const },
    { key: 'nome', header: 'Descrição', type: 'text' as const },
    { key: 'qtd', header: 'Quantidade', type: 'integer' as const },
    { key: 'valor', header: 'Valor', type: 'currency' as const },
    { key: 'taxa', header: 'Taxa', type: 'decimal' as const },
    { key: 'data', header: 'Data', type: 'date' as const },
    { key: 'activo', header: 'Activo', type: 'boolean' as const },
    { key: 'enorme', header: 'Enorme', type: 'decimal' as const },
  ].slice(0, colunas);
  return {
    nome: 'Exportação verificador 713',
    meta: [['Entidade', 'Mercearia Verificador Lda'], ['Gerado', '2026-12-09']],
    colunas: cols,
    linhas: Array.from({ length: linhas }, (_, i) => ({
      codigo: `=${String(i).padStart(6, '0')}`, // texto que parece fórmula (#294)
      nome: `Artigo ç ã ${i}`,
      qtd: i,
      valor: D((i * 13.07 + 0.01).toFixed(2)),
      taxa: i % 7 === 0 ? null : D('16.00'),
      data: new Date(Date.UTC(2026, i % 12, 1 + (i % 27))),
      activo: i % 2 === 0,
      enorme: D('1234567890123456.78'), // > 15 dígitos → texto lossless
    })),
  };
}

function celulas(bytes: Uint8Array) {
  const wb = XLSX.read(bytes, { type: 'array', cellNF: true });
  return {
    folhas: wb.SheetNames,
    porFolha: wb.SheetNames.map((n) => {
      const ws = wb.Sheets[n]!;
      const out: Record<string, { t: unknown; v: unknown; z: unknown }> = {};
      for (const [ref, c] of Object.entries(ws)) {
        if (ref.startsWith('!')) continue;
        const cell = c as XLSX.CellObject;
        out[ref] = { t: cell.t, v: cell.v, z: cell.z };
      }
      return { ref: ws['!ref'], out };
    }),
  };
}

beforeEach(() => {
  espiao.executar.mockClear();
});

describe('XLSX — limiar do worker', () => {
  it('abaixo de 20 000 células (2499 × 8) não usa o worker e dá o livro do caminho síncrono', async () => {
    const ds = dataset(2499);
    expect(ds.linhas.length * ds.colunas.length).toBeLessThan(20_000);
    const isolado = await toXlsxIsolado(ds);
    expect(espiao.executar).not.toHaveBeenCalled();
    expect(celulas(isolado)).toEqual(celulas(toXlsx(ds)));
  }, 60_000);

  it('a partir de 20 000 células (2500 × 8) vai ao worker do XLSX, e o conteúdo é idêntico', async () => {
    const ds = dataset(2500);
    expect(ds.linhas.length * ds.colunas.length).toBe(20_000);
    const isolado = await toXlsxIsolado(ds);
    expect(espiao.executar).toHaveBeenCalledTimes(1);
    expect(espiao.executar.mock.calls[0]![0]).toMatchObject({ worker: 'reporting/xlsx-worker.mjs', prefixo: 'XLSX_ESCRITA' });
    const a = celulas(isolado);
    const b = celulas(toXlsx(ds));
    expect(a.folhas).toEqual(b.folhas);
    expect(a.porFolha[0]!.ref).toBe(b.porFolha[0]!.ref);
    expect(Object.keys(a.porFolha[0]!.out).length).toBeGreaterThan(20_000);
    expect(a).toEqual(b);
    // Âncoras: decimal como número com formato, texto que parece fórmula fica texto, enorme como texto.
    const ws = XLSX.read(isolado, { type: 'array', cellNF: true }).Sheets[a.folhas[0]!]!;
    const linhaDados = 5; // 2 meta + branco + cabeçalho → 1.ª linha de dados é a 5
    expect(ws[`D${linhaDados}`]).toMatchObject({ t: 'n', v: 0.01, z: '#,##0.00' });
    expect(ws[`A${linhaDados}`]).toMatchObject({ t: 's', v: '=000000' });
    expect((ws[`A${linhaDados}`] as XLSX.CellObject).f).toBeUndefined(); // texto, nunca fórmula
    expect(ws[`H${linhaDados}`]).toMatchObject({ t: 's', v: '1234567890123456.78' });
  }, 60_000);

  it('poucas colunas e muitas linhas também conta por células (12 000 × 2 → worker)', async () => {
    const ds = dataset(12_000, 2);
    const isolado = await toXlsxIsolado(ds);
    expect(espiao.executar).toHaveBeenCalledTimes(1);
    expect(celulas(isolado)).toEqual(celulas(toXlsx(ds)));
  }, 60_000);

  it('exportResponse(xlsx) acima do limiar devolve o mesmo livro, pelo worker', async () => {
    const ds = dataset(3000);
    const res = await exportResponse(ds, 'xlsx');
    expect(res.headers.get('Content-Type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(espiao.executar).toHaveBeenCalledTimes(1);
    expect(celulas(bytes)).toEqual(celulas(toXlsx(ds)));
  }, 60_000);
});
