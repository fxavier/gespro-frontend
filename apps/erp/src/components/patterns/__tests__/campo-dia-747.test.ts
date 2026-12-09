/**
 * #747 — `CampoDia`: o que se escreve manda sobre a data por omissão; o que muda por fora aparece.
 *
 * O repositório não tem DOM de testes: o componente corre como função, sobre um `useState` mínimo
 * (posições por ordem de chamada, repete o render se o estado mudar a meio). O formulário dobrado
 * faz o que o `Controller` do react-hook-form faz: com o estado `undefined`, devolve a omissão
 * como `value`. O mesmo no browser, com o formulário real: `e2e/72-datas-teclado-747.spec.ts`.
 */
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

const ganchos = vi.hoisted(() => ({ estado: [] as unknown[], i: 0, mudou: false }));

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (inicial: unknown) => {
    const i = ganchos.i++;
    if (!(i in ganchos.estado)) ganchos.estado[i] = inicial;
    const definir = (v: unknown) => {
      if (!Object.is(v, ganchos.estado[i])) ganchos.mudou = true;
      ganchos.estado[i] = v;
    };
    return [ganchos.estado[i], definir];
  },
}));

import { CampoDia } from '../campo-dia';
import { dataParaDiaIso, diaIsoParaData } from '@/lib/format-date';

type PropsInput = { value: string; onChange: (e: { target: { value: string } }) => void };

function montar(omissao?: string) {
  ganchos.estado = [];
  let valor = omissao ? diaIsoParaData(omissao) : undefined;
  const render = (): PropsInput => {
    for (let voltas = 0; voltas < 10; voltas++) {
      ganchos.i = 0;
      ganchos.mudou = false;
      const el = CampoDia({
        value: valor ?? (omissao ? diaIsoParaData(omissao) : undefined),
        onChange: (v) => (valor = v),
      }) as ReactElement<PropsInput>;
      if (!ganchos.mudou) return el.props;
    }
    throw new Error('o CampoDia não estabiliza');
  };
  render(); // monta com a omissão, como no formulário
  return {
    mostrado: () => render().value,
    /** O que o formulário grava. */
    gravado: () => dataParaDiaIso(valor),
    /** O browser dá este `value` ao input ('' a meio de uma data incompleta). */
    escrever: (texto: string) => {
      render().onChange({ target: { value: texto } });
      return render().value;
    },
    setValue: (dia: string) => void (valor = diaIsoParaData(dia)),
  };
}

describe('CampoDia (#747)', () => {
  it('limpar uma data alterada deixa o campo vazio e o estado sem data', () => {
    const c = montar('2027-01-08');
    expect(c.mostrado()).toBe('2027-01-08');
    expect(c.escrever('2027-02-15')).toBe('2027-02-15');
    expect(c.escrever('')).toBe('');
    expect(c.gravado()).toBe('');
  });

  it('31/03/2027 tecla a tecla: o «0» do mês esvazia o input e a omissão não volta', () => {
    const c = montar('2027-01-08');
    for (const passo of ['2027-01-03', '2027-01-31', '', '2027-03-31', '0002-03-31', '0020-03-31', '0202-03-31', '2027-03-31']) {
      expect(c.escrever(passo)).toBe(passo);
    }
    expect(c.gravado()).toBe('2027-03-31');
  });

  it('limpar e voltar a escrever a própria omissão grava-a', () => {
    const c = montar('2027-01-08');
    c.escrever('2027-02-15');
    c.escrever('');
    expect(c.escrever('2027-01-08')).toBe('2027-01-08');
    expect(c.gravado()).toBe('2027-01-08');
  });

  it('setValue por fora para outro dia actualiza o campo, cheio ou vazio', () => {
    const c = montar('2027-01-08');
    c.setValue('2027-05-20');
    expect(c.mostrado()).toBe('2027-05-20');
    c.escrever('');
    expect(c.mostrado()).toBe('');
    c.setValue('2027-06-21');
    expect(c.mostrado()).toBe('2027-06-21');
  });

  it('setValue de volta à omissão aparece quando o campo tem outra data', () => {
    const c = montar('2027-01-08');
    c.escrever('2027-02-15');
    c.setValue('2027-01-08');
    expect(c.mostrado()).toBe('2027-01-08');
  });

  it('sem omissão: escreve-se, limpa-se e o setValue aparece', () => {
    const c = montar();
    expect(c.mostrado()).toBe('');
    expect(c.escrever('2027-03-31')).toBe('2027-03-31');
    expect(c.escrever('')).toBe('');
    c.setValue('2027-04-01');
    expect(c.mostrado()).toBe('2027-04-01');
  });
});
