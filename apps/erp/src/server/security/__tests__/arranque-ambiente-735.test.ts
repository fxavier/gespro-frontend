/**
 * #735 — em produção o arranque recusa um ambiente incompleto em vez de cair nas
 * omissões de dev (`EMAIL_PROVIDER` → noop, `STORAGE_DRIVER` → local).
 *
 * Oráculo escrito pelo verificador, não pelo autor da implementação (doutrina
 * docs/agentic/00-doutrina-loop-e-grafo.md). Critérios de aceitação da issue:
 * (a) produção sem STORAGE_DRIVER falha e nomeia a variável;
 * (b) um teste por variável em falta.
 */
import { describe, it, expect } from 'vitest';
import { verificarAmbienteProducao, problemasAmbienteProducao } from '../arranque-ambiente';

type Env = Record<string, string | undefined>;

const completo: Env = {
  NODE_ENV: 'production',
  AUTH_SECRET: 'segredo-auth',
  KEYCLOAK_ISSUER: 'https://id.exemplo/realms/gespro',
  KEYCLOAK_CLIENT_ID: 'gespro-erp',
  KEYCLOAK_CLIENT_SECRET: 'segredo-kc',
  CRON_SECRET: 'segredo-cron',
  STRIPE_SECRET_KEY: 'sk_test_x',
  STRIPE_WEBHOOK_SECRET: 'whsec_x',
  EMAIL_PROVIDER: 'smtp',
  SMTP_HOST: 'smtp.exemplo',
  SMTP_FROM: 'nao-responder@exemplo',
  STORAGE_DRIVER: 's3',
  S3_BUCKET: 'gespro-docs',
  S3_REGION: 'eu-west-1',
  // #834: bucket separado para documentos pessoais (colaborador, motorista).
  S3_PESSOAL_BUCKET: 'gespro-pessoal',
};

const sem = (...nomes: string[]): Env => {
  const env = { ...completo };
  for (const n of nomes) delete env[n];
  return env;
};

/** Mensagem lançada, ou falha o teste se não lançou. */
const mensagem = (env: Env): string => {
  try {
    verificarAmbienteProducao(env);
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error('verificarAmbienteProducao não lançou');
};

const VARIAVEIS = [
  'AUTH_SECRET',
  'KEYCLOAK_ISSUER',
  'KEYCLOAK_CLIENT_ID',
  'KEYCLOAK_CLIENT_SECRET',
  'CRON_SECRET',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'EMAIL_PROVIDER',
  'SMTP_HOST',
  'SMTP_FROM',
  'STORAGE_DRIVER',
  'S3_BUCKET',
  'S3_REGION',
  'S3_PESSOAL_BUCKET', // #834
] as const;

describe('verificarAmbienteProducao (#735)', () => {
  it('produção com o ambiente completo passa', () => {
    expect(() => verificarAmbienteProducao({ ...completo })).not.toThrow();
    expect(problemasAmbienteProducao({ ...completo })).toEqual([]);
  });

  it.each(VARIAVEIS)('produção sem %s lança e nomeia a variável', (nome) => {
    const msg = mensagem(sem(nome));
    expect(msg).toContain(nome);
    // nomeia só a que falta (nenhuma outra variável aparece)
    for (const outra of VARIAVEIS.filter((v) => v !== nome)) {
      expect(msg).not.toContain(outra);
    }
  });

  it('critério (a): sem STORAGE_DRIVER falha e nomeia a variável', () => {
    expect(() => verificarAmbienteProducao(sem('STORAGE_DRIVER'))).toThrow(/STORAGE_DRIVER/);
  });

  it('EMAIL_PROVIDER=noop lança e nomeia a variável', () => {
    expect(mensagem({ ...completo, EMAIL_PROVIDER: 'noop' })).toMatch(/EMAIL_PROVIDER.*noop/);
  });

  it('STORAGE_DRIVER=local lança e nomeia a variável', () => {
    expect(mensagem({ ...completo, STORAGE_DRIVER: 'local' })).toMatch(/STORAGE_DRIVER.*local/);
  });

  it('várias em falta → todas nomeadas numa só mensagem', () => {
    const faltam = ['AUTH_SECRET', 'STRIPE_WEBHOOK_SECRET', 'SMTP_FROM', 'STORAGE_DRIVER', 'S3_REGION'];
    const msg = mensagem(sem(...faltam));
    for (const n of faltam) expect(msg).toContain(n);
  });

  it('só com NODE_ENV=production, todas as catorze aparecem', () => {
    const msg = mensagem({ NODE_ENV: 'production' });
    for (const n of VARIAVEIS) expect(msg).toContain(n);
  });

  it.each(VARIAVEIS)('%s só com espaços conta como ausente', (nome) => {
    expect(mensagem({ ...completo, [nome]: '   ' })).toContain(nome);
  });

  it('valores com espaços à volta de smtp/s3 contam como certos', () => {
    expect(() =>
      verificarAmbienteProducao({ ...completo, EMAIL_PROVIDER: ' smtp ', STORAGE_DRIVER: ' s3 ' }),
    ).not.toThrow();
  });

  it.each(['development', 'test', undefined])('fora de produção (%s) não lança', (nodeEnv) => {
    expect(() => verificarAmbienteProducao({ NODE_ENV: nodeEnv })).not.toThrow();
  });

  it('o `next build` (NEXT_PHASE=phase-production-build) não é arranque: passa', () => {
    expect(() =>
      verificarAmbienteProducao({ NODE_ENV: 'production', NEXT_PHASE: 'phase-production-build' }),
    ).not.toThrow();
  });

  it('AMBIENTE_PRODUCAO_INCOMPLETO=1 aceita o ambiente incompleto', () => {
    expect(() =>
      verificarAmbienteProducao({ NODE_ENV: 'production', AMBIENTE_PRODUCAO_INCOMPLETO: '1' }),
    ).not.toThrow();
  });

  it.each(['0', 'true', 'sim', ''])('a excepção só vale com «1» (não com «%s»)', (v) => {
    expect(() =>
      verificarAmbienteProducao({ NODE_ENV: 'production', AMBIENTE_PRODUCAO_INCOMPLETO: v }),
    ).toThrow(/STORAGE_DRIVER/);
  });

  it('a mensagem diz qual é a excepção por escrito', () => {
    expect(mensagem(sem('CRON_SECRET'))).toContain('AMBIENTE_PRODUCAO_INCOMPLETO=1');
  });
});
