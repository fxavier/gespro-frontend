'use client';

/**
 * Formulário de confirmação do apuramento de IVA.
 *
 * Trata os quatro códigos de recusa do ADR-0034 §4 com texto próprio.
 * PRORATA_NAO_SUPORTADO merece atenção especial: não é uma avaria, é uma
 * limitação declarada — o produto recusa calcular em vez de devolver um
 * número que não sabe calcular.
 *
 * useTransition obrigatório (CLAUDE.md): a action pode redirecionar.
 */

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { AlertTriangle, Loader2, PercentCircle, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatarData } from '@/lib/format-date';
import { apurarIvaAction } from '@/server/actions/financas-iva.actions';
import {
  TEXTOS_RECUSA_APURAMENTO,
  type InfoRecusaApuramento,
} from '@/lib/textos-recusa-contabilidade';
import type { DocumentoSemLancamento } from '@/server/services/financas/apuramento-iva.interface';
import {
  SessoesPOSPorIntegrar,
  type SessaoPOSPorIntegrarVista,
} from '../../../../_components/sessoes-pos-por-integrar';

const ROTULO_TIPO: Record<DocumentoSemLancamento['tipo'], string> = {
  FATURA: 'Factura',
  NOTA_CREDITO: 'Nota de crédito',
  NOTA_DEBITO: 'Nota de débito',
};

function TextoRecusa({
  codigo,
  info,
  documentos,
  sessoes,
}: {
  codigo: string;
  info: InfoRecusaApuramento;
  documentos?: DocumentoSemLancamento[];
  sessoes?: SessaoPOSPorIntegrarVista[];
}) {
  return (
    <div
      className={[
        'rounded-lg border p-4 text-sm flex items-start gap-3',
        info.isProrataWarning
          ? 'border-warning/40 bg-warning/10'
          : 'border-destructive/40 bg-destructive/10',
      ].join(' ')}
    >
      <AlertTriangle
        className={[
          'h-4 w-4 mt-0.5 shrink-0',
          info.isProrataWarning ? 'text-warning' : 'text-destructive',
        ].join(' ')}
      />
      <div className="space-y-1">
        <p
          className={[
            'font-medium',
            info.isProrataWarning ? 'text-warning' : 'text-destructive',
          ].join(' ')}
        >
          {info.titulo}
        </p>
        <p className="text-muted-foreground">{info.descricao}</p>
        {documentos?.length ? (
          <ul className="pt-1 space-y-0.5 text-muted-foreground">
            {documentos.map((d) => (
              <li key={`${d.tipo}-${d.id}`} className="flex gap-2">
                <span className="w-32 shrink-0">{ROTULO_TIPO[d.tipo]}</span>
                <span className="font-mono">{d.numero}</span>
                <span className="text-xs self-center">{formatarData(d.dataEmissao)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {sessoes?.length ? <SessoesPOSPorIntegrar sessoes={sessoes} /> : null}
        <p className="text-xs text-muted-foreground font-mono">Código: {codigo}</p>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Componente principal
// ─────────────────────────────────────────────────────────────────────────────

interface ApurarIvaFormProps {
  periodoId: string;
  periodoCodigo: string;
}

export function ApurarIvaForm({ periodoId, periodoCodigo }: ApurarIvaFormProps) {
  const [aCorrer, iniciarTransicao] = useTransition();
  const [erroCode, setErroCode] = useState<string | null>(null);
  const [erroMsg, setErroMsg] = useState<string | null>(null);
  const [documentos, setDocumentos] = useState<DocumentoSemLancamento[] | undefined>();
  const [sessoes, setSessoes] = useState<SessaoPOSPorIntegrarVista[] | undefined>();
  const router = useRouter();

  function apurar() {
    setErroCode(null);
    setErroMsg(null);
    setDocumentos(undefined);
    setSessoes(undefined);
    iniciarTransicao(async () => {
      const res = await apurarIvaAction({ periodoId });
      if (!res.ok) {
        const code = (res.error as { code?: string })?.code ?? '';
        setErroCode(code);
        setErroMsg(res.error?.message ?? 'Erro ao apurar IVA');
        const detalhe = res.error?.details as
          | { documentos?: DocumentoSemLancamento[]; sessoes?: SessaoPOSPorIntegrarVista[] }
          | undefined;
        setDocumentos(detalhe?.documentos);
        setSessoes(detalhe?.sessoes);
        return;
      }
      toast.success(`IVA apurado com sucesso para o período ${periodoCodigo}`);
      router.push(`/contabilidade/iva/${periodoId}`);
    });
  }

  const infoRecusa = erroCode ? TEXTOS_RECUSA_APURAMENTO[erroCode] : null;

  return (
    <div className="max-w-2xl space-y-6">
      {/* Informação sobre o que vai acontecer */}
      <div className="rounded-lg border bg-card p-5 space-y-4">
        <div className="flex items-start gap-3">
          <PercentCircle className="h-5 w-5 text-muted-foreground mt-0.5 shrink-0" />
          <div className="space-y-2">
            <h2 className="font-semibold">Período {periodoCodigo}</h2>
            <p className="text-sm text-muted-foreground">
              O apuramento vai:
            </p>
            <ul className="text-sm text-muted-foreground space-y-1 list-disc pl-4">
              <li>Ler os saldos do razão contabilístico para as contas de IVA (4432x, 4433x, 4434x)</li>
              <li>Calcular o saldo líquido (liquidado − dedutível ± regularizações + crédito anterior)</li>
              <li>Gerar o lançamento de apuramento no diário de Operações, com data do fim do período</li>
              <li>Gravar as linhas do apuramento para os mapas de suporte à declaração</li>
            </ul>
          </div>
        </div>

        <div className="flex items-start gap-3 rounded-lg border border-info/40 bg-info/10 p-3 text-sm">
          <Info className="h-4 w-4 mt-0.5 text-info shrink-0" />
          <p className="text-muted-foreground">
            O apuramento recusa-se a calcular quando não tem certeza do resultado correcto.
            Se houver operações isentas (0 %) ou à taxa reduzida (5 %), o sistema não
            implementa o cálculo do pro rata e diz isso claramente em vez de devolver um número incorrecto.
          </p>
        </div>
      </div>

      {/* Resultado de erro */}
      {erroCode && infoRecusa ? (
        <TextoRecusa codigo={erroCode} info={infoRecusa} documentos={documentos} sessoes={sessoes} />
      ) : erroMsg ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm">
          <p className="font-medium text-destructive">Erro ao apurar</p>
          <p className="mt-1 text-muted-foreground">{erroMsg}</p>
        </div>
      ) : null}

      {/* Acções */}
      <div className="flex gap-3">
        <Button onClick={apurar} disabled={aCorrer}>
          {aCorrer ? (
            <>
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              A apurar…
            </>
          ) : (
            <>
              <PercentCircle className="h-4 w-4 mr-2" />
              Apurar IVA do período {periodoCodigo}
            </>
          )}
        </Button>
        <Button
          variant="ghost"
          onClick={() => router.push(`/contabilidade/iva/${periodoId}`)}
          disabled={aCorrer}
        >
          Cancelar
        </Button>
      </div>
    </div>
  );
}
