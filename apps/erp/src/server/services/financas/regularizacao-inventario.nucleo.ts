/**
 * Núcleo puro da regularização de inventário — sistema periódico (ADR-0042 §1–§3 e adenda de
 * 2026-12-06, #764). Sem I/O: o serviço lê o razão e o stock e passa os números para aqui.
 *
 *   CMV = Ei + Compras − Ef
 *
 * O lançamento leva 211 a zero (as compras passam a 223) e deixa 223 com o Ef. Na primeira
 * regularização de um tenant abre também o inventário: D 223 Ei / C 211 saldo antigo, com a
 * diferença em 59 (parte de exercícios encerrados) e 6112 (o resto).
 */
import { Prisma } from '@prisma/client';

type Decimal = Prisma.Decimal;
const ZERO = new Prisma.Decimal(0);

/** Códigos PGC-NIRF da regularização (ADR-0042 §4, adenda Q2). */
export const PGC_INVENTARIO = {
  compras: '211',
  armazem: '223',
  cmv: '6112',
  resultadosTransitados: '59',
} as const;

export type OrigemCustoInventario = 'MEDIO_PERIODO' | 'DECLARADO';

export interface ProdutoParaValorizar {
  produtoId: string;
  quantidadeEi: Decimal;
  valorEi: Decimal;
  quantidadeRecebida: Decimal;
  valorRecebido: Decimal;
  quantidadeEf: Decimal;
}

export interface LinhaValorizada extends ProdutoParaValorizar {
  /** Custo unitário do Ef, a 6 casas; 0 quando não há stock final nem custo. */
  custoUnitario: Decimal;
  valorEf: Decimal;
  origemCusto: OrigemCustoInventario | null;
}

export interface Valorizacao {
  linhas: LinhaValorizada[];
  /** Produtos com stock final e sem custo nenhum (nem Ei, nem compra, nem declarado). */
  semCusto: string[];
  valorEi: Decimal;
  valorEf: Decimal;
}

/**
 * Custo médio ponderado do período por produto (ADR-0042 §3):
 * (valor Ei + valor recebido) / (quantidade Ei + quantidade recebida). O custo declarado só
 * entra quando não há nem Ei nem compra — nunca por cima de um médio.
 */
export function valorizarInventario(
  produtos: ProdutoParaValorizar[],
  custosDeclarados: ReadonlyMap<string, Decimal>,
): Valorizacao {
  const semCusto: string[] = [];
  const linhas = produtos.map((p): LinhaValorizada => {
    const qEi = Prisma.Decimal.max(p.quantidadeEi, ZERO);
    const quantidadeBase = qEi.plus(p.quantidadeRecebida);
    let custo: Decimal | null = null;
    let origem: OrigemCustoInventario | null = null;
    if (quantidadeBase.gt(0)) {
      custo = p.valorEi.plus(p.valorRecebido).dividedBy(quantidadeBase).toDecimalPlaces(6);
      origem = 'MEDIO_PERIODO';
    } else if (custosDeclarados.has(p.produtoId)) {
      custo = custosDeclarados.get(p.produtoId)!;
      origem = 'DECLARADO';
    }
    const comStock = p.quantidadeEf.gt(0);
    if (comStock && custo === null) semCusto.push(p.produtoId);
    const valorEf = comStock && custo ? p.quantidadeEf.times(custo).toDecimalPlaces(2) : ZERO;
    return { ...p, custoUnitario: custo ?? ZERO, valorEf, origemCusto: origem };
  });
  return {
    linhas,
    semCusto,
    valorEi: linhas.reduce((s, l) => s.plus(l.valorEi), ZERO),
    valorEf: linhas.reduce((s, l) => s.plus(l.valorEf), ZERO),
  };
}

export interface PartidaRegularizacao {
  contaCodigo: string;
  tipo: 'DEBITO' | 'CREDITO';
  valor: Decimal;
  historico: string;
}

export interface DadosRegularizacao {
  valorEi: Decimal;
  valorEf: Decimal;
  /** Saldo devedor de 211 até ao fim do período (todo o histórico, sem a abertura reafirmada). */
  saldo211: Decimal;
  /** Só na primeira regularização do tenant (adenda Q3/Q4). */
  inicial?: {
    /** Saldo de 211 antes do início do período. */
    saldo211Anterior: Decimal;
    /** Parte desse saldo lançada em exercícios encerrados. */
    saldo211ExerciciosEncerrados: Decimal;
  };
}

export interface ResultadoRegularizacao {
  compras: Decimal;
  cmv: Decimal;
  /** Δ levado a 59 (positivo = débito). */
  ajusteResultadosTransitados: Decimal;
  /** Δ levado a 6112 na abertura (positivo = débito). */
  ajusteCusto: Decimal;
  partidas: PartidaRegularizacao[];
}

/** Uma partida com sinal: positivo debita, negativo credita a conta; zero não gera partida. */
function partidasDe(
  debito: string,
  credito: string,
  valor: Decimal,
  historico: string,
): PartidaRegularizacao[] {
  if (valor.isZero()) return [];
  const [d, c] = valor.gt(0) ? [debito, credito] : [credito, debito];
  const v = valor.abs();
  return [
    { contaCodigo: d, tipo: 'DEBITO', valor: v, historico },
    { contaCodigo: c, tipo: 'CREDITO', valor: v, historico },
  ];
}

export function montarRegularizacao(dados: DadosRegularizacao): ResultadoRegularizacao {
  const { valorEi, valorEf, saldo211, inicial } = dados;
  const { compras: c211, armazem: c223, cmv: c6112, resultadosTransitados: c59 } = PGC_INVENTARIO;
  const partidas: PartidaRegularizacao[] = [];
  let ajusteResultadosTransitados = ZERO;
  let ajusteCusto = ZERO;
  let compras = saldo211;

  if (inicial) {
    const b = inicial.saldo211Anterior;
    compras = saldo211.minus(b);
    // Δ = custo das vendas nunca reconhecido. O que vem de exercícios encerrados vai a 59;
    // um Δ negativo (stock que entrou sem compra lançada) é património anterior → C 59.
    const delta = b.minus(valorEi);
    if (delta.gt(0)) {
      const encerrados = Prisma.Decimal.max(inicial.saldo211ExerciciosEncerrados, ZERO);
      ajusteResultadosTransitados = Prisma.Decimal.min(delta, encerrados);
      ajusteCusto = delta.minus(ajusteResultadosTransitados);
    } else {
      ajusteResultadosTransitados = delta;
    }
    if (!valorEi.isZero()) {
      partidas.push({ contaCodigo: c223, tipo: 'DEBITO', valor: valorEi, historico: 'Inventário inicial declarado' });
    }
    if (!b.isZero()) {
      partidas.push({
        contaCodigo: c211,
        tipo: b.gt(0) ? 'CREDITO' : 'DEBITO',
        valor: b.abs(),
        historico: 'Saldo de compras anterior à primeira regularização',
      });
    }
    if (!ajusteResultadosTransitados.isZero()) {
      partidas.push({
        contaCodigo: c59,
        tipo: ajusteResultadosTransitados.gt(0) ? 'DEBITO' : 'CREDITO',
        valor: ajusteResultadosTransitados.abs(),
        historico: 'Custo das vendas de exercícios anteriores não reconhecido',
      });
    }
    if (!ajusteCusto.isZero()) {
      partidas.push({ contaCodigo: c6112, tipo: 'DEBITO', valor: ajusteCusto, historico: 'Custo das vendas anterior não reconhecido' });
    }
  }

  const cmv = valorEi.plus(compras).minus(valorEf);
  partidas.push(...partidasDe(c223, c211, compras, 'Transferência das compras do período'));
  partidas.push(...partidasDe(c6112, c223, cmv, 'Custo das mercadorias vendidas'));

  return { compras, cmv, ajusteResultadosTransitados, ajusteCusto, partidas };
}
