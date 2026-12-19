#!/usr/bin/env node
/**
 * Gate CI: todo o modelo monetário está no trilho de auditoria (ADR-0015 §2, #708).
 *
 * O comentário «Serão adicionados na Wave 2» viveu no `audit-extension.ts` desde a Wave 0 e os
 * modelos nunca entraram, porque nada verificava a intenção. Este gate verifica-a:
 *
 *   Todo o `model` de `prisma/schema/*.prisma` com um campo `Decimal` de dinheiro — escala 2 e
 *   precisão ≥ 12 (`@db.Decimal(18, 2)`, `@db.Decimal(12, 2)`), ou `Decimal` sem `@db.Decimal` —
 *   tem de constar de `AUDIT_MODELS` (`src/server/db/audit-extension.ts`) ou de `EXCECOES`
 *   abaixo, com a razão escrita. Esquecer deixa de chegar para não auditar: é preciso argumentar.
 *
 * Verifica também que a lista não apodrece: uma excepção a um modelo que já não existe, que deixou
 * de ser monetário ou que entretanto entrou em `AUDIT_MODELS` falha; e `AUDITORIA_EXPLICITA` tem de
 * estar contida em `AUDIT_MODELS`.
 *
 * Raiz (a forma de `apps/erp/`): `GATE_AUDITORIA_RAIZ`, senão o 1.º argumento, senão o `cwd`.
 * Exit code 0 = OK; 1 = violações encontradas.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------
// Excepções — modelos com dinheiro que, por decisão escrita, não estão em AUDIT_MODELS.
// ---------------------------------------------------------------------------
const FORA_DO_ADR =
  'documento/movimento comercial fora da lista do ADR-0015 §1 — por decidir em revisão do ADR (#708)';
const CATALOGO = 'preço, limite ou meta de catálogo/configuração — não é documento nem movimento';
const AGREGADO = 'total ou saldo derivado, recalculável a partir dos documentos auditados ou do próprio domínio';
const QUANTIDADE = 'o Decimal(18,2) é quantidade ou medida, não dinheiro';
const PLANEAMENTO = 'orçamento, estimativa ou custo de planeamento — não é documento fiscal nem movimento';
const RH = 'valor de RH fora da remuneração processada (pretensões, intervalos, custos de formação/benefício)';

export const EXCECOES = {
  // comercial
  Cliente: CATALOGO,
  SegmentacaoCliente: AGREGADO,
  HistoricoTransacao: 'ficha do cliente — espelho append-only dos documentos já auditados (#134)',
  SessaoPOS: AGREGADO,
  Venda: FORA_DO_ADR,
  ItemVenda: FORA_DO_ADR,
  PagamentoVenda: FORA_DO_ADR,
  RegraComissao: CATALOGO,
  Vendedor: CATALOGO,
  Encomenda: FORA_DO_ADR,
  ItemEncomenda: FORA_DO_ADR,
  Devolucao: FORA_DO_ADR,
  ItemDevolucao: FORA_DO_ADR,
  Troca: FORA_DO_ADR,
  // compras
  Fornecedor: CATALOGO,
  NivelAprovacao: CATALOGO,
  RequisicaoCompra: FORA_DO_ADR,
  ItemRequisicao: FORA_DO_ADR,
  CotacaoFornecedor: FORA_DO_ADR,
  RespostaItemCotacao: FORA_DO_ADR,
  PedidoCompra: FORA_DO_ADR,
  ItemPedidoCompra: FORA_DO_ADR,
  ContaPagar: FORA_DO_ADR,
  Pagamento: FORA_DO_ADR,
  Servico: CATALOGO,
  TecnicoServico: CATALOGO,
  AgendamentoServico: FORA_DO_ADR,
  ContratoServico: FORA_DO_ADR,
  // finanças — o trilho destes vive nos próprios registos ou não é dinheiro movimentado
  ApuramentoIva: 'apuramento do IVA — append-only, reproduzível a partir dos lançamentos (ADR-0034)',
  LinhaApuramentoIva: 'apuramento do IVA — append-only, reproduzível a partir dos lançamentos (ADR-0034)',
  RegularizacaoInventario: 'regularização de inventário — gera Lancamento auditado (ADR-0042)',
  LinhaRegularizacaoInventario: 'regularização de inventário — gera Lancamento auditado (ADR-0042)',
  PartidaVendaPOSDiferida:
    'partidas congeladas da venda POS por sessão — append-only, cópia do documento selado (#571) que as gera; o fecho da sessão gera o Lancamento (ADR-0057)',
  IntegracaoSessaoPOS: 'prova da integração da sessão POS — append-only, aponta para o Lancamento que a integração gera (ADR-0057)',
  CompromissoTesouraria: PLANEAMENTO,
  // inventário
  Produto: CATALOGO,
  VarianteProduto: CATALOGO,
  Localizacao: QUANTIDADE,
  ReservaStock: QUANTIDADE,
  Ativo: FORA_DO_ADR,
  ManutencaoAtivo: FORA_DO_ADR,
  PecaManutencao: FORA_DO_ADR,
  AmortizacaoCalculo: AGREGADO,
  // operações
  ManutencaoViatura: FORA_DO_ADR,
  Rota: PLANEAMENTO,
  Entrega: FORA_DO_ADR,
  ItemEntrega: FORA_DO_ADR,
  Abastecimento: FORA_DO_ADR,
  // pessoas e projectos
  Cargo: CATALOGO,
  Formacao: RH,
  MembroEquipa: CATALOGO,
  Projeto: PLANEAMENTO,
  OrcamentoProjeto: PLANEAMENTO,
  CategoriaOrcamento: PLANEAMENTO,
  ItemOrcamento: PLANEAMENTO,
  CentroTrabalho: CATALOGO,
  ComponenteBOM: CATALOGO,
  OperacaoRoteiro: CATALOGO,
  OrdemProducao: FORA_DO_ADR,
  ConsumoProducao: FORA_DO_ADR,
  Vaga: RH,
  Candidatura: RH,
  Beneficio: RH,
  BeneficioColaborador: RH,
  // plataforma
  Plano: 'catálogo global de planos — escrito pelo administrador de plataforma, trilho em AuditoriaPlataforma (ADR-0049)',
};

// ---------------------------------------------------------------------------
// Núcleo puro
// ---------------------------------------------------------------------------

/** É dinheiro: escala 2 e precisão ≥ 12, ou `Decimal` sem `@db.Decimal` (o Postgres guarda tudo). */
function campoMonetario(linha) {
  const m = linha.match(/^\s*\w+\s+Decimal\??(?:\s|$)(.*)$/);
  if (!m) return false;
  const db = m[1].match(/@db\.Decimal\(\s*(\d+)\s*,\s*(\d+)\s*\)/);
  if (!db) return true;
  return Number(db[2]) === 2 && Number(db[1]) >= 12;
}

/** Nomes dos modelos com pelo menos um campo monetário. */
export function modelosMonetarios(schemas) {
  const out = new Set();
  for (const src of schemas) {
    for (const m of src.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
      if (m[2].split('\n').some(campoMonetario)) out.add(m[1]);
    }
  }
  return out;
}

/** Nomes de todos os modelos. */
function todosOsModelos(schemas) {
  return new Set(schemas.flatMap((src) => [...src.matchAll(/^model\s+(\w+)\s*\{/gm)].map((m) => m[1])));
}

/** Os literais de `export const <nome> = new Set<string>([ … ]);`, sem os comentários. */
export function lerConjunto(fonte, nome) {
  const inicio = fonte.indexOf(`export const ${nome} = new Set`);
  if (inicio < 0) return null;
  const fim = fonte.indexOf(']);', inicio);
  const corpo = fonte
    .slice(inicio, fim)
    .split('\n')
    .map((l) => l.replace(/\/\/.*$/, ''))
    .join('\n');
  return new Set([...corpo.matchAll(/'(\w+)'/g)].map((m) => m[1]));
}

/**
 * Verifica a regra. Entrada: os textos dos `.prisma` e do `audit-extension.ts`, e as excepções.
 * Saída: lista de violações (vazia = OK).
 */
export function verificarAuditoria({ schemas, auditExtension, excecoes = EXCECOES }) {
  const violacoes = [];
  const audit = lerConjunto(auditExtension, 'AUDIT_MODELS');
  const explicita = lerConjunto(auditExtension, 'AUDITORIA_EXPLICITA') ?? new Set();
  if (!audit || audit.size === 0) {
    return ['não consegui ler AUDIT_MODELS de src/server/db/audit-extension.ts'];
  }
  const monetarios = modelosMonetarios(schemas);
  const modelos = todosOsModelos(schemas);

  for (const m of [...monetarios].sort()) {
    if (!audit.has(m) && !(m in excecoes)) {
      violacoes.push(`${m}: modelo com dinheiro fora de AUDIT_MODELS e sem excepção declarada`);
    }
  }
  for (const [m, motivo] of Object.entries(excecoes)) {
    if (!motivo || !String(motivo).trim()) violacoes.push(`${m}: excepção sem motivo escrito`);
    if (!modelos.has(m)) violacoes.push(`${m}: excepção a um modelo que não existe no schema`);
    else if (!monetarios.has(m)) violacoes.push(`${m}: excepção a um modelo que já não tem dinheiro`);
    if (audit.has(m)) violacoes.push(`${m}: está em AUDIT_MODELS e na lista de excepções — retire a excepção`);
  }
  for (const m of explicita) {
    if (!audit.has(m)) violacoes.push(`${m}: está em AUDITORIA_EXPLICITA mas não em AUDIT_MODELS`);
  }
  for (const m of audit) {
    if (!modelos.has(m)) violacoes.push(`${m}: está em AUDIT_MODELS mas não existe no schema`);
  }
  return violacoes;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function main() {
  const raiz = process.env.GATE_AUDITORIA_RAIZ ?? process.argv[2] ?? process.cwd();
  const dirSchema = join(raiz, 'prisma', 'schema');
  const schemas = readdirSync(dirSchema)
    .filter((f) => f.endsWith('.prisma'))
    .map((f) => readFileSync(join(dirSchema, f), 'utf8'));
  const auditExtension = readFileSync(join(raiz, 'src', 'server', 'db', 'audit-extension.ts'), 'utf8');

  const violacoes = verificarAuditoria({ schemas, auditExtension });
  if (violacoes.length > 0) {
    for (const v of violacoes) console.error(`  BLOCKER ${v}`);
    console.error(
      `\n${violacoes.length} violação(ões) do trilho de auditoria (ADR-0015 §2): acrescente o modelo a ` +
        'AUDIT_MODELS (src/server/db/audit-extension.ts) — e, se as escritas forem por `prismaBase` ou em ' +
        'lote, a AUDITORIA_EXPLICITA com `registarAuditoriaEmTx` no serviço — ou declare-o em EXCECOES ' +
        '(scripts/gate-auditoria.mjs), com a razão.',
    );
    process.exit(1);
  }
  console.log(
    `  OK ${modelosMonetarios(schemas).size} modelos com dinheiro, todos em AUDIT_MODELS ou em excepção declarada.`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
