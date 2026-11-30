import { PageHeader } from '@/components/patterns';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { listarModulosDoTenant } from '@/server/services/plataforma/modulos.service';
import { ListaModulos } from './_components/lista-modulos';

export const metadata = { title: 'Módulos — GestPro' };

/**
 * /definicoes/modulos — ligar e desligar módulos por tenant (spec 26, ADR-0051).
 *
 * Server Component: lê o estado dos módulos da base e passa-o ao componente
 * cliente. A guarda de permissão está no layout.tsx da mesma pasta.
 */
export default async function DefinicoesModulosPage() {
  const { tenantId, userId } = await exigirSessaoDeTenant();

  const modulos = await listarModulosDoTenant({ tenantId, userId });

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title="Módulos"
        description="Ligue e desligue módulos do ERP para o seu tenant. Os dados são sempre preservados."
        breadcrumbs={[
          { label: 'Administração', href: '/core-tenancy' },
          { label: 'Módulos' },
        ]}
      />
      <ListaModulos modulos={modulos} />
    </div>
  );
}
