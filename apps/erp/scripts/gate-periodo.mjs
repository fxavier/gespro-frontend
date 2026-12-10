#!/usr/bin/env node
/**
 * Gate CI: nenhum ficheiro fora de contabilidade.service.ts escreve directamente
 * em `Lancamento` ou `PartidaLancamento` pelo Prisma.
 *
 * Toda a escrita nestas tabelas tem de passar por:
 *   - `criarLancamento` ou `registarLancamentoContabilistico` (que verificam o período)
 *
 * Sem este gate, o próximo domínio que precise de registar um lançamento fá-lo
 * pelo Prisma directamente e o trancamento de período fica com uma janela que
 * nenhum teste vê — que é exactamente como o ADR-0015 descobriu que a auditoria
 * tinha ficado num comentário.
 *
 * O que se detecta: chamadas `.create(`, `.createMany(`, `.upsert(`, `.update(`
 * prefixadas por `lancamento.` ou `partidaLancamento.` (case-insensitive para
 * os nomes de método do Prisma Client) em qualquer ficheiro *.ts fora do serviço
 * autorizado.
 *
 * Ficheiro autorizado (única excepção):
 *   src/server/services/financas/contabilidade.service.ts
 *
 * Testes (#762) — um teste que fabrica lançamentos por INSERT directo, com números inventados,
 * prova um razão que a produção nunca escreve (período por resolver, trancamento contornado,
 * partidas desequilibradas). Por isso:
 *   - `test/` é varrido por inteiro (integração, helpers, fixtures): escritas de criação e de
 *     alteração (`create*`, `upsert`, `update*`, `INSERT INTO`). As de LIMPEZA (`delete`,
 *     `deleteMany`) não fabricam estado e não contam. Os lançamentos de teste nascem pelos
 *     escritores reais — `test/integration/helpers/lancamento-real.ts`.
 *   - `src/**\/__tests__` (unitários) correm contra duplos (`tx` à mão, `DuploPrisma`): um
 *     `tx.lancamento.create` lá é o duplo, não a base. Só conta a escrita pelos clientes REAIS
 *     (`prisma.` / `prismaBase.` seguidos de `lancamento.`/`partidaLancamento.`).
 *   - Excepção explícita, por linha: um comentário `gate-periodo: excepção — <motivo>` na própria
 *     linha ou numa das 3 linhas acima. O motivo é obrigatório (≥ 10 caracteres). Uma marca que
 *     não cobre violação nenhuma também falha (excepção morta).
 *
 * Exit code 0 = OK; 1 = violações encontradas.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = process.cwd();
const SRC = join(ROOT, 'src');
const PRISMA_DIR = join(ROOT, 'prisma');
const TEST_DIR = join(ROOT, 'test');

// Ficheiro autorizado — o único que pode escrever directamente nestas tabelas
const AUTORIZADO = resolve(join(SRC, 'server', 'services', 'financas', 'contabilidade.service.ts'));

// Padrão Prisma Client: prisma/tx.lancamento.create( etc.
const PADROES_PRISMA = [
  /\blancamento\s*\.\s*(create|createMany|createManyAndReturn|upsert|update|updateMany|delete|deleteMany)\s*\(/i,
  /\bpartidaLancamento\s*\.\s*(create|createMany|createManyAndReturn|upsert|update|updateMany|delete|deleteMany)\s*\(/i,
];

// Padrão SQL cru: INSERT INTO "Lancamento" ou INSERT INTO "PartidaLancamento"
// Detecta SQL em strings de template ou strings literais em ficheiros .ts
const PADROES_SQL = [
  /INSERT\s+INTO\s+"?Lancamento"?\s*\(/i,
  /INSERT\s+INTO\s+"?PartidaLancamento"?\s*\(/i,
];

// Testes: só escritas que fabricam ou alteram estado — a limpeza (`delete*`) fica de fora.
const PADROES_PRISMA_TESTE = [
  /\blancamento\s*\.\s*(create|createMany|createManyAndReturn|upsert|update|updateMany)\s*\(/i,
  /\bpartidaLancamento\s*\.\s*(create|createMany|createManyAndReturn|upsert|update|updateMany)\s*\(/i,
];
// Unitários (`src/**/__tests__`): só pelos clientes reais; o resto é o duplo.
const PADROES_CLIENTE_REAL = [
  /\b(prisma|prismaBase)\s*\.\s*(lancamento|partidaLancamento)\s*\.\s*(create|createMany|createManyAndReturn|upsert|update|updateMany)\s*\(/i,
];

// SQL cru em testes: o INSERT costuma partir a lista de colunas para a linha seguinte.
const PADROES_SQL_TESTE = [/INSERT\s+INTO\s+"?(Lancamento|PartidaLancamento)\b/i];

const MARCA_EXCECAO = /gate-periodo:\s*excep[cç][aã]o\s*[—–-]\s*(.*)$/i;
const JANELA_MARCA = 3;

/** Recolhe todos os ficheiros .ts recursivamente (excluindo node_modules e .next; `__tests__` à escolha) */
function listarTs(dir, { comTestes = false, soTestes = false } = {}) {
  const resultado = [];
  for (const entrada of readdirSync(dir)) {
    if (entrada === 'node_modules' || entrada === '.next') continue;
    if (entrada === '__tests__' && !comTestes) continue;
    const caminho = join(dir, entrada);
    const stat = statSync(caminho);
    if (stat.isDirectory()) {
      const dentro = soTestes && entrada === '__tests__' ? { comTestes, soTestes: false } : { comTestes, soTestes };
      resultado.push(...listarTs(caminho, dentro));
    } else if ((entrada.endsWith('.ts') || entrada.endsWith('.tsx')) && !soTestes) {
      resultado.push(caminho);
    }
  }
  return resultado;
}

/**
 * Varre um ficheiro de teste: cada escrita tem de ter a marca de excepção (com motivo) na linha
 * ou nas JANELA_MARCA linhas acima; uma marca sem escrita por baixo é excepção morta.
 */
function varrerTeste(ficheiro, padroes) {
  const linhas = readFileSync(ficheiro, 'utf8').split('\n');
  const marcasUsadas = new Set();
  for (let i = 0; i < linhas.length; i++) {
    if (!padroes.some((p) => p.test(linhas[i]))) continue;
    let coberta = false;
    for (let j = i; j >= Math.max(0, i - JANELA_MARCA); j--) {
      const m = linhas[j].match(MARCA_EXCECAO);
      if (!m) continue;
      if (m[1].trim().length < 10 && !marcasUsadas.has(j)) {
        violacoes.push({ ficheiro: relative(ROOT, ficheiro), linha: j + 1, texto: `excepção sem motivo: ${linhas[j].trim()}` });
      }
      marcasUsadas.add(j);
      coberta = true;
      break;
    }
    if (!coberta) violacoes.push({ ficheiro: relative(ROOT, ficheiro), linha: i + 1, texto: linhas[i].trim() });
  }
  for (let j = 0; j < linhas.length; j++) {
    if (MARCA_EXCECAO.test(linhas[j]) && !marcasUsadas.has(j)) {
      violacoes.push({
        ficheiro: relative(ROOT, ficheiro),
        linha: j + 1,
        texto: `excepção morta (nenhuma escrita nas ${JANELA_MARCA} linhas abaixo): ${linhas[j].trim()}`,
      });
    }
  }
}

const violacoes = [];

// Varrer src/ — Prisma Client + SQL cru
for (const ficheiro of listarTs(SRC)) {
  if (resolve(ficheiro) === AUTORIZADO) continue; // ficheiro autorizado
  if (ficheiro.endsWith('.test.ts') || ficheiro.endsWith('.spec.ts')) continue; // testes não contam

  const conteudo = readFileSync(ficheiro, 'utf8');
  const linhas = conteudo.split('\n');

  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i];
    const todosOsPadroes = [...PADROES_PRISMA, ...PADROES_SQL];
    for (const padrao of todosOsPadroes) {
      if (padrao.test(linha)) {
        violacoes.push({
          ficheiro: relative(ROOT, ficheiro),
          linha: i + 1,
          texto: linha.trim(),
        });
        break;
      }
    }
  }
}

// Varrer prisma/ — SQL cru em seeds e bulk loaders
for (const ficheiro of listarTs(PRISMA_DIR)) {
  if (ficheiro.endsWith('.test.ts') || ficheiro.endsWith('.spec.ts')) continue;

  const conteudo = readFileSync(ficheiro, 'utf8');
  const linhas = conteudo.split('\n');

  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i];
    // Só verificamos periodoId em INSERTs na tabela Lancamento (não PartidaLancamento)
    if (/INSERT\s+INTO\s+"?Lancamento"?\s*\(/i.test(linha)) {
      // Verificar se a coluna periodoId está presente na mesma instrução INSERT
      // (pode ser multi-linha — verificamos o bloco de 10 linhas seguintes)
      const bloco = linhas.slice(i, i + 10).join(' ');
      if (!bloco.includes('periodoId')) {
        violacoes.push({
          ficheiro: relative(ROOT, ficheiro),
          linha: i + 1,
          texto: `INSERT em Lancamento sem "periodoId": ${linha.trim()}`,
        });
      }
    }
  }
}

// Varrer test/ — fixtures de integração, helpers (#762)
for (const ficheiro of listarTs(TEST_DIR, { comTestes: true })) {
  varrerTeste(ficheiro, [...PADROES_PRISMA_TESTE, ...PADROES_SQL_TESTE]);
}

// Varrer src/**/__tests__ — só escrita pelos clientes reais (#762)
for (const ficheiro of listarTs(SRC, { comTestes: true, soTestes: true })) {
  varrerTeste(ficheiro, PADROES_CLIENTE_REAL);
}

if (violacoes.length > 0) {
  console.error('\nEscrita directa em Lancamento/PartidaLancamento fora de contabilidade.service.ts:\n');
  for (const v of violacoes) {
    console.error(`  ${v.ficheiro}:${v.linha}`);
    console.error(`    ${v.texto}`);
  }
  console.error(
    '\nToda a escrita em Lancamento e PartidaLancamento tem de passar por:\n' +
      '  registarLancamentoContabilistico(tx, input, ctx)  — WS A, B, C\n' +
      '  criarLancamento(input, ctx)                       — WS D interno\n' +
      '\nIsso garante que o período é verificado e bloqueado (ADR-0033 §5).\n' +
      'Em testes: test/integration/helpers/lancamento-real.ts; só um estado que nenhum escritor produz\n' +
      'leva `// gate-periodo: excepção — <motivo>` na linha ou até 3 linhas acima.\n',
  );
  process.exit(1);
}

console.log(
  'OK: nenhum ficheiro fora de contabilidade.service.ts escreve directamente em Lancamento/PartidaLancamento (src/, prisma/, test/ e src/**/__tests__, excepções marcadas).',
);
process.exit(0);
