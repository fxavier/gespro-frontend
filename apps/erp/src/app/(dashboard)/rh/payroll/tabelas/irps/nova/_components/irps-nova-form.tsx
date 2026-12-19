'use client';

/**
 * Formulário de nova vigência IRPS — CLIENT COMPONENT.
 * #710: uma tabela por coluna de dependentes (0 = tabela geral, obrigatória).
 *   As linhas vivem num array plano com `numeroDependentes`; o ecrã agrupa-as
 *   por coluna e a `ordem` é a posição dentro da coluna. Uma vigência nova fecha
 *   TODAS as colunas — por isso a página pré-preenche todas as vigentes.
 * D4: pré-preenchido com os escalões da vigência em vigor.
 * D2: taxas em % → fracção antes de chamar a action.
 * D6: parseDecimalPt — parser estrito (sem separador de milhares, sem negativos).
 *
 * Mês: <select name="mes"> não-controlado — lido via FormData no onSubmit.
 * Razão: com useFieldArray e 5 itens, a hidratação é mais lenta e o
 * selectOption do Playwright dispara antes de o React montar os handlers.
 * Um controlled <select> reporia o DOM para defaultValues ao hidratar.
 * FormData lê o valor real do DOM, ignorando o estado interno do RHF.
 */

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { erroDeTipo } from '@/lib/validations/common';
import { Save, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FormPage, FormSection, UnsavedChangesGuard } from '@/components/patterns';
import { criarEscaloesIRPSAction } from '@/server/actions/payroll.actions';
import { inicioDeVigencia, percentagemParaFraccao, fraccaoParaPercentagem, parseDecimalPt } from '@/lib/payroll-vigencia';

// ─── mensagem de erro padrão ──────────────────────────────────────────────────

const MSG_INVALIDO =
  'Valor inválido — use, por exemplo, 50000,50 (sem separador de milhares)';

// ─── schema do formulário ─────────────────────────────────────────────────────

// valueAsNumber:true no register entrega NaN → o erroDeTipo devolve "Obrigatório"
const EscalaoFormSchema = z.object({
  limiteInferior: z
    .number(erroDeTipo(undefined, 'Obrigatório'))
    .min(0, 'Não pode ser negativo'),
  // text input para não repor 0 ao perder foco (CLAUDE.md); '' = último escalão
  // D6: parseDecimalPt — estrito, sem separador de milhares, sem negativos
  limiteSuperior: z.string().superRefine((s, ctx) => {
    const t = s.trim();
    if (!t) return; // último escalão — vazio aceite
    if (parseDecimalPt(t) === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: MSG_INVALIDO });
    }
  }),
  taxaPct: z
    .number(erroDeTipo(undefined, 'Obrigatório'))
    .min(0, 'Não pode ser negativo')
    .max(100, 'Máximo 100 %'),
  parcelaAbater: z
    .number(erroDeTipo(undefined, 'Obrigatório'))
    .min(0, 'Não pode ser negativo'),
  numeroDependentes: z.number().int().min(0),
});

// mes é lido do DOM via FormData no onSubmit; não entra no FormSchema.
const FormSchema = z
  .object({
    ano: z
      .number(erroDeTipo(undefined, 'Obrigatório'))
      .int('Ano inválido')
      .min(2020, 'Mínimo 2020')
      .max(2100, 'Máximo 2100'),
    descricao: z.string().max(255, 'Máximo 255 caracteres').optional(),
    escaloes: z.array(EscalaoFormSchema).min(1),
  })
  .superRefine((data, ctx) => {
    // Valida limites por linha: igual ao refine do servidor, mas com
    // mensagens por campo para feedback imediato.
    // D6: parseDecimalPt — sem separador de milhares, sem negativos.
    // #710: «último» é o último da sua coluna.
    data.escaloes.forEach((e, i) => {
      const isLast = !data.escaloes.some(
        (o, j) => j > i && o.numeroDependentes === e.numeroDependentes,
      );
      const s = e.limiteSuperior.trim();
      const ls = s === '' ? null : parseDecimalPt(s); // null se vazio ou inválido
      const li = e.limiteInferior;

      if (!isLast) {
        if (s === '') {
          // Truly empty — obrigatório para linha não-última
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'Obrigatório e deve ser maior que De',
            path: ['escaloes', i, 'limiteSuperior'],
          });
        } else if (ls !== null && ls <= li) {
          // Valid number but not strictly greater than limiteInferior
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'Deve ser maior que De',
            path: ['escaloes', i, 'limiteSuperior'],
          });
        }
        // If s !== '' and parseDecimalPt null → field-level error covers it
      } else {
        if (ls !== null && ls <= li) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'Se preenchido, deve ser maior que De',
            path: ['escaloes', i, 'limiteSuperior'],
          });
        }
      }
    });
    // #710: com colunas por dependentes, a fonte legal é obrigatória
    if (data.escaloes.some((e) => e.numeroDependentes > 0) && !data.descricao?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Indique a fonte legal (diploma do Boletim da República) das tabelas por dependentes',
        path: ['descricao'],
      });
    }
  });
type FormValues = z.infer<typeof FormSchema>;

// ─── meses ────────────────────────────────────────────────────────────────────

const MESES = [
  { value: 1, label: 'Janeiro' },
  { value: 2, label: 'Fevereiro' },
  { value: 3, label: 'Março' },
  { value: 4, label: 'Abril' },
  { value: 5, label: 'Maio' },
  { value: 6, label: 'Junho' },
  { value: 7, label: 'Julho' },
  { value: 8, label: 'Agosto' },
  { value: 9, label: 'Setembro' },
  { value: 10, label: 'Outubro' },
  { value: 11, label: 'Novembro' },
  { value: 12, label: 'Dezembro' },
] as const;

// ─── props ────────────────────────────────────────────────────────────────────

export interface EscalaoInicial {
  limiteInferior: string;   // Decimal→string
  limiteSuperior: string | null;
  taxa: string;             // fracção, ex.: '0.1'
  parcelaAbater: string;
  numeroDependentes: number;
}

/** «1 dependente» / «n dependentes». */
function nDep(n: number): string {
  return `${n} ${n === 1 ? 'dependente' : 'dependentes'}`;
}

/** Título de uma coluna de dependentes. */
function tituloColuna(n: number): string {
  if (n === 0) return 'Tabela geral (sem dependentes)';
  return `Com ${nDep(n)}`;
}

/** Rótulo acessível de um campo; a coluna 0 mantém os rótulos de sempre. */
function rotulo(n: number, posicao: number, campo: string): string {
  if (n === 0) return `Escalão ${posicao} ${campo}`;
  return `${nDep(n)} — escalão ${posicao} ${campo}`;
}

export interface IRPSNovaFormProps {
  escaloesIniciais: EscalaoInicial[];
  /** Mês e ano por omissão calculados no Server Component (dia civil Maputo). */
  defaultMes: number;
  defaultAno: number;
}

// ─── componente ──────────────────────────────────────────────────────────────

export function IRPSNovaForm({ escaloesIniciais, defaultMes, defaultAno }: IRPSNovaFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [serverError, setServerError] = useState<string | null>(null);
  const [serverFormErrors, setServerFormErrors] = useState<string[]>([]);
  // Mês não-controlado não marca isDirty — rastreia com estado local
  const [mesAlterado, setMesAlterado] = useState(false);

  const defaultEscaloes: FormValues['escaloes'] =
    escaloesIniciais.length > 0
      ? escaloesIniciais.map((e) => ({
          limiteInferior: Number(e.limiteInferior),
          limiteSuperior: e.limiteSuperior ?? '',
          taxaPct: fraccaoParaPercentagem(Number(e.taxa)),
          parcelaAbater: Number(e.parcelaAbater),
          numeroDependentes: e.numeroDependentes,
        }))
      : [{ limiteInferior: 0, limiteSuperior: '', taxaPct: 0, parcelaAbater: 0, numeroDependentes: 0 }];

  const {
    register,
    handleSubmit,
    control,
    getValues,
    formState: { errors, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(FormSchema),
    defaultValues: {
      ano: defaultAno,
      descricao: '',
      escaloes: defaultEscaloes,
    },
  });

  const { fields, append, insert, remove } = useFieldArray({ control, name: 'escaloes' });

  // Colunas presentes, por ordem; índices (no array plano) das linhas de cada uma
  const colunas = [...new Set(fields.map((f) => f.numeroDependentes))].sort((a, b) => a - b);
  const proximaColuna = Math.max(...colunas) + 1;
  const indicesDe = (n: number) =>
    fields.flatMap((f, i) => (f.numeroDependentes === n ? [i] : []));

  /** Acrescenta um escalão no fim da coluna (a seguir à sua última linha). */
  const adicionarEscalao = (n: number) => {
    const linha = { limiteInferior: 0, limiteSuperior: '', taxaPct: 0, parcelaAbater: 0, numeroDependentes: n };
    const idx = indicesDe(n);
    if (idx.length === 0) append(linha);
    else insert(idx[idx.length - 1] + 1, linha);
  };

  /** Nova coluna (a seguir à maior), começando por uma cópia da tabela geral. */
  const adicionarColuna = () => {
    const geral = getValues('escaloes').filter((e) => e.numeroDependentes === 0);
    append(geral.map((e) => ({ ...e, numeroDependentes: proximaColuna })));
  };

  const isDirtyOuMes = isDirty || mesAlterado;

  const handleCancel = () => {
    if (isDirtyOuMes) {
      const confirmed = window.confirm(
        'Tem alterações não guardadas. Tem a certeza que pretende sair?'
      );
      if (!confirmed) return;
    }
    router.push('/rh/payroll/tabelas');
  };

  function submeter(values: FormValues, mes: number) {
    setServerError(null);
    setServerFormErrors([]);
    startTransition(async () => {
      // #710: a ordem é a posição dentro da coluna
      const vistos = new Map<number, number>();
      const escaloes = values.escaloes.map((e) => {
        const ordem = (vistos.get(e.numeroDependentes) ?? 0) + 1;
        vistos.set(e.numeroDependentes, ordem);
        // D6: trim antes do teste !== '' para tratar espaços como vazio
        const lsTrimmed = e.limiteSuperior.trim();
        return {
          ordem,
          limiteInferior: e.limiteInferior,
          limiteSuperior: lsTrimmed !== '' ? parseDecimalPt(lsTrimmed) : null,
          taxa: percentagemParaFraccao(e.taxaPct),
          parcelaAbater: e.parcelaAbater,
          numeroDependentes: e.numeroDependentes,
        };
      });

      const r = await criarEscaloesIRPSAction({
        vigenciaInicio: new Date(inicioDeVigencia(values.ano, mes)),
        descricao: values.descricao || undefined,
        escaloes,
      });

      if (r.ok) {
        router.push('/rh/payroll/tabelas');
      } else {
        setServerError(r.error.message);
        // Surfaça a mensagem do refine do servidor (ex.: «Escalões inválidos…»)
        const d = r.error.details as { formErrors?: string[] } | undefined;
        setServerFormErrors(d?.formErrors ?? []);
      }
    });
  }

  const hasError = serverError || serverFormErrors.length > 0;

  return (
    <form
      onSubmit={(e) => {
        const mes = Number(new FormData(e.currentTarget).get('mes') ?? defaultMes);
        return handleSubmit((v) => submeter(v, mes))(e);
      }}
    >
      <UnsavedChangesGuard isDirty={isDirtyOuMes && !isPending} />
      <FormPage
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={handleCancel}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={isPending}>
              <Save className="h-4 w-4 mr-2" />
              {isPending ? 'A guardar…' : 'Guardar vigência'}
            </Button>
          </>
        }
      >
        {hasError && (
          <div
            role="alert"
            className="rounded-md bg-destructive/10 p-3 text-sm text-destructive border border-destructive/20"
          >
            {serverError}
            {serverFormErrors.map((m, i) => (
              <p key={i} className="mt-1 text-xs">{m}</p>
            ))}
          </div>
        )}

        <FormSection
          title="Vigência"
          description="A nova vigência fecha automaticamente a anterior no dia anterior ao início"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-2">
              <Label htmlFor="mes">Mês</Label>
              {/* Não controlado — FormData lê o valor DOM no submit */}
              <select
                id="mes"
                name="mes"
                defaultValue={defaultMes}
                onChange={(e) =>
                  setMesAlterado(Number(e.target.value) !== defaultMes)
                }
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
              >
                {MESES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="ano">Ano</Label>
              <Input
                id="ano"
                type="number"
                min={2020}
                max={2100}
                {...register('ano', { valueAsNumber: true })}
              />
              {errors.ano && (
                <p className="text-sm text-destructive">{errors.ano.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="descricao">Descrição</Label>
              <Input
                id="descricao"
                placeholder="Diploma de origem (obrigatório com tabelas por dependentes)"
                {...register('descricao')}
              />
              {errors.descricao && (
                <p className="text-sm text-destructive">{errors.descricao.message}</p>
              )}
            </div>
          </div>
        </FormSection>

        {colunas.map((n) => {
          const indices = indicesDe(n);
          return (
            <FormSection
              key={n}
              title={n === 0 ? 'Escalões IRPS' : `Escalões IRPS — ${tituloColuna(n)}`}
              description={
                n === 0
                  ? 'Tabela geral (sem dependentes). O último escalão deve ter Até vazio.'
                  : `Aplica-se a quem tem ${nDep(n)} (e a quem tem mais, se não houver coluna maior). O último escalão deve ter Até vazio.`
              }
            >
              <div className="space-y-2" data-coluna-dependentes={n}>
                {/* cabeçalho */}
                <div className="grid grid-cols-[1fr_1fr_1fr_1fr_2rem] gap-2 text-xs font-medium text-muted-foreground px-1">
                  <span>De (MZN)</span>
                  <span>Até (MZN, vazio = último)</span>
                  <span>Taxa (%)</span>
                  <span>Parcela a abater</span>
                  <span />
                </div>

                {indices.map((index, posicao) => {
                  const field = fields[index];
                  const p = posicao + 1;
                  return (
                    <div
                      key={field.id}
                      data-escalao-linha
                      className="grid grid-cols-[1fr_1fr_1fr_1fr_2rem] gap-2 items-start"
                    >
                      <div>
                        <Input
                          type="number"
                          min={0}
                          step={0.01}
                          aria-label={rotulo(n, p, 'limite inferior')}
                          {...register(`escaloes.${index}.limiteInferior`, { valueAsNumber: true })}
                        />
                        {errors.escaloes?.[index]?.limiteInferior && (
                          <p className="text-xs text-destructive mt-1">
                            {errors.escaloes[index].limiteInferior?.message}
                          </p>
                        )}
                      </div>
                      <div>
                        {/* type="text" inputMode="decimal" evita reset para 0 ao perder foco */}
                        <Input
                          type="text"
                          inputMode="decimal"
                          aria-label={rotulo(n, p, 'limite superior')}
                          placeholder="—"
                          {...register(`escaloes.${index}.limiteSuperior`)}
                        />
                        {errors.escaloes?.[index]?.limiteSuperior && (
                          <p className="text-xs text-destructive mt-1">
                            {errors.escaloes[index].limiteSuperior?.message}
                          </p>
                        )}
                      </div>
                      <div>
                        <Input
                          type="number"
                          min={0}
                          max={100}
                          step={0.001}
                          aria-label={rotulo(n, p, 'taxa')}
                          {...register(`escaloes.${index}.taxaPct`, { valueAsNumber: true })}
                        />
                        {errors.escaloes?.[index]?.taxaPct && (
                          <p className="text-xs text-destructive mt-1">
                            {errors.escaloes[index].taxaPct?.message}
                          </p>
                        )}
                      </div>
                      <div>
                        <Input
                          type="number"
                          min={0}
                          step={0.01}
                          aria-label={rotulo(n, p, 'parcela a abater')}
                          {...register(`escaloes.${index}.parcelaAbater`, { valueAsNumber: true })}
                        />
                        {errors.escaloes?.[index]?.parcelaAbater && (
                          <p className="text-xs text-destructive mt-1">
                            {errors.escaloes[index].parcelaAbater?.message}
                          </p>
                        )}
                      </div>
                      <div className="pt-1">
                        {indices.length > 1 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive hover:text-destructive"
                            onClick={() => remove(index)}
                            aria-label={
                              n === 0
                                ? `Remover escalão ${p}`
                                : `Remover escalão ${p} da tabela de ${nDep(n)}`
                            }
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}

                {n === 0 && typeof errors.escaloes?.message === 'string' && (
                  <p className="text-sm text-destructive">{errors.escaloes.message}</p>
                )}

                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => adicionarEscalao(n)}
                    aria-label={
                      n === 0 ? 'Adicionar escalão' : `Adicionar escalão à tabela de ${nDep(n)}`
                    }
                  >
                    <Plus className="h-4 w-4 mr-2" />
                    Adicionar escalão
                  </Button>
                  {n > 0 && n === colunas[colunas.length - 1] && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      onClick={() => remove(indices)}
                    >
                      <Trash2 className="h-4 w-4 mr-2" />
                      Remover tabela de {nDep(n)}
                    </Button>
                  )}
                </div>
              </div>
            </FormSection>
          );
        })}

        <div className="flex flex-col gap-1">
          <Button type="button" variant="outline" className="self-start" onClick={adicionarColuna}>
            <Plus className="h-4 w-4 mr-2" />
            Adicionar tabela para {nDep(proximaColuna)}
          </Button>
          <p className="text-xs text-muted-foreground">
            Começa como cópia da tabela geral. Só carregue tabelas por dependentes validadas no
            Boletim da República e indique o diploma em Descrição.
          </p>
        </div>
      </FormPage>
    </form>
  );
}
