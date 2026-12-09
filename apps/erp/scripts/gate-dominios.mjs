#!/usr/bin/env node
/**
 * Gate CI: fronteira entre domínios (ADR-0024 §1, #707 ARQ-01).
 *
 * Um ficheiro em `src/server/services/<A>/` (fora de `__tests__`) só pode importar de
 * `src/server/services/<B>/`, com B ≠ A, um CONTRATO PUBLICADO:
 *   - o `index.ts` do domínio (`@/server/services/<B>` ou `.../<B>/index`);
 *   - um ficheiro `*.interface.ts` (em qualquer subpasta de B);
 *   - um dos pontos de entrada dos contratos A e D, na LISTA_BRANCA abaixo (ADR-0024 §1).
 *
 * Cobre imports relativos (`../financas/x`) e por alias (`@/server/services/financas/x`), em
 * `import … from`, `import '…'`, `export … from` e `import('…')`.
 *
 * `import type` CONTA. O ADR-0024 não abre excepção para tipos, e um tipo importado de um ficheiro
 * interno é acoplamento à forma interna do outro domínio: se o tipo é do contrato, mora no
 * `*.interface.ts` ou no `index.ts`.
 *
 * Violações que já existiam quando o gate nasceu estão em EXCECOES, cada uma com o motivo. Uma
 * violação NOVA falha; uma excepção declarada que já não aconteça (lista morta) também falha —
 * retira-a daqui no mesmo pull request que a corrige.
 *
 * SENTIDOS_PROIBIDOS vai mais longe: entre esses dois domínios NENHUM import é aceite — nem o
 * `index.ts`, nem um `*.interface.ts`, nem a lista branca — e EXCECOES não o pode desculpar (uma
 * entrada nesse sentido falha por si). É o que impede um ciclo de voltar (#744: finanças → comercial).
 *
 * Raiz: argumento 1, ou `GATE_DOMINIOS_ROOT`, ou o `cwd` (a pasta `apps/erp`). A função
 * `verificarFronteiraDominios(raiz)` é pura (lê o disco, não sai do processo) para os testes em
 * caixa preta numa árvore temporária.
 *
 * Exit code 0 = OK; 1 = violações encontradas.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * ADR-0024 §1: os quatro pontos de entrada dos contratos A (inventário) e D (finanças), importados
 * directamente pelos consumidores. Acrescentar uma entrada exige justificação escrita em revisão.
 */
export const LISTA_BRANCA = [
  'inventario/stock.service', // contrato A: entradaStock, baixarStock, reservarStock…
  'financas/caixa.service', // contrato D: registarMovimentoCaixa
  'financas/faturacao.service', // contrato D: emitirDocumentoEmTx, proximoNumeroSerie
  'financas/contabilidade.service', // contrato D: registarLancamentoContabilistico
];

/**
 * Sentidos proibidos, `origem → [destinos]` (domínios). #744 (ARQ-02): finanças não conhece o
 * comercial — o que o caixa e a faturação precisam do POS e da ficha do cliente chega por ganchos
 * (`financas/ganchos.interface.ts`), registados pela composição (`src/server/composicao.ts`).
 */
export const SENTIDOS_PROIBIDOS = {
  financas: ['comercial'],
};

function sentidoProibido(dominioOrigem, dominioDestino) {
  return (SENTIDOS_PROIBIDOS[dominioOrigem] ?? []).includes(dominioDestino);
}

/**
 * Violações conhecidas à data do gate, `origem → destino` (caminhos a partir de
 * `src/server/services/`, sem extensão). Cada uma é dívida a pagar: corrigir e retirar daqui.
 */
export const EXCECOES = {
  // resolverContaMeioPagamento ainda não está publicado no contrato D (financas/index.ts).
  'comercial/venda.service → financas/meio-pagamento.service':
    'venda POS resolve a conta do meio de pagamento (ADR-0041); por publicar no contrato D (#707)',
  'compras/conta-pagar.service → financas/meio-pagamento.service':
    'pagamento a fornecedor resolve a conta do meio; por publicar no contrato D (#707)',
  'pessoas-projetos/payroll.service → financas/meio-pagamento.service':
    'pagamento de salários resolve a conta do meio; por publicar no contrato D (#707)',
  // Leitores de período: o filtro dos lançamentos de fecho/abertura (ADR-0035) não está no contrato D.
  'reconciliacao/importacao.service → financas/fora-de-fecho-e-abertura':
    'exclui fecho/abertura (ADR-0035) ao importar o extracto; por publicar no contrato D (#707)',
  'reconciliacao/reconciliacao.service → financas/fora-de-fecho-e-abertura':
    'exclui fecho/abertura (ADR-0035) na reconciliação; por publicar no contrato D (#707)',
  // Exportação/documentos da plataforma lêem serviços de domínio que não têm contrato publicado.
  'plataforma/documentos.service → comercial/cliente.service':
    'documentos lêem o cliente; cliente.service fora do index de comercial (#707)',
  'plataforma/export.service → comercial/cliente.service':
    'exportação lista clientes; cliente.service fora do index de comercial (#707)',
  'plataforma/export.service → pessoas-projetos/producao.service':
    'exportação lista ordens de produção; pessoas-projetos sem index.ts (ADR-0025) (#707)',
};

const RE_IMPORT =
  /(?:\bimport\s+(?:type\s+)?[^;'"]*?\s+from\s*|\bexport\s+(?:type\s+)?(?:\*|\{[\s\S]*?\})(?:\s+as\s+\w+)?\s+from\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;

function listarFicheiros(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const nome of readdirSync(dir)) {
    if (nome === '__tests__' || nome === 'node_modules') continue;
    const p = join(dir, nome);
    if (statSync(p).isDirectory()) out.push(...listarFicheiros(p));
    else if (/\.tsx?$/.test(nome) && !/\.(test|spec)\.tsx?$/.test(nome)) out.push(p);
  }
  return out;
}

/** Caminho do alvo relativo a `services/`, sem extensão; `null` se não cair em services/. */
function alvoEmServicos(especificador, ficheiro, src, servicos) {
  let abs;
  if (especificador.startsWith('@/')) abs = join(src, especificador.slice(2));
  else if (especificador.startsWith('.')) abs = resolve(dirname(ficheiro), especificador);
  else return null;
  const rel = relative(servicos, abs);
  if (rel.startsWith('..') || rel === '' || rel.startsWith(sep)) return null;
  return rel.split(sep).join('/').replace(/\.(tsx?|js|mjs)$/, '');
}

function permitido(dominioDestino, alvo) {
  if (alvo === dominioDestino || alvo === `${dominioDestino}/index`) return true;
  if (alvo.endsWith('.interface')) return true;
  return LISTA_BRANCA.includes(alvo);
}

/**
 * @param {string} raiz pasta com `src/server/services/` (normalmente `apps/erp`)
 * @param {Record<string,string>} [excecoes]
 * @returns {{ violacoes: {ficheiro:string, linha:number, origem:string, destino:string, sentidoProibido?:true}[],
 *            mortas: string[], proibidasNasExcecoes: string[], analisados: number }}
 */
export function verificarFronteiraDominios(raiz, excecoes = EXCECOES) {
  const src = join(raiz, 'src');
  const servicos = join(src, 'server', 'services');
  const violacoes = [];
  const vistas = new Set();
  let analisados = 0;

  for (const dominio of existsSync(servicos) ? readdirSync(servicos) : []) {
    const dirDominio = join(servicos, dominio);
    if (dominio === '__tests__' || !statSync(dirDominio).isDirectory()) continue;
    for (const ficheiro of listarFicheiros(dirDominio)) {
      analisados++;
      const conteudo = readFileSync(ficheiro, 'utf8');
      const origem = relative(servicos, ficheiro).split(sep).join('/').replace(/\.tsx?$/, '');
      for (const m of conteudo.matchAll(RE_IMPORT)) {
        const alvo = alvoEmServicos(m[1], ficheiro, src, servicos);
        if (!alvo) continue;
        const dominioDestino = alvo.split('/')[0];
        if (dominioDestino === dominio || dominioDestino === '__tests__') continue;
        const dirDestino = join(servicos, dominioDestino);
        if (!existsSync(dirDestino) || !statSync(dirDestino).isDirectory()) continue; // ex.: services/types.ts
        if (sentidoProibido(dominio, dominioDestino)) {
          // Nem contrato publicado nem EXCECOES: o sentido inteiro está fechado.
          const linha = conteudo.slice(0, m.index).split('\n').length;
          violacoes.push({
            ficheiro: relative(raiz, ficheiro).split(sep).join('/'),
            linha,
            origem,
            destino: alvo,
            sentidoProibido: true,
          });
          continue;
        }
        if (permitido(dominioDestino, alvo)) continue;
        const chave = `${origem} → ${alvo}`;
        if (chave in excecoes) {
          vistas.add(chave);
          continue;
        }
        const linha = conteudo.slice(0, m.index).split('\n').length;
        violacoes.push({ ficheiro: relative(raiz, ficheiro).split(sep).join('/'), linha, origem, destino: alvo });
      }
    }
  }
  const proibidasNasExcecoes = Object.keys(excecoes).filter((k) => {
    const [o, d] = k.split(' → ');
    return sentidoProibido(o.split('/')[0], (d ?? '').split('/')[0]);
  });
  const mortas = Object.keys(excecoes).filter((k) => !vistas.has(k) && !proibidasNasExcecoes.includes(k));
  return { violacoes, mortas, proibidasNasExcecoes, analisados };
}

const executadoDirectamente = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (executadoDirectamente) {
  const raiz = resolve(process.argv[2] ?? process.env.GATE_DOMINIOS_ROOT ?? process.cwd());
  const { violacoes, mortas, proibidasNasExcecoes, analisados } = verificarFronteiraDominios(raiz);

  for (const v of violacoes) {
    const dominio = v.destino.split('/')[0];
    const porque = v.sentidoProibido
      ? `sentido proibido ${v.origem.split('/')[0]} → ${dominio}, sem excepção possível`
      : `domínio ${dominio}`;
    console.error(`  BLOCKER ${v.ficheiro}:${v.linha}  →  importa ${v.destino} (${porque})`);
  }
  for (const k of mortas) {
    console.error(`  BLOCKER excepção morta em EXCECOES: ${k} — o import já não existe; retire-a do gate.`);
  }
  for (const k of proibidasNasExcecoes) {
    console.error(`  BLOCKER excepção num sentido proibido (SENTIDOS_PROIBIDOS): ${k} — retire-a do gate.`);
  }
  if (violacoes.length || mortas.length || proibidasNasExcecoes.length) {
    console.error(
      `\n${violacoes.length} import(s) através da fronteira, ${mortas.length} excepção(ões) morta(s) e ` +
        `${proibidasNasExcecoes.length} excepção(ões) num sentido proibido.` +
        '\nRESOLUÇÃO: importe do index.ts do domínio ou de um *.interface.ts; se a função não está publicada,' +
        '\npublique-a no contrato do domínio dono (ADR-0024 §1). EXCECOES não se alarga por conveniência.' +
        '\nNum sentido proibido nem isso: inverta a dependência (gancho declarado na origem e registado' +
        '\npela composição, como `financas/ganchos.interface.ts` ← `src/server/composicao.ts`, #744).',
    );
    process.exit(1);
  }
  console.log(
    `  OK ${analisados} ficheiros de serviços; nenhum import fora dos contratos publicados ` +
      `(${Object.keys(EXCECOES).length} excepção(ões) declarada(s)).`,
  );
}
