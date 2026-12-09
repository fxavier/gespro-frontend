/**
 * Trabalho de CPU fora do event loop, com tecto GLOBAL por processo (#713, PERF-06).
 *
 * O layout do `@react-pdf/renderer` e a escrita do XLSX são CPU síncrona: um balancete de 3000
 * linhas em PDF segurava o processo ~11 s — POS, webhooks e `/api/health` parados. Cada tipo de
 * trabalho tem um `worker_threads` próprio (um ficheiro `.mjs` simples, FORA do bundler) e um
 * semáforo próprio, por processo — não por utilizador nem por rota, ao contrário do
 * `limitarExportacao`:
 *
 * - no máximo `<PREFIXO>_CONCORRENCIA` trabalhos em simultâneo (omissão 1);
 * - os seguintes esperam até `<PREFIXO>_ESPERA_MS` e depois recebem 503 com a mensagem do tipo;
 * - um trabalho que passe de `<PREFIXO>_TECTO_MS` mata o worker, que renasce no pedido seguinte.
 *
 * Os workers ficam vivos entre pedidos (carregar o react-pdf custa centenas de ms) e com
 * `unref()` quando parados, para não segurarem o fim do processo.
 *
 * Standalone: o worker é lançado por caminho a partir do `process.cwd()` — o `server.js` do
 * standalone faz `chdir` para `apps/erp`, e o `next dev` e o vitest correm em `apps/erp` — e o
 * ficheiro entra no output por `outputFileTracingIncludes` (`next.config.ts`). Os pacotes que
 * os workers importam têm de ser externos ao bundler (`serverExternalPackages` ou a lista por
 * omissão do Next), senão não existem no `node_modules` do standalone.
 *
 * Protocolo: o worker recebe `{ id, dados }` e responde `{ id, ok: true, resultado: Uint8Array }`
 * (transferido) ou `{ id, ok: false, erro }`.
 */
import 'server-only';
import path from 'node:path';
import type { Worker } from 'node:worker_threads';
import { AppError } from '@/lib/errors';

/**
 * O construtor `Worker` vem do `process.getBuiltinModule`, não de um `import`, de propósito: o
 * Turbopack analisa `new Worker(x)` de `node:worker_threads` como referência a módulo e, com um
 * caminho dinâmico, tenta empacotar o projecto inteiro — o `next build` falha com «Unknown module
 * type» em `docker-entrypoint.sh`, migrações SQL… (o comentário `turbopackIgnore` não chega).
 */
function construtorWorker(): typeof Worker {
  return process.getBuiltinModule('node:worker_threads').Worker;
}

export interface TipoTrabalho {
  /** Caminho do worker relativo a `apps/erp/src/lib` (a raiz do processo é `apps/erp`). */
  worker: string;
  /** Prefixo das variáveis de ambiente (`<PREFIXO>_CONCORRENCIA`, `_ESPERA_MS`, `_TECTO_MS`). */
  prefixo: string;
  omissoes: { concorrencia: number; esperaMs: number; tectoMs: number };
  /** 503 quando a espera pela vez se esgota. */
  ocupado: { codigo: string; mensagem: string };
  /** 503 quando o trabalho passa do tecto. */
  demorado: { codigo: string; mensagem: string };
}

function inteiroDoAmbiente(nome: string, omissao: number): number {
  const n = Number(process.env[nome]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : omissao;
}

interface Resposta {
  id: number;
  ok: boolean;
  resultado?: Uint8Array;
  erro?: string;
}

class Ranhura {
  private worker: Worker | null = null;
  private seq = 0;

  constructor(private readonly tipo: TipoTrabalho) {}

  private obter(): Worker {
    if (this.worker) return this.worker;
    const W = construtorWorker();
    // Com o prefixo estático `src/lib` o rastreio do Turbopack fica nessa pasta em vez de avisar
    // que o projecto inteiro vai para o standalone.
    const w = new W(path.join(process.cwd(), 'src', 'lib', this.tipo.worker));
    w.unref();
    const morrer = () => {
      if (this.worker === w) this.worker = null;
    };
    w.on('error', morrer);
    w.on('exit', morrer);
    this.worker = w;
    return w;
  }

  executar(dados: unknown, tectoMs: number): Promise<Uint8Array> {
    const w = this.obter();
    const id = ++this.seq;
    return new Promise<Uint8Array>((resolve, reject) => {
      const limpar = () => {
        clearTimeout(relogio);
        w.off('message', aoResponder);
        w.off('error', aoFalhar);
        w.off('exit', aoSair);
        w.unref();
      };
      const aoResponder = (r: Resposta) => {
        if (r.id !== id) return;
        limpar();
        if (r.ok && r.resultado) resolve(r.resultado);
        else reject(new Error(`Falha no worker ${this.tipo.worker}: ${r.erro ?? 'desconhecida'}`));
      };
      const aoFalhar = (e: Error) => {
        limpar();
        reject(e);
      };
      const aoSair = (codigo: number) => {
        limpar();
        reject(new Error(`O worker ${this.tipo.worker} terminou (código ${codigo})`));
      };
      const relogio = setTimeout(() => {
        limpar();
        if (this.worker === w) this.worker = null;
        void w.terminate();
        reject(new AppError(this.tipo.demorado.codigo, this.tipo.demorado.mensagem, 503));
      }, tectoMs);
      w.on('message', aoResponder);
      w.on('error', aoFalhar);
      w.on('exit', aoSair);
      // Ocupado: segura o processo até à resposta, como um pedido em curso.
      w.ref();
      w.postMessage({ id, dados });
    });
  }
}

interface Fila {
  livres: Ranhura[];
  espera: Array<(r: Ranhura) => void>;
  total: number;
}

// Um só semáforo por tipo e por PROCESSO (o Turbopack pode duplicar o módulo entre chunks, #714).
const _g = globalThis as typeof globalThis & { __gespro_trabalho_isolado?: Map<string, Fila> };
function fila(tipo: TipoTrabalho): Fila {
  const filas = (_g.__gespro_trabalho_isolado ??= new Map());
  let f = filas.get(tipo.worker);
  if (!f) {
    f = { livres: [], espera: [], total: 0 };
    filas.set(tipo.worker, f);
  }
  return f;
}

function adquirir(tipo: TipoTrabalho): Promise<Ranhura> {
  const f = fila(tipo);
  const livre = f.livres.pop();
  if (livre) return Promise.resolve(livre);
  if (f.total < inteiroDoAmbiente(`${tipo.prefixo}_CONCORRENCIA`, tipo.omissoes.concorrencia)) {
    f.total += 1;
    return Promise.resolve(new Ranhura(tipo));
  }
  return new Promise<Ranhura>((resolve, reject) => {
    const entregar = (r: Ranhura) => {
      clearTimeout(relogio);
      resolve(r);
    };
    const relogio = setTimeout(() => {
      const i = f.espera.indexOf(entregar);
      if (i >= 0) f.espera.splice(i, 1);
      reject(new AppError(tipo.ocupado.codigo, tipo.ocupado.mensagem, 503));
    }, inteiroDoAmbiente(`${tipo.prefixo}_ESPERA_MS`, tipo.omissoes.esperaMs));
    f.espera.push(entregar);
  });
}

function libertar(tipo: TipoTrabalho, r: Ranhura): void {
  const f = fila(tipo);
  const seguinte = f.espera.shift();
  if (seguinte) seguinte(r);
  else f.livres.push(r);
}

/** Executa `dados` no worker do `tipo`, sob o semáforo global desse tipo. */
export async function executarIsolado(tipo: TipoTrabalho, dados: unknown): Promise<Uint8Array> {
  const ranhura = await adquirir(tipo);
  try {
    return await ranhura.executar(dados, inteiroDoAmbiente(`${tipo.prefixo}_TECTO_MS`, tipo.omissoes.tectoMs));
  } finally {
    libertar(tipo, ranhura);
  }
}
