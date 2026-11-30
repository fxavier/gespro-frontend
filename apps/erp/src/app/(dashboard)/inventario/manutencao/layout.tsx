import { exigirPermissaoPagina } from '@/lib/auth';

export default async function ManutencaoLayout({ children }: { children: React.ReactNode }) {
  return (await exigirPermissaoPagina('/inventario/manutencao')) ?? children;
}
