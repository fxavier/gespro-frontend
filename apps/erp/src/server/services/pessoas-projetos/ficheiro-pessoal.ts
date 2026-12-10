import 'server-only';
import { AppError } from '@/lib/errors';
import { getObjectStorage, keyParaUrlRef } from '@/lib/storage/objeto';
import { prismaBase } from '@/server/db/client';
import { logger } from '@/server/observability/logger';
import type { Ctx } from '@/server/services/types';

/**
 * Outro registo de pessoas ainda usa este ficheiro? Pergunta-se antes de apagar (#750): `url`,
 * `cvUrl` e `fotoUrl` são escritos pelo cliente, e nada impede dois registos de apontarem para a
 * mesma key. O ficheiro sai com o último que o usa.
 *
 * `prismaBase` de propósito: a foto de um colaborador arquivado também conta.
 * ponytail: sem tranca. Uma referência criada entre esta leitura e o apagamento fica sem ficheiro; e
 * dois registos com o mesmo ficheiro, removidos ao mesmo tempo, vêem-se um ao outro e deixam-no no
 * armazenamento (o utilizador recebe o aviso). Para fechar as duas: tabela de referências com FK.
 */
export async function ficheiroUsadoPorOutro(key: string, registoId: string, ctx: Ctx): Promise<boolean> {
  const { tenantId } = ctx;
  const refs = { in: [key, keyParaUrlRef(key)] };
  const select = { id: true } as const;
  const usos = await Promise.all([
    prismaBase.documentoColaborador.findFirst({
      where: { tenantId, deletedAt: null, id: { not: registoId }, OR: [{ storageKey: key }, { url: refs }] },
      select,
    }),
    prismaBase.candidato.findFirst({ where: { tenantId, id: { not: registoId }, cvUrl: refs }, select }),
    prismaBase.colaborador.findFirst({ where: { tenantId, fotoUrl: refs }, select }),
  ]);
  return usos.some(Boolean);
}

/**
 * Apaga do armazenamento um ficheiro com dados pessoais (#750) — ANTES da escrita na base.
 *
 * A ordem é a inversa da do ADR-0017 §2 (adenda de 2026-12-09). Se o armazenamento falhar, isto
 * lança, a base não muda e o utilizador continua a ver o registo, com a mensagem de erro: repete a
 * acção. Se for a base a falhar depois, o registo também continua visível e repetir resulta, porque
 * apagar uma key que já não existe não é erro. Em nenhum dos casos se diz «removido» com o ficheiro lá.
 *
 * Chama-se sempre FORA de uma transacção. Quem chama já verificou que a key é do registo.
 * A key não vai para o log: traz o nome do ficheiro, que costuma ser o da pessoa.
 */
export async function apagarFicheiroPessoal(
  key: string,
  registo: { entidade: 'DocumentoColaborador' | 'Candidato'; id: string },
  mensagemDeFalha: string,
): Promise<void> {
  try {
    await getObjectStorage().delete(key);
  } catch (e) {
    logger.error(
      { ...registo, erro: e instanceof Error ? e.name : 'desconhecido' },
      'falha ao apagar um ficheiro com dados pessoais no armazenamento',
    );
    throw new AppError('ARMAZENAMENTO_INDISPONIVEL', mensagemDeFalha, 503);
  }
}
