/**
 * #738 (SEC-04) — as duas portas de credenciais partilham o limite.
 *
 * Exercita as DUAS portas reais — o `authorize` de `@/lib/auth` (capturado da
 * configuração dada ao `NextAuth`, como no #552) e a action
 * `mudarPalavraPasse` — com o limitador REAL em memória e `limite-login.ts`
 * real. Só se dobram o Keycloak (`autenticarPorPalavraPasse`) e os
 * `headers()` do Next. O número de chamadas ao Keycloak é a medida: um pedido
 * travado pelo limite nunca lá chega.
 *
 * Cada caso usa IPs e e-mails próprios — o limitador em memória é do módulo e
 * dura o ficheiro inteiro.
 *
 * Critérios (issue #738 e adenda ao ADR-0029):
 *   (a) 11 pedidos à mudança, do mesmo IP, com e-mails diferentes: o 11.º é
 *       recusado sem chegar ao Keycloak.
 *   (b) as falhas da mudança contam nos baldes do login, e vice-versa — por IP
 *       e por conta.
 *   (c) mudança: palavra-passe errada e conta desactivada dão a mesma resposta.
 *   (d) anti-DoS: com o balde da conta cheio, o IP que falhou contra ela fica
 *       travado e um IP limpo chega ao Keycloak.
 *   (e) com o IP `unknown` (`TRUSTED_PROXY_HOPS=0`) volta o bloqueio por conta.
 *   (f) indisponibilidade do Keycloak não conta como falha.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.hoisted(() => {
  process.env.RATE_LIMIT_DRIVER = 'memory';
  delete process.env.TRUSTED_PROXY_HOPS;
});

const capturado = vi.hoisted(() => ({ config: null as any }));
const pedido = vi.hoisted(() => ({ headers: new Headers() }));
const autenticar = vi.hoisted(() => vi.fn());

vi.mock('next-auth', () => {
  class CredentialsSignin extends Error {
    code = 'credentials';
  }
  return {
    default: (config: unknown) => {
      capturado.config = typeof config === 'function' ? (config as () => unknown)() : config;
      return { handlers: {}, auth: async () => null, signIn: async () => {}, signOut: async () => {} };
    },
    CredentialsSignin,
  };
});
vi.mock('next-auth/providers/credentials', () => ({ default: (c: unknown) => c }));
vi.mock('next/headers', () => ({ headers: async () => pedido.headers }));
vi.mock('@/server/db/client', () => ({ prismaBase: {} }));
vi.mock('@/server/auth/direct-grant', () => ({
  autenticarPorPalavraPasse: autenticar,
  emailVerificadoDoToken: () => true,
  plataformaAdminDoToken: () => false,
}));
vi.mock('@/server/auth/keycloak', async (original) => ({
  ...(await original<typeof import('@/server/auth/keycloak')>()),
  procurarPorEmail: vi.fn(async () => ({ id: 'sub-dono' })),
  definirPalavraPasse: vi.fn(async () => undefined),
}));
vi.mock('@/server/observability/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

await import('@/lib/auth');
const { mudarPalavraPasse } = await import('@/app/(auth)/auth/mudar-palavra-passe/actions');
const { verificarLimiteLogin } = await import('@/server/security/limite-login');

/** O proxy de confiança acrescenta o IP real à direita; o 1.º valor é forjável. */
function cabecalhos(ip: string): Headers {
  return new Headers({ 'x-forwarded-for': `198.51.100.250, ${ip}` });
}

async function mudar(ip: string, email: string) {
  pedido.headers = cabecalhos(ip);
  return mudarPalavraPasse({
    identificador: email,
    actual: 'Provisoria-errada-1',
    nova: 'UmaNovaSegura-2026',
    confirmacao: 'UmaNovaSegura-2026',
  });
}

/** Devolve o código da recusa (ou `'ok'`). */
async function login(ip: string, email: string): Promise<string> {
  const provider = capturado.config.providers[0];
  const req = new Request('http://localhost/api/auth/callback/credentials', {
    headers: cabecalhos(ip),
  });
  try {
    await provider.authorize({ identificador: email, palavraPasse: 'errada-123' }, req);
    return 'ok';
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
}

const LIMITADO = /Demasiadas tentativas/;

beforeEach(() => {
  autenticar.mockReset();
  autenticar.mockResolvedValue({ ok: false, motivo: 'credenciais' });
});

describe('#738 (a) — mudança de palavra-passe com limite por IP', () => {
  it('11 pedidos do mesmo IP com e-mails diferentes: o 11.º é recusado sem chegar ao Keycloak', async () => {
    const ip = '41.220.1.1';
    for (let i = 0; i < 10; i++) {
      const r = await mudar(ip, `spray-a-${i}@exemplo.mz`);
      expect(r.ok).toBe(false);
      expect((r as { erro: string }).erro).not.toMatch(LIMITADO);
    }
    const r11 = await mudar(ip, 'spray-a-10@exemplo.mz');
    expect(r11.ok).toBe(false);
    expect((r11 as { erro: string }).erro).toMatch(LIMITADO);
    expect(autenticar).toHaveBeenCalledTimes(10);
  });

  it('outro IP real não é afectado', async () => {
    const r = await mudar('41.220.1.2', 'spray-a-99@exemplo.mz');
    expect((r as { erro: string }).erro).not.toMatch(LIMITADO);
    expect(autenticar).toHaveBeenCalledTimes(1);
  });
});

describe('#738 (b) — mudança e login partilham os baldes', () => {
  it('10 falhas na mudança travam o login do mesmo IP', async () => {
    const ip = '41.220.2.1';
    for (let i = 0; i < 10; i++) await mudar(ip, `cruz-b1-${i}@exemplo.mz`);
    expect(autenticar).toHaveBeenCalledTimes(10);

    expect(await login(ip, 'cruz-b1-novo@exemplo.mz')).toBe('credenciais');
    expect(autenticar).toHaveBeenCalledTimes(10);
  });

  it('10 falhas no login travam a mudança do mesmo IP', async () => {
    const ip = '41.220.2.2';
    for (let i = 0; i < 10; i++) await login(ip, `cruz-b2-${i}@exemplo.mz`);
    expect(autenticar).toHaveBeenCalledTimes(10);

    const r = await mudar(ip, 'cruz-b2-novo@exemplo.mz');
    expect((r as { erro: string }).erro).toMatch(LIMITADO);
    expect(autenticar).toHaveBeenCalledTimes(10);
  });

  it('5 + 5 nas duas portas a partir do mesmo IP: o 11.º, em qualquer delas, é travado', async () => {
    const ip = '41.220.2.3';
    for (let i = 0; i < 5; i++) await mudar(ip, `cruz-b3-m${i}@exemplo.mz`);
    for (let i = 0; i < 5; i++) await login(ip, `cruz-b3-l${i}@exemplo.mz`);
    expect(autenticar).toHaveBeenCalledTimes(10);

    expect(await login(ip, 'cruz-b3-x@exemplo.mz')).toBe('credenciais');
    expect((await mudar(ip, 'cruz-b3-y@exemplo.mz') as { erro: string }).erro).toMatch(LIMITADO);
    expect(autenticar).toHaveBeenCalledTimes(10);
  });

  it('o balde da conta também é o mesmo: 5 falhas pela mudança + 5 pelo login, de IPs distintos', async () => {
    const conta = 'Vitima-B4@Exemplo.mz'; // caixa diferente: a chave normaliza
    for (let i = 0; i < 5; i++) await mudar(`41.220.3.${i + 1}`, conta);
    for (let i = 0; i < 5; i++) await login(`41.220.4.${i + 1}`, conta.toLowerCase());
    expect(autenticar).toHaveBeenCalledTimes(10);

    // O IP que falhou pela MUDANÇA fica travado no LOGIN, e vice-versa.
    expect(await login('41.220.3.1', conta)).toBe('credenciais');
    expect((await mudar('41.220.4.1', conta) as { erro: string }).erro).toMatch(LIMITADO);
    expect(autenticar).toHaveBeenCalledTimes(10);
  });
});

describe('#738 (c) — resposta uniforme na mudança', () => {
  it('palavra-passe errada e conta desactivada dão exactamente a mesma resposta', async () => {
    autenticar.mockResolvedValueOnce({ ok: false, motivo: 'credenciais' });
    const errada = await mudar('41.220.5.1', 'uniforme-c1@exemplo.mz');
    autenticar.mockResolvedValueOnce({ ok: false, motivo: 'conta-desactivada' });
    const desactivada = await mudar('41.220.5.2', 'uniforme-c2@exemplo.mz');

    expect(errada.ok).toBe(false);
    expect(desactivada).toEqual(errada);
    expect(JSON.stringify(desactivada)).not.toMatch(/desactivad|desativad|administrador/i);
  });

  it('o convite por concluir continua distinto (#185), e só ele', async () => {
    autenticar.mockResolvedValueOnce({ ok: false, motivo: 'convite-por-concluir' });
    const convite = await mudar('41.220.5.3', 'uniforme-c3@exemplo.mz');
    expect((convite as { erro: string }).erro).toMatch(/convite/i);
  });
});

describe('#738 (d) — o balde da conta não tranca o dono lá fora', () => {
  it('conta com 10 falhas de 10 IPs: o IP que falhou fica travado, um IP limpo chega ao Keycloak', async () => {
    const vitima = 'admin-d@exemplo.mz';
    for (let i = 0; i < 10; i++) await login(`41.220.6.${i + 1}`, vitima);
    expect(autenticar).toHaveBeenCalledTimes(10);

    // Atacante que já falhou contra a vítima: travado nas duas portas.
    expect(await login('41.220.6.1', vitima)).toBe('credenciais');
    expect((await mudar('41.220.6.2', vitima) as { erro: string }).erro).toMatch(LIMITADO);
    expect(autenticar).toHaveBeenCalledTimes(10);

    // O dono, de um IP sem falhas contra a conta, entra com a palavra-passe certa.
    autenticar.mockResolvedValueOnce({ ok: false, motivo: 'conta-por-activar' });
    expect(await mudar('41.220.7.1', vitima)).toEqual({ ok: true });
    expect(await login('41.220.7.2', vitima)).toBe('credenciais'); // chegou ao Keycloak
    expect(autenticar).toHaveBeenCalledTimes(12);
  });

  it('a verificação diz porConta só para o IP que falhou', async () => {
    const vitima = 'admin-d2@exemplo.mz';
    for (let i = 0; i < 10; i++) await login(`41.220.8.${i + 1}`, vitima);
    expect(await verificarLimiteLogin('41.220.8.3', vitima)).toMatchObject({
      limitado: true,
      porConta: true,
      porIp: false,
    });
    expect(await verificarLimiteLogin('41.220.9.9', vitima)).toMatchObject({
      limitado: false,
      porConta: false,
    });
  });
});

describe('#738 (f) — Keycloak indisponível não conta', () => {
  it('20 indisponibilidades do mesmo IP contra a mesma conta, nas duas portas: o 21.º chega ao Keycloak', async () => {
    autenticar.mockResolvedValue({ ok: false, motivo: 'indisponivel' });
    const ip = '41.220.10.1';
    const conta = 'indisp-f@exemplo.mz';
    for (let i = 0; i < 10; i++) {
      const r = await mudar(ip, conta);
      expect((r as { erro: string }).erro).toMatch(/não respondeu/);
      expect(await login(ip, conta)).toBe('indisponivel');
    }
    expect(await login(ip, conta)).toBe('indisponivel');
    expect(autenticar).toHaveBeenCalledTimes(21);
    expect(await verificarLimiteLogin(ip, conta)).toMatchObject({ limitado: false });
  });
});

// Último: enche o balde global `unknown::login`.
describe('#738 (e) — IP desconhecido degenera no bloqueio por conta', () => {
  it('com TRUSTED_PROXY_HOPS=0, 10 falhas contra uma conta travam-na para qualquer origem', async () => {
    process.env.TRUSTED_PROXY_HOPS = '0';
    try {
      const vitima = 'unknown-e@exemplo.mz';
      for (let i = 0; i < 10; i++) await login(`41.220.11.${i + 1}`, vitima);
      expect(autenticar).toHaveBeenCalledTimes(10);

      // Qualquer origem (o XFF é ignorado): travada, sem tocar no Keycloak.
      expect(await login('41.220.12.1', vitima)).toBe('credenciais');
      expect((await mudar('41.220.12.2', vitima) as { erro: string }).erro).toMatch(LIMITADO);
      expect(autenticar).toHaveBeenCalledTimes(10);
      expect(await verificarLimiteLogin('unknown', vitima)).toMatchObject({
        limitado: true,
        porConta: true,
      });
    } finally {
      delete process.env.TRUSTED_PROXY_HOPS;
    }
  });
});
