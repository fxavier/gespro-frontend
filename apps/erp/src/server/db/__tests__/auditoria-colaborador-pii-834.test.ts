/**
 * Oráculo #834 (ADR-0056) — o trilho de auditoria do `Colaborador` deixa de guardar dados pessoais
 * em claro.
 *
 * Escrito pelo verificador, não pelo autor da implementação (doutrina
 * docs/agentic/00-doutrina-loop-e-grafo.md); um agente de implementação que o altere é BLOCKER.
 * NUNCA `vitest -u`.
 *
 * Contrato: `redigirParaAuditoria(entidade, valor)` — ponto único de redacção, usado pela
 * `audit-extension` e pelo `registarAuditoriaEmTx` — quando `entidade === 'Colaborador'`, troca por
 * '[REDACTED]' as chaves de topo nome, dataNascimento, naturalidadeDistrito, email, telefone,
 * telefoneAlternativo, endereço (rua, número, bairro, cidade, província, código postal), contacto de
 * emergência (nome, parentesco, telefone), fotoUrl e observacoes — além do que já se redigia (bi,
 * nuit, niss, bancoNib, bancoTitular, salário e subsídios). Ficam legíveis: id, codigo, status,
 * dataAdmissao, dataDemissao, cargoId, departamentoId, tenantId. Nas OUTRAS entidades (Cliente,
 * Fornecedor, Tenant…) `nome`, `email` e `telefone` são dados de negócio e ficam em claro.
 */
import { describe, expect, it } from 'vitest';
import { redigirParaAuditoria } from '../auditoria-em-tx';

const R = '[REDACTED]';

const PESSOAIS_834 = [
  'nome',
  'dataNascimento',
  'naturalidadeDistrito',
  'email',
  'telefone',
  'telefoneAlternativo',
  'enderecoRua',
  'enderecoNumero',
  'enderecoBairro',
  'enderecoCidade',
  'enderecoProvincia',
  'enderecoCodigoPostal',
  'emergenciaNome',
  'emergenciaParentesco',
  'emergenciaTelefone',
  'fotoUrl',
  'observacoes',
] as const;

const JA_REDIGIDOS = [
  'bi',
  'nuit',
  'niss',
  'bancoNib',
  'bancoTitular',
  'salarioBase',
  'subsidioAlimentacao',
  'subsidioTransporte',
  'subsidioHabitacao',
  'subsidiosOutros',
] as const;

const LEGIVEIS: Record<string, string> = {
  id: 'col-834',
  codigo: 'COL-834',
  status: 'ACTIVO',
  dataAdmissao: '2020-01-01T00:00:00.000Z',
  dataDemissao: '2024-06-30T00:00:00.000Z',
  cargoId: 'cargo-834',
  departamentoId: 'dep-834',
  tenantId: 'tenant-834',
};

const NASCIMENTO = new Date(Date.UTC(1990, 4, 17));

function colaborador(): Record<string, unknown> {
  return {
    ...LEGIVEIS,
    nome: 'Amélia Fátima Cossa',
    dataNascimento: NASCIMENTO,
    naturalidadeDistrito: 'KaMpfumo',
    email: 'amelia.cossa@exemplo.mz',
    telefone: '841234567',
    telefoneAlternativo: '871234567',
    enderecoRua: 'Avenida Julius Nyerere',
    enderecoNumero: '1234',
    enderecoBairro: 'Sommerschield',
    enderecoCidade: 'Maputo',
    enderecoProvincia: 'Maputo Cidade',
    enderecoCodigoPostal: '1100',
    emergenciaNome: 'Joaquim Cossa',
    emergenciaParentesco: 'Irmão',
    emergenciaTelefone: '829876543',
    fotoUrl: 'tenant/tenant-834/colaborador/col-834/foto.jpg',
    observacoes: 'Baixa médica prolongada em 2024',
    bi: '110100123456A',
    nuit: '123456789',
    niss: '987654321',
    bancoNib: '000800000123456789012',
    bancoTitular: 'Amélia Fátima Cossa',
    salarioBase: '45000.00',
    subsidioAlimentacao: '3000.00',
    subsidioTransporte: '1500.00',
    subsidioHabitacao: '2500.00',
    subsidiosOutros: '500.00',
  };
}

const VALORES_EM_CLARO = [
  'Amélia',
  'Cossa',
  'KaMpfumo',
  'amelia.cossa@exemplo.mz',
  '841234567',
  '871234567',
  'Julius Nyerere',
  'Sommerschield',
  'Maputo',
  'Joaquim',
  'Irmão',
  '829876543',
  'foto.jpg',
  'Baixa médica',
  '110100123456A',
  '123456789',
  '987654321',
  '000800000123456789012',
  '45000',
];

describe('#834 — Colaborador: dados pessoais redigidos no trilho', () => {
  it.each(PESSOAIS_834)('%s → [REDACTED]', (chave) => {
    const out = redigirParaAuditoria('Colaborador', colaborador()) as Record<string, unknown>;
    expect(out[chave], chave).toBe(R);
  });

  it.each(JA_REDIGIDOS)('%s continua [REDACTED] (#708)', (chave) => {
    const out = redigirParaAuditoria('Colaborador', colaborador()) as Record<string, unknown>;
    expect(out[chave], chave).toBe(R);
  });

  it.each(Object.entries(LEGIVEIS))('%s continua legível', (chave, valor) => {
    const out = redigirParaAuditoria('Colaborador', colaborador()) as Record<string, unknown>;
    expect(out[chave], chave).toBe(valor);
  });

  it('nenhum valor pessoal aparece em claro no JSON gravado', () => {
    const json = JSON.stringify(redigirParaAuditoria('Colaborador', colaborador()));
    for (const v of VALORES_EM_CLARO) expect(json, `«${v}» em claro`).not.toContain(v);
  });

  it('a dataNascimento (Date, normalizada para ISO antes da redacção) não aparece em ISO nem em ano', () => {
    const json = JSON.stringify(redigirParaAuditoria('Colaborador', colaborador()));
    expect(json).not.toContain(NASCIMENTO.toISOString());
    expect(json).not.toContain('1990-05-17');
  });

  it('um `after` parcial (só as chaves alteradas) também é redigido', () => {
    const out = redigirParaAuditoria('Colaborador', {
      email: 'novo@exemplo.mz',
      telefone: '840000000',
      status: 'INACTIVO',
    }) as Record<string, unknown>;
    expect(out).toEqual({ email: R, telefone: R, status: 'INACTIVO' });
  });

  it('chaves ausentes não são inventadas', () => {
    const out = redigirParaAuditoria('Colaborador', { id: 'col-834', codigo: 'COL-834' });
    expect(out).toEqual({ id: 'col-834', codigo: 'COL-834' });
  });

  it('null e undefined passam como estão', () => {
    expect(redigirParaAuditoria('Colaborador', null)).toBeNull();
    expect(redigirParaAuditoria('Colaborador', undefined)).toBeUndefined();
  });
});

describe('#834 — nas outras entidades nome, email e telefone são dados de negócio', () => {
  it.each(['Cliente', 'Fornecedor', 'Tenant'])('%s: nome, email e telefone em claro', (entidade) => {
    const out = redigirParaAuditoria(entidade, {
      id: 'x-834',
      nome: 'Mercearia Boa Esperança, Lda',
      email: 'geral@boaesperanca.co.mz',
      telefone: '21300400',
    }) as Record<string, unknown>;
    expect(out).toEqual({
      id: 'x-834',
      nome: 'Mercearia Boa Esperança, Lda',
      email: 'geral@boaesperanca.co.mz',
      telefone: '21300400',
    });
  });
});
