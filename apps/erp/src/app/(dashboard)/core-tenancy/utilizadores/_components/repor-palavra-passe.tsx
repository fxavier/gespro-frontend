'use client';

/**
 * Repor a palavra-passe de um utilizador (ADR-0030 §6, emendado pelo #800).
 *
 * O AlertDialog é a única excepção à regra sem-modais e vale aqui por ser uma
 * confirmação: o utilizador recebe por e-mail a ligação para definir uma nova
 * palavra-passe. Quem repõe não vê palavra-passe nenhuma — com a temporária na
 * mão, um par entrava como o outro e falsificava a autoria no trilho (#800).
 */

import { useTransition } from 'react';
import { KeyRound } from 'lucide-react';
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
import { reporPalavraPasse } from '@/server/actions/plataforma.actions';

export function ReporPalavraPasse({ id, nome }: { id: string; nome: string }) {
  const [aCorrer, iniciarTransicao] = useTransition();

  const repor = () => {
    iniciarTransicao(async () => {
      const res = await reporPalavraPasse({ id });
      if (!res.ok) {
        toast.error(res.error.message ?? 'Não foi possível repor a palavra-passe.');
        return;
      }
      toast.success(`Enviámos a ${nome} a ligação para definir uma nova palavra-passe.`);
    });
  };

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={aCorrer}>
          <KeyRound className="h-4 w-4 mr-1.5" aria-hidden="true" />
          {aCorrer ? 'A enviar…' : 'Repor palavra-passe'}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Repor a palavra-passe de {nome}?</AlertDialogTitle>
          <AlertDialogDescription>
            {nome} recebe por e-mail uma ligação para definir uma nova palavra-passe. A actual
            continua a funcionar até ser trocada.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction onClick={repor}>Enviar ligação</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
