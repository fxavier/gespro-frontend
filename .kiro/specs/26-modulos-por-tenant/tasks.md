# Plano de Implementação: Módulos por tenant

Depende de: ADR-0049 (Plano em BD, `/plataforma`), ADR-0032 (Leitura, `permiteEmLeitura`), ADR-0024 (gates).
Decisão: **ADR-0051** (Aceite em 2026-11-29). Skills: `domain-modeling`, `prisma-conventions`,
`api-conventions`, `ui-conventions`, `tdd`, `tracer-bullet-tickets`, `revisao-dois-eixos`, `estado-com-escritor` (definição em CLAUDE.md §Loops e grafos).
Migrações: **sim** (Fase 1: 2 tabelas + dados; Fase 2: 2 tabelas + colunas + dados do plano Custom). Só o orquestrador as gera.

Legenda: `[BLOCKING]` bloqueia os seguintes · `[HUMANO]` exige decisão humana · `⚙` migração · `-v` = nó do
verificador (oráculo escrito por quem não implementa; tem de falhar antes da implementação).

## Fase 0 — Decisão

- [x] 0.1 `[HUMANO][BLOCKING]` `/grill-with-docs` sobre ADR-0051 + este spec; fechar Q1–Q6 do design §8;
      emendar o ADR e a tabela do catálogo com as respostas. Gate: design §8 com cada Q marcada «Resolvida: …» e o ADR coerente com elas
- [x] 0.2 `domain-modeling`: termos do glossário em `CONTEXT.md`; Plano passa a referir módulos incluídos
- [x] 0.3 `[HUMANO]` Aceitar ADR-0051 (Estado → Aceite) — Xavier Francisco, 2026-11-29

## Fase 1 — Direito pelo plano, ligar/desligar, aplicação

- [ ] 1.1-v Oráculos de `estadoModulos` e `moduloDaPermissao`: property tests I1–I7 e I5b (design §6), I8 como teste de
      exemplo + totalidade sobre `PERMISSIONS` real (I9 e I10 ficam no 1.4-v). Gate: falham só por import em falta
- [ ] 1.1 `[BLOCKING]` `src/lib/modulos.ts` — catálogo + função pura. Gate: 1.1-v verde **sem alterações** +
      3 mutações mortas (ex.: tirar fecho de dependências; Núcleo desligável; LEITURA sem jaUsados)
- [ ] 1.2-v `gate-modulos.mjs` — testes do gate com fixtures (permissão órfã, dupla, rota órfã, cron sem módulo,
      leitura directa da sessão, action sem `permission` nem `modulo`, pré-condição sem acção de encerramento, acção
      de encerramento inexistente como Server Action). Gate: falham
- [ ] 1.2 `gate-modulos.mjs` + entrada em `gates.mjs`. Gate: testes verdes; `pnpm gates` revela as violações
      existentes (lista no handoff — não as corrijas neste nó)
- [ ] 1.3 ⚙ `[BLOCKING]` `PlanoModulo` + `ModuloTenant` + migração de dados (todos os módulos em todos os planos;
      uma linha `ModuloTenant` com `ligado = true` e `primeiraActivacaoEm` por Tenant existente e módulo não-Núcleo)
      + permissão `core_tenancy:modulos:configurar` (ADMIN, migração para tenants existentes) + seed sem update.
      Gate: `prisma validate` · `migrate diff` vazio · teste: estados do tenant `demo` todos `ACTIVO` antes e depois;
      todos os módulos não-Núcleo do `demo` com `primeiraActivacaoEm`
- [ ] 1.4-v Integração: `ligarModulo`/`desligarModulo` contra o serviço real — dependentes, pré-condições,
      `MODULO_SEM_DIREITO`, auditoria, I9 (fecho de «já usado»), I10 (acções de encerramento: passam em LEITURA do
      módulo, recusadas na Leitura do Tenant — CAIXA: `fecharSessaoCaixa`, `cancelarSessaoCaixa`; TESOURARIA:
      `fecharPeriodoAction`, `cancelarPeriodoAction` de `reconciliacao.actions.ts`; VENDAS_POS: `cancelarEncomenda`,
      `cancelarVenda`; PRODUCAO: `cancelarOrdemProducao`),
      transição nos dois sentidos, sem `INSERT` directo. Gate: falham
- [ ] 1.4 `modulos.service.ts` + `estado.ts` + `permissoes-efectivas.ts` + action `cancelarOrdemProducao` (só
      `→ CANCELADA`, permissão `producao:anular` — já no catálogo e hoje sem uso). Gate: 1.4-v verde · `pnpm check`
- [ ] 1.5-v Testes dos pipelines: action de módulo desligado → `MODULO_DESLIGADO`; em LEITURA sem
      `permiteEmLeitura` → `MODULO_EM_LEITURA`; com → passa; `withApi` GET de export em LEITURA → passa;
      efeito imediato (sem renovar sessão); o handler recebe `ctx.permissions` **efectivo** (sem as permissões do
      módulo cortado); acção de encerramento passa em LEITURA do módulo e é recusada na Leitura do Tenant; primeira
      escrita num módulo `ACTIVO` preenche `primeiraActivacaoEm` dele e das dependências; rotas de ATIVOS e
      `/contabilidade/reconciliacao` fechadas com o módulo desligado. Gate: falham
- [ ] 1.5 `[BLOCKING]` `createSafeAction`, `withApi`, `exigirPermissaoPagina` → `permissoesEfectivas`;
      `ModuloNaoActivo`; opção `modulo`; escrita de `primeiraActivacaoEm` (UPDATE condicional, fecho de dependências);
      `PERMISSAO_POR_ROTA` com `/contabilidade/reconciliacao` (`financas:banca:reconciliacao`) e as quatro rotas de
      ATIVOS (`ativos:read`), cada uma com `layout.tsx` próprio a chamar `exigirPermissaoPagina`. Gate: 1.5-v verde · suite de integração **inteira** verde
- [ ] 1.6 Corrigir as violações que o 1.2 listou (actions sem permissão, leituras directas, crons) e a lacuna
      `conta-pagar.service` (numerário sem verificação de `caixa:operar`), com teste próprio escrito antes. Gate:
      `pnpm gates` a zero · teste da lacuna vermelho antes, verde depois
- [ ] 1.7 Layout → `AppSidebar`, `CommandPalette`, widgets do dashboard com permissões efectivas;
      `StatusBadge`. Gate: `pnpm build` + smoke autenticado: desligar `TRANSPORTE` tira o menu e a rota
- [ ] 1.8 `/definicoes/modulos` + `modulos.actions.ts`. Gate: `pnpm build` · `e2e:a11y` AA nos 2 temas
- [ ] 1.9 Crons e notificações por módulo. Gate: teste de `transporte-alertas` com dois tenants (um com o
      módulo desligado)
- [ ] 1.10 `/plataforma/planos`: módulos incluídos, contagem de afectados, `AuditoriaPlataforma`;
      `GET /api/publico/planos` + `apps/site` aceitam `modulos`. Gate: testes do endpoint e do site
      (`pnpm --filter site e2e:funil`)
- [ ] 1.11 `/definicoes/faturacao`: aviso de módulos que passam a Leitura na mudança de plano
- [ ] 1.12 Onboarding: passo opcional de módulos
- [ ] 1.13-v E2E `e2e/69-modulos.spec.ts` (próximo livre: o último abaixo do 99-iva-smoke é 68-login-csrf-657): desligar → menu/rota/escrita recusados →
      religar restaura; `afterAll` religa tudo. Gate: escrito e verde sozinho
- [ ] 1.14 Fecho: k6 com a leitura por pedido (comparar com a linha de base do ADR-0018), handoff,
      `docs/status.md`. Gate: `pnpm check && pnpm gates` · suite de integração inteira · `pnpm e2e` do ficheiro novo

## Fase 2 — Módulos adicionais pagos e plano Custom (ADR-0052)

Reescrita a 2026-12-01 pelo [ADR-0052](../../../docs/decisions/ADR-0052-modelo-comercial-quatro-planos-precos-na-plataforma.md)
(Aceite): quatro planos com o Custom, o ERP cria os `Price` no Stripe, moeda única USD, preço novo só para
checkouts novos, adicionais para todos os planos, e o Custom nunca opera o Núcleo de graça (`CUSTOM_SEM_MODULOS`).
A antiga 2.0 (preços e Products/Prices criados à mão) caiu: os preços entram no `/plataforma`.

- [ ] 2.0 `[HUMANO][BLOCKING]` Conta Stripe em **modo teste**: chave restrita com escrita em `Product`/`Price`
      (só isso além do que o checkout já usa) e portal do cliente **sem** remoção de itens. Os valores dos preços
      não bloqueiam a engenharia (introduzem-se depois no ecrã); a cobrança real continua bloqueada pelo ADR-0021 §3
- [ ] 2.1 ⚙ Schema: `ModuloAdicional` (global; `modulo` único, preço mensal/anual USD `Decimal`, `stripeProductId`,
      `stripePriceIdMensal/Anual`, `arquivadoEm`), `AssinaturaModulo` (`stripeSubscriptionItemId` único),
      `Plano.stripeProductId`; migração de dados do plano `CUSTOM` (zero `PlanoModulo`, limites `-1`).
      Gate: `migrate diff` vazio
- [ ] 2.2-v Oráculos do escritor de preços, contra um duplo do cliente Stripe: Stripe primeiro e base depois;
      base falha → `Price` órfão e erro visível; o `Price` antigo só se arquiva depois de a base gravar; mudar
      preço não toca em assinaturas existentes; Custom com `Price` de 0 USD. Gate: falham
- [ ] 2.3 Escritor de preços no `/plataforma` (planos e adicionais); saem os campos de Price ID colado; a variável
      `STRIPE_PRICE_<CODIGO>_<CICLO>` fica só como recurso dos planos de origem; contagem de assinaturas por
      `Price` antigo no ecrã de edição. Gate: 2.2-v verde · `AuditoriaPlataforma` gravada
- [ ] 2.4-v Oráculos do checkout e do webhook: fecho de dependências (ADR-0051 §1) no carrinho; incluído no plano
      nunca oferecido; `CUSTOM_SEM_MODULOS` (carrinho vazio, retirada do último adicional, webhook com Custom sem
      adicionais → tratado como cancelado); reconciliação de items, idempotência, eventos fora de ordem (#561),
      `Price` desconhecido. Gate: falham
- [ ] 2.5 Checkout com `line_items` (plano + adicionais) + alteração de items + webhook escritor de
      `AssinaturaModulo`. Gate: 2.4-v verde · Stripe CLI em modo teste
- [ ] 2.6 Registo do Custom pede os módulos (pelo menos um, com fecho de dependências); Trial com direito a tudo
      e ligados os escolhidos; fim do Trial → checkout pré-seleccionado, sem pagamento → `LEITURA`.
      Gate: teste do cron `expirar-trials` · E2E do registo Custom
- [ ] 2.7 `/plataforma/modulos-adicionais` + oferta em `/definicoes/modulos` e `/definicoes/faturacao`; Custom no
      site e no `/registo` (preços vindos de `GET /api/publico/planos`)
- [ ] 2.8 `[HUMANO]` Fecho: preços introduzidos no `/plataforma`, respostas do ADR-0021 §2, revisão de segurança
      do webhook e da chave de escrita antes de produção
