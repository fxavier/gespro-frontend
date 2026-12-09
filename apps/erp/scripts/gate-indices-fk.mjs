#!/usr/bin/env node
/**
 * Gate CI (#711, PERF-01): relação `@relation(fields: [x])` sem índice que comece por `x`.
 *
 * O `include` do Prisma carrega os filhos com `WHERE x IN (...)` — sem `tenantId`. Um índice
 * `(tenantId, x)` não serve (o PG17 não tem skip scan): o plano é um Seq Scan sobre a tabela de
 * todos os tenants, e o custo cresce com o volume GLOBAL. Foi assim com `ItemVenda`, `LinhaFatura`
 * e `PartidaLancamento` (614 ms por venda POS, `perf/explain/q08-*-antes.txt`).
 *
 * Uma relação está coberta quando o modelo tem `@@index`, `@@unique` ou `@@id` cujos primeiros
 * campos são os campos da relação (em qualquer ordem), ou `@id`/`@unique` no campo (relação de um
 * só campo). O resto tem de estar em `EXCECOES`, com o motivo; uma excepção que já não corresponde
 * a uma relação sem índice (morta) também falha o gate — senão a lista só cresce.
 *
 * Uso: node scripts/gate-indices-fk.mjs [dir-do-schema]   (ou GATE_SCHEMA_DIR=...)
 * Exit code 0 = OK; 1 = violações encontradas.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Relações sem índice próprio, de propósito. Chave `Modelo.campo1,campo2`.
 * Motivos possíveis: tabela de catálogo/configuração pequena (o Seq Scan é barato e o
 * índice só custa escrita), baixa cardinalidade, carregada sempre a partir do pai já filtrado por
 * tenant, ou «por medir — #711» (ainda sem medição que justifique o índice).
 */
const POR_MEDIR =
  'por medir — #711: filhos 1-N de fichas (cliente, fornecedor, colaborador, projecto, activo, viatura) ' +
  'fora dos caminhos quentes medidos; indexar quando um EXPLAIN o pedir';
const CATALOGO =
  'catálogo/configuração pequeno por tenant (hierarquias, exercícios e períodos, rubricas): ' +
  'Seq Scan barato, o índice só custaria escrita';
const BAIXA =
  'baixa cardinalidade (séries, categorias, contas bancárias, benefícios): poucos valores distintos, ' +
  'um índice só pela FK não seleccionaria';
const REFERENCIA =
  'referência muitos-para-um a uma entidade mestre: o include segue do filho para o pai pelo PK dele; ' +
  'a leitura inversa é uma listagem com tenantId, servida pelo índice (tenantId, fk) quando existe';

const grupo = (motivo, chaves) => Object.fromEntries(chaves.map((k) => [k, motivo]));

export const EXCECOES = {
  ...grupo(POR_MEDIR, [
    'ContactoCliente.clienteId',
    'HistoricoTransacao.clienteId',
    'EnderecoFornecedor.fornecedorId',
    'ContactoFornecedor.fornecedorId',
    'DocumentoFornecedor.fornecedorId',
    'AvaliacaoFornecedor.fornecedorId',
    'AvaliacaoServico.servicoId',
    'VarianteProduto.produtoId',
    'DocumentoAtivo.ativoId',
    'MovimentacaoAtivo.ativoId',
    'ManutencaoAtivo.ativoId',
    'PecaManutencao.manutencaoId',
    'AmortizacaoCalculo.ativoId',
    'DocumentoViatura.viaturaId',
    'ManutencaoViatura.viaturaId',
    'Checklist.viaturaId',
    'DocumentoMotorista.motoristaId',
    'PontoEntrega.entregaId',
    'Entrega.rotaId',
    'FormacaoAcademica.colaboradorId',
    'ExperienciaProfissional.colaboradorId',
    'DocumentoColaborador.colaboradorId',
    'Ferias.colaboradorId',
    'SolicitacaoFerias.feriasId',
    'Ausencia.colaboradorId',
    'RegistoAssiduidade.colaboradorId',
    'Avaliacao.colaboradorId',
    'CriterioAvaliacao.avaliacaoId',
    'ProjetoEquipa.equipaId',
    'TarefaProjeto.projetoId',
    'TarefaProjeto.tarefaPaiId',
    'ComentarioTarefa.tarefaId',
    'AnexoTarefa.tarefaId',
    'Marco.projetoId',
    'OrcamentoProjeto.projetoId',
    'CategoriaOrcamento.orcamentoProjetoId',
    'ItemOrcamento.categoriaOrcamentoId',
    'RiscoProjeto.projetoId',
    'RegistoQualidade.projetoId',
    'ComunicacaoProjeto.projetoId',
    'Roteiro.estruturaProdutoId',
    'Candidatura.vagaId',
    'Entrevista.candidaturaId',
    'HistoricoCandidatura.candidaturaId',
  ]),
  ...grupo(CATALOGO, [
    'ContaPGC.contaMaeId',
    'PeriodoContabil.exercicioId',
    'ReaberturaPeriodo.periodoId',
    'EncerramentoExercicio.exercicioId',
    'ReaberturaExercicio.exercicioId',
    'ReaberturaExercicio.encerramentoId',
    'AplicacaoResultado.exercicioId',
    'ApuramentoIva.periodoId',
    'RegularizacaoInventario.periodoId',
    'ContaBancaria.contaContabilId',
    'CompromissoTesouraria.rubricaId',
    'MapeamentoContaFluxo.contaId',
    'MapeamentoContaFluxo.rubricaId',
    'Localizacao.localizacaoPaiId',
    'CategoriaAtivo.categoriaPaiId',
    'Departamento.departamentoPaiId',
    'Cargo.departamentoId',
  ]),
  ...grupo(BAIXA, [
    'Fatura.serieDocumentoId',
    'NotaCredito.serieDocumentoId',
    'NotaDebito.serieDocumentoId',
    'Proforma.serieDocumentoId',
    'CotacaoComercial.serieDocumentoId',
    'Produto.categoriaId',
    'Ativo.categoriaId',
    'Ticket.categoriaId',
    'Ticket.equipeId',
    'BeneficioColaborador.beneficioId',
    'ImportacaoExtracto.contaBancariaId',
    'MovimentoBancario.contaBancariaId',
    'MovimentoContabilistico.contaBancariaId',
    'CorrespondenciaBancaria.contaBancariaId',
    'PeriodoReconciliacao.contaBancariaId',
  ]),
  ...grupo(REFERENCIA, [
    'AuditLog.userId',
    'Venda.clienteId',
    'Comissao.regraComissaoId',
    'Lancamento.diarioId',
    'Lancamento.periodoId',
    'PartidaLancamento.contaId',
    'PartidaLancamento.centroCustoId',
    'MovimentoStock.produtoId',
    'MovimentoStock.varianteProdutoId',
    'MovimentoStock.localizacaoOrigemId',
    'MovimentoStock.localizacaoDestinoId',
    'SaldoStock.produtoId',
    'SaldoStock.localizacaoId',
    'ReservaStock.produtoId',
    'ReservaStock.varianteProdutoId',
    'ReservaStock.localizacaoId',
    'Ativo.localizacaoId',
    'MovimentacaoAtivo.localizacaoOrigemId',
    'MovimentacaoAtivo.localizacaoDestinoId',
    'PecaManutencao.produtoId',
    'InventarioFisico.localizacaoId',
    'ContagemInventario.ativoId',
    'ContagemInventario.localizacaoEsperadaId',
    'ContagemInventario.localizacaoEncontradaId',
    'Viatura.motoristaResponsavelId',
    'Atividade.motoristaResponsavelId',
    'Atividade.viaturaId',
    'Rota.viaturaId',
    'Rota.motoristaId',
    'Entrega.viaturaId',
    'Entrega.motoristaId',
    'Abastecimento.viaturaId',
    'Abastecimento.motoristaId',
    'Colaborador.departamentoId',
    'Colaborador.cargoId',
    'Colaborador.supervisorId',
    'Avaliacao.avaliadorId',
    'ParticipanteFormacao.colaboradorId',
    'Payroll.colaboradorId',
    'MembroEquipa.colaboradorId',
    'Timesheet.projetoId',
    'Timesheet.tarefaId',
    'Timesheet.colaboradorId',
    'OperacaoRoteiro.centroTrabalhoId',
    'OrdemProducao.roteiroId',
    'OperacaoOrdem.centroTrabalhoId',
    'OperacaoOrdem.colaboradorId',
    'Candidatura.candidatoId',
    'BeneficioColaborador.colaboradorId',
    'CorrespondenciaBancaria.periodoId',
    'LinhaCorrespondenciaBanco.movimentoBancarioId',
    'LinhaCorrespondenciaContabilidade.movimentoContabilisticoId',
  ]),
};

const SEM_ARGS = /\([^()]*\)/g;

/** Lista de campos de `[a, b(sort: Desc), c]`. */
function campos(lista) {
  return lista
    .replace(SEM_ARGS, '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Extrai os blocos `model X { ... }` de um texto de schema. */
function modelos(texto) {
  const out = [];
  const re = /^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm;
  for (const m of texto.matchAll(re)) out.push({ nome: m[1], corpo: m[2] });
  return out;
}

/**
 * Função pura: dado o texto dos ficheiros de schema, devolve as relações sem índice
 * (`Modelo.campo1,campo2`).
 * @param {string[]} textos
 * @returns {string[]}
 */
export function relacoesSemIndice(textos) {
  const semIndice = [];
  for (const texto of textos) {
    for (const { nome, corpo } of modelos(texto.replace(/\/\/.*$/gm, ''))) {
      const prefixos = [];
      const relacoes = [];
      for (const linha of corpo.split('\n').map((l) => l.trim())) {
        const bloco = linha.match(/^@@(index|unique|id)\(\s*(?:fields:\s*)?\[([^\]]*)\]/);
        if (bloco) {
          prefixos.push(campos(bloco[2]));
          continue;
        }
        const campo = linha.match(/^(\w+)\s/);
        if (!campo) continue;
        if (/@(id|unique)\b/.test(linha)) prefixos.push([campo[1]]);
        const rel = linha.match(/@relation\([^)]*fields:\s*\[([^\]]*)\]/);
        if (rel) relacoes.push(campos(rel[1]));
      }
      for (const fk of relacoes) {
        const coberta = prefixos.some(
          (p) => p.length >= fk.length && fk.every((c) => p.slice(0, fk.length).includes(c)),
        );
        if (!coberta) semIndice.push(`${nome}.${fk.join(',')}`);
      }
    }
  }
  return semIndice;
}

/**
 * Função pura: compara o varrimento com as excepções.
 * @returns {{ novas: string[], mortas: string[], total: number }}
 */
export function avaliar(textos, excecoes = EXCECOES) {
  const achadas = relacoesSemIndice(textos);
  const conjunto = new Set(achadas);
  return {
    novas: achadas.filter((r) => !(r in excecoes)),
    mortas: Object.keys(excecoes).filter((r) => !conjunto.has(r)),
    total: achadas.length,
  };
}

const principal = resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url);
if (principal) {
  const dir =
    process.argv[2] ??
    process.env.GATE_SCHEMA_DIR ??
    join(dirname(fileURLToPath(import.meta.url)), '..', 'prisma', 'schema');
  const textos = readdirSync(dir)
    .filter((f) => f.endsWith('.prisma'))
    .sort()
    .map((f) => readFileSync(join(dir, f), 'utf8'));
  const { novas, mortas, total } = avaliar(textos);

  console.log('Gate: relações @relation(fields: [...]) sem índice que comece pela FK');
  if (process.env.GATE_LISTAR) for (const r of relacoesSemIndice(textos)) console.log(r);
  for (const r of novas) console.error(`  BLOCKER ${r} — sem @@index/@@unique a começar por estes campos`);
  for (const r of mortas) console.error(`  BLOCKER excepção morta: ${r} — já tem índice ou já não existe; tire-a de EXCECOES`);
  if (novas.length || mortas.length) {
    console.error(
      `\n${novas.length} relação(ões) sem índice e ${mortas.length} excepção(ões) morta(s).` +
        '\nRESOLUÇÃO: acrescente `@@index([<fk>])` ao modelo (e a migração), ou declare a relação em ' +
        'EXCECOES (scripts/gate-indices-fk.mjs) com o motivo.',
    );
    process.exit(1);
  }
  console.log(`  OK ${total} relação(ões) sem índice, todas em EXCECOES com motivo.`);
}
