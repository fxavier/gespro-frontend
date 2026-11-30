/**
 * Dashboard Inicial — Server Component.
 *
 * Padrão: KPIs reais via dashboardService.dashboardGeral(); Suspense por secção.
 * Remove mocks hardcoded da versão anterior (Dashboard.tsx).
 * Esconde secções de KPI cujo módulo-fonte não esteja ACTIVO ou LEITURA (ADR-0051 §4).
 */

import { Suspense } from 'react';
import Link from 'next/link';
import {
  TrendingUp,
  Package,
  ShoppingCart,
  DollarSign,
  Users,
  Ticket,
  AlertCircle,
} from 'lucide-react';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { dashboardService } from '@/server/services/plataforma/analytics.service';
import { PageHeader, KpiCard } from '@/components/patterns';
import { ChecklistOnboarding } from '@/components/onboarding/checklist-onboarding';
import { AvisoEmailPorConfirmar } from '@/components/onboarding/aviso-email-por-confirmar';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { contextoModulos } from '@/server/modulos/estado';
import { seccaoDeKpiVisivel } from '@/lib/modulos';

// ─────────────────────────────────────────────────────────────────────────────
// Skeletons
// ─────────────────────────────────────────────────────────────────────────────

function KpiSkeleton() {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {[1, 2, 3, 4].map((i) => (
        <div key={i} className="rounded-lg border p-5 space-y-3">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-3 w-20" />
        </div>
      ))}
    </div>
  );
}

function SecondaryKpiSkeleton() {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {[1, 2, 3].map((i) => (
        <div key={i} className="rounded-lg border p-5 space-y-3">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-3 w-20" />
        </div>
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Secção: KPIs Principais (vendas + stock + compras + finanças)
// ─────────────────────────────────────────────────────────────────────────────

async function KpisPrincipais({ tenantId, userId }: { tenantId: string; userId: string }) {
  const dados = await dashboardService.dashboardGeral({ tenantId, userId });

  const variacaoVendas = parseFloat(dados.vendas.variacaoPercent);

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <KpiCard
        title="Vendas do Mês"
        value={`MT ${parseFloat(dados.vendas.totalVendasMes).toLocaleString('pt-MZ', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`}
        delta={isNaN(variacaoVendas) ? undefined : variacaoVendas}
        deltaLabel="vs. mês anterior"
        icon={<TrendingUp className="h-5 w-5" />}
      />
      <KpiCard
        title="Valor em Stock"
        value={`MT ${parseFloat(dados.stock.valorTotalStock).toLocaleString('pt-MZ', {
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        })}`}
        description={`${dados.stock.produtosAbaixoMinimo} produtos abaixo do mínimo`}
        icon={<Package className="h-5 w-5" />}
      />
      <KpiCard
        title="Pedidos de Compra"
        value={String(dados.compras.pedidosPendentes)}
        description={`MT ${parseFloat(dados.compras.contasAPagarVencidas).toLocaleString('pt-MZ', { minimumFractionDigits: 0 })} em contas vencidas`}
        icon={<ShoppingCart className="h-5 w-5" />}
      />
      <KpiCard
        title="Resultado Líquido"
        value={`MT ${parseFloat(dados.financas.resultadoLiquido).toLocaleString('pt-MZ', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`}
        description={`Saldo de caixa: MT ${parseFloat(dados.financas.saldoCaixaAtual).toLocaleString('pt-MZ', { minimumFractionDigits: 0 })}`}
        icon={<DollarSign className="h-5 w-5" />}
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Secção: KPIs Secundários (RH + operações)
// ─────────────────────────────────────────────────────────────────────────────

async function KpisSecundarios({ tenantId, userId }: { tenantId: string; userId: string }) {
  const dados = await dashboardService.dashboardGeral({ tenantId, userId });

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      <KpiCard
        title="Colaboradores Activos"
        value={String(dados.rh.colaboradoresAtivos)}
        description={`${dados.rh.ausenciasHoje} ausências hoje`}
        icon={<Users className="h-5 w-5" />}
      />
      <KpiCard
        title="Tickets em Aberto"
        value={String(dados.operacoes.ticketsAbertos)}
        description={`${dados.operacoes.ticketsDentroSLA} dentro de SLA`}
        icon={<Ticket className="h-5 w-5" />}
      />
      <KpiCard
        title="Tickets Fora de SLA"
        value={String(dados.operacoes.ticketsForaSLA)}
        icon={<AlertCircle className="h-5 w-5" />}
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Accões rápidas
// ─────────────────────────────────────────────────────────────────────────────

const ACCOES_RAPIDAS = [
  { titulo: 'Nova Venda', href: '/vendas/faturas/nova', descricao: 'Registar uma nova venda' },
  { titulo: 'Requisição de Compra', href: '/compras/requisicoes/novo', descricao: 'Criar solicitação de compra' },
  { titulo: 'Novo Ticket', href: '/tickets/novo', descricao: 'Abrir chamado de suporte' },
  { titulo: 'Registo de Assiduidade', href: '/rh/assiduidade/novo', descricao: 'Registar assiduidade' },
];

// ─────────────────────────────────────────────────────────────────────────────
// Página principal — Server Component
// ─────────────────────────────────────────────────────────────────────────────

export default async function DashboardPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { session } = await exigirSessaoDeTenant();

  const { tenantId, id: userId, emailVerificado } = session.user;
  // Spec 19/ADR-0013 — o regresso do e-mail de acções do Keycloak traz ?onboarding=1.
  // ADR-0031 — o registo público traz o mesmo, e a ligação de verificação
  // traz ?verificacao=ok|expirada|invalida|erro|limitada.
  const params = (await searchParams) ?? {};
  const vemDoOnboarding = params.onboarding === '1';
  const desfechoVerificacao = typeof params.verificacao === 'string' ? params.verificacao : undefined;

  // Estado dos módulos para gate de visibilidade das secções de KPI (ADR-0051 §4).
  const { estados } = await contextoModulos(tenantId);

  // Visibilidade por módulo-fonte das integrações de apresentação do NUCLEO.
  const mostrarVendas = seccaoDeKpiVisivel(estados, 'VENDAS_POS');
  const mostrarInventario = seccaoDeKpiVisivel(estados, 'INVENTARIO');
  const mostrarCompras = seccaoDeKpiVisivel(estados, 'COMPRAS');
  const mostrarPrincipais = mostrarVendas || mostrarInventario || mostrarCompras;
  const mostrarRH = seccaoDeKpiVisivel(estados, 'RH');
  const mostrarTickets = seccaoDeKpiVisivel(estados, 'TICKETS');
  const mostrarSecundarios = mostrarRH || mostrarTickets;

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title="Dashboard"
        description="Visão geral das operações da empresa"
        breadcrumbs={[{ label: 'Dashboard' }]}
      />

      {/* Endereço por confirmar (ADR-0031 §5) — persistente, não dispensável.
          Fora do Suspense: o estado vem da sessão, já resolvida, e o aviso tem
          de estar visível no primeiro pixel — é ele que explica os travões. */}
      {!emailVerificado && <AvisoEmailPorConfirmar desfecho={desfechoVerificacao} />}

      {/* Checklist de primeiros passos (spec 19) — só em trial/pós-registo */}
      <Suspense fallback={null}>
        <ChecklistOnboarding
          tenantId={tenantId}
          userId={userId}
          forcar={vemDoOnboarding}
          emailVerificado={emailVerificado}
        />
      </Suspense>

      {/* KPIs Principais — só com VENDAS_POS, INVENTARIO ou COMPRAS activos */}
      {mostrarPrincipais && (
        <Suspense fallback={<KpiSkeleton />}>
          <KpisPrincipais tenantId={tenantId} userId={userId} />
        </Suspense>
      )}

      {/* KPIs Secundários — só com RH ou TICKETS activos */}
      {mostrarSecundarios && (
        <Suspense fallback={<SecondaryKpiSkeleton />}>
          <KpisSecundarios tenantId={tenantId} userId={userId} />
        </Suspense>
      )}

      {/* Accões Rápidas */}
      <Card>
        <CardHeader>
          <CardTitle>Accões Rápidas</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {ACCOES_RAPIDAS.map((accao) => (
              <Button
                key={accao.href}
                variant="outline"
                className="h-auto py-3 flex flex-col items-start gap-1 text-left"
                asChild
              >
                <Link href={accao.href}>
                  <span className="font-medium">{accao.titulo}</span>
                  <span className="text-xs text-muted-foreground font-normal">{accao.descricao}</span>
                </Link>
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
