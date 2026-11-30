'use client';

/**
 * Secção «Módulos incluídos» na página de edição de um plano (spec 26, nó 1.10-UI).
 * Separada do PlanoForm: grava pela action `definirModulosDoPlano`, não por `actualizarPlano`.
 * Padrão da casa: useTransition + router.refresh() (formulário cuja action muda a página).
 */

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Save } from 'lucide-react';
import { toast } from 'sonner';
import { MODULOS, MODULOS_NAO_NUCLEO, type CodigoModulo } from '@/lib/modulos';
import { definirModulosDoPlano } from '@/server/actions/plataforma-planos.actions';
import { FormSection } from '@/components/patterns';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';

interface PlanoModulosFormProps {
  codigoPlano: string;
  modulosIniciais: readonly string[];
  assinaturasAfectadas: number;
}

export function PlanoModulosForm({ codigoPlano, modulosIniciais, assinaturasAfectadas }: PlanoModulosFormProps) {
  const router = useRouter();
  const [pendente, startTransition] = useTransition();
  const [selecionados, setSelecionados] = useState<Set<string>>(() => new Set(modulosIniciais));
  const [erro, setErro] = useState<string | null>(null);

  const alternar = (codigo: CodigoModulo) => {
    setSelecionados((prev) => {
      const novo = new Set(prev);
      if (novo.has(codigo)) novo.delete(codigo);
      else novo.add(codigo);
      return novo;
    });
  };

  const gravar = () => {
    setErro(null);
    startTransition(async () => {
      const r = await definirModulosDoPlano({
        codigoPlano,
        modulos: [...selecionados],
      });
      if (r.ok) {
        toast.success('Módulos guardados.');
        router.refresh();
        return;
      }
      if (r.error.code === 'PLANO_DEPENDENCIA_EM_FALTA') {
        const falta = (r.error.details as { falta?: string[] } | undefined)?.falta ?? [];
        const nomes = falta.map((c) => MODULOS[c as CodigoModulo]?.nome ?? c).join(', ');
        setErro(
          nomes
            ? `Módulos necessários em falta: ${nomes}`
            : (r.error.message ?? 'Dependências em falta.'),
        );
        return;
      }
      toast.error(r.error.message ?? 'Não foi possível guardar os módulos.');
    });
  };

  return (
    <FormSection
      title="Módulos incluídos"
      description="O Núcleo está sempre incluído. Escolha os módulos adicionais deste plano."
    >
      <p className="text-sm text-muted-foreground">
        Assinaturas afectadas: {assinaturasAfectadas}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {MODULOS_NAO_NUCLEO.map((codigo) => {
          const def = MODULOS[codigo];
          return (
            <div key={codigo} className="flex items-center gap-2">
              <Checkbox
                id={`modulo-${codigo}`}
                checked={selecionados.has(codigo)}
                onCheckedChange={() => alternar(codigo)}
                disabled={pendente}
              />
              <Label htmlFor={`modulo-${codigo}`} className="font-normal cursor-pointer">
                {def.nome}
              </Label>
            </div>
          );
        })}
      </div>
      {erro && <p className="text-sm text-destructive">{erro}</p>}
      <div className="flex gap-2 pt-2">
        <Button size="sm" disabled={pendente} onClick={gravar}>
          <Save className="h-4 w-4" aria-hidden />
          {pendente ? 'A guardar…' : 'Guardar módulos'}
        </Button>
      </div>
    </FormSection>
  );
}
