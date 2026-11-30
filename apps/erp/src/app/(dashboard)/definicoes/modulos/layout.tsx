import { exigirPermissaoPagina } from '@/lib/auth';

/** Spec 26 — ligar/desligar módulos: só quem tem core_tenancy:modulos:configurar. */
export default async function DefinicoesModulosLayout({ children }: { children: React.ReactNode }) {
  return (await exigirPermissaoPagina('/definicoes/modulos')) ?? children;
}
