/**
 * Qualidade — Server Component (NUNCA 'use client').
 * Vista de qualidade baseada nas ordens de produção concluídas.
 */

import { Suspense } from 'react';
import { z } from 'zod';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { kpisQualidade, listarQualidadeOrdens } from '@/server/services/pessoas-projetos/producao.service';
import {
  PageHeader,
  FilterBar,
  TableSkeleton,
  KpiCard,
} from '@/components/patterns';
import type { FilterConfig } from '@/components/patterns';
import { QualidadeTable } from './_components/qualidade-table';
import type { QualidadeRow } from './_components/qualidade-table';

const FiltroUrlSchema = z.object({
  status: z.string().optional(),
  cursor: z.string().optional(),
  take: z.coerce.number().int().positive().max(100).default(25),
});

type Filtro = z.infer<typeof FiltroUrlSchema>;
const FILTROS_DEFAULT: Filtro = { take: 25 };

async function QualidadeKpis({ tenantId, userId }: { tenantId: string; userId: string }) {
  const ctx = { tenantId, userId };

  const { concluidas, emProducao, totalOrdens } = await runWithTenantContext(ctx, () => kpisQualidade(ctx));

  const taxaConclusao = totalOrdens > 0 ? Math.round((concluidas / totalOrdens) * 100) : 0;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
      <KpiCard title="Concluídas" value={String(concluidas)} />
      <KpiCard title="Em Produção" value={String(emProducao)} />
      <KpiCard title="Taxa de Conclusão" value={`${taxaConclusao}%`} />
    </div>
  );
}

async function QualidadeTableSection({
  filtros,
  tenantId,
  userId,
}: {
  filtros: Filtro;
  tenantId: string;
  userId: string;
}) {
  const ctx = { tenantId, userId };

  const rows = await runWithTenantContext(ctx, () => listarQualidadeOrdens(filtros, ctx));

  const data: QualidadeRow[] = rows.map((o) => ({
    id: o.id,
    numero: o.numero,
    nomeProduto: o.nomeProduto,
    quantidade: Number(o.quantidade),
    progresso: o.progresso,
    qualidadeAprovada: o.qualidadeAprovada,
    status: o.status,
    dataFimReal: o.dataFimReal,
  }));

  const nextCursor = data.length === filtros.take ? data[data.length - 1]?.id : undefined;

  return <QualidadeTable data={data} nextCursor={nextCursor} />;
}

const FILTER_CONFIG: FilterConfig[] = [
  {
    key: 'status',
    label: 'Estado',
    options: [
      { label: 'Concluída', value: 'CONCLUIDA' },
      { label: 'Em Produção', value: 'EM_PRODUCAO' },
      { label: 'Pausada', value: 'PAUSADA' },
      { label: 'Cancelada', value: 'CANCELADA' },
    ],
  },
];

export default async function QualidadePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const { session } = await exigirSessaoDeTenant();

  const { tenantId, id: userId } = session.user;

  const rawParams = await searchParams;
  const flatParams: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawParams)) {
    if (typeof v === 'string') flatParams[k] = v;
    else if (Array.isArray(v)) flatParams[k] = v[0] ?? '';
  }

  const parseResult = FiltroUrlSchema.safeParse(flatParams);
  const filtros = parseResult.success ? parseResult.data : FILTROS_DEFAULT;

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title="Controlo de Qualidade"
        description="Conformidade e taxas de produção das ordens"
        breadcrumbs={[
          { label: 'Produção', href: '/producao' },
          { label: 'Qualidade' },
        ]}
      />

      <Suspense fallback={<div className="grid grid-cols-1 sm:grid-cols-3 gap-4 animate-pulse">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-24 bg-muted rounded-lg" />)}</div>}>
        <QualidadeKpis tenantId={tenantId} userId={userId} />
      </Suspense>

      <FilterBar filters={FILTER_CONFIG} />

      <Suspense
        key={JSON.stringify(filtros)}
        fallback={<TableSkeleton rows={8} cols={7} />}
      >
        <QualidadeTableSection filtros={filtros} tenantId={tenantId} userId={userId} />
      </Suspense>
    </div>
  );
}
