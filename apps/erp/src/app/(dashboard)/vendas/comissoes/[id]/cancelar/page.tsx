/**
 * Cancelar Comissão (#131) — Server Component (NUNCA 'use client').
 *
 * Rota própria porque recolhe dados (o motivo): um campo de texto é formulário, logo é rota,
 * não AlertDialog. Só se cancela o que o serviço aceita (`cancelavel`: PENDENTE ou APROVADA,
 * fora da folha e que não seja acerto — #751), com a permissão `comissoes:gerir`; o resto volta ao detalhe.
 */

import { notFound, redirect } from 'next/navigation';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { comissaoService } from '@/server/services/comercial/index';
import { NotFoundError } from '@/lib/errors';
import { PageHeader, StatusBadge } from '@/components/patterns';
import { formatMZN } from '@/lib/format-currency';
import { CancelarComissaoForm } from './_components/cancelar-comissao-form';

interface Props {
  params: Promise<{ id: string }>;
}

export default async function CancelarComissaoPage({ params }: Props) {
  const { id } = await params;

  const { session } = await exigirSessaoDeTenant();

  const { tenantId, id: userId } = session.user;
  const ctx = { tenantId, userId };
  const permissoes = await permissoesDoPedido();

  let comissao;
  try {
    comissao = await runWithTenantContext(ctx, () => comissaoService.obter(id, ctx));
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }

  const detalhe = `/vendas/comissoes/${id}`;
  if (
    !comissao.cancelavel ||
    !permissoes.has('comissoes:gerir')
  ) {
    redirect(detalhe);
  }

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title="Cancelar Comissão"
        description={`Comissão de ${formatMZN(comissao.valorComissao)} sobre a venda ${comissao.vendaId.slice(-8)}`}
        breadcrumbs={[
          { label: 'Vendas', href: '/vendas' },
          { label: 'Comissões', href: '/vendas/comissoes' },
          { label: id.slice(-8), href: detalhe },
          { label: 'Cancelar' },
        ]}
        badge={<StatusBadge status={comissao.status} />}
      />

      <CancelarComissaoForm id={id} />
    </div>
  );
}
