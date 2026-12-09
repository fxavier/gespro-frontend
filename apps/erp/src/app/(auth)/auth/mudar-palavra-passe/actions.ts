'use server';

/**
 * Mudança de palavra-passe no primeiro acesso (ADR-0030 §4/§5).
 *
 * Não passa pelo `createSafeAction` de propósito: aquele começa por exigir
 * `auth()`, e aqui ainda não há sessão nenhuma — é esse o ponto. A prova de
 * identidade é a palavra-passe actual, revalidada no Keycloak, que continua a
 * ser quem verifica credenciais.
 *
 * Nenhuma das duas palavras-passe é registada, aqui ou mais abaixo.
 *
 * É uma segunda porta para a verificação de credenciais, por isso tem o mesmo
 * limite do login e os mesmos baldes (#738): as falhas daqui contam por IP e
 * por conta como as do `/auth/login`, pela mesma `limite-login.ts`. E responde
 * igual a toda a recusa de credencial — palavra-passe errada ou conta
 * desactivada —, para não dizer a quem varre que conta existe ou em que estado.
 *
 * Excepção mantida: «convite por concluir» (#185). O Keycloak só o diz com a
 * palavra-passe CERTA, o `/auth/login` mostra a mesma mensagem sob os mesmos
 * baldes, e a pessoa precisa de saber que a saída é a ligação do convite.
 */

import { headers } from 'next/headers';
import { autenticarPorPalavraPasse } from '@/server/auth/direct-grant';
import { definirPalavraPasse, procurarPorEmail } from '@/server/auth/keycloak';
import { registarFalhaLogin, verificarLimiteLogin } from '@/server/security/limite-login';
import { ipDoCliente } from '@/server/security/ip-cliente';
import { MudarPalavraPasseSchema } from '@/lib/validations/plataforma';
import { logger } from '@/server/observability/logger';

type Campo = 'actual' | 'nova' | 'confirmacao';

export type ResultadoMudanca = { ok: true } | { ok: false; erro: string; campo?: Campo };

const CAMPOS: readonly string[] = ['actual', 'nova', 'confirmacao'];

/** A mesma para palavra-passe errada e conta desactivada (#738). */
const RECUSA_CREDENCIAIS: ResultadoMudanca = {
  ok: false,
  erro: 'E-mail ou palavra-passe provisória incorrectos.',
  campo: 'actual',
};

export async function mudarPalavraPasse(dados: unknown): Promise<ResultadoMudanca> {
  const parsed = MudarPalavraPasseSchema.safeParse(dados);
  if (!parsed.success) {
    const primeiro = parsed.error.issues[0];
    const caminho = String(primeiro?.path[0] ?? '');
    return {
      ok: false,
      erro: primeiro?.message ?? 'Dados inválidos.',
      ...(CAMPOS.includes(caminho) ? { campo: caminho as Campo } : {}),
    };
  }

  const { identificador, actual, nova } = parsed.data;
  const email = identificador.toLowerCase().trim();
  // IP pelo proxy de confiança (`TRUSTED_PROXY_HOPS`), como no login (#552).
  const ip = ipDoCliente(await headers());

  const limite = await verificarLimiteLogin(ip, email);
  if (limite.limitado) {
    return {
      ok: false,
      erro: `Demasiadas tentativas. Tente novamente dentro de ${Math.max(1, Math.ceil(limite.retryAfterSec / 60))} minutos.`,
    };
  }

  // O Keycloak distingue «palavra-passe errada» («Invalid user credentials»)
  // de «conta por activar» («Account is not fully set up»): a segunda só
  // acontece com a palavra-passe CERTA, e é a situação normal deste ecrã.
  const res = await autenticarPorPalavraPasse(email, actual);
  if (!res.ok && res.motivo !== 'conta-por-activar') {
    // Indisponibilidade não é tentativa falhada — como no login.
    if (res.motivo === 'indisponivel') {
      return { ok: false, erro: 'O serviço de identidade não respondeu. Tente de novo.' };
    }
    await registarFalhaLogin(ip, email);
    if (res.motivo === 'convite-por-concluir') {
      // #185: o convite não se conclui aqui; escrever a palavra-passe deixava
      // o VERIFY_EMAIL e o login voltava a recusar, em ciclo.
      return {
        ok: false,
        erro: 'O seu convite ainda não foi concluído. Abra a ligação do convite que recebeu por e-mail.',
      };
    }
    return RECUSA_CREDENCIAIS;
  }

  // Com a conta por activar não há token, logo não há `sub` na resposta: lê-se
  // do realm. Em qualquer dos casos o `sub` vem do Keycloak e nunca do cliente.
  let sub: string | null = res.ok ? res.sub : null;
  if (!sub) {
    sub = (await procurarPorEmail(email))?.id ?? null;
  }
  if (!sub) {
    logger.error({ email }, '[mudanca-palavra-passe] identidade validada mas não encontrada');
    return { ok: false, erro: 'Não foi possível concluir. Tente de novo.' };
  }

  try {
    // `temporaria: false` limpa a acção obrigatória UPDATE_PASSWORD: a partir
    // daqui o início de sessão normal funciona.
    await definirPalavraPasse(sub, nova, { temporaria: false });
  } catch (e) {
    logger.error({ err: (e as Error)?.message }, '[mudanca-palavra-passe] escrita falhou');
    return { ok: false, erro: 'Não foi possível guardar a nova palavra-passe. Tente de novo.' };
  }

  return { ok: true };
}
