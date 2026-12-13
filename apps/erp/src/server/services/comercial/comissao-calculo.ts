/**
 * Cálculo de comissão — núcleo puro, sem BD nem relógio (#742).
 *
 * Extraído tal e qual de `ComissaoService.calcularComissao`, que o chama depois de
 * ler as regras e a meta mensal. Os testes importam esta função, não uma cópia.
 *
 * Regras (por ordem de `regras`, que o chamador entrega já ordenadas por prioridade):
 *  - Base: 5 %, ou o `percentualBase` da primeira regra FIXA do vendedor; sem ela, a da primeira
 *    FIXA global (`vendedorId` null, «todos os vendedores») — #815.
 *  - Regras fora de [valorMinimo, valorMaximo] são ignoradas.
 *  - ESCALONADA: substitui o percentual quando valor ≥ valorMinimo.
 *  - POR_META: soma `percentualBonus` quando a meta mensal ≥ metaPercentual (omissão 100).
 *  - POR_CATEGORIA (#869): o seu percentual aplica-se à SOMA dos itens da categoria; o resto da
 *    venda segue a regra geral (base/escalão/período + bónus de meta). O resto é a parte da venda
 *    que cabe aos itens fora das categorias: `valor × Σ itens fora / Σ itens` — os itens vêm sem IVA
 *    e o valor da venda com ele. Duas regras da mesma categoria: ganha a última por prioridade.
 *    Com categoria aplicada, `percentualFinal` é o efectivo (comissão / valor × 100).
 *  - POR_PERIODO: substitui o percentual se `hoje` (dia civil de Maputo) está no intervalo.
 *
 * Sem `server-only`: só depende do Decimal e de `diaCivilMaputo` (client-safe).
 */
import { Prisma } from '@prisma/client';
import type { Comissao, RegraComissao } from '@prisma/client';
import { diaCivilMaputo } from '@/lib/periodo-fiscal';

/** Campos da regra que o cálculo lê — um `RegraComissao` da BD serve tal como vem. */
export type RegraParaCalculoComissao = Pick<
  RegraComissao,
  | 'nome'
  | 'tipo'
  | 'vendedorId'
  | 'categoriaId'
  | 'percentualBase'
  | 'percentualBonus'
  | 'valorMinimo'
  | 'valorMaximo'
  | 'metaPercentual'
  | 'dataInicio'
  | 'dataFim'
>;

export interface ResultadoCalculoComissao {
  percentualFinal: Prisma.Decimal;
  valorComissao: Prisma.Decimal;
  regrasAplicadas: string[];
  detalhes: string[];
}

function dec(v: Prisma.Decimal | null | undefined): string {
  return v?.toString() ?? '0';
}

/** `true` se alguma regra pode precisar da meta mensal (o serviço só a lê nesse caso). */
export function precisaMetaMensal(regras: readonly RegraParaCalculoComissao[]): boolean {
  return regras.some((r) => r.tipo === 'POR_META' && r.percentualBonus);
}

/**
 * @param vendedorId         vendedor da venda (escolhe a regra FIXA base).
 * @param valorVenda         valor da venda.
 * @param regras             regras activas do vendedor ou globais, por prioridade ascendente.
 * @param itens              itens da venda por categoria (só POR_CATEGORIA os lê).
 * @param metaMensalAtingida percentagem da meta mensal atingida (só POR_META a lê).
 * @param hoje               dia civil de Maputo `aaaa-mm-dd` (só POR_PERIODO o lê).
 */
export function calcularComissaoPura(
  vendedorId: string,
  valorVenda: Prisma.Decimal | string | number,
  regras: readonly RegraParaCalculoComissao[],
  itens: ReadonlyArray<{ categoriaId: string; valor: Prisma.Decimal | string | number }> | undefined,
  metaMensalAtingida: number,
  hoje: string,
): ResultadoCalculoComissao {
  const valor = new Prisma.Decimal(valorVenda);

  let percentualFinal = new Prisma.Decimal(5); // padrão 5%
  let valorComissao = new Prisma.Decimal(0);
  const regrasAplicadas: string[] = [];
  const detalhes: string[] = [];

  // Percentual base: a FIXA do vendedor ganha à global; a global vale para todos (#815).
  const regraBase =
    regras.find((r) => r.tipo === 'FIXA' && r.vendedorId === vendedorId) ??
    regras.find((r) => r.tipo === 'FIXA' && r.vendedorId === null);
  if (regraBase) {
    percentualFinal = new Prisma.Decimal(dec(regraBase.percentualBase));
    regrasAplicadas.push(regraBase.nome);
    detalhes.push(`Base: ${percentualFinal.toFixed(2)}%`);
  }

  valorComissao = valor.mul(percentualFinal).div(100);
  if (regrasAplicadas.length === 0) {
    regrasAplicadas.push('Comissão Base Padrão');
    detalhes.push(`Padrão: ${percentualFinal.toFixed(2)}%`);
  }

  // #869: as POR_CATEGORIA não mexem no percentual geral; aplicam-se no fim, por categoria.
  const porCategoria = new Map<string, RegraParaCalculoComissao>();

  for (const regra of regras) {
    const valorMinimo = regra.valorMinimo ? new Prisma.Decimal(dec(regra.valorMinimo)) : null;
    const valorMaximo = regra.valorMaximo ? new Prisma.Decimal(dec(regra.valorMaximo)) : null;
    const percentualBase = new Prisma.Decimal(dec(regra.percentualBase));
    const percentualBonus = regra.percentualBonus
      ? new Prisma.Decimal(dec(regra.percentualBonus))
      : null;

    if (valorMinimo && valor.lessThan(valorMinimo)) continue;
    if (valorMaximo && valor.greaterThan(valorMaximo)) continue;

    switch (regra.tipo) {
      case 'ESCALONADA':
        if (valorMinimo && valor.greaterThanOrEqualTo(valorMinimo)) {
          percentualFinal = percentualBase;
          valorComissao = valor.mul(percentualFinal).div(100);
          regrasAplicadas.push(regra.nome);
          detalhes.push(
            `${regra.nome}: ${percentualFinal.toFixed(2)}% (venda ≥ MT ${valorMinimo.toFixed(2)})`,
          );
        }
        break;

      case 'POR_META':
        if (percentualBonus) {
          // Verificar meta mensal do vendedor
          const metaAtingida = metaMensalAtingida;
          const metaMinima = regra.metaPercentual ? new Prisma.Decimal(dec(regra.metaPercentual)) : new Prisma.Decimal(100);
          if (new Prisma.Decimal(metaAtingida).greaterThanOrEqualTo(metaMinima)) {
            const bonus = valor.mul(percentualBonus).div(100);
            valorComissao = valorComissao.plus(bonus);
            percentualFinal = percentualFinal.plus(percentualBonus);
            regrasAplicadas.push(regra.nome);
            detalhes.push(
              `${regra.nome}: +${percentualBonus.toFixed(2)}% (meta ${metaAtingida.toFixed(0)}% ≥ ${metaMinima.toFixed(0)}%)`,
            );
          }
        }
        break;

      case 'POR_CATEGORIA':
        if (regra.categoriaId && itens?.some((i) => i.categoriaId === regra.categoriaId)) {
          porCategoria.set(regra.categoriaId, regra);
        }
        break;

      case 'POR_PERIODO':
        if (
          regra.dataInicio && regra.dataFim &&
          hoje >= diaCivilMaputo(regra.dataInicio) && hoje <= diaCivilMaputo(regra.dataFim)
        ) {
          percentualFinal = percentualBase;
          valorComissao = valor.mul(percentualFinal).div(100);
          regrasAplicadas.push(regra.nome);
          detalhes.push(`${regra.nome}: ${percentualFinal.toFixed(2)}% (período especial)`);
        }
        break;
    }
  }

  if (porCategoria.size > 0 && itens) {
    const somar = (f: (categoriaId: string) => boolean) =>
      itens.reduce((t, i) => (f(i.categoriaId) ? t.plus(i.valor) : t), new Prisma.Decimal(0));
    const totalItens = somar(() => true);
    const baseGeral = totalItens.isZero()
      ? new Prisma.Decimal(0)
      : valor.mul(somar((c) => !porCategoria.has(c))).div(totalItens);
    valorComissao = baseGeral.mul(percentualFinal).div(100);
    detalhes.push(`Resto da venda: ${percentualFinal.toFixed(2)}% sobre MT ${baseGeral.toFixed(2)}`);
    for (const [categoriaId, regra] of porCategoria) {
      const base = somar((c) => c === categoriaId);
      const pct = new Prisma.Decimal(dec(regra.percentualBase));
      valorComissao = valorComissao.plus(base.mul(pct).div(100));
      regrasAplicadas.push(regra.nome);
      detalhes.push(`${regra.nome}: ${pct.toFixed(2)}% sobre MT ${base.toFixed(2)} da categoria`);
    }
    if (!valor.isZero()) percentualFinal = valorComissao.mul(100).div(valor).toDecimalPlaces(6);
  }

  return { percentualFinal, valorComissao, regrasAplicadas, detalhes };
}

/**
 * Acerto em falta numa comissão (#751), pelo valor ACUMULADO que a venda já perdeu: o devido é
 * `valor × (total − creditado) / total`, a 2 casas, e o acerto é o devido menos o que já está
 * registado. Por ser sobre o acumulado, várias devoluções parciais fecham ao cêntimo e a soma dos
 * acertos nunca excede a comissão. Positivo quando um crédito é desfeito; `null` se não falta nada.
 *
 * @param original  a comissão da venda.
 * @param acertos   os acertos não cancelados dela.
 * @param total     total da venda (ou do seu documento).
 * @param creditado quanto desse total já foi devolvido ou creditado.
 */
export function calcularAcertoPuro(
  original: Pick<Comissao, 'valorBase' | 'valorComissao'>,
  acertos: ReadonlyArray<Pick<Comissao, 'valorBase' | 'valorComissao'>>,
  total: Prisma.Decimal,
  creditado: Prisma.Decimal,
): { valorBase: Prisma.Decimal; valorComissao: Prisma.Decimal } | null {
  if (total.lte(0)) return null;
  const resta = Prisma.Decimal.max(total.minus(creditado), 0);
  const emFalta = (campo: 'valorBase' | 'valorComissao') =>
    acertos.reduce(
      (falta, a) => falta.minus(a[campo]),
      original[campo].mul(resta).div(total).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).minus(original[campo]),
    );
  const acerto = { valorBase: emFalta('valorBase'), valorComissao: emFalta('valorComissao') };
  return acerto.valorBase.isZero() && acerto.valorComissao.isZero() ? null : acerto;
}
