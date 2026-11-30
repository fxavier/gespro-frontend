/**
 * Ausências — Server Component (NUNCA 'use client').
 * Lista ausências dos colaboradores com DataTable + FilterBar.
 */

import { Suspense } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { z } from 'zod';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { prisma } from '@/server/db/client';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { Button } from '@/components/ui/button';
import { PageHeader, FilterBar, TableSkeleton } from '@/components/patterns';
import type { FilterConfig } from '@/components/patterns';
import { AusenciasTable } from './_components/ausencias-table';
import type { AusenciaRow } from './_components/ausencias-table';

const FiltroUrlSchema = z.object({
  search: z.string().optional(),
  status: z.string().optional(),
  cursor: z.string().optional(),
  take: z.coerce.number().int().positive().max(100).default(25),
});

type Filtro = z.infer<typeof FiltroUrlSchema>;
const FILTROS_DEFAULT: Filtro = { take: 25 };

/** Mês da folha a que a ausência pertence — o payroll agrupa por mês UTC de `dataInicio`. */
const mesDaFolha = (d: Date) => `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`;

async function AusenciasTableSection({
  filtros,
  tenantId,
  userId,
  podeAprovar,
}: {
  filtros: Filtro;
  tenantId: string;
  userId: string;
  podeAprovar: boolean;
}) {
  const ctx = { tenantId, userId };

  const rows = await runWithTenantContext(ctx, () =>
    prisma.ausencia.findMany({
      where: {
        tenantId,
        ...(filtros.status ? { status: filtros.status as never } : {}),
      },
      include: {
        colaborador: { select: { nome: true } },
      },
      orderBy: { dataInicio: 'desc' },
      take: filtros.take,
      ...(filtros.cursor ? { cursor: { id: filtros.cursor }, skip: 1 } : {}),
    })
  );

  // #94 — aprovar uma ausência de um mês com folha já criada obriga a recalcular essa folha.
  const pendentes = rows.filter((a) => a.status === 'PENDENTE');
  const folhas = pendentes.length
    ? await runWithTenantContext(ctx, () =>
        prisma.folhaPagamento.findMany({
          where: {
            tenantId,
            OR: pendentes.map((a) => ({
              anoReferencia: a.dataInicio.getUTCFullYear(),
              mesReferencia: a.dataInicio.getUTCMonth() + 1,
            })),
          },
          select: { anoReferencia: true, mesReferencia: true },
        })
      )
    : [];
  const mesesComFolha = new Set(folhas.map((f) => `${f.anoReferencia}-${f.mesReferencia}`));

  const data: AusenciaRow[] = rows.map((a) => ({
    id: a.id,
    colaboradorNome: a.colaborador?.nome ?? '—',
    tipo: a.tipo,
    dataInicio: a.dataInicio,
    dataFim: a.dataFim,
    diasAusencia: a.diasAusencia,
    justificada: a.justificada,
    status: a.status,
    folhaDoMesExiste: mesesComFolha.has(mesDaFolha(a.dataInicio)),
  }));

  const nextCursor = data.length === filtros.take ? data[data.length - 1]?.id : undefined;

  return <AusenciasTable data={data} nextCursor={nextCursor} podeAprovar={podeAprovar} />;
}

const FILTER_CONFIG: FilterConfig[] = [
  {
    key: 'status',
    label: 'Estado',
    options: [
      { label: 'Pendente', value: 'PENDENTE' },
      { label: 'Aprovada', value: 'APROVADA' },
      { label: 'Rejeitada', value: 'REJEITADA' },
    ],
  },
];

export default async function AusenciasPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const { session } = await exigirSessaoDeTenant();

  const { tenantId, id: userId } = session.user;
  const permissoes = await permissoesDoPedido();
  const podeAprovar = permissoes.has('rh:ausencias:aprovar');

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
        title="Ausências"
        description="Registar e gerir ausências dos colaboradores"
        breadcrumbs={[
          { label: 'RH', href: '/rh/colaboradores' },
          { label: 'Ausências' },
        ]}
        actions={
          <Button size="sm" asChild>
            <Link href="/rh/ausencias/nova">
              <Plus className="h-4 w-4 mr-1.5" />
              Registar Ausência
            </Link>
          </Button>
        }
      />

      <FilterBar filters={FILTER_CONFIG} />

      <Suspense
        key={JSON.stringify(filtros)}
        fallback={<TableSkeleton rows={8} cols={6} />}
      >
        <AusenciasTableSection filtros={filtros} tenantId={tenantId} userId={userId} podeAprovar={podeAprovar} />
      </Suspense>
    </div>
  );
}
