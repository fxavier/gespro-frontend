# Handoff — spec 26, Fase 1 (fecho, nó 1.14)

ADR-0051 (Aceite, 2026-11-29) · grafo `.claude/grafos/26-modulos-por-tenant.md` · handoffs por nó:
[1.2 gate](26-modulos-1.2-gate.md), [1.4 serviço](26-modulos-1.4-servico.md), [1.5 pipelines](26-modulos-1.5-pipelines.md).
Worktree de topo (tem todas as fatias): `wt/26-fase1-ui`, ramo `feat/26-ui-planos-onboarding`.

## O que ficou

Cada tenant liga e desliga 15 módulos (`src/lib/modulos.ts`). A permissão efectiva (papel ∩ módulo) decide nas
actions, nos Route Handlers, nas páginas, no menu, na CommandPalette, nos KPI, nos crons e nas notificações. O estado
lê-se da base por pedido. A migração de dados deixa todos os tenants existentes com tudo ligado e «já usado», e todos
os planos com todos os módulos: **o deploy não muda o comportamento de ninguém**.

## Nós, PRs e provas

| Nó | PR | O quê | Prova |
|---|---|---|---|
| 1.1 | #679 | ADR aceite, catálogo `lib/modulos.ts`, `estadoModulos` | oráculo prévio 168/168 (fast-check); 3 mutações mortas |
| 1.3 | #680 | `PlanoModulo`, `ModuloTenant`, migração de dados, `core_tenancy:modulos:configurar` aos ADMIN | `migrate diff` vazio; 42 + 196 linhas; demo 14/14 ligados |
| 1.2 | #681 | `gate-modulos` (sexto gate) | oráculo 47/47 (60/60 depois do 1.6); 72 violações listadas |
| 1.4 | #682 | `modulos.service` (ligar/desligar, advisory lock), `estado.ts`, `permissoes-efectivas.ts`, `cancelarOrdemProducao` | 30/30 unit + 38/38 integração; corridas deterministas |
| 1.10 | #683 | `definirModulosDoPlano`, endpoint público com `modulos`, site | 36 integração + 71/71 site |
| 1.5 | #684 | pipelines papel ∩ módulo, `ModuloNaoActivo`, tranca partilhada | 50/50; **suite de integração inteira 161/161** |
| 1.6 | #685 | `permissoesDoPedido()`, 52 páginas, 4 actions `modulo: 'NUCLEO'`, `caixa:operar` nas contas a pagar | gate 60/60, helper 8/8, conta a pagar 4/4 |
| 1.9 | #686 | `MODULO` nos 5 crons, `MODULO_POR_TIPO` nas notificações | 25/25 + 28/28 existentes |
| 1.7 | #687 | barra lateral, CommandPalette, dashboard e analytics por módulo; `PermissoesEfectivasProvider` | 35/35; smoke prod (desligar TRANSPORTE tira menu e rota) |
| 1.8 + 1.13-v | #688 | `/definicoes/modulos`, `configurarModulo`; E2E `69-modulos` | E2E 5/5 contra o build; gates 6/6 |
| 1.10-UI, 1.11, 1.12 | #689 | módulos por plano em `/plataforma`, aviso na mudança de plano, passo de onboarding | oráculos 12+5+7+5; gates 6/6; build |
| 1.14 | — (este) | CLAUDE.md, `docs/status.md`, este handoff, a11y das duas páginas novas, smoke | abaixo |

**Ordem de merge** (todos com base `main`): #679 → #680 → #682 → #684 → #685 → {#686, #687} → #688 → #689.
O #683 entra depois do #680 (e antes do #689, que o junta). O #681 entra **com** o #685: sozinho põe `pnpm gates` vermelho.
Confirmar no fim com `git merge-base --is-ancestor <head do #689> origin/main`.

## Prova do fecho (1.14)

- **a11y** (`e2e:a11y` contra `next start` na 3119, config temporário): teste novo em `e2e/a11y.a11y.ts`, com dois
  `describe`. O primeiro cobre `/definicoes/modulos`, com e sem o AlertDialog «Desligar» aberto, nos dois temas; o
  diálogo é cancelado e nada se grava. O segundo cobre `/plataforma/planos/<BASICO>/editar` como `plataforma@gespro.mz`,
  nos dois temas. Resultado: **0 violações serious/critical nas duas rotas**, 8/8 com `--repeat-each=2`.
  Suite inteira: 50/54 na primeira corrida. As 4 falhas são de espera e não de axe: as 2 das rotas novas deviam-se ao
  `networkidle`, já retirado do teste; as 2 do encerrar exercício (#138) são as do achado 1 abaixo, e não são deste run.
- **Smoke** (build de produção, porta 3119; script ad-hoc apagado; nada gravado):
  - `/definicoes/modulos` mostra 15 linhas, todas «Activo», com 14 «Desligar» e o Núcleo sem acção;
  - `/definicoes/faturacao` abre sem erro. Os cartões não têm aviso, como se espera: os 3 planos têm os 14 módulos;
  - `/plataforma/planos/<BASICO>/editar` mostra «Módulos incluídos» com 14 caixas, todas marcadas, e «Assinaturas afectadas: 0»;
  - o checklist do dashboard não aparece ao admin do `demo`, nem com `?onboarding=1`, porque os 5 passos obrigatórios
    estão feitos. O passo novo só fica provado pelo oráculo unitário (`checklist-modulos-26`).
  - No fim, o `demo` tem 14/14 módulos ligados.
- **Não corrido neste nó**: k6 da leitura por pedido contra a linha de base do ADR-0018, `pnpm check`, `pnpm gates`,
  a suite de integração inteira e o E2E 69. São os gates do G7 e ficam com o orquestrador.

## Achados do fecho

1. **Com `next start`, `networkidle` nunca chega em rotas cujo segmento-pai não tem `page.tsx`.** Acontece em
   `/definicoes/*` e em `/contabilidade/exercicios/[id]/*`. A migalha automática (`components/layout/Breadcrumbs.tsx`)
   liga ao pai, e o prefetch RSC desse 404 fica pendente no browser, embora o servidor responda 404 em cerca de 15 ms.
   É anterior ao spec 26: `/definicoes/faturacao` já se comportava assim. Os E2E que esperam `networkidle` nessas rotas
   estouram o tecto contra o build. Por abrir como issue.
2. Na consola do browser, no smoke do admin, apareceu uma vez `AuthError: Failed to fetch` (`/api/auth/session`
   abortado pela navegação). Sem efeito visível.

## Dívida consolidada

1. Marcação de «já usado» corre em `void` depois da resposta, porque o `after()` do Next não corre fora de um pedido
   real. Um erro fica no log com `requestId` e nunca faz falhar a action (1.5).
2. `contextoModulos` faz 3 queries em 2 idas por Server Action ou Route Handler; o `React.cache` só memoiza dentro de
   um render RSC. O k6 contra a linha de base fica por correr; ninguém pense em cache (ADR-0014) antes disso (1.5).
3. `estadoDoTenant` é memoizado por pedido: quem desliga e lê o estado no mesmo pedido vê o anterior (1.4).
4. A suite unitária dobra o estado (tudo `ACTIVO`) em `test/setup-unit-modulos.ts`; o comportamento por módulo só se
   prova na integração (1.5).
5. O gate detecta por texto: um alias (`const u = session.user; u.permissions`) escapa. Precisa de Node ≥ 22.18 (1.2).
6. `usePermissions.test.ts` testa uma cópia local das funções, não o hook: está verde e não prova nada (1.7).
7. Requisito 8.1: o passo de onboarding liga para `/definicoes/modulos` em vez de gravar ele próprio. É um desvio
   aceite, que evita um segundo escritor da ligação (1.12).
8. O «motivo» opcional de desligar ficou fora da Fase 1, porque não há coluna para ele (1.4).

## Acções humanas pendentes

- [ ] **Q7 (Fase 2)**: decisão comercial sobre o preço dos adicionais e os módulos que saem dos planos de origem;
  Products e Prices no Stripe (tasks 2.0 `[BLOCKING]`).
- [ ] **Repartir os módulos pelos planos** em `/plataforma/planos/[id]/editar`. Hoje todos os planos têm tudo, por
  isso o aviso de mudança de plano nunca aparece.
- [ ] **Limpeza de `financas:fechar_caixa` e `financas:conciliar`**: não têm uso (ADR-0051 D7, fora do spec 26).
- [ ] **Actualizar o Next 16.4.1**: o `pnpm build` sai com `SecurityFatalError` à primeira e passa à segunda. Mexe no
  lockfile, por isso vai num branch à parte.
- [ ] **Retirar ou reescrever `usePermissions.test.ts`** contra o hook real e o `PermissoesEfectivasProvider`.
- [ ] **G7**: rever as métricas, o k6 e os riscos, e escolher as worktrees `wt/26-*` a limpar depois do merge.
