'use client';

import { useCallback, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Controller, useForm, useFieldArray, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { toast } from 'sonner';
import { Plus, Trash2, Save, X, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { CampoDia, ComboboxRemoto, FormPage, FormSection, UnsavedChangesGuard } from '@/components/patterns';
import type { ComboboxOption } from '@/components/patterns';
import { emitirNotaCredito, procurarFaturasParaNotaCredito } from '@/server/actions/faturacao.actions';
import { TAXA_IVA_NORMAL, ROTULOS_TAXA_IVA, TAXAS_IVA, lerTaxaIva, ehTaxaIva, type TaxaIva } from '@/lib/iva';
import { calcularLinha, calcularTotais } from '@/lib/documentos/linhas';
import { diaIsoParaData } from '@/lib/format-date';
import { EmitirNotaCreditoFormSchema } from '@/lib/validations/faturacao';

type FormInput = z.input<typeof EmitirNotaCreditoFormSchema>;
type FormValues = z.output<typeof EmitirNotaCreditoFormSchema>;

/** Sugestões do campo «Motivo», que continua a aceitar texto livre. */
const MOTIVOS = [
  'Devolução de mercadoria',
  'Produto com defeito',
  'Erro no valor cobrado',
  'Cancelamento de venda',
  'Desconto posterior',
];

/** Vazio é «em falta» (a mensagem é a do schema), não zero nem NaN. */
const numerico = { setValueAs: (v: unknown) => (v === '' ? undefined : Number(v)) };

export function NovaNotaCreditoForm({ hoje, faturasIniciais }: { hoje: string; faturasIniciais: ComboboxOption[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  // Pesquisa pelo número no servidor: há mais facturas do que cabe numa lista.
  const buscarFaturas = useCallback(async (q: string): Promise<ComboboxOption[] | null> => {
    const res = await procurarFaturasParaNotaCredito({ q });
    return res.ok ? res.data.map((f) => ({ value: f.id, label: f.rotulo })) : null;
  }, []);

  const {
    register,
    control,
    handleSubmit,
    setError,
    setValue,
    formState: { errors, isDirty },
  } = useForm<FormInput, unknown, FormValues>({
    resolver: zodResolver(EmitirNotaCreditoFormSchema),
    defaultValues: {
      faturaOriginalId: '',
      motivo: '',
      moeda: 'MZN',
      dataEmissao: diaIsoParaData(hoje),
      observacoes: '',
      linhas: [{ descricao: '', quantidade: 1, precoUnitario: 0, desconto: 0, taxaIva: TAXA_IVA_NORMAL }],
    },
  });

  const { fields, append, remove } = useFieldArray({ control, name: 'linhas' });
  const linhas = useWatch({ control, name: 'linhas' }) ?? [];
  const faturaOriginalId = useWatch({ control, name: 'faturaOriginalId' });

  const { base: _subtotal, iva: _iva, total: _total } = calcularTotais(
    linhas
      .filter((l): l is typeof l & { taxaIva: TaxaIva } => ehTaxaIva(l.taxaIva))
      .map((l) => ({
        quantidade: Number(l.quantidade) || 0,
        precoUnitario: Number(l.precoUnitario) || 0,
        desconto: Number(l.desconto) || 0,
        taxaIva: l.taxaIva,
      }))
  );
  const totais = { subtotal: _subtotal, iva: _iva, total: _total };

  const fmtMZN = new Intl.NumberFormat('pt-MZ', { style: 'currency', currency: 'MZN' });

  // `root` é o erro do array no cliente; `message`, o que o servidor devolve para «linhas».
  const erroLinhas = errors.linhas?.root?.message ?? errors.linhas?.message;

  const onSubmit = handleSubmit((values) => {
    startTransition(async () => {
      const result = await emitirNotaCredito({
        ...values,
        observacoes: values.observacoes || undefined,
        linhas: values.linhas.map((l, i) => ({ ...l, ordemLinha: i })),
      });

      if (result.ok) {
        toast.success('Nota de crédito emitida com sucesso.');
        router.push('/faturacao/nota-credito');
      } else {
        const details = result.error.details as { fieldErrors?: Record<string, string[]> } | undefined;
        Object.entries(details?.fieldErrors ?? {}).forEach(([campo, mensagens]) => {
          setError(campo as keyof FormInput, { type: 'server', message: mensagens[0] });
        });
        toast.error(result.error.message);
      }
    });
  });

  const cancelar = () => {
    if (isDirty && !window.confirm('Tem alterações não guardadas. Pretende mesmo sair?')) return;
    router.push('/faturacao/nota-credito');
  };

  return (
    <>
      <UnsavedChangesGuard isDirty={isDirty && !isPending} />
      <FormPage
        actions={
          <>
            <Button type="button" variant="ghost" disabled={isPending} onClick={cancelar}>
              <X className="h-4 w-4 mr-2" />
              Cancelar
            </Button>
            <Button type="button" disabled={isPending} onClick={onSubmit}>
              <Save className="h-4 w-4 mr-2" />
              {isPending ? 'A emitir…' : 'Emitir Nota de Crédito'}
            </Button>
          </>
        }
      >
        <FormSection title="Factura original" description="Identifique a factura a creditar">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

            <div className="space-y-2">
              <Label htmlFor="fatura-original-id">Factura a creditar *</Label>
              <ComboboxRemoto
                id="fatura-original-id"
                opcoesIniciais={faturasIniciais}
                procurar={buscarFaturas}
                value={faturaOriginalId}
                onChange={(v) => setValue('faturaOriginalId', v, { shouldValidate: true, shouldDirty: true })}
                placeholder="Seleccionar factura"
                searchPlaceholder="Pesquisar pelo número…"
                emptyText="Nenhuma factura com esse número."
              />
              {errors.faturaOriginalId && (
                <p className="text-sm text-destructive">{errors.faturaOriginalId.message}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="data-emissao">Data de Emissão *</Label>
              <Controller
                control={control}
                name="dataEmissao"
                render={({ field: { ref: _ref, value, ...f } }) => (
                  <CampoDia id="data-emissao" {...f} value={value as Date | undefined} aria-invalid={!!errors.dataEmissao} />
                )}
              />
              <p className="text-xs text-muted-foreground">
                Numerada na série activa de nota de crédito do ano da data de emissão.
              </p>
              {errors.dataEmissao && (
                <p className="text-sm text-destructive">{errors.dataEmissao.message}</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="motivo">Motivo *</Label>
              <Input
                id="motivo"
                list="motivos-nota-credito"
                maxLength={500}
                {...register('motivo')}
                placeholder="Escolha uma sugestão ou escreva o motivo"
              />
              <datalist id="motivos-nota-credito">
                {MOTIVOS.map((m) => <option key={m} value={m} />)}
              </datalist>
              {errors.motivo && (
                <p className="text-sm text-destructive">{errors.motivo.message}</p>
              )}
            </div>
          </div>
        </FormSection>

        <FormSection title="Linhas da Nota de Crédito" description="Itens a creditar">
          <div className="hidden md:grid grid-cols-12 gap-2 text-xs font-medium text-muted-foreground pb-1 border-b">
            <span className="col-span-4">Descrição</span>
            <span className="col-span-2">Qtd</span>
            <span className="col-span-2">Preço Unit.</span>
            <span className="col-span-1">Desc.</span>
            <span className="col-span-1">IVA %</span>
            <span className="col-span-1 text-right">Total</span>
            <span className="col-span-1"></span>
          </div>

          {fields.map((field, i) => {
            const q = Number(linhas[i]?.quantidade) || 0;
            const p = Number(linhas[i]?.precoUnitario) || 0;
            const d = Number(linhas[i]?.desconto) || 0;
            const taxaAtual = linhas[i]?.taxaIva;
            const { total } = ehTaxaIva(taxaAtual)
              ? calcularLinha({ quantidade: q, precoUnitario: p, desconto: d, taxaIva: taxaAtual })
              : { total: 0 };

            return (
              <div key={field.id} className="grid grid-cols-12 gap-2 items-start">
                <div className="col-span-12 md:col-span-4 space-y-1">
                  <Label className="md:hidden text-xs" htmlFor={`linha-descricao-${i}`}>Descrição *</Label>
                  <Input id={`linha-descricao-${i}`} {...register(`linhas.${i}.descricao`)} maxLength={500} placeholder="Descrição do item" aria-label={`Descrição da linha ${i + 1}`} />
                  {errors.linhas?.[i]?.descricao && (
                    <p className="text-xs text-destructive">{errors.linhas[i]?.descricao?.message}</p>
                  )}
                </div>
                <div className="col-span-4 md:col-span-2 space-y-1">
                  <Label className="md:hidden text-xs">Qtd</Label>
                  <Input type="number" min="0.001" step="0.001" {...register(`linhas.${i}.quantidade`, numerico)} aria-label={`Quantidade linha ${i + 1}`} aria-invalid={!!errors.linhas?.[i]?.quantidade} />
                  {errors.linhas?.[i]?.quantidade && (
                    <p className="text-xs text-destructive">{errors.linhas[i]?.quantidade?.message}</p>
                  )}
                </div>
                <div className="col-span-4 md:col-span-2 space-y-1">
                  <Label className="md:hidden text-xs">Preço</Label>
                  <Input type="number" min="0" step="0.01" {...register(`linhas.${i}.precoUnitario`, numerico)} aria-label={`Preço unitário linha ${i + 1}`} aria-invalid={!!errors.linhas?.[i]?.precoUnitario} />
                  {errors.linhas?.[i]?.precoUnitario && (
                    <p className="text-xs text-destructive">{errors.linhas[i]?.precoUnitario?.message}</p>
                  )}
                </div>
                <div className="col-span-4 md:col-span-1 space-y-1">
                  <Label className="md:hidden text-xs">Desc.</Label>
                  <Input type="number" min="0" step="0.01" {...register(`linhas.${i}.desconto`, numerico)} aria-label={`Desconto linha ${i + 1}`} aria-invalid={!!errors.linhas?.[i]?.desconto} />
                  {errors.linhas?.[i]?.desconto && (
                    <p className="text-xs text-destructive">{errors.linhas[i]?.desconto?.message}</p>
                  )}
                </div>
                <div className="col-span-4 md:col-span-1 space-y-1">
                  <Label className="md:hidden text-xs">IVA %</Label>
                  <Select
                    value={ehTaxaIva(linhas[i]?.taxaIva) ? String(linhas[i]!.taxaIva) : ''}
                    onValueChange={(v) => setValue(`linhas.${i}.taxaIva`, lerTaxaIva(v), { shouldValidate: true, shouldDirty: true })}
                  >
                    <SelectTrigger className="h-9" aria-label={`Taxa IVA linha ${i + 1}`}>
                      <SelectValue>{ehTaxaIva(linhas[i]?.taxaIva) ? ROTULOS_TAXA_IVA[`${linhas[i]!.taxaIva}`] : null}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {TAXAS_IVA.map((taxa) => (
                        <SelectItem key={String(taxa)} value={String(taxa)}>
                          {ROTULOS_TAXA_IVA[`${taxa}`]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {errors.linhas?.[i]?.taxaIva && (
                    <p className="text-xs text-destructive">{errors.linhas[i]?.taxaIva?.message as string}</p>
                  )}
                </div>
                <div className="col-span-3 md:col-span-1 flex items-center justify-end pt-1">
                  <span className="text-sm tabular-nums font-medium">{fmtMZN.format(total)}</span>
                </div>
                <div className="col-span-1 flex items-start pt-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    disabled={fields.length === 1}
                    onClick={() => remove(i)}
                    aria-label="Remover linha"
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
                {Number(taxaAtual) === 0 && (
                  <div className="col-span-12 space-y-1">
                    <Label className="text-xs" htmlFor={`linha-motivo-isencao-${i}`}>Motivo de isenção *</Label>
                    <Input
                      id={`linha-motivo-isencao-${i}`}
                      {...register(`linhas.${i}.motivoIsencao`)}
                      maxLength={500}
                      placeholder="Ex.: Isento nos termos do artigo 9.º do Código do IVA"
                      aria-invalid={!!errors.linhas?.[i]?.motivoIsencao}
                    />
                    {errors.linhas?.[i]?.motivoIsencao && (
                      <p className="text-xs text-destructive">{errors.linhas[i]?.motivoIsencao?.message}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {erroLinhas && (
            <p className="text-sm text-destructive flex items-center gap-1">
              <AlertCircle className="h-4 w-4" />
              {erroLinhas}
            </p>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => append({ descricao: '', quantidade: 1, precoUnitario: 0, desconto: 0, taxaIva: TAXA_IVA_NORMAL })}
          >
            <Plus className="h-4 w-4 mr-2" />
            Adicionar linha
          </Button>

          <div className="border-t pt-4 space-y-1 text-sm max-w-xs ml-auto">
            <div className="flex justify-between text-muted-foreground">
              <span>Subtotal</span>
              <span className="tabular-nums">{fmtMZN.format(totais.subtotal)}</span>
            </div>
            <div className="flex justify-between text-muted-foreground">
              <span>IVA</span>
              <span className="tabular-nums">{fmtMZN.format(totais.iva)}</span>
            </div>
            <div className="flex justify-between font-semibold text-base">
              <span>Total</span>
              <span className="tabular-nums">{fmtMZN.format(totais.total)}</span>
            </div>
          </div>
        </FormSection>

        <FormSection title="Observações" description="Notas adicionais">
          <Textarea
            {...register('observacoes')}
            maxLength={1000}
            aria-label="Observações"
            placeholder="Observações adicionais (opcional)…"
            rows={3}
          />
        </FormSection>
      </FormPage>
    </>
  );
}
