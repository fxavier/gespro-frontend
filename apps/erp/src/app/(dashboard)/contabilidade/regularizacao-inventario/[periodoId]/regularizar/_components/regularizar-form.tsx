'use client';

/**
 * Pré-visualização e execução da regularização (ADR-0042 §2–§3). Os custos declarados entram por
 * produto; «Recalcular» pede ao servidor os mesmos números que a regularização vai gravar.
 * useTransition + router.push (CLAUDE.md: formulários cuja action muda a página).
 */
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { AlertTriangle, Loader2, RefreshCw, Boxes } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatMZN } from '@/lib/format-currency';
import { TEXTOS_RECUSA_REGULARIZACAO } from '@/lib/textos-recusa-contabilidade';
import {
  preverRegularizacaoAction,
  regularizarInventarioAction,
} from '@/server/actions/financas-inventario.actions';
import type { Serializado } from '@/server/serializar';
import type { PrevisaoRegularizacao, ProdutoEmFalta } from '@/server/services/financas/regularizacao-inventario.service';

type Previsao = Serializado<PrevisaoRegularizacao>;
type Custos = Record<string, string>;

const RE_CUSTO = /^\d+(\.\d{1,6})?$/;
/** Os produtos já pedidos continuam no ecrã depois de «Recalcular», para o custo se poder corrigir. */
const juntar = (a: ProdutoEmFalta[], b: ProdutoEmFalta[]) => [...new Map([...a, ...b].map((p) => [p.produtoId, p])).values()];
const preenchidos = (c: Custos): Custos =>
  Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.trim().replace(',', '.')]).filter(([, v]) => v !== ''));

function CamposDeCusto({
  titulo,
  descricao,
  produtos,
  valores,
  onChange,
}: {
  titulo: string;
  descricao: string;
  produtos: ProdutoEmFalta[];
  valores: Custos;
  onChange: (produtoId: string, valor: string) => void;
}) {
  if (!produtos.length) return null;
  return (
    <section className="rounded-lg border bg-card p-4 space-y-3">
      <div>
        <h2 className="font-semibold">{titulo}</h2>
        <p className="text-sm text-muted-foreground">{descricao}</p>
      </div>
      <div className="space-y-2">
        {produtos.map((p) => {
          const valor = valores[p.produtoId] ?? '';
          const invalido = valor.trim() !== '' && !RE_CUSTO.test(valor.trim().replace(',', '.'));
          return (
            <div key={p.produtoId} className="grid gap-2 sm:grid-cols-[1fr_10rem_auto] items-center">
              <label htmlFor={`custo-${p.produtoId}`} className="text-sm">
                <span className="font-mono text-xs">{p.sku}</span> {p.nome}
                <span className="text-muted-foreground"> · {p.quantidade} un.</span>
              </label>
              <Input
                id={`custo-${p.produtoId}`}
                inputMode="decimal"
                placeholder={p.sugestao}
                value={valor}
                aria-invalid={invalido}
                onChange={(e) => onChange(p.produtoId, e.target.value)}
              />
              <Button type="button" size="sm" variant="ghost" onClick={() => onChange(p.produtoId, p.sugestao)}>
                Usar preço de compra ({p.sugestao})
              </Button>
              {invalido ? (
                <p className="text-xs text-destructive sm:col-span-3">Custo unitário inválido — use um número, até 6 casas decimais.</p>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function RegularizarForm({ periodoId, previsaoInicial }: { periodoId: string; previsaoInicial: Previsao }) {
  const [previsao, setPrevisao] = useState<Previsao>(previsaoInicial);
  const [custosIniciais, setCustosIniciais] = useState<Custos>({});
  const [custosDeclarados, setCustosDeclarados] = useState<Custos>({});
  const [pedidosIniciais, setPedidosIniciais] = useState(previsaoInicial.inicialEmFalta);
  const [pedidosSemCusto, setPedidosSemCusto] = useState(previsaoInicial.semCusto);
  const [erro, setErro] = useState<string | null>(null);
  const [aCorrer, iniciar] = useTransition();
  const router = useRouter();

  const entrada = () => ({
    periodoId,
    custosIniciais: preenchidos(custosIniciais),
    custosDeclarados: preenchidos(custosDeclarados),
  });

  function recalcular() {
    setErro(null);
    iniciar(async () => {
      const res = await preverRegularizacaoAction(entrada());
      if (!res.ok) {
        setErro(res.error?.message ?? 'Não foi possível recalcular');
        return;
      }
      setPrevisao(res.data);
      setPedidosIniciais((a) => juntar(a, res.data.inicialEmFalta));
      setPedidosSemCusto((a) => juntar(a, res.data.semCusto));
    });
  }

  function regularizar() {
    setErro(null);
    iniciar(async () => {
      const res = await regularizarInventarioAction(entrada());
      if (!res.ok) {
        const codigo = (res.error as { code?: string })?.code ?? '';
        setErro(TEXTOS_RECUSA_REGULARIZACAO[codigo] ?? res.error?.message ?? 'Erro ao regularizar');
        return;
      }
      toast.success(`Inventário de ${previsao.periodo.codigo} regularizado`);
      router.push(`/contabilidade/regularizacao-inventario/${periodoId}`);
    });
  }

  const emFalta = previsao.inicialEmFalta.length + previsao.semCusto.length;
  const bloqueado = previsao.impedimentos.length > 0;
  const resumo: Array<[string, string]> = [
    ['Inventário inicial (Ei)', previsao.valorEi],
    ['Compras do período', previsao.compras],
    ['Inventário final (Ef)', previsao.valorEf],
    ['Custo das mercadorias vendidas', previsao.cmv],
  ];
  if (previsao.inicial) {
    resumo.push(
      ['Saldo de compras anterior (211)', previsao.saldo211Anterior],
      ['Custo anterior levado a 6112', previsao.ajusteCusto],
      ['Levado a 59 Resultados transitados', previsao.ajusteResultadosTransitados],
    );
  }

  return (
    <div className="space-y-6">
      {bloqueado ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm space-y-2">
          {previsao.impedimentos.map((c) => (
            <p key={c} className="flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 mt-0.5 text-destructive shrink-0" />
              <span>{TEXTOS_RECUSA_REGULARIZACAO[c] ?? c}</span>
            </p>
          ))}
        </div>
      ) : null}

      {previsao.inicial ? (
        <p className="rounded-lg border border-info/40 bg-info/10 p-4 text-sm text-muted-foreground">
          É a primeira regularização: o inventário inicial é o stock no início do período, valorizado pelo
          custo unitário que declarar. A diferença para o saldo antigo de compras (211) é custo das vendas
          ainda não reconhecido.
        </p>
      ) : null}

      <CamposDeCusto
        titulo="Inventário inicial — custo unitário"
        descricao="Produtos com stock no início do período. O preço de compra do catálogo é só uma sugestão."
        produtos={pedidosIniciais}
        valores={custosIniciais}
        onChange={(id, v) => setCustosIniciais((c) => ({ ...c, [id]: v }))}
      />
      <CamposDeCusto
        titulo="Produtos sem custo conhecido"
        descricao="Têm stock no fim do período, mas nem inventário inicial nem compra no período."
        produtos={pedidosSemCusto}
        valores={custosDeclarados}
        onChange={(id, v) => setCustosDeclarados((c) => ({ ...c, [id]: v }))}
      />

      <dl className="rounded-lg border bg-card p-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {resumo.map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="font-medium tabular-nums">{formatMZN(v)}</dd>
          </div>
        ))}
      </dl>
      {Number(previsao.cmv) < 0 ? (
        <p className="text-sm text-warning">
          O custo das vendas sai negativo: há stock no fim do período sem a compra correspondente no razão
          (por exemplo, uma compra lançada directamente a 6112). O lançamento inverte as partidas.
        </p>
      ) : null}

      <section className="rounded-lg border bg-card overflow-x-auto">
        <h2 className="font-semibold px-4 pt-4">Lançamento a gravar</h2>
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="border-b">
              <th className="py-2 px-4 text-left font-medium text-muted-foreground">Conta</th>
              <th className="py-2 px-4 text-left font-medium text-muted-foreground">Descrição</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Débito</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Crédito</th>
            </tr>
          </thead>
          <tbody>
            {previsao.partidas.map((p, i) => (
              <tr key={i} className="border-b last:border-0">
                <td className="py-2 px-4 font-mono">{p.contaCodigo}</td>
                <td className="py-2 px-4">{p.historico}</td>
                <td className="py-2 px-4 text-right">{p.tipo === 'DEBITO' ? formatMZN(p.valor) : ''}</td>
                <td className="py-2 px-4 text-right">{p.tipo === 'CREDITO' ? formatMZN(p.valor) : ''}</td>
              </tr>
            ))}
            {previsao.partidas.length === 0 ? (
              <tr><td colSpan={4} className="py-3 px-4 text-muted-foreground">Sem movimento: a regularização fica registada sem lançamento.</td></tr>
            ) : null}
          </tbody>
        </table>
      </section>

      <section className="rounded-lg border bg-card overflow-x-auto">
        <h2 className="font-semibold px-4 pt-4">Inventário final por produto</h2>
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="border-b">
              <th className="py-2 px-4 text-left font-medium text-muted-foreground">Produto</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Qtd. inicial</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Qtd. recebida</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Qtd. final</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Custo unitário</th>
              <th className="py-2 px-4 text-right font-medium text-muted-foreground">Valor final</th>
            </tr>
          </thead>
          <tbody>
            {previsao.linhas.map((l) => (
              <tr key={l.produtoId} className="border-b last:border-0">
                <td className="py-2 px-4"><span className="font-mono text-xs">{l.sku}</span> {l.nome}</td>
                <td className="py-2 px-4 text-right">{l.quantidadeEi}</td>
                <td className="py-2 px-4 text-right">{l.quantidadeRecebida}</td>
                <td className="py-2 px-4 text-right">{l.quantidadeEf}</td>
                <td className="py-2 px-4 text-right">{l.origemCusto ? l.custoUnitario : '—'}</td>
                <td className="py-2 px-4 text-right">{formatMZN(l.valorEf)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {erro ? (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm">{erro}</p>
      ) : null}

      <div className="flex gap-3">
        <Button type="button" variant="outline" onClick={recalcular} disabled={aCorrer}>
          <RefreshCw className="h-4 w-4 mr-1.5" />
          Recalcular
        </Button>
        <Button type="button" onClick={regularizar} disabled={aCorrer || bloqueado}>
          {aCorrer ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Boxes className="h-4 w-4 mr-1.5" />}
          Regularizar {previsao.periodo.codigo}
          {emFalta ? ` (faltam ${emFalta} custo${emFalta > 1 ? 's' : ''})` : ''}
        </Button>
      </div>
    </div>
  );
}
