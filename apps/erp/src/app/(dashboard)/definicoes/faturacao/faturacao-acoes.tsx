'use client';

import { useState, useTransition } from 'react';
import { Check, CreditCard, ExternalLink, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/patterns';
import {
  abrirPortalCliente,
  cancelarSubscricao,
  iniciarCheckout,
} from '@/server/actions/onboarding.actions';
import type { CicloId, PlanoId, PlanoPublico } from '@/lib/planos';
import { LEITURA_DIAS } from '@/lib/state-machines';
import { MODULOS, type CodigoModulo } from '@/lib/modulos';

/**
 * Folha cliente da página de subscrição.
 *
 * Sem modais para escolher plano: os planos são cartões na própria página e o
 * pagamento acontece no Stripe (redirect). O único `AlertDialog` é a confirmação
 * destrutiva do cancelamento — a excepção permitida pelas convenções de UI.
 */
/** Efeito de mudança para um plano: módulos que passam a Leitura ou ficam indisponíveis. */
type EfeitoPlano = { passamALeitura: string[]; ficamIndisponiveis: string[] };

export function FaturacaoAcoes({
  planos,
  planoActualArquivado = null,
  planoActual,
  cicloActual,
  temSubscricaoStripe,
  cancelavel,
  efeitosPorPlano = {},
}: {
  /** Catálogo (não arquivados), lido pelo Server Component — nunca importado aqui. */
  planos: PlanoPublico[];
  /** O plano actual, quando arquivado: mostrado marcado e sem botão (ADR-0049 §3, #527). */
  planoActualArquivado?: PlanoPublico | null;
  planoActual: PlanoId;
  cicloActual: CicloId | null;
  temSubscricaoStripe: boolean;
  cancelavel: boolean;
  /**
   * Efeito de mudança para cada plano (ADR-0051 §6, Req 5.5).
   * Ausente quando o catálogo ainda não traz o campo `modulos` (compatibilidade retroactiva).
   */
  efeitosPorPlano?: Record<string, EfeitoPlano>;
}) {
  const [ciclo, setCiclo] = useState<CicloId>(cicloActual ?? 'MENSAL');
  const [pendente, iniciar] = useTransition();
  const [aCarregar, setACarregar] = useState<string | null>(null);

  function subscrever(planoId: PlanoId) {
    setACarregar(planoId);
    iniciar(async () => {
      const r = await iniciarCheckout({ planoId, ciclo });
      setACarregar(null);
      if (!r.ok) {
        toast.error(r.error.message);
        return;
      }
      window.location.href = r.data.url;
    });
  }

  function abrirPortal() {
    setACarregar('portal');
    iniciar(async () => {
      const r = await abrirPortalCliente(undefined);
      setACarregar(null);
      if (!r.ok) {
        toast.error(r.error.message);
        return;
      }
      window.location.href = r.data.url;
    });
  }

  function cancelar() {
    iniciar(async () => {
      const r = await cancelarSubscricao({});
      if (!r.ok) {
        toast.error(r.error.message);
        return;
      }
      toast.success(
        r.data.fimDoPeriodo
          ? 'A subscrição será cancelada no fim do período já pago.'
          : 'Subscrição cancelada.',
      );
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm text-muted-foreground">Periodicidade:</span>
        <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Periodicidade">
          {(['MENSAL', 'ANUAL'] as CicloId[]).map((c) => (
            <Button
              key={c}
              type="button"
              size="sm"
              variant={ciclo === c ? 'default' : 'ghost'}
              aria-pressed={ciclo === c}
              onClick={() => setCiclo(c)}
            >
              {c === 'MENSAL' ? 'Mensal' : 'Anual (2 meses grátis)'}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {planoActualArquivado && (
          <Card className="border-primary">
            <CardHeader className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">{planoActualArquivado.nome}</CardTitle>
              </div>
              <StatusBadge
                status="ATIVA"
                label="Plano actual (já não disponível para novas subscrições)"
              />
              <p className="text-sm text-muted-foreground">{planoActualArquivado.descricao}</p>
            </CardHeader>
            <CardContent className="space-y-4">
              <DetalhePlano plano={planoActualArquivado} ciclo={ciclo} />
            </CardContent>
          </Card>
        )}
        {planos.map((plano) => {
          const id = plano.id;
          const actual = id === planoActual;
          const efeito = efeitosPorPlano[id];
          return (
            <Card key={id} className={actual ? 'border-primary' : undefined}>
              <CardHeader className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base">{plano.nome}</CardTitle>
                  {actual && <StatusBadge status="ATIVA" label="Plano actual" />}
                </div>
                <p className="text-sm text-muted-foreground">{plano.descricao}</p>
              </CardHeader>
              <CardContent className="space-y-4">
                <DetalhePlano plano={plano} ciclo={ciclo} />
                {efeito && (efeito.passamALeitura.length > 0 || efeito.ficamIndisponiveis.length > 0) && (
                  <EfeitoMudancaPlano efeito={efeito} />
                )}
                <Button
                  className="w-full"
                  disabled={pendente}
                  onClick={() => subscrever(id)}
                >
                  {aCarregar === id ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <CreditCard className="mr-2 h-4 w-4" aria-hidden="true" />
                  )}
                  {actual ? 'Renovar / mudar ciclo' : 'Subscrever'}
                </Button>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-3">
        {temSubscricaoStripe && (
          <Button variant="outline" disabled={pendente} onClick={abrirPortal}>
            {aCarregar === 'portal' ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <ExternalLink className="mr-2 h-4 w-4" aria-hidden="true" />
            )}
            Gerir pagamento e facturas
          </Button>
        )}

        {cancelavel && (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" disabled={pendente}>
                Cancelar subscrição
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Cancelar a subscrição do GestPro?</AlertDialogTitle>
                <AlertDialogDescription>
                  O acesso completo mantém-se até ao fim do período já pago (num teste sem
                  pagamento, termina já). Depois disso, a conta passa a modo de Leitura durante{' '}
                  {LEITURA_DIAS} dias: consulta e exporta tudo, mas não grava. Nada se apaga — nem
                  depois desses {LEITURA_DIAS} dias — e uma nova subscrição repõe o acesso.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Manter subscrição</AlertDialogCancel>
                <AlertDialogAction onClick={cancelar}>Cancelar subscrição</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>
    </div>
  );
}

/** Nome legível de um módulo a partir do catálogo. */
function nomeModulo(codigo: string): string {
  return MODULOS[codigo as CodigoModulo]?.nome ?? codigo;
}

/**
 * Aviso de impacto de mudança de plano (ADR-0051 §6).
 * Mostra os módulos que passam a Leitura e os que deixam de estar disponíveis.
 * Só renderizado quando pelo menos uma das listas é não vazia.
 */
function EfeitoMudancaPlano({ efeito }: { efeito: EfeitoPlano }) {
  return (
    <div className="space-y-1.5 rounded-md border border-muted bg-muted/40 p-3 text-sm">
      {efeito.passamALeitura.length > 0 && (
        <p className="text-muted-foreground">
          <span className="font-medium text-foreground">Passam a Leitura:</span>{' '}
          {efeito.passamALeitura.map(nomeModulo).join(', ')}
        </p>
      )}
      {efeito.ficamIndisponiveis.length > 0 && (
        <p className="text-muted-foreground">
          <span className="font-medium text-foreground">Deixam de estar disponíveis:</span>{' '}
          {efeito.ficamIndisponiveis.map(nomeModulo).join(', ')}
        </p>
      )}
    </div>
  );
}

/** -1 é «sem limite» no catálogo (`LimitesPlano`); nunca se mostra «-1». */
function limite(valor: number): string {
  return valor === -1 ? 'Ilimitado' : String(valor);
}

/** Preço, limites, suporte e funcionalidades de um plano — tudo vindo da tabela `Plano`. */
function DetalhePlano({ plano, ciclo }: { plano: PlanoPublico; ciclo: CicloId }) {
  const preco = ciclo === 'ANUAL' ? plano.precoAnual : plano.precoMensal;
  return (
    <>
      <p className="text-2xl font-semibold tabular-nums">
        {preco.valor} {preco.moeda}
        <span className="ml-1 text-sm font-normal text-muted-foreground">
          /{ciclo === 'ANUAL' ? 'ano' : 'mês'}
        </span>
      </p>
      <dl className="space-y-1 text-sm">
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">Utilizadores:</dt>
          <dd className="font-medium tabular-nums">{limite(plano.limites.utilizadores)}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">Armazéns:</dt>
          <dd className="font-medium tabular-nums">{limite(plano.limites.armazens)}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">Suporte:</dt>
          <dd className="font-medium">{plano.limites.suporte}</dd>
        </div>
      </dl>
      {plano.funcionalidades.length > 0 && (
        <ul className="space-y-1.5 text-sm" aria-label={`Funcionalidades do plano ${plano.nome}`}>
          {plano.funcionalidades.map((f) => (
            <li key={f} className="flex items-start gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              {f}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
