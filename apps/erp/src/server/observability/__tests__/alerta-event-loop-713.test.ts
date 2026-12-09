/**
 * ORÁCULO — alerta de event loop bloqueado (#713, PERF-06), escrito pelo VERIFICADOR.
 * NUNCA `vitest -u`; um agente de implementação que altere este ficheiro é BLOCKER.
 *
 * Critério de aceitação da issue: «a métrica de event-loop lag existe». Prova-se nos dois lados:
 *  - o `/api/metrics` (o `registry` do prom-client) expõe `nodejs_eventloop_lag_p99_seconds`;
 *  - `infra/local/observabilidade/alerts/rules.yaml` é YAML válido e tem a regra
 *    `gespro-event-loop-bloqueado` sobre ESSA métrica, do job `gespro-erp`, por instância, com
 *    limiar 0,2 s, `for: 5m`, severidade `warning`, e a condição C ligada à consulta A.
 *
 * O parser de YAML é o `js-yaml` que o lockfile já traz pela cadeia `eslint` →
 * `@eslint/eslintrc` (não há parser declarado no `apps/erp`); resolve-se por essa cadeia para
 * não apanhar por acaso um `node_modules` fora do repositório.
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { registry } from '@/server/observability/prom-registry';

function jsYaml(): { load: (s: string) => unknown } {
  const doEslint = createRequire(createRequire(import.meta.url).resolve('eslint/package.json'));
  const doEslintrc = createRequire(doEslint.resolve('@eslint/eslintrc/package.json'));
  return doEslintrc('js-yaml') as { load: (s: string) => unknown };
}

const RULES = path.resolve(process.cwd(), '../../infra/local/observabilidade/alerts/rules.yaml');

type Regra = {
  uid: string;
  condition: string;
  for: string;
  labels: Record<string, string>;
  data: Array<{ refId: string; datasourceUid: string; model: Record<string, unknown> }>;
  annotations: Record<string, string>;
};

function regras(): Regra[] {
  const doc = jsYaml().load(readFileSync(RULES, 'utf8')) as { apiVersion: number; groups: Array<{ rules: Regra[] }> };
  expect(doc.apiVersion).toBe(1);
  return doc.groups.flatMap((g) => g.rules);
}

describe('alerta gespro-event-loop-bloqueado', () => {
  it('rules.yaml é YAML válido e os uid são únicos', () => {
    const rs = regras();
    expect(rs.length).toBeGreaterThan(0);
    const uids = rs.map((r) => r.uid);
    expect(new Set(uids).size).toBe(uids.length);
  });

  it('a regra existe com a expressão, o limiar e a janela certos', () => {
    const r = regras().find((x) => x.uid === 'gespro-event-loop-bloqueado');
    expect(r, 'regra gespro-event-loop-bloqueado').toBeDefined();
    const a = r!.data.find((d) => d.refId === 'A')!;
    const c = r!.data.find((d) => d.refId === 'C')!;
    expect(a.datasourceUid).toBe('prometheus');
    const expr = String(a.model.expr).replace(/\s+/g, '');
    expect(expr).toBe('maxby(instance)(nodejs_eventloop_lag_p99_seconds{job="gespro-erp"})>0.2');
    expect(r!.condition).toBe('C');
    expect(c.datasourceUid).toBe('__expr__');
    expect(JSON.stringify(c.model)).toContain('"params":["A"]');
    expect(r!.for).toBe('5m');
    expect(r!.labels.severity).toBe('warning');
    expect(r!.annotations.summary).toMatch(/event loop/i);
  });

  it('a métrica que a regra lê existe no registo exposto em /api/metrics', async () => {
    const texto = await registry.metrics();
    expect(texto).toMatch(/^nodejs_eventloop_lag_p99_seconds\{[^}]*service="gespro"/m);
  });
});
