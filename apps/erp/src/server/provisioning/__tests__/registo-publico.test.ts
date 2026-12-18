/**
 * Testes de `registarTenant()` — a fronteira pública partilhada pelo Route
 * Handler `POST /api/publico/registo` e pelo ecrã `/registo` do ERP.
 *
 * O que aqui se fixa é o que o ADR-0031 mudou e o que ele NÃO pode deixar
 * regredir: a identidade nasce sem `VERIFY_EMAIL`, a palavra-passe é escrita
 * antes de haver tenant em Postgres, e uma falha nessa escrita não deixa lixo
 * meio-criado. O envelope HTTP é testado noutro sítio
 * (`src/app/api/publico/__tests__/registo-handler.test.ts`) — aqui não há
 * `Request` nem `Response`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  provisionarTenant: vi.fn(),
  criarSubscricaoTrial: vi.fn(),
  verificarCaptcha: vi.fn(),
  reservarChave: vi.fn(),
  concluirChave: vi.fn(),
  falharChave: vi.fn(),
  registarSubCriado: vi.fn(),
  esquecerSubCriado: vi.fn(),
  consumir: vi.fn(),
  garantirUtilizador: vi.fn(),
  definirPalavraPasse: vi.fn(),
  eliminarUtilizador: vi.fn(),
  userFindFirst: vi.fn(),
}));

vi.mock('@/server/services/plataforma/tenant-provisioning.service', () => ({
  provisionarTenant: mocks.provisionarTenant,
  MENSAGEM_EMAIL_JA_REGISTADO: 'mensagem-email-ja-registado',
}));
vi.mock('@/server/services/plataforma/assinatura.service', () => ({
  criarSubscricaoTrial: mocks.criarSubscricaoTrial,
}));
vi.mock('@/server/security/captcha', () => ({ verificarCaptcha: mocks.verificarCaptcha }));
vi.mock('@/server/security/rate-limiter', () => ({
  registoLimiter: { consume: mocks.consumir },
}));
vi.mock('@/server/provisioning/idempotencia', async () => {
  const real = await vi.importActual<typeof import('@/server/provisioning/idempotencia')>(
    '@/server/provisioning/idempotencia',
  );
  return {
    fingerprintDe: real.fingerprintDe,
    reservarChave: mocks.reservarChave,
    concluirChave: mocks.concluirChave,
    falharChave: mocks.falharChave,
    registarSubCriado: mocks.registarSubCriado,
    // #914: a decisão de apagar passou para `libertarSubCriado`, que tranca a
    // chave numa transacção. O dublê reproduz o contrato — `false` se houver
    // `User` a referenciar o `sub`, senão esquece-o na chave e devolve `true`
    // — e a tranca prova-se em `test/integration/registo-orfa-corrida-914`.
    libertarSubCriado: vi.fn(async (chave: string) => {
      if (await mocks.userFindFirst()) return false;
      await mocks.esquecerSubCriado(chave);
      return true;
    }),
    reporSubCriado: vi.fn(),
    exigirSubDaChaveNaTx: vi.fn(),
    CODIGO_REGISTO_RETOMADO: real.CODIGO_REGISTO_RETOMADO,
  };
});
// `prismaBase` só é tocado pelo guarda-costas do apagamento (e nunca no
// caminho feliz) — daí o dublê mínimo.
vi.mock('@/server/db/client', () => ({
  prismaBase: {
    user: { findFirst: mocks.userFindFirst },
  },
}));
vi.mock('@/server/auth/keycloak', () => ({
  garantirUtilizador: mocks.garantirUtilizador,
  definirPalavraPasse: mocks.definirPalavraPasse,
  eliminarUtilizador: mocks.eliminarUtilizador,
}));

import { BusinessRuleError } from '@/lib/errors';
import { logger } from '@/server/observability/logger';
import { CORPO_ILEGIVEL, registarTenant } from '../registo-publico';

const SENHA = 'padaria-ana-2026';

const CORPO_VALIDO = {
  empresa: { nome: 'Padaria Ana, Lda', nuit: '400123456' },
  admin: { nome: 'Ana Sitoe', email: 'ana@padaria.mz' },
  senha: SENHA,
  confirmacao: SENHA,
  planoId: 'PROFISSIONAL',
  provincia: 'Maputo Cidade',
  captchaToken: 'ok',
  aceitaTermos: true,
};

const CONTEXTO = { ip: '41.0.0.1', idempotencyKey: '11111111-2222-3333-4444-555555555555' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.consumir.mockResolvedValue({ limited: false, remaining: 4, retryAfterSec: 0 });
  mocks.reservarChave.mockResolvedValue({ tipo: 'NOVA' });
  mocks.verificarCaptcha.mockResolvedValue({ valido: true });
  mocks.garantirUtilizador.mockResolvedValue({ sub: 'kc-sub-ana', criado: true });
  mocks.userFindFirst.mockResolvedValue(null);
  mocks.definirPalavraPasse.mockResolvedValue(undefined);
  mocks.eliminarUtilizador.mockResolvedValue(undefined);
  mocks.provisionarTenant.mockResolvedValue({
    tenantId: 'tenant-1',
    tenantSlug: 'padaria-ana-lda',
    userId: 'user-1',
    keycloakSub: 'kc-sub-ana',
    adminEmail: 'ana@padaria.mz',
    adminNome: 'Ana Sitoe',
    notificacaoBoasVindasId: 'notif-1',
  });
  mocks.criarSubscricaoTrial.mockResolvedValue({ criada: true });
});

describe('resultado discriminado', () => {
  it('sucesso devolve tenantSlug, sub e email — o que o signIn e a verificação precisam', async () => {
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({
      ok: true,
      tenantSlug: 'padaria-ana-lda',
      sub: 'kc-sub-ana',
      email: 'ana@padaria.mz',
      repetido: false,
    });
  });

  it('a palavra-passe não sai no resultado', async () => {
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(JSON.stringify(r)).not.toContain(SENHA);
  });

  it('reentrega idempotente devolve repetido: true com o corpo gravado', async () => {
    mocks.reservarChave.mockResolvedValue({
      tipo: 'REPETIDA',
      resposta: {
        tenantSlug: 'padaria-ana-lda',
        mensagem: 'corpo-original',
        sub: 'kc-sub-ana',
        email: 'ana@padaria.mz',
      },
    });
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({
      ok: true,
      repetido: true,
      tenantSlug: 'padaria-ana-lda',
      mensagem: 'corpo-original',
      sub: 'kc-sub-ana',
    });
    expect(mocks.garantirUtilizador).not.toHaveBeenCalled();
    expect(mocks.provisionarTenant).not.toHaveBeenCalled();
  });
});

describe('ordem das defesas', () => {
  it('limite por IP responde antes de a chave ser sequer lida', async () => {
    mocks.consumir.mockResolvedValue({ limited: true, remaining: 0, retryAfterSec: 120 });
    const r = await registarTenant(CORPO_VALIDO, { ip: '41.0.0.1', idempotencyKey: '' });
    expect(r).toMatchObject({ ok: false, estado: 429, retryAfterSec: 120 });
    expect(mocks.reservarChave).not.toHaveBeenCalled();
  });

  it('chave em falta é recusada antes de olhar para o corpo', async () => {
    const r = await registarTenant(CORPO_ILEGIVEL, { ip: '41.0.0.1', idempotencyKey: 'curta' });
    expect(r).toMatchObject({ ok: false, code: 'IDEMPOTENCY_KEY_OBRIGATORIA', estado: 400 });
  });

  it('corpo ilegível é JSON_INVALIDO, e não um erro de validação', async () => {
    const r = await registarTenant(CORPO_ILEGIVEL, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'JSON_INVALIDO', estado: 400 });
  });

  it('captcha recusado não chega ao Keycloak e liberta a chave', async () => {
    mocks.verificarCaptcha.mockResolvedValue({ valido: false, motivo: 'captcha_invalido' });
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'CAPTCHA_INVALIDO', estado: 403 });
    expect(mocks.garantirUtilizador).not.toHaveBeenCalled();
    expect(mocks.falharChave).toHaveBeenCalled();
  });
});

describe('validação da palavra-passe (ADR-0031, mesma regra do ADR-0030)', () => {
  it('recusa com menos de 10 caracteres', async () => {
    const r = await registarTenant(
      { ...CORPO_VALIDO, senha: 'curta1', confirmacao: 'curta1' },
      CONTEXTO,
    );
    expect(r).toMatchObject({ ok: false, code: 'VALIDACAO', estado: 422 });
  });

  it('recusa quando a confirmação não coincide', async () => {
    const r = await registarTenant({ ...CORPO_VALIDO, confirmacao: 'outra-coisa-10' }, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'VALIDACAO' });
    const detalhes = (r as { detalhes: { fieldErrors: Record<string, string[]> } }).detalhes;
    expect(detalhes.fieldErrors.confirmacao).toBeTruthy();
  });

  it('recusa quando não há palavra-passe nenhuma — o campo é obrigatório', async () => {
    const { senha: _s, confirmacao: _c, ...semSenha } = CORPO_VALIDO;
    const r = await registarTenant(semSenha, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'VALIDACAO' });
    expect(mocks.garantirUtilizador).not.toHaveBeenCalled();
  });
});

describe('identidade — regressão do defeito que o ADR-0031 corrige', () => {
  /**
   * Este é o teste que impede o regresso do defeito. Com `VERIFY_EMAIL`
   * pendente o Direct Access Grant recusa a sessão, e o registo deixa de dar
   * entrada nenhuma — que é a razão de o ADR-0031 existir.
   */
  it('NUNCA cria a identidade com VERIFY_EMAIL: `accoes: []` e e-mail por verificar', async () => {
    await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(mocks.garantirUtilizador).toHaveBeenCalledWith({
      email: 'ana@padaria.mz',
      nome: 'Ana Sitoe',
      accoes: [],
      emailVerificado: false,
    });
    expect(JSON.stringify(mocks.garantirUtilizador.mock.calls)).not.toContain('VERIFY_EMAIL');
  });

  it('escreve a palavra-passe com temporaria: false e ANTES da transacção', async () => {
    await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(mocks.definirPalavraPasse).toHaveBeenCalledWith('kc-sub-ana', SENHA, {
      temporaria: false,
    });
    expect(mocks.definirPalavraPasse.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.provisionarTenant.mock.invocationCallOrder[0],
    );
  });

  it('nunca passa a palavra-passe ao provisionamento', async () => {
    await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(JSON.stringify(mocks.provisionarTenant.mock.calls[0][0])).not.toContain(SENHA);
  });

  it('o provisionamento recebe o sub que ESTE pedido criou', async () => {
    await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(mocks.provisionarTenant.mock.calls[0][0]).toMatchObject({ keycloakSub: 'kc-sub-ana' });
  });

  /**
   * Identidade que já existia (órfã, administrador de plataforma sem `User`
   * local, ou quem perdeu a corrida no 409 do Keycloak): escrever-lhe a
   * credencial seria tomada de conta (#549). Recusa-se antes de Postgres.
   */
  it('identidade preexistente (criado: false): EMAIL_JA_REGISTADO sem credencial, sem Postgres, sem apagar', async () => {
    mocks.garantirUtilizador.mockResolvedValue({ sub: 'kc-sub-ana', criado: false });
    const warn = vi.spyOn(logger, 'warn');
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    // O sinal de tentativa de tomada de conta: com o `sub`, nunca com o e-mail.
    expect(warn).toHaveBeenCalledWith(
      { sub: 'kc-sub-ana', evento: 'registo.identidade_preexistente' },
      expect.any(String),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain('ana@padaria.mz');
    warn.mockRestore();
    expect(r).toMatchObject({
      ok: false,
      code: 'EMAIL_JA_REGISTADO',
      estado: 409,
      mensagem: 'mensagem-email-ja-registado',
    });
    expect(mocks.definirPalavraPasse).not.toHaveBeenCalled();
    expect(mocks.provisionarTenant).not.toHaveBeenCalled();
    expect(mocks.eliminarUtilizador).not.toHaveBeenCalled();
    expect(mocks.falharChave).toHaveBeenCalled();
  });
});

describe('falhas — nada de lixo meio-criado (tarefa 2.3)', () => {
  it('falha a escrever a palavra-passe: não toca em Postgres, apaga a identidade e deixa repetir', async () => {
    mocks.definirPalavraPasse.mockRejectedValue(new Error('HTTP 503'));
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'ERRO_INTERNO', estado: 500 });
    expect(mocks.provisionarTenant).not.toHaveBeenCalled();
    expect(mocks.eliminarUtilizador).toHaveBeenCalledWith('kc-sub-ana');
    expect(mocks.falharChave).toHaveBeenCalled();
  });

  it('a mensagem de erro não revela a palavra-passe', async () => {
    mocks.definirPalavraPasse.mockRejectedValue(new Error(`falhou com ${SENHA}`));
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(JSON.stringify(r)).not.toContain(SENHA);
  });

  it('recusa determinística do provisionamento apaga a identidade semeada por este pedido', async () => {
    mocks.provisionarTenant.mockRejectedValue(
      new BusinessRuleError('NUIT_JA_REGISTADO', 'Já existe uma conta com este NUIT.'),
    );
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'NUIT_JA_REGISTADO', estado: 409 });
    expect(mocks.eliminarUtilizador).toHaveBeenCalledWith('kc-sub-ana');
    expect(mocks.falharChave).toHaveBeenCalled();
  });

  /**
   * A corrida que o parecer apanhou: os dois pedidos partilham o `sub`, o que
   * PERDE a corrida no Keycloak pode cometer o tenant primeiro, e o que ganha
   * apanha `EMAIL_JA_REGISTADO` a seguir. Apagar aí deixava um cliente real
   * com tenant cometido e sem identidade.
   */
  it('recusa determinística NÃO apaga a identidade se já houver User local a referenciá-la', async () => {
    mocks.userFindFirst.mockResolvedValue({ id: 'user-do-vencedor' });
    mocks.provisionarTenant.mockRejectedValue(
      new BusinessRuleError('EMAIL_JA_REGISTADO', 'Este e-mail já está associado a uma conta.'),
    );
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'EMAIL_JA_REGISTADO' });
    expect(mocks.eliminarUtilizador).not.toHaveBeenCalled();
  });

  it('falha ao escrever a credencial não apaga a identidade que já tem User local', async () => {
    mocks.userFindFirst.mockResolvedValue({ id: 'user-do-vencedor' });
    mocks.definirPalavraPasse.mockRejectedValue(new Error('HTTP 503'));
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'ERRO_INTERNO' });
    expect(mocks.eliminarUtilizador).not.toHaveBeenCalled();
  });

  it('falha inesperada do provisionamento mantém a identidade — órfã reparável (ADR-0013 §3)', async () => {
    mocks.provisionarTenant.mockRejectedValue(new Error('ligação perdida'));
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'ERRO_INTERNO', estado: 500 });
    expect((r as { mensagem: string }).mensagem).not.toContain('ligação perdida');
    expect(mocks.eliminarUtilizador).not.toHaveBeenCalled();
  });
});

/**
 * #581 — a órfã que um 5xx no passo 8 deixa no realm só pode ser reclamada por
 * quem a deixou: a mesma `Idempotency-Key` com o mesmo corpo (o fingerprint
 * inclui a palavra-passe), e só se o Keycloak devolver o `sub` gravado.
 */
describe('identidade órfã de um 5xx (#581)', () => {
  it('grava o sub na chave logo a seguir ao 201 do Keycloak, antes do provisionamento', async () => {
    await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(mocks.registarSubCriado).toHaveBeenCalledWith(CONTEXTO.idempotencyKey, 'kc-sub-ana');
    expect(mocks.registarSubCriado.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.provisionarTenant.mock.invocationCallOrder[0],
    );
  });

  it('não grava sub nenhum quando a identidade era preexistente', async () => {
    mocks.garantirUtilizador.mockResolvedValue({ sub: 'kc-sub-alheio', criado: false });
    await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(mocks.registarSubCriado).not.toHaveBeenCalled();
  });

  it('retoma com o sub gravado igual ao devolvido: reclama a órfã e conclui o registo', async () => {
    mocks.reservarChave.mockResolvedValue({ tipo: 'RETOMAVEL', subCriado: 'kc-sub-ana' });
    mocks.garantirUtilizador.mockResolvedValue({ sub: 'kc-sub-ana', criado: false });
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({ ok: true, repetido: false, sub: 'kc-sub-ana' });
    // A credencial é a mesma (o fingerprint inclui-a) — reescrevê-la cobre a
    // órfã que ficou sem credencial.
    expect(mocks.definirPalavraPasse).toHaveBeenCalledWith('kc-sub-ana', SENHA, {
      temporaria: false,
    });
    expect(mocks.provisionarTenant.mock.calls[0][0]).toMatchObject({ keycloakSub: 'kc-sub-ana' });
    expect(mocks.concluirChave).toHaveBeenCalled();
  });

  it('retoma que reclama a órfã não volta a verificar o captcha (o token é de uso único)', async () => {
    mocks.reservarChave.mockResolvedValue({ tipo: 'RETOMAVEL', subCriado: 'kc-sub-ana' });
    mocks.garantirUtilizador.mockResolvedValue({ sub: 'kc-sub-ana', criado: false });
    mocks.verificarCaptcha.mockResolvedValue({ valido: false, motivo: 'captcha_invalido' });
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({ ok: true });
    expect(mocks.verificarCaptcha).not.toHaveBeenCalled();
  });

  it('retoma sem sub gravado continua a verificar o captcha', async () => {
    mocks.reservarChave.mockResolvedValue({ tipo: 'RETOMAVEL' });
    await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(mocks.verificarCaptcha).toHaveBeenCalled();
  });

  it('retoma sem sub gravado e identidade preexistente: EMAIL_JA_REGISTADO sem credencial', async () => {
    mocks.reservarChave.mockResolvedValue({ tipo: 'RETOMAVEL' });
    mocks.garantirUtilizador.mockResolvedValue({ sub: 'kc-sub-ana', criado: false });
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'EMAIL_JA_REGISTADO' });
    expect(mocks.definirPalavraPasse).not.toHaveBeenCalled();
    expect(mocks.provisionarTenant).not.toHaveBeenCalled();
  });

  it('retoma com sub gravado DIFERENTE do devolvido: EMAIL_JA_REGISTADO sem credencial (#549)', async () => {
    mocks.reservarChave.mockResolvedValue({ tipo: 'RETOMAVEL', subCriado: 'kc-sub-antigo' });
    mocks.garantirUtilizador.mockResolvedValue({ sub: 'kc-sub-de-outra-pessoa', criado: false });
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'EMAIL_JA_REGISTADO', estado: 409 });
    expect(mocks.definirPalavraPasse).not.toHaveBeenCalled();
    expect(mocks.provisionarTenant).not.toHaveBeenCalled();
    expect(mocks.eliminarUtilizador).not.toHaveBeenCalled();
  });

  it('a órfã já tem User local (o 5xx afinal comprometeu-se): não reclama nem reescreve a credencial', async () => {
    mocks.reservarChave.mockResolvedValue({ tipo: 'RETOMAVEL', subCriado: 'kc-sub-ana' });
    mocks.garantirUtilizador.mockResolvedValue({ sub: 'kc-sub-ana', criado: false });
    mocks.userFindFirst.mockResolvedValue({ id: 'user-ja-provisionado' });
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'EMAIL_JA_REGISTADO' });
    expect(mocks.definirPalavraPasse).not.toHaveBeenCalled();
    expect(mocks.provisionarTenant).not.toHaveBeenCalled();
    expect(mocks.eliminarUtilizador).not.toHaveBeenCalled();
  });

  it('o 5xx do provisionamento diz a quem chama que a falha é retomável', async () => {
    mocks.provisionarTenant.mockRejectedValue(new Error('ligação perdida'));
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'ERRO_INTERNO', retomavel: true });
  });

  it('o 5xx do Keycloak (sem órfã) não é retomável', async () => {
    mocks.definirPalavraPasse.mockRejectedValue(new Error('HTTP 503'));
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'ERRO_INTERNO' });
    expect((r as { retomavel?: boolean }).retomavel).toBeUndefined();
  });

  it('apagar a identidade deste pedido esquece o sub na chave (a retoma volta ao captcha)', async () => {
    mocks.provisionarTenant.mockRejectedValue(
      new BusinessRuleError('NUIT_JA_REGISTADO', 'Já existe uma conta com este NUIT.'),
    );
    await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(mocks.eliminarUtilizador).toHaveBeenCalledWith('kc-sub-ana');
    expect(mocks.esquecerSubCriado).toHaveBeenCalledWith(CONTEXTO.idempotencyKey);
  });

  it('captcha dispensado mas a órfã já não existe: a identidade nova é desfeita, sem credencial nem Postgres', async () => {
    mocks.reservarChave.mockResolvedValue({ tipo: 'RETOMAVEL', subCriado: 'kc-sub-apagado' });
    mocks.garantirUtilizador.mockResolvedValue({ sub: 'kc-sub-novo', criado: true });
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'CAPTCHA_INVALIDO', estado: 403 });
    expect(mocks.definirPalavraPasse).not.toHaveBeenCalled();
    expect(mocks.provisionarTenant).not.toHaveBeenCalled();
    expect(mocks.registarSubCriado).not.toHaveBeenCalled();
    expect(mocks.eliminarUtilizador).toHaveBeenCalledWith('kc-sub-novo');
    expect(mocks.esquecerSubCriado).toHaveBeenCalledWith(CONTEXTO.idempotencyKey);
    expect(mocks.falharChave).toHaveBeenCalled();
  });

  it('pedido NOVO (outra chave) com identidade preexistente nunca reclama', async () => {
    mocks.reservarChave.mockResolvedValue({ tipo: 'NOVA' });
    mocks.garantirUtilizador.mockResolvedValue({ sub: 'kc-sub-ana', criado: false });
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'EMAIL_JA_REGISTADO' });
    expect(mocks.definirPalavraPasse).not.toHaveBeenCalled();
  });

  it('recusa determinística depois de reclamar apaga a órfã (é deste pedido) se ninguém a referir', async () => {
    mocks.reservarChave.mockResolvedValue({ tipo: 'RETOMAVEL', subCriado: 'kc-sub-ana' });
    mocks.garantirUtilizador.mockResolvedValue({ sub: 'kc-sub-ana', criado: false });
    mocks.provisionarTenant.mockRejectedValue(
      new BusinessRuleError('NUIT_JA_REGISTADO', 'Já existe uma conta com este NUIT.'),
    );
    const r = await registarTenant(CORPO_VALIDO, CONTEXTO);
    expect(r).toMatchObject({ ok: false, code: 'NUIT_JA_REGISTADO' });
    expect(mocks.eliminarUtilizador).toHaveBeenCalledWith('kc-sub-ana');
  });
});
