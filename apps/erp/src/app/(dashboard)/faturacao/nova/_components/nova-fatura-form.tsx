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
import {
  CampoDia,
  ComboboxRemoto,
  FormPage,
  FormSection,
  UnsavedChangesGuard,
  type ComboboxOption,
} from '@/components/patterns';
import { emitirFatura } from '@/server/actions/faturacao.actions';
import { procurarClientes } from '@/server/actions/clientes.actions';
import { TAXA_IVA_NORMAL, ROTULOS_TAXA_IVA, TAXAS_IVA, lerTaxaIva, ehTaxaIva, type TaxaIva } from '@/lib/iva';
import { calcularLinha, calcularTotais } from '@/lib/documentos/linhas';
import { diaIsoParaData } from '@/lib/format-date';
import { EmitirFaturaFormSchema } from '@/lib/validations/faturacao';

type FormInput = z.input<typeof EmitirFaturaFormSchema>;
type FormValues = z.output<typeof EmitirFaturaFormSchema>;

const MOEDAS = [
  { value: 'MZN', label: 'MZN — Metical' },
  { value: 'USD', label: 'USD — Dólar' },
  { value: 'EUR', label: 'EUR — Euro' },
] as const;

/** Vazio é «em falta» (a mensagem é a do schema), não zero nem NaN. */
const numerico = { setValueAs: (v: unknown) => (v === '' ? undefined : Number(v)) };

export interface ClienteOpcao {
  id: string;
  codigo: string;
  nome: string;
}

interface Props {
  /** Primeira página de clientes; a partir daí a combobox pesquisa no servidor. */
  clientesIniciais: ClienteOpcao[];
  /** Dias civis de Maputo (`aaaa-mm-dd`), calculados no servidor (#242). */
  hoje: string;
  vencimento: string;
}

export function NovaFaturaForm({ clientesIniciais, hoje, vencimento }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  // A pesquisa vai ao servidor: há mais clientes do que cabe numa lista.
  const opcoesClientes = clientesIniciais.map((c) => ({
    value: c.id,
    label: `${c.codigo} — ${c.nome}`,
  }));

  const buscarClientes = useCallback(async (q: string): Promise<ComboboxOption[] | null> => {
    const res = await procurarClientes({ q });
    return res.ok
      ? res.data.map((c) => ({ value: c.id, label: `${c.codigo} — ${c.nome}` }))
      : null;
  }, []);

  const {
    register,
    control,
    handleSubmit,
    setError,
    setValue,
    formState: { errors, isDirty },
  } = useForm<FormInput, unknown, FormValues>({
    resolver: zodResolver(EmitirFaturaFormSchema),
    defaultValues: {
      clienteId: '',
      dataEmissao: diaIsoParaData(hoje),
      moeda: 'MZN',
      dataVencimento: diaIsoParaData(vencimento),
      observacoes: '',
      linhas: [{ descricao: '', quantidade: 1, precoUnitario: 0, desconto: 0, taxaIva: TAXA_IVA_NORMAL }],
    },
  });

  const { fields, append, remove } = useFieldArray({ control, name: 'linhas' });
  const linhas = useWatch({ control, name: 'linhas' }) ?? [];
  const clienteId = useWatch({ control, name: 'clienteId' });
  const moeda = useWatch({ control, name: 'moeda' }) ?? 'MZN';

  // Live totals — linhas com taxa inválida são ignoradas (erro do campo aparece)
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

  const fmt = new Intl.NumberFormat('pt-MZ', { style: 'currency', currency: moeda });

  // `root` é o erro do array no cliente; `message`, o que o servidor devolve para «linhas».
  const erroLinhas = errors.linhas?.root?.message ?? errors.linhas?.message;

  const onSubmit = handleSubmit((values) => {
    startTransition(async () => {
      const result = await emitirFatura({
        ...values,
        observacoes: values.observacoes || undefined,
        linhas: values.linhas.map((l, i) => ({ ...l, ordemLinha: i })),
      });

      if (result.ok) {
        toast.success('Fatura emitida com sucesso.');
        // Crédito acima do limite não bloqueia: avisa (#318).
        result.data.avisos.forEach((aviso) => toast.warning(aviso, { duration: 10_000 }));
        router.push('/faturacao');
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
    router.push('/faturacao');
  };

  return (
    <>
      <UnsavedChangesGuard isDirty={isDirty} />
      <FormPage
        actions={
          <>
            <Button type="button" variant="ghost" disabled={isPending} onClick={cancelar}>
              <X className="h-4 w-4 mr-2" />
              Cancelar
            </Button>
            <Button type="button" disabled={isPending} onClick={onSubmit}>
              <Save className="h-4 w-4 mr-2" />
              {isPending ? 'A emitir…' : 'Emitir Fatura'}
            </Button>
          </>
        }
      >
        <FormSection title="Cliente e datas" description="Identifique o destinatário da fatura">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

            <div className="space-y-2">
              <Label htmlFor="cliente-id">Cliente *</Label>
              <ComboboxRemoto
                id="cliente-id"
                opcoesIniciais={opcoesClientes}
                procurar={buscarClientes}
                value={clienteId}
                onChange={(v) => setValue('clienteId', v, { shouldDirty: true, shouldValidate: true })}
                placeholder="Seleccione o cliente"
                searchPlaceholder="Pesquisar por código, nome ou NUIT…"
                emptyText="Nenhum cliente encontrado."
              />
              {errors.clienteId && (
                <p className="text-sm text-destructive">{errors.clienteId.message}</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="moeda">Moeda</Label>
              <Select value={moeda} onValueChange={(v) => setValue('moeda', v, { shouldDirty: true, shouldValidate: true })}>
                <SelectTrigger id="moeda">
                  <SelectValue>{MOEDAS.find((m) => m.value === moeda)?.label}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {MOEDAS.map((m) => (
                    <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errors.moeda && <p className="text-sm text-destructive">{errors.moeda.message}</p>}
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
                Numerada na série activa de fatura do ano da data de emissão.
              </p>
              {errors.dataEmissao && (
                <p className="text-sm text-destructive">{errors.dataEmissao.message}</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="data-vencimento">Data de Vencimento *</Label>
              <Controller
                control={control}
                name="dataVencimento"
                render={({ field: { ref: _ref, value, ...f } }) => (
                  <CampoDia id="data-vencimento" {...f} value={value as Date | undefined} aria-invalid={!!errors.dataVencimento} />
                )}
              />
              {errors.dataVencimento && (
                <p className="text-sm text-destructive">{errors.dataVencimento.message}</p>
              )}
            </div>
          </div>
        </FormSection>

        <FormSection title="Linhas da Fatura" description="Produtos ou serviços a facturar">
          {/* Column headers */}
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
                  <Input id={`linha-descricao-${i}`} {...register(`linhas.${i}.descricao`)} maxLength={500} placeholder="Descrição do produto/serviço" aria-label={`Descrição da linha ${i + 1}`} />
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
                  <span className="text-sm tabular-nums font-medium">{fmt.format(total)}</span>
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

          {/* Totals */}
          <div className="border-t pt-4 space-y-1 text-sm max-w-xs ml-auto">
            <div className="flex justify-between text-muted-foreground">
              <span>Subtotal</span>
              <span className="tabular-nums">{fmt.format(totais.subtotal)}</span>
            </div>
            <div className="flex justify-between text-muted-foreground">
              <span>IVA</span>
              <span className="tabular-nums">{fmt.format(totais.iva)}</span>
            </div>
            <div className="flex justify-between font-semibold text-base">
              <span>Total</span>
              <span className="tabular-nums">{fmt.format(totais.total)}</span>
            </div>
          </div>
        </FormSection>

        <FormSection title="Observações" description="Notas adicionais para o cliente">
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
