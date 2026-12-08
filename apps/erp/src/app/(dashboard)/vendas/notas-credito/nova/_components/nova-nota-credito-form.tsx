'use client';

/**
 * Formulário de emissão de nota de crédito — CLIENT COMPONENT.
 * RHF + zodResolver + useActionState + useFieldArray; zero Dialog.
 */

import { startTransition, useActionState, useCallback, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, useFieldArray, useWatch, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { Plus, Trash2, Save, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { FormPage, FormSection, UnsavedChangesGuard, ComboboxRemoto, CampoDia } from '@/components/patterns';
import type { ComboboxOption } from '@/components/patterns';
import { diaIsoParaData } from '@/lib/format-date';
import { emitirNotaCredito, procurarFaturasParaNotaCredito } from '@/server/actions/faturacao.actions';
import { EmitirNotaCreditoSchema, exigirMotivoIsencaoNasLinhas, type EmitirNotaCreditoInput } from '@/lib/validations/faturacao';

// #329: a linha a 0% exige «Motivo de isenção» — marcado no campo antes de ir ao servidor.
const FormSchema = EmitirNotaCreditoSchema.superRefine(exigirMotivoIsencaoNasLinhas);

type FormState = { ok: true; data: unknown } | { ok: false; error: { code: string; message: string; details?: unknown } } | null;

interface NovaNotaCreditoFormProps {
  /** As 20 creditáveis mais recentes, com o saldo no rótulo (#86); o resto pesquisa-se no servidor. */
  faturasIniciais: ComboboxOption[];
  /** Dia civil de Maputo (`aaaa-mm-dd`), calculado no servidor (#242). */
  hoje: string;
}

const MOTIVOS = [
  'Devolução de mercadoria',
  'Produto com defeito',
  'Erro no valor cobrado',
  'Cancelamento de venda',
  'Desconto posterior',
  'Outro motivo',
];

export function NovaNotaCreditoForm({ faturasIniciais, hoje }: NovaNotaCreditoFormProps) {
  const router = useRouter();

  const buscarFaturas = useCallback(async (q: string): Promise<ComboboxOption[] | null> => {
    const res = await procurarFaturasParaNotaCredito({ q });
    return res.ok ? res.data.map((f) => ({ value: f.id, label: f.rotulo })) : null;
  }, []);
  const [state, dispatch, isPending] = useActionState<FormState, EmitirNotaCreditoInput>(
    (_prev, data) => emitirNotaCredito(data),
    null
  );

  const form = useForm<EmitirNotaCreditoInput>({
    resolver: zodResolver(FormSchema) as unknown as Resolver<EmitirNotaCreditoInput>,
    defaultValues: {
      moeda: 'MZN',
      // O dia que o campo mostra está no estado desde o início (#242).
      dataEmissao: diaIsoParaData(hoje),
      linhas: [{ descricao: '', quantidade: 1, precoUnitario: 0, desconto: 0, taxaIva: 0.16, ordemLinha: 0, subtotal: '0', ivaItem: '0', total: '0' }],
    },
    mode: 'onBlur',
  });

  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'linhas' });
  const linhasVistas = useWatch({ control: form.control, name: 'linhas' });

  useEffect(() => {
    if (!state) return;
    if (!state.ok) {
      const details = state.error.details as { fieldErrors?: Record<string, string[]> } | undefined;
      if (details?.fieldErrors) {
        Object.entries(details.fieldErrors).forEach(([field, messages]) => {
          form.setError(field as keyof EmitirNotaCreditoInput, { type: 'server', message: messages[0] });
        });
      } else {
        toast.error(state.error.message ?? 'Ocorreu um erro ao emitir a nota de crédito.');
      }
    } else {
      toast.success('Nota de crédito emitida com sucesso!');
      router.push('/vendas/notas-credito');
    }
  }, [state, form, router]);

  const onSubmit = form.handleSubmit((data) => startTransition(() => dispatch(data)));
  const isDirty = form.formState.isDirty;

  const handleCancel = () => {
    if (isDirty && !window.confirm('Tem alterações não guardadas. Pretende mesmo sair?')) return;
    router.push('/vendas/notas-credito');
  };

  return (
    <Form {...form}>
      <UnsavedChangesGuard isDirty={isDirty} />
      <FormPage
        actions={
          <>
            <Button type="button" variant="outline" size="sm" onClick={handleCancel} disabled={isPending}>
              <X className="h-4 w-4 mr-1.5" />
              Cancelar
            </Button>
            <Button type="submit" size="sm" disabled={isPending} onClick={onSubmit}>
              <Save className="h-4 w-4 mr-1.5" />
              {isPending ? 'A emitir...' : 'Emitir Nota de Crédito'}
            </Button>
          </>
        }
      >
        <FormSection title="Dados da Nota de Crédito" description="Associe a fatura original e indique o motivo da emissão">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <FormField
              control={form.control}
              name="faturaOriginalId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Factura a creditar *</FormLabel>
                  <FormControl>
                    <ComboboxRemoto
                      opcoesIniciais={faturasIniciais}
                      procurar={buscarFaturas}
                      value={field.value}
                      onChange={field.onChange}
                      placeholder="Seleccionar factura"
                      searchPlaceholder="Pesquisar pelo número…"
                      emptyText="Nenhuma factura com esse número."
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="dataEmissao"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Data de emissão *</FormLabel>
                  <FormControl>
                    <CampoDia value={field.value} onChange={field.onChange} onBlur={field.onBlur} name={field.name} />
                  </FormControl>
                  <FormMessage />
                  <p className="text-xs text-muted-foreground">
                    Numerada na série activa de nota de crédito do ano da data de emissão.
                  </p>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="motivo"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Motivo *</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger><SelectValue placeholder="Seleccionar motivo…" /></SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {MOTIVOS.map((m) => (
                        <SelectItem key={m} value={m}>{m}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="observacoes"
              render={({ field }) => (
                <FormItem className="md:col-span-2">
                  <FormLabel>Observações</FormLabel>
                  <FormControl>
                    <Textarea placeholder="Observações adicionais…" rows={3} {...field} value={field.value ?? ''} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        </FormSection>

        <FormSection
          title="Itens a Creditar"
          description="Especifique os produtos ou serviços a creditar"
        >
          <div className="flex justify-between items-center mb-2">
            <span className="text-sm text-muted-foreground">{fields.length} {fields.length === 1 ? 'linha' : 'linhas'}</span>
            <Button
              type="button" size="sm" variant="outline"
              onClick={() => append({ descricao: '', quantidade: 1, precoUnitario: 0, desconto: 0, taxaIva: 0.16, ordemLinha: fields.length, subtotal: '0', ivaItem: '0', total: '0' })}
            >
              <Plus className="h-4 w-4 mr-1.5" />
              Adicionar linha
            </Button>
          </div>
          <div className="space-y-3">
            {fields.map((field, index) => (
              <div key={field.id} className="border rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">Linha {index + 1}</span>
                  {fields.length > 1 && (
                    <Button type="button" variant="ghost" size="icon" onClick={() => remove(index)}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  )}
                </div>
                <FormField
                  control={form.control}
                  name={`linhas.${index}.descricao`}
                  render={({ field: f }) => (
                    <FormItem>
                      <FormLabel className="text-xs">Descrição *</FormLabel>
                      <FormControl><Input placeholder="Descrição do item a creditar" {...f} /></FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <FormField
                    control={form.control}
                    name={`linhas.${index}.quantidade`}
                    render={({ field: f }) => (
                      <FormItem>
                        <FormLabel className="text-xs">Quantidade</FormLabel>
                        <FormControl>
                          <Input type="number" min="0.001" step="0.001" {...f}
                            onChange={(e) => f.onChange(parseFloat(e.target.value) || 0)} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name={`linhas.${index}.precoUnitario`}
                    render={({ field: f }) => (
                      <FormItem>
                        <FormLabel className="text-xs">Preço (MT)</FormLabel>
                        <FormControl>
                          <Input type="number" min="0" step="0.01" {...f}
                            onChange={(e) => f.onChange(parseFloat(e.target.value) || 0)} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name={`linhas.${index}.desconto`}
                    render={({ field: f }) => (
                      <FormItem>
                        <FormLabel className="text-xs">Desconto (MT)</FormLabel>
                        <FormControl>
                          <Input type="number" min="0" step="0.01" {...f}
                            onChange={(e) => f.onChange(parseFloat(e.target.value) || 0)} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name={`linhas.${index}.taxaIva`}
                    render={({ field: f }) => (
                      <FormItem>
                        <FormLabel className="text-xs">IVA</FormLabel>
                        <Select onValueChange={(v) => f.onChange(parseFloat(v))} defaultValue="0.16">
                          <FormControl>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="0.16">16%</SelectItem>
                            <SelectItem value="0">0% (isento)</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                {Number(linhasVistas?.[index]?.taxaIva) === 0 && (
                  <FormField
                    control={form.control}
                    name={`linhas.${index}.motivoIsencao`}
                    render={({ field: f }) => (
                      <FormItem>
                        <FormLabel className="text-xs">Motivo de isenção *</FormLabel>
                        <FormControl>
                          <Input placeholder="Ex.: Isento nos termos do artigo 9.º do Código do IVA" {...f} value={f.value ?? ''} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}
              </div>
            ))}
          </div>
        </FormSection>
      </FormPage>
    </Form>
  );
}
