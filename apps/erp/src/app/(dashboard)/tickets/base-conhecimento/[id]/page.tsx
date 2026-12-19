/**
 * Detalhe de artigo da Base de Conhecimento — Server Component.
 */

import { notFound } from 'next/navigation';
import { Eye, ThumbsUp, ThumbsDown } from 'lucide-react';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { baseConhecimentoService } from '@/server/services/operacoes/ticket.service';
import { PageHeader } from '@/components/patterns';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { formatarData } from '@/lib/format-date';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function ArtigoBaseConhecimentoPage({ params }: PageProps) {
  const { id } = await params;
  const { session } = await exigirSessaoDeTenant();
  const ctx = { tenantId: session.user.tenantId, userId: session.user.id };

  const artigo = await runWithTenantContext(ctx, () => baseConhecimentoService.obterArtigo(id, ctx));
  if (!artigo) notFound();

  // ponytail: conteúdo mostrado como texto (markdown simples); renderizador quando houver formatação rica.
  const conteudo = artigo.conteudo.replace(/^#\s+.*\n+/, '');

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title={artigo.titulo}
        description={artigo.resumo ?? undefined}
        breadcrumbs={[
          { label: 'Tickets', href: '/tickets' },
          { label: 'Base de Conhecimento', href: '/tickets/base-conhecimento' },
          { label: artigo.titulo },
        ]}
      />

      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <Badge variant="outline">{artigo.categoria}</Badge>
        {artigo.visibilidade === 'INTERNA' && <Badge variant="secondary">Interno</Badge>}
        <span className="flex items-center gap-1"><Eye className="h-3 w-3" />{artigo.visualizacoes} visualizações</span>
        <span className="flex items-center gap-1"><ThumbsUp className="h-3 w-3" />{artigo.util} útil</span>
        <span className="flex items-center gap-1"><ThumbsDown className="h-3 w-3" />{artigo.naoUtil} não útil</span>
        <span>Por {artigo.autorNome} · actualizado em {formatarData(artigo.updatedAt)}</span>
      </div>

      <Card>
        <CardContent className="p-6">
          <div className="text-sm leading-relaxed whitespace-pre-wrap">{conteudo}</div>
        </CardContent>
      </Card>

      {artigo.tags.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {artigo.tags.map((t) => (
            <Badge key={t} variant="secondary" className="text-xs">#{t}</Badge>
          ))}
        </div>
      )}
    </div>
  );
}
