import { cookies } from 'next/headers';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { AppSidebar } from '@/components/layout/AppSidebar';
import { COOKIE_BARRA_LATERAL, VALOR_RECOLHIDA } from '@/lib/barra-lateral';
import { AppHeader } from '@/components/layout/AppHeader';
import { SinoNotificacoes } from '@/components/layout/SinoNotificacoes';
import { FaixaLeitura } from '@/components/layout/FaixaLeitura';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { assinaturaService } from '@/server/services/plataforma/assinatura.service';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { PermissoesEfectivasProvider } from '@/components/providers/permissoes-efectivas-provider';

/**
 * Layout global do dashboard — Server Component.
 * Verifica autenticação com next-auth antes de renderizar.
 * Todos os filhos são Server Components por defeito.
 */
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Defesa em profundidade (#525, #537): o proxy já desvia a sessão sem tenant
  // (administrador da plataforma) para /plataforma; a guarda fá-lo também.
  const { session, tenantId, userId } = await exigirSessaoDeTenant();
  // Estado da barra lateral, escrito pelo próprio componente ao recolher/expandir.
  const barraRecolhida =
    (await cookies()).get(COOKIE_BARRA_LATERAL)?.value === VALOR_RECOLHIDA;

  // Permissões efectivas: papel ∩ módulos activos do tenant (ADR-0051 §4).
  // A sessão é lida dentro de permissoesDoPedido() — não se lê .permissions aqui.
  const permissoes = [...await permissoesDoPedido()];

  // Dias que faltam para o acesso fechar. Só se lê a assinatura quando a sessão
  // já diz que o tenant está em Leitura — nos outros 99,9% dos pedidos não há
  // consulta nenhuma, e o estado de acesso vem do JWT (ADR-0011).
  let diasDeLeitura = 0;
  if (session.user.acesso === 'leitura') {
    const assinatura = await runWithTenantContext({ tenantId, userId }, () =>
      assinaturaService.obterOuNulo({ tenantId, userId }),
    );
    diasDeLeitura = assinatura?.diasRestantesLeitura ?? 0;
  }

  return (
    <PermissoesEfectivasProvider permissoes={permissoes}>
      <div className="flex h-screen w-full overflow-hidden bg-background">
        {/* Sidebar esquerda — filtrada pelas permissões efectivas */}
        <AppSidebar
          userPermissions={permissoes}
          defaultCollapsed={barraRecolhida}
        />

        {/* Área de conteúdo principal */}
        <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
          {/* Cabeçalho com breadcrumbs, notificações e menu de utilizador */}
          <AppHeader
            notificationSlot={<SinoNotificacoes tenantId={tenantId} userId={userId} />}
          />

          {/* Modo de leitura: em todas as páginas, porque o bloqueio é em todas */}
          {session.user.acesso === 'leitura' && <FaixaLeitura diasRestantes={diasDeLeitura} />}

          {/* Conteúdo da página */}
          <main
            className="flex-1 overflow-auto"
            id="main-content"
            tabIndex={-1}
          >
            {children}
          </main>
        </div>
      </div>
    </PermissoesEfectivasProvider>
  );
}
