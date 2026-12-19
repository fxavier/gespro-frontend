/**
 * Integração contabilística das vendas POS (ADR-0057 §6, issue #334) — Server Component.
 *
 * Imediata (um lançamento por venda) ou por sessão POS (um lançamento por sessão e período, no
 * fecho da sessão). Cada sessão POS fixa o modo ao abrir: mudar aqui vale para as seguintes.
 */

import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { obterIntegracaoVendasPOS } from '@/server/services/financas/integracao-pos';
import { FormSection, PageHeader } from '@/components/patterns';
import { IntegracaoPOSForm } from './_components/integracao-pos-form';

const TITULO = 'Integração contabilística das vendas POS';
const BREADCRUMBS = [
  { label: 'Contabilidade', href: '/contabilidade' },
  { label: 'Configurações', href: '/contabilidade/configuracoes' },
  { label: 'Integração das vendas POS' },
];

export default async function IntegracaoPOSPage() {
  const { session } = await exigirSessaoDeTenant();
  const { tenantId, id: userId } = session.user;
  const permissoes = await permissoesDoPedido();

  if (!permissoes.has('financas:configurar')) {
    return (
      <div className="p-6 space-y-6">
        <PageHeader title={TITULO} breadcrumbs={BREADCRUMBS} />
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-6 text-sm">
          <p className="font-medium text-destructive">Acesso não autorizado</p>
          <p className="mt-1 text-muted-foreground">
            Não tem permissão para configurar a integração das vendas POS. Contacte o administrador do sistema.
          </p>
        </div>
      </div>
    );
  }

  const ctx = { tenantId, userId };
  const modo = await runWithTenantContext(ctx, () => obterIntegracaoVendasPOS(ctx));

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title={TITULO}
        description="Como as vendas do POS chegam ao diário de vendas"
        breadcrumbs={BREADCRUMBS}
      />
      <FormSection
        title="Modo de integração"
        description="O documento fiscal (Factura-Recibo ou Factura) sai sempre no momento da venda. O que muda é quando e como a venda é lançada na contabilidade. Cada sessão POS fica com o modo em vigor quando abriu: uma mudança aqui vale para as sessões abertas a seguir."
      >
        <IntegracaoPOSForm modo={modo} />
      </FormSection>
    </div>
  );
}
