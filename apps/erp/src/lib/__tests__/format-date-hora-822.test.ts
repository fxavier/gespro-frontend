/**
 * Oráculo do #822 (item 7) — `formatarHora` formata a hora no fuso FIXO de Africa/Maputo (UTC+2),
 * qualquer que seja o fuso do processo. Substitui os `toLocaleTimeString` directos das páginas de
 * assiduidade, que davam horas diferentes no servidor (UTC) e no browser (falha de hidratação).
 *
 * Escrito pelo verificador do #822; um agente de implementação que o altere é BLOCKER.
 */
import { describe, it, expect } from 'vitest';
import { formatarHora } from '../format-date';

describe('formatarHora (#822) — hora de Maputo, HH:MM', () => {
  it('13:05 UTC → «15:05» em Maputo', () => {
    expect(formatarHora(new Date('2026-03-01T13:05:00Z'))).toBe('15:05');
  });

  it('aceita string ISO como os outros formatadores', () => {
    expect(formatarHora('2026-03-01T13:05:00Z')).toBe('15:05');
  });

  it('a meia-noite de Maputo é «00:00», não «24:00» (e passa para o dia seguinte em UTC 22:00)', () => {
    expect(formatarHora(new Date('2026-02-28T22:00:00Z'))).toBe('00:00');
  });

  it('as horas da tarde saem em 24 h (sem AM/PM)', () => {
    expect(formatarHora(new Date('2026-07-24T21:59:00Z'))).toBe('23:59');
  });

  it('valor ausente ou inválido → «—»', () => {
    expect(formatarHora(null)).toBe('—');
    expect(formatarHora(undefined)).toBe('—');
    expect(formatarHora('não é data')).toBe('—');
  });
});
