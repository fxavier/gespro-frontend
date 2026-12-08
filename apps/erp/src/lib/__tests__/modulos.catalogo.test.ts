/**
 * Spec 26 / ADR-0051 §1 e §5 — o catálogo real de módulos (ORÁCULO do nó 1.1-v, escrito pelo
 * verificador; outro agente implementa `src/lib/modulos.ts` e não pode alterar este ficheiro).
 *
 * Tranca, contra as tabelas do ADR:
 *  - os 15 códigos, só o NUCLEO é núcleo, as dependências duras e a aciclicidade;
 *  - I8: toda a permissão do RBAC resolve para exactamente um módulo (prefixo mais comprido, por
 *    segmento `:`), e nenhum prefixo é de dois módulos;
 *  - `moduloDaRota` (prefixo mais comprido por segmento `/`) e toda a chave de `PERMISSAO_POR_ROTA`;
 *  - pré-condições de desligar e acções de encerramento (1:1 no sentido «tem uma ⇔ tem a outra»);
 *  - integrações opcionais do §1 (nunca são dependências);
 *  - o módulo é client-safe (sem `server-only` nem `'use client'`).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from '../../../prisma/seed/rbac';
import { PERMISSAO_POR_ROTA } from '@/lib/permissoes-rotas';
import { MODULOS, moduloDaPermissao, moduloDaRota, type CodigoModulo } from '@/lib/modulos';

const FICHEIRO_MODULOS = path.resolve(__dirname, '../modulos.ts');

const CODIGOS: readonly CodigoModulo[] = [
  'NUCLEO',
  'FATURACAO',
  'INVENTARIO',
  'ATIVOS',
  'CAIXA',
  'VENDAS_POS',
  'COMPRAS',
  'SERVICOS',
  'TESOURARIA',
  'RH',
  'PROJETOS',
  'PRODUCAO',
  'TRANSPORTE',
  'TICKETS',
  'ANALYTICS',
];

const definicoes = () => CODIGOS.map((c) => MODULOS[c]);
const semNucleo = (deps: readonly CodigoModulo[]) => deps.filter((d) => d !== 'NUCLEO').sort();

describe('catálogo de módulos — códigos e núcleo (ADR-0051 §1)', () => {
  it('tem exactamente os 15 códigos do ADR, e cada definição traz o seu próprio código', () => {
    expect(Object.keys(MODULOS).sort()).toEqual([...CODIGOS].sort());
    for (const c of CODIGOS) expect(MODULOS[c].codigo).toBe(c);
  });

  it('só o NUCLEO tem nucleo: true', () => {
    for (const c of CODIGOS) expect({ modulo: c, nucleo: MODULOS[c].nucleo }).toEqual({ modulo: c, nucleo: c === 'NUCLEO' });
  });

  it('todo o módulo tem nome e descrição não vazios (o ecrã /definicoes/modulos mostra-os)', () => {
    for (const d of definicoes()) {
      expect(d.nome.trim().length, `${d.codigo}.nome`).toBeGreaterThan(0);
      expect(d.descricao.trim().length, `${d.codigo}.descricao`).toBeGreaterThan(0);
    }
  });
});

describe('catálogo de módulos — dependências duras (ADR-0051 §1)', () => {
  const ESPERADAS: Record<CodigoModulo, readonly CodigoModulo[]> = {
    NUCLEO: [],
    FATURACAO: [],
    INVENTARIO: [],
    ATIVOS: ['INVENTARIO'],
    CAIXA: [],
    VENDAS_POS: ['CAIXA', 'FATURACAO', 'INVENTARIO'],
    COMPRAS: ['INVENTARIO'],
    SERVICOS: [],
    TESOURARIA: [],
    RH: [],
    PROJETOS: [],
    PRODUCAO: ['INVENTARIO'],
    TRANSPORTE: [],
    TICKETS: [],
    ANALYTICS: [],
  };

  it('o NUCLEO não depende de nada', () => {
    expect(MODULOS.NUCLEO.dependeDe).toEqual([]);
  });

  it.each(CODIGOS.filter((c) => c !== 'NUCLEO'))(
    '%s depende exactamente do que o ADR diz (o NUCLEO explícito é indiferente)',
    (c) => {
      expect(semNucleo(MODULOS[c].dependeDe)).toEqual([...ESPERADAS[c]].sort());
    },
  );

  it('toda a dependência é um código do catálogo, sem repetidos nem auto-dependência', () => {
    for (const d of definicoes()) {
      for (const dep of d.dependeDe) expect(CODIGOS, `${d.codigo} → ${dep}`).toContain(dep);
      expect(new Set(d.dependeDe).size, `${d.codigo}: dependências repetidas`).toBe(d.dependeDe.length);
      expect(d.dependeDe, `${d.codigo} depende de si próprio`).not.toContain(d.codigo);
    }
  });

  it('o grafo de dependências é acíclico', () => {
    const estado = new Map<CodigoModulo, 'a-visitar' | 'feito'>();
    const ciclo: CodigoModulo[] = [];
    const visitar = (m: CodigoModulo, caminho: CodigoModulo[]): boolean => {
      if (estado.get(m) === 'feito') return false;
      if (estado.get(m) === 'a-visitar') {
        ciclo.push(...caminho, m);
        return true;
      }
      estado.set(m, 'a-visitar');
      for (const d of MODULOS[m].dependeDe) if (visitar(d, [...caminho, m])) return true;
      estado.set(m, 'feito');
      return false;
    };
    for (const c of CODIGOS) visitar(c, []);
    expect(ciclo, `ciclo: ${ciclo.join(' → ')}`).toEqual([]);
  });
});

describe('catálogo de módulos — integrações opcionais (ADR-0051 §1)', () => {
  const LINHAS: { de: CodigoModulo; com: CodigoModulo; tipo: 'escrita' | 'leitura' | 'apresentacao' }[] = [
    { de: 'FATURACAO', com: 'CAIXA', tipo: 'escrita' },
    { de: 'NUCLEO', com: 'CAIXA', tipo: 'escrita' },
    { de: 'RH', com: 'CAIXA', tipo: 'escrita' },
    { de: 'CAIXA', com: 'VENDAS_POS', tipo: 'escrita' },
    { de: 'NUCLEO', com: 'FATURACAO', tipo: 'leitura' },
    { de: 'TESOURARIA', com: 'FATURACAO', tipo: 'leitura' },
    { de: 'TESOURARIA', com: 'CAIXA', tipo: 'leitura' },
    { de: 'TESOURARIA', com: 'RH', tipo: 'leitura' },
    { de: 'RH', com: 'VENDAS_POS', tipo: 'leitura' },
    { de: 'FATURACAO', com: 'VENDAS_POS', tipo: 'leitura' },
  ];

  it.each(LINHAS)('$de → $com ($tipo) está declarada em integracoesOpcionais', ({ de, com, tipo }) => {
    const lista = MODULOS[de].integracoesOpcionais ?? [];
    expect(lista.some((i: { com: CodigoModulo; tipo: string }) => i.com === com && i.tipo === tipo)).toBe(true);
  });

  /**
   * Linha «ANALYTICS e `/dashboard` → todos | apresentação» do §1, derivada do código (iteração 2 do 1.1-v),
   * não do «todos» genérico: um módulo-fonte é aquele cujos modelos a secção de KPI lê. Modelos do NUCLEO
   * (`contaPagar`, `produto`, `cliente`, `user`) não criam integração.
   *
   * ANALYTICS — `kpi*Impl` de `src/server/services/plataforma/analytics.service.ts`:
   *   VENDAS_POS  venda (l. 59, 68, 78), comissao (l. 88)
   *   INVENTARIO  saldoStock (l. 121), movimentoStock (l. 137, 143)
   *   COMPRAS     pedidoCompra (l. 177, 185)
   *   CAIXA       sessaoCaixa (l. 238), movimentoCaixa (l. 243, 264, 273)
   *   RH          colaborador (l. 318), registoAssiduidade (l. 319), solicitacaoFerias (l. 322)
   *   PROJETOS    projeto (l. 323), timesheet (l. 324)
   *   TICKETS     ticket (l. 358, 361, 368)
   *   TRANSPORTE  viatura (l. 375–377), atividade (l. 378)
   *   TESOURARIA  movimentoBancario reconciliado (l. 282–283, `reconciliacaoRatio`) — reconciliação bancária, ADR §1
   *
   * NUCLEO (`/dashboard`) — os campos que `src/app/dashboard/page.tsx` mostra, vindos de `dashboardGeralImpl`
   * (analytics.service.ts l. 403), e o `ChecklistOnboarding` (page.tsx l. 184):
   *   VENDAS_POS  dados.vendas.* (page.tsx l. 67, 73) ← venda
   *   INVENTARIO  dados.stock.* (l. 83, 87) ← saldoStock
   *   COMPRAS     dados.compras.pedidosPendentes (l. 92) ← pedidoCompra
   *   CAIXA       dados.financas.resultadoLiquido / saldoCaixaAtual (l. 98, 102) ← movimentoCaixa, sessaoCaixa
   *   RH          dados.rh.* (l. 120, 121) ← colaborador, registoAssiduidade
   *   TICKETS     dados.operacoes.ticket* (l. 126, 127, 132) ← ticket
   *   FATURACAO   checklist-onboarding.tsx l. 44 (fatura.count)
   * PROJETOS e TRANSPORTE são calculados por `dashboardGeralImpl` mas o `/dashboard` não os mostra: não entram.
   */
  const APRESENTACAO: Partial<Record<CodigoModulo, readonly CodigoModulo[]>> = {
    ANALYTICS: ['VENDAS_POS', 'INVENTARIO', 'COMPRAS', 'CAIXA', 'RH', 'PROJETOS', 'TICKETS', 'TRANSPORTE', 'TESOURARIA'],
    NUCLEO: ['VENDAS_POS', 'INVENTARIO', 'COMPRAS', 'CAIXA', 'RH', 'TICKETS', 'FATURACAO'],
  };

  it.each(Object.entries(APRESENTACAO) as [CodigoModulo, readonly CodigoModulo[]][])(
    '%s: as integrações de apresentação são exactamente os módulos-fonte que as suas secções de KPI lêem',
    (de, fontes) => {
      const declaradas = (MODULOS[de].integracoesOpcionais ?? [])
        .filter((i: { tipo: string }) => i.tipo === 'apresentacao')
        .map((i: { com: CodigoModulo }) => i.com)
        .sort();
      expect(declaradas).toEqual([...fontes].sort());
    },
  );

  it('só ANALYTICS e NUCLEO (/dashboard) declaram integrações de apresentação', () => {
    const outros = definicoes()
      .filter((d) => d.codigo !== 'ANALYTICS' && d.codigo !== 'NUCLEO')
      .filter((d) => (d.integracoesOpcionais ?? []).some((i: { tipo: string }) => i.tipo === 'apresentacao'))
      .map((d) => d.codigo);
    expect(outros).toEqual([]);
  });

  it('uma integração opcional aponta para um código válido, outro módulo, e nunca é dependência dura', () => {
    for (const d of definicoes()) {
      for (const i of d.integracoesOpcionais ?? []) {
        expect(CODIGOS, `${d.codigo} → ${i.com}`).toContain(i.com);
        expect(i.com, `${d.codigo} integra consigo próprio`).not.toBe(d.codigo);
        expect(d.dependeDe, `${d.codigo} → ${i.com} é integração e dependência ao mesmo tempo`).not.toContain(i.com);
        expect(i.descricao.trim().length, `${d.codigo} → ${i.com}: descrição vazia`).toBeGreaterThan(0);
      }
    }
  });
});

/** O dono de cada permissão segundo a tabela do ADR §1, escrito à parte da implementação. */
function donoPeloADR(code: string): CodigoModulo | null {
  const seg = code.split(':');
  const comeca = (...p: string[]) => p.every((s, i) => seg[i] === s);
  if (comeca('financas', 'tesouraria') || comeca('financas', 'conciliar') || comeca('financas', 'banca', 'reconciliacao')) {
    return 'TESOURARIA';
  }
  if (comeca('compras', 'conta-pagar') || comeca('compras', 'pagamento')) return 'NUCLEO';
  const porPrimeiro: Record<string, CodigoModulo> = {
    core_tenancy: 'NUCLEO',
    admin: 'NUCLEO',
    assinatura: 'NUCLEO',
    clientes: 'NUCLEO',
    fornecedores: 'NUCLEO',
    produtos: 'NUCLEO',
    financas: 'NUCLEO',
    faturacao: 'FATURACAO',
    inventario: 'INVENTARIO',
    ativos: 'ATIVOS',
    caixa: 'CAIXA',
    vendas: 'VENDAS_POS',
    pos: 'VENDAS_POS',
    comissoes: 'VENDAS_POS',
    compras: 'COMPRAS',
    servicos: 'SERVICOS',
    rh: 'RH',
    projetos: 'PROJETOS',
    producao: 'PRODUCAO',
    transporte: 'TRANSPORTE',
    tickets: 'TICKETS',
    analytics: 'ANALYTICS',
  };
  return porPrimeiro[seg[0]] ?? null;
}

describe('moduloDaPermissao — I8 (ADR-0051 §1, §4)', () => {
  it('toda a permissão do catálogo RBAC resolve para um módulo (nunca «núcleo por omissão» por falta de prefixo)', () => {
    const semModulo = PERMISSIONS.map((p) => p.code).filter((c) => moduloDaPermissao(c) === null);
    expect(semModulo).toEqual([]);
  });

  it('toda a permissão do catálogo RBAC cai no módulo que a tabela do ADR lhe dá', () => {
    const divergentes = PERMISSIONS.map((p) => p.code)
      .map((c) => ({ code: c, obtido: moduloDaPermissao(c), esperado: donoPeloADR(c) }))
      .filter((x) => x.obtido !== x.esperado);
    expect(divergentes).toEqual([]);
  });

  it('nenhum prefixo de permissão aparece em dois módulos (nem repetido no mesmo)', () => {
    const todos = definicoes().flatMap((d) => [...d.prefixosPermissao]);
    const repetidos = todos.filter((p, i) => todos.indexOf(p) !== i);
    expect(repetidos).toEqual([]);
  });

  it('nenhum prefixo de rota aparece em dois módulos (nem repetido no mesmo)', () => {
    const todos = definicoes().flatMap((d) => [...d.prefixosRota]);
    const repetidos = todos.filter((p, i) => todos.indexOf(p) !== i);
    expect(repetidos).toEqual([]);
  });

  it.each<[string, CodigoModulo | null]>([
    ['financas:tesouraria:leitura', 'TESOURARIA'],
    ['financas:tesouraria:escrita', 'TESOURARIA'],
    ['financas:banca:reconciliacao', 'TESOURARIA'],
    ['financas:conciliar', 'TESOURARIA'],
    ['financas:banca:escrita', 'NUCLEO'],
    ['financas:banca:contas:leitura', 'NUCLEO'],
    ['financas:ver', 'NUCLEO'],
    ['compras:conta-pagar:criar', 'NUCLEO'],
    ['compras:pagamento:registar', 'NUCLEO'],
    ['compras:ver', 'COMPRAS'],
    ['caixa:operar', 'CAIXA'],
    ['comissoes:gerir', 'VENDAS_POS'],
    ['pos:operar', 'VENDAS_POS'],
    ['vendas:ver', 'VENDAS_POS'],
    ['servicos:ver', 'SERVICOS'],
    ['ativos:read', 'ATIVOS'],
    ['inventario:ver', 'INVENTARIO'],
    ['faturacao:ver', 'FATURACAO'],
    ['analytics:ver', 'ANALYTICS'],
    ['core_tenancy:modulos:configurar', 'NUCLEO'],
    ['admin:ver_auditoria', 'NUCLEO'],
    ['assinatura:ver', 'NUCLEO'],
    // por SEGMENTO: um prefixo não casa com um pedaço de segmento
    ['financasx:ver', null],
    ['financas:tesourariax', 'NUCLEO'],
    ['compras:conta-pagarx', 'COMPRAS'],
    ['desconhecido:ver', null],
  ])('moduloDaPermissao(%j) → %j', (code, esperado) => {
    expect(moduloDaPermissao(code)).toBe(esperado);
  });
});

describe('moduloDaRota (ADR-0051 §1)', () => {
  it.each<[string, CodigoModulo | null]>([
    ['/contabilidade/reconciliacao/regras', 'TESOURARIA'],
    ['/contabilidade/reconciliacao', 'TESOURARIA'],
    ['/contabilidade/balancete', 'NUCLEO'],
    ['/contabilidade', 'NUCLEO'],
    ['/inventario/ativos/abc', 'ATIVOS'],
    ['/inventario/amortizacao', 'ATIVOS'],
    ['/inventario/abate', 'ATIVOS'],
    ['/inventario/manutencao', 'ATIVOS'],
    ['/inventario/contagens', 'INVENTARIO'],
    ['/inventario', 'INVENTARIO'],
    ['/fornecedores/contas-pagar', 'NUCLEO'],
    ['/fornecedores', 'NUCLEO'],
    ['/caixa', 'CAIXA'],
    ['/servicos/x', 'SERVICOS'],
    ['/tesouraria', 'TESOURARIA'],
    ['/dashboard', 'NUCLEO'],
    ['/core-tenancy/utilizadores', 'NUCLEO'],
    ['/definicoes/modulos', 'NUCLEO'],
    ['/clientes', 'NUCLEO'],
    ['/produtos', 'NUCLEO'],
    ['/faturacao/series', 'FATURACAO'],
    ['/vendas', 'VENDAS_POS'],
    ['/pos', 'VENDAS_POS'],
    ['/compras/requisicoes', 'COMPRAS'],
    ['/rh', 'RH'],
    ['/projetos', 'PROJETOS'],
    ['/producao', 'PRODUCAO'],
    ['/transporte', 'TRANSPORTE'],
    ['/tickets', 'TICKETS'],
    ['/analytics', 'ANALYTICS'],
    // por SEGMENTO, e ignora query, fragmento e barra final
    ['/inventariox', null],
    ['/inventario/ativosx', 'INVENTARIO'],
    ['/inventario/ativos/', 'ATIVOS'],
    ['/contabilidade/reconciliacao?periodo=3', 'TESOURARIA'],
    ['/contabilidade/reconciliacao#topo', 'TESOURARIA'],
    // centro de notificações é transversal (decisão do orquestrador, iteração 2 do 1.1-v)
    ['/notificacoes', 'NUCLEO'],
    // #717 (emenda ao ADR-0051 §Rotas): `/stock` é do INVENTARIO; `/procurement` continua fora
    // (só redireccionamentos para /compras)
    ['/stock', 'INVENTARIO'],
    ['/stock/reposicao', 'INVENTARIO'],
    ['/stockx', null],
    ['/procurement', null],
  ])('moduloDaRota(%j) → %j', (caminho, esperado) => {
    expect(moduloDaRota(caminho)).toBe(esperado);
  });

  it('toda a chave de PERMISSAO_POR_ROTA resolve para um módulo', () => {
    const semModulo = Object.keys(PERMISSAO_POR_ROTA).filter((r) => moduloDaRota(r) === null);
    expect(semModulo).toEqual([]);
  });
});

describe('pré-condições de desligar e acções de encerramento (ADR-0051 §5, §6)', () => {
  const PRE: Partial<Record<CodigoModulo, readonly string[]>> = {
    CAIXA: ['SESSAO_CAIXA_ABERTA'],
    TESOURARIA: ['RECONCILIACAO_EM_ANDAMENTO'],
    VENDAS_POS: ['RESERVAS_STOCK_ACTIVAS'],
    PRODUCAO: ['RESERVAS_STOCK_ACTIVAS'],
  };
  const ENCERRAMENTO: Partial<Record<CodigoModulo, readonly string[]>> = {
    CAIXA: ['cancelarSessaoCaixa', 'fecharSessaoCaixa'],
    TESOURARIA: ['cancelarPeriodoAction', 'fecharPeriodoAction'],
    VENDAS_POS: ['cancelarEncomenda', 'cancelarVenda'],
    PRODUCAO: ['cancelarOrdemProducao'],
  };

  it.each(CODIGOS)('%s: preCondicoesDesligar exactas', (c) => {
    expect([...(MODULOS[c].preCondicoesDesligar ?? [])].sort()).toEqual([...(PRE[c] ?? [])].sort());
  });

  it.each(CODIGOS)('%s: accoesDeEncerramento exactas', (c) => {
    expect([...(MODULOS[c].accoesDeEncerramento ?? [])].sort()).toEqual([...(ENCERRAMENTO[c] ?? [])].sort());
  });

  it('um módulo tem pré-condição de desligar ⇔ tem acção de encerramento', () => {
    for (const d of definicoes()) {
      const temPre = (d.preCondicoesDesligar ?? []).length > 0;
      const temEnc = (d.accoesDeEncerramento ?? []).length > 0;
      expect({ modulo: d.codigo, temEncerramento: temEnc }).toEqual({ modulo: d.codigo, temEncerramento: temPre });
    }
  });

  it('o NUCLEO não tem pré-condições nem acções de encerramento (não se desliga)', () => {
    expect(MODULOS.NUCLEO.preCondicoesDesligar ?? []).toEqual([]);
    expect(MODULOS.NUCLEO.accoesDeEncerramento ?? []).toEqual([]);
  });
});

describe('src/lib/modulos.ts é client-safe (ADR-0051 §1)', () => {
  // Os comentários saem antes da verificação: «sem `server-only`» num comentário (como o de
  // `permissoes-rotas.ts`) não é import nem directiva.
  it('existe e, fora dos comentários, não contém server-only nem use client', () => {
    expect(existsSync(FICHEIRO_MODULOS), FICHEIRO_MODULOS).toBe(true);
    const fonte = readFileSync(FICHEIRO_MODULOS, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(fonte).not.toMatch(/server-only/);
    expect(fonte).not.toMatch(/['"]use client['"]/);
  });
});
