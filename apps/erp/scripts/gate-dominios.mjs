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
 * Violações conhecidas à data do gate, `origem → destino` (caminhos a partir de
 * `src/server/services/`, sem extensão). Cada uma é dívida a pagar: corrigir e retirar daqui.
 */
export const EXCECOES = {
  // Dependência circular comercial ↔ finanças: a separar na #744 (ARQ-02).
  'comercial/venda.service → financas/meio-pagamento.service':
    'venda POS resolve a conta do meio de pagamento (ADR-0041); circular comercial↔finanças, #744',
  'financas/caixa.service → comercial/sessao-pos-caixa':
    'fecho de caixa fecha as sessões POS na mesma tx (ordem SessaoPOS → SessaoCaixa); circular, #744',
  'financas/faturacao.service → comercial/historico-transacao':
    'emissão regista o histórico de transacção do cliente na mesma tx; circular comercial↔finanças, #744',
  // resolverContaMeioPagamento ainda não está publicado no contrato D (financas/index.ts).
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
 * @returns {{ violacoes: {ficheiro:string, linha:number, origem:string, destino:string}[],
 *            mortas: string[], analisados: number }}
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
  const mortas = Object.keys(excecoes).filter((k) => !vistas.has(k));
  return { violacoes, mortas, analisados };
}

const executadoDirectamente = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (executadoDirectamente) {
  const raiz = resolve(process.argv[2] ?? process.env.GATE_DOMINIOS_ROOT ?? process.cwd());
  const { violacoes, mortas, analisados } = verificarFronteiraDominios(raiz);

  for (const v of violacoes) {
    console.error(`  BLOCKER ${v.ficheiro}:${v.linha}  →  importa ${v.destino} (domínio ${v.destino.split('/')[0]})`);
  }
  for (const k of mortas) {
    console.error(`  BLOCKER excepção morta em EXCECOES: ${k} — o import já não existe; retire-a do gate.`);
  }
  if (violacoes.length || mortas.length) {
    console.error(
      `\n${violacoes.length} import(s) através da fronteira e ${mortas.length} excepção(ões) morta(s).` +
        '\nRESOLUÇÃO: importe do index.ts do domínio ou de um *.interface.ts; se a função não está publicada,' +
        '\npublique-a no contrato do domínio dono (ADR-0024 §1). EXCECOES não se alarga por conveniência.',
    );
    process.exit(1);
  }
  console.log(
    `  OK ${analisados} ficheiros de serviços; nenhum import fora dos contratos publicados ` +
      `(${Object.keys(EXCECOES).length} excepção(ões) declarada(s)).`,
  );
}
