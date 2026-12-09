'use client';

/**
 * Formulário de emissão de fatura — CLIENT COMPONENT.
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
import {
  CampoDia,
  ComboboxRemoto,
  FormPage,
  FormSection,
  UnsavedChangesGuard,
  type ComboboxOption,
} from '@/components/patterns';
import { procurarClientes } from '@/server/actions/clientes.actions';
import { emitirFatura } from '@/server/actions/faturacao.actions';
import { EmitirFaturaSchema, exigirMotivoIsencaoNasLinhas, type EmitirFaturaInput } from '@/lib/validations/faturacao';
import { diaIsoParaData } from '@/lib/format-date';

// Tipos inline — evita importar server-only num Client Component.
type FormState = { ok: true; data: { avisos?: string[] } } | { ok: false; error: { code: string; message: string; details?: unknown } } | null;

interface ClienteOption { id: string; codigo: string; nome: string }

interface NovaFaturaFormProps {
  clientes: ClienteOption[];
  /** Dias civis de Maputo (`aaaa-mm-dd`), calculados no servidor (#242). */
  hoje: string;
  vencimento: string;
}

/** Linha vazia com campos computados em zero (schema usa .transform). */
const linhaVazia = () => ({
  descricao: '',
  quantidade: 1,
  precoUnitario: 0,
  desconto: 0,
  taxaIva: 0.16 as number,
  ordemLinha: 0,
  subtotal: '0',
  ivaItem: '0',
  total: '0',
});


// #329: a linha a 0% exige «Motivo de isenção» — marcado no campo antes de ir ao servidor.
const FormSchema = EmitirFaturaSchema.superRefine(exigirMotivoIsencaoNasLinhas);

const rotuloCliente = (c: { codigo: string; nome: string }) => `${c.codigo} — ${c.nome}`;

export function NovaFaturaForm({ clientes, hoje, vencimento }: NovaFaturaFormProps) {
  // A pesquisa de clientes vai ao servidor: há mais do que cabe numa lista.
  const opcoesClientes: ComboboxOption[] = clientes.map((c) => ({ value: c.id, label: rotuloCliente(c) }));
  const buscarClientes = useCallback(async (q: string): Promise<ComboboxOption[] | null> => {
    const res = await procurarClientes({ q });
    return res.ok ? res.data.map((c) => ({ value: c.id, label: rotuloCliente(c) })) : null;
  }, []);

  const router = useRouter();
  const [state, dispatch, isPending] = useActionState<FormState, EmitirFaturaInput>(
    (_prev, data) => emitirFatura(data),
    null
  );

  const form = useForm<EmitirFaturaInput>({
    resolver: zodResolver(FormSchema) as unknown as Resolver<EmitirFaturaInput>,
    // As datas vêm do servidor (dia de Maputo) e estão no estado desde o início:
    // o que o campo mostra é o que a emissão leva, sem lhes tocar.
    defaultValues: {
      moeda: 'MZN',
      dataEmissao: diaIsoParaData(hoje),
      dataVencimento: diaIsoParaData(vencimento),
      linhas: [linhaVazia()],
    },
    mode: 'onBlur',
  });

  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: 'linhas',
  });
  const linhasVistas = useWatch({ control: form.control, name: 'linhas' });

  useEffect(() => {
    if (!state) return;
    if (!state.ok) {
      const details = state.error.details as { fieldErrors?: Record<string, string[]> } | undefined;
      if (details?.fieldErrors) {
        Object.entries(details.fieldErrors).forEach(([field, messages]) => {
          form.setError(field as keyof EmitirFaturaInput, { type: 'server', message: messages[0] });
        });
      } else {
        toast.error(state.error.message ?? 'Ocorreu um erro ao emitir a fatura.');
      }
    } else {
      toast.success('Fatura emitida com sucesso!');
      // Crédito acima do limite não bloqueia: avisa (#318).
      state.data.avisos?.forEach((aviso) => toast.warning(aviso, { duration: 10_000 }));
      router.push('/vendas/faturas');
    }
  }, [state, form, router]);

  const onSubmit = form.handleSubmit((data) => startTransition(() => dispatch(data)));
  const isDirty = form.formState.isDirty;

  const handleCancel = () => {
    if (isDirty) {
      const ok = window.confirm('Tem alterações não guardadas. Pretende mesmo sair?');
      if (!ok) return;
    }
    router.push('/vendas/faturas');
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
              {isPending ? 'A emitir...' : 'Emitir Fatura'}
            </Button>
          </>
        }
      >
        {/* Dados gerais */}
        <FormSection title="Dados da Fatura" description="Informações gerais do documento fiscal">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <FormField
              control={form.control}
              name="clienteId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Cliente *</FormLabel>
                  <FormControl>
                    <ComboboxRemoto
                      opcoesIniciais={opcoesClientes}
                      procurar={buscarClientes}
                      value={field.value}
                      onChange={field.onChange}
                      placeholder="Seleccione o cliente"
                      searchPlaceholder="Pesquisar por código, nome ou NUIT…"
                      emptyText="Nenhum cliente encontrado."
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
                    Numerada na série activa de fatura do ano da data de emissão.
                  </p>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="dataVencimento"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Data de vencimento *</FormLabel>
                  <FormControl>
                    <CampoDia value={field.value} onChange={field.onChange} onBlur={field.onBlur} name={field.name} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="moeda"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Moeda</FormLabel>
                  <Select onValueChange={field.onChange} defaultValue="MZN">
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="MZN">MZN — Metical</SelectItem>
                      <SelectItem value="USD">USD — Dólar</SelectItem>
                      <SelectItem value="EUR">EUR — Euro</SelectItem>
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

        {/* Linhas */}
        <FormSection
          title="Linhas da Fatura"
          description="Produtos ou serviços a faturar"
        >
          <div className="flex justify-between items-center mb-2">
            <span className="text-sm text-muted-foreground">{fields.length} {fields.length === 1 ? 'linha' : 'linhas'}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => append(linhaVazia())}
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
                      <FormControl><Input placeholder="Descrição do produto/serviço" {...f} /></FormControl>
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
                        <FormLabel className="text-xs">Quantidade *</FormLabel>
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
                        <FormLabel className="text-xs">Preço Unit. (MT) *</FormLabel>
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
                        <Select
                          onValueChange={(v) => f.onChange(parseFloat(v))}
                          defaultValue="0.16"
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="0.16">16% (padrão)</SelectItem>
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
