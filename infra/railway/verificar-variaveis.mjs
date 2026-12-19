#!/usr/bin/env node
/**
 * #572 — falha se o ERP ler uma variável de ambiente que o IaC do Railway não
 * injecta no serviço `erp`, sem estar na lista de opcionais abaixo.
 *
 * Lado do código: todos os `process.env.X` de apps/erp/src (sem testes) e dos
 * configs de arranque, mais as obrigatórias do arranque em produção
 * (`arranque-ambiente.ts`, #735), que são lidas por nome e que NUNCA podem ser
 * opcionais aqui.
 * Lado do IaC: as chaves do `env` do `service("erp", …)` em .railway/railway.ts,
 * as de `envErp` em infra/railway/servicos.ts e os ENV do Dockerfile da raiz.
 *
 * Uso (da raiz): node infra/railway/verificar-variaveis.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('../../', import.meta.url));
const ler = (p) => readFileSync(join(raiz, p), 'utf8');

/** Lidas pelo código e que, de propósito, o IaC de produção não define. */
const OPCIONAIS = {
  NEXT_RUNTIME: 'posta pelo Next',
  NEXT_PHASE: 'posta pelo Next',
  VITEST: 'só nos testes',
  S3_ENDPOINT: 'só MinIO/local; em produção é S3 real (runbook §Variáveis do ERP)',
  S3_FORCE_PATH_STYLE: 'só MinIO/local',
  STORAGE_LOCAL_DIR: 'só com STORAGE_DRIVER=local',
  REDIS_URL: 'nome alternativo de VALKEY_URL',
  RECONCILIACAO_LIMIAR_ORFAOS: 'tem omissão',
  PLAUSIBLE_HOST: 'analítica opcional',
  PLAUSIBLE_DOMINIO: 'analítica opcional',
  OTEL_SAMPLE_RATE: 'tem omissão',
  LOG_LEVEL: 'tem omissão',
  DATABASE_STATEMENT_TIMEOUT_MS: 'tem omissão',
  DATABASE_POOL_MAX: 'tem omissão',
  COBRANCA_AUTORIZADA: 'acto humano depois do parecer fiscal (ADR-0021, #704)',
};

// --- lado do código ----------------------------------------------------------
function ficheiros(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === '__tests__' ? [] : ficheiros(p);
    return /\.(ts|tsx|mjs|js)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
  });
}
const erp = join(raiz, 'apps/erp');
const fontes = [
  ...ficheiros(join(erp, 'src')),
  ...['next.config.ts', 'prisma.config.ts'].map((f) => join(erp, f)),
];
const lidas = new Map(); // nome -> primeiro ficheiro
for (const f of fontes) {
  const txt = readFileSync(f, 'utf8');
  for (const m of txt.matchAll(/process\.env(?:\.([A-Z_][A-Z0-9_]*)|\[['"]([A-Z_][A-Z0-9_]*)['"]\])/g)) {
    const nome = m[1] ?? m[2];
    if (!lidas.has(nome)) lidas.set(nome, relative(raiz, f));
  }
}
const arranque = ler('apps/erp/src/server/security/arranque-ambiente.ts');
const obrigatorias = [...arranque.matchAll(/'([A-Z][A-Z0-9_]+)'/g)].map((m) => m[1]);
if (obrigatorias.length < 5) throw new Error('arranque-ambiente.ts mudou de forma: rever este script');

// --- lado do IaC -------------------------------------------------------------
/** Texto do objecto que abre no primeiro `{` depois de `inicio` (chavetas equilibradas). */
function bloco(txt, inicio, onde) {
  const i = txt.indexOf(inicio);
  if (i < 0) throw new Error(`não encontrei «${inicio}» em ${onde}`);
  const a = txt.indexOf('{', i + inicio.length - 1);
  let n = 0;
  for (let j = a; j < txt.length; j++) {
    if (txt[j] === '{') n++;
    else if (txt[j] === '}' && --n === 0) return txt.slice(a, j + 1);
  }
  throw new Error(`bloco por fechar em ${onde}`);
}
const chaves = (txt) => [...txt.matchAll(/^\s*([A-Z][A-Z0-9_]*)\s*:/gm)].map((m) => m[1]);

const railway = ler('.railway/railway.ts');
const servicoErp = bloco(railway, 'service("erp", {', '.railway/railway.ts');
const envErp = bloco(servicoErp, 'env: {', 'service("erp")');
if (!envErp.includes('...apoio.envErp')) throw new Error('o env do erp deixou de espalhar apoio.envErp');
const envApoio = bloco(ler('infra/railway/servicos.ts'), 'envErp: {', 'infra/railway/servicos.ts');
const dockerfile = [...ler('Dockerfile').matchAll(/^ENV\s+([A-Z_][A-Z0-9_]*)=/gm)].map((m) => m[1]);
const injectadas = new Set([...chaves(envErp), ...chaves(envApoio), ...dockerfile]);

// --- comparação --------------------------------------------------------------
const erros = [];
for (const nome of obrigatorias) {
  if (!injectadas.has(nome)) erros.push(`${nome}: obrigatória no arranque (#735) e ausente do IaC`);
}
for (const [nome, onde] of lidas) {
  if (!injectadas.has(nome) && !(nome in OPCIONAIS)) {
    erros.push(`${nome}: lida em ${onde} e ausente do IaC (declarar no erp ou em OPCIONAIS, com o porquê)`);
  }
}
for (const nome of Object.keys(OPCIONAIS)) {
  if (!lidas.has(nome)) erros.push(`${nome}: em OPCIONAIS mas já ninguém a lê — tirar da lista`);
  if (injectadas.has(nome)) erros.push(`${nome}: em OPCIONAIS e também injectada — tirar da lista`);
}

if (erros.length) {
  console.error('Variáveis do ERP divergentes do IaC do Railway (#572):');
  for (const e of erros) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`ok: ${lidas.size} variáveis lidas pelo ERP, todas injectadas pelo IaC ou opcionais declaradas`);
