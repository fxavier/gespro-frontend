'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Ban, RotateCcw } from 'lucide-react';
import { EmptyState, StatusBadge } from '@/components/patterns';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { formatarData } from '@/lib/format-date';
import { desactivarTenant, reactivarTenant } from '@/server/actions/plataforma.actions';
import type { TenantPlataformaRow } from '@/server/services/plataforma/tenant-admin.service';

type Linha = Omit<TenantPlataformaRow, 'desactivadoPelaGestProEm'> & { desactivadoPelaGestProEm: string | null };

function AccaoGestPro({ t }: { t: Linha }) {
  const [aCorrer, iniciar] = useTransition();
  const router = useRouter();
  const desactivado = t.desactivadoPelaGestProEm !== null;

  function confirmar() {
    iniciar(async () => {
      const r = await (desactivado ? reactivarTenant : desactivarTenant)({ id: t.id });
      if (!r.ok) {
        toast.error(r.error?.message ?? 'Não foi possível concluir');
        return;
      }
      toast.success(desactivado ? `${t.nome} reactivada` : `${t.nome} desactivada`);
      router.refresh();
    });
  }

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button size="sm" variant="outline" disabled={aCorrer}>
          {desactivado ? <RotateCcw className="h-4 w-4" aria-hidden /> : <Ban className="h-4 w-4" aria-hidden />}
          {desactivado ? 'Reactivar' : 'Desactivar'}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{desactivado ? `Reactivar ${t.nome}?` : `Desactivar ${t.nome}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {desactivado
              ? 'Retira a decisão da GestPro. O acesso volta a depender só da situação comercial (Assinatura).'
              : 'É uma decisão da GestPro, independente do pagamento: a empresa fica sem acesso mesmo que pague. Nada é apagado.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction onClick={confirmar}>{desactivado ? 'Reactivar' : 'Desactivar'}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Uma coluna por motivo — nunca um «estado» único que esconda qual dos dois fechou a porta. */
export function TenantsTabela({ tenants }: { tenants: Linha[] }) {
  if (!tenants.length) return <EmptyState title="Sem empresas" description="Ainda nenhuma empresa se registou." />;
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="px-4 py-2 font-medium">Empresa</th>
            <th className="px-4 py-2 font-medium">Plano</th>
            <th className="px-4 py-2 font-medium">Situação comercial</th>
            <th className="px-4 py-2 font-medium">Decisão da GestPro</th>
            <th className="px-4 py-2 font-medium">Acesso</th>
            <th className="px-4 py-2" />
          </tr>
        </thead>
        <tbody>
          {tenants.map((t) => (
            <tr key={t.id} className="border-b last:border-0">
              <td className="px-4 py-2">
                <div className="font-medium">{t.nome}</div>
                <div className="text-xs text-muted-foreground">
                  {t.slug} · NUIT {t.nuit}
                </div>
              </td>
              <td className="px-4 py-2">{t.plano ?? '—'}</td>
              <td className="px-4 py-2">
                {t.estadoAssinatura ? <StatusBadge status={t.estadoAssinatura} /> : <span className="text-muted-foreground">Sem assinatura</span>}
              </td>
              <td className="px-4 py-2">
                {t.desactivadoPelaGestProEm ? (
                  <StatusBadge status="fechado" label={`Desactivada em ${formatarData(new Date(t.desactivadoPelaGestProEm))}`} />
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </td>
              <td className="px-4 py-2">
                <StatusBadge status={t.acesso} />
              </td>
              <td className="px-4 py-2 text-right">
                <AccaoGestPro t={t} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
