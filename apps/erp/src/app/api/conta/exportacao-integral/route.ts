/**
 * GET /api/conta/exportacao-integral — todos os dados do tenant num ZIP (issue #709, Termos §5).
 *
 * Permissão `assinatura:gerir`: é com ela que se entra em `FECHADA` (#99), e esta rota tem de
 * responder aí — sair de um serviço levando os seus dados é o que os Termos prometem. Em
 * `leitura`/`pagamento` o `withApi` só recusa escrita, e o proxy deixa passar `/api/*`.
 * Rate-limit das exportações (10/min por utilizador).
 *
 * O corpo é um stream (#925): o ZIP — CSV e ficheiros carregados — vai sendo gerado à medida que o
 * cliente o descarrega, sem nunca estar inteiro em memória. Sem `Content-Length`, por isso.
 */
import { withApi } from '@/lib/api/with-api';
import { exportacaoIntegralEmStream } from '@/server/services/plataforma/exportacao-integral.service';

export const runtime = 'nodejs';

const diaMaputo = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Maputo' });

export const GET = withApi(
  async (_req, ctx) => {
    const agora = new Date();
    const nome = `gestpro-exportacao-integral-${diaMaputo.format(agora)}.zip`;
    return new Response(exportacaoIntegralEmStream(ctx.tenantId, agora), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${nome}"`,
        'Cache-Control': 'no-store',
      },
    });
  },
  {
    permission: 'assinatura:gerir',
    rota: '/api/conta/exportacao-integral',
    limitarExportacao: true,
  },
);
