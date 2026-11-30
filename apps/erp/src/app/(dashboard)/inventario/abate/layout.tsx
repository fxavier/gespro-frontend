import { exigirPermissaoPagina } from '@/lib/auth';

export default async function AbateLayout({ children }: { children: React.ReactNode }) {
  return (await exigirPermissaoPagina('/inventario/abate')) ?? children;
}
