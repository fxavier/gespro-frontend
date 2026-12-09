import 'server-only';
import { AppError } from '@/lib/errors';
import { getObjectStorage } from '@/lib/storage/objeto';
import { logger } from '@/server/observability/logger';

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
