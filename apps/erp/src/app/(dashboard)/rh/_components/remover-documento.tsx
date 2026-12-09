'use client';

/**
 * Remover um documento de colaborador (#750) — na ficha e em /rh/documentos, que é onde aparecem os
 * documentos de quem já foi arquivado. Permissão: `rh:colaboradores:delete` (a página decide se mostra).
 * Se o armazenamento falhar, a action devolve erro e o documento continua na lista: o diálogo fica
 * aberto para repetir.
 */

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Trash2 } from 'lucide-react';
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
import { removerDocumentoColaboradorAction } from '@/server/actions/rh.actions';

export function RemoverDocumento({ documentoId, nome }: { documentoId: string; nome: string }) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [pendente, startTransition] = useTransition();

  function remover() {
    startTransition(async () => {
      const r = await removerDocumentoColaboradorAction({ documentoId });
      if (!r.ok) {
        toast.error(r.error.message);
        return;
      }
      if (r.data.ficheiroApagado) toast.success('Documento removido.');
      else toast.warning('Documento retirado da lista. O ficheiro está fora do armazenamento do colaborador e não foi apagado.');
      setAberto(false);
      router.refresh();
    });
  }

  return (
    <AlertDialog open={aberto} onOpenChange={setAberto}>
      <AlertDialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 text-muted-foreground hover:text-destructive"
          aria-label={`Remover ${nome}`}
        >
          <Trash2 className="h-4 w-4" aria-hidden />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remover documento?</AlertDialogTitle>
          <AlertDialogDescription>
            «{nome}» deixa de estar disponível para todos os utilizadores e não o pode recuperar aqui.
            O arquivo protegido e as cópias de segurança podem conservar uma cópia, sem acesso pela
            aplicação, até ao fim do prazo de retenção.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pendente}>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              remover();
            }}
            disabled={pendente}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {pendente ? 'A remover…' : 'Remover'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
