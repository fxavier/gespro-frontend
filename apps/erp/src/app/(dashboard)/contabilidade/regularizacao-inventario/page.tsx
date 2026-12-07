/**
 * Regularização de inventário — sistema periódico (ADR-0042, #764). Server Component.
 *
 * Escolha do sistema de inventário e lista dos períodos mensais com o estado da regularização.
 * NUNCA 'use client': gate-sc.mjs recusa.
 */
import Link from 'next/link';
import { Info } from 'lucide-react';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import {
  listarRegularizacoes,
  obterSistemaInventario,
} from '@/server/services/financas/regularizacao-inventario.service';
import { PageHeader, StatusBadge } from '@/components/patterns';
import { Button } from '@/components/ui/button';
import { formatarData } from '@/lib/format-date';
import { formatMZN } from '@/lib/format-currency';
import { SistemaInventarioForm } from './_components/sistema-inventario-form';

export default async function RegularizacaoInventarioPage() {
  const { tenantId, userId } = await exigirSessaoDeTenant();
  const ctx = { tenantId, userId };
  const permissoes = await permissoesDoPedido();
  const podeRegularizar = permissoes.has('financas:fechar_periodo');

  const [sistema, periodos] = await runWithTenantContext(ctx, () =>
    Promise.all([obterSistemaInventario(ctx), listarRegularizacoes(ctx)]),
  );

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title="Regularização de inventário"
        description="Custo das mercadorias vendidas por período: CMV = inventário inicial + compras − inventário final"
        breadcrumbs={[
          { label: 'Contabilidade', href: '/contabilidade' },
          { label: 'Regularização de inventário' },
        ]}
      />

      <SistemaInventarioForm sistema={sistema} podeAlterar={podeRegularizar} />

      {sistema !== 'PERIODICO' ? (
        <div className="rounded-lg border border-info/40 bg-info/10 p-4 text-sm flex items-start gap-3">
          <Info className="h-4 w-4 mt-0.5 text-info shrink-0" />
          <p className="text-muted-foreground">
            Sem o sistema periódico, as vendas não têm custo na DRE. Um período em que houve movimentos de
            stock só fecha depois de escolher o sistema.
          </p>
        </div>
      ) : null}

      <div className="rounded-lg border bg-card overflow-x-auto">
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="border-b">
              <th className="py-2 px-4 text-left font-medium text-muted-foreground">Período</th>
              <th className="py-2 px-4 text-left font-medium text-muted-foreground">Intervalo</th>
              <th className="py-2 px-4 text-left font-medium text-muted-foreground">Estado do período</th>
              <th className="py-2 px-4 text-left font-medium text-muted-foreground">Regularização</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Inventário final</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Custo das vendas</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Acção</th>
            </tr>
          </thead>
          <tbody>
            {periodos.map((p) => (
              <tr key={p.id} className="border-b last:border-0 hover:bg-muted/40 transition-colors">
                <td className="py-3 px-4 font-medium">{p.codigo}</td>
                <td className="py-3 px-4 text-muted-foreground">
                  {formatarData(p.dataInicio)} – {formatarData(p.dataFim)}
                </td>
                <td className="py-3 px-4"><StatusBadge status={p.estado} /></td>
                <td className="py-3 px-4">
                  {p.regularizacao ? (
                    <>
                      <StatusBadge status="REGULARIZADA" />
                      <span className="ml-2 text-xs text-muted-foreground">v{p.regularizacao.versao}</span>
                    </>
                  ) : (
                    <span className="text-muted-foreground">Por regularizar</span>
                  )}
                </td>
                <td className="py-3 px-4 text-right">{p.regularizacao ? formatMZN(p.regularizacao.valorEf.toString()) : '—'}</td>
                <td className="py-3 px-4 text-right">{p.regularizacao ? formatMZN(p.regularizacao.cmv.toString()) : '—'}</td>
                <td className="py-3 px-4 text-right">
                  {p.regularizacao ? (
                    <Button asChild size="sm" variant="ghost">
                      <Link href={`/contabilidade/regularizacao-inventario/${p.id}`}>Ver detalhe</Link>
                    </Button>
                  ) : sistema === 'PERIODICO' && p.estado === 'ABERTO' && podeRegularizar ? (
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/contabilidade/regularizacao-inventario/${p.id}/regularizar`}>Regularizar</Link>
                    </Button>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
