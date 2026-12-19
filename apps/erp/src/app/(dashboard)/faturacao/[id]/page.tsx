/**
 * Detalhe de Factura — Server Component (NUNCA 'use client').
 * Documento append-only: sem edição. Pagamentos/notas de crédito são fluxos próprios.
 */

import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Banknote, Download } from 'lucide-react';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import * as faturacaoService from '@/server/services/financas/faturacao.service';
import { ESTADOS_FATURA_PAGAVEL } from '@/server/services/financas/faturacao.interface';
import { integracaoDaFatura } from '@/server/services/financas/integracao-pos';
import { clienteService } from '@/server/services/comercial/cliente.service';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { PageHeader, StatusBadge, DetailShell } from '@/components/patterns';
import { formatarMontante } from '@/lib/format-currency';
import { PERM } from '../_components/acesso-documento';
import { MarcarVencidaButton } from './_components/marcar-vencida-button';

interface Props {
  params: Promise<{ id: string }>;
}

const n = (v: unknown) => Number((v as { toString(): string })?.toString() ?? '0');
const fmtData = (d: Date | string) =>
  new Date(d).toLocaleDateString('pt-MZ', { day: '2-digit', month: 'long', year: 'numeric' });

export default async function FaturaDetalhePage({ params }: Props) {
  const { id } = await params;

  const { session } = await exigirSessaoDeTenant();
  const { tenantId, id: userId } = session.user;
  const permissoes = await permissoesDoPedido();
  const ctx = { tenantId, userId };

  let fatura;
  try {
    fatura = await runWithTenantContext(ctx, () => faturacaoService.obterFatura(id, ctx));
  } catch {
    notFound();
  }
  if (!fatura) notFound();

  let clienteNome = fatura.clienteId;
  try {
    const cliente = await runWithTenantContext(ctx, () =>
      clienteService.buscarPorId(fatura.clienteId, ctx)
    );
    if (cliente?.nome) clienteNome = cliente.nome;
  } catch {
    // cliente removido / cross-tenant — mantém o id como fallback
  }

  // ADR-0057 §3: venda POS de uma sessão integrada por sessão — o lançamento é o da sessão.
  const integracao = await runWithTenantContext(ctx, () => integracaoDaFatura(fatura.id, ctx));

  const pendente = n(fatura.total) - n(fatura.totalPago);
  // Na moeda da factura: uma factura antiga em USD não pode aparecer com «MT» (#827).
  const fmtMoeda = (v: number) => formatarMontante(v, fatura.moeda);
  const podePagar =
    ESTADOS_FATURA_PAGAVEL.includes(fatura.status) && permissoes.has(PERM.faturaPagar);
  // Mesma regra que o serviço impõe: só a partir do dia de Maputo seguinte ao vencimento.
  const podeMarcarVencida =
    (fatura.status === 'EMITIDA' || fatura.status === 'PARCIALMENTE_PAGA') &&
    faturacaoService.vencimentoJaPassou(fatura.dataVencimento) &&
    permissoes.has(PERM.faturaGerir);

  const tabLinhas = (
    <div className="rounded-lg border overflow-hidden">
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="text-xs uppercase tracking-wide text-muted-foreground">Descrição</TableHead>
              <TableHead className="text-xs uppercase tracking-wide text-muted-foreground text-right">Qtd.</TableHead>
              <TableHead className="text-xs uppercase tracking-wide text-muted-foreground text-right">Preço Unit.</TableHead>
              <TableHead className="text-xs uppercase tracking-wide text-muted-foreground text-right">Desc.</TableHead>
              <TableHead className="text-xs uppercase tracking-wide text-muted-foreground text-right">IVA</TableHead>
              <TableHead className="text-xs uppercase tracking-wide text-muted-foreground text-right">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {fatura.linhas.map((linha) => (
              <TableRow key={linha.id} className="h-10">
                <TableCell className="font-medium">{linha.descricao}</TableCell>
                <TableCell className="text-right tabular-nums">{n(linha.quantidade)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmtMoeda(n(linha.precoUnitario))}</TableCell>
                <TableCell className="text-right tabular-nums">{fmtMoeda(n(linha.desconto))}</TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">{(n(linha.taxaIva) * 100).toFixed(0)}%</TableCell>
                <TableCell className="text-right font-medium tabular-nums">{fmtMoeda(n(linha.total))}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="border-t bg-muted/30 px-4 py-3 space-y-1">
        <div className="flex justify-end gap-8 text-sm">
          <span className="text-muted-foreground">Subtotal</span>
          <span className="tabular-nums w-40 text-right">{fmtMoeda(n(fatura.subtotal))}</span>
        </div>
        <div className="flex justify-end gap-8 text-sm">
          <span className="text-muted-foreground">Desconto</span>
          <span className="tabular-nums w-40 text-right">{fmtMoeda(n(fatura.descontoTotal))}</span>
        </div>
        <div className="flex justify-end gap-8 text-sm">
          <span className="text-muted-foreground">Base IVA</span>
          <span className="tabular-nums w-40 text-right">{fmtMoeda(n(fatura.baseIva))}</span>
        </div>
        <div className="flex justify-end gap-8 text-sm">
          <span className="text-muted-foreground">IVA</span>
          <span className="tabular-nums w-40 text-right">{fmtMoeda(n(fatura.ivaTotal))}</span>
        </div>
        <div className="flex justify-end gap-8 pt-1 border-t mt-1">
          <span className="font-semibold">Total</span>
          <span className="tabular-nums w-40 text-right text-lg font-bold">{fmtMoeda(n(fatura.total))}</span>
        </div>
      </div>
    </div>
  );

  const tabDetalhes = (
    <div className="space-y-4 text-sm">
      {fatura.observacoes ? (
        <div>
          <p className="text-xs uppercase tracking-wide text-muted-foreground mb-1">Observações</p>
          <p className="whitespace-pre-wrap">{fatura.observacoes}</p>
        </div>
      ) : (
        <p className="text-muted-foreground">Sem observações.</p>
      )}
      {fatura.hashValidacao && (
        <div>
          <p className="text-xs uppercase tracking-wide text-muted-foreground mb-1">Hash de integridade</p>{' '}
          <p className="font-mono text-xs break-all">{fatura.hashValidacao}</p>
        </div>
      )}
    </div>
  );

  const metadata = [
    { label: 'Número', value: <span className="font-mono font-medium">{fatura.numero}</span> },
    { label: 'Cliente', value: clienteNome },
    { label: 'Data de Emissão', value: fmtData(fatura.dataEmissao) },
    { label: 'Vencimento', value: fmtData(fatura.dataVencimento) },
    { label: 'Moeda', value: fatura.moeda },
    {
      label: 'Total',
      value: <span className="font-semibold tabular-nums">{fmtMoeda(n(fatura.total))}</span>,
    },
    {
      label: 'Total Pago',
      value: <span className="tabular-nums">{fmtMoeda(n(fatura.totalPago))}</span>,
    },
    {
      label: 'Pendente',
      value: (
        <span className={`tabular-nums font-medium ${pendente > 0 ? 'text-warning' : 'text-success'}`}>
          {fmtMoeda(pendente)}
        </span>
      ),
    },
    fatura.dataPagamento
      ? { label: 'Data de Pagamento', value: fmtData(fatura.dataPagamento) }
      : null,
    integracao
      ? {
          label: 'Lançamento',
          value: integracao.lancamento ? (
            <Link
              href={`/contabilidade/lancamentos/${integracao.lancamento.id}`}
              className="text-primary underline-offset-4 hover:underline"
            >
              Lançamento de integração da sessão POS ({integracao.lancamento.numero})
            </Link>
          ) : (
            <span className="text-muted-foreground">
              Por integrar — é lançado quando a sessão POS fechar
            </span>
          ),
        }
      : null,
  ].filter(Boolean) as Array<{ label: string; value: React.ReactNode }>;

  return (
    <div className="p-6">
      <DetailShell
        header={
          <PageHeader
            title={`Factura ${fatura.numero}`}
            description={`Emitida a ${clienteNome}`}
            breadcrumbs={[
              { label: 'Faturação', href: '/faturacao' },
              { label: fatura.numero },
            ]}
            badge={<StatusBadge status={fatura.status} />}
            actions={
              <div className="flex gap-2">
                {podePagar && (
                  <Button size="sm" asChild>
                    <Link href={`/faturacao/${fatura.id}/pagamento`}>
                      <Banknote className="h-4 w-4 mr-1.5" aria-hidden="true" />
                      Registar pagamento
                    </Link>
                  </Button>
                )}
                {podeMarcarVencida && <MarcarVencidaButton faturaId={fatura.id} numero={fatura.numero} />}
                {/* PDF gerado a pedido pela rota fiscal; `caminhoArquivoPdf` nunca é escrito (#133). */}
                <Button variant="outline" size="sm" asChild>
                  <a href={`/api/faturacao/${fatura.id}/pdf`}>
                    <Download className="h-4 w-4 mr-1.5" />
                    Descarregar PDF
                  </a>
                </Button>
                <Button variant="outline" size="sm" asChild>
                  <Link href="/faturacao">
                    <ArrowLeft className="h-4 w-4 mr-1.5" />
                    Voltar
                  </Link>
                </Button>
              </div>
            }
          />
        }
        tabs={[
          { key: 'linhas', label: 'Linhas', count: fatura.linhas.length, content: tabLinhas },
          { key: 'detalhes', label: 'Detalhes', content: tabDetalhes },
        ]}
        metadata={metadata}
      />
    </div>
  );
}
