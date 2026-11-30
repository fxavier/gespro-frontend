import { exigirPermissaoPagina } from '@/lib/auth';

export default async function ReconciliacaoLayout({ children }: { children: React.ReactNode }) {
  return (await exigirPermissaoPagina('/contabilidade/reconciliacao')) ?? children;
}
