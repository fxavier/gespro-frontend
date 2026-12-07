'use client';

/** Escolha do sistema de inventário (ADR-0042 §5). O permanente ainda não existe (passo 2). */
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { definirSistemaInventarioAction } from '@/server/actions/financas-inventario.actions';

const OPCOES = [
  { value: 'NAO_APLICAVEL', label: 'Não aplicável — sem mercadorias' },
  { value: 'PERIODICO', label: 'Periódico — regularização mensal' },
] as const;

type Sistema = (typeof OPCOES)[number]['value'];

export function SistemaInventarioForm({ sistema, podeAlterar }: { sistema: string; podeAlterar: boolean }) {
  const [escolha, setEscolha] = useState<Sistema>(sistema === 'PERIODICO' ? 'PERIODICO' : 'NAO_APLICAVEL');
  const [anterior, setAnterior] = useState(sistema);
  if (anterior !== sistema) {
    setAnterior(sistema);
    setEscolha(sistema === 'PERIODICO' ? 'PERIODICO' : 'NAO_APLICAVEL');
  }
  const [aCorrer, iniciar] = useTransition();
  const router = useRouter();
  const rotulo = OPCOES.find((o) => o.value === escolha)?.label;

  function guardar() {
    iniciar(async () => {
      const res = await definirSistemaInventarioAction({ sistema: escolha });
      if (!res.ok) {
        toast.error(res.error?.message ?? 'Não foi possível mudar o sistema de inventário');
        return;
      }
      toast.success('Sistema de inventário guardado');
      router.refresh();
    });
  }

  return (
    <div className="rounded-lg border bg-card p-4 flex flex-wrap items-end gap-3">
      <div className="space-y-1.5">
        <label htmlFor="sistema-inventario" className="text-sm font-medium">Sistema de inventário</label>
        <Select value={escolha} onValueChange={(v) => setEscolha(v as Sistema)} disabled={!podeAlterar || aCorrer}>
          <SelectTrigger id="sistema-inventario" className="w-80">
            <SelectValue>{rotulo}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {OPCOES.map((o) => (
              <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {podeAlterar ? (
        <Button onClick={guardar} disabled={aCorrer || escolha === sistema} size="sm">
          {aCorrer ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : null}
          Guardar
        </Button>
      ) : null}
    </div>
  );
}
