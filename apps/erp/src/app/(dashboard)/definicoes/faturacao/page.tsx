import { Suspense } from 'react';
import { AlertTriangle, CalendarClock, CreditCard, Download, Info } from 'lucide-react';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { assinaturaService } from '@/server/services/plataforma/assinatura.service';
import { PageHeader, StatusBadge, KpiCard, EmptyState } from '@/components/patterns';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { Skeleton } from '@/components/ui/skeleton';
import { TRIAL_DIAS } from '@/lib/planos';
import {
  listarPlanosPublicos,
  obterPlano,
  paraPublico,
} from '@/server/services/plataforma/plano.service';
import { assinaturaCancelavel } from '@/lib/state-machines';
import { efeitoDaMudancaDePlano, type CodigoModulo } from '@/lib/modulos';
import { lerEntradasEstado } from '@/server/modulos/estado';
import { excessosDoPlano, type Excesso } from '@/server/billing/limites-plano';
import { FaturacaoAcoes } from './faturacao-acoes';

/**
 * /definicoes/faturacao — estado da subscrição, plano e acções de faturação.
 *
 * Server Component: lê o serviço directamente dentro do contexto de tenant.
 * As acções (Checkout/Portal/cancelar) vivem na folha cliente `FaturacaoAcoes`.
 */
export const metadata = { title: 'Subscrição — GestPro' };

function Aviso({
  tom,
  titulo,
  texto,
}: {
  tom: 'info' | 'alerta';
  titulo: string;
  texto: string;
}) {
  const Icone = tom === 'alerta' ? AlertTriangle : Info;
  return (
    <div
      className={
        tom === 'alerta'
          ? 'flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4'
          : 'flex items-start gap-3 rounded-lg border bg-muted/40 p-4'
      }
      role={tom === 'alerta' ? 'alert' : undefined}
    >
      <Icone
        className={tom === 'alerta' ? 'mt-0.5 h-5 w-5 text-destructive' : 'mt-0.5 h-5 w-5 text-muted-foreground'}
        aria-hidden="true"
      />
      <div>
        <p className="text-sm font-medium">{titulo}</p>
        <p className="text-sm text-muted-foreground">{texto}</p>
      </div>
    </div>
  );
}

const RECURSO: Record<Excesso['recurso'], { plural: string; saida: string }> = {
  utilizadores: { plural: 'utilizadores activos', saida: 'desactivar utilizadores em Utilizadores (/core-tenancy/utilizadores)' },
  armazens: { plural: 'armazéns activos', saida: 'desactivar armazéns' },
};

/** Excedido (ADR-0027 §4, #39): quanto está acima, de que limite, e as duas saídas. */
function textoExcesso(e: Excesso): string {
  const r = RECURSO[e.recurso];
  return (
    `O plano ${e.planoNome} permite até ${e.limite} ${r.plural} e tem ${e.activos} — ${e.acima} acima do limite. ` +
    `Continua a usar tudo o que já tem, mas não pode acrescentar mais. Para voltar a poder, ` +
    `suba de plano abaixo ou ${r.saida} até ficar no limite.`
  );
}

function SubscricaoSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className="space-y-3 rounded-lg border p-5">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-7 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Exportação integral (#709, Termos §5): todos os dados da empresa num ZIP de CSV. Vive nesta
 * página porque é a única que abre com a Assinatura FECHADA (#99) — e é aí que mais falta faz.
 * Um `<a>` simples: o ficheiro vem de um GET (`/api/conta/exportacao-integral`).
 */
function ExportacaoIntegral() {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Os dados da empresa</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Descarregue todos os registos da empresa — um ficheiro CSV por tipo de registo, num ZIP.
          Disponível em qualquer estado da subscrição, incluindo depois de o acesso fechar.
        </p>
        <Button asChild variant="outline" className="shrink-0">
          <a href="/api/conta/exportacao-integral" download>
            <Download className="mr-2 h-4 w-4" aria-hidden="true" />
            Exportar todos os dados
          </a>
        </Button>
      </CardContent>
    </Card>
  );
}

async function Subscricao({ tenantId, userId }: { tenantId: string; userId: string }) {
  const assinatura = await runWithTenantContext({ tenantId, userId }, () =>
    assinaturaService.obterOuNulo({ tenantId, userId }),
  );

  if (!assinatura) {
    return (
      <EmptyState
        icon={<CreditCard className="h-8 w-8" aria-hidden="true" />}
        title="Sem subscrição registada"
        description="Este tenant foi criado antes da faturação self-service. Contacte o suporte para associar um plano."
      />
    );
  }

  // O plano actual pode estar arquivado (mantém-se para quem o tem); a escolha só mostra os
  // não arquivados (ADR-0049 §3). O actual arquivado vai à parte, para ser mostrado marcado e
  // sem botão (#527). Os planos chegam à folha cliente por props.
  const [plano, planos, excessos, permissoes] = await Promise.all([
    obterPlano(assinatura.planoAssinatura),
    listarPlanosPublicos(),
    excessosDoPlano(tenantId),
    permissoesDoPedido(),
  ]);
  const podeExportar = permissoes.has('assinatura:gerir');
  const planoActualArquivado = plano?.arquivadoEm ? paraPublico(plano) : null;
  const dataFmt = new Intl.DateTimeFormat('pt-PT', { dateStyle: 'long' });

  // Efeito de mudança de plano (ADR-0051 §6, Req 5.5).
  // Só computa quando os planos trazem o campo `modulos` (Fase 1 em diante).
  // Aceita planos sem o campo (oráculos antigos 527/535/180) — efeitosPorPlano fica vazio.
  const efeitosPorPlano: Record<string, { passamALeitura: string[]; ficamIndisponiveis: string[] }> = {};
  const planosComModulos = planos.filter((p) => Array.isArray(p.modulos));
  if (planosComModulos.length > 0) {
    const entradas = await lerEntradasEstado(tenantId);
    for (const p of planosComModulos) {
      const efeito = efeitoDaMudancaDePlano(
        entradas,
        new Set((p.modulos as CodigoModulo[]) ?? []),
      );
      efeitosPorPlano[p.id] = efeito;
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Estado</CardTitle>
          </CardHeader>
          <CardContent>
            <StatusBadge status={assinatura.estado} />
          </CardContent>
        </Card>

        <KpiCard
          title="Plano"
          value={plano?.nome ?? assinatura.planoAssinatura}
          icon={<CreditCard className="h-4 w-4" aria-hidden="true" />}
        />

        <KpiCard
          title={assinatura.estado === 'TRIAL' ? 'Dias de teste restantes' : 'Fim do teste'}
          value={
            assinatura.estado === 'TRIAL'
              ? String(assinatura.diasRestantesTrial)
              : dataFmt.format(assinatura.trialFim)
          }
          icon={<CalendarClock className="h-4 w-4" aria-hidden="true" />}
        />
      </div>

      {excessos.map((e) => (
        <Aviso
          key={e.recurso}
          tom="alerta"
          titulo={e.recurso === 'utilizadores' ? 'Acima do limite de utilizadores' : 'Acima do limite de armazéns'}
          texto={textoExcesso(e)}
        />
      ))}

      {assinatura.estado === 'TRIAL' && (
        <Aviso
          tom={assinatura.diasRestantesTrial <= 3 ? 'alerta' : 'info'}
          titulo={`Está a usar o teste gratuito de ${TRIAL_DIAS} dias`}
          texto={`Termina em ${dataFmt.format(assinatura.trialFim)}. Subscreva um plano para manter o acesso — não é preciso cartão até então.`}
        />
      )}

      {assinatura.estado === 'LEITURA' && (
        <Aviso
          tom="alerta"
          titulo="A conta está em modo de leitura"
          texto={
            `Pode consultar e exportar tudo o que é seu; não pode gravar. ` +
            (assinatura.leituraFim
              ? `O acesso fecha a ${dataFmt.format(assinatura.leituraFim)} ` +
                `(faltam ${assinatura.diasRestantesLeitura} dias). `
              : '') +
            'Subscreva um plano para repor o acesso completo — os dados não se apagam, nem depois de o acesso fechar.'
          }
        />
      )}

      {assinatura.estado === 'FECHADA' && (
        <Aviso
          tom="alerta"
          titulo="O acesso foi fechado"
          texto="Os seus dados continuam guardados e não foram apagados. Subscreva um plano e volta a encontrar tudo como estava."
        />
      )}

      {/* Estados legados: já não se escrevem (ADR-0032 §1), mas há linhas com eles. */}
      {assinatura.estado === 'SUSPENSA' && (
        <Aviso
          tom="alerta"
          titulo="Subscrição suspensa por falta de pagamento"
          texto="Actualize o método de pagamento para repor o acesso. A reposição é automática assim que o pagamento for aceite."
        />
      )}

      {assinatura.estado === 'EXPIRADO' && (
        <Aviso
          tom="alerta"
          titulo="Período de teste terminado"
          texto="Subscreva um plano para repor o acesso de todos os utilizadores da empresa."
        />
      )}

      {assinatura.estado === 'CANCELADA' && (
        <Aviso
          tom="alerta"
          titulo="Subscrição cancelada"
          texto={
            assinatura.dataCancelamento
              ? `Cancelada a ${dataFmt.format(assinatura.dataCancelamento)}. Os dados mantêm-se; subscreva de novo para repor o acesso.`
              : 'Os dados mantêm-se; subscreva de novo para repor o acesso.'
          }
        />
      )}

      {podeExportar && <ExportacaoIntegral />}

      <FaturacaoAcoes
        planos={planos}
        planoActualArquivado={planoActualArquivado}
        planoActual={assinatura.planoAssinatura}
        cicloActual={assinatura.ciclo}
        temSubscricaoStripe={Boolean(assinatura.stripeCustomerId)}
        cancelavel={assinaturaCancelavel(assinatura.estado)}
        efeitosPorPlano={efeitosPorPlano}
      />
    </div>
  );
}

export default async function FaturacaoPage() {
  const { session, tenantId } = await exigirSessaoDeTenant();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subscrição"
        description="Plano, período de teste e faturação da sua conta GestPro."
        breadcrumbs={[
          { label: 'Definições', href: '/definicoes/faturacao' },
          { label: 'Subscrição' },
        ]}
      />
      <Suspense fallback={<SubscricaoSkeleton />}>
        <Subscricao tenantId={tenantId} userId={session.user.id} />
      </Suspense>
    </div>
  );
}
