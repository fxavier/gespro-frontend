/**
 * Novo circuito de aprovação de compras (#108) — Server Component.
 *
 * Exige `compras:configurar` (a mesma da action). A primeira página de utilizadores
 * (aprovadores possíveis) vem do servidor; o resto procura-se pelo `ComboboxRemoto`.
 */

import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { comprasService } from '@/server/services/compras/compras.service';
import { PageHeader } from '@/components/patterns';
import { SemPermissao } from '@/components/patterns/sem-permissao';
import { CircuitoForm } from '../_components/circuito-form';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';

const BREADCRUMBS = [
  { label: 'Compras', href: '/compras/requisicoes' },
  { label: 'Circuitos de aprovação', href: '/compras/configuracoes/circuitos-aprovacao' },
  { label: 'Novo circuito' },
];

export default async function NovoCircuitoPage() {
  const { session } = await exigirSessaoDeTenant();
  const { tenantId, id: userId } = session.user;
  const permissoes = await permissoesDoPedido();

  if (!permissoes.has('compras:configurar')) {
    return (
      <div className="p-6 space-y-6">
        <PageHeader title="Novo circuito de aprovação" breadcrumbs={BREADCRUMBS} />
        <SemPermissao
          mensagem="Não tem permissão para configurar circuitos de aprovação. Contacte o administrador do sistema."
          voltar={{ href: '/compras/configuracoes/circuitos-aprovacao', rotulo: 'Voltar aos circuitos' }}
        />
      </div>
    );
  }

  const ctx = { tenantId, userId };
  const utilizadores = await runWithTenantContext(ctx, () => comprasService.procurarAprovadores('', ctx));

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title="Novo circuito de aprovação"
        description="Níveis, faixas de valor, quórum e aprovadores. Só um circuito activo por tipo de documento."
        breadcrumbs={BREADCRUMBS}
      />
      <CircuitoForm utilizadoresIniciais={utilizadores} />
    </div>
  );
}
