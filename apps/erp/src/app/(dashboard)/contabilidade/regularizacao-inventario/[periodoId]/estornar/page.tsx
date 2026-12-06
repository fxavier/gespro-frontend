/**
 * Estornar a regularização de inventário activa de um período (ADR-0042, #764). Server Component.
 * Só a mais recente se estorna — o serviço recusa as outras com REGULARIZACAO_POSTERIOR_ACTIVA.
 */
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AlertTriangle } from 'lucide-react';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { SemPermissao } from '@/components/patterns/sem-permissao';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { prismaBase } from '@/server/db/client';
import { obterRegularizacaoDoPeriodo } from '@/server/services/financas/regularizacao-inventario.service';
import { PageHeader } from '@/components/patterns';
import { Button } from '@/components/ui/button';
import { EstornarRegularizacaoForm } from './_components/estornar-regularizacao-form';

export default async function EstornarRegularizacaoPage({ params }: { params: Promise<{ periodoId: string }> }) {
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

  const periodo = await prismaBase.periodoContabil.findFirst({
    where: { id: periodoId, tenantId: ctx.tenantId },
    select: { codigo: true },
  });
  if (!periodo) notFound();
  const reg = await runWithTenantContext(ctx, () => obterRegularizacaoDoPeriodo(periodoId, ctx));

  const base = '/contabilidade/regularizacao-inventario';
  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title="Estornar regularização de inventário"
        description={reg ? `Estornar a versão ${reg.versao} do período ${periodo.codigo}` : undefined}
        breadcrumbs={[
          { label: 'Contabilidade', href: '/contabilidade' },
          { label: 'Regularização de inventário', href: base },
          { label: periodo.codigo, href: `${base}/${periodoId}` },
          { label: 'Estornar' },
        ]}
      />
      {reg ? (
        <EstornarRegularizacaoForm regularizacaoId={reg.id} versao={reg.versao} periodoId={periodoId} />
      ) : (
        <div className="max-w-2xl rounded-lg border bg-muted/20 p-5 flex items-start gap-3">
          <AlertTriangle className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />
          <div className="space-y-2">
            <p className="text-sm">O período {periodo.codigo} não tem nenhuma regularização activa.</p>
            <Button asChild size="sm" variant="outline">
              <Link href={`${base}/${periodoId}`}>Voltar ao detalhe</Link>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
