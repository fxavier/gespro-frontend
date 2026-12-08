import { redirect } from 'next/navigation';
import { exigirPermissaoPagina } from '@/lib/auth';

/**
 * Destino da reescrita do proxy quando a sessão não pode abrir a rota pedida (#717). O URL do
 * browser continua o pedido; aqui só se mostra o ecrã da guarda (SemPermissao ou
 * ModuloNaoActivo), decidido pela mesma `exigirPermissaoPagina` dos layouts.
 *
 * Se a guarda já deixar passar (o papel ou o módulo mudaram entre o proxy e aqui), volta à rota.
 */
export default async function SemAcessoPage({
  searchParams,
}: {
  searchParams: Promise<{ rota?: string }>;
}) {
  const { rota } = await searchParams;
  const destino = rota?.startsWith('/') && !rota.startsWith('//') ? rota : '/dashboard';
  const bloqueio = await exigirPermissaoPagina(destino);
  if (bloqueio) return bloqueio;
  redirect(destino);
}
