'use client';

/**
 * Folha cliente de `/registo` (ADR-0031, tarefas 3.1 e 3.3).
 *
 * Usa o MESMO schema do servidor (`RegistoTenantSchema`) — não há aqui uma
 * segunda regra de validação a divergir da primeira.
 *
 * Duas armadilhas conhecidas deste repositório, fechadas de propósito:
 *
 *  1. **Um `zodResolver` que recusa sem o campo mostrar o erro dá um botão que
 *     não faz nada.** Todos os campos, `captchaToken` incluído, têm
 *     `<FormMessage />`. É a metade visível da issue #44.
 *  2. **O widget anti-robô não se remonta a cada tecla** (issue #43): o
 *     `WidgetTurnstile` monta uma vez por chave e repõe-se por contador.
 *
 * Sem modais: o ecrã inteiro é a rota (ui-conventions).
 */

import { startTransition, useActionState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, ArrowRight, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Combobox } from '@/components/patterns';
import { Input } from '@/components/ui/input';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import {
  WidgetTurnstile,
  type ManipuladorTurnstile,
} from '@/components/seguranca/turnstile';
import { RegistoTenantSchema, type RegistoTenantInput } from '@/lib/validations/onboarding';
import type { PlanoId, Preco } from '@/lib/planos';
import { registarTenantPublico, type EstadoRegisto } from './actions';
import { captchaConfigurado, valorInicialCaptcha } from './captcha';
import { CAMPO_POR_CODIGO, DESTINO_DO_ERRO } from './erros-campo';

export interface PlanoResumo {
  id: PlanoId;
  nome: string;
  descricao: string;
  preco: Preco;
}

export interface RegistoFormProps {
  planos: PlanoResumo[];
  planoInicial: PlanoId;
  provincias: string[];
  utm: Record<string, string>;
  turnstileSiteKey: string;
  /** Base do site de marketing, onde vivem `/termos` e `/privacidade`. */
  urlSite: string;
}

function novaChave(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Ambientes sem `crypto.randomUUID` (contexto não seguro). A chave só tem de
  // ser única por tentativa; não é um segredo.
  return `reg-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function RegistoForm({
  planos,
  planoInicial,
  provincias,
  utm,
  turnstileSiteKey,
  urlSite,
}: RegistoFormProps) {
  const temCaptcha = captchaConfigurado(turnstileSiteKey);

  // Uma chave de idempotência por TENTATIVA. Estável enquanto a tentativa
  // durar (protege o duplo envio), renovada quando a tentativa falha — o
  // `captchaToken` é de uso único e entra no `fingerprint` do corpo, portanto
  // uma tentativa corrigida com a chave anterior receberia, por contrato
  // publicado, `IDEMPOTENCY_KEY_REUTILIZADA`.
  const chaveRef = useRef<string>(novaChave());
  const captchaRef = useRef<ManipuladorTurnstile | null>(null);
  // Última tentativa enviada, e a que o servidor declarou `retomavel` (#581):
  // a falha deixou uma identidade que só a MESMA chave com o MESMO corpo
  // reclama. Se a pessoa voltar a submeter sem mudar nenhum campo (o token do
  // captcha não conta — é de uso único e o widget renova-o), reenvia-se o corpo
  // ORIGINAL, token incluído, com a chave original. Com algum campo mudado, é
  // uma tentativa nova, com chave nova.
  const ultimaRef = useRef<{ chave: string; dados: RegistoTenantInput } | null>(null);
  const retomaRef = useRef<{ chave: string; dados: RegistoTenantInput } | null>(null);

  const [estado, submeter, aSubmeter] = useActionState<EstadoRegisto, RegistoTenantInput>(
    (_anterior, dados) => {
      const retoma = retomaRef.current;
      retomaRef.current = null;
      const semToken = (d: RegistoTenantInput) => JSON.stringify({ ...d, captchaToken: '' });
      const envio =
        retoma && semToken(retoma.dados) === semToken(dados)
          ? retoma
          : { chave: chaveRef.current, dados };
      ultimaRef.current = envio;
      return registarTenantPublico({ dados: envio.dados, idempotencyKey: envio.chave, utm });
    },
    { fase: 'inicial' },
  );

  const form = useForm<RegistoTenantInput>({
    resolver: zodResolver(RegistoTenantSchema),
    mode: 'onBlur',
    defaultValues: {
      empresa: { nome: '', nuit: '' },
      admin: { nome: '', email: '' },
      senha: '',
      confirmacao: '',
      planoId: planoInicial,
      provincia: '',
      captchaToken: valorInicialCaptcha(turnstileSiteKey),
      aceitaTermos: false,
    },
  });

  // `useWatch` e não `form.watch()`: o segundo devolve uma função que o React
  // Compiler não consegue memoizar, e o lint recusa-a.
  const planoId = useWatch({ control: form.control, name: 'planoId' });
  const planoActual = planos.find((p) => p.id === planoId);

  useEffect(() => {
    if (estado.fase !== 'erro') return;

    // Falha retomável (#581): guarda-se a tentativa — voltar a submeter sem
    // mudar nada reclama a identidade que ela deixou no Keycloak; com chave
    // nova, a mesma pessoa via «este endereço já está associado a uma conta».
    retomaRef.current = estado.retomavel ? ultimaRef.current : null;

    chaveRef.current = novaChave();
    if (temCaptcha) {
      form.setValue('captchaToken', '', { shouldValidate: false });
      captchaRef.current?.repor();
    }

    for (const [campo, mensagens] of Object.entries(estado.fieldErrors ?? {})) {
      const destino = DESTINO_DO_ERRO[campo];
      if (!destino || !mensagens?.[0]) continue;
      form.setError(destino, { type: 'server', message: mensagens[0] });
    }

    const culpado = estado.code ? CAMPO_POR_CODIGO[estado.code] : undefined;
    if (culpado) {
      form.setError(culpado, { type: 'server', message: estado.mensagem });
    }
  }, [estado, form, temCaptcha]);

  // Conta criada, sessão por estabelecer: o ecrã muda de assunto. Mostrar de
  // novo o formulário convidaria a submeter uma segunda vez uma empresa que já
  // existe (design §8).
  if (estado.fase === 'sem-sessao') {
    return (
      <div className="space-y-5" role="status">
        <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-3 text-sm">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <p>{estado.mensagem}</p>
        </div>
        <Button asChild className="w-full">
          <Link href={`/auth/login?identificador=${encodeURIComponent(estado.email)}`}>
            Iniciar sessão
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </Button>
      </div>
    );
  }

  // `startTransition` à volta do `submeter` — e não é cosmético.
  //
  // O `handleSubmit` do react-hook-form é preciso para a validação do cliente
  // correr primeiro, mas chama o callback FORA de uma transição. Um `redirect()`
  // dentro de uma Server Action chamada assim não chega a ser aplicado pelo
  // router: o servidor devolve `x-action-redirect: /dashboard?onboarding=1`, o
  // router até vai buscar o destino, e nunca fixa a navegação. Neste ecrã o
  // resultado é o pior possível — a conta É criada, a sessão É emitida, e a
  // pessoa fica a olhar para o formulário outra vez, sem saber que já entrou.
  //
  // O React avisa («An async function with useActionState was called outside of
  // a transition»), mas só na consola do browser: nenhum teste o vê, e foi
  // preciso um smoke com consola para o apanhar.
  const aoSubmeter = form.handleSubmit((dados) =>
    startTransition(() => submeter(dados)),
  );

  return (
    <Form {...form}>
      <form method="post" onSubmit={aoSubmeter} className="space-y-6" noValidate>
        {estado.fase === 'erro' && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{estado.mensagem}</span>
          </div>
        )}

        <fieldset className="space-y-4" disabled={aSubmeter}>
          <legend className="sr-only">Dados da empresa</legend>

          <FormField
            control={form.control}
            name="empresa.nome"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Nome da empresa</FormLabel>
                <FormControl>
                  <Input autoComplete="organization" placeholder="Empresa, Lda." {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="empresa.nuit"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>NUIT</FormLabel>
                  <FormControl>
                    <Input
                      inputMode="numeric"
                      maxLength={9}
                      className="tabular-nums"
                      placeholder="000000000"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="provincia"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Província</FormLabel>
                  <FormControl>
                    <Combobox
                      className="w-full"
                      value={field.value}
                      onChange={field.onChange}
                      placeholder="Seleccionar província"
                      options={provincias.map((nome) => ({ value: nome, label: nome }))}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        </fieldset>

        <fieldset className="space-y-4" disabled={aSubmeter}>
          <legend className="sr-only">Administrador da conta</legend>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="admin.nome"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>O seu nome</FormLabel>
                  <FormControl>
                    <Input autoComplete="name" placeholder="Nome completo" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="admin.email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>E-mail</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      autoComplete="username"
                      placeholder="nome@empresa.mz"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              control={form.control}
              name="senha"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Palavra-passe</FormLabel>
                  <FormControl>
                    <Input type="password" autoComplete="new-password" {...field} />
                  </FormControl>
                  <FormDescription>Pelo menos 10 caracteres.</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="confirmacao"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Confirmar palavra-passe</FormLabel>
                  <FormControl>
                    <Input type="password" autoComplete="new-password" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        </fieldset>

        <fieldset className="space-y-4" disabled={aSubmeter}>
          <legend className="sr-only">Plano</legend>

          <FormField
            control={form.control}
            name="planoId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Plano</FormLabel>
                <FormControl>
                  <Combobox
                    className="w-full"
                    value={field.value}
                    onChange={field.onChange}
                    placeholder="Seleccionar plano"
                    options={planos.map((plano) => ({ value: plano.id, label: `${plano.nome} — ${plano.preco.valor} ${plano.preco.moeda}/mês` }))}
                  />
                </FormControl>
                {planoActual && <FormDescription>{planoActual.descricao}</FormDescription>}
                <FormMessage />
              </FormItem>
            )}
          />
        </fieldset>

        {/* Anti-robô. O campo existe sempre — é o erro dele que explica um
            botão que não avança; o widget é que só existe com chave. */}
        <FormField
          control={form.control}
          name="captchaToken"
          render={() => (
            <FormItem>
              {temCaptcha ? (
                <>
                  <FormLabel>Verificação anti-robô</FormLabel>
                  <WidgetTurnstile
                    siteKey={turnstileSiteKey}
                    ref={captchaRef}
                    onToken={(token) =>
                      form.setValue('captchaToken', token, { shouldValidate: true })
                    }
                    onExpirado={() =>
                      form.setValue('captchaToken', '', { shouldValidate: false })
                    }
                    onErro={() =>
                      form.setValue('captchaToken', '', { shouldValidate: false })
                    }
                  />
                </>
              ) : (
                <FormDescription>
                  Verificação anti-robô desactivada neste ambiente.
                </FormDescription>
              )}
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="aceitaTermos"
          render={({ field }) => (
            <FormItem>
              <div className="flex items-start gap-2">
                <FormControl>
                  <Checkbox
                    checked={field.value}
                    onCheckedChange={(v) => field.onChange(v === true)}
                    onBlur={field.onBlur}
                    className="mt-0.5"
                  />
                </FormControl>
                <FormLabel className="text-sm font-normal leading-snug">
                  Li e aceito os{' '}
                  <a href={`${urlSite}/termos`} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
                    Termos de Serviço
                  </a>{' '}
                  e a{' '}
                  <a href={`${urlSite}/privacidade`} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
                    Política de Privacidade
                  </a>
                  .
                </FormLabel>
              </div>
              <FormMessage />
            </FormItem>
          )}
        />

        <Button type="submit" className="w-full" disabled={aSubmeter}>
          {aSubmeter ? 'A criar a conta…' : 'Criar conta e entrar'}
        </Button>

        <p className="text-center text-xs text-muted-foreground">
          Enviamos uma ligação para confirmar o seu e-mail — é necessária para emitir documentos e
          convidar colegas.
        </p>
      </form>
    </Form>
  );
}
