/**
 * Issue #727 (CMP-09) — o registo público prova a aceitação dos Termos.
 *
 * Contrato:
 *   T1 um registo concluído por `registarTenant` grava `Tenant.termosVersao === TERMOS_VERSAO`
 *      e um `Tenant.termosAceitesEm` entre o instante antes e o instante depois da chamada;
 *   T2 um corpo sem `aceitaTermos`, ou com `false`, é recusado com erro de campo em
 *      `aceitaTermos` (422 VALIDACAO) e não cria `Tenant` nem identidade;
 *   T3 o tenant criado pela plataforma — `tenantAdminService.criar` ou `provisionarTenant`
 *      sem `termosVersao` — fica com as duas colunas a `null`: ninguém aceitou nada.
 *
 * Como confirmar que vale: tirar `termosVersao: TERMOS_VERSAO` da chamada a
 * `provisionarTenant` em `src/server/provisioning/registo-publico.ts`. T1 acende.
 *
 * Postgres real e efémero (Testcontainers); o Keycloak é dobrado em memória.
 * Requer Docker. Com `SKIP_INTEGRATION=true` todos os testes saltam.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

const kc = vi.hoisted(() => {
  const identidades = new Map<string, { sub: string }>();
  return {
    identidades,
    procurarPorEmail: vi.fn(async (email: string) => {
      const u = identidades.get(email);
      return u ? { id: u.sub, email } : null;
    }),
    garantirUtilizador: vi.fn(async (input: { email: string }) => {
      const existente = identidades.get(input.email);
      if (existente) return { sub: existente.sub, criado: false };
      const sub = `kc-727-${identidades.size + 1}-${Date.now()}`;
      identidades.set(input.email, { sub });
      return { sub, criado: true };
    }),
    definirPalavraPasse: vi.fn(async () => {}),
    eliminarUtilizador: vi.fn(async (sub: string) => {
      for (const [email, u] of identidades) if (u.sub === sub) identidades.delete(email);
    }),
  };
});

vi.mock('@/server/auth/keycloak', () => ({
  procurarPorEmail: kc.procurarPorEmail,
  garantirUtilizador: kc.garantirUtilizador,
  definirPalavraPasse: kc.definirPalavraPasse,
  eliminarUtilizador: kc.eliminarUtilizador,
}));

// O trial no Stripe é efeito externo best-effort — fora do âmbito deste teste.
vi.mock('@/server/services/plataforma/assinatura.service', () => ({
  criarSubscricaoTrial: vi.fn(async () => ({ criada: false })),
}));

const SENHA = 'termos-aceites-727';
const TS = Date.now();
let seq = 0;

function corpo(nuit: string, email: string): Record<string, unknown> {
  return {
    empresa: { nome: `Termos 727 ${nuit}, Lda`, nuit },
    admin: { nome: 'Ana Termos', email },
    senha: SENHA,
    confirmacao: SENHA,
    planoId: 'PROFISSIONAL',
    provincia: 'Maputo Cidade',
    captchaToken: 'dev',
    aceitaTermos: true,
  };
}

function contexto() {
  seq += 1;
  return { ip: `41.72.7.${seq}`, idempotencyKey: `chave-727-${TS}-${seq}` };
}

describe.skipIf(skip)('#727 — aceitação dos Termos no Tenant', () => {
  let registarTenant: typeof import('@/server/provisioning/registo-publico').registarTenant;
  let provisionarTenant: typeof import('@/server/services/plataforma/tenant-provisioning.service').provisionarTenant;
  let tenantAdminService: typeof import('@/server/services/plataforma/tenant-admin.service').tenantAdminService;
  let TERMOS_VERSAO: string;
  let db: typeof import('@/server/db/client').prismaBase;

  beforeAll(async () => {
    process.env.CAPTCHA_PROVIDER = 'none';
    ({ registarTenant } = await import('@/server/provisioning/registo-publico'));
    ({ provisionarTenant } = await import('@/server/services/plataforma/tenant-provisioning.service'));
    ({ tenantAdminService } = await import('@/server/services/plataforma/tenant-admin.service'));
    ({ TERMOS_VERSAO } = await import('@/lib/termos'));
    ({ prismaBase: db } = await import('@/server/db/client'));
  });

  afterAll(async () => {
    if (db) await db.$disconnect();
  });

  it('T1 — o registo concluído grava a versão dos Termos e o instante da aceitação', async () => {
    const nuit = await nuitUnico(db);
    const email = `termos-727.${TS}.${nuit}@exemplo.mz`;

    const antes = new Date();
    const r = await registarTenant(corpo(nuit, email), contexto());
    const depois = new Date();

    expect(r.ok, JSON.stringify(r)).toBe(true);
    const t = await db.tenant.findFirst({
      where: { nuit },
      select: { termosVersao: true, termosAceitesEm: true },
    });
    expect(t).not.toBeNull();
    expect(t!.termosVersao).toBe(TERMOS_VERSAO);
    expect(t!.termosAceitesEm).toBeInstanceOf(Date);
    expect(t!.termosAceitesEm!.getTime()).toBeGreaterThanOrEqual(antes.getTime());
    expect(t!.termosAceitesEm!.getTime()).toBeLessThanOrEqual(depois.getTime());
  });

  for (const [caso, mexer] of [
    ['sem `aceitaTermos`', (c: Record<string, unknown>) => void delete c.aceitaTermos],
    ['com `aceitaTermos: false`', (c: Record<string, unknown>) => void (c.aceitaTermos = false)],
  ] as const) {
    it(`T2 — ${caso}: recusa com erro no campo e não cria Tenant`, async () => {
      const nuit = await nuitUnico(db);
      const email = `termos-727-recusa.${TS}.${nuit}@exemplo.mz`;
      const c = corpo(nuit, email);
      mexer(c);
      const chamadasKc = kc.garantirUtilizador.mock.calls.length;

      const r = await registarTenant(c, contexto());

      expect(r.ok).toBe(false);
      if (r.ok) throw new Error('esperava recusa');
      expect(r.code).toBe('VALIDACAO');
      expect(r.estado).toBe(422);
      const campos = (r.detalhes as { fieldErrors: Record<string, string[] | undefined> }).fieldErrors;
      expect(Object.keys(campos)).toEqual(['aceitaTermos']);
      expect(campos.aceitaTermos?.length).toBeGreaterThan(0);

      expect(await db.tenant.count({ where: { nuit } })).toBe(0);
      expect(await db.user.count({ where: { email } })).toBe(0);
      expect(kc.garantirUtilizador.mock.calls.length).toBe(chamadasKc);
    });
  }

  it('T3a — `provisionarTenant` sem `termosVersao` deixa as duas colunas a null', async () => {
    const nuit = await nuitUnico(db);
    const r = await provisionarTenant({
      empresa: { nome: `Contrato 727 ${nuit}, Lda`, nuit },
      admin: { nome: 'Admin Contrato', email: `contrato-727.${TS}.${nuit}@exemplo.mz` },
      keycloakSub: `kc-727-contrato-${TS}-${nuit}`,
      planoId: 'PROFISSIONAL',
      provincia: 'Maputo Cidade',
    });

    const t = await db.tenant.findFirst({
      where: { id: r.tenantId },
      select: { termosVersao: true, termosAceitesEm: true },
    });
    expect(t).toEqual({ termosVersao: null, termosAceitesEm: null });
  });

  it('T3b — `tenantAdminService.criar` (plataforma) deixa as duas colunas a null', async () => {
    const nuit = await nuitUnico(db);
    const criado = await tenantAdminService.criar(
      {
        nome: `Plataforma 727 ${nuit}`,
        slug: `plat-727-${nuit}`,
        nuit,
        planoAssinatura: 'BASICO',
      } as Parameters<typeof tenantAdminService.criar>[0],
      { keycloakSub: `kc-plat-727-${TS}` },
    );

    const t = await db.tenant.findFirst({
      where: { id: criado.id },
      select: { termosVersao: true, termosAceitesEm: true },
    });
    expect(t).toEqual({ termosVersao: null, termosAceitesEm: null });
  });
});
