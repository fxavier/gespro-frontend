/**
 * Editar Vendedor (#131) — Server Component (NUNCA 'use client').
 * Formulário interactivo em EditarVendedorForm (Client Component).
 */

import { notFound, redirect } from 'next/navigation';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { vendedorService } from '@/server/services/comercial/index';
import { NotFoundError } from '@/lib/errors';
import { PageHeader } from '@/components/patterns';
import { EditarVendedorForm } from './_components/editar-vendedor-form';

interface Props {
  params: Promise<{ id: string }>;
}

export default async function EditarVendedorPage({ params }: Props) {
  const { id } = await params;

  const { session } = await exigirSessaoDeTenant();

  const { tenantId, id: userId } = session.user;
  const ctx = { tenantId, userId };
  const permissoes = await permissoesDoPedido();

  let vendedor;
  try {
    vendedor = await runWithTenantContext(ctx, () => vendedorService.obter(id, ctx));
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }

  const perfil = `/vendas/vendedores/${id}`;
  if (!permissoes.has('vendas:vendedores:editar')) redirect(perfil);

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title="Editar Vendedor"
        description={vendedor.nome}
        breadcrumbs={[
          { label: 'Vendas', href: '/vendas' },
          { label: 'Vendedores', href: '/vendas/vendedores' },
          { label: vendedor.nome, href: perfil },
          { label: 'Editar' },
        ]}
      />

      <EditarVendedorForm
        id={id}
        valores={{
          nome: vendedor.nome,
          email: vendedor.email,
          telefone: vendedor.telefone,
          metaMensal: vendedor.metaMensal != null ? Number(vendedor.metaMensal) : null,
          status: vendedor.status as 'ATIVO' | 'INATIVO' | 'SUSPENSO',
          observacoes: vendedor.observacoes,
        }}
      />
    </div>
  );
}
