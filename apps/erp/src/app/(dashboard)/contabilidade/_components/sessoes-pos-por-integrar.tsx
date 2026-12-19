/**
 * Detalhe de `VENDAS_POS_POR_INTEGRAR` (ADR-0057 §4): as sessões POS que é preciso fechar — a acção
 * é fechar a sessão (ou o caixa dela), não procurar documentos. Usado no fecho do período e no
 * apuramento do IVA.
 */
import Link from 'next/link';
import { formatarDataHora } from '@/lib/format-date';

export interface SessaoPOSPorIntegrarVista {
  id: string;
  abertoEm: Date | string;
  vendedorNome: string | null;
  sessaoCaixaId: string;
}

export function SessoesPOSPorIntegrar({ sessoes }: { sessoes: SessaoPOSPorIntegrarVista[] }) {
  if (!sessoes.length) return null;
  return (
    <ul className="pt-1 space-y-0.5 text-muted-foreground" data-testid="sessoes-pos-por-integrar">
      {sessoes.map((s) => (
        <li key={s.id} className="flex flex-wrap gap-2">
          <span>Sessão POS de {s.vendedorNome ?? 'vendedor desconhecido'}</span>
          <span className="text-xs self-center">aberta desde {formatarDataHora(s.abertoEm)}</span>
          <Link href={`/caixa/${s.sessaoCaixaId}`} className="text-primary underline-offset-4 hover:underline">
            ver caixa
          </Link>
        </li>
      ))}
    </ul>
  );
}
