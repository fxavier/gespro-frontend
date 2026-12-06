'use client';

/**
 * Estorno de uma regularização de inventário — motivo obrigatório (≥ 10 caracteres).
 * useTransition + router.push (CLAUDE.md: Server Action chamada pelo handleSubmit).
 */
import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { RotateCcw, Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { FormPage, FormSection, UnsavedChangesGuard } from '@/components/patterns';
import {
  EstornarRegularizacaoSchema,
  type EstornarRegularizacaoInput,
} from '@/lib/validations/regularizacao-inventario';
import { TEXTOS_RECUSA_REGULARIZACAO } from '@/lib/textos-recusa-contabilidade';
import { estornarRegularizacaoAction } from '@/server/actions/financas-inventario.actions';

export function EstornarRegularizacaoForm({
  regularizacaoId,
  versao,
  periodoId,
}: {
  regularizacaoId: string;
  versao: number;
  periodoId: string;
}) {
  const [aCorrer, iniciar] = useTransition();
  const router = useRouter();
  const detalhe = `/contabilidade/regularizacao-inventario/${periodoId}`;
  const form = useForm<EstornarRegularizacaoInput>({
    resolver: zodResolver(EstornarRegularizacaoSchema),
    defaultValues: { regularizacaoId, motivo: '' },
    mode: 'onBlur',
  });

  function onSubmit(valores: EstornarRegularizacaoInput) {
    iniciar(async () => {
      const res = await estornarRegularizacaoAction(valores);
      if (!res.ok) {
        const codigo = (res.error as { code?: string })?.code ?? '';
        toast.error(TEXTOS_RECUSA_REGULARIZACAO[codigo] ?? res.error?.message ?? 'Erro ao estornar');
        return;
      }
      toast.success(`Regularização v${versao} estornada`);
      router.push(detalhe);
    });
  }

  return (
    <Form {...form}>
      <UnsavedChangesGuard isDirty={form.formState.isDirty && !form.formState.isSubmitSuccessful} />
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <FormPage
          actions={
            <>
              <Button type="button" variant="outline" size="sm" onClick={() => router.push(detalhe)} disabled={aCorrer}>
                <X className="h-4 w-4 mr-1.5" />
                Cancelar
              </Button>
              <Button type="submit" size="sm" disabled={aCorrer}>
                {aCorrer ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <RotateCcw className="h-4 w-4 mr-1.5" />}
                Estornar regularização
              </Button>
            </>
          }
        >
          <FormSection
            title="Motivo do estorno"
            description={`O lançamento da versão ${versao} é estornado e o período pode voltar a ser regularizado (versão ${versao + 1}). Nada é apagado.`}
          >
            <FormField
              control={form.control}
              name="motivo"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Motivo (mínimo 10 caracteres)</FormLabel>
                  <FormControl>
                    <Textarea rows={4} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </FormSection>
        </FormPage>
      </form>
    </Form>
  );
}
