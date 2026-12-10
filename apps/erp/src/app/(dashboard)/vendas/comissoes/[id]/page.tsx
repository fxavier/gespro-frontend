/**
 * Detalhe de Comissão (#131) — Server Component (NUNCA 'use client').
 *
 * PENDENTE → «Aprovar»; APROVADA → «Marcar como paga» (ambos confirmados por AlertDialog).
 * Cancelar recolhe um motivo, logo é rota própria (`/cancelar`). PAGA e CANCELADA são terminais.
 * Pagar só muda o estado — não lança na contabilidade.
 *
 * #751: mostra os acertos (anulação, devolução, troca, nota de crédito) e o que resta da comissão. Uma
 * comissão num recibo processado, ou um acerto que segue a original, não tem acções próprias.
 */

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, XCircle } from 'lucide-react';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { comissaoService } from '@/server/services/comercial/index';
import { NotFoundError } from '@/lib/errors';
import { PageHeader, StatusBadge } from '@/components/patterns';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatMZN } from '@/lib/format-currency';
import { formatarDataHora } from '@/lib/format-date';
import { ComissaoAcoes } from './_components/comissao-acoes';

interface Props {
  params: Promise<{ id: string }>;
}

function Campo({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

export default async function ComissaoDetalhePage({ params }: Props) {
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

  const podeGerir = permissoes.has('comissoes:gerir');
  const podePagar = permissoes.has('comissoes:pagar');
  const emFolha = comissao.status === 'APROVADA' && comissao.payrollId !== null;
  const titulo = comissao.acertoDeId ? 'Acerto de comissão' : 'Comissão';

  const situacao = emFolha
    ? 'Incluída numa folha de salários processada: é paga com a folha.'
    : comissao.segueOriginal
      ? 'Este acerto avança com a comissão que corrige.'
      : comissao.status === 'APROVADA' && (comissao.transitaFolha || comissao.acertoDeId)
        ? 'Entra na próxima folha de salários a processar.'
        : null;

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title={`${titulo} ${id.slice(-8)}`}
        description={`${titulo} de ${formatMZN(comissao.valorComissao)} sobre a venda ${comissao.vendaId.slice(-8)}`}
        breadcrumbs={[
          { label: 'Vendas', href: '/vendas' },
          { label: 'Comissões', href: '/vendas/comissoes' },
          { label: id.slice(-8) },
        ]}
        badge={<StatusBadge status={comissao.status} />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/vendas/comissoes">
                <ArrowLeft className="h-4 w-4 mr-1.5" aria-hidden="true" />
                Comissões
              </Link>
            </Button>
            {comissao.cancelavel && podeGerir && (
              <Button asChild variant="outline" size="sm">
                <Link href={`/vendas/comissoes/${id}/cancelar`}>
                  <XCircle className="h-4 w-4 mr-1.5" aria-hidden="true" />
                  Cancelar comissão
                </Link>
              </Button>
            )}
            {!emFolha && !comissao.segueOriginal && (
              <ComissaoAcoes
                id={id}
                status={comissao.status}
                podeAprovar={podeGerir}
                podePagar={podePagar}
                acerto={comissao.acertoDeId !== null}
              />
            )}
          </div>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Dados da comissão</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <Campo rotulo="Estado">
              <StatusBadge status={comissao.status} />
            </Campo>
            <Campo rotulo="Venda">
              <Link href={`/vendas/${comissao.vendaId}`} className="font-mono text-primary hover:underline">
                {comissao.vendaId.slice(-8)}
              </Link>
            </Campo>
            <Campo rotulo="Valor base">
              <span className="tabular-nums">{formatMZN(comissao.valorBase)}</span>
            </Campo>
            <Campo rotulo="Percentagem aplicada">
              <span className="tabular-nums">{parseFloat(comissao.percentualAplicado).toFixed(2)}%</span>
            </Campo>
            <Campo rotulo="Comissão">
              <span className="font-medium tabular-nums">{formatMZN(comissao.valorComissao)}</span>
            </Campo>
            {comissao.acertos.length > 0 && (
              <Campo rotulo="Comissão depois dos acertos">
                <span className="font-medium tabular-nums">{formatMZN(comissao.valorEfectivo)}</span>
              </Campo>
            )}
            {comissao.acertoDeId && (
              <Campo rotulo="Comissão corrigida">
                <Link
                  href={`/vendas/comissoes/${comissao.acertoDeId}`}
                  className="font-mono text-primary hover:underline"
                >
                  {comissao.acertoDeId.slice(-8)}
                </Link>
              </Campo>
            )}
            <Campo rotulo="Regras aplicadas">
              {comissao.regrasAplicadas.length ? comissao.regrasAplicadas.join(', ') : '—'}
            </Campo>
            <Campo rotulo="Criada em">{formatarDataHora(comissao.createdAt)}</Campo>
            <Campo rotulo="Paga em">{formatarDataHora(comissao.pagoEm)}</Campo>
          </dl>
          <div className="mt-4 space-y-1">
            <p className="text-xs text-muted-foreground">
              {comissao.status === 'CANCELADA' ? 'Motivo do cancelamento' : 'Detalhes'}
            </p>
            <p className="text-sm whitespace-pre-line">{comissao.detalhes || '—'}</p>
          </div>
          {situacao && <p className="mt-4 text-sm text-muted-foreground">{situacao}</p>}
        </CardContent>
      </Card>

      {comissao.acertos.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Acertos</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {comissao.acertos.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <span>
                    {a.detalhes}
                    <span className="ml-2 text-xs text-muted-foreground">{formatarDataHora(a.createdAt)}</span>
                  </span>
                  <span className="flex items-center gap-3">
                    <Link
                      href={`/vendas/comissoes/${a.id}`}
                      className="font-medium tabular-nums text-primary hover:underline"
                    >
                      {formatMZN(a.valorComissao)}
                    </Link>
                    <StatusBadge status={a.status} />
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
