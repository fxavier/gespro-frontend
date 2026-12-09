#!/usr/bin/env node
/**
 * Gate CI (#745, ARQ-03): `@relation` entre ficheiros de schema de domínios diferentes.
 *
 * CLAUDE.md, «Integração entre domínios»: FKs cross-domínio são ESCALARES (`clienteId String` +
 * índice), nunca `@relation` a um modelo de outro workstream — cada `prisma/schema/<dominio>.prisma`
 * fica auto-contido e a consistência vem das funções de contrato dentro da mesma `$transaction`.
 *
 * O gate lê os ficheiros de `prisma/schema/*.prisma` e, para cada campo cujo tipo é um modelo
 * (o lado com `@relation(fields: …)` e os campos inversos `X[]`/`X?`), compara o ficheiro onde
 * o campo vive com o ficheiro onde o modelo de destino é declarado. Ficheiros diferentes = domínios
 * diferentes = violação, excepto:
 *   - FUNDACAO: relações PARA modelos de `tenant.prisma` e `auth.prisma` (Tenant, User, Role,
 *     Permission, UserRole, RolePermission, AuditLog) são permitidas — são a raiz comum;
 *   - EXCECOES: a lista declarada abaixo, cada uma com o motivo. Uma excepção que já não
 *     corresponde a uma relação entre domínios (morta) também falha — senão a lista só cresce.
 *
 * Chave: `Modelo.campo -> Destino`.
 *
 * Uso: node scripts/gate-relation-dominios.mjs [dir-do-schema]   (ou GATE_SCHEMA_DIR=...)
 *      GATE_LISTAR=1 lista todas as relações entre domínios encontradas, antes das excepções.
 * Exit code 0 = OK; 1 = violações encontradas.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Ficheiros de fundação: qualquer domínio pode ter `@relation` para os modelos daqui. */
export const FUNDACAO = ['tenant.prisma', 'auth.prisma'];

const RECONCILIACAO =
  'ADR-0038, adenda 2026-12-09: reconciliação é subdomínio de finanças; FK mantida pela integridade';

/**
 * Relações entre domínios declaradas. Hoje só a reconciliação bancária → `ContaBancaria`
 * (os cinco lados com `@relation` em `reconciliacao.prisma` e os cinco inversos em
 * `financas.prisma`). Acrescentar uma entrada exige uma decisão escrita (ADR ou adenda).
 */
export const EXCECOES = {
  'ImportacaoExtracto.contaBancaria -> ContaBancaria': RECONCILIACAO,
  'MovimentoBancario.contaBancaria -> ContaBancaria': RECONCILIACAO,
  'MovimentoContabilistico.contaBancaria -> ContaBancaria': RECONCILIACAO,
  'CorrespondenciaBancaria.contaBancaria -> ContaBancaria': RECONCILIACAO,
  'PeriodoReconciliacao.contaBancaria -> ContaBancaria': RECONCILIACAO,
  'ContaBancaria.importacoesExtracto -> ImportacaoExtracto': RECONCILIACAO,
  'ContaBancaria.movimentosBancarios -> MovimentoBancario': RECONCILIACAO,
  'ContaBancaria.movimentosContabilisticos -> MovimentoContabilistico': RECONCILIACAO,
  'ContaBancaria.correspondencias -> CorrespondenciaBancaria': RECONCILIACAO,
  'ContaBancaria.periodosReconciliacao -> PeriodoReconciliacao': RECONCILIACAO,
};

/**
 * Função pura: mapa `Modelo -> ficheiro` onde o modelo é declarado.
 * @param {{ ficheiro: string, texto: string }[]} ficheiros
 * @returns {Map<string, string>}
 */
export function declaracoes(ficheiros) {
  const mapa = new Map();
  for (const { ficheiro, texto } of ficheiros) {
    for (const m of texto.matchAll(/^model\s+(\w+)\s*\{/gm)) mapa.set(m[1], ficheiro);
  }
  return mapa;
}

/**
 * Função pura: todas as relações (campos com tipo de modelo) cujo destino está noutro ficheiro
 * que não seja de fundação.
 * @param {{ ficheiro: string, texto: string }[]} ficheiros
 * @returns {{ chave: string, origem: string, destino: string, linha: number }[]}
 */
export function relacoesEntreDominios(ficheiros) {
  const onde = declaracoes(ficheiros);
  const out = [];
  for (const { ficheiro, texto } of ficheiros) {
    let modelo = null;
    texto.split('\n').forEach((bruta, i) => {
      const linha = bruta.replace(/\/\/.*$/, '').trim();
      const abre = linha.match(/^model\s+(\w+)\s*\{/);
      if (abre) {
        modelo = abre[1];
        return;
      }
      if (/^\}/.test(linha)) {
        modelo = null;
        return;
      }
      if (!modelo) return;
      const campo = linha.match(/^(\w+)\s+(\w+)(\[\])?\??(\s|$)/);
      if (!campo) return;
      const destino = campo[2];
      const ficheiroDestino = onde.get(destino);
      if (!ficheiroDestino || ficheiroDestino === ficheiro) return;
      if (FUNDACAO.includes(ficheiroDestino)) return;
      out.push({
        chave: `${modelo}.${campo[1]} -> ${destino}`,
        origem: ficheiro,
        destino: ficheiroDestino,
        linha: i + 1,
      });
    });
  }
  return out;
}

/**
 * Função pura: compara o varrimento com as excepções.
 * @returns {{ novas: ReturnType<typeof relacoesEntreDominios>, mortas: string[], total: number }}
 */
export function avaliar(ficheiros, excecoes = EXCECOES) {
  const achadas = relacoesEntreDominios(ficheiros);
  const chaves = new Set(achadas.map((r) => r.chave));
  return {
    novas: achadas.filter((r) => !(r.chave in excecoes)),
    mortas: Object.keys(excecoes).filter((k) => !chaves.has(k)),
    total: achadas.length,
  };
}

/** Lê os `*.prisma` de uma pasta, ordenados. */
export function lerSchema(dir) {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.prisma'))
    .sort()
    .map((ficheiro) => ({ ficheiro, texto: readFileSync(join(dir, ficheiro), 'utf8') }));
}

const principal = resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url);
if (principal) {
  const dir =
    process.argv[2] ??
    process.env.GATE_SCHEMA_DIR ??
    join(dirname(fileURLToPath(import.meta.url)), '..', 'prisma', 'schema');
  const ficheiros = lerSchema(dir);
  const { novas, mortas, total } = avaliar(ficheiros);

  console.log('Gate: @relation entre ficheiros de schema de domínios diferentes');
  if (process.env.GATE_LISTAR) {
    for (const r of relacoesEntreDominios(ficheiros)) {
      console.log(`  ${r.origem}:${r.linha}  ${r.chave}  (${r.destino})`);
    }
  }
  for (const r of novas) {
    console.error(
      `  BLOCKER ${r.origem}:${r.linha} ${r.chave} — relação de ${r.origem} para um modelo de ${r.destino}`,
    );
  }
  for (const k of mortas) {
    console.error(`  BLOCKER excepção morta: ${k} — a relação já não existe; tire-a de EXCECOES`);
  }
  if (novas.length || mortas.length) {
    console.error(
      `\n${novas.length} relação(ões) entre domínios e ${mortas.length} excepção(ões) morta(s).` +
        '\nRESOLUÇÃO: troque a @relation por uma FK escalar (`<x>Id String` + `@@index`) e retire o ' +
        'campo inverso do outro ficheiro; a consistência vem do contrato na mesma $transaction ' +
        '(CLAUDE.md, «Integração entre domínios»). Uma excepção só com decisão escrita (ADR), ' +
        'declarada em EXCECOES (scripts/gate-relation-dominios.mjs).',
    );
    process.exit(1);
  }
  console.log(`  OK ${total} relação(ões) entre domínios, todas em EXCECOES com motivo.`);
}
