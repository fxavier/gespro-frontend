import { exigirPermissaoPagina } from '@/lib/auth';

export default async function AmortizacaoLayout({ children }: { children: React.ReactNode }) {
  return (await exigirPermissaoPagina('/inventario/amortizacao')) ?? children;
}
