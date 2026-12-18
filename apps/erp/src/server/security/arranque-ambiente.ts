/**
 * Verificação de arranque do ambiente de produção (#735). Corre no
 * `instrumentation-node.ts`, antes da do limitador; se lançar, o Next guarda a
 * falha e responde 500 a todos os pedidos (`/api/health` incluído) — o health
 * check não deixa a instância entrar ao serviço.
 *
 * Porquê: as omissões do código são para dev. `EMAIL_PROVIDER` por definir cai em
 * `noop` (e a notificação fica ENVIADA sem ter saído); `STORAGE_DRIVER` cai em
 * `local` (disco efémero de uma só réplica). Em produção uma variável que
 * desaparece tem de parar o arranque, e a mensagem nomeia-as todas de uma vez.
 *
 * O limitador (`RATE_LIMIT_DRIVER`/`VALKEY_URL`) tem guarda própria:
 * `arranque-rate-limit.ts`.
 *
 * Excepção, por escrito: `AMBIENTE_PRODUCAO_INCOMPLETO=1` — só para os smokes da
 * imagem no CI, o perf e a pilha local de referência (armazenamento local, sem Stripe).
 * O `next build` corre com NODE_ENV=production e não é arranque: passa.
 */
type Env = Record<string, string | undefined>;

const OBRIGATORIAS = [
  'AUTH_SECRET',
  'KEYCLOAK_ISSUER',
  'KEYCLOAK_CLIENT_ID',
  'KEYCLOAK_CLIENT_SECRET',
  'CRON_SECRET',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
] as const;

/**
 * Variável com valor fixo → as que esse valor passa a exigir. `S3_PESSOAL_BUCKET` (#834, ADR-0056
 * §2): sem ela os documentos pessoais caíam no bucket com Object Lock de dez anos, em silêncio.
 */
const ESCOLHAS: ReadonlyArray<{ nome: string; valor: string; exige: readonly string[] }> = [
  { nome: 'EMAIL_PROVIDER', valor: 'smtp', exige: ['SMTP_HOST', 'SMTP_FROM'] },
  { nome: 'STORAGE_DRIVER', valor: 's3', exige: ['S3_BUCKET', 'S3_REGION', 'S3_PESSOAL_BUCKET'] },
];

/** Problemas do ambiente de produção; vazio = tudo certo. */
export function problemasAmbienteProducao(env: Env): string[] {
  const vazia = (n: string) => !env[n]?.trim();
  const problemas: string[] = OBRIGATORIAS.filter(vazia).map((n) => `${n} por definir`);
  for (const { nome, valor, exige } of ESCOLHAS) {
    const actual = env[nome]?.trim();
    if (actual !== valor) {
      problemas.push(`${nome} tem de ser "${valor}" (está ${actual ? `"${actual}"` : 'por definir'})`);
    }
    problemas.push(...exige.filter(vazia).map((n) => `${n} por definir`));
  }
  return problemas;
}

export function verificarAmbienteProducao(env: Env = process.env): void {
  if (env.NODE_ENV !== 'production') return;
  if (env.NEXT_PHASE === 'phase-production-build') return;
  if (env.AMBIENTE_PRODUCAO_INCOMPLETO === '1') return;

  const problemas = problemasAmbienteProducao(env);
  if (problemas.length > 0) {
    throw new Error(
      `[ambiente] Em produção o ambiente está incompleto (#735): ${problemas.join('; ')}. ` +
        `Só para smoke/perf/pilha local: AMBIENTE_PRODUCAO_INCOMPLETO=1.`,
    );
  }
}
