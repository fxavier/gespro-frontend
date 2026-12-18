/**
 * Migalhas de navegação (fio de Ariadne) a partir do pathname — client-safe, sem React (#695).
 *
 * Cada segmento do URL dá uma migalha; a migalha só leva `href` se o seu caminho resolver para uma
 * rota com `page.tsx` ({@link ROTAS_COM_PAGINA}). Um pai sem página (`/definicoes`,
 * `/contabilidade/exercicios/[id]`) fica como texto: ligá-lo dava 404 ao clicar e, em `next start`,
 * o prefetch desse 404 ficava pendurado no browser e a página nunca chegava a `networkidle` (#594).
 */
import { ROTAS_COM_PAGINA } from './rotas-com-pagina';

export type Migalha = { label: string; href?: string };

type No = { pagina: boolean; literais: Map<string, No>; dinamico?: No };

function novoNo(): No {
  return { pagina: false, literais: new Map() };
}

/** Árvore dos segmentos com página; `[x]` é o filho dinâmico do nó. */
export function construirArvoreRotas(rotas: readonly string[]): No {
  const raiz = novoNo();
  for (const rota of rotas) {
    let no = raiz;
    for (const seg of rota.split('/').filter(Boolean)) {
      if (seg.startsWith('[')) {
        no.dinamico ??= novoNo();
        no = no.dinamico;
      } else {
        let filho = no.literais.get(seg);
        if (!filho) {
          filho = novoNo();
          no.literais.set(seg, filho);
        }
        no = filho;
      }
    }
    no.pagina = true;
  }
  return raiz;
}

/**
 * `true` se o caminho concreto cai numa `page.tsx`. Como o router do Next, um segmento literal
 * existente ganha ao dinâmico, mesmo que a pasta literal não tenha página (`/rh/ferias/periodos`
 * não cai em `/rh/ferias/[id]`).
 */
export function temPagina(arvore: No, caminho: string): boolean {
  let no: No | undefined = arvore;
  for (const seg of caminho.split('/').filter(Boolean)) {
    no = no.literais.get(seg) ?? no.dinamico;
    if (!no) return false;
  }
  return no.pagina;
}

const ARVORE = construirArvoreRotas(ROTAS_COM_PAGINA);

export const SEGMENT_LABELS: Record<string, string> = {
  dashboard: 'Dashboard',
  compras: 'Compras',
  requisicoes: 'Requisições',
  novo: 'Nova Requisição',
  editar: 'Editar',
  cotacoes: 'Cotações',
  pedidos: 'Pedidos',
  fornecedores: 'Fornecedores',
  inventario: 'Inventário',
  produtos: 'Produtos',
  ativos: 'Activos',
  movimentacoes: 'Movimentações',
  fisico: 'Inventário Físico',
  manutencao: 'Manutenção',
  categorias: 'Categorias',
  vendas: 'Vendas',
  pos: 'POS',
  clientes: 'Clientes',
  faturacao: 'Faturação',
  series: 'Séries',
  'nota-credito': 'Notas de Crédito',
  proforma: 'Proformas',
  liquidar: 'Liquidar',
  cancelar: 'Cancelar',
  rejeitar: 'Rejeitar',
  converter: 'Converter',
  contabilidade: 'Contabilidade',
  lancamentos: 'Lançamentos',
  'plano-contas': 'Plano de Contas',
  'razao-geral': 'Razão Geral',
  diarios: 'Diários',
  balancete: 'Balancete',
  'regularizacao-inventario': 'Regularização de inventário',
  regularizar: 'Regularizar',
  estornar: 'Estornar',
  dfc: 'Fluxos de Caixa',
  'fluxo-caixa': 'Fluxo de Caixa',
  rubricas: 'Rubricas',
  'contas-caixa': 'Contas de Caixa',
  versoes: 'Versões',
  validar: 'Validar',
  mapear: 'Mapear Conta',
  reconciliacao: 'Reconciliação',
  caixa: 'Caixa',
  abertura: 'Abertura',
  fechamento: 'Fechamento',
  rh: 'Recursos Humanos',
  colaboradores: 'Colaboradores',
  payroll: 'Payroll',
  ferias: 'Férias',
  assiduidade: 'Assiduidade',
  ausencias: 'Ausências',
  avaliacoes: 'Avaliações',
  formacoes: 'Formações',
  recrutamento: 'Recrutamento',
  projetos: 'Projectos',
  lista: 'Lista',
  tarefas: 'Tarefas',
  timesheet: 'Timesheet',
  producao: 'Produção',
  ordens: 'Ordens',
  planeamento: 'Planeamento',
  qualidade: 'Qualidade',
  transporte: 'Transporte',
  veiculos: 'Viaturas',
  motoristas: 'Motoristas',
  rotas: 'Rotas',
  combustivel: 'Combustível',
  atividades: 'Actividades',
  tickets: 'Tickets',
  servicos: 'Serviços',
  agendamentos: 'Agendamentos',
  contratos: 'Contratos',
  analytics: 'Analytics',
  'core-tenancy': 'Configurações de Plataforma',
  nova: 'Nova',
  procurement: 'Procurement',
  relatorios: 'Relatórios',
  historico: 'Histórico',
  'contas-pagar': 'Contas a Pagar',
  documentos: 'Documentos',
  tesouraria: 'Tesouraria',
  compromissos: 'Compromissos',
  definicoes: 'Definições',
};

function isId(segment: string): boolean {
  // Heurística: strings longas com letras+números são IDs
  return /^[a-z0-9]{20,}$/i.test(segment) || /^[0-9a-f-]{36}$/i.test(segment);
}

function labelForSegment(segment: string, prevSegment?: string): string {
  if (isId(segment)) {
    const entity = prevSegment ? SEGMENT_LABELS[prevSegment] : undefined;
    return entity ? `Detalhe de ${entity}` : 'Detalhe';
  }
  return SEGMENT_LABELS[segment] ?? segment.charAt(0).toUpperCase() + segment.slice(1);
}

/**
 * Migalhas do pathname. A última é a página actual e nunca leva `href` (não é ligação); as outras
 * só levam se o caminho tiver página.
 */
export function construirMigalhas(pathname: string, arvore: No = ARVORE): Migalha[] {
  // Ignorar grupos de rota (parênteses), slots paralelos (@)
  const segments = pathname.split('/').filter((s) => s && !s.startsWith('(') && !s.startsWith('@'));
  let path = '';
  return segments.map((segment, index) => {
    path += `/${segment}`;
    const label = labelForSegment(segment, index > 0 ? segments[index - 1] : undefined);
    const ultima = index === segments.length - 1;
    return !ultima && temPagina(arvore, path) ? { label, href: path } : { label };
  });
}
