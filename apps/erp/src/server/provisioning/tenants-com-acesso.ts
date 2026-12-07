import 'server-only';
import { prismaBase } from '@/server/db/client';
import { estadoDeAcesso, type EstadoAcesso, type EstadoAssinatura } from '@/lib/state-machines';

const TRABALHAM: ReadonlySet<EstadoAcesso> = new Set(['aberto', 'leitura']);

/**
 * Tenants em que os crons trabalham: não apagados pela GestPro (`Tenant.deletedAt`) e com a
 * `Assinatura` num estado que `estadoDeAcesso` (lib/state-machines.ts) trata como `aberto` ou
 * `leitura`. Ficam de fora os fechados (FECHADA, estados legados), os apagados e os que não
 * têm Assinatura (issue #198).
 *
 * A `Assinatura` liga-se ao `Tenant` por `tenantId` escalar, sem `@relation`
 * (regra de FK cross-domínio; está escrita no comentário de `tenant.prisma`).
 */
export async function listarTenantsComAcesso(): Promise<Array<{ id: string; slug: string }>> {
  const assinaturas = await prismaBase.assinatura.findMany({ select: { tenantId: true, estado: true } });
  const estadoPorTenant = new Map(assinaturas.map((a) => [a.tenantId, a.estado as EstadoAssinatura]));
  const tenants = await prismaBase.tenant.findMany({
    where: { id: { in: [...estadoPorTenant.keys()] } },
    select: { id: true, slug: true, deletedAt: true },
  });
  // A regra é a do `estadoDeAcesso` (#35: é o único que combina os dois donos do acesso);
  // aqui só se escolhe que acessos põem os crons a trabalhar.
  return tenants
    .filter((t) => {
      const estado = estadoPorTenant.get(t.id);
      // Sem Assinatura os crons não trabalham (#198), embora o acesso dele seja `aberto`.
      return estado !== undefined && TRABALHAM.has(estadoDeAcesso(estado, t.deletedAt !== null));
    })
    .map(({ id, slug }) => ({ id, slug }));
}
