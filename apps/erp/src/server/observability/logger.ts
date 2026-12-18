import 'server-only';
import { logs, SeverityNumber, type AttributeValue, type Attributes } from '@opentelemetry/api';
import { getRequestContext } from './context';

/**
 * Logger estruturado (server-only). Implementação nativa Node.js compatível
 * com a API surface do pino. Quando o pacote `pino` é instalado (deps
 * adicionadas em package.json, orquestrador resolve), a saída JSON é
 * equivalente; `pino-pretty` fica disponível para dev.
 *
 * Redacção obrigatória de segredos/PII (CLAUDE.md):
 *   password, senha, token*, authorization, *secret*, nuit, bi, apiKey,
 *   accessToken, refreshToken, privateKey, clientSecret; e, do Colaborador (#708),
 *   niss, bancoNib, bancoTitular, salarioBase e os quatro subsídios.
 * O mesmo redactor serve o trilho de auditoria (`server/db/auditoria-em-tx.ts`, ADR-0015 §3).
 *
 * Nunca logar bodies de request com PII; NUIT/BI mascarados por chave.
 *
 * Dois destinos para o MESMO registo já redactado (#693, ADR-0019 §1):
 *   - stdout/stderr em JSON (CloudWatch/Railway e os filtros de métrica da adenda #576);
 *   - a API de logs do OpenTelemetry, que o `LoggerProvider` do `instrumentation-node.ts`
 *     exporta por OTLP (Loki). Sem SDK registado a API é no-op. O contexto activo vai
 *     com o registo, por isso a linha leva o `traceId`/`spanId` do pedido.
 */

// ---------------------------------------------------------------------------
// Redacção
// ---------------------------------------------------------------------------

/**
 * Conjunto de chaves a redactar (case-insensitive, correspondência exacta).
 * Acrescenta aqui campos novos conforme a política de privacidade.
 */
const REDACT_EXACT = new Set([
  'password',
  'senha',
  'authorization',
  'nuit',
  'bi',
  'apikey',
  'accesstoken',
  'refreshtoken',
  'privatekey',
  'clientsecret',
  // Colaborador (#708, ADR-0015 §3) — chaves com o nome real do schema, para não apanhar
  // campos monetários genéricos (`valor`, `total`) dos documentos fiscais.
  'niss',
  'banconib',
  'bancotitular',
  'salariobase',
  'subsidioalimentacao',
  'subsidiotransporte',
  'subsidiohabitacao',
  'subsidiosoutros',
]);

/**
 * Sufixos/substrings que, presentes no nome da chave (case-insensitive),
 * activam redacção. Ex.: `api_key`, `db_token`, `my.secret`.
 */
const REDACT_CONTAINS = ['token', 'secret', 'password', 'senha'];

function shouldRedact(key: string, preservar?: ReadonlySet<string>): boolean {
  const lower = key.toLowerCase();
  if (preservar?.has(lower)) return false;
  if (REDACT_EXACT.has(lower)) return true;
  return REDACT_CONTAINS.some((s) => lower.includes(s));
}

/**
 * Redacta recursivamente campos sensíveis de um objecto.
 * Exportado para testes de redacção independentes.
 */
export function redactObject(obj: unknown, depth = 0, preservar?: ReadonlySet<string>): unknown {
  if (depth > 6 || obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map((item) => redactObject(item, depth + 1, preservar));

  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    result[key] = shouldRedact(key, preservar) ? '[REDACTED]' : redactObject(value, depth + 1, preservar);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Níveis e configuração
// ---------------------------------------------------------------------------

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_NUM: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function resolveLevel(): LogLevel {
  const env = process.env.LOG_LEVEL as LogLevel | undefined;
  if (env && env in LEVEL_NUM) return env;
  return process.env.NODE_ENV === 'production' ? 'info' : 'debug';
}

const configuredLevelNum = LEVEL_NUM[resolveLevel()];

const SEVERIDADE_OTEL: Record<LogLevel, SeverityNumber> = {
  debug: SeverityNumber.DEBUG,
  info: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
};

/** ProxyLogger da API: passa a delegar no SDK quando o `instrumentation-node.ts` o regista. */
const otelLogger = logs.getLogger('gespro-erp');

/** Atributos OTel só aceitam primitivos (e listas deles): o resto segue em JSON. */
function paraAtributo(valor: unknown): AttributeValue | undefined {
  if (valor === undefined || valor === null) return undefined;
  if (typeof valor === 'string' || typeof valor === 'number' || typeof valor === 'boolean') return valor;
  try {
    return JSON.stringify(valor);
  } catch {
    return String(valor);
  }
}

function emitirOtel(level: LogLevel, record: Record<string, unknown>): void {
  try {
    const attributes: Attributes = {};
    for (const [chave, valor] of Object.entries(record)) {
      if (chave === 'time' || chave === 'level' || chave === 'msg') continue;
      const atributo = paraAtributo(valor);
      if (atributo !== undefined) attributes[chave] = atributo;
    }
    otelLogger.emit({
      timestamp: new Date(record.time as string),
      severityNumber: SEVERIDADE_OTEL[level],
      severityText: level,
      body: record.msg as string,
      attributes,
    });
  } catch {
    // A telemetria nunca derruba quem regista; o stdout já tem a linha.
  }
}

// ---------------------------------------------------------------------------
// Interface pública (pino-compatible subset)
// ---------------------------------------------------------------------------

export interface Logger {
  debug(obj: object, msg?: string): void;
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
  child(bindings: Record<string, unknown>): Logger;
}

// ---------------------------------------------------------------------------
// Implementação
// ---------------------------------------------------------------------------

function writeLog(
  level: LogLevel,
  staticBindings: Record<string, unknown>,
  obj: object,
  msg?: string,
): void {
  if (LEVEL_NUM[level] < configuredLevelNum) return;

  const ctx = getRequestContext();

  const record = {
    time: new Date().toISOString(),
    level,
    // Contexto de correlação do ALS (requestId, tenantId, userId)
    ...(ctx && {
      requestId: ctx.requestId,
      ...(ctx.tenantId && { tenantId: ctx.tenantId }),
      ...(ctx.userId && { userId: ctx.userId }),
    }),
    // Bindings estáticos do child logger
    ...staticBindings,
    // Campos do log — redactar antes de serializar
    ...(redactObject(obj) as object),
    msg: msg ?? '',
  };

  const line = JSON.stringify(record) + '\n';

  // Mesmo objecto, já redactado, para a API de logs do OTel (#693).
  emitirOtel(level, record);

  // Erros e avisos → stderr; outros → stdout
  if (level === 'error' || level === 'warn') {
    process.stderr.write(line);
  } else {
    process.stdout.write(line);
  }
}

function createLogger(bindings: Record<string, unknown> = {}): Logger {
  return {
    debug: (obj, msg) => writeLog('debug', bindings, obj, msg),
    info: (obj, msg) => writeLog('info', bindings, obj, msg),
    warn: (obj, msg) => writeLog('warn', bindings, obj, msg),
    error: (obj, msg) => writeLog('error', bindings, obj, msg),
    child: (childBindings) => createLogger({ ...bindings, ...childBindings }),
  };
}

/** Logger raiz da aplicação. Usar `.child({ ... })` para adicionar contexto. */
export const logger = createLogger({ service: 'gespro' });
