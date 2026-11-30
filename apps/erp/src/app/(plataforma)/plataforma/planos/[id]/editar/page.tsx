import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/patterns';
import { exigirPlataformaAdmin } from '@/server/auth/plataforma-admin';
import { obterPlanoAdmin, contarAssinaturasDoPlano } from '@/server/services/plataforma/plano-admin.service';
import { obterPlanoComModulos } from '@/server/services/plataforma/plano.service';
import { PlanoForm } from '../../_components/plano-form';
import { serializarPlano } from '../../_components/plano-serializado';
import { PlanoModulosForm } from '../../_components/plano-modulos-form';

export const metadata = { title: 'Editar plano — Plataforma — GestPro' };

export default async function EditarPlanoPage({ params }: { params: Promise<{ id: string }> }) {
  await exigirPlataformaAdmin();
  const { id } = await params;
  const p = await obterPlanoAdmin(id);
  if (!p) notFound();

  const [comModulos, assinaturasAfectadas] = await Promise.all([
    obterPlanoComModulos(p.codigo),
    contarAssinaturasDoPlano(p.codigo),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader title={`Editar ${p.nome}`} description={`Plano ${p.codigo}`} />
      <PlanoForm plano={serializarPlano(p)} />
      <PlanoModulosForm
        codigoPlano={p.codigo}
        modulosIniciais={comModulos?.modulos ?? []}
        assinaturasAfectadas={assinaturasAfectadas}
      />
    </div>
  );
}
