import { PageHeader } from '@/components/patterns';
import { exigirPlataformaAdmin } from '@/server/auth/plataforma-admin';
import { listarTenantsPlataforma } from '@/server/services/plataforma/tenant-admin.service';
import { TenantsTabela } from './_components/tenants-tabela';

export const metadata = { title: 'Empresas — Plataforma — GestPro' };

/**
 * Empresas clientes (#35): os dois motivos por que uma empresa fica sem acesso, lado a lado e
 * nunca misturados — o comercial (Assinatura) e a decisão da GestPro (desactivação). Quem foi
 * desactivado pela GestPro continua sem acesso mesmo depois de pagar (ADR-0032 §4).
 */
export default async function TenantsPage() {
  await exigirPlataformaAdmin();
  const tenants = await listarTenantsPlataforma();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Empresas"
        description="Situação comercial e decisão da GestPro, em separado. Desactivar fecha o acesso na próxima renovação da sessão (até 15 minutos) e não apaga nada."
      />
      <TenantsTabela
        tenants={tenants.map((t) => ({ ...t, desactivadoPelaGestProEm: t.desactivadoPelaGestProEm?.toISOString() ?? null }))}
      />
    </div>
  );
}
