'use client';

import { useEffect, useState } from 'react';
import { useFormContext, useFormState, useWatch, type Control, type FieldValues } from 'react-hook-form';

// Genérico: o react-hook-form 7.93 deixou de aceitar um `Control<X, …>` concreto onde se pede `Control<any, any, any>`.
interface UnsavedChangesGuardProps<T extends FieldValues = FieldValues, C = any, R = any> {
  isDirty: boolean;
  message?: string;
  /**
   * O `control` do react-hook-form, para quem renderiza o guarda FORA de `<Form>`. Dentro de
   * `<Form>` lê-se do contexto. Com um dos dois o guarda desarma-se sozinho na submissão (#977).
   */
  control?: Control<T, C, R>;
}

/**
 * Decide se o `beforeunload` fica armado. Durante uma submissão válida, e depois dela até o
 * utilizador voltar a editar, NÃO: o `router.push` que se segue a gravar passa a carregamento
 * completo quando o pedido RSC falha, e o browser perguntaria «sair da página?» por um registo
 * já gravado — a navegação ficava cancelada (#973, #977).
 */
export function guardaArmada(s: {
  isDirty: boolean;
  isSubmitting: boolean;
  isSubmitSuccessful: boolean;
  editadoDepois: boolean;
}): boolean {
  if (!s.isDirty || s.isSubmitting) return false;
  return !s.isSubmitSuccessful || s.editadoDepois;
}

/**
 * Pede confirmação ao fechar/recarregar a aba (`beforeunload`) quando há alterações por guardar.
 * Não intercepta a navegação suave do App Router.
 *
 * Com react-hook-form (dentro de `<Form>` ou com `control`) desarma-se sozinho durante e depois de
 * uma submissão válida — os chamadores não precisam de `isDirty && !isPending`.
 */
export function UnsavedChangesGuard<T extends FieldValues, C, R>({
  control,
  ...props
}: UnsavedChangesGuardProps<T, C, R>) {
  const contexto = useFormContext();
  if (control) return <GuardaDoFormulario control={control} {...props} />;
  if (contexto?.control) return <GuardaDoFormulario control={contexto.control} {...props} />;
  return <Guarda {...props} />;
}

function GuardaDoFormulario<T extends FieldValues, C, R>({
  control,
  isDirty,
  message,
}: UnsavedChangesGuardProps<T, C, R> & { control: Control<T, C, R> }) {
  const { isSubmitting, isSubmitSuccessful, submitCount } = useFormState({ control });
  const valores = JSON.stringify(useWatch({ control }));
  // Valores à data da última submissão (ajuste de estado durante o render, não useEffect).
  const [submissao, setSubmissao] = useState({ submitCount, valores });
  if (submissao.submitCount !== submitCount) setSubmissao({ submitCount, valores });

  const armada = guardaArmada({
    isDirty,
    isSubmitting,
    isSubmitSuccessful,
    editadoDepois: valores !== submissao.valores,
  });
  return <Guarda isDirty={armada} message={message} />;
}

function Guarda({
  isDirty,
  message = 'Tem alterações não guardadas. Tem a certeza que pretende sair?',
}: Omit<UnsavedChangesGuardProps, 'control'>) {
  useEffect(() => {
    if (!isDirty) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = message;
      return message;
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty, message]);

  return null;
}
