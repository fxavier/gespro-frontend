/**
 * Critério (b) do #713 (PERF-06): o POS p95 degrada no máximo 20 % com um balancete
 * PDF de 3000 linhas a ser gerado em paralelo.
 *
 * Um só script, três modos, para que a carga do POS seja IGUAL em todos:
 *   PDF=0 (omissão) — só o POS: a linha de base.
 *   PDF=um          — o POS e UM balancete em PDF, pedido aos 30 s (a letra do critério).
 *   PDF=1           — o POS e, ao lado, um VU que pede o balancete em PDF sem parar (esforço:
 *                     há sempre um PDF em layout durante a corrida inteira).
 *
 * O POS é o mesmo pedido do `pos-venda.js` (Server Action `criarVenda`). O PDF é
 * `GET /api/contabilidade/balancete/export?formato=pdf&zeradas=1`; para ter 3000 linhas, o tenant
 * leva antes as contas de `perf/sql/balancete-3000-linhas.sql` (o seed de volume não as
 * cria — mudaria os outros cenários). O limitador de exportação (10/min por utilizador e
 * rota) quase não morde: cada PDF de 3000 linhas leva vários segundos; um 429 espera o
 * `Retry-After`.
 *
 * Compara-se o `p(95)` de `http_req_duration{operation:pos_venda}` entre modos (3 corridas
 * de cada, alternadas — o ruído do anfitrião é grande). Como correr e as medições: perf/README.md, secção «#713».
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { BASE_URL, carregarManifesto, cuidLike, chave } from '../lib/util.js';
import { garantirSessao, iniciarSessao } from '../lib/session.js';
import { chamarAction } from '../lib/actions.js';

const { tenant } = carregarManifesto(open(__ENV.SEED_MANIFEST || '../../.generated/seed-manifest.json'));
const acoes = JSON.parse(open(__ENV.ACTIONS_MAP || '../../.generated/actions.json'));

const MODO_PDF = __ENV.PDF || '0';
const DURACAO = __ENV.DURATION || '120s';

const scenarios = {
  pos: { executor: 'constant-vus', exec: 'pos', vus: Number(__ENV.VUS || 10), duration: DURACAO },
};
if (MODO_PDF === 'um') {
  scenarios.pdf = { executor: 'shared-iterations', exec: 'pdf', vus: 1, iterations: 1, startTime: '30s', maxDuration: '180s' };
} else if (MODO_PDF === '1') {
  scenarios.pdf = { executor: 'constant-vus', exec: 'pdf', vus: Number(__ENV.PDF_VUS || 1), duration: DURACAO };
}

export const options = {
  scenarios,
  thresholds: {
    'http_req_duration{operation:pos_venda}': ['p(95)<1500'],
    'http_req_failed{operation:pos_venda}': ['rate<0.001'],
    'checks{scenario:pos}': ['rate>0.999'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max', 'count'],
};

export function setup() {
  return iniciarSessao(tenant);
}

export function pos(data) {
  const sessao = garantirSessao(data);
  const p1 = cuidLike(chave(tenant.slug, 'produto', 1 + (__ITER % 40)));
  const p2 = cuidLike(chave(tenant.slug, 'produto', 41 + (__ITER % 9)));
  chamarAction(
    acoes,
    'criarVenda',
    '/pos',
    {
      origem: 'POS',
      vendedorId: tenant.adminUserId,
      sessaoPOSId: tenant.sessaoPOSId,
      sessaoCaixaId: tenant.sessaoCaixaId,
      localizacaoOrigemId: tenant.localizacaoLojaId,
      itens: [
        { produtoId: p1, nomeProduto: 'Produto Perf A', quantidade: 1, precoUnitario: 100.0, desconto: 0, taxaIva: 0.16 },
        { produtoId: p2, nomeProduto: 'Produto Perf B', quantidade: 2, precoUnitario: 250.0, desconto: 0, taxaIva: 0.16 },
      ],
      pagamentos: [{ tipo: 'DINHEIRO', valor: 696.0 }],
    },
    { operation: 'pos_venda' },
    sessao,
  );
  sleep(0.5);
}

export function pdf(data) {
  const r = http.get(`${BASE_URL}/api/contabilidade/balancete/export?formato=pdf&zeradas=1`, {
    headers: garantirSessao(data),
    tags: { operation: 'balancete_pdf' },
    timeout: '180s',
  });
  // O limitador de exportação (10/min por utilizador e rota) só morde se o PDF for rápido;
  // nesse caso espera-se o que ele pede, para não medir um ciclo de 429.
  if (r.status === 429) {
    sleep(Number(r.headers['Retry-After'] || 5));
    return;
  }
  check(r, {
    'pdf 200': (x) => x.status === 200,
    'é pdf': (x) => String(x.headers['Content-Type'] || '').indexOf('application/pdf') !== -1,
  }, { operation: 'balancete_pdf' });
}
