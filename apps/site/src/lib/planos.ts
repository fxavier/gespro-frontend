import { z } from "zod";
import { ENDPOINT_PLANOS } from "./env";

/**
 * Catálogo de planos — CLIENTE do contrato do spec 19.
 *
 * O site **nunca** define preços: lê-os de `GET /api/publico/planos`, servido
 * pela plataforma de onboarding (spec 19, dono do contrato). Nenhum componente
 * pode conter um valor monetário — ver `scripts/gate-cores-hardcoded.mjs` e o
 * teste `__tests__/planos.test.ts`.
 *
 * Contrato congelado em `docs/handoff/execucao-paralela-18-19.md`:
 *
 *   GET /api/publico/planos
 *     → 200 { data: { trialDias, planos: [{ id, nome, limites, funcionalidades,
 *                        precoMensal: { valor, moeda },
 *                        precoAnual:  { valor, moeda } }] } }
 *
 * Se o endpoint falhar (ERP em baixo, site a arrancar sem ERP, payload fora do
 * contrato), `obterPlanos()` degrada para o catálogo de demonstração
 * (`PLANOS_DEMONSTRACAO`), assinala `origem: "demonstracao"` — a página avisa que
 * os valores são indicativos — e regista o motivo no servidor (issue n.º 59).
 */

/** Preço tolerante à serialização: `Decimal` chega como string, mas aceita número. */
const precoSchema = z.object({
  valor: z.union([z.string(), z.number()]).transform((v) => String(v)),
  moeda: z.string().min(3).max(3),
});

const planoSchema = z.object({
  // Desde o n.º 529 o catálogo vive na tabela `Plano` (gerida pelo Administrador de
  // plataforma): qualquer código não vazio é um plano. Um 4.º plano não derruba o catálogo.
  id: z.string().min(1),
  nome: z.string().min(1),
  descricao: z.string().optional(),
  limites: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
    .default({}),
  funcionalidades: z.array(z.string()).default([]),
  destaque: z.boolean().default(false),
  precoMensal: precoSchema,
  precoAnual: precoSchema,
  /**
   * ADR-0051 §7 Fase 1 — módulos não-Núcleo incluídos no plano, pela ordem do catálogo.
   * Aditivo: um payload antigo sem `modulos` continua aceite (campo omitido).
   * Defensivo: um tipo errado (não-array ou array com não-strings) é descartado em vez de
   * degradar o catálogo para a demonstração (lição do ADR-0049, achado 2).
   */
  modulos: z.preprocess(
    (v) => {
      if (!Array.isArray(v)) return undefined;
      if (!v.every((x) => typeof x === "string")) return undefined;
      return v;
    },
    z.array(z.string()).default([]),
  ),
});

const listaSchema = z.object({
  planos: z.array(planoSchema).min(1),
});

/**
 * O endpoint do ERP responde com o envelope dos Route Handlers
 * (`{ data: { trialDias, planos } }`); a forma nua `{ planos }` continua aceite. Desembrulha-se
 * ANTES de validar (não com `z.union`) para que um payload fora do contrato diga em que caminho
 * falhou — uma união só diz «nenhuma das formas serviu» (issue n.º 59).
 */
function desembrulhar(corpo: unknown): unknown {
  if (corpo && typeof corpo === "object" && "data" in corpo) {
    return (corpo as { data: unknown }).data;
  }
  return corpo;
}

export type Preco = z.infer<typeof precoSchema>;
export type Plano = z.infer<typeof planoSchema>;

export type OrigemCatalogo = "plataforma" | "demonstracao";

export interface Catalogo {
  planos: Plano[];
  origem: OrigemCatalogo;
}

/**
 * Catálogo de demonstração — usado só quando o endpoint do spec 19 ainda não
 * responde. Fica isolado neste módulo (e nunca importado por componentes) para
 * que a origem dos valores seja sempre explícita na UI. Ver ADR-0009: a
 * subscrição é cobrada em USD porque o processador não liquida em MZN.
 *
 * Só entram aqui limites que o produto VERIFICA (ADR-0027 §2) — hoje
 * `utilizadores` e `armazens`. `empresas` saiu com o spec 21: nada no ERP conta
 * empresas por tenant, e um número publicado que ninguém aplica não é um
 * limite, é uma promessa. Mesma razão por que `documentosMes` e `produtos`
 * nunca chegaram a este ficheiro.
 *
 * Não é o caminho normal desde o n.º 527 (envelope aceite) e o n.º 59 (queda
 * registada): só serve para o site arrancar sem ERP.
 */
export const PLANOS_DEMONSTRACAO: Plano[] = [
  {
    id: "BASICO",
    nome: "Básico",
    descricao: "Para quem está a arrancar e precisa de facturar em condições.",
    limites: {
      utilizadores: 3,
      armazens: 1,
    },
    funcionalidades: [
      "Vendas e facturação",
      "Stock num armazém",
      "Caixa e contas correntes",
      "Contabilidade geral (PGC-NIRF)",
    ],
    destaque: false,
    modulos: [],
    precoMensal: { valor: "29", moeda: "USD" },
    precoAnual: { valor: "290", moeda: "USD" },
  },
  {
    id: "PROFISSIONAL",
    nome: "Profissional",
    descricao: "Para operações com equipa, armazéns e compras a sério.",
    limites: {
      utilizadores: 15,
      armazens: 5,
    },
    funcionalidades: [
      "Tudo o do plano Básico",
      "Compras com circuito de aprovação",
      "Multi-armazém e inventários",
      "Recursos humanos e processamento salarial",
      "Ponto de venda (POS)",
    ],
    destaque: true,
    modulos: [],
    precoMensal: { valor: "79", moeda: "USD" },
    precoAnual: { valor: "790", moeda: "USD" },
  },
  {
    id: "EMPRESARIAL",
    nome: "Empresarial",
    descricao: "Para grupos com várias empresas e operação complexa.",
    limites: {
      utilizadores: null,
      armazens: null,
    },
    funcionalidades: [
      "Tudo o do plano Profissional",
      "Utilizadores e armazéns sem limite",
      "Projectos, obras e produção",
      "Relatórios e exportações avançadas",
      "Apoio prioritário",
    ],
    destaque: false,
    modulos: [],
    precoMensal: { valor: "199", moeda: "USD" },
    precoAnual: { valor: "1990", moeda: "USD" },
  },
];

/** Segundos de ISR do catálogo — mudanças de preço propagam sem rebuild. */
export const REVALIDACAO_PLANOS = 300;

/**
 * Lê o catálogo de planos. Nunca lança: qualquer falha (rede, 5xx, payload
 * inválido) degrada para o catálogo de demonstração, porque uma página de
 * preços em branco é pior do que uma página de preços assinalada como
 * indicativa (Requisito 10.2 — degradar, nunca expor o erro do backend).
 */
export async function obterPlanos(): Promise<Catalogo> {
  try {
    const resposta = await fetch(ENDPOINT_PLANOS, {
      headers: { Accept: "application/json" },
      next: { revalidate: REVALIDACAO_PLANOS, tags: ["planos"] },
    });

    if (!resposta.ok) {
      return demonstracao({ estado: resposta.status });
    }

    const corpo: unknown = await resposta.json();
    const validado = listaSchema.safeParse(desembrulhar(corpo));
    if (!validado.success) {
      return demonstracao({
        problemas: validado.error.issues.map(
          (i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`,
        ),
      });
    }

    return { planos: ordenar(validado.data.planos), origem: "plataforma" };
  } catch (erro) {
    return demonstracao({
      erro: erro instanceof Error ? erro.message : String(erro),
    });
  }
}

/**
 * Degradação para a demonstração — nunca em silêncio (issue n.º 59). O aviso na página diz ao
 * visitante que os valores são indicativos; este registo diz a quem opera PORQUÊ (estado HTTP,
 * caminho do payload fora do contrato, erro de rede). Foi por faltar que um desencontro de forma
 * entre o ERP e o site pôs preços de demonstração no ar sem ninguém dar por isso.
 */
function demonstracao(motivo: Record<string, unknown>): Catalogo {
  console.warn(
    "[planos] catálogo de demonstração em uso — GET /api/publico/planos falhou",
    { endpoint: ENDPOINT_PLANOS, ...motivo },
  );
  return { planos: PLANOS_DEMONSTRACAO, origem: "demonstracao" };
}

/**
 * Preserva a ordem da API, que já ordena por `Plano.ordem` (editável em
 * /plataforma/planos). Devolve uma cópia; não reordena por código.
 */
export function ordenar(planos: Plano[]): Plano[] {
  return [...planos];
}

/**
 * Formata um preço para apresentação. Usa `Intl.NumberFormat` com a moeda que
 * vem da API — o site não assume moeda nenhuma.
 */
export function formatarPreco(preco: Preco, locale = "pt-MZ"): string {
  const numero = Number(preco.valor);
  if (!Number.isFinite(numero)) return `${preco.valor} ${preco.moeda}`;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: preco.moeda,
    maximumFractionDigits: Number.isInteger(numero) ? 0 : 2,
  }).format(numero);
}

/** Poupança percentual do ciclo anual face a 12 mensalidades (0 se não houver). */
export function poupancaAnual(plano: Plano): number {
  const mensal = Number(plano.precoMensal.valor);
  const anual = Number(plano.precoAnual.valor);
  if (!Number.isFinite(mensal) || !Number.isFinite(anual) || mensal <= 0) {
    return 0;
  }
  const total = mensal * 12;
  if (anual >= total) return 0;
  return Math.round(((total - anual) / total) * 100);
}
