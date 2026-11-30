// Hierarquia de erros aplicacional. Serviços/actions lançam estes; o cliente
// nunca vê stack traces. Cross-tenant é sempre NotFound (404), nunca 403.

import type { CodigoModulo } from '@/lib/modulos';

export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, message: string, status = 400, details?: unknown) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Dados inválidos', details?: unknown) {
    super('VALIDACAO', message, 422, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Não autenticado') {
    super('NAO_AUTENTICADO', message, 401);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Sem permissão para esta operação') {
    super('SEM_PERMISSAO', message, 403);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Recurso não encontrado') {
    super('NAO_ENCONTRADO', message, 404);
  }
}

// Violações de regra de negócio com código estável (TRANSICAO_INVALIDA, etc.).
/**
 * Escrita recusada porque o tenant está em Leitura (ADR-0032 §2).
 *
 * 409 e não 403: não é falta de permissão — é o estado da subscrição, e a
 * diferença importa para quem lê a mensagem. O código é estável porque a UI o
 * usa para mostrar o caminho de saída em vez de um erro genérico.
 */
export class AcessoLeituraError extends AppError {
  constructor() {
    super(
      'ACESSO_LEITURA',
      'A sua subscrição terminou e a conta está em modo de leitura. Pode consultar e exportar ' +
        'tudo o que é seu; para voltar a gravar, subscreva um plano.',
      409,
    );
  }
}

export class BusinessRuleError extends AppError {
  constructor(code: string, message: string, details?: unknown) {
    super(code, message, 409, details);
  }
}

/**
 * Módulo não activo (ADR-0051 §3).
 * Lançado pelo pipeline quando a permissão da action/rota pertence a um módulo
 * DESLIGADO, INDISPONIVEL ou (write sem permiteEmLeitura) LEITURA.
 */
export class ModuloNaoActivoError extends AppError {
  constructor(
    code: 'MODULO_DESLIGADO' | 'MODULO_INDISPONIVEL' | 'MODULO_EM_LEITURA',
    modulo: CodigoModulo,
    nomeModulo: string,
  ) {
    const msgs: Record<typeof code, string> = {
      MODULO_DESLIGADO:    `O módulo «${nomeModulo}» está desligado. Aceda a Definições › Módulos para activá-lo.`,
      MODULO_INDISPONIVEL: `O módulo «${nomeModulo}» não está disponível no seu plano actual.`,
      MODULO_EM_LEITURA:   `O módulo «${nomeModulo}» está em modo de leitura. Não é possível efectuar escritas.`,
    };
    super(code, msgs[code], 403, { modulo });
  }
}
