/**
 * Detalhe de `DOCUMENTO_SEM_LANCAMENTO`: os documentos fiscais do período sem lançamento, cada um com
 * ligação para o seu detalhe. Usado no fecho do período e no apuramento do IVA.
 */
import Link from 'next/link';
import { formatarData } from '@/lib/format-date';
import type { DocumentoSemLancamento } from '@/server/services/financas/apuramento-iva.interface';

const ROTULO: Record<DocumentoSemLancamento['tipo'], string> = {
  FATURA: 'Factura',
  NOTA_CREDITO: 'Nota de crédito',
  NOTA_DEBITO: 'Nota de débito',
};

const ROTA: Record<DocumentoSemLancamento['tipo'], string> = {
  FATURA: '/faturacao',
  NOTA_CREDITO: '/faturacao/nota-credito',
  NOTA_DEBITO: '/vendas/notas-debito',
};

export function DocumentosSemLancamento({ documentos }: { documentos: DocumentoSemLancamento[] }) {
  if (!documentos.length) return null;
  return (
    <ul className="pt-1 space-y-0.5 text-muted-foreground" data-testid="documentos-sem-lancamento">
      {documentos.map((d) => (
        <li key={`${d.tipo}-${d.id}`} className="flex flex-wrap gap-2">
          <span className="w-32 shrink-0">{ROTULO[d.tipo]}</span>
          <Link
            href={`${ROTA[d.tipo]}/${d.id}`}
            className="font-mono text-primary underline-offset-4 hover:underline"
          >
            {d.numero}
          </Link>
          <span className="text-xs self-center">{formatarData(d.dataEmissao)}</span>
        </li>
      ))}
    </ul>
  );
}
