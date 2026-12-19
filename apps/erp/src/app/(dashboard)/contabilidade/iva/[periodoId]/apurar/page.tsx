/**
 * Apurar IVA de um período — página de confirmação e execução.
 *
 * Servidor: verifica o período. Cliente: formulário de confirmação com
 * tratamento especial dos quatro códigos de recusa (ADR-0034 §4).
 *
 * NUNCA 'use client': gate-sc.mjs recusa esta página.
 */

import { redirect, notFound } from 'next/navigation';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import * as contabilidadeService from '@/server/services/financas/contabilidade.service';
import { PageHeader } from '@/components/patterns';
import { ApurarIvaForm } from './_components/apurar-iva-form';
import { AvisoBaseLegalIva } from '../../_components/aviso-base-legal-iva';

export default async function ApurarIvaPage({
  params,
}: {
  params: Promise<{ periodoId: string }>;
}) {
  const { session } = await exigirSessaoDeTenant();

  const { periodoId } = await params;
  const { tenantId, id: userId } = session.user;

  const ctx = { tenantId, userId };

  const periodos = await runWithTenantContext(ctx, () =>
    contabilidadeService.listarPeriodos({}, ctx)
  );
  const periodo = periodos.find((p) => p.id === periodoId);
  if (!periodo) notFound();
  // O período 13 só recebe o encerramento: não tem IVA a apurar (ADR-0035 §2/§7, #138)
  if (periodo.ordem === 13) redirect(`/contabilidade/iva/${periodoId}`);

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title="Apurar IVA"
        description={`Calcular e lançar o apuramento do IVA para o período ${periodo.codigo}`}
        breadcrumbs={[
          { label: 'Contabilidade', href: '/contabilidade' },
          { label: 'Apuramento de IVA', href: '/contabilidade/iva' },
          { label: periodo.codigo, href: `/contabilidade/iva/${periodoId}` },
          { label: 'Apurar' },
        ]}
      />
      <AvisoBaseLegalIva />
      <ApurarIvaForm periodoId={periodoId} periodoCodigo={periodo.codigo} />
    </div>
  );
}
