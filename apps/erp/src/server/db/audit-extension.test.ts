import { describe, it, expect } from 'vitest';
import { AUDIT_MODELS } from './audit-extension';

describe('audit-extension constants', () => {
  it('AUDIT_MODELS inclui User e Role', () => {
    expect(AUDIT_MODELS.has('User')).toBe(true);
    expect(AUDIT_MODELS.has('Role')).toBe(true);
    expect(AUDIT_MODELS.has('Permission')).toBe(true);
  });
});

describe('audit-extension — lançamentos (#137, D5)', () => {
  it('AUDIT_MODELS inclui Lancamento e PartidaLancamento', () => {
    // Editar e anular um rascunho escrevem pelo cliente estendido, com escritas
    // singulares: sem estes dois modelos no conjunto, nada disso fica no trilho.
    expect(AUDIT_MODELS.has('Lancamento')).toBe(true);
    expect(AUDIT_MODELS.has('PartidaLancamento')).toBe(true);
  });
});

describe('audit-extension — encerramento do exercício (ADR-0035, #138)', () => {
  it.each(['ExercicioContabil', 'EncerramentoExercicio', 'ReaberturaExercicio'])(
    '%s está em AUDIT_MODELS',
    (modelo) => {
      expect(AUDIT_MODELS.has(modelo)).toBe(true);
    },
  );
});
