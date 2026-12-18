'use client';

/**
 * Conta de vendas de UMA família de produtos (#333).
 *
 * react-hook-form + zodResolver com o MESMO schema da action
 * (DefinirContaVendasCategoriaSchema). «711 (omissão)» é a opção sentinela
 * `OMISSAO` da combobox e chega à action como `null`.
 */

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { ComboboxRemoto, UnsavedChangesGuard, type ComboboxOption } from '@/components/patterns';
import {
  DefinirContaVendasCategoriaSchema,
  type DefinirContaVendasCategoriaInput,
} from '@/lib/validations/contabilidade';
import { rotuloContaPGC } from '@/lib/nota-debito';
import {
  definirContaVendasCategoriaAction,
  procurarContasVendasAction,
} from '@/server/actions/contabilidade.actions';

const OMISSAO = 'omissao-711';
const OPCAO_OMISSAO: ComboboxOption = { value: OMISSAO, label: 'Omissão — 711 Mercadorias' };

export function ContaVendasFamiliaForm({
  categoriaProdutoId,
  rotulo,
  contaId,
  opcoesIniciais,
}: {
  categoriaProdutoId: string;
  rotulo: string;
  contaId: string | null;
  /** Primeira página do grupo 71, já fundida com a conta actual. */
  opcoesIniciais: ComboboxOption[];
}) {
  const router = useRouter();
  const [aCorrer, iniciarTransicao] = useTransition();

  const form = useForm<DefinirContaVendasCategoriaInput>({
    resolver: zodResolver(DefinirContaVendasCategoriaSchema),
    defaultValues: { categoriaProdutoId, contaId },
  });

  const procurar = async (q: string): Promise<ComboboxOption[] | null> => {
    const r = await procurarContasVendasAction({ q });
    return r.ok ? [OPCAO_OMISSAO, ...r.data.map((c) => ({ value: c.id, label: rotuloContaPGC(c) }))] : null;
  };

  const onSubmit = form.handleSubmit((valores) => {
    iniciarTransicao(async () => {
      const res = await definirContaVendasCategoriaAction(valores);
      if (!res.ok) {
        const details = res.error.details as { fieldErrors?: Record<string, string[]> } | undefined;
        const erroConta = details?.fieldErrors?.contaId?.[0];
        if (erroConta) form.setError('contaId', { type: 'server', message: erroConta });
        else toast.error(res.error.message ?? 'Não foi possível guardar a conta de vendas.');
        return;
      }
      toast.success(`${rotulo}: conta de vendas guardada.`);
      form.reset(valores);
      router.refresh();
    });
  });

  return (
    <Form {...form}>
      <UnsavedChangesGuard isDirty={form.formState.isDirty} />
      <form
        onSubmit={onSubmit}
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
        data-categoria={categoriaProdutoId}
      >
        <FormField
          control={form.control}
          name="contaId"
          render={({ field }) => (
            <FormItem className="flex-1">
              <FormLabel>{rotulo}</FormLabel>
              <FormControl>
                <ComboboxRemoto
                  aria-label={`Conta de vendas para ${rotulo}`}
                  opcoesIniciais={[OPCAO_OMISSAO, ...opcoesIniciais]}
                  procurar={procurar}
                  value={field.value ?? OMISSAO}
                  onChange={(v) => field.onChange(v === OMISSAO ? null : v)}
                  placeholder={OPCAO_OMISSAO.label}
                  searchPlaceholder="Pesquisar por código ou nome…"
                  emptyText="Nenhuma conta do grupo 71 encontrada"
                />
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
