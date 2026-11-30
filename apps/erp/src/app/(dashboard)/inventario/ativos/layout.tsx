import { exigirPermissaoPagina } from '@/lib/auth';

export default async function AtivosLayout({ children }: { children: React.ReactNode }) {
  return (await exigirPermissaoPagina('/inventario/ativos')) ?? children;
}
