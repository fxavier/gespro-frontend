/**
 * Nova Regra de Comissão — Server Component shell.
 */
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { vendedorService } from '@/server/services/comercial/index';
import { listarCategorias } from '@/server/services/inventario/catalogo.service';
import { PageHeader } from '@/components/patterns';
import { NovaRegraComissaoForm } from './_components/nova-regra-comissao-form';

export default async function NovaRegraComissaoPage() {
  const { session, tenantId } = await exigirSessaoDeTenant();
  const ctx = { tenantId, userId: session.user.id };

  // Primeira página do `ComboboxRemoto` de vendedor (#265); o resto vem de `procurarVendedores`.
  const [vendedores, categorias] = await runWithTenantContext(ctx, () =>
    Promise.all([
      vendedorService.listar({ status: 'ATIVO', take: 20, orderBy: 'nome', order: 'asc' }, ctx),
      // #861: primeira página do `ComboboxRemoto` de categoria; o resto vem de `procurarCategoriasProduto`.
      listarCategorias({ ativo: true, take: 20 }, ctx),
    ]),
  );

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title="Nova Regra de Comissão"
        description="Defina as condições de cálculo de comissões"
        breadcrumbs={[
          { label: 'Vendas', href: '/vendas' },
          { label: 'Comissões', href: '/vendas/comissoes' },
          { label: 'Nova Regra' },
        ]}
      />
      <NovaRegraComissaoForm
        vendedoresIniciais={vendedores.items.map((v) => ({ value: v.id, label: v.nome }))}
        categoriasIniciais={categorias.items.map((c) => ({ value: c.id, label: c.nome }))}
      />
    </div>
  );
}
