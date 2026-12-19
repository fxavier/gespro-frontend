'use client';

/**
 * Modo de integração das vendas POS (ADR-0057 §6). react-hook-form + zodResolver com o MESMO
 * schema da action (DefinirIntegracaoVendasPOSSchema).
 */

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Form, FormControl, FormField, FormItem, FormMessage } from '@/components/ui/form';
import { UnsavedChangesGuard } from '@/components/patterns';
import {
  DefinirIntegracaoVendasPOSSchema,
  type DefinirIntegracaoVendasPOSInput,
} from '@/lib/validations/contabilidade';
import {
  MODOS_INTEGRACAO_VENDAS_POS,
  ROTULO_MODO_INTEGRACAO_POS,
  type ModoIntegracaoVendasPOS,
} from '@/lib/integracao-pos';
import { definirIntegracaoVendasPOSAction } from '@/server/actions/contabilidade.actions';

export function IntegracaoPOSForm({ modo }: { modo: ModoIntegracaoVendasPOS }) {
  const router = useRouter();
  const [aCorrer, iniciarTransicao] = useTransition();

  const form = useForm<DefinirIntegracaoVendasPOSInput>({
    resolver: zodResolver(DefinirIntegracaoVendasPOSSchema),
    defaultValues: { modo },
  });

  const onSubmit = form.handleSubmit((valores) => {
    iniciarTransicao(async () => {
      const res = await definirIntegracaoVendasPOSAction(valores);
      if (!res.ok) {
        toast.error(res.error.message ?? 'Não foi possível guardar o modo de integração.');
        return;
      }
      toast.success('Modo de integração guardado. Vale para as sessões POS abertas a partir de agora.');
      form.reset(valores);
      router.refresh();
    });
  });

  return (
    <Form {...form}>
      <UnsavedChangesGuard isDirty={form.formState.isDirty} />
      <form onSubmit={onSubmit} className="space-y-4" data-testid="integracao-pos-form">
        <FormField
          control={form.control}
          name="modo"
          render={({ field }) => (
            <FormItem>
              <FormControl>
                <RadioGroup
                  value={field.value}
                  onValueChange={field.onChange}
                  aria-label="Modo de integração das vendas POS"
                  className="gap-3"
                >
                  {MODOS_INTEGRACAO_VENDAS_POS.map((m) => {
                    const idCampo = `integracao-pos-${m}`;
                    return (
                      <div key={m} className="flex items-start gap-3 rounded-lg border p-3">
                        <RadioGroupItem id={idCampo} value={m} className="mt-1" />
                        <Label htmlFor={idCampo} className="flex-1 cursor-pointer space-y-1">
                          <span className="block font-medium">{ROTULO_MODO_INTEGRACAO_POS[m].titulo}</span>
                          <span className="block text-sm font-normal text-muted-foreground">
                            {ROTULO_MODO_INTEGRACAO_POS[m].descricao}
                          </span>
                        </Label>
                      </div>
                    );
                  })}
                </RadioGroup>
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit" size="sm" disabled={aCorrer || !form.formState.isDirty}>
          <Save className="h-4 w-4 mr-1.5" aria-hidden="true" />
          {aCorrer ? 'A guardar…' : 'Guardar'}
        </Button>
      </form>
    </Form>
  );
}
