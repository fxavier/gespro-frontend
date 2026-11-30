'use client';

/**
 * Lista de módulos por tenant — componente cliente folha (spec 26, ADR-0051).
 *
 * Padrão de mutação de estado da casa:
 *   1. `useTransition` — controla pending state sem bloquear renders concorrentes.
 *   2. `AlertDialog` — ÚNICA excepção à regra «sem modais» (confirmação destrutiva de desligar).
 *   3. `toast` sonner — feedback assíncrono para resultado (sucesso ou erro).
 *   4. `router.refresh()` — força re-fetch dos Server Components sem recarregar a página.
 *
 * MODULO_COM_DEPENDENTES: a mensagem do serviço contém códigos (ex.: VENDAS_POS);
 * este componente traduz para nomes (ex.: «Vendas e POS») via MODULOS[c].nome.
 */

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { MODULOS, type CodigoModulo, type EstadoModulo } from '@/lib/modulos';
import { StatusBadge } from '@/components/patterns/status-badge';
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
import { configurarModulo } from '@/server/actions/modulos.actions';

export interface ModuloItem {
  codigo: CodigoModulo;
  nome: string;
  dependeDe: readonly CodigoModulo[];
  estado: EstadoModulo;
}

export function ListaModulos({ modulos }: { modulos: ModuloItem[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const handleLigar = (codigo: CodigoModulo) => {
    startTransition(async () => {
      const result = await configurarModulo({ codigo, ligado: true });
      if (!result.ok) {
        toast.error(result.error.message ?? 'Não foi possível ligar o módulo.');
        return;
      }
      toast.success(`Módulo «${MODULOS[codigo].nome}» ligado com sucesso.`);
      router.refresh();
    });
  };

  const handleDesligar = (codigo: CodigoModulo) => {
    startTransition(async () => {
      const result = await configurarModulo({ codigo, ligado: false });
      if (!result.ok) {
        if (result.error.code === 'MODULO_COM_DEPENDENTES') {
          // Traduzir os códigos dos dependentes para nomes legíveis
          const detalhes = result.error.details as { dependentes?: CodigoModulo[] } | undefined;
          const nomes = (detalhes?.dependentes ?? [])
            .map((c) => MODULOS[c]?.nome ?? c)
            .join(', ');
          toast.error(
            `Não é possível desligar «${MODULOS[codigo].nome}»: ${nomes} ainda está activo.`,
          );
        } else {
          toast.error(result.error.message ?? 'Não foi possível desligar o módulo.');
        }
        return;
      }
      toast.success(`Módulo «${MODULOS[codigo].nome}» desligado.`);
      router.refresh();
    });
  };

  return (
    <div className="rounded-lg border bg-card">
      <table className="w-full">
        <tbody>
          {modulos.map((m, index) => (
            <tr
              key={m.codigo}
              data-modulo={m.codigo}
              className={
                index < modulos.length - 1 ? 'border-b' : undefined
              }
            >
              <td className="p-4 w-full">
                <div className="font-medium text-sm">{m.nome}</div>
                <div className="text-sm text-muted-foreground mt-0.5">
                  {MODULOS[m.codigo].descricao}
                </div>
              </td>
              <td className="p-4 whitespace-nowrap">
                <StatusBadge status={m.estado} />
              </td>
              <td className="p-4 whitespace-nowrap text-right">
                {m.estado === 'ACTIVO' && !MODULOS[m.codigo].nucleo && (
                  <DesligarDialog
                    codigo={m.codigo}
                    nome={m.nome}
                    descricao={MODULOS[m.codigo].descricao}
                    onConfirmar={() => handleDesligar(m.codigo)}
                    pending={pending}
                  />
                )}
                {m.estado === 'DESLIGADO' && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleLigar(m.codigo)}
                    disabled={pending}
                  >
                    Ligar
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DesligarDialog({
  codigo,
  nome,
  descricao,
  onConfirmar,
  pending,
}: {
  codigo: CodigoModulo;
  nome: string;
  descricao: string;
  onConfirmar: () => void;
  pending: boolean;
}) {
  const [aberto, setAberto] = useState(false);

  return (
    <AlertDialog open={aberto} onOpenChange={setAberto}>
      <AlertDialogTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
        >
          Desligar
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Desligar {nome}?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>{descricao}</p>
              <p>
                Ao desligar, as páginas deste módulo deixam de estar acessíveis na barra
                lateral. Nada é apagado — os dados ficam preservados e podem ser
                consultados ao ligar novamente o módulo.
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              setAberto(false);
              onConfirmar();
            }}
            disabled={pending}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            Desligar
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
