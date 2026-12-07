/**
 * Detalhe da regularização de inventário activa de um período (ADR-0042, #764). Server Component.
 */
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { prismaBase } from '@/server/db/client';
import { obterRegularizacaoDoPeriodo } from '@/server/services/financas/regularizacao-inventario.service';
import { PageHeader, StatusBadge, EmptyState } from '@/components/patterns';
import { Button } from '@/components/ui/button';
import { formatMZN } from '@/lib/format-currency';
import { formatarData } from '@/lib/format-date';

const ROTULO_ORIGEM: Record<string, string> = { MEDIO_PERIODO: 'Médio do período', DECLARADO: 'Declarado' };

export default async function DetalheRegularizacaoPage({ params }: { params: Promise<{ periodoId: string }> }) {
  const { tenantId, userId } = await exigirSessaoDeTenant();
  const { periodoId } = await params;
  const ctx = { tenantId, userId };
  const podeEstornar = (await permissoesDoPedido()).has('financas:fechar_periodo');

  const periodo = await prismaBase.periodoContabil.findFirst({
    where: { id: periodoId, tenantId: ctx.tenantId },
    select: { id: true, codigo: true, estado: true, dataInicio: true, dataFim: true },
  });
  if (!periodo) notFound();
  const reg = await runWithTenantContext(ctx, () => obterRegularizacaoDoPeriodo(periodoId, ctx));

  const base = '/contabilidade/regularizacao-inventario';
  const cabecalho = (
    <PageHeader
      title={`Regularização de inventário ${periodo.codigo}`}
      description={`${formatarData(periodo.dataInicio)} – ${formatarData(periodo.dataFim)}`}
      breadcrumbs={[
        { label: 'Contabilidade', href: '/contabilidade' },
        { label: 'Regularização de inventário', href: base },
        { label: periodo.codigo },
      ]}
    />
  );

  if (!reg) {
    return (
      <div className="p-6 space-y-6">
        {cabecalho}
        <EmptyState
          title="Período por regularizar"
          description="Este período não tem uma regularização activa."
          action={
            podeEstornar ? (
              <Button asChild size="sm" variant="outline">
                <Link href={`${base}/${periodoId}/regularizar`}>Regularizar</Link>
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  const resumo: Array<[string, string]> = [
    ['Inventário inicial (Ei)', formatMZN(reg.valorEi.toString())],
    ['Compras do período', formatMZN(reg.valorCompras.toString())],
    ['Inventário final (Ef)', formatMZN(reg.valorEf.toString())],
    ['Custo das mercadorias vendidas', formatMZN(reg.cmv.toString())],
  ];
  if (reg.inicial) {
    resumo.push(
      ['Saldo de compras anterior (211)', formatMZN(reg.saldo211Anterior.toString())],
      ['Custo anterior levado a 6112', formatMZN(reg.ajusteCusto.toString())],
      ['Levado a 59 Resultados transitados', formatMZN(reg.ajusteResultadosTransitados.toString())],
    );
  }

  return (
    <div className="p-6 space-y-6">
      {cabecalho}
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge status={reg.estado} />
        <span className="text-sm text-muted-foreground">
          Versão {reg.versao}{reg.inicial ? ' · primeira regularização' : ''}
        </span>
        <div className="ml-auto flex gap-2">
          {reg.lancamentoId ? (
            <Button asChild size="sm" variant="outline">
              <Link href={`/contabilidade/lancamentos/${reg.lancamentoId}`}>Ver lançamento</Link>
            </Button>
          ) : null}
          {podeEstornar && periodo.estado === 'ABERTO' ? (
            <Button asChild size="sm" variant="outline">
              <Link href={`${base}/${periodoId}/estornar`}>Estornar</Link>
            </Button>
          ) : null}
        </div>
      </div>

      <dl className="rounded-lg border bg-card p-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {resumo.map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="font-medium tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      <div className="rounded-lg border bg-card overflow-x-auto">
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="border-b">
              <th className="py-2 px-4 text-left font-medium text-muted-foreground">Produto</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Qtd. inicial</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Valor inicial</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Qtd. recebida</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Valor recebido</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Qtd. final</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Custo unitário</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Valor final</th>
              <th className="py-2 px-4 text-left font-medium text-muted-foreground">Origem do custo</th>
            </tr>
          </thead>
          <tbody>
            {reg.linhas.map((l) => (
              <tr key={l.id} className="border-b last:border-0">
                <td className="py-2 px-4"><span className="font-mono text-xs">{l.produtoSku}</span> {l.produtoNome}</td>
                <td className="py-2 px-4 text-right">{l.quantidadeEi.toString()}</td>
                <td className="py-2 px-4 text-right">{formatMZN(l.valorEi.toString())}</td>
                <td className="py-2 px-4 text-right">{l.quantidadeRecebida.toString()}</td>
                <td className="py-2 px-4 text-right">{formatMZN(l.valorRecebido.toString())}</td>
                <td className="py-2 px-4 text-right">{l.quantidadeEf.toString()}</td>
                <td className="py-2 px-4 text-right">{l.custoUnitario.toString()}</td>
                <td className="py-2 px-4 text-right">{formatMZN(l.valorEf.toString())}</td>
                <td className="py-2 px-4">{l.origemCusto ? ROTULO_ORIGEM[l.origemCusto] : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
