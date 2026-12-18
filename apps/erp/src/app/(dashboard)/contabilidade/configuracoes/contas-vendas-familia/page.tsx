/**
 * Conta de vendas por família de produtos (#333) — Server Component.
 *
 * Para cada família (`CategoriaProduto`), a conta do grupo 71 que a receita das suas
 * linhas credita na factura, na venda POS e (em estorno) na nota de crédito. Sem conta,
 * a família credita 711. A pesquisa vai ao servidor e só oferece contas de movimento
 * activas do grupo 71.
 */

import Link from 'next/link';
import { exigirSessaoDeTenant } from '@/server/auth/sessao-tenant';
import { permissoesDoPedido } from '@/server/modulos/permissoes-do-pedido';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import {
  listarContasVendasCategoria,
  procurarContasVendas,
} from '@/server/services/financas/conta-vendas.service';
import { rotuloContaPGC } from '@/lib/nota-debito';
import { EmptyState, FormSection, PageHeader, type ComboboxOption } from '@/components/patterns';
import { ContaVendasFamiliaForm } from './_components/conta-vendas-familia-form';

const TITULO = 'Contas de vendas por família';
const BREADCRUMBS = [
  { label: 'Contabilidade', href: '/contabilidade' },
  { label: 'Configurações', href: '/contabilidade/configuracoes' },
  { label: 'Contas de vendas por família' },
];

export default async function ContasVendasFamiliaPage() {
  const { session } = await exigirSessaoDeTenant();
  const { tenantId, id: userId } = session.user;
  const permissoes = await permissoesDoPedido();

  if (!permissoes.has('financas:configurar')) {
    return (
      <div className="p-6 space-y-6">
        <PageHeader title={TITULO} breadcrumbs={BREADCRUMBS} />
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-6 text-sm">
          <p className="font-medium text-destructive">Acesso não autorizado</p>
          <p className="mt-1 text-muted-foreground">
            Não tem permissão para configurar as contas de vendas. Contacte o administrador do sistema.
          </p>
        </div>
      </div>
    );
  }

  const ctx = { tenantId, userId };
  const { configuracao, primeiraPagina } = await runWithTenantContext(ctx, async () => ({
    configuracao: await listarContasVendasCategoria(ctx),
    primeiraPagina: await procurarContasVendas('', ctx),
  }));
  const opcoesBase = primeiraPagina.map((c) => ({ value: c.id, label: rotuloContaPGC(c) }));

  return (
    <div className="p-6 space-y-6">
      <PageHeader
        title={TITULO}
        description="Conta do grupo 71 que a receita de cada família de produtos credita"
        breadcrumbs={BREADCRUMBS}
      />
      <FormSection
        title="Conta de vendas por família"
        description="A factura, a venda POS e a nota de crédito repartem a receita (sem IVA) pela família do produto de cada linha. Uma família sem conta — e as linhas sem produto — creditam 711 Mercadorias. A mudança só vale para documentos emitidos depois."
      >
        {configuracao.length === 0 ? (
          <EmptyState
            title="Sem famílias de produtos"
            description="Crie famílias (categorias) no catálogo de produtos para lhes atribuir uma conta de vendas."
            action={
              <Link href="/produtos/categorias" className="text-primary underline-offset-4 hover:underline">
                Ir para famílias de produtos
              </Link>
            }
          />
        ) : (
          <div className="space-y-6">
            {configuracao.map((linha) => {
              // Primeira página do grupo 71, fundida por id com a conta actual (que pode estar
              // fora da página, ou já inactiva).
              const opcoes = new Map<string, ComboboxOption>(opcoesBase.map((o) => [o.value, o]));
              if (linha.contaId && linha.codigo && linha.nome) {
                opcoes.set(linha.contaId, {
                  value: linha.contaId,
                  label: rotuloContaPGC({ codigo: linha.codigo, nome: linha.nome }),
                });
              }
              return (
                <ContaVendasFamiliaForm
                  key={linha.categoriaProdutoId}
                  categoriaProdutoId={linha.categoriaProdutoId}
                  rotulo={linha.categoriaNome}
                  contaId={linha.contaId}
                  opcoesIniciais={[...opcoes.values()]}
                />
              );
            })}
          </div>
        )}
      </FormSection>
    </div>
  );
}
