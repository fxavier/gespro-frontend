/**
 * Cenário 6 — Exportação XLSX (ADR-0018 §3: «50 000 linhas»).
 *
 * ACHADO IMPORTANTE (documentado no handoff): a superfície de exportação
 * actual está limitada a LIMITE_LINHAS = 5 000
 * (src/server/services/plataforma/export.service.ts) e o registry só tem três
 * módulos (clientes, producao-ordens, cliente-historico). O cenário de
 * «50 000 linhas» do ADR é IMPOSSÍVEL contra o código actual — medimos o
 * tecto real (5 000 linhas via cliente-historico) e entregamos o achado ao
 * orquestrador. O seed dá ao cliente-alvo 6 000 transacções para garantir que
 * o tecto é atingido.
 *
 * SLO provisório: leitura pesada p95 < 3 000 ms (memória e tempo de pedido).
 *
 * RITMO (#694): as exportações passam pelo `exportLimiter` — 10 pedidos por
 * minuto por utilizador e por rota (`/api/export/[modulo]`, as duas
 * exportações daqui partilham a chave). Com 5 VUs em ciclo fechado, ~98 % dos
 * pedidos levavam 429 e o cenário media o limitador, não o XLSX. A campanha
 * corre por isso a ritmo fixo ABAIXO do tecto (`constant-arrival-rate`):
 * EXPORT_ITER_MIN iterações/minuto × 2 pedidos (omissão 3 → 6 pedidos/min,
 * com folga para o desvio dos tempos de resposta).
 * Mede-se a latência de UMA exportação, não a vazão — a vazão por utilizador é
 * a que o limitador decide. Não se afrouxa o limitador para a carga.
 */
import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL, carregarManifesto, opcoesCarga } from '../lib/util.js';
import { garantirSessao, iniciarSessao } from '../lib/session.js';

const { tenant } = carregarManifesto(
  open(__ENV.SEED_MANIFEST || '../../.generated/seed-manifest.json'),
);

// Iterações por minuto: 2 exportações cada; o tecto do limitador é 10/min.
const ITER_MIN = Number(__ENV.EXPORT_ITER_MIN || 3);
if (ITER_MIN * 2 > 10) {
  throw new Error(`EXPORT_ITER_MIN=${ITER_MIN} dá ${ITER_MIN * 2} exportações/min — o limitador corta acima de 10`);
}

const carga =
  (__ENV.PROFILE || 'smoke') === 'baseline'
    ? {
        scenarios: {
          export_xlsx: {
            executor: 'constant-arrival-rate',
            rate: ITER_MIN,
            timeUnit: '1m',
            duration: __ENV.DURATION || '300s',
            preAllocatedVUs: Number(__ENV.VUS || 2),
          },
        },
      }
    : opcoesCarga();

export const options = Object.assign(carga, {
  thresholds: {
    'http_req_duration{operation:export_xlsx}': ['p(95)<3000'],
    'http_req_failed{operation:export_xlsx}': ['rate<0.001'],
    checks: ['rate>0.99'],
  },
});

const naoLimitado = { 'sem 429 do limitador': (r) => r.status !== 429 };

export function setup() {
  return iniciarSessao(tenant);
}

export default function (data) {
  const sessao = garantirSessao(data);

  // Tecto actual da exportação: 5 000 linhas de histórico de um cliente.
  const r1 = http.get(
    `${BASE_URL}/api/export/cliente-historico?formato=xlsx&clienteId=${tenant.clienteExportId}`,
    { headers: sessao, tags: { operation: 'export_xlsx' } },
  );
  check(r1, {
    ...naoLimitado,
    'export 200': (r) => r.status === 200,
    'é xlsx': (r) => String(r.headers['Content-Type'] || '').indexOf('spreadsheet') !== -1,
  });

  // Exportação da carteira de clientes (2 000 linhas).
  const r2 = http.get(`${BASE_URL}/api/export/clientes?formato=xlsx`, {
    headers: sessao,
    tags: { operation: 'export_xlsx' },
  });
  check(r2, { ...naoLimitado, 'export clientes 200': (r) => r.status === 200 });
}
