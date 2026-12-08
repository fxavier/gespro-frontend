/**
 * Catálogo de módulos do ERP GestPro — ADR-0051.
 * O estado efectivo nunca se guarda: é derivado por `estadoModulos` em cada pedido.
 *
 * Módulo neutro (sem `server-only` nem `'use client'`): cliente e servidor importam-no.
 */

export type CodigoModulo =
  | 'NUCLEO'
  | 'FATURACAO'
  | 'INVENTARIO'
  | 'ATIVOS'
  | 'CAIXA'
  | 'VENDAS_POS'
  | 'COMPRAS'
  | 'SERVICOS'
  | 'TESOURARIA'
  | 'RH'
  | 'PROJETOS'
  | 'PRODUCAO'
  | 'TRANSPORTE'
  | 'TICKETS'
  | 'ANALYTICS';

export type EstadoModulo = 'ACTIVO' | 'DESLIGADO' | 'LEITURA' | 'INDISPONIVEL';

export interface DefinicaoModulo {
  codigo: CodigoModulo;
  nome: string;
  descricao: string;
  nucleo: boolean;
  dependeDe: readonly CodigoModulo[];
  prefixosPermissao: readonly string[];
  prefixosRota: readonly string[];
  integracoesOpcionais?: readonly {
    com: CodigoModulo;
    tipo: 'escrita' | 'leitura' | 'apresentacao';
    descricao: string;
  }[];
  preCondicoesDesligar?: readonly string[];
  accoesDeEncerramento?: readonly string[];
}

/**
 * Catálogo canónico dos módulos.
 * Invariante garantida pelo oráculo: os prefixos de permissão e de rota são únicos
 * por segmento — dois módulos nunca partilham o mesmo prefixo mais comprido.
 */
export const MODULOS: Readonly<Record<CodigoModulo, DefinicaoModulo>> = {
  NUCLEO: {
    codigo: 'NUCLEO',
    nome: 'Núcleo',
    descricao:
      'Contabilidade geral, IVA, contas a pagar, entidades mestre (clientes, fornecedores, produtos) e administração do Tenant. Sempre activo.',
    nucleo: true,
    dependeDe: [],
    prefixosPermissao: [
      'core_tenancy',
      'admin',
      'assinatura',
      'clientes',
      'fornecedores',
      'produtos',
      'financas',
      'compras:conta-pagar',
      'compras:pagamento',
    ],
    prefixosRota: [
      '/contabilidade',
      '/dashboard',
      '/core-tenancy',
      '/definicoes',
      '/clientes',
      '/produtos',
      '/fornecedores',
      '/notificacoes',
    ],
    integracoesOpcionais: [
      {
        com: 'CAIXA',
        tipo: 'escrita',
        descricao: 'Regista movimentos de caixa em numerário nas contas a pagar.',
      },
      {
        com: 'FATURACAO',
        tipo: 'leitura',
        descricao: 'Lê facturas e notas de crédito para o cálculo e exportação do IVA.',
      },
      {
        com: 'VENDAS_POS',
        tipo: 'apresentacao',
        descricao: 'KPI de Vendas e POS no /dashboard; a secção só aparece com o módulo ACTIVO ou LEITURA.',
      },
      {
        com: 'INVENTARIO',
        tipo: 'apresentacao',
        descricao: 'KPI de Inventário no /dashboard; a secção só aparece com o módulo ACTIVO ou LEITURA.',
      },
      {
        com: 'COMPRAS',
        tipo: 'apresentacao',
        descricao: 'KPI de Compras no /dashboard; a secção só aparece com o módulo ACTIVO ou LEITURA.',
      },
      {
        com: 'CAIXA',
        tipo: 'apresentacao',
        descricao: 'KPI de Caixa no /dashboard; a secção só aparece com o módulo ACTIVO ou LEITURA.',
      },
      {
        com: 'RH',
        tipo: 'apresentacao',
        descricao: 'KPI de Recursos Humanos no /dashboard; a secção só aparece com o módulo ACTIVO ou LEITURA.',
      },
      {
        com: 'TICKETS',
        tipo: 'apresentacao',
        descricao: 'KPI de Tickets no /dashboard; a secção só aparece com o módulo ACTIVO ou LEITURA.',
      },
      {
        com: 'FATURACAO',
        tipo: 'apresentacao',
        descricao: 'KPI de Faturação no /dashboard; a secção só aparece com o módulo ACTIVO ou LEITURA.',
      },
    ],
  },

  FATURACAO: {
    codigo: 'FATURACAO',
    nome: 'Faturação',
    descricao: 'Facturas, notas de crédito e débito, cotações, proformas e séries de documentos.',
    nucleo: false,
    dependeDe: ['NUCLEO'],
    prefixosPermissao: ['faturacao'],
    prefixosRota: ['/faturacao'],
    integracoesOpcionais: [
      {
        com: 'CAIXA',
        tipo: 'escrita',
        descricao: 'Regista o recebimento em numerário na sessão de caixa aberta.',
      },
      {
        com: 'VENDAS_POS',
        tipo: 'leitura',
        descricao: 'Valida a venda de origem ao emitir o documento fiscal correspondente.',
      },
    ],
  },

  INVENTARIO: {
    codigo: 'INVENTARIO',
    nome: 'Inventário',
    descricao: 'Gestão de stock, armazéns, movimentos, contagens e ajustes de inventário.',
    nucleo: false,
    dependeDe: ['NUCLEO'],
    prefixosPermissao: ['inventario'],
    prefixosRota: ['/inventario', '/stock'],
  },

  ATIVOS: {
    codigo: 'ATIVOS',
    nome: 'Activos',
    descricao: 'Registo, amortização, manutenção e abate de activos fixos.',
    nucleo: false,
    dependeDe: ['INVENTARIO'],
    prefixosPermissao: ['ativos'],
    prefixosRota: [
      '/inventario/ativos',
      '/inventario/amortizacao',
      '/inventario/abate',
      '/inventario/manutencao',
    ],
  },

  CAIXA: {
    codigo: 'CAIXA',
    nome: 'Caixa',
    descricao: 'Sessões de caixa, movimentos de numerário e fundo de abertura.',
    nucleo: false,
    dependeDe: ['NUCLEO'],
    prefixosPermissao: ['caixa'],
    prefixosRota: ['/caixa'],
    integracoesOpcionais: [
      {
        com: 'VENDAS_POS',
        tipo: 'escrita',
        descricao: 'Fecha as sessões POS abertas ao fechar a sessão de caixa.',
      },
    ],
    preCondicoesDesligar: ['SESSAO_CAIXA_ABERTA'],
    accoesDeEncerramento: ['cancelarSessaoCaixa', 'fecharSessaoCaixa'],
  },

  VENDAS_POS: {
    codigo: 'VENDAS_POS',
    nome: 'Vendas e POS',
    descricao: 'Ponto de venda, encomendas, devoluções, trocas e comissões de vendedores.',
    nucleo: false,
    dependeDe: ['CAIXA', 'FATURACAO', 'INVENTARIO'],
    prefixosPermissao: ['vendas', 'pos', 'comissoes'],
    prefixosRota: ['/vendas', '/pos'],
    preCondicoesDesligar: ['RESERVAS_STOCK_ACTIVAS'],
    accoesDeEncerramento: ['cancelarEncomenda', 'cancelarVenda'],
  },

  COMPRAS: {
    codigo: 'COMPRAS',
    nome: 'Compras',
    descricao: 'Requisições, cotações, pedidos de compra, recepção de mercadorias e aprovações.',
    nucleo: false,
    dependeDe: ['INVENTARIO'],
    prefixosPermissao: ['compras'],
    prefixosRota: ['/compras'],
  },

  SERVICOS: {
    codigo: 'SERVICOS',
    nome: 'Serviços',
    descricao: 'Serviços prestados a clientes: contratos, agendamentos, pacotes e técnicos.',
    nucleo: false,
    dependeDe: ['NUCLEO'],
    prefixosPermissao: ['servicos'],
    prefixosRota: ['/servicos'],
  },

  TESOURARIA: {
    codigo: 'TESOURARIA',
    nome: 'Tesouraria',
    descricao: 'Projecção de tesouraria, compromissos e reconciliação de extractos bancários.',
    nucleo: false,
    dependeDe: ['NUCLEO'],
    prefixosPermissao: ['financas:tesouraria', 'financas:conciliar', 'financas:banca:reconciliacao'],
    prefixosRota: ['/tesouraria', '/contabilidade/reconciliacao'],
    integracoesOpcionais: [
      {
        com: 'FATURACAO',
        tipo: 'leitura',
        descricao: 'Lê as facturas pendentes para a projecção de recebimentos futuros.',
      },
      {
        com: 'CAIXA',
        tipo: 'leitura',
        descricao: 'Lê as sessões de caixa para a projecção de fluxos de numerário.',
      },
      {
        com: 'RH',
        tipo: 'leitura',
        descricao: 'Lê as folhas salariais para a projecção de pagamentos de pessoal.',
      },
    ],
    preCondicoesDesligar: ['RECONCILIACAO_EM_ANDAMENTO'],
    accoesDeEncerramento: ['cancelarPeriodoAction', 'fecharPeriodoAction'],
  },

  RH: {
    codigo: 'RH',
    nome: 'Recursos Humanos',
    descricao: 'Colaboradores, férias, assiduidade, payroll, recrutamento e benefícios.',
    nucleo: false,
    dependeDe: ['NUCLEO'],
    prefixosPermissao: ['rh'],
    prefixosRota: ['/rh'],
    integracoesOpcionais: [
      {
        com: 'CAIXA',
        tipo: 'escrita',
        descricao: 'Regista o pagamento de salários em numerário na sessão de caixa aberta.',
      },
      {
        com: 'VENDAS_POS',
        tipo: 'leitura',
        descricao: 'Lê as comissões aprovadas para o cálculo da folha salarial.',
      },
    ],
  },

  PROJETOS: {
    codigo: 'PROJETOS',
    nome: 'Projectos',
    descricao: 'Gestão de projectos, tarefas, equipas, timesheets e orçamentos de projecto.',
    nucleo: false,
    dependeDe: ['NUCLEO'],
    prefixosPermissao: ['projetos'],
    prefixosRota: ['/projetos'],
  },

  PRODUCAO: {
    codigo: 'PRODUCAO',
    nome: 'Produção',
    descricao: 'Ordens de produção, estruturas de produto (BOM), roteiros e centros de trabalho.',
    nucleo: false,
    dependeDe: ['INVENTARIO'],
    prefixosPermissao: ['producao'],
    prefixosRota: ['/producao'],
    preCondicoesDesligar: ['RESERVAS_STOCK_ACTIVAS'],
    accoesDeEncerramento: ['cancelarOrdemProducao'],
  },

  TRANSPORTE: {
    codigo: 'TRANSPORTE',
    nome: 'Transporte',
    descricao: 'Gestão da frota, motoristas, rotas, entregas e registo de abastecimentos.',
    nucleo: false,
    dependeDe: ['NUCLEO'],
    prefixosPermissao: ['transporte'],
    prefixosRota: ['/transporte'],
  },

  TICKETS: {
    codigo: 'TICKETS',
    nome: 'Tickets',
    descricao: 'Suporte ao cliente por tickets, equipas de agentes e base de conhecimento.',
    nucleo: false,
    dependeDe: ['NUCLEO'],
    prefixosPermissao: ['tickets'],
    prefixosRota: ['/tickets'],
  },

  ANALYTICS: {
    codigo: 'ANALYTICS',
    nome: 'Analytics',
    descricao: 'Dashboards e relatórios analíticos de desempenho do negócio por módulo.',
    nucleo: false,
    dependeDe: ['NUCLEO'],
    prefixosPermissao: ['analytics'],
    prefixosRota: ['/analytics'],
    integracoesOpcionais: [
      {
        com: 'VENDAS_POS',
        tipo: 'apresentacao',
        descricao: 'KPI de Vendas e POS; a secção só aparece com o módulo ACTIVO ou LEITURA.',
      },
      {
        com: 'INVENTARIO',
        tipo: 'apresentacao',
        descricao: 'KPI de Inventário; a secção só aparece com o módulo ACTIVO ou LEITURA.',
      },
      {
        com: 'COMPRAS',
        tipo: 'apresentacao',
        descricao: 'KPI de Compras; a secção só aparece com o módulo ACTIVO ou LEITURA.',
      },
      {
        com: 'CAIXA',
        tipo: 'apresentacao',
        descricao: 'KPI de Caixa; a secção só aparece com o módulo ACTIVO ou LEITURA.',
      },
      {
        com: 'RH',
        tipo: 'apresentacao',
        descricao: 'KPI de Recursos Humanos; a secção só aparece com o módulo ACTIVO ou LEITURA.',
      },
      {
        com: 'PROJETOS',
        tipo: 'apresentacao',
        descricao: 'KPI de Projectos; a secção só aparece com o módulo ACTIVO ou LEITURA.',
      },
      {
        com: 'TICKETS',
        tipo: 'apresentacao',
        descricao: 'KPI de Tickets; a secção só aparece com o módulo ACTIVO ou LEITURA.',
      },
      {
        com: 'TRANSPORTE',
        tipo: 'apresentacao',
        descricao: 'KPI de Transporte; a secção só aparece com o módulo ACTIVO ou LEITURA.',
      },
      {
        com: 'TESOURARIA',
        tipo: 'apresentacao',
        descricao: 'KPI de Tesouraria; a secção só aparece com o módulo ACTIVO ou LEITURA.',
      },
    ],
  },
};

// ── Funções de resolução ──────────────────────────────────────────────────────

/**
 * Devolve o módulo dono da permissão, pelo prefixo mais comprido por segmento `:`.
 * Uma permissão sem módulo é erro de gate — devolve `null`.
 */
export function moduloDaPermissao(code: string): CodigoModulo | null {
  const segs = code.split(':');
  let melhorCodigo: CodigoModulo | null = null;
  let melhorTamanho = -1;

  for (const [codigo, def] of Object.entries(MODULOS) as [CodigoModulo, DefinicaoModulo][]) {
    for (const prefixo of def.prefixosPermissao) {
      const prefSegs = prefixo.split(':');
      if (prefSegs.length > segs.length) continue;
      if (prefSegs.every((s, i) => s === segs[i])) {
        if (prefSegs.length > melhorTamanho) {
          melhorTamanho = prefSegs.length;
          melhorCodigo = codigo;
        }
      }
    }
  }

  return melhorCodigo;
}

function normalizarRota(caminho: string): string {
  const semQuery = caminho.split(/[?#]/)[0];
  return semQuery.length > 1 ? semQuery.replace(/\/+$/, '') : semQuery;
}

/**
 * Devolve o módulo dono da rota, pelo prefixo mais comprido por segmento `/`.
 * Ignora query string, fragmento e barra final. Devolve `null` fora do catálogo.
 */
export function moduloDaRota(caminho: string): CodigoModulo | null {
  const c = normalizarRota(caminho);
  const segs = c.split('/').slice(1); // remove o segmento vazio antes do primeiro '/'

  let melhorCodigo: CodigoModulo | null = null;
  let melhorTamanho = -1;

  for (const [codigo, def] of Object.entries(MODULOS) as [CodigoModulo, DefinicaoModulo][]) {
    for (const prefixo of def.prefixosRota) {
      const prefSegs = prefixo.split('/').slice(1);
      if (prefSegs.length > segs.length) continue;
      if (prefSegs.every((s, i) => s === segs[i])) {
        if (prefSegs.length > melhorTamanho) {
          melhorTamanho = prefSegs.length;
          melhorCodigo = codigo;
        }
      }
    }
  }

  return melhorCodigo;
}

// ── Catálogo utilitários (reutilizados por serviços) ─────────────────────────

/** Módulos não-Núcleo pela ordem do catálogo (FATURACAO…ANALYTICS). */
export const MODULOS_NAO_NUCLEO: readonly CodigoModulo[] = (
  Object.keys(MODULOS) as CodigoModulo[]
).filter((c) => !MODULOS[c].nucleo);

/**
 * Ordena e filtra `codigos` pela ordem do catálogo MODULOS.
 * Descarta NUCLEO, desconhecidos e duplicados.
 */
export function ordenarPeloCatalogo(codigos: Iterable<string>): CodigoModulo[] {
  const set = new Set(codigos);
  return MODULOS_NAO_NUCLEO.filter((c) => set.has(c));
}

// ── Funções de apresentação ───────────────────────────────────────────────────

/**
 * Decide se a secção de KPI de um módulo-fonte deve ser visível (ADR-0051 §4).
 *
 * Visível ⟺ estados[moduloFonte] ∈ {ACTIVO, LEITURA}.
 * DESLIGADO e INDISPONIVEL escondem a secção.
 * A leitura de cálculo nunca filtra — só a apresentação.
 * Pura: não muta as entradas.
 */
export function seccaoDeKpiVisivel(
  estados: Record<CodigoModulo, EstadoModulo>,
  moduloFonte: CodigoModulo,
): boolean {
  const estado = estados[moduloFonte];
  return estado === 'ACTIVO' || estado === 'LEITURA';
}

// ── Função de estado ──────────────────────────────────────────────────────────

/**
 * Calcula o estado efectivo de cada módulo, por ordem topológica das dependências.
 * Pura: não muta as entradas, não faz I/O, resultado independente da ordem das chaves do catálogo.
 *
 * Regra (ADR-0051 §3):
 *   - Núcleo: sempre ACTIVO.
 *   - m ≠ Núcleo: DESLIGADO ⟺ m ∈ direito ∧ m ∈ desligados;
 *                 ACTIVO ⟺ m ∈ direito ∧ m ∉ desligados ∧ toda a dependência ACTIVO;
 *                 resto: LEITURA se m ∈ jaUsados, senão INDISPONIVEL.
 */
export function estadoModulos(
  e: {
    direito: ReadonlySet<CodigoModulo>;
    desligados: ReadonlySet<CodigoModulo>;
    jaUsados: ReadonlySet<CodigoModulo>;
  },
  catalogo: Readonly<Record<CodigoModulo, DefinicaoModulo>> = MODULOS,
): Record<CodigoModulo, EstadoModulo> {
  // Ordenação topológica por DFS: cada módulo é colocado depois de todas as suas dependências.
  const visitado = new Set<CodigoModulo>();
  const ordem: CodigoModulo[] = [];

  function visitar(m: CodigoModulo): void {
    if (visitado.has(m)) return;
    visitado.add(m);
    for (const d of catalogo[m].dependeDe) visitar(d);
    ordem.push(m);
  }

  for (const c of Object.keys(catalogo) as CodigoModulo[]) visitar(c);

  // Avaliação na ordem topológica: as dependências já têm estado quando são consultadas.
  const resultado = {} as Record<CodigoModulo, EstadoModulo>;

  for (const m of ordem) {
    if (catalogo[m].nucleo) {
      resultado[m] = 'ACTIVO';
    } else if (e.direito.has(m) && e.desligados.has(m)) {
      resultado[m] = 'DESLIGADO';
    } else if (e.direito.has(m) && catalogo[m].dependeDe.every((d) => resultado[d] === 'ACTIVO')) {
      // Uma dependência sem estado resolvido (ciclo) não satisfaz === 'ACTIVO' — conta como inactiva.
      resultado[m] = 'ACTIVO';
    } else {
      resultado[m] = e.jaUsados.has(m) ? 'LEITURA' : 'INDISPONIVEL';
    }
  }

  return resultado;
}

// ── Efeito de mudança de plano ────────────────────────────────────────────────

/**
 * Calcula o impacto imediato de trocar para um novo plano (ADR-0051 §6, Req 5.5).
 *
 * Compara `estadoModulos(e)` com `estadoModulos({ ...e, direito: modulosDoPlanoNovo })`:
 *   - passamALeitura     = módulos que NÃO eram LEITURA e passam a LEITURA;
 *   - ficamIndisponiveis = módulos que NÃO eram INDISPONIVEL e passam a INDISPONIVEL;
 *   - ambos pela ordem do catálogo (`MODULOS`), sem NUCLEO, sem repetidos.
 *
 * Pura: não muta as entradas, não faz I/O.
 */
export function efeitoDaMudancaDePlano(
  e: {
    direito: ReadonlySet<CodigoModulo>;
    desligados: ReadonlySet<CodigoModulo>;
    jaUsados: ReadonlySet<CodigoModulo>;
  },
  modulosDoPlanoNovo: ReadonlySet<CodigoModulo>,
): { passamALeitura: CodigoModulo[]; ficamIndisponiveis: CodigoModulo[] } {
  const antes = estadoModulos(e);
  const depois = estadoModulos({ ...e, direito: modulosDoPlanoNovo });
  const catalogo = Object.keys(MODULOS) as CodigoModulo[];
  return {
    passamALeitura: catalogo.filter((m) => antes[m] !== 'LEITURA' && depois[m] === 'LEITURA'),
    ficamIndisponiveis: catalogo.filter(
      (m) => antes[m] !== 'INDISPONIVEL' && depois[m] === 'INDISPONIVEL',
    ),
  };
}
