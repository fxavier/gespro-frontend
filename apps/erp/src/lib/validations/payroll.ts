import { z } from 'zod';
import { dataDocumento, idEntidade, erroDeTipo, duasCasas } from './common';
import { FormaPagamentoEnum, exigirContaBancariaForaDoNumerario } from './faturacao';

// ─────────────────────────────────────────────────────────────────────────────
// Payroll (Spec 06) — schemas partilhados cliente/servidor
// ─────────────────────────────────────────────────────────────────────────────

export const StatusPayrollEnum = z.enum(['PENDENTE', 'PROCESSADO', 'PAGO', 'CANCELADO']);
export const TipoLinhaPayrollEnum = z.enum(['PROVENTO', 'DESCONTO']);
export const NaturezaLinhaPayrollEnum = z.enum([
  'BASE', 'SUBSIDIO', 'HORAS_EXTRAS', 'COMISSAO', 'BONUS',
  'INSS', 'IRPS', 'FALTA', 'ADIANTAMENTO', 'PENHORA', 'OUTRO',
]);

/** Valor monetário de formulário (2 casas decimais). */
const valorMonetario = z
  .number(erroDeTipo('Valor obrigatório'))
  .superRefine(duasCasas('Máximo 2 casas decimais'));

// ---------------------------------------------------------------------------
// Processamento da folha mensal (lote)
// ---------------------------------------------------------------------------

export const ProcessarFolhaSchema = z.object({
  mes: z.coerce.number().int().min(1, 'Mês inválido').max(12, 'Mês inválido'),
  ano: z.coerce.number().int().min(2020, 'Ano inválido').max(2100, 'Ano inválido'),
});
export type ProcessarFolhaInput = z.infer<typeof ProcessarFolhaSchema>;

export const MarcarProcessadaSchema = z.object({
  folhaId: idEntidade('ID de folha inválido'),
});
export type MarcarProcessadaInput = z.infer<typeof MarcarProcessadaSchema>;

/**
 * Pagamento da folha (#96) — meio, conta e data, como no pagamento de factura. A sessão
 * de caixa nunca vem do cliente: resolve-se pelo meio (numerário → sessão aberta do utilizador).
 */
export const MarcarPagaSchema = z
  .object({
    folhaId: idEntidade('ID de folha inválido'),
    formaPagamento: FormaPagamentoEnum,
    contaBancariaId: idEntidade().optional(),
    dataPagamento: dataDocumento('Data do pagamento'),
  })
  .superRefine(exigirContaBancariaForaDoNumerario);
export type MarcarPagaInput = z.infer<typeof MarcarPagaSchema>;

export const CancelarFolhaSchema = z.object({
  folhaId: idEntidade('ID de folha inválido'),
  motivo: z.string().min(1, 'Motivo obrigatório').max(500),
});
export type CancelarFolhaInput = z.infer<typeof CancelarFolhaSchema>;

export const RecalcularPayrollSchema = z.object({
  payrollId: idEntidade('ID de payroll inválido'),
});
export type RecalcularPayrollInput = z.infer<typeof RecalcularPayrollSchema>;

// Ajuste manual de linha (extensão: adiantamentos, penhoras, bónus, benefícios
// do spec 08). Só permitido com o payroll PENDENTE; força recálculo estatutário.
export const AjusteLinhaSchema = z.object({
  payrollId: idEntidade('ID de payroll inválido'),
  tipo: TipoLinhaPayrollEnum,
  natureza: z.enum(['BONUS', 'ADIANTAMENTO', 'PENHORA', 'OUTRO']),
  descricao: z.string().min(1, 'Descrição obrigatória').max(255),
  valor: valorMonetario.positive('Valor deve ser positivo'),
});
export type AjusteLinhaInput = z.infer<typeof AjusteLinhaSchema>;

// ---------------------------------------------------------------------------
// Filtros
// ---------------------------------------------------------------------------

export const FilterPayrollSchema = z.object({
  status: StatusPayrollEnum.optional(),
  colaboradorId: idEntidade().optional(),
  mes: z.coerce.number().int().min(1).max(12).optional(),
  ano: z.coerce.number().int().min(2020).max(2100).optional(),
  folhaId: idEntidade().optional(),
  cursor: idEntidade().optional(),
  take: z.coerce.number().int().min(1).max(100).default(25),
});
export type FilterPayrollInput = z.infer<typeof FilterPayrollSchema>;

export const FilterFolhaSchema = z.object({
  status: StatusPayrollEnum.optional(),
  ano: z.coerce.number().int().min(2020).max(2100).optional(),
  cursor: idEntidade().optional(),
  take: z.coerce.number().int().min(1).max(100).default(25),
});
export type FilterFolhaInput = z.infer<typeof FilterFolhaSchema>;

// ---------------------------------------------------------------------------
// Tabelas paramétricas (admin) — versionadas por vigência
// ---------------------------------------------------------------------------

/** Taxa em fracção (0.03 = 3%), máx. 6 casas decimais. */
const taxaFraccao = z
  .number()
  .min(0, 'Taxa não pode ser negativa')
  .max(1, 'Taxa em fracção (ex.: 0.03 para 3%)');

export const TabelaINSSSchema = z.object({
  vigenciaInicio: z.coerce.date(),
  taxaTrabalhador: taxaFraccao,
  taxaEntidade: taxaFraccao,
  tetoIncidencia: valorMonetario.positive().optional(),
  descricao: z.string().max(255).optional(),
});
export type TabelaINSSInput = z.infer<typeof TabelaINSSSchema>;

export const EscalaoIRPSSchema = z.object({
  ordem: z.number().int().min(1),
  limiteInferior: valorMonetario.nonnegative(),
  limiteSuperior: valorMonetario.positive().nullable(),
  taxa: taxaFraccao,
  parcelaAbater: valorMonetario.nonnegative(),
  numeroDependentes: z.number().int().min(0).default(0),
});

/** Agrupa os escalões por coluna (`numeroDependentes`), cada uma ordenada por `ordem`. */
export function colunasIRPS<E extends { ordem: number; numeroDependentes: number }>(escaloes: E[]): Map<number, E[]> {
  const colunas = new Map<number, E[]>();
  for (const e of escaloes) colunas.set(e.numeroDependentes, [...(colunas.get(e.numeroDependentes) ?? []), e]);
  for (const linhas of colunas.values()) linhas.sort((a, b) => a.ordem - b.ordem);
  return new Map([...colunas.entries()].sort(([a], [b]) => a - b));
}

/**
 * #710 — cada coluna de dependentes é uma tabela própria (escalões 1..n
 * contíguos); a coluna 0 (tabela geral) é obrigatória — é a que se aplica a
 * quem não tem dependentes; e, havendo colunas por dependentes, a fonte legal
 * fica registada na `descricao`.
 */
export const CriarEscaloesIRPSSchema = z
  .object({
    vigenciaInicio: z.coerce.date(),
    descricao: z.string().max(255).optional(),
    escaloes: z.array(EscalaoIRPSSchema).min(1, 'Pelo menos um escalão'),
  })
  .superRefine((v, ctx) => {
    const colunas = colunasIRPS(v.escaloes);
    const contiguas = [...colunas.values()].every((ordenados) =>
      ordenados.every((e, i) => {
        if (i > 0 && ordenados[i - 1].ordem === e.ordem) return false;
        if (i === ordenados.length - 1) return e.limiteSuperior === null || e.limiteSuperior > e.limiteInferior;
        return e.limiteSuperior !== null && e.limiteSuperior > e.limiteInferior;
      }),
    );
    if (!contiguas) {
      ctx.addIssue({ code: 'custom', message: 'Escalões inválidos: limites não contíguos ou limite superior em falta' });
    }
    if (!colunas.has(0)) {
      ctx.addIssue({ code: 'custom', message: 'Falta a tabela geral (0 dependentes)', path: ['escaloes'] });
    }
    if ([...colunas.keys()].some((n) => n > 0) && !v.descricao?.trim()) {
      ctx.addIssue({
        code: 'custom',
        message: 'Indique a fonte legal (diploma do Boletim da República) das tabelas por dependentes',
        path: ['descricao'],
      });
    }
  });
export type CriarEscaloesIRPSInput = z.infer<typeof CriarEscaloesIRPSSchema>;
