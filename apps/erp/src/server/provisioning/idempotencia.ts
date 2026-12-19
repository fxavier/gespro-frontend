import 'server-only';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prismaBase } from '@/server/db/client';
import { BusinessRuleError } from '@/lib/errors';

/**
 * Idempotência de endpoints públicos por `Idempotency-Key` (spec 19, Req. 1.2).
 *
 * O registo cria um tenant inteiro: um retry do cliente (rede instável, duplo
 * clique, retry automático do site) NÃO pode provisionar uma segunda empresa.
 * A garantia é o índice `@unique` em `ChaveIdempotencia.chave`: quem consegue
 * inserir ganha o direito de provisionar; quem colide lê o resultado do
 * primeiro. Nunca `findFirst` + `create` (dois pedidos simultâneos passariam
 * ambos pelo `findFirst`).
 *
 * O `fingerprint` (SHA-256 do corpo) impede reutilizar a mesma chave com dados
 * diferentes — isso seria um pedido novo disfarçado de retry.
 */

export type EstadoChave = 'EM_CURSO' | 'CONCLUIDA' | 'FALHADA';

/**
 * Ao fim deste tempo, um `EM_CURSO` é considerado abandonado.
 *
 * Sem isto, um processo que morra entre `reservarChave` e `concluirChave`
 * (deploy a meio, OOM, timeout) deixava a chave presa em `EM_CURSO` para
 * sempre — e o cliente recebia 409 permanente, sem forma de se registar com
 * aquela chave. A transacção de provisionamento é atómica, portanto uma
 * tentativa interrompida não deixou tenant nenhum: repetir é seguro. Se a
 * identidade no Keycloak já tinha sido criada, a retoma reclama-a pelo `sub`
 * gravado na chave (#581); qualquer outra preexistente responde
 * `EMAIL_JA_REGISTADO` (#549).
 *
 * O valor é folgado face ao tempo real do provisionamento (~2 s) para nunca
 * apanhar um pedido ainda a decorrer.
 */
const MINUTOS_ABANDONO = 10;

export type ResultadoReserva =
  | { tipo: 'NOVA' }
  /** Pedido idêntico já concluído: devolver a MESMA resposta. */
  | { tipo: 'REPETIDA'; resposta: unknown }
  /** Pedido idêntico ainda a correr noutro processo. */
  | { tipo: 'EM_CURSO' }
  /** Mesma chave, corpo diferente. */
  | { tipo: 'CONFLITO' }
  /**
   * Tentativa anterior falhou (ou foi abandonada): pode repetir-se. `subCriado`
   * é a identidade Keycloak que uma tentativa anterior desta MESMA chave e
   * deste MESMO corpo criou (#581) — a única preexistente que a retoma pode
   * reclamar.
   */
  | { tipo: 'RETOMAVEL'; subCriado?: string };

export function fingerprintDe(corpo: unknown): string {
  return createHash('sha256').update(JSON.stringify(corpo)).digest('hex');
}

export async function reservarChave(
  chave: string,
  endpoint: string,
  fingerprint: string,
): Promise<ResultadoReserva> {
  try {
    await prismaBase.chaveIdempotencia.create({
      data: { chave, endpoint, fingerprint, estado: 'EM_CURSO' },
    });
    return { tipo: 'NOVA' };
  } catch (e) {
    if ((e as { code?: string })?.code !== 'P2002') throw e;
  }

  const existente = await prismaBase.chaveIdempotencia.findUnique({
    where: { chave },
    select: {
      endpoint: true,
      fingerprint: true,
      estado: true,
      respostaJson: true,
      keycloakSubCriado: true,
      updatedAt: true,
    },
  });
  if (!existente) return { tipo: 'NOVA' }; // apagada entretanto — tratar como nova

  // Antes de tudo o resto: um corpo diferente nunca chega a ver o `sub` gravado.
  if (existente.endpoint !== endpoint || existente.fingerprint !== fingerprint) {
    return { tipo: 'CONFLITO' };
  }

  if (existente.estado === 'CONCLUIDA') {
    return { tipo: 'REPETIDA', resposta: existente.respostaJson };
  }

  const subCriado = existente.keycloakSubCriado ?? undefined;

  if (existente.estado === 'FALHADA') {
    // Reabre para nova tentativa: a anterior não deixou tenant nenhum (a
    // transacção de provisionamento é atómica). Se a anterior já tinha criado
    // a identidade, a retoma pode reclamá-la pelo `sub` gravado (#581); sem
    // ele, a repetição responde `EMAIL_JA_REGISTADO` (#549).
    return reabrir(chave, 'FALHADA', undefined, subCriado);
  }

  // EM_CURSO. Se está parado há tempo de mais, o processo que o reservou morreu
  // sem concluir nem falhar — reabrir, senão a chave fica presa para sempre.
  const limite = new Date(Date.now() - MINUTOS_ABANDONO * 60 * 1000);
  if (existente.updatedAt < limite) {
    return reabrir(chave, 'EM_CURSO', limite, subCriado);
  }

  return { tipo: 'EM_CURSO' };
}

/**
 * Reabre a chave com um `UPDATE` condicional: quem afectar a linha ganha o
 * direito de repetir; os restantes vêem `EM_CURSO`. Mesmo padrão do consumo do
 * `jti` de handoff — nunca `findUnique` + `update` separados.
 */
async function reabrir(
  chave: string,
  estadoEsperado: EstadoChave,
  updatedAtAnteriorA?: Date,
  subCriado?: string,
): Promise<ResultadoReserva> {
  // `keycloakSubCriado` NÃO se limpa: é o que deixa a retoma reclamar a órfã.
  const { count } = await prismaBase.chaveIdempotencia.updateMany({
    where: {
      chave,
      estado: estadoEsperado,
      ...(updatedAtAnteriorA ? { updatedAt: { lt: updatedAtAnteriorA } } : {}),
    },
    data: { estado: 'EM_CURSO', respostaJson: Prisma.DbNull },
  });
  if (count !== 1) return { tipo: 'EM_CURSO' };
  return subCriado ? { tipo: 'RETOMAVEL', subCriado } : { tipo: 'RETOMAVEL' };
}

/**
 * Grava na chave o `sub` da identidade que ESTE pedido acabou de criar no
 * Keycloak (#581). Chamado logo a seguir ao 201, antes do provisionamento:
 * assim tanto um 5xx no passo 8 como um processo que morra a meio deixam a
 * órfã reclamável pela retoma da mesma chave com o mesmo corpo.
 *
 * Escreve sem olhar ao `estado`: um pedido lento pode ver a sua chave reaberta
 * (abandono) ou falhada por uma retoma concorrente, e a identidade que criou
 * continua a ser reclamável. O fingerprint é imutável por chave, logo quem
 * escreve aqui tem sempre o mesmo corpo.
 */
export async function registarSubCriado(chave: string, sub: string): Promise<void> {
  await prismaBase.chaveIdempotencia.updateMany({
    where: { chave },
    data: { keycloakSubCriado: sub },
  });
}

/**
 * Dentro da transacção do provisionamento, e antes de escrever o que quer que
 * seja: tranca a linha da chave (`FOR UPDATE`) e confirma que ela ainda guarda
 * o `sub` sobre o qual o pedido vai comprometer (#914).
 *
 * É a outra metade de `libertarSubCriado`. Um pedido lento pode ter a chave
 * reaberta por uma retoma (> 10 min) que reclama a mesma identidade, é recusada
 * e a apaga. Sem esta verificação o lento comprometia um tenant cujo `User`
 * aponta para uma identidade que já não existe. Com ela, as duas decisões —
 * «comprometo sobre este `sub`» e «apago este `sub`» — são tomadas sob a mesma
 * tranca e uma vê sempre o efeito da outra.
 *
 * A tranca da chave é a PRIMEIRA da transacção do registo (ordem: chave →
 * Tenant/User/…); `libertarSubCriado` só tranca a chave e lê `User`.
 */
export async function exigirSubDaChaveNaTx(
  tx: Prisma.TransactionClient,
  chave: string,
  sub: string,
): Promise<void> {
  const linhas = await tx.$queryRaw<{ keycloakSubCriado: string | null }[]>`
    SELECT "keycloakSubCriado" FROM "ChaveIdempotencia" WHERE chave = ${chave} FOR UPDATE`;
  if (linhas[0]?.keycloakSubCriado !== sub) {
    throw new BusinessRuleError(CODIGO_REGISTO_RETOMADO, MENSAGEM_REGISTO_RETOMADO);
  }
}

export const CODIGO_REGISTO_RETOMADO = 'REGISTO_RETOMADO';
export const MENSAGEM_REGISTO_RETOMADO =
  'Este registo foi retomado por outro pedido e não pôde ser concluído. Actualize a página e tente de novo.';

/**
 * Decide, sob a tranca da chave, se a identidade `sub` pode ser apagada — e,
 * se pode, esquece-a na chave ANTES do apagamento no Keycloak (#914).
 *
 * Devolve `false` quando já há `User` a referenciá-la (a identidade tem dono:
 * não se toca). Devolve `true` depois de limpar `keycloakSubCriado`: a partir
 * daí nenhum pedido desta chave compromete sobre o `sub` (`exigirSubDaChaveNaTx`
 * recusa) e a retoma seguinte volta a passar pelo captcha (#581).
 *
 * A leitura de `User` vem depois da tranca, e em READ COMMITTED cada instrução
 * tem o seu instantâneo: se outro pedido segurava a chave na sua transacção de
 * provisionamento, esta espera pelo commit dele e vê o `User` que ele escreveu.
 */
export async function libertarSubCriado(chave: string, sub: string): Promise<boolean> {
  return prismaBase.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "ChaveIdempotencia" WHERE chave = ${chave} FOR UPDATE`;
    const dono = await tx.user.findFirst({ where: { keycloakSub: sub }, select: { id: true } });
    if (dono) return false;
    await tx.chaveIdempotencia.updateMany({
      where: { chave, keycloakSubCriado: sub },
      data: { keycloakSubCriado: null },
    });
    return true;
  });
}

/**
 * O apagamento no Keycloak falhou depois de `libertarSubCriado`: a identidade
 * continua lá, e volta a ser reclamável pela retoma desta chave (#581). Só
 * repõe se ninguém gravou entretanto outro `sub`.
 */
export async function reporSubCriado(chave: string, sub: string): Promise<void> {
  await prismaBase.chaveIdempotencia.updateMany({
    where: { chave, keycloakSubCriado: null },
    data: { keycloakSubCriado: sub },
  });
}

export async function concluirChave(
  chave: string,
  resposta: unknown,
  tenantId?: string,
): Promise<void> {
  await prismaBase.chaveIdempotencia.updateMany({
    where: { chave },
    data: {
      estado: 'CONCLUIDA',
      respostaJson: resposta as never,
      ...(tenantId ? { tenantId } : {}),
    },
  });
}

/**
 * Nunca rebaixa uma chave `CONCLUIDA` (#914): um pedido concorrente da mesma
 * chave que falhe depois de outro ter concluído não pode apagar a resposta
 * gravada — a reentrega seguinte tem de a servir.
 */
export async function falharChave(chave: string): Promise<void> {
  await prismaBase.chaveIdempotencia.updateMany({
    where: { chave, estado: { not: 'CONCLUIDA' } },
    data: { estado: 'FALHADA' },
  });
}
