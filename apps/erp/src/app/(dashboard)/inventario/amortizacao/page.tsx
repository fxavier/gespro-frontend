/**
 * Amortização de Ativos — Server Component (NUNCA 'use client').
 * Mostra ativos activos com informação de amortização.
 */

import { Suspense } from 'react';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { ativosService } from '@/server/services/inventario/ativos.service';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { PageHeader } from '@/components/patterns';
import { TableSkeleton } from '../ativos/_components/table-skeletons';
import { diaCivilMaputo } from '@/lib/periodo-fiscal';
import { AmortizacaoTable } from './_components/amortizacao-table';
import { ProcessarAmortizacaoMes } from './_components/processar-amortizacao-mes';

async function AmortizacaoTableSection({ tenantId, userId }: { tenantId: string; userId: string }) {
  const ctx = { tenantId, userId };
  const result = await runWithTenantContext({ tenantId, userId }, () =>
    ativosService.listarAtivos({ estado: 'EM_USO', take: 50, orderBy: 'createdAt', orderDir: 'desc' }, ctx)
  );

  return <AmortizacaoTable data={result.items} nextCursor={result.nextCursor} />;
}

export default async function AmortizacaoPage() {
  const { session } = await exigirSessaoDeTenant();

  const { tenantId, id: userId } = session.user;
  const permissoes = await permissoesDoPedido();
  const podeProcessar = permissoes.has('ativos:admin');
  // Mês corrente no fuso de Maputo (o servidor corre em UTC).
  const [ano, mes] = diaCivilMaputo(new Date()).split('-').map(Number);

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title="Amortização de Ativos"
        description="Valores líquidos e planos de amortização dos ativos em uso"
        breadcrumbs={[
          { label: 'Inventário', href: '/inventario' },
          { label: 'Amortização' },
        ]}
        actions={podeProcessar ? <ProcessarAmortizacaoMes ano={ano} mes={mes} /> : undefined}
      />

      <Suspense fallback={<TableSkeleton rows={8} cols={7} />}>
        <AmortizacaoTableSection tenantId={tenantId} userId={userId} />
      </Suspense>
    </div>
  );
}
