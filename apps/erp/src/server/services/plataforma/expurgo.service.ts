import 'server-only';
import { prismaBase } from '@/server/db/client';
import { logger } from '@/server/observability/logger';
import { eliminarUtilizador } from '@/server/auth/keycloak';
import { apagarTenantEmTx } from '@/server/provisioning/apagar-tenant';

/**
 * Expurgo de registos não verificados (ADR-0016 Camada 4).
 *
 * Um utilizador "não verificado" é aquele que completou o formulário de registo
 * mas nunca clicou no link de activação do Keycloak — `primeiroAcessoEm` é
 * `null`, o que significa que nunca entrou no ERP.
 *
 * Ao fim de 7 dias sem verificação (#42 — a base primeiro, a identidade depois):
 *   1. Numa transacção: tranca o tenant, volta a confirmar que ninguém entrou, apaga TODAS as
 *      linhas dele (`apagarTenantEmTx` — os modelos de domínio não têm FK para `Tenant`, não há
 *      cascade) e regista o expurgo no trilho global `AuditoriaPlataforma`. Falhou ⇒ nada foi
 *      apagado, nem na base nem no Keycloak.
 *   2. Só depois do commit, elimina as identidades do realm (best-effort, idempotente). Uma
 *      falha aqui deixa uma identidade sem `User` — inofensiva (ADR-0011), e a reconciliação
 *      diária reporta-a; o contrário (identidade apagada, `User` vivo) não pode acontecer.
 *
 * Auditoria: o `AuditLog` do tenant é dado do tenant e sai com ele. Fica uma linha em
 * `AuditoriaPlataforma` (APAGAR, entidade `Tenant`, código = slug) com o id, a data de criação
 * e as linhas apagadas por tabela — sem e-mails nem nomes.
 *
 * O critério para o tenant ser elegível: NENHUM dos seus utilizadores tem
 * `primeiroAcessoEm != null`. Se alguém do tenant já entrou (convite aceite ou
 * outro utilizador), o tenant não é expurgado.
 *
 * Idempotente: correr duas vezes não tem efeito na segunda corrida.
 *
 * Aviso: este serviço usa `prismaBase` (sem contexto de tenant) porque opera
 * transversalmente a vários tenants — é uma operação de plataforma.
 */

const DIAS_EXPURGO = 7;

/** Autor das linhas de `AuditoriaPlataforma` escritas pelo cron (não há pessoa nenhuma). */
export const SISTEMA_EXPURGO = 'sistema:expurgo';

export interface ResultadoExpurgo {
  elegiveisEncontrados: number;
  expurgados: number;
  falhas: number;
  timestamp: string;
}

export async function expurgarRegistosNaoVerificados(): Promise<ResultadoExpurgo> {
  const limiar = new Date(Date.now() - DIAS_EXPURGO * 24 * 60 * 60 * 1000);

  // Encontrar tenants elegíveis: criados há mais de 7 dias e SEM nenhum
  // utilizador que já tenha entrado (primeiroAcessoEm IS NOT NULL).
  const tenantsCandidatos = await prismaBase.tenant.findMany({
    where: {
      createdAt: { lt: limiar },
      // Só tenants onde TODOS os utilizadores têm primeiroAcessoEm null.
      // "none" = não existe nenhum user com primeiroAcessoEm não-null.
      users: { none: { primeiroAcessoEm: { not: null } } },
    },
    select: { id: true, slug: true, createdAt: true },
  });

  if (tenantsCandidatos.length === 0) {
    logger.info({}, '[expurgo] nenhum registo não verificado elegível para expurgo');
    return {
      elegiveisEncontrados: 0,
      expurgados: 0,
      falhas: 0,
      timestamp: new Date().toISOString(),
    };
  }

  logger.info(
    { elegiveisEncontrados: tenantsCandidatos.length },
    '[expurgo] registos não verificados encontrados',
  );

  let expurgados = 0;
  let falhas = 0;

  for (const tenant of tenantsCandidatos) {
    let subs: string[] | null;
    try {
      subs = await prismaBase.$transaction(
        async (tx) => {
          // Tranca e re-confirma: entre a leitura e aqui alguém pode ter entrado.
          const trancado = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Tenant" WHERE id = ${tenant.id} FOR UPDATE`;
          if (trancado.length === 0) return null; // já expurgado por outra corrida
          const utilizadores = await tx.user.findMany({
            where: { tenantId: tenant.id },
            select: { keycloakSub: true, primeiroAcessoEm: true },
          });
          if (utilizadores.some((u) => u.primeiroAcessoEm !== null)) return null; // alguém entrou entretanto

          const linhas = await apagarTenantEmTx(tx, tenant.id);
          await tx.auditoriaPlataforma.create({
            data: {
              keycloakSub: SISTEMA_EXPURGO,
              acao: 'APAGAR',
              entidade: 'Tenant',
              codigo: tenant.slug,
              antes: { id: tenant.id, criadoEm: tenant.createdAt.toISOString(), linhas },
            },
          });
          return utilizadores.map((u) => u.keycloakSub);
        },
        { timeout: 60_000 },
      );
    } catch (e) {
      falhas++;
      logger.error(
        { err: { message: (e as Error)?.message }, tenantId: tenant.id, tenantSlug: tenant.slug },
        '[expurgo] falha ao expurgar tenant — nada foi apagado; a continuar para o seguinte',
      );
      continue;
    }

    if (subs === null) continue; // deixou de ser elegível ou já não existe: nada apagado

    expurgados++;
    logger.info(
      { tenantId: tenant.id, tenantSlug: tenant.slug, utilizadores: subs.length },
      '[expurgo] tenant não verificado eliminado',
    );

    // 2. Identidades — só depois do commit.
    for (const sub of subs) {
      try {
        await eliminarUtilizador(sub);
      } catch (e) {
        logger.warn(
          { err: (e as Error)?.message, sub, tenantSlug: tenant.slug },
          '[expurgo] falha ao eliminar utilizador do Keycloak — identidade órfã, a reconciliação reporta-a',
        );
      }
    }
  }

  logger.info(
    { elegiveisEncontrados: tenantsCandidatos.length, expurgados, falhas },
    '[expurgo] ciclo concluído',
  );

  return {
    elegiveisEncontrados: tenantsCandidatos.length,
    expurgados,
    falhas,
    timestamp: new Date().toISOString(),
  };
}
