/**
 * Issue #733 (RES-04) — o transporte SMTP nasce com tectos explícitos.
 *
 * O `smtp.ts` carrega o nodemailer por `require` dinâmico, que o `vi.mock` não intercepta. Espia-se
 * então o `createTransport` no PRÓPRIO módulo CJS em cache, que é o objecto que esse `require` devolve.
 * Nenhuma ligação é aberta: o transportador devolvido é um duplo.
 */
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nodemailer = createRequire(import.meta.url)('nodemailer') as {
  createTransport: (...a: unknown[]) => unknown;
};

beforeEach(() => {
  vi.resetModules(); // o transportador é singleton por módulo
  process.env.SMTP_HOST = 'smtp.exemplo.mz';
  process.env.SMTP_PORT = '587';
  process.env.SMTP_USER = 'utilizador';
  process.env.SMTP_PASS = 'segredo';
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.SMTP_HOST;
  delete process.env.SMTP_PORT;
  delete process.env.SMTP_USER;
  delete process.env.SMTP_PASS;
});

describe('#733 — SMTP com tectos de tempo', () => {
  it('createTransport recebe connectionTimeout/greetingTimeout 10 s e socketTimeout 30 s', async () => {
    const sendMail = vi.fn(async () => ({}));
    const espia = vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail });

    const { smtpEmailProvider } = await import('../smtp');
    await smtpEmailProvider.enviar({ para: 'a@demo.mz', assunto: 'x', html: '<p>x</p>' });

    expect(espia).toHaveBeenCalledTimes(1);
    expect(espia.mock.calls[0][0]).toMatchObject({
      host: 'smtp.exemplo.mz',
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
    });
    expect(sendMail).toHaveBeenCalledTimes(1);
  });
});
