'use client';

/**
 * Eliminar os dados pessoais de um candidato (#750). Permissão: `rh:recrutamento:candidatos:delete`.
 * A página volta a renderizar sem este botão depois da action: navega-se logo para a vaga.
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
import { anonimizarCandidatoAction } from '@/server/actions/recrutamento.actions';

interface Props {
  candidatoId: string;
  nome: string;
  vagaId: string;
}

export function AnonimizarCandidato({ candidatoId, nome, vagaId }: Props) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [pendente, startTransition] = useTransition();

  function eliminar() {
    startTransition(async () => {
      const r = await anonimizarCandidatoAction({ candidatoId });
      if (!r.ok) {
        toast.error(r.error.message);
        return;
      }
      if (r.data.cv === 'NAO_APAGADO') {
        toast.warning('Dados do candidato eliminados. O ficheiro do CV não foi apagado: está fora da aplicação ou pertence a outro registo.');
      } else {
        toast.success('Dados do candidato eliminados.');
      }
      router.push(`/rh/recrutamento/vagas/${vagaId}`);
    });
  }

  return (
    <AlertDialog open={aberto} onOpenChange={setAberto}>
      <AlertDialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="text-destructive hover:text-destructive border-destructive/30 hover:bg-destructive/10"
        >
          <Trash2 className="h-4 w-4 mr-1" aria-hidden />
          Eliminar dados do candidato
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Eliminar os dados de {nome}?</AlertDialogTitle>
          <AlertDialogDescription>
            O nome, os contactos, o BI, o NUIT, o CV, as observações, as entrevistas e as notas são
            eliminados em todas as vagas a que esta pessoa se candidatou. As candidaturas em curso passam
            a «Desistiu» e continuam a contar na vaga, sem identificação. Se a pessoa foi admitida, a
            ficha de colaborador não é alterada. Não é possível desfazer. O arquivo protegido e as cópias
            de segurança podem conservar uma cópia, sem acesso pela aplicação, até ao fim do prazo de retenção.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pendente}>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              eliminar();
            }}
            disabled={pendente}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {pendente ? 'A eliminar…' : 'Eliminar dados'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
