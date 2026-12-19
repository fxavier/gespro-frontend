import 'server-only';
import { registoLimiter } from '@/server/security/rate-limiter';
import { verificarCaptcha } from '@/server/security/captcha';
import { RegistoTenantSchema } from '@/lib/validations/onboarding';
import { TERMOS_VERSAO } from '@/lib/termos';
import { AppError } from '@/lib/errors';
import { logger } from '@/server/observability/logger';
import { type PlanoId } from '@/lib/planos';
import {
  MENSAGEM_EMAIL_JA_REGISTADO,
  provisionarTenant,
} from '@/server/services/plataforma/tenant-provisioning.service';
import { criarSubscricaoTrial } from '@/server/services/plataforma/assinatura.service';
import { definirPalavraPasse, eliminarUtilizador, garantirUtilizador } from '@/server/auth/keycloak';
import {
  CODIGO_REGISTO_RETOMADO,
  concluirChave,
  exigirSubDaChaveNaTx,
  falharChave,
  fingerprintDe,
  libertarSubCriado,
  registarSubCriado,
  reporSubCriado,
  reservarChave,
} from '@/server/provisioning/idempotencia';
import { prismaBase } from '@/server/db/client';

/**
 * Fronteira pública do registo self-service — ADR-0031, tarefa 1 do spec 21.
 *
 * Tudo o que o registo público faz vive aqui: captcha, limitação de tráfego,
 * Zod, idempotência, Keycloak e transacção. `POST /api/publico/registo` é um
 * adaptador HTTP por cima desta função, e o ecrã `/registo` do ERP chama-a
 * directamente pela sua Server Action. **Nada de `NextResponse` neste
 * ficheiro** — o resultado é discriminado e é o chamador que decide se vira
 * resposta HTTP, `redirect` ou mensagem de formulário.
 *
 * Isto não é arrumação: é o que mantém a decisão do ADR-0031 reversível. Se um
 * dia o formulário voltar ao site (opção P3 do design §1), volta contido na
 * camada de apresentação, porque a lógica pública está toda num sítio só.
 *
 * ORDEM DAS DEFESAS — não se reordena:
 *   limite por IP → `Idempotency-Key` → corpo legível → Zod → limite por
 *   e-mail → captcha → identidade no Keycloak → transacção em Postgres.
 * O captcha vem SEMPRE antes de tocar no Keycloak (execução paralela W8
 * §6-quater: este caminho faz o nosso servidor escrever na Admin API a pedido
 * de quem quer que chame — amplificação), e depois do Zod de propósito (não se
 * gasta uma chamada ao fornecedor com um corpo inválido). A reentrega
 * idempotente responde antes do captcha porque não tem efeitos: devolve o
 * corpo gravado.
 *
 * Escreve tudo via `prismaBase` (sem contexto de tenant — o tenant é criado
 * aqui) e nunca aceita `tenantId` ou `slug` de quem chama.
 *
 * PALAVRA-PASSE: entra no corpo (ADR-0031) e sai daqui num sítio só — a Admin
 * API do Keycloak. Nunca em log, URL, Postgres nem em resultado devolvido.
 * Nem sequer é passada ao `provisionarTenant`, que não tem onde a pôr.
 */

export const ENDPOINT_REGISTO = 'POST /api/publico/registo';

/**
 * Sentinela para «o corpo chegou mas não é JSON».
 *
 * Quem lê o corpo é o adaptador (só ele tem o `Request`), mas o erro tem de
 * ser emitido no seu lugar na ordem das defesas — depois do limite por IP e da
 * `Idempotency-Key`, nunca antes. Passar esta sentinela em vez de responder no
 * adaptador é o que mantém a ordem intacta.
 */
export const CORPO_ILEGIVEL = Symbol('corpo-ilegivel');

export interface ContextoRegisto {
  /** IP de quem chama, já extraído dos cabeçalhos de proxy. `unknown` se não houver. */
  ip: string;
  /** Valor cru do cabeçalho `Idempotency-Key` (ou o que a Server Action gerar). */
  idempotencyKey: string;
}

export type ResultadoRegisto =
  | {
      ok: true;
      tenantSlug: string;
      /** `sub` da identidade no Keycloak — o que a verificação de e-mail precisa. */
      sub: string;
      /** E-mail do administrador, normalizado. O que o `signIn` precisa. */
      email: string;
      /** `true` quando é a reentrega de uma `Idempotency-Key` já concluída. */
      repetido: boolean;
      /**
       * Mensagem de sucesso tal como foi gravada na chave de idempotência.
       * Acréscimo ao contrato mínimo do handoff: a reentrega idempotente tem de
       * devolver o corpo gravado **verbatim** (contrato publicado em
       * `site-provisionamento.md` §2), e isso obriga a mensagem a viajar aqui.
       */
      mensagem: string;
    }
  | {
      ok: false;
      /** Código estável — os de `site-provisionamento.md` §2 não mudam. */
      code: string;
      mensagem: string;
      estado: number;
      /** `fieldErrors`/`formErrors` do Zod, só em `VALIDACAO`. */
      detalhes?: unknown;
      /** Segundos a esperar, só nos dois códigos de limite de tráfego. */
      retryAfterSec?: number;
      /**
       * `true` só quando a falha deixou uma identidade que a retoma desta chave
       * com este corpo reclama (#581). Quem chama mantém a chave e o corpo.
       */
      retomavel?: boolean;
    };

export const MENSAGEM_SUCESSO =
  'Conta criada. Enviámos uma ligação de confirmação para a sua caixa de correio: confirme o endereço para poder emitir documentos e convidar colegas.';

function falha(
  estado: number,
  code: string,
  mensagem: string,
  extra?: { detalhes?: unknown; retryAfterSec?: number; retomavel?: boolean },
): ResultadoRegisto {
  return { ok: false, code, mensagem, estado, ...extra };
}

/**
 * Apaga a identidade **que este pedido criou** (ou reclamou), e só essa.
 *
 * `criouAqui` vem do 201 do Keycloak (ou da reclamação #581), logo já exclui a
 * corrida em que dois pedidos de chaves diferentes partilham o `sub`: o que a
 * perde sai no passo 7 com `EMAIL_JA_REGISTADO` (#549) e nunca chega aqui.
 *
 * Fica a corrida entre pedidos da MESMA chave (#914): um lento que gravou o
 * `sub` e uma retoma que o reclamou. A decisão «ninguém a referencia, apaga-se»
 * é tomada por `libertarSubCriado` sob a tranca da chave — a mesma que a
 * transacção do provisionamento toma antes de escrever o `User`
 * (`exigirSubDaChaveNaTx`). Ou o outro já comprometeu (há `User`: não se toca),
 * ou já não vai comprometer (a chave deixou de lhe guardar o `sub`).
 */
async function apagarIdentidadeSeForNossa(
  sub: string,
  criouAqui: boolean,
  chave: string,
): Promise<void> {
  if (!criouAqui || !sub) return;
  try {
    // Ao libertar, a chave esquece o `sub`: a retoma seguinte volta a passar
    // pelo captcha (#581) e nenhum pedido desta chave compromete sobre ele.
    if (!(await libertarSubCriado(chave, sub))) {
      logger.warn(
        { sub },
        '[registo] identidade criada por este pedido já tem User local — corrida; não se apaga',
      );
      return;
    }
    try {
      await eliminarUtilizador(sub);
    } catch (err) {
      // Continua no realm: volta a ser reclamável pela retoma desta chave.
      await reporSubCriado(chave, sub);
      throw err;
    }
  } catch (err) {
    logger.error(
      { err: (err as Error)?.message, sub },
      '[registo] identidade não pôde ser removida — órfã para reconciliação (ADR-0013 §3)',
    );
  }
}

export async function registarTenant(
  entrada: unknown,
  contexto: ContextoRegisto,
): Promise<ResultadoRegisto> {
  // 1. Limite de tráfego por IP.
  const rl = await registoLimiter.consume(`${contexto.ip}::registo`);
  if (rl.limited) {
    return falha(429, 'LIMITE_EXCEDIDO_IP', 'Demasiados pedidos. Tente mais tarde.', {
      retryAfterSec: Math.max(1, rl.retryAfterSec),
    });
  }

  // 2. `Idempotency-Key` obrigatória.
  const chave = contexto.idempotencyKey?.trim();
  if (!chave || chave.length < 8 || chave.length > 200) {
    return falha(
      400,
      'IDEMPOTENCY_KEY_OBRIGATORIA',
      'Cabeçalho Idempotency-Key obrigatório.',
    );
  }

  // 3. Corpo legível.
  if (entrada === CORPO_ILEGIVEL) {
    return falha(400, 'JSON_INVALIDO', 'Corpo do pedido inválido.');
  }

  // 4. Validação Zod estrita.
  const parsed = RegistoTenantSchema.safeParse(entrada);
  if (!parsed.success) {
    return falha(422, 'VALIDACAO', 'Dados de registo inválidos.', {
      detalhes: parsed.error.flatten(),
    });
  }
  const dados = parsed.data;

  // 5. Idempotência — reserva antes de qualquer efeito duradouro.
  //
  //    O `fingerprint` é SHA-256 do corpo, e o corpo passa a incluir a
  //    palavra-passe (ADR-0031 §Consequências). Fica dito aqui porque quem ler
  //    isto daqui a um ano vai perguntar: é o digest de um corpo de alta
  //    entropia — nome da empresa, NUIT, e-mail, província, token de captcha —
  //    e não um verificador de credencial. Não é reversível, não é comparável
  //    contra uma palavra-passe candidata sem o resto do corpo exacto, e nunca
  //    sai daqui: vive na coluna `fingerprint` da `ChaveIdempotencia` e serve
  //    só para distinguir um retry de um pedido novo com a mesma chave.
  const fingerprint = fingerprintDe(dados);
  const reserva = await reservarChave(chave, ENDPOINT_REGISTO, fingerprint);

  if (reserva.tipo === 'REPETIDA') {
    const guardado = (reserva.resposta ?? {}) as {
      tenantSlug?: string;
      mensagem?: string;
      sub?: string;
      email?: string;
    };
    return {
      ok: true,
      repetido: true,
      tenantSlug: guardado.tenantSlug ?? '',
      mensagem: guardado.mensagem ?? MENSAGEM_SUCESSO,
      // Gravados com a resposta para que a reentrega sirva o mesmo que a
      // primeira entrega. Vazios só se a chave tiver sido escrita por uma
      // versão anterior a esta.
      sub: guardado.sub ?? '',
      email: guardado.email ?? dados.admin.email,
    };
  }
  if (reserva.tipo === 'EM_CURSO') {
    return falha(
      409,
      'REGISTO_EM_CURSO',
      'Já existe um registo em curso com esta chave. Aguarde.',
    );
  }
  if (reserva.tipo === 'CONFLITO') {
    return falha(
      409,
      'IDEMPOTENCY_KEY_REUTILIZADA',
      'Esta chave de idempotência já foi usada com dados diferentes.',
    );
  }

  // Retoma de uma tentativa (mesma chave, mesmo corpo) que já tinha criado a
  // identidade no Keycloak e depois falhou ou foi abandonada (#581). É a única
  // preexistente que este pedido pode reclamar no passo 7.
  const subReclamavel = reserva.tipo === 'RETOMAVEL' ? reserva.subCriado : undefined;

  // 6. Limite por e-mail + captcha — OBRIGATORIAMENTE antes de qualquer toque
  //    no Keycloak: sem isto, a Admin API passa a ser a superfície exposta de
  //    um caminho anónimo.
  const rlEmail = await registoLimiter.consume(`${dados.admin.email}::registo`);
  if (rlEmail.limited) {
    await falharChave(chave);
    return falha(429, 'LIMITE_EXCEDIDO_EMAIL', 'Demasiados pedidos para este email.', {
      retryAfterSec: Math.max(1, rlEmail.retryAfterSec),
    });
  }

  // O captcha não se re-verifica na retoma que reclama uma órfã (#581): o
  // `captchaToken` entra no fingerprint e o Turnstile é de uso único, logo a
  // retoma com o corpo exacto falharia sempre. O mesmo corpo já passou o
  // captcha quando criou a identidade — é o raciocínio da reentrega `REPETIDA`.
  // Os limites por IP e por e-mail continuam acima.
  const captcha = subReclamavel
    ? ({ valido: true } as const)
    : await verificarCaptcha(dados.captchaToken, contexto.ip);
  if (!captcha.valido) {
    if (captcha.motivo === 'captcha_indisponivel') {
      // Modo degradado (ADR-0016 §modo degradado): Turnstile inacessível →
      // aceitar o registo com alerta. Um verificador em baixa não pode fechar
      // o funil comercial — as camadas 2 (limite de tráfego) e 4 (verificação
      // de e-mail) continuam de pé. O alerta deve ser monitorizado (ADR-0019).
      logger.warn(
        { ip: contexto.ip, motivo: captcha.motivo },
        '[registo] captcha indisponível — aceitar em modo degradado (ADR-0016)',
      );
    } else {
      // 'captcha_invalido' ou 'captcha_nao_configurado': rejeitar.
      await falharChave(chave);
      return falha(
        403,
        'CAPTCHA_INVALIDO',
        'Verificação anti-robô falhou. Actualize a página e tente de novo.',
      );
    }
  }

  // 7. Identidade no Keycloak — SEMPRE antes de Postgres (ADR-0013 §2: o lado
  //    sem transacção vai à frente; ADR-0031 §2: com a palavra-passe já
  //    escrita, senão a sessão da submissão seguinte não existe).
  //
  //    `accoes: []` é o ponto do ADR-0031: com `VERIFY_EMAIL` pendente o
  //    Direct Access Grant (ADR-0029) recusa a sessão e o registo não dá
  //    entrada nenhuma — que é exactamente o defeito que este caminho existe
  //    para corrigir. `temporaria: false` remove `UPDATE_PASSWORD` e devolve a
  //    conta ao normal (ADR-0030).
  //
  //    O registo só segue sobre uma identidade que ESTE pedido criou — quem o
  //    diz é o 201 do Keycloak (`criado`), não uma leitura prévia (TOCTOU,
  //    ADR-0031 §2-bis). Uma preexistente (órfã, administrador de plataforma,
  //    pedido concorrente) recusa-se com `EMAIL_JA_REGISTADO`, sem lhe tocar (#549).
  //
  //    Excepção única (#581): a órfã que uma tentativa anterior desta MESMA
  //    chave com este MESMO corpo criou — o `sub` devolvido tem de ser igual ao
  //    gravado na chave. O fingerprint inclui a palavra-passe, por isso só quem
  //    a deixou a reclama, e a credencial reescrita é a mesma que já lá estava
  //    (cobre a órfã que ficou sem ela se o processo morreu a meio).
  //    `identidadeCriadaAqui` passa a significar «é deste pedido»: o apagamento
  //    numa recusa determinística vale também para ela.
  let sub = '';
  let identidadeCriadaAqui = false;
  let criadaSemCaptcha = false;
  try {
    const identidade = await garantirUtilizador({
      email: dados.admin.email,
      nome: dados.admin.nome,
      accoes: [],
      emailVerificado: false,
    });
    sub = identidade.sub;
    if (identidade.criado && subReclamavel !== undefined) {
      // O captcha foi dispensado para reclamar uma órfã que, afinal, já não
      // existe (apagada pelo runbook, por exemplo): uma identidade nova não
      // nasce sem captcha. Desfaz-se logo abaixo, sem credencial nem Postgres.
      identidadeCriadaAqui = true;
      criadaSemCaptcha = true;
    }
    // Se já houver `User` a apontar para o `sub`, a transacção do 5xx chegou a
    // comprometer-se: a identidade tem dono e a credencial dele não se reescreve.
    const reclamada =
      !identidade.criado &&
      subReclamavel !== undefined &&
      identidade.sub === subReclamavel &&
      !(await prismaBase.user.findFirst({
        where: { keycloakSub: identidade.sub },
        select: { id: true },
      }));
    identidadeCriadaAqui = identidade.criado || reclamada;
    if (identidade.criado && !criadaSemCaptcha) {
      // Antes de qualquer outro passo que possa falhar: daqui em diante, uma
      // falha ou um processo morto deixam a órfã reclamável pela retoma.
      await registarSubCriado(chave, sub);
    }
    if (reclamada) {
      logger.info(
        { sub, evento: 'registo.orfa_reclamada' },
        '[registo] retoma idempotente reclama a identidade que a tentativa anterior criou (#581)',
      );
    }
    if (identidadeCriadaAqui && !criadaSemCaptcha) {
      await definirPalavraPasse(sub, dados.senha, { temporaria: false });
    }
  } catch (e) {
    // Falhou antes de tocar em Postgres: não há nada para desfazer do lado da
    // base de dados. Do lado do Keycloak pode ter ficado uma identidade sem
    // credencial — apaga-se, para o pedido ser repetível sem lixo meio-criado
    // (tarefa 2.3).
    await apagarIdentidadeSeForNossa(sub, identidadeCriadaAqui, chave);
    await falharChave(chave);
    logger.error(
      { err: (e as Error)?.message, identidadeCriadaAqui },
      '[registo] falha ao preparar a identidade no Keycloak',
    );
    return falha(500, 'ERRO_INTERNO', 'Não foi possível concluir o registo.');
  }
  if (criadaSemCaptcha) {
    // Apagar também esquece o `sub` na chave: a retoma seguinte volta ao captcha.
    await apagarIdentidadeSeForNossa(sub, true, chave);
    await falharChave(chave);
    return falha(
      403,
      'CAPTCHA_INVALIDO',
      'Verificação anti-robô falhou. Actualize a página e tente de novo.',
    );
  }
  if (!identidadeCriadaAqui) {
    // Só o `sub`, nunca o e-mail: é o sinal que distingue a tentativa de tomada
    // de conta de um duplicado inocente no caminho da API.
    logger.warn(
      { sub, evento: 'registo.identidade_preexistente' },
      '[registo] identidade preexistente — recusado sem tocar (#549)',
    );
    await falharChave(chave);
    return falha(409, 'EMAIL_JA_REGISTADO', MENSAGEM_EMAIL_JA_REGISTADO);
  }

  // 8. Postgres: Tenant → ConfiguracaoFiscal → Assinatura(TRIAL) → RBAC →
  //    User(keycloakSub) → PGC-NIRF → séries → Notificacao, numa transacção.
  //    `provisionarTenant` recebe o `sub` criado acima — o cometido é sempre o
  //    nosso — e o admin SEM `senha`: o ERP não a passa adiante.
  let resultado;
  try {
    resultado = await provisionarTenant({
      empresa: dados.empresa,
      admin: { nome: dados.admin.nome, email: dados.admin.email },
      keycloakSub: sub,
      planoId: dados.planoId as PlanoId,
      provincia: dados.provincia,
      termosVersao: TERMOS_VERSAO,
      // Primeira coisa da transacção: tranca a chave e confirma que ela ainda
      // guarda este `sub` — uma retoma pode tê-lo libertado e apagado (#914).
      verificarNaTx: (tx) => exigirSubDaChaveNaTx(tx, chave, sub),
    });
  } catch (e) {
    if (e instanceof AppError && e.code === CODIGO_REGISTO_RETOMADO) {
      // Outro pedido desta chave retomou-a, libertou a identidade e apagou-a
      // (#914). Nada se comprometeu; a chave e a identidade já não são deste
      // pedido — não se mexe em nenhuma das duas.
      logger.warn(
        { sub, evento: 'registo.retomado_por_outro_pedido' },
        '[registo] a chave já não guarda o sub deste pedido — não se compromete (#914)',
      );
      return falha(e.status, e.code, e.message);
    }
    await falharChave(chave);
    if (e instanceof AppError) {
      // Recusa determinística (NUIT/e-mail já registados, RBAC, slug): a
      // transacção não deixou nada e a identidade que este pedido criou fica
      // sem dono. Apagá-la fecha o caminho de quem semeia identidades com
      // palavra-passe própria para e-mails alheios, forçando de propósito uma
      // destas recusas e esperando que a vítima se registe a seguir.
      await apagarIdentidadeSeForNossa(sub, identidadeCriadaAqui, chave);
      return falha(e.status, e.code, e.message);
    }
    // Falha inesperada: não se sabe se a transacção chegou a comprometer-se.
    // Aqui NÃO se apaga a identidade — vale a regra do ADR-0013 §3 (órfã
    // detectável e reparável é melhor do que um tenant sem forma de entrar).
    // O `sub` já está gravado na chave: repetir com a mesma chave e o mesmo
    // corpo reclama-a (#581). Fora disso, runbook
    // `docs/runbooks/identidade-orfa-registo.md`.
    logger.error(
      { err: { message: (e as Error)?.message, stack: (e as Error)?.stack } },
      '[registo] falha inesperada no provisionamento',
    );
    return falha(500, 'ERRO_INTERNO', 'Não foi possível concluir o registo.', {
      retomavel: true,
    });
  }

  const resposta = {
    tenantSlug: resultado.tenantSlug,
    mensagem: MENSAGEM_SUCESSO,
    sub,
    email: resultado.adminEmail,
  };
  await concluirChave(chave, resposta, resultado.tenantId);

  // 9. Efeitos externos — FORA da transacção (persistir-depois-enviar).
  //    O e-mail de verificação NÃO é disparado aqui: quem chama é que o envia
  //    depois de dar a sessão, porque a entrada no produto deixou de depender
  //    dele (ADR-0031). `sub` e `email` vão no resultado para isso mesmo.
  //
  //    Subscrição de trial no Stripe: best-effort, não bloqueia a resposta nem
  //    o acesso ao trial local. O cron de fallback cobre a falha.
  void criarSubscricaoTrial(resultado.tenantId, dados.planoId as PlanoId).catch(() => {});

  return {
    ok: true,
    repetido: false,
    tenantSlug: resultado.tenantSlug,
    sub,
    email: resultado.adminEmail,
    mensagem: MENSAGEM_SUCESSO,
  };
}
