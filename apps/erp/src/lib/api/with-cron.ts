import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { Client } from 'pg';
import { withApi } from './with-api';

/**
 * #736 — uma rota de cron nunca corre duas vezes ao mesmo tempo (entre réplicas
 * incluído). A tranca é de SESSÃO (`pg_try_advisory_lock`), por isso vive numa
 * ligação própria, fora do pool do Prisma: com o pool, a tranca e o desbloqueio
 * podiam cair em ligações diferentes. Se a ligação cair, o Postgres liberta-a.
 * Uma tx com `pg_try_advisory_xact_lock` obrigaria a segurar uma transacção
 * durante a corrida inteira (minutos) — pior.
 */
async function comTrancaDeCron(rota: string, corpo: () => Promise<Response>): Promise<Response> {
  const ligacao = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5_000 });
  await ligacao.connect();
  try {
    const { rows } = await ligacao.query<{ ok: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext('cron:' || $1)) AS ok",
      [rota],
    );
    if (!rows[0]?.ok) {
      return NextResponse.json(
        { error: { code: 'CRON_EM_CURSO', message: `A rota ${rota} já está a correr.` } },
        { status: 409 },
      );
    }
    try {
      return await corpo();
    } finally {
      // Uma falha aqui não pode trocar a resposta de um trabalho já feito: o `end()`
      // abaixo termina a sessão e o Postgres liberta a tranca na mesma.
      await ligacao
        .query("SELECT pg_advisory_unlock(hashtext('cron:' || $1))", [rota])
        .catch(() => undefined);
    }
  } finally {
    await ligacao.end();
  }
}

/**
 * Wrapper único das rotas `/api/cron/*` (issue #186).
 *
 * Passa pelo `withApi` (`public: true`) — `x-request-id`, logger estruturado
 * correlacionado e métricas RED — e verifica o contrato de autenticação do
 * agendador (docs/runbooks/agendador.md): `Authorization: Bearer <CRON_SECRET>`.
 * Sem segredo configurado, sem header ou com token errado ⇒ 401
 * `NAO_AUTENTICADO` e o handler não corre. Autenticado, corre sob a tranca da
 * rota (#736): uma segunda chamada concorrente recebe 409 `CRON_EM_CURSO`.
 */
export function withCron(handler: (req: NextRequest) => Promise<Response>) {
  return withApi(
    async (req: NextRequest) => {
      const token = req.headers.get('authorization')?.replace('Bearer ', '');
      const esperado = process.env.CRON_SECRET;
      if (!esperado || token !== esperado) {
        return NextResponse.json(
          { error: { code: 'NAO_AUTENTICADO', message: 'Token inválido.' } },
          { status: 401 },
        );
      }
      return comTrancaDeCron(req.nextUrl.pathname, () => handler(req));
    },
    { public: true },
  );
}
