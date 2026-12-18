/**
 * Nova vigência IRPS — Server Component.
 * #710: tabela geral (coluna 0) + uma tabela por número de dependentes.
 * D4: pré-preenchido com os escalões da vigência em vigor.
 */

import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { PayrollService } from '@/server/services/pessoas-projetos/payroll.service';
import { PageHeader } from '@/components/patterns';
import { diaIsoMaputo } from '@/lib/format-date';
import type { EscalaoInicial } from './_components/irps-nova-form';
import { IRPSNovaForm } from './_components/irps-nova-form';

export default async function IRPSNovaPage() {
  const { session } = await exigirSessaoDeTenant();
  const { tenantId, id: userId } = session.user;
  const ctx = { tenantId, userId };

  const todosEscaloes = await runWithTenantContext(ctx, () =>
    PayrollService.listarEscaloesIRPS(ctx),
  );

  // Vigentes (vigenciaFim IS NULL) — D4: pré-preenchimento.
  // #710: TODAS as colunas de dependentes — a vigência nova fecha-as todas, e
  // pré-preencher só a coluna 0 apagaria em silêncio as tabelas por dependentes.
  const vigentes = todosEscaloes
    .filter((e) => e.vigenciaFim === null)
    .sort((a, b) => a.numeroDependentes - b.numeroDependentes || a.ordem - b.ordem);

  // Serializa Decimal→string para passar SC→CC
  const escaloesIniciais: EscalaoInicial[] = vigentes.map((e) => ({
    limiteInferior: e.limiteInferior.toString(),
    limiteSuperior: e.limiteSuperior?.toString() ?? null,
    taxa: e.taxa.toString(),
    parcelaAbater: e.parcelaAbater.toString(),
    numeroDependentes: e.numeroDependentes,
  }));

  // Mês/ano por omissão: dia civil em Maputo (evita `new Date()` no client)
  const hojeMaputo = diaIsoMaputo();
  const defaultAno = Number(hojeMaputo.slice(0, 4));
  const defaultMes = Number(hojeMaputo.slice(5, 7));

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title="Nova vigência IRPS"
        description="Tabela geral de escalões e, se a lei as fixar, tabelas por número de dependentes"
        breadcrumbs={[
          { label: 'RH', href: '/rh/colaboradores' },
          { label: 'Salários', href: '/rh/payroll' },
          { label: 'Tabelas INSS/IRPS', href: '/rh/payroll/tabelas' },
          { label: 'Nova vigência IRPS' },
        ]}
      />
      <IRPSNovaForm
        escaloesIniciais={escaloesIniciais}
        defaultMes={defaultMes}
        defaultAno={defaultAno}
      />
    </div>
  );
}
