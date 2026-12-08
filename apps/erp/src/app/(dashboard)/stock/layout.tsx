import { exigirPermissaoPagina } from '@/lib/auth';

/** #717 — sem `inventario:ver` (ou com o módulo desligado), «Sem permissão» em vez do stock. */
export default async function StockLayout({ children }: { children: React.ReactNode }) {
  return (await exigirPermissaoPagina('/stock')) ?? children;
}
