import 'server-only';
import { prismaBase } from '@/server/db/client';
import { logger } from '@/server/observability/logger';
import { eliminarUtilizador } from '@/server/auth/keycloak';
import { apagarTenantEmTx } from '@/server/provisioning/apagar-tenant';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import { assinaturaCancelavel, estadoDeAcesso, type EstadoAssinatura } from '@/lib/state-machines';

/**
 * Eliminação de um tenant A PEDIDO do cliente (#726, ADR-0027 §7).
 *
 * Nada se apaga por temporizador: apagar é um acto pedido pelo cliente, por escrito, e executado pela
 * operação GestPro com `scripts/eliminar-tenant.ts`, seguindo `docs/runbooks/eliminacao-tenant.md`.
 * Não há action nem ecrã: é irreversível, raro e exige uma segunda pessoa a autorizar — fica fora da
 * superfície da aplicação.
 *
 * Mesmo desenho do expurgo (#42): a base primeiro, numa só transacção (`apagarTenantEmTx`) com uma
 * linha no trilho global `AuditoriaPlataforma` (autor, referência do pedido, linhas por tabela — sem
 * e-mails nem nomes); só depois do commit, as identidades do Keycloak (best-effort). Uma identidade
 * que falhe fica em `identidadesPorEliminar` para o operador a apagar à mão.
 *
 * Guardas, lidas com o `Tenant` trancado:
 *   - a confirmação repete o slug (o operador escreve-o duas vezes);
 *   - subscrição viva (TRIAL/ATIVA) recusa — continuaria a cobrar; cancela-se primeiro;
 *   - acesso aberto recusa — um tenant sem Assinatura tem de ser desactivado pela GestPro antes.
 *
 * Não toca no armazenamento de objectos, nas cópias de segurança nem no Stripe: são passos do runbook.
 */

export interface PedidoEliminacao {
  slug: string;
  /** O slug outra vez, escrito à parte. */
  confirmacao: string;
  /** Quem executa (identificador da pessoa da operação). Vai para `AuditoriaPlataforma.keycloakSub`. */
  autor: string;
  /** Referência do pedido escrito do cliente (registo de pedidos, fora da base). */
  pedido: string;
  /** Corre a transacção até ao fim e reverte-a: devolve as linhas que sairiam. */
  simular?: boolean;
}

export interface ResultadoEliminacao {
  tenantId: string;
  simulado: boolean;
  /** Linhas apagadas (ou a apagar) por tabela, `Tenant` incluído. */
  linhas: Record<string, number>;
  /** Subs do Keycloak cuja eliminação falhou — o operador apaga-as à mão. */
  identidadesPorEliminar: string[];
}

class Simulacao extends Error {
  constructor(readonly resultado: { tenantId: string; linhas: Record<string, number> }) {
    super('simulação — reverte');
  }
}

export async function eliminarTenantAPedido(input: PedidoEliminacao): Promise<ResultadoEliminacao> {
  const slug = input.slug.trim();
  if (input.confirmacao.trim() !== slug) {
    throw new BusinessRuleError('CONFIRMACAO_NAO_CONFERE', 'A confirmação tem de repetir o identificador da empresa');
  }
  if (!input.autor.trim()) throw new BusinessRuleError('AUTOR_OBRIGATORIO', 'Indique quem executa a eliminação');
  if (!input.pedido.trim()) {
    throw new BusinessRuleError('PEDIDO_SEM_REFERENCIA', 'Indique a referência do pedido escrito do cliente');
  }

  let feito: { tenantId: string; linhas: Record<string, number>; subs: string[] };
  try {
    feito = await prismaBase.$transaction(
      async (tx) => {
        const [tenant] = await tx.$queryRaw<{ id: string; deletedAt: Date | null; createdAt: Date }[]>`
          SELECT id, "deletedAt", "createdAt" FROM "Tenant" WHERE slug = ${slug} FOR UPDATE`;
        if (!tenant) throw new NotFoundError('Empresa não encontrada');

        const assinatura = await tx.assinatura.findFirst({ where: { tenantId: tenant.id }, select: { estado: true } });
        if (assinatura && assinaturaCancelavel(assinatura.estado)) {
          throw new BusinessRuleError(
            'ASSINATURA_VIVA',
            'A subscrição ainda está activa: cancele-a antes de eliminar a empresa',
          );
        }
        const acesso = estadoDeAcesso((assinatura?.estado ?? null) as EstadoAssinatura | null, tenant.deletedAt !== null);
        if (acesso === 'aberto') {
          throw new BusinessRuleError(
            'TENANT_COM_ACESSO_ABERTO',
            'A empresa ainda tem acesso aberto: desactive-a antes de a eliminar',
          );
        }

        const subs = (await tx.user.findMany({ where: { tenantId: tenant.id }, select: { keycloakSub: true } }))
          .map((u) => u.keycloakSub)
          .filter((s): s is string => !!s);
        const linhas = await apagarTenantEmTx(tx, tenant.id);
        if (input.simular) throw new Simulacao({ tenantId: tenant.id, linhas });

        await tx.auditoriaPlataforma.create({
          data: {
            keycloakSub: input.autor.trim(),
            acao: 'APAGAR',
            entidade: 'Tenant',
            codigo: slug,
            antes: {
              id: tenant.id,
              criadoEm: tenant.createdAt.toISOString(),
              motivo: 'PEDIDO_DO_CLIENTE',
              pedido: input.pedido.trim(),
              linhas,
            },
          },
        });
        return { tenantId: tenant.id, linhas, subs };
      },
      { timeout: 120_000 },
    );
  } catch (e) {
    if (e instanceof Simulacao) {
      return { ...e.resultado, simulado: true, identidadesPorEliminar: [] };
    }
    throw e;
  }

  logger.info({ tenantId: feito.tenantId, tenantSlug: slug, utilizadores: feito.subs.length }, '[eliminacao] tenant eliminado a pedido');

  const identidadesPorEliminar: string[] = [];
  for (const sub of feito.subs) {
    try {
      await eliminarUtilizador(sub);
    } catch (e) {
      identidadesPorEliminar.push(sub);
      logger.warn({ err: (e as Error)?.message, sub, tenantSlug: slug }, '[eliminacao] identidade por eliminar no Keycloak');
    }
  }

  return { tenantId: feito.tenantId, simulado: false, linhas: feito.linhas, identidadesPorEliminar };
}
