/**
 * Regularizar o inventário de um período (ADR-0042, #764). Server Component: calcula a primeira
 * pré-visualização (sem custos declarados) e passa-a serializada ao formulário.
 */
import { notFound } from 'next/navigation';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { SemPermissao } from '@/components/patterns/sem-permissao';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { serializarDecimais } from '@/server/serializar';
import { preverRegularizacao } from '@/server/services/financas/regularizacao-inventario.service';
import { NotFoundError } from '@/lib/errors';
import { PageHeader } from '@/components/patterns';
import { RegularizarForm } from './_components/regularizar-form';

export default async function RegularizarPage({ params }: { params: Promise<{ periodoId: string }> }) {
  const { tenantId, userId } = await exigirSessaoDeTenant();
  const { periodoId } = await params;
  const ctx = { tenantId, userId };
  if (!(await permissoesDoPedido()).has('financas:fechar_periodo')) {
    return (
      <div className="p-6">
        <SemPermissao />
      </div>
    );
  }

  let previsao;
  try {
    previsao = await runWithTenantContext(ctx, () => preverRegularizacao({ periodoId }, ctx));
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }

  const base = '/contabilidade/regularizacao-inventario';
  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title={`Regularizar inventário ${previsao.periodo.codigo}`}
        description="Rever o inventário final e o custo das vendas antes de gravar o lançamento"
        breadcrumbs={[
          { label: 'Contabilidade', href: '/contabilidade' },
          { label: 'Regularização de inventário', href: base },
          { label: previsao.periodo.codigo, href: `${base}/${periodoId}` },
          { label: 'Regularizar' },
        ]}
      />
      <RegularizarForm periodoId={periodoId} previsaoInicial={serializarDecimais(previsao)} />
    </div>
  );
}
