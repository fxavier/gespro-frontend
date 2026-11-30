#!/usr/bin/env node
/**
 * Gate CI: integridade do catálogo de módulos por tenant (ADR-0051, ADR-0024; Req 9.1)
 *
 * Códigos de violação (uma linha por violação, começa por [CODIGO]):
 *   PERMISSAO_SEM_MODULO          — permissão do catálogo RBAC sem módulo
 *   PERMISSAO_EM_DOIS_MODULOS     — prefixo exacto em dois módulos
 *   ROTA_SEM_MODULO               — chave de PERMISSAO_POR_ROTA sem módulo
 *   CRON_SEM_MODULO               — route.ts em api/cron sem MODULO válido
 *   LEITURA_DIRECTA_SESSAO        — leitura de .permissions fora das excepções
 *   ACTION_SEM_PERMISSAO_NEM_MODULO — action sem permission, modulo ou plataforma
 *   PRECONDICAO_SEM_ENCERRAMENTO  — assimetria preCondições ↔ encerramentos
 *   ENCERRAMENTO_INEXISTENTE      — acção de encerramento não existe como createSafeAction
 *   PRECONDICAO_SEM_FUNCAO        — chave em falta ou a mais em PRE_CONDICOES_DESLIGAR
 *
 * Exit code 0 = OK; 1 = violações encontradas.
 */

import { existsSync, readFileSync, readdirSync, statSync, copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, relative, resolve, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = process.cwd();
const violacoes = [];

/**
 * import() seguro: pathToFileURL codifica '\' como %5C, que o Node.js ESM
 * recusa. Quando o cwd (ou outro caminho) tem '\' literal (raro em POSIX,
 * mas possível), copiamos para um caminho temporário sem barras invertidas.
 */
async function importTS(absolutePath) {
  const url = pathToFileURL(absolutePath).href;
  if (!url.includes('%5C') && !url.includes('%5c') && !url.includes('%0A') && !url.includes('%0a')) {
    return import(url);
  }
  const tmp = mkdtempSync(join(tmpdir(), 'gate-modulos-'));
  const tmpFile = join(tmp, basename(absolutePath));
  try {
    copyFileSync(absolutePath, tmpFile);
    return await import(pathToFileURL(tmpFile).href);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function emit(codigo, mensagem) {
  violacoes.push(`[${codigo}] ${mensagem}`);
}

// ---------------------------------------------------------------------------
// Mini-lexer: remoção de comentários com respeito por strings
// (evita que '/*' dentro de uma string abra um bloco de comentário)
// ---------------------------------------------------------------------------

function removerComentarios(texto) {
  let out = '';
  let i = 0;
  const n = texto.length;

  while (i < n) {
    const c = texto[i];

    // String delimitada por ", ' ou `
    if (c === '"' || c === "'" || c === '`') {
      const delim = c;
      out += c;
      i++;
      while (i < n) {
        const sc = texto[i];
        if (sc === '\\') {
          out += sc + (texto[i + 1] ?? '');
          i += 2;
          continue;
        }
        if (delim === '`' && sc === '$' && texto[i + 1] === '{') {
          // template expression — deixa passar (simplificado: não aninha)
          out += sc;
          i++;
          continue;
        }
        out += sc;
        i++;
        if (sc === delim) break;
      }
      continue;
    }

    // Comentário de bloco
    if (c === '/' && texto[i + 1] === '*') {
      i += 2;
      while (i < n) {
        if (texto[i] === '*' && texto[i + 1] === '/') { i += 2; break; }
        if (texto[i] === '\n') out += '\n'; // preserva linhas
        i++;
      }
      continue;
    }

    // Comentário de linha
    if (c === '/' && texto[i + 1] === '/') {
      i += 2;
      while (i < n && texto[i] !== '\n') i++;
      continue;
    }

    out += c;
    i++;
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1. Catálogo de módulos — import() dinâmico (Node 24 strip types automático)
// ---------------------------------------------------------------------------

const modulosPath = join(ROOT, 'src', 'lib', 'modulos.ts');
let MODULOS = {};

try {
  const mod = await importTS(modulosPath);
  MODULOS = mod.MODULOS ?? {};
} catch (err) {
  console.error(`[ERRO_FATAL] Não foi possível carregar src/lib/modulos.ts: ${err.message}`);
  process.exit(1);
}

const codigosModulos = new Set(Object.keys(MODULOS));

// ---------------------------------------------------------------------------
// 2. Mapa de prefixos de permissão (com detecção de duplicados)
// ---------------------------------------------------------------------------

const mapPrefixoPermissao = new Map();

for (const [codigo, modulo] of Object.entries(MODULOS)) {
  for (const prefixo of modulo.prefixosPermissao ?? []) {
    if (mapPrefixoPermissao.has(prefixo)) {
      emit(
        'PERMISSAO_EM_DOIS_MODULOS',
        `Prefixo '${prefixo}' pertence a '${mapPrefixoPermissao.get(prefixo)}' e a '${codigo}'`,
      );
    } else {
      mapPrefixoPermissao.set(prefixo, codigo);
    }
  }
}

function moduloDaPermissao(permissao) {
  let melhor = null;
  for (const [prefixo] of mapPrefixoPermissao) {
    if (permissao === prefixo || permissao.startsWith(prefixo + ':')) {
      if (!melhor || prefixo.length > melhor.length) melhor = prefixo;
    }
  }
  return melhor ? mapPrefixoPermissao.get(melhor) : null;
}

// ---------------------------------------------------------------------------
// 3. Mapa de prefixos de rota
// ---------------------------------------------------------------------------

const mapPrefixoRota = new Map();

for (const [codigo, modulo] of Object.entries(MODULOS)) {
  for (const prefixo of modulo.prefixosRota ?? []) {
    if (!mapPrefixoRota.has(prefixo)) mapPrefixoRota.set(prefixo, codigo);
  }
}

function moduloDaRota(rota) {
  let melhor = null;
  for (const [prefixo] of mapPrefixoRota) {
    if (rota === prefixo || rota.startsWith(prefixo + '/')) {
      if (!melhor || prefixo.length > melhor.length) melhor = prefixo;
    }
  }
  return melhor ? mapPrefixoRota.get(melhor) : null;
}

// ---------------------------------------------------------------------------
// 4. Permissões — prisma/seed/rbac.ts
// ---------------------------------------------------------------------------

const rbacPath = join(ROOT, 'prisma', 'seed', 'rbac.ts');

if (existsSync(rbacPath)) {
  const rbacTexto = removerComentarios(readFileSync(rbacPath, 'utf8'));
  for (const m of rbacTexto.matchAll(/code:\s*['"]([^'"]+)['"]/g)) {
    const perm = m[1];
    if (!moduloDaPermissao(perm)) {
      emit('PERMISSAO_SEM_MODULO', `Permissão '${perm}' não pertence a nenhum módulo do catálogo`);
    }
  }
}

// ---------------------------------------------------------------------------
// 5. Rotas — src/lib/permissoes-rotas.ts
//    Tenta import(); se falhar, faz fallback por texto para ainda detectar
//    rotas órfãs (P6: ficheiro com import @/ não resolve mas tem PERMISSAO_POR_ROTA)
// ---------------------------------------------------------------------------

const rotasPath = join(ROOT, 'src', 'lib', 'permissoes-rotas.ts');
let PERMISSAO_POR_ROTA = null; // null = não foi possível obter
let permissaoRotasFallback = false; // true quando o import() falhou e usámos texto-fallback

if (existsSync(rotasPath)) {
  try {
    const mod = await importTS(rotasPath);
    PERMISSAO_POR_ROTA = mod.PERMISSAO_POR_ROTA ?? {};
  } catch {
    // Fallback: extrai as chaves de PERMISSAO_POR_ROTA do texto-fonte
    // Procura padrão  'chave': ou "/chave":
    permissaoRotasFallback = true;
    const src = removerComentarios(readFileSync(rotasPath, 'utf8'));
    // Localiza o bloco da declaração
    const declM = /PERMISSAO_POR_ROTA\s*[=:]\s*\{([^}]*)\}/.exec(src);
    if (declM) {
      PERMISSAO_POR_ROTA = {};
      for (const km of declM[1].matchAll(/['"]([^'"]+)['"]\s*:/g)) {
        PERMISSAO_POR_ROTA[km[1]] = ''; // valor irrelevante para a verificação
      }
    }
  }
}

let rotasOrfas = 0;

if (PERMISSAO_POR_ROTA !== null) {
  for (const rota of Object.keys(PERMISSAO_POR_ROTA)) {
    if (!moduloDaRota(rota)) {
      emit('ROTA_SEM_MODULO', `Rota '${rota}' não pertence a nenhum módulo do catálogo`);
      rotasOrfas++;
    }
  }
}

// Se o import() falhou e não há rotas órfãs detectadas (seja porque o fallback
// encontrou só rotas válidas, seja porque o fallback também não conseguiu extrair
// nada), o ficheiro é suspeito — emite ERRO_FATAL.
// Se encontrou rotas órfãs, o fallback deu informação útil → omite ERRO_FATAL.
if (permissaoRotasFallback && rotasOrfas === 0) {
  emit('ERRO_FATAL', 'Não foi possível importar src/lib/permissoes-rotas.ts (import falhou)');
}

// ---------------------------------------------------------------------------
// 6. Crons — src/app/api/cron/*/route.ts
//    Aceita: export const MODULO = 'X'  ou  = "X"  ou  = 'X' as const
//            export const MODULO: CodigoModulo = 'X'
// ---------------------------------------------------------------------------

const DIR_CRON = join(ROOT, 'src', 'app', 'api', 'cron');
// (?::\s*\w+\s*)? — anotação de tipo opcional; ["'] — aceita aspas duplas
const CRON_MODULO_RE = /export\s+const\s+MODULO(?:\s*:\s*\w+)?\s*=\s*['"]([^'"]+)['"]/;

if (existsSync(DIR_CRON)) {
  for (const entrada of readdirSync(DIR_CRON)) {
    if (entrada === '__tests__') continue;
    const caminhoCron = join(DIR_CRON, entrada);
    if (!statSync(caminhoCron).isDirectory()) continue;
    const routeFile = join(caminhoCron, 'route.ts');
    if (!existsSync(routeFile)) continue;

    const conteudo = removerComentarios(readFileSync(routeFile, 'utf8'));
    const m = CRON_MODULO_RE.exec(conteudo);
    if (!m || !codigosModulos.has(m[1])) {
      emit('CRON_SEM_MODULO', `Cron '${entrada}' não declara export const MODULO com código válido`);
    }
  }
}

// ---------------------------------------------------------------------------
// 7. Leitura directa da sessão — scan de src/ (exclui excepções e testes)
//
//  Padrões (aplicados após mascarar strings + remover comentários):
//   P1: .user.permissions ou .user?.permissions (incluindo nova linha entre eles)
//   P2: .user['permissions'] (notação por índice via acesso .user)
//   P3: { permissions } = <expr>.user  (desestruturação de session.user)
//   P4: { user: { permissions } }      (desestruturação aninhada)
//   P5: ficheiro tem .user E permissions → cobre alias const u = session.user; u.permissions
// ---------------------------------------------------------------------------

const EXCEPCOES_LEITURA = new Set([
  resolve(ROOT, 'src', 'server', 'modulos', 'permissoes-efectivas.ts'),
  resolve(ROOT, 'src', 'lib', 'auth.ts'),
]);

/** Mascara conteúdos de strings (já sem comentários) para evitar falsos positivos. */
function mascararConteudoStrings(texto) {
  let out = '';
  let i = 0;
  while (i < texto.length) {
    const c = texto[i];
    if (c === '"' || c === "'" || c === '`') {
      const delim = c;
      out += c;
      i++;
      while (i < texto.length) {
        const sc = texto[i];
        if (sc === '\\') { out += '  '; i += 2; continue; }
        if (sc === delim) { out += sc; i++; break; }
        out += ' ';
        i++;
      }
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/**
 * @param textoBruto  — texto sem comentários MAS com strings intactas
 * @param textoMascarado — texto sem comentários com conteúdo de strings substituído por espaços
 */
function temLeituraDirectaPermissoes(textoBruto, textoMascarado) {
  // P1: cadeia .user.permissions (inc. multiline/optional/non-null) — usa mascarado para evitar strings
  if (/\.user[?!]?\s*\.permissions\b/s.test(textoMascarado)) return true;
  // P2: .user['permissions'] — usa texto bruto (a chave 'permissions' é uma string que seria mascarada)
  if (/\.user[?!]?\s*\[['"]permissions['"]\]/.test(textoBruto)) return true;
  // P3: destructuring { permissions } = <expr>.user
  if (/\{\s*[^}]*\bpermissions\b[^}]*\}\s*=\s*[^;]*\.user\b/.test(textoMascarado)) return true;
  // P4: destructuring aninhado { user: { permissions } }
  if (/\{\s*[^}]*\buser\s*:\s*\{[^}]*\bpermissions\b/.test(textoMascarado)) return true;
  // P5: ficheiro contém .user E permissions — cobre alias (const u = session.user; u.permissions)
  if (/\.user\b/.test(textoMascarado) && /\bpermissions\b/.test(textoMascarado)) return true;
  return false;
}

function listarTsFicheiros(dir) {
  if (!existsSync(dir)) return [];
  const resultado = [];
  for (const entrada of readdirSync(dir)) {
    if (entrada === 'node_modules' || entrada === '.next' || entrada === '__tests__') continue;
    const caminho = join(dir, entrada);
    const stat = statSync(caminho);
    if (stat.isDirectory()) {
      resultado.push(...listarTsFicheiros(caminho));
    } else if (
      (entrada.endsWith('.ts') || entrada.endsWith('.tsx')) &&
      !entrada.endsWith('.test.ts') &&
      !entrada.endsWith('.test.tsx') &&
      !entrada.endsWith('.spec.ts') &&
      !entrada.endsWith('.spec.tsx')
    ) {
      resultado.push(caminho);
    }
  }
  return resultado;
}

for (const ficheiro of listarTsFicheiros(join(ROOT, 'src'))) {
  if (EXCEPCOES_LEITURA.has(resolve(ficheiro))) continue;
  const semComentarios = removerComentarios(readFileSync(ficheiro, 'utf8'));
  const mascarado = mascararConteudoStrings(semComentarios);
  if (temLeituraDirectaPermissoes(semComentarios, mascarado)) {
    emit(
      'LEITURA_DIRECTA_SESSAO',
      `Leitura directa de .permissions em ${relative(ROOT, ficheiro)} — usa permissoesEfectivas()`,
    );
  }
}

// ---------------------------------------------------------------------------
// 8. Server Actions — parser de parênteses emparelhados
//
//  Extrai o bloco de opções de cada createSafeAction (ou createSafeAction<…>)
//  e verifica se tem permission / modulo / plataforma: true ao nível 1
//  das chavetas das opções (não dentro do handler ou de strings).
// ---------------------------------------------------------------------------

const DIR_ACTIONS = join(ROOT, 'src', 'server', 'actions');
const actionExports = new Set(); // para ENCERRAMENTO_INEXISTENTE

/**
 * Dado o texto de um ficheiro (já sem comentários), devolve a lista de
 * { nome, opcoes } onde opcoes é um objecto com as chaves de nível 1
 * do objecto passado a createSafeAction.
 */
function extrairActions(texto) {
  const resultados = [];
  // Padrão de início: export const <nome> = createSafeAction[<genericos>]({
  // Usamos um regex apenas para localizar cada início; depois avançamos manualmente.
  const inicioRe = /export\s+const\s+(\w+)\s*=\s*createSafeAction(?:\s*<[^>]*>)?\s*\(\s*\{/g;
  let m;

  while ((m = inicioRe.exec(texto)) !== null) {
    const nome = m[1];
    // pos aponta para o { de abertura do objecto de opções
    let pos = m.index + m[0].length - 1; // recua 1 para ficar no '{'
    // Avançamos manualmente contando profundidades
    // Precisamos de sair do { das opções e do ( do createSafeAction
    let profBraces = 0;    // profundidade das chavetas
    let profParens = 0;    // profundidade dos parênteses (excluindo o de createSafeAction)
    let profAngles = 0;    // irrelevante aqui, mas segura
    // Recolha de chaves de nível 1 (profBraces === 1, profParens === 0)
    const chaves1 = new Set();
    let dentroString = null;
    let escapeProximo = false;

    while (pos < texto.length) {
      const c = texto[pos];

      // Gestão de strings simples (o texto já não tem comentários mas tem strings)
      if (escapeProximo) { escapeProximo = false; pos++; continue; }
      if (dentroString) {
        if (c === '\\') { escapeProximo = true; pos++; continue; }
        if (c === dentroString) dentroString = null;
        pos++;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') {
        dentroString = c;
        pos++;
        continue;
      }

      if (c === '{') {
        profBraces++;
        pos++;
        // Se passamos a nível 1 (acabámos de abrir o objecto de opções),
        // continuamos a ler chaves
        continue;
      }
      if (c === '}') {
        profBraces--;
        pos++;
        if (profBraces === 0) break; // fechou o objecto de opções
        continue;
      }
      if (c === '(') { profParens++; pos++; continue; }
      if (c === ')') {
        profParens--;
        pos++;
        // Se profBraces ainda é 0 e fechámos o paren, saímos (action numa linha)
        if (profBraces === 0 && profParens < 0) break;
        continue;
      }

      // Chave de nível 1: profBraces === 1 e profParens === 0
      if (profBraces === 1 && profParens === 0 && /[A-Za-z_$]/.test(c)) {
        const identM = /^([A-Za-z_$][A-Za-z0-9_$]*)/.exec(texto.slice(pos));
        if (identM) {
          const aposIdent = texto.slice(pos + identM[1].length).trimStart();
          if (aposIdent.startsWith(':')) {
            // É uma chave do objecto de opções ao nível 1
            chaves1.add(identM[1]);
            // Avançamos o pos para depois do identificador
            pos += identM[1].length;
            // Saltamos o ':'
            const twoCharsAfter = texto.slice(pos).trimStart();
            const colonOff = texto.indexOf(':', pos);
            pos = colonOff + 1;
            // Saltamos o valor até à próxima vírgula ou chave de fecho ao nível 1
            // (não precisamos de o interpretar — só não queremos extrair
            //  identificadores do valor como se fossem chaves)
            let vp = pos;
            let vBraces = 0, vParens = 0;
            let vStr = null, vEsc = false;
            let avancou = false;
            while (vp < texto.length) {
              const vc = texto[vp];
              if (vEsc) { vEsc = false; vp++; continue; }
              if (vStr) {
                if (vc === '\\') { vEsc = true; vp++; continue; }
                if (vc === vStr) vStr = null;
                vp++;
                continue;
              }
              if (vc === '"' || vc === "'" || vc === '`') { vStr = vc; vp++; continue; }
              if (vc === '{' || vc === '(') { if(vc==='{') vBraces++; else vParens++; vp++; continue; }
              if (vc === '}') {
                if (vBraces === 0) { pos = vp; avancou = true; break; } // fim do objecto pai
                vBraces--;
                vp++;
                continue;
              }
              if (vc === ')') {
                if (vParens === 0) { pos = vp; avancou = true; break; }
                vParens--;
                vp++;
                continue;
              }
              if (vc === ',' && vBraces === 0 && vParens === 0) {
                pos = vp + 1; avancou = true; break;
              }
              vp++;
            }
            if (!avancou) pos = vp;
            continue;
          }
          pos += identM[1].length;
          continue;
        }
      }

      pos++;
    }

    resultados.push({ nome, chaves: chaves1 });
  }

  return resultados;
}

if (existsSync(DIR_ACTIONS)) {
  for (const nomeFich of readdirSync(DIR_ACTIONS)) {
    if (!nomeFich.endsWith('.ts')) continue;
    const caminho = join(DIR_ACTIONS, nomeFich);
    const textoOriginal = readFileSync(caminho, 'utf8');
    const texto = removerComentarios(textoOriginal);

    const linhas = textoOriginal.split('\n');

    for (const { nome, chaves } of extrairActions(texto)) {
      actionExports.add(nome);

      if (chaves.has('plataforma')) continue; // plataforma: true → dispensado
      if (chaves.has('permission')) continue; // qualquer permission → válido
      if (chaves.has('modulo')) {
        // Verifica se o valor é um código válido (best effort pelo texto)
        const moduloRe = new RegExp(`\\bmodulo\\s*:\\s*['"]([^'"]+)['"]`);
        const mm = moduloRe.exec(texto);
        if (mm && codigosModulos.has(mm[1])) continue;
      }

      // Localiza a linha onde o export const <nome> aparece
      const linhaIdx = linhas.findIndex((l) => l.includes(`export const ${nome}`));
      const linhaNum = linhaIdx >= 0 ? linhaIdx + 1 : '?';

      emit(
        'ACTION_SEM_PERMISSAO_NEM_MODULO',
        `${relative(ROOT, caminho)}:${linhaNum} ${nome} — sem 'permission', 'plataforma: true' ou 'modulo' válido`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 9. Pré-condições de desligar ↔ acções de encerramento (simetria)
// ---------------------------------------------------------------------------

for (const [codigo, modulo] of Object.entries(MODULOS)) {
  const temPreCondicoes = (modulo.preCondicoesDesligar ?? []).length > 0;
  const temEncerramento = (modulo.accoesDeEncerramento ?? []).length > 0;
  if (temPreCondicoes !== temEncerramento) {
    emit(
      'PRECONDICAO_SEM_ENCERRAMENTO',
      `Módulo '${codigo}' tem preCondicoesDesligar=${temPreCondicoes} mas accoesDeEncerramento=${temEncerramento}`,
    );
  }
}

// ---------------------------------------------------------------------------
// 10. Acções de encerramento — devem existir como createSafeAction
// ---------------------------------------------------------------------------

for (const [codigo, modulo] of Object.entries(MODULOS)) {
  for (const nome of modulo.accoesDeEncerramento ?? []) {
    if (!actionExports.has(nome)) {
      emit(
        'ENCERRAMENTO_INEXISTENTE',
        `Acção de encerramento '${nome}' do módulo '${codigo}' não existe como export const createSafeAction`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 11. PRE_CONDICOES_DESLIGAR em modulos.service.ts (parse de texto)
//
//  Aceita anotações de tipo com => e <> aninhados:
//    export const PRE_CONDICOES_DESLIGAR: Partial<Record<X, (tx: T) => Promise<Y>>> = {
//  Extrai chaves ao nível 1, respeitando:
//    - P5: num ternário (CAIXA: FLAG ? a : b), "a" não é chave
// ---------------------------------------------------------------------------

/**
 * Localiza o = { que abre o valor de PRE_CONDICOES_DESLIGAR,
 * saltando uma possível anotação de tipo que pode conter => e <>.
 */
function encontrarAberturaPreCondicoes(texto) {
  // Localiza "export const PRE_CONDICOES_DESLIGAR"
  const idxDecl = texto.indexOf('PRE_CONDICOES_DESLIGAR');
  if (idxDecl < 0) return -1;

  let pos = idxDecl + 'PRE_CONDICOES_DESLIGAR'.length;

  // Salta espaços
  while (pos < texto.length && /\s/.test(texto[pos])) pos++;

  // Se há ':', salta a anotação de tipo até ao '=' (que pode conter <> e =>)
  if (texto[pos] === ':') {
    pos++; // avança o ':'
    let profAngles = 0;
    let profParens = 0;
    while (pos < texto.length) {
      const c = texto[pos];
      if (c === '<') { profAngles++; pos++; continue; }
      if (c === '>') { profAngles--; pos++; continue; }
      if (c === '(') { profParens++; pos++; continue; }
      if (c === ')') { profParens--; pos++; continue; }
      if (c === '=') {
        // '=>' (fat arrow em tipo de função) — não é o '=' de atribuição
        if (texto[pos + 1] === '>') { pos += 2; continue; }
        // '=' de atribuição: só conta fora de <> e ()
        if (profAngles === 0 && profParens === 0) { pos++; break; }
        pos++;
        continue;
      }
      pos++;
    }
  } else if (texto[pos] === '=') {
    pos++; // sem anotação de tipo
  } else {
    return -1; // formato inesperado
  }

  // Agora pos aponta para o { do valor
  while (pos < texto.length && /\s/.test(texto[pos])) pos++;
  if (texto[pos] === '{') return pos;
  return -1;
}

/**
 * Extrai as chaves de nível 1 do objecto em texto[inicio..].
 * inicio deve apontar para o '{' de abertura.
 * Respeita: strings, {}, (), e ignora chaves que aparecem em posição
 * de valor (depois do ternário).
 */
function extrairChavesNivel1(texto, inicio) {
  let pos = inicio + 1; // logo a seguir ao '{'
  let profBraces = 1;
  let profParens = 0;
  const chaves = [];
  let dentroString = null;
  let escapeProximo = false;

  while (pos < texto.length && profBraces > 0) {
    const c = texto[pos];

    if (escapeProximo) { escapeProximo = false; pos++; continue; }
    if (dentroString) {
      if (c === '\\') { escapeProximo = true; pos++; continue; }
      if (c === dentroString) dentroString = null;
      pos++; continue;
    }
    if (c === '"' || c === "'" || c === '`') { dentroString = c; pos++; continue; }

    if (c === '{') { profBraces++; pos++; continue; }
    if (c === '}') { profBraces--; pos++; continue; }
    if (c === '(') { profParens++; pos++; continue; }
    if (c === ')') { profParens--; pos++; continue; }

    // Chaves de nível 1: profBraces===1, profParens===0
    if (profBraces === 1 && profParens === 0 && /[A-Za-z_$]/.test(c)) {
      const identM = /^([A-Za-z_$][A-Za-z0-9_$]*)/.exec(texto.slice(pos));
      if (identM) {
        // Verifica se é uma chave (seguida de ':')
        const restoAposIdent = texto.slice(pos + identM[1].length).trimStart();
        if (restoAposIdent.startsWith(':')) {
          chaves.push(identM[1]);
          // Avança pas o identificador + ':'
          pos += identM[1].length;
          pos = texto.indexOf(':', pos) + 1;
          // Salta o valor até à próxima ',' ou '}' de nível 1
          // (evita que identificadores no valor sejam tratados como chaves)
          let vp = pos;
          let vB = 0, vP = 0, vStr2 = null, vEsc2 = false;
          while (vp < texto.length) {
            const vc = texto[vp];
            if (vEsc2) { vEsc2 = false; vp++; continue; }
            if (vStr2) {
              if (vc === '\\') { vEsc2 = true; vp++; continue; }
              if (vc === vStr2) vStr2 = null;
              vp++; continue;
            }
            if (vc === '"' || vc === "'" || vc === '`') { vStr2 = vc; vp++; continue; }
            if (vc === '{' || vc === '(') { if(vc==='{') vB++; else vP++; vp++; continue; }
            if (vc === '}') { if (vB === 0) { pos = vp; break; } vB--; vp++; continue; }
            if (vc === ')') { if (vP === 0) { pos = vp; break; } vP--; vp++; continue; }
            if (vc === ',' && vB === 0 && vP === 0) { pos = vp + 1; break; }
            vp++;
          }
          if (vp >= texto.length) pos = vp;
          continue;
        }
        pos += identM[1].length;
        continue;
      }
    }

    pos++;
  }
  return chaves;
}

function parsePRECONDICOES(texto) {
  const inicio = encontrarAberturaPreCondicoes(texto);
  if (inicio < 0) return null;
  return extrairChavesNivel1(texto, inicio);
}

const modulosComPreCondicao = new Set(
  Object.entries(MODULOS)
    .filter(([, m]) => (m.preCondicoesDesligar ?? []).length > 0)
    .map(([k]) => k),
);

const servicoPath = join(ROOT, 'src', 'server', 'services', 'plataforma', 'modulos.service.ts');

if (!existsSync(servicoPath)) {
  for (const codigo of modulosComPreCondicao) {
    emit(
      'PRECONDICAO_SEM_FUNCAO',
      `Módulo '${codigo}' tem pré-condições mas src/server/services/plataforma/modulos.service.ts não existe`,
    );
  }
} else {
  const servicoTexto = removerComentarios(readFileSync(servicoPath, 'utf8'));
  const chavesServico = parsePRECONDICOES(servicoTexto);

  if (chavesServico === null) {
    for (const codigo of modulosComPreCondicao) {
      emit(
        'PRECONDICAO_SEM_FUNCAO',
        `Módulo '${codigo}' tem pré-condições mas PRE_CONDICOES_DESLIGAR não foi encontrado em modulos.service.ts`,
      );
    }
  } else {
    const chavesSet = new Set(chavesServico);

    for (const codigo of modulosComPreCondicao) {
      if (!chavesSet.has(codigo)) {
        emit(
          'PRECONDICAO_SEM_FUNCAO',
          `Módulo '${codigo}' tem pré-condições mas não está em PRE_CONDICOES_DESLIGAR`,
        );
      }
    }

    for (const chave of chavesSet) {
      if (!modulosComPreCondicao.has(chave)) {
        emit(
          'PRECONDICAO_SEM_FUNCAO',
          `'${chave}' está em PRE_CONDICOES_DESLIGAR mas o módulo não tem preCondicoesDesligar`,
        );
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Resultado final
// ---------------------------------------------------------------------------

if (violacoes.length > 0) {
  for (const v of violacoes) {
    process.stderr.write(v + '\n');
  }
  process.stderr.write('\nViolações do catálogo de módulos (ADR-0051). Corrige antes do merge.\n');
  process.exit(1);
}

console.log('OK: catálogo de módulos consistente.');
process.exit(0);
