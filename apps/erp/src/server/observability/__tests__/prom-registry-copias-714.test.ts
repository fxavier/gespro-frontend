/**
 * ORÁCULO — issue #714: um só registo Prometheus por PROCESSO.
 *
 * Escrito pelo VERIFICADOR. NUNCA `vitest -u`; um agente de implementação que
 * altere este ficheiro é BLOCKER.
 *
 * O Turbopack duplica `prom-registry` entre o chunk do instrumentation hook e os
 * das rotas (módulos distintos, cada um com o seu `new Registry()`). Com o hook em
 * `src/`, as sondas escreviam no registo da cópia do hook e o `/api/metrics` lia o
 * da sua cópia: `valkey_available 0` para sempre, com o Valkey de pé (provado no
 * standalone). Aqui, duas cópias = dois carregamentos do módulo com
 * `vi.resetModules()` pelo meio.
 */
import { describe, it, expect, vi } from 'vitest';

type Copia = typeof import('../prom-registry');

async function novaCopia(): Promise<Copia> {
  vi.resetModules();
  return import('../prom-registry');
}

describe('#714 — duas cópias do prom-registry partilham o mesmo registo', () => {
  it('as duas cópias são módulos distintos mas exportam o MESMO registry', async () => {
    const a = await novaCopia();
    const b = await novaCopia();
    expect(a, 'o resetModules não produziu uma segunda cópia — o oráculo não prova nada').not.toBe(b);
    expect(b.registry).toBe(a.registry);
  });

  it('um set no valkeyAvailable da cópia A aparece no registry.metrics() da cópia B', async () => {
    const a = await novaCopia();
    const b = await novaCopia();

    a.valkeyAvailable.set(0);
    expect(await b.registry.metrics()).toMatch(/^valkey_available\{service="gespro"\} 0$/m);

    a.valkeyAvailable.set(1);
    const texto = await b.registry.metrics();
    expect(texto).toMatch(/^valkey_available\{service="gespro"\} 1$/m);
    // uma só série: nada de métricas duplicadas no registo partilhado
    expect(texto.match(/^valkey_available\{/gm)).toHaveLength(1);

    a.keycloakAvailable.set(1);
    expect(await b.registry.metrics()).toMatch(/^keycloak_available\{service="gespro"\} 1$/m);
  });

  it('carregar uma terceira cópia não rebenta (métrica já registada) nem repõe os valores', async () => {
    const a = await novaCopia();
    a.valkeyAvailable.set(1);
    const c = await novaCopia();
    expect(c.valkeyAvailable).toBe(a.valkeyAvailable);
    expect(await c.registry.metrics()).toMatch(/^valkey_available\{service="gespro"\} 1$/m);
    // métricas de processo registadas uma só vez
    expect((await c.registry.metrics()).match(/^# HELP process_cpu_user_seconds_total /gm)).toHaveLength(1);
  });
});
