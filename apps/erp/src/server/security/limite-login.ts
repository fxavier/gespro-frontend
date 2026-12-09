import 'server-only';
import { loginLimiter, loginParLimiter } from './rate-limiter';

/**
 * Limite de tentativas de credencial (ADR-0029 §4, #738) — o único sítio que
 * conhece as chaves e a regra. Usam-no o `authorize` do login (`lib/auth.ts`) e
 * a mudança de palavra-passe do primeiro acesso: as falhas das duas contam
 * para os mesmos baldes, por IP e por conta. Antes a mudança tinha um balde
 * próprio (`${email}::mudanca`) e nenhum por IP — um oráculo de credenciais
 * fora do limite do login.
 *
 * Conta FALHAS: `verificarLimiteLogin` antes de tocar no Keycloak,
 * `registarFalhaLogin` só quando ele recusa (e nunca por indisponibilidade).
 *
 * Regra (cabeçalho de `rate-limiter.ts`): o balde do IP trava sempre; o da
 * conta trava só o IP que já falhou contra essa conta na janela.
 */

function chaves(ip: string, identificador: string) {
  const conta = identificador.toLowerCase().trim();
  return { ip: `${ip}::login`, conta: `${conta}::login`, par: `${ip}::${conta}::login` };
}

export interface VerificacaoLimiteLogin {
  limitado: boolean;
  porIp: boolean;
  porConta: boolean;
  retryAfterSec: number;
}

export async function verificarLimiteLogin(
  ip: string,
  identificador: string,
): Promise<VerificacaoLimiteLogin> {
  const k = chaves(ip, identificador);
  const [ipR, contaR, parR] = await Promise.all([
    loginLimiter.check(k.ip),
    loginLimiter.check(k.conta),
    loginParLimiter.check(k.par),
  ]);
  const porIp = ipR.limited;
  const porConta = contaR.limited && parR.limited;
  // A conta destrava quando o primeiro dos dois baldes (conta ou par) esvazia.
  const esperaConta = porConta ? Math.min(contaR.retryAfterSec, parR.retryAfterSec) : 0;
  const esperaIp = porIp ? ipR.retryAfterSec : 0;
  return {
    limitado: porIp || porConta,
    porIp,
    porConta,
    retryAfterSec: Math.max(esperaIp, esperaConta),
  };
}

export async function registarFalhaLogin(ip: string, identificador: string): Promise<void> {
  const k = chaves(ip, identificador);
  await Promise.all([
    loginLimiter.increment(k.ip),
    loginLimiter.increment(k.conta),
    loginParLimiter.increment(k.par),
  ]);
}
