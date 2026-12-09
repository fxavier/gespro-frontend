/**
 * `/registo` — o formulário público passou a ser servido pelo ERP (ADR-0031).
 *
 * Porquê aqui e não no site: o requisito «a sessão tem de existir no fim da
 * submissão» colide com «o cookie pertence a app.gestpro.co.mz». Servir o
 * formulário na origem que emite o cookie elimina o problema; qualquer das
 * alternativas (fetch cross-origin com `SameSite=None`, ou ressuscitar o
 * handoff do ADR-0013 §5) protegia-o com aparato novo. Ver ADR-0031.
 *
 * Server Component, com a interactividade na folha (`registo-form.tsx`) — o
 * mesmo molde de `/auth/login` e `/auth/mudar-palavra-passe`.
 *
 * `noindex` + canónico para `https://gestpro.co.mz/comecar` (Requisito 2.4):
 * a entrada pública do funil é a do site; esta rota é o destino dela, não uma
 * segunda morada a indexar. A tensão entre as duas directivas está registada
 * em `docs/handoff/s21-l3-ecra-registo.md`.
 */

import type { Metadata } from 'next';
import Link from 'next/link';
import { TRIAL_DIAS, type PlanoId } from '@/lib/planos';
import { listarPlanosPublicos } from '@/server/services/plataforma/plano.service';
import { getProvincias } from '@/lib/provincias-mocambique';
import { normalizarUtm, urlSite } from '@/server/analytics/plausible';
import { RegistoForm } from './registo-form';
import { Logotipo } from '@/components/layout/Logotipo';

type Parametros = Record<string, string | string[] | undefined>;

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: 'Criar conta · GestPro',
    description: `Comece a usar o GestPro com ${TRIAL_DIAS} dias gratuitos, sem cartão.`,
    // Lido em runtime (e não numa constante de módulo) para o canónico
    // acompanhar o ambiente em vez de ficar fixado no `next build`.
    alternates: { canonical: `${urlSite()}/comecar` },
    robots: { index: false, follow: false },
  };
}

/** O plano do URL, se estiver no catálogo; senão o PROFISSIONAL, ou o primeiro disponível. */
function planoEscolhido(bruto: string | string[] | undefined, disponiveis: PlanoId[]): PlanoId {
  const valor = Array.isArray(bruto) ? bruto[0] : bruto;
  const normalizado = valor?.trim().toUpperCase() ?? '';
  if (disponiveis.includes(normalizado)) return normalizado;
  return disponiveis.includes('PROFISSIONAL') ? 'PROFISSIONAL' : (disponiveis[0] ?? '');
}

export default async function RegistoPage({
  searchParams,
}: {
  searchParams: Promise<Parametros>;
}) {
  const parametros = await searchParams;
  // Catálogo da tabela `Plano` (ADR-0049): só os não arquivados, por `ordem`.
  const catalogo = await listarPlanosPublicos();
  const plano = planoEscolhido(
    parametros.plano,
    catalogo.map((p) => p.id),
  );

  // Os `utm_*` chegam do site no encaminhamento 307 de `/comecar` e seguem
  // para o evento de conversão. Normalizados aqui — só as cinco chaves
  // conhecidas atravessam a fronteira RSC (Requisito 7.2).
  const utm = normalizarUtm(parametros);

  const planos = catalogo.map((p) => ({
    id: p.id,
    nome: p.nome,
    descricao: p.descricao,
    preco: p.precoMensal,
  }));

  return (
    <main className="min-h-screen bg-background text-foreground px-6 py-12">
      <div className="mx-auto w-full max-w-xl space-y-8">
        <header className="space-y-3 text-center">
          <Link
            href={urlSite()}
            className="inline-flex items-center gap-2.5 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          >
            <Logotipo className="[&>svg]:size-9 [&>span]:text-2xl" />
          </Link>
          <h1 className="text-3xl font-semibold tracking-tight">
            Criar a conta da sua empresa
          </h1>
          <p className="text-sm text-muted-foreground">
            {TRIAL_DIAS} dias gratuitos, sem cartão. Entra no produto assim que submeter.
          </p>
        </header>

        <div className="rounded-xl border border-transparent bg-card p-6 shadow-md dark:border-border">
          <RegistoForm
            planos={planos}
            planoInicial={plano}
            provincias={getProvincias()}
            utm={utm}
            turnstileSiteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? ''}
            urlSite={urlSite()}
          />
        </div>

        <p className="text-center text-sm text-muted-foreground">
          Já tem conta?{' '}
          <Link href="/auth/login" className="underline underline-offset-4 hover:text-foreground">
            Iniciar sessão
          </Link>
        </p>
      </div>
    </main>
  );
}
