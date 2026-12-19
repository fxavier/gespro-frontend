/**
 * Issue #925 — a exportação integral leva os ficheiros carregados e sai em streaming.
 *
 * Contrato de `exportacaoIntegralEmStream(tenantId, agora)` → `ReadableStream<Uint8Array>` (ZIP):
 *   - cada objecto sob `prefixoTenant(tenantId)` entra em `documentos/<key>`, com os bytes exactos;
 *     nada de outro tenant; o `manifesto.json` lista-os em `documentos` (key, ficheiro, bytes);
 *   - os CSV de `dados/` continuam lá (a base aqui é dobrada e vazia: só cabeçalhos);
 *   - contrapressão: sem leitor, o produtor não lê os objectos todos; cancelado, pára;
 *   - memória: exportar N MB de anexos não faz a memória viva crescer N MB (medido com `gc()`).
 *
 * Base dobrada (uma transacção cujos delegados devolvem `[]`); armazenamento `local` REAL, numa
 * pasta temporária.
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';

vi.mock('@/server/db/client', () => {
  const tx = new Proxy(
    {},
    {
      get: (_t, prop) => {
        if (prop === '$executeRaw') return async () => 0;
        return { findMany: async () => [] };
      },
    },
  );
  return { prismaBase: { $transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) } };
});

import { guardarObjetoLocal } from '@/lib/storage/objeto/local';
import { getObjectStorage } from '@/lib/storage/objeto';
import { exportacaoIntegralEmStream } from '../exportacao-integral.service';

// Dezenas de MB pelo disco: com a máquina carregada, o tecto de 5 s não chega.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

let dir: string;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gespro-exp-925-'));
  process.env.STORAGE_DRIVER = 'local';
  process.env.STORAGE_LOCAL_DIR = dir;
});
afterAll(() => fs.rm(dir, { recursive: true, force: true }));

async function lerTudo(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const partes: Uint8Array[] = [];
  let total = 0;
  const leitor = stream.getReader();
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    partes.push(value);
    total += value.length;
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Manifesto {
  tenantId: string;
  modelos: Array<{ modelo: string; ficheiro: string; linhas: number }>;
  documentos: Array<{ key: string; ficheiro: string; bytes: number }>;
}

describe('#925 — ficheiros carregados no ZIP', () => {
  it('cada objecto do tenant em documentos/<key>, com os bytes exactos, e nada do outro tenant', async () => {
    const t = 't-925-a';
    const objectos: Record<string, Uint8Array> = {
      [`tenant/${t}/fornecedor/f1/u1-contrato.pdf`]: new TextEncoder().encode('%PDF-1.7 contrato'),
      [`tenant/${t}/colaborador/c1/u2-bi.pdf`]: new Uint8Array(randomBytes(70_000)),
      [`tenant/${t}/encerramento/e1/balanco.pdf`]: new TextEncoder().encode('%PDF-1.7 balanco'),
    };
    for (const [k, b] of Object.entries(objectos)) await guardarObjetoLocal(k, b, 'application/pdf');
    await guardarObjetoLocal('tenant/t-925-b/fornecedor/f9/u9-outro.pdf', new TextEncoder().encode('outro'), 'application/pdf');

    const ficheiros = unzipSync(await lerTudo(exportacaoIntegralEmStream(t, new Date('2026-12-18T10:00:00Z'))));

    for (const [k, b] of Object.entries(objectos)) {
      expect(ficheiros[`documentos/${k}`], `documentos/${k}`).toEqual(b);
    }
    const nomes = Object.keys(ficheiros);
    expect(nomes.filter((n) => n.startsWith('documentos/')).sort()).toEqual(
      Object.keys(objectos).map((k) => `documentos/${k}`).sort(),
    );
    expect(nomes.some((n) => n.endsWith('.ct')), 'sidecars não entram').toBe(false);

    const manifesto = JSON.parse(strFromU8(ficheiros['manifesto.json'])) as Manifesto;
    expect(manifesto.tenantId).toBe(t);
    expect(manifesto.documentos.map((d) => d.key).sort()).toEqual(Object.keys(objectos).sort());
    for (const d of manifesto.documentos) {
      expect(d.ficheiro).toBe(`documentos/${d.key}`);
      expect(d.bytes).toBe(objectos[d.key].length);
    }
    // Os CSV continuam: um por modelo, com cabeçalho.
    expect(manifesto.modelos.length).toBeGreaterThan(50);
    for (const m of manifesto.modelos) expect(ficheiros[m.ficheiro], m.ficheiro).toBeDefined();
    expect(ficheiros['LEIAME.txt']).toBeDefined();
  });

  it('tenant sem ficheiros → manifesto.documentos vazio', async () => {
    const ficheiros = unzipSync(await lerTudo(exportacaoIntegralEmStream('t-925-vazio')));
    const manifesto = JSON.parse(strFromU8(ficheiros['manifesto.json'])) as Manifesto;
    expect(manifesto.documentos).toEqual([]);
    expect(Object.keys(ficheiros).some((n) => n.startsWith('documentos/'))).toBe(false);
  });
});

describe('#925 — streaming com contrapressão', () => {
  const t = 't-925-stream';
  const N = 24;
  beforeAll(async () => {
    for (let i = 0; i < N; i++) {
      await guardarObjetoLocal(`tenant/${t}/ativo/a${i}/u-${i}.pdf`, randomBytes(512 * 1024), 'application/pdf');
    }
  });

  let lidos: string[];
  beforeEach(() => {
    lidos = [];
    const storage = getObjectStorage();
    const original = storage.get.bind(storage);
    vi.spyOn(storage, 'get').mockImplementation(async (key: string) => {
      lidos.push(key);
      return original(key);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('sem leitor, o produtor pára depois de encher o buffer — não lê os objectos todos', async () => {
    const stream = exportacaoIntegralEmStream(t);
    await esperar(300);
    expect(lidos.length, `objectos lidos sem ninguém a consumir: ${lidos.length}`).toBeLessThan(N / 2);
    // E consumido, chega ao fim com todos.
    const ficheiros = unzipSync(await lerTudo(stream));
    expect(Object.keys(ficheiros).filter((n) => n.startsWith('documentos/'))).toHaveLength(N);
  });

  it('cancelado pelo leitor, deixa de ler objectos', async () => {
    const stream = exportacaoIntegralEmStream(t);
    const leitor = stream.getReader();
    await leitor.read();
    await leitor.cancel();
    await esperar(100);
    const depoisDeCancelar = lidos.length;
    await esperar(300);
    expect(lidos.length).toBe(depoisDeCancelar);
    expect(lidos.length).toBeLessThan(N / 2);
  });
});

describe('#925 — memória medida', () => {
  const t = 't-925-memoria';
  const N = 48;
  const TAMANHO = 1024 * 1024;

  beforeAll(async () => {
    for (let i = 0; i < N; i++) {
      await guardarObjetoLocal(`tenant/${t}/fornecedor/f${i}/u-${i}.pdf`, randomBytes(TAMANHO), 'application/pdf');
    }
  });

  it(`exportar ${N} MB de anexos não faz a memória viva crescer na mesma proporção`, async () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const viva = () => {
      gc();
      const m = process.memoryUsage();
      return m.heapUsed + m.arrayBuffers;
    };

    // Crescimento = a maior subida de uma amostra acima do mínimo das anteriores. Nem a amostra antes
    // de começar nem o máximo − mínimo servem: o processo do vitest liberta memória alheia a meio
    // (lixo da preparação, de outros testes), e uma descida não é crescimento.
    const amostras: number[] = [];
    let total = 0;
    let desdeAmostra = 0;
    const leitor = exportacaoIntegralEmStream(t).getReader();
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      total += value.length; // o leitor deita fora o que lê (como a resposta HTTP)
      desdeAmostra += value.length;
      if (desdeAmostra >= 2 * TAMANHO) {
        desdeAmostra = 0;
        amostras.push(viva());
      }
    }
    amostras.push(viva());

    expect(total).toBeGreaterThan(N * TAMANHO);
    expect(amostras.length).toBeGreaterThan(N / 4);
    let minimo = Infinity;
    let crescimento = 0;
    for (const a of amostras) {
      minimo = Math.min(minimo, a);
      crescimento = Math.max(crescimento, a - minimo);
    }
    const mb = (b: number) => (b / TAMANHO).toFixed(1);
    // Um leitor que retivesse o que lê (ou um ZIP montado em memória) cresce ~1 MB por MB exportado.
    expect(crescimento, `memória viva cresceu ${mb(crescimento)} MB para ${mb(total)} MB exportados`).toBeLessThan(
      (N * TAMANHO) / 4,
    );
  }, 60_000);
});
