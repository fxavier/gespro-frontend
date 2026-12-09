/**
 * Issue #733 (RES-04) — tectos de tempo nas chamadas ao Keycloak.
 *
 * (a) Com um Keycloak que aceita a ligação e nunca responde, a renovação e o login têm de cair em
 *     `indisponivel` dentro do tecto OIDC (3 s), e não ao fim dos 300 s do undici.
 *     O `fetch` dobrado nunca resolve, mas respeita o `signal` como o real: quando o sinal aborta,
 *     rejeita com `signal.reason` (o `DOMException` TimeoutError do `AbortSignal.timeout`).
 *     Sem `signal`, fica pendurado para sempre — e o teste estoura o tecto do vitest.
 *
 *     TEMPO REAL, não fake timers: o `AbortSignal.timeout` do Node arma um temporizador INTERNO
 *     (não o `globalThis.setTimeout`), e o `vi.useFakeTimers()` + `advanceTimersByTimeAsync(4000)`
 *     deixa o sinal por abortar (sondado em 2026-12-08). Mede-se então o tempo de parede:
 *     ≥ 2,9 s (o tecto é mesmo de ~3 s, não um abort imediato) e ≤ 3,5 s (critério da issue).
 *
 * (b) Sentinela estática: nenhum `fetch(` em `src/server/auth/*.ts` sem `signal` nas opções.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/server/observability/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { renovarTokens, TECTO_OIDC_MS, TECTO_ADMIN_MS, __limparCacheAdminToken } from '../keycloak';
import { autenticarPorPalavraPasse } from '../direct-grant';

/** Keycloak que aceita a ligação e nunca responde; só o `signal` o desprende. */
const fetchPendurado = vi.fn(
  (_url: unknown, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const s = init?.signal;
      if (!s) return; // sem signal: pendurado para sempre, como o fetch real sem tecto
      if (s.aborted) return reject(s.reason);
      s.addEventListener('abort', () => reject(s.reason), { once: true });
    }),
);
vi.stubGlobal('fetch', fetchPendurado);

beforeEach(() => {
  fetchPendurado.mockClear();
  __limparCacheAdminToken();
  process.env.KEYCLOAK_ISSUER = 'http://localhost:8081/realms/gespro';
  delete process.env.KEYCLOAK_ISSUER_INTERNO;
  process.env.KEYCLOAK_CLIENT_ID = 'gespro-erp';
  process.env.KEYCLOAK_CLIENT_SECRET = 'segredo-do-cliente';
});

describe('#733 — tectos exportados', () => {
  it('OIDC 3 s e Admin API 5 s', () => {
    expect(TECTO_OIDC_MS).toBe(3_000);
    expect(TECTO_ADMIN_MS).toBe(5_000);
  });
});

describe('#733 — Keycloak pendurado conta como indisponível dentro do tecto', () => {
  it('renovarTokens → { ok:false, motivo:"indisponivel" } em ≤ 3,5 s', { timeout: 6_000 }, async () => {
    const t0 = performance.now();
    const r = await renovarTokens('refresh-qualquer');
    const ms = performance.now() - t0;

    expect(r).toEqual({ ok: false, motivo: 'indisponivel' });
    expect(fetchPendurado).toHaveBeenCalledTimes(1);
    expect(ms).toBeGreaterThanOrEqual(2_900);
    expect(ms).toBeLessThanOrEqual(3_500);
  });

  it('login (direct grant) → { ok:false, motivo:"indisponivel" } em ≤ 3,5 s', { timeout: 6_000 }, async () => {
    const t0 = performance.now();
    const r = await autenticarPorPalavraPasse('admin@demo.mz', 'palavra-passe');
    const ms = performance.now() - t0;

    expect(r).toEqual({ ok: false, motivo: 'indisponivel' });
    expect(fetchPendurado).toHaveBeenCalledTimes(1);
    expect(ms).toBeGreaterThanOrEqual(2_900);
    expect(ms).toBeLessThanOrEqual(3_500);
  });
});

// ---------------------------------------------------------------------------
// (b) Sentinela estática
// ---------------------------------------------------------------------------

const DIR_AUTH = join(__dirname, '..');

/** Texto dos argumentos de cada `fetch(` (parênteses equilibrados), com a linha onde começa. */
function chamadasFetch(fonte: string): { linha: number; args: string }[] {
  const out: { linha: number; args: string }[] = [];
  const re = /(?<![\w.$])fetch\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(fonte))) {
    const inicio = m.index + m[0].length;
    let prof = 1;
    let i = inicio;
    for (; i < fonte.length && prof > 0; i++) {
      if (fonte[i] === '(') prof++;
      else if (fonte[i] === ')') prof--;
    }
    out.push({ linha: fonte.slice(0, m.index).split('\n').length, args: fonte.slice(inicio, i - 1) });
  }
  return out;
}

describe('#733 — sentinela: todo o fetch de src/server/auth leva signal', () => {
  const ficheiros = readdirSync(DIR_AUTH).filter((f) => f.endsWith('.ts'));

  it('o extractor vê chamadas e reconhece a ausência de signal', () => {
    expect(chamadasFetch('await fetch(url, { method: "POST" })')).toHaveLength(1);
    expect(chamadasFetch('fetchAdmin(x); adminFetch(y); obj.fetch(z)')).toHaveLength(0);
    expect(chamadasFetch('fetch(u, { signal: s, body: f(a) })')[0].args).toMatch(/\bsignal\b/);
  });

  it('há chamadas fetch para vigiar (o glob não ficou vazio)', () => {
    const total = ficheiros.flatMap((f) => chamadasFetch(readFileSync(join(DIR_AUTH, f), 'utf8')));
    expect(total.length).toBeGreaterThan(0);
  });

  it('nenhuma chamada sem `signal` no objecto de opções', () => {
    const semSignal = ficheiros.flatMap((f) =>
      chamadasFetch(readFileSync(join(DIR_AUTH, f), 'utf8'))
        .filter((c) => !/\bsignal\s*:/.test(c.args))
        .map((c) => `${f}:${c.linha}`),
    );
    expect(semSignal).toEqual([]);
  });
});
