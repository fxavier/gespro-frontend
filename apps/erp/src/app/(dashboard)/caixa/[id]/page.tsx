/**
 * Detalhe de Sessão de Caixa — Server Component.
 *
 * A listagem já oferecia «Ver detalhe» e linhas clicáveis para esta rota;
 * faltava a página. Mostra o resumo financeiro calculado pelo servidor
 * (`resumoSessao` — nunca recalculado no cliente) e o extracto de movimentos.
 */

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowDownCircle, ArrowUpCircle, Lock, XCircle } from 'lucide-react';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import * as caixaService from '@/server/services/financas/caixa.service';
import { integracoesDoCaixa } from '@/server/services/financas/integracao-pos';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader, StatusBadge } from '@/components/patterns';
import { formatMZN } from '@/lib/format-currency';
import { formatarData, formatarDataExtensa } from '@/lib/format-date';
import { acoesSessaoCaixa } from '@/lib/caixa-acoes';
import { MovimentosTable, type MovimentoCaixaResumo } from '../_components/movimentos-table';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';

export default async function SessaoCaixaDetalhePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { session } = await exigirSessaoDeTenant();
  const { tenantId, id: userId } = session.user;
  const permissoes = await permissoesDoPedido();
  const { id } = await params;
  const ctx = { tenantId, userId };

  const dados = await runWithTenantContext(ctx, async () => {
    const sessao = await caixaService.obterSessao(id, ctx);
    if (!sessao) return null;
    return {
      sessao,
      resumo: await caixaService.resumoSessao(sessao.id, ctx),
      sessoesPOS: await integracoesDoCaixa(sessao.id, ctx),
    };
  });
  if (!dados) notFound();

  const { sessao, resumo } = dados;
  // ADR-0057: só interessa mostrar quando alguma sessão POS deste caixa integra por sessão.
  const sessoesPorSessao = dados.sessoesPOS.filter((s) => s.integracao === 'POR_SESSAO');
  const aberta = sessao.status === 'ABERTA';
  // #146: que acções aparecem é a função única, a mesma das rotas sangria/reforco/cancelar.
  const acoes = acoesSessaoCaixa({
    status: sessao.status,
    movimentos: sessao.movimentos,
    permissoes: [...permissoes],
  });

  // Decimal → string na fronteira SC→CC.
  const movimentos: MovimentoCaixaResumo[] = sessao.movimentos.map((m) => ({
    id: m.id,
    tipo: m.tipo,
    valor: m.valor.toString(),
    descricao: m.descricao,
    observacoes: m.observacoes ?? null,
    dataMovimento: m.dataMovimento.toISOString(),
  }));

  const diferenca = resumo.diferenca ? Number(resumo.diferenca) : null;

  const valores: { label: string; value: string; className?: string }[] = [
    { label: 'Fundo inicial', value: formatMZN(resumo.fundoInicial.toString()) },
    {
      label: 'Entradas',
      value: formatMZN(resumo.totalEntradas.toString()),
      className: 'text-success',
    },
    {
      label: 'Saídas',
      value: formatMZN(resumo.totalSaidas.toString()),
      className: 'text-destructive',
    },
    {
      label: aberta ? 'Saldo esperado' : 'Saldo esperado ao fecho',
      value: formatMZN(resumo.saldoEsperado.toString()),
    },
    {
      label: 'Contagem física',
      value: resumo.fundoFinal ? formatMZN(resumo.fundoFinal.toString()) : '—',
    },
    {
      label: 'Diferença',
      value: diferenca === null ? '—' : `${diferenca > 0 ? '+' : ''}${formatMZN(String(diferenca))}`,
      className:
        diferenca === null || diferenca === 0
          ? undefined
          : diferenca > 0
            ? 'text-info'
            : 'text-destructive',
    },
  ];

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title={`Sessão ${sessao.numero}`}
        description={`Aberta a ${formatarDataExtensa(sessao.dataAbertura)}${
          sessao.dataFechamento ? ` · fechada a ${formatarDataExtensa(sessao.dataFechamento)}` : ''
        }`}
        breadcrumbs={[{ label: 'Caixa', href: '/caixa' }, { label: sessao.numero }]}
        badge={<StatusBadge status={sessao.status} />}
        actions={
          aberta ? (
            <div className="flex flex-wrap gap-2">
              {acoes.reforco && (
                <Button asChild size="sm" variant="outline">
                  <Link href={`/caixa/${sessao.id}/reforco`}>
                    <ArrowDownCircle className="h-4 w-4 mr-2" />
                    Registar reforço
                  </Link>
                </Button>
              )}
              {acoes.sangria && (
                <Button asChild size="sm" variant="outline">
                  <Link href={`/caixa/${sessao.id}/sangria`}>
                    <ArrowUpCircle className="h-4 w-4 mr-2" />
                    Registar sangria
                  </Link>
                </Button>
              )}
              {acoes.cancelar && (
                <Button asChild size="sm" variant="outline">
                  <Link href={`/caixa/${sessao.id}/cancelar`}>
                    <XCircle className="h-4 w-4 mr-2" />
                    Cancelar sessão
                  </Link>
                </Button>
              )}
              <Button asChild size="sm">
                <Link href={`/caixa/fechamento?sessaoId=${sessao.id}`}>
                  <Lock className="h-4 w-4 mr-2" />
                  Fechar caixa
                </Link>
              </Button>
            </div>
          ) : null
        }
      />

      <Card>
        <CardContent className="pt-6">
          <dl className="grid grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-3 lg:grid-cols-6">
            {valores.map((v) => (
              <div key={v.label} className="space-y-1">
                <dt className="text-xs uppercase tracking-wide text-muted-foreground">{v.label}</dt>
                <dd className={`text-sm font-medium tabular-nums ${v.className ?? ''}`}>
                  {v.value}
                </dd>
              </div>
            ))}
          </dl>

          {sessao.observacoes && (
            <p className="mt-6 border-t pt-4 text-sm text-muted-foreground">{sessao.observacoes}</p>
          )}
        </CardContent>
      </Card>

      {sessoesPorSessao.length > 0 && (
        <section className="space-y-3" data-testid="integracao-sessoes-pos">
          <h2 className="text-lg font-semibold tracking-tight">Integração contabilística das sessões POS</h2>
          <ul className="space-y-2 text-sm">
            {sessoesPorSessao.map((s) => (
              <li key={s.sessaoPOSId} className="rounded-lg border p-3">
                <p className="font-medium">
                  Sessão POS de {s.vendedorNome ?? 'vendedor desconhecido'}{' '}
                  <span className="text-muted-foreground font-normal">· {s.status === 'FECHADA' ? 'fechada' : s.status === 'SUSPENSA' ? 'suspensa' : 'aberta'}</span>
                </p>
                {s.lancamentos.length === 0 ? (
                  <p className="text-muted-foreground">
                    {s.status === 'FECHADA'
                      ? 'Sem vendas a lançar.'
                      : 'As vendas desta sessão são lançadas na contabilidade quando a sessão fechar.'}
                  </p>
                ) : (
                  <ul className="mt-1 space-y-0.5">
                    {s.lancamentos.map((l) => (
                      <li key={l.id}>
                        <Link
                          href={`/contabilidade/lancamentos/${l.id}`}
                          className="text-primary underline-offset-4 hover:underline"
                        >
                          Lançamento {l.numero}
                        </Link>{' '}
                        <span className="text-muted-foreground">
                          de {formatarData(l.data)} · {l.numeroDocumentos}{' '}
                          {l.numeroDocumentos === 1 ? 'documento' : 'documentos'} · {formatMZN(l.total)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold tracking-tight">
          Movimentos <span className="text-muted-foreground">({movimentos.length})</span>
        </h2>
        <MovimentosTable data={movimentos} />
      </section>
    </div>
  );
}
