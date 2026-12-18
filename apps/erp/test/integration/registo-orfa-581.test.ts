/**
 * Teste de integração — identidade órfã de um 5xx no registo público (#581).
 *
 * Postgres real e efémero (Testcontainers); Keycloak dublado em memória, como
 * em `registo-publico.test.ts`. O provisionamento é o real, com um interruptor
 * que o faz falhar UMA vez com um erro inesperado (não `AppError`) — o ramo
 * que, de propósito (ADR-0013 §3), mantém a identidade no realm.
 *
 * Critérios de aceitação da #581:
 *   1. Repetir com a mesma chave e o mesmo corpo conclui o registo, sem
 *      duplicar a identidade.
 *   2. Outra chave, ou outro corpo (outra palavra-passe), continua a dar
 *      `EMAIL_JA_REGISTADO`/`IDEMPOTENCY_KEY_REUTILIZADA` e zero
 *      `definirPalavraPasse` nesse `sub`.
 *
 * Requer Docker. Com `SKIP_INTEGRATION=true` todos os testes saltam.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

const kc = vi.hoisted(() => {
  const identidades = new Map<string, { sub: string; senha?: string }>();
  let seq = 0;
  return {
    identidades,
    falharProvisionamento: { valor: false },
    garantirUtilizador: vi.fn(async (input: { email: string }) => {
      const existente = identidades.get(input.email);
      if (existente) return { sub: existente.sub, criado: false };
      seq += 1;
      const sub = `kc-581-${seq}-${Date.now()}`;
      identidades.set(input.email, { sub });
      return { sub, criado: true };
    }),
    definirPalavraPasse: vi.fn(async (sub: string, senha: string) => {
      for (const [, u] of identidades) if (u.sub === sub) u.senha = senha;
    }),
    eliminarUtilizador: vi.fn(async (sub: string) => {
      for (const [email, u] of identidades) if (u.sub === sub) identidades.delete(email);
    }),
  };
});

vi.mock('@/server/auth/keycloak', () => ({
  garantirUtilizador: kc.garantirUtilizador,
  definirPalavraPasse: kc.definirPalavraPasse,
  eliminarUtilizador: kc.eliminarUtilizador,
}));

vi.mock('@/server/services/plataforma/tenant-provisioning.service', async () => {
  const real = await vi.importActual<
    typeof import('@/server/services/plataforma/tenant-provisioning.service')
  >('@/server/services/plataforma/tenant-provisioning.service');
  return {
    ...real,
    provisionarTenant: vi.fn(async (...args: Parameters<typeof real.provisionarTenant>) => {
      if (kc.falharProvisionamento.valor) {
        kc.falharProvisionamento.valor = false;
        // Erro cru, não `AppError`: é o ramo «não se sabe se comprometeu».
        throw new Error("Can't reach database server (P1001)");
      }
      return real.provisionarTenant(...args);
    }),
  };
});

vi.mock('@/server/services/plataforma/assinatura.service', () => ({
  criarSubscricaoTrial: vi.fn(async () => ({ criada: false })),
}));

function corpo(nuit: string, email: string, senha = 'orfa-reclamada-2026') {
  return {
    empresa: { nome: `Padaria ${nuit}, Lda`, nuit },
    admin: { nome: 'Ana Sitoe', email },
    senha,
    confirmacao: senha,
    planoId: 'PROFISSIONAL',
    provincia: 'Maputo Cidade',
    captchaToken: 'dev',
    aceitaTermos: true,
  };
}

let contador = 0;
function ip() {
  contador += 1;
  return `41.58.1.${(contador % 200) + 1}`;
}

describe.skipIf(skip)('Registo público — órfã de um 5xx (#581)', () => {
  let registarTenant: typeof import('@/server/provisioning/registo-publico').registarTenant;
  let db: typeof import('@/server/db/client').prismaBase;

  beforeAll(async () => {
    process.env.CAPTCHA_PROVIDER = 'none';
    ({ registarTenant } = await import('@/server/provisioning/registo-publico'));
    ({ prismaBase: db } = await import('@/server/db/client'));
  });

  afterAll(async () => {
    if (db) await db.$disconnect();
  });

  beforeEach(() => {
    kc.falharProvisionamento.valor = false;
    kc.identidades.clear();
    vi.clearAllMocks();
  });

  /** Primeira tentativa: o Keycloak cria a identidade, o Postgres falha (5xx). */
  async function primeiraTentativaCom5xx(nuit: string, email: string, chave: string) {
    kc.falharProvisionamento.valor = true;
    const r = await registarTenant(corpo(nuit, email), { ip: ip(), idempotencyKey: chave });
    expect(r).toMatchObject({ ok: false, code: 'ERRO_INTERNO', estado: 500 });
    // A órfã ficou (ADR-0013 §3), e a chave guarda o `sub` que este pedido criou.
    const orfa = kc.identidades.get(email);
    expect(orfa).toBeDefined();
    const linha = await db.chaveIdempotencia.findUnique({ where: { chave } });
    expect(linha?.estado).toBe('FALHADA');
    expect(linha?.keycloakSubCriado).toBe(orfa!.sub);
    expect(await db.tenant.count({ where: { nuit } })).toBe(0);
    return orfa!.sub;
  }

  it('mesma chave e mesmo corpo: reclama a órfã e conclui, sem duplicar a identidade', async () => {
    const nuit = await nuitUnico(db);
    const email = `ana+${nuit}@padaria.mz`;
    const chave = `chave-581-retoma-${nuit}`;
    const sub = await primeiraTentativaCom5xx(nuit, email, chave);

    const r = await registarTenant(corpo(nuit, email), { ip: ip(), idempotencyKey: chave });

    expect(r).toMatchObject({ ok: true, repetido: false, sub });
    expect(await db.tenant.count({ where: { nuit } })).toBe(1);
    const user = await db.user.findFirst({ where: { email }, select: { keycloakSub: true } });
    expect(user?.keycloakSub).toBe(sub);
    expect(kc.identidades.size).toBe(1);
    expect(kc.identidades.get(email)?.sub).toBe(sub);
    expect((await db.chaveIdempotencia.findUnique({ where: { chave } }))?.estado).toBe(
      'CONCLUIDA',
    );
  });

  it('outra chave com o mesmo corpo: EMAIL_JA_REGISTADO e zero credencial na órfã', async () => {
    const nuit = await nuitUnico(db);
    const email = `ana+${nuit}@padaria.mz`;
    const sub = await primeiraTentativaCom5xx(nuit, email, `chave-581-a-${nuit}`);
    kc.definirPalavraPasse.mockClear();

    const r = await registarTenant(corpo(nuit, email), {
      ip: ip(),
      idempotencyKey: `chave-581-b-${nuit}`,
    });

    expect(r).toMatchObject({ ok: false, code: 'EMAIL_JA_REGISTADO', estado: 409 });
    expect(kc.definirPalavraPasse.mock.calls.some(([s]) => s === sub)).toBe(false);
    expect(await db.tenant.count({ where: { nuit } })).toBe(0);
  });

  it('mesma chave com outra palavra-passe: recusada e zero credencial na órfã', async () => {
    const nuit = await nuitUnico(db);
    const email = `ana+${nuit}@padaria.mz`;
    const chave = `chave-581-outra-senha-${nuit}`;
    const sub = await primeiraTentativaCom5xx(nuit, email, chave);
    kc.definirPalavraPasse.mockClear();

    const r = await registarTenant(corpo(nuit, email, 'atacante-tenta-2026'), {
      ip: ip(),
      idempotencyKey: chave,
    });

    expect(r.ok).toBe(false);
    expect(kc.definirPalavraPasse.mock.calls.some(([s]) => s === sub)).toBe(false);
    expect(kc.identidades.get(email)?.senha).toBe('orfa-reclamada-2026');
    expect(await db.tenant.count({ where: { nuit } })).toBe(0);
  });

  it('a órfã foi substituída por outra identidade: a mesma chave já não reclama', async () => {
    const nuit = await nuitUnico(db);
    const email = `ana+${nuit}@padaria.mz`;
    const chave = `chave-581-substituida-${nuit}`;
    await primeiraTentativaCom5xx(nuit, email, chave);
    // Runbook aplicado (órfã apagada) e outra pessoa registou o e-mail no realm.
    kc.identidades.set(email, { sub: 'kc-outra-pessoa' });
    kc.definirPalavraPasse.mockClear();

    const r = await registarTenant(corpo(nuit, email), { ip: ip(), idempotencyKey: chave });

    expect(r).toMatchObject({ ok: false, code: 'EMAIL_JA_REGISTADO' });
    expect(kc.definirPalavraPasse).not.toHaveBeenCalled();
    expect(await db.tenant.count({ where: { nuit } })).toBe(0);
  });
});
