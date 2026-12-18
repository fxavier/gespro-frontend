'use client';

/**
 * Reenviar o convite a um utilizador cujo convite está por cumprir (#583) —
 * para quando o e-mail de acções da criação falhou. Confirmação em
 * AlertDialog (excepção à regra sem-modais: confirma, não recolhe dados).
 * A página só o mostra com o convite pendente; o servidor volta a verificar.
 */

import { useTransition } from 'react';
import { MailPlus } from 'lucide-react';
import { toast } from 'sonner';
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
import { reenviarConvite } from '@/server/actions/plataforma.actions';

export function ReenviarConvite({ id, nome, email }: { id: string; nome: string; email: string }) {
  const [aCorrer, iniciarTransicao] = useTransition();

  const reenviar = () => {
    iniciarTransicao(async () => {
      const res = await reenviarConvite({ id });
      if (!res.ok) {
        toast.error(res.error.message ?? 'Não foi possível reenviar o convite.');
        return;
      }
      toast.success(`Reenviámos o convite para ${email}.`);
    });
  };

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={aCorrer}>
          <MailPlus className="h-4 w-4 mr-1.5" aria-hidden="true" />
          {aCorrer ? 'A enviar…' : 'Reenviar convite'}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Reenviar o convite a {nome}?</AlertDialogTitle>
          <AlertDialogDescription>
            {nome} ainda não aceitou o convite. Enviamos de novo para {email} a ligação para
            confirmar o endereço e definir a palavra-passe. Conta para o limite de convites.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction onClick={reenviar}>Reenviar convite</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
