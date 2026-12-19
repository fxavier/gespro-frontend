# ADR-0058 — A fronteira GestPro ↔ Tenant

- **Estado**: Proposto (cada escolha em aberto nos #50–#53 foi tomada pela opção recomendada, por instrução do
  responsável; o nível 2 do §4 espera o parecer jurídico do #55)
- **Data**: 2026-12-19
- **Contexto**: mapa #47 — filhos #50 (as seis capacidades), #51 (identidade), #52 (de onde se opera),
  #53 (acesso de suporte); investigação em #48 e #49; parecer pendente em #55
- **Concretiza**: [ADR-0011](./ADR-0011-fronteira-autorizacao.md) §5 (acesso de suporte) e
  [ADR-0049](./ADR-0049-catalogo-planos-administrador-plataforma.md) §5, que remetia para «ADR próprio»
  a leitura e a suspensão de tenants a partir de `/plataforma`
- **Relacionados**: [ADR-0009](./ADR-0009-moeda-faturacao-saas.md) e
  [ADR-0052](./ADR-0052-modelo-comercial-quatro-planos-precos-na-plataforma.md) (Stripe, plano e preço),
  [ADR-0015](./ADR-0015-auditoria-documentos-financeiros.md) (trilho do tenant),
  [ADR-0017](./ADR-0017-ciclo-vida-armazenamento.md) e [ADR-0027](./ADR-0027-modelo-comercial-planos-limites.md)
  §6–§7 (Leitura, nada se apaga por temporizador, eliminação a pedido),
  [ADR-0019](./ADR-0019-telemetria-slo.md)/[ADR-0050](./ADR-0050-producao-no-railway.md) (telemetria),
  [ADR-0032](./ADR-0032-aplicacao-da-leitura.md) (pipelines), [ADR-0051](./ADR-0051-modulos-por-tenant.md) (módulos)
- **Skills**: `domain-modeling`, `api-conventions`, `prisma-conventions`, `tracer-bullet-tickets`

## Contexto

O mapa #47 partiu de «a GestPro não existe no produto». Já não é verdade, e este ADR começa por dizer o que
existe, verificado contra o código em 2026-12-19:

| Peça | Estado | Onde |
|---|---|---|
| Identidade do pessoal | Papel de realm `plataforma-admin`; sessão **sem** `tenantId`; o papel só vale em sessões sem tenant (adenda #549) | ADR-0011 §5 e ADR-0049 §5, **aceites em 2026-12-19**; `src/server/auth/plataforma-admin.ts` |
| Área | `/plataforma` (início), `/plataforma/planos/*`, `/plataforma/tenants` | `src/app/(plataforma)/plataforma/` |
| Pipeline | `createSafeAction({ plataforma: true })`: sessão → papel → Zod → handler, sem contexto de tenant | `src/server/safe-action.ts` |
| Trilho | `AuditoriaPlataforma` (global, autor por `keycloakSub`), escrito na mesma tx | `prisma/schema/plataforma.prisma` |
| Suspender | `desactivarTenant`/`reactivarTenant` escrevem `Tenant.deletedAt`; efeito em ≤ 15 min; ecrã mostra o motivo comercial e o da GestPro em separado | `plataforma.actions.ts`, `tenant-admin.service.ts` (#41, #35) |
| Provisionar / corrigir | `criarTenant`/`actualizarTenant` são actions de plataforma **sem ecrã**; `actualizarTenant` aceita `planoAssinatura` | `plataforma.actions.ts` |
| Eliminar a pedido | Script `scripts/eliminar-tenant.ts` + runbook, segunda pessoa a autorizar, linha em `AuditoriaPlataforma` | ADR-0027 adenda #726, `docs/runbooks/eliminacao-tenant.md` |
| Expurgo automático | Registos nunca verificados, 7 dias, cron | `expurgo.service.ts` (ADR-0016, #42) |
| Exportação integral | O cliente exporta tudo, mesmo com o acesso fechado | ADR-0027 adenda #709 |
| Plano e cobrança | Stripe; o webhook `customer.subscription.updated` deriva o plano do `Price` (`planoDoPriceId`) | `assinatura.service.ts` |
| Eventos do Keycloak | `eventsEnabled` e `adminEventsEnabled` ligados (#54 fechado) | `infra/keycloak/realm-gespro.json` |
| Acesso de suporte | **Nada.** Nem modelo, nem action, nem ecrã | — |

Três tensões que nenhum ADR resolve:

1. `/plataforma/tenants` lista empresas e suspende-as, mas o ADR-0049 §5 limita a área ao catálogo e diz que
   ler ou suspender tenants «entra em ADR próprio». O alargamento (#41, #35) foi feito sem ele.
2. O ADR-0011 §5 rejeita «sem discussão» uma superfície transversal no ERP — e uma lista de tenants é
   transversal. Falta dizer onde passa a linha.
3. O acesso de suporte tem princípio (Identidade própria por incidente, papel `LEITURA`, sem impersonação),
   mas não tem fluxo, e o direito moçambicano desenha o inverso do acesso remoto: o art. 35 do Código Comercial
   de 2022 declara a escrituração secreta, e o art. 64 da Lei 3/2017 proíbe aceder a bases de dados para
   conhecer dados pessoais de terceiros «salvo nos casos estabelecidos por diploma legal ou por decisão
   judicial» — sem nomear o consentimento (#49, `docs/research/mocambique-quadro-legal.md`). Se o consentimento
   do cliente afasta essa proibição é a pergunta do #55, e só um advogado a responde.

## Decisão

**A GestPro opera de `/plataforma`, com a Identidade de cada pessoa e o papel `plataforma-admin`; vê o
contrato de cada Tenant e nunca o conteúdo. Para ver o conteúdo, entra com uma Identidade de suporte que o
cliente autoriza, por prazo, só de leitura, e que o cliente vê.**

### 1. Identidade do pessoal (#51)

Fica como o ADR-0011 §5 e o ADR-0049 §5 com a adenda #549 a fixaram, agora aceites: uma Identidade por pessoa
no realm `gespro`, papel de realm `plataforma-admin`, atribuído e retirado na consola do Keycloak, sem espelho
na base; sessão sem `tenantId`; retirar o papel produz efeito em ≤ 15 min; quem precisar também de um tenant usa
uma segunda Identidade por sub-endereçamento. Autor de qualquer acto de plataforma: o `keycloakSub`, em
`AuditoriaPlataforma`.

- **Um só papel interno**, sem hierarquia. Com uma equipa de uma a três pessoas, papéis finos seriam cerimónia.
  O que torna isto seguro não é o papel, é o que ele **não** alcança: não lê conteúdo de tenant nenhum (§2), não
  entra em tenant nenhum (§4 exige o cliente) e não elimina (a eliminação vive fora da aplicação, com segunda
  pessoa). Por isso **suspender e entrar não são o mesmo poder**: suspender é do papel; entrar é do cliente.
- Rejeitadas: realm separado (duplica a operação do Keycloak para uma mão-cheia de pessoas; #48) ·
  Organizations (não adoptadas, ADR-0010) · contas de serviço (o autor deixa de ser uma pessoa) · credencial de
  cada ferramenta sem identidade central (o trilho não teria autor comum) · papéis internos finos já (nada a
  separar com esta equipa; revê-se quando entrar a quarta pessoa ou um parceiro externo).

### 2. De onde se opera, e onde passa a linha (#52)

`/plataforma/*` dentro do ERP, como está. Este ADR **ratifica o alargamento** de `/plataforma/tenants` e fixa a
linha que o ADR-0011 §5 deixou implícita:

- **O que a plataforma pode ler de um tenant: o contrato.** `Tenant` (nome, slug, NUIT, `deletedAt`),
  `Assinatura` (plano, estado, datas, ids do Stripe), `ModuloTenant` (direito e ligação), o pedido de acesso de
  suporte (§4) e **contagens agregadas** (utilizadores contra o limite, armazéns). É o que a GestPro precisa
  para cobrar, suspender e responder «porque é que não consigo entrar».
- **O que nunca lê: o conteúdo.** Nenhum modelo de domínio (finanças, vendas, compras, inventário, pessoas,
  projectos, operações), nenhum `AuditLog` de tenant, nenhum ficheiro, nenhuma lista nominal de utilizadores.
  «Superfície transversal» no sentido do ADR-0011 §5 é uma que lê conteúdo; essa continua rejeitada.
- **A linha vira gate.** Um `gate-plataforma` (T2) recusa que `src/app/(plataforma)/**` e as actions com
  `plataforma: true` importem serviços fora de uma lista fechada (`tenant-admin`, `plano*`, `modulos`,
  `assinatura` — só as funções de leitura do contrato — e o serviço de pedidos do §4). Um import novo de um
  serviço de domínio parte o merge.
- Rejeitadas: aplicação própria no monorepo (segunda sessão, segundo deploy e segundo pipeline para quatro
  ecrãs; a fronteira de dados não fica mais forte por estar noutro processo, fica no gate) · nenhuma superfície
  (o custo já se viu: foi isso que pôs quatro acções de administração na aplicação do cliente, #41) · voltar
  atrás e tirar a lista de tenants (a suspensão precisa de ver o que suspende).

### 3. As seis capacidades: quem, quantas vezes, onde, e o custo de não ter (#50)

«Operação GestPro» é quem tem o papel `plataforma-admin`. **Piquete**: horário de expediente de Maputo, dias
úteis, sem rota 24×7 no primeiro ano — os alertas do ADR-0019/0050 chegam a quem está de serviço, e nada nesta
fronteira exige mais. As frequências são **estimativas para o primeiro ano (até ~50 tenants)**, para dimensionar
a superfície, não compromissos `[HUMANO: confirmar]`.

| Capacidade | Quem executa | Frequência estimada | Onde | Custo de não ter | Decisão |
|---|---|---|---|---|---|
| **Suspender por abuso** | Operação | rara (< 1/trimestre) | `/plataforma/tenants` — construído | Fraude ou abuso continua até haver deploy | Fica como está. Um pagamento não reactiva (ADR-0027 §6) |
| **Suporte que exige ver dados** | Operação, com autorização do cliente | algumas por mês, a maioria resolvida sem entrar | §4 | Sem nível 2 o suporte faz-se por telemetria e partilha de ecrã; mais lento, não bloqueante | §4 |
| **Provisionar à mão** | Ninguém: o **registo público** é a única porta. Onboarding assistido = a Operação preenche o `/registo` com o cliente ao telefone | raro | `/registo` | Nenhum: o registo já faz identidade, anti-abuso, trial e checkout | `criarTenant` sai (T1) |
| **Corrigir à mão** | O cliente, nos ecrãs que já tem (dados da empresa, configuração fiscal); a Operação, por script com `AuditoriaPlataforma` e runbook, só para o que o cliente não pode mudar (slug, NUIT) | rara (< 1/mês) | ecrãs do tenant · script | Um NUIT errado no registo fica errado | `actualizarTenant` sai (T1); script e runbook só quando o primeiro caso aparecer — um ecrã entra se passar de um por mês |
| **Expurgar a pedido** | Operação, a pedido escrito do cliente, com segunda pessoa | rara | `scripts/eliminar-tenant.ts` + runbook — construído | — | Fica como está (ADR-0027 adenda #726). O cliente exporta primeiro (exportação integral); a conservação fiscal de dez anos é dele, e o runbook di-lo por escrito |
| **Ver receita e cobranças** | Operação | mensal | Painel do Stripe; o estado de acesso de cada tenant em `/plataforma/tenants` | — | **Servido pelo Stripe.** Sem superfície própria. Revê-se se a base de cálculo da taxa de 1 % do ADR-0055 ou a fiscalidade do ADR-0021 exigirem um relatório que o Stripe não dá |
| **Mudar o Plano fora do Stripe** | Ninguém: o plano muda **sempre** no Stripe — o cliente em `/definicoes/faturacao`, a Operação no painel do Stripe; o webhook deriva o plano do `Price` | — | Stripe | — | Deixa de ser capacidade. `actualizarTenant` com `planoAssinatura` era a única porta e sai (T1); cortesias e parceiros são cupões no Stripe |

Rejeitadas: ecrã para `criarTenant`/`actualizarTenant` (uma segunda porta de provisionamento que salta o
anti-abuso, a regra de identidade preexistente da #549 e o checkout; e uma escrita no plano que o Stripe
desfaria no webhook seguinte) · expurgo *self-service* pelo cliente (irreversível, raro, e com conservação
fiscal pelo meio — a segunda pessoa vale mais do que o botão) · superfície própria de receita já (nada do que o
Stripe não responde foi pedido) · piquete 24×7 (sem volume que o pague).

### 4. Acesso de suporte (#53)

Três níveis. Nos dois primeiros a GestPro não abre sessão no tenant nem lê a base, e valem **seja qual for** a
resposta do #55 (com a ressalva do nível 1 em §4.1).

**Nível 0 — telemetria.** Registos estruturados, traços e métricas (ADR-0019, destino OTLP do ADR-0050), já
redactados pelo logger (segredos e dados pessoais saem antes de sair do processo). Por omissão, o suporte
começa e acaba aqui; investimento em observabilidade é a forma barata de não precisar dos outros níveis.

**Nível 1 — o cliente mostra.** Partilha de ecrã conduzida pelo cliente, na sessão dele; a GestPro não abre
sessão nem lê a base. Quem conduz é o cliente: escolhe o que mostra e quando pára.

**Nível 2 — Identidade de suporte no tenant.** O fluxo:

1. **Pedido — a Operação.** Em `/plataforma/tenants/[id]/acesso-suporte/novo` (rota, não modal) o técnico
   indica motivo, referência do pedido de suporte e duração (omissão 24 h, máximo 72 h) e escolhe a
   palavra-passe da Identidade. O ERP cria no Keycloak a Identidade `suporte+<slug>.<n>@gestpro.mz`
   (`<n>` = número do pedido nesse tenant), **desactivada**; a palavra-passe vai para o Keycloak e não fica no
   ERP, e o cliente nunca a conhece. Grava um `AcessoSuporte` (com `tenantId`, estado `PEDIDO`, `pedidoPorSub`)
   e uma linha em `AuditoriaPlataforma`, e notifica os ADMIN do tenant. Um e-mail por pedido, nunca reutilizado:
   respeita a regra de que uma identidade preexistente não se reaproveita (#549), e dá a cada incidente um autor
   distinto no `AuditLog`.
2. **Autorização — o cliente, antes.** Quem tem `admin:gerir_utilizadores` vê o pedido em
   `/definicoes/acessos-suporte` e aprova ou recusa. Não há permissão nova: quem já pode criar um utilizador de
   leitura para qualquer e-mail pode autorizar este, e uma permissão à parte não acrescentaria protecção. Ao
   aprovar, numa transacção: cria (ou activa) o `User` com o papel **`LEITURA`** e só esse, regista quem aprovou
   e quando, e fixa `expiraEm`; depois do commit, activa a Identidade no Keycloak. Um pedido sem resposta em
   72 h passa a `EXPIRADO`.
3. **Prazo — imposto pelo sistema, não por disciplina.** A re-resolução da sessão (ADR-0011 §3, 15 min) recusa
   um `User` de suporte cujo `AcessoSuporte` não esteja `APROVADO` ou já tenha passado de `expiraEm` — o
   predicado lê o prazo directamente, por isso uma falha do cron não prolonga o acesso para além de 15 minutos.
   Um cron (`/api/cron/expirar-acessos-suporte`, registado no agendador) passa o estado a `EXPIRADO`, desactiva o
   `User` e a Identidade. O cliente pode **terminar já**, a qualquer momento; a Operação também, ao fechar o
   incidente. Prolongar é um pedido novo.
4. **Visível ao cliente, sempre.** `/definicoes/acessos-suporte` lista todos os pedidos — quem pediu, porquê,
   quem aprovou, janela, estado — e liga cada um ao `AuditLog` filtrado pelo `User` de suporte. O
   `AcessoSuporte` tem `tenantId`, entra no trilho do tenant e na exportação integral. Notificação aos ADMIN no
   pedido, na aprovação e no fim.
5. **O `User` de suporte não conta para o Limite do plano** (ADR-0027 §3); senão um cliente no limite não
   poderia autorizar suporte. Nunca é apagado: desactivado, mantém o autor das linhas do `AuditLog`.

Escolhas e alternativas rejeitadas, pergunta a pergunta do #53:

- **Quem cria a Identidade**: a Operação cria-a desactivada, o cliente activa-a. Rejeitadas: o ADMIN do cliente
  cria-a no ecrã de Utilizadores (passaria a conhecer a palavra-passe de uma identidade da GestPro e poderia
  agir em nome dela — o mesmo trilho mentiroso da impersonação, ao contrário) · a Operação cria-a activa (entra
  sem o cliente).
- **O que garante a desactivação**: o sistema (predicado na sessão + cron). Rejeitada: disciplina — o barato que
  falha no dia em que mais importa; o Keycloak não dá caducidade nativa (#48), por isso é construída.
- **Papel**: `LEITURA`, sempre. Rejeitada: escrita com segunda autorização — num ERP *append-only* uma correcção
  é um estorno ou uma nota de crédito, isto é, um acto fiscal na escrita do cliente; quem o pratica é o cliente,
  guiado pelo suporte no nível 1. Corrigir o que o cliente não pode corrigir é o script do §3, não uma
  Identidade com escrita.
- **Consentimento e aviso**: autorização **prévia**, pedido a pedido, mais aviso no fim. Rejeitadas: só aviso
  depois · consentimento genérico nos Termos (não diz a quem nem quando, e é o que o #55 mais provavelmente
  recusa).
- **Registo visível**: sim, em qualquer cenário do #55 — é um campo e um ecrã, e nem a Odoo nem a Sage o dão
  (#49). Rejeitado: registo só interno.
- **Sem resposta com o incidente a arder**: não há *break-glass* para dados de tenant. Trabalha-se nos níveis 0
  e 1; um incidente de plataforma (todos os tenants em baixo) resolve-se na infra-estrutura, sem ler conteúdo.
  Rejeitado: *break-glass* com aviso posterior — numa equipa pequena a excepção vira hábito, e se o #55 disser
  que nem o consentimento chega, entrar sem ele é o pior caso possível.
- **Trabalhar sobre uma cópia (NetSuite)**: rejeitada. Uma cópia é o mesmo dado pessoal noutro sítio; não
  afasta o art. 64 nem o art. 35, e acrescenta um restauro por incidente e uma cópia a apagar.
- Rejeitados também, já antes: impersonação (ADR-0011 §5) e conta de suporte permanente (idem).

#### 4.1 O que depende do #55 `[HUMANO: parecer]`

| Resposta do #55 | Níveis 0 e 1 | Nível 2 |
|---|---|---|
| **O consentimento afasta o art. 64** | Como acima | Como acima, com as condições que o parecer impuser (cláusula nos Termos, forma do consentimento, prazos) |
| **Não afasta** | Como acima — se o parecer não disser também algo sobre a partilha de ecrã | **Não existe.** Os tickets T4 e T5 não se constroem; o pedido (T3) fica sem botão de aprovação e o registo do cliente mostra que nunca houve acesso. O suporte vive nos níveis 0 e 1 |
| **Ainda sem resposta** | Como acima | Como «não afasta» |

Até o parecer chegar, **o que se constrói é só o que vale nos dois desfechos** (T1–T3, T6). O nível 2 não se
liga por omissão nem por pressa. O parecer deve cobrir também, se não encarecer: (a) a partilha de ecrã do nível
1; (b) o acesso técnico da Operação à base para restauro, eliminação e purga (runbooks), que não é acesso de
suporte e não lê conteúdo, mas toca nele.

## Consequências

- **O ADR-0049 §5 deixa de ter um «ADR próprio» em falta**: ler o contrato de um tenant e suspendê-lo é da
  plataforma; ler o conteúdo, nunca.
- **Duas actions saem** (`criarTenant`, `actualizarTenant`). O serviço `tenantAdminService.criar` fica — é
  fixture de vários testes de integração. O oráculo `test/integration/gestao-tenants-plataforma-41.test.ts`
  prova a recusa das duas e tem de mudar: é alteração de oráculo, feita pelo verificador, não pelo autor.
- **Modelo novo `AcessoSuporte`** (com `tenantId`, estados `PEDIDO → APROVADO | RECUSADO | EXPIRADO`,
  `APROVADO → TERMINADO | EXPIRADO`), máquina de estado em `lib/state-machines.ts` com `TRANSICAO_INVALIDA`, e
  tranca `FOR UPDATE` na aprovação e no término (duplo clique = duas aprovações). Estados novos entram no mapa do
  `StatusBadge`.
- **O predicado da sessão ganha um leitor** (`expiraEm`); os escritores são a aprovação, o término e o cron —
  testados nos dois sentidos.
- **Uma rota de cron nova** entra no agendador e no runbook `agendador.md`, ou não corre; e exporta `MODULO`
  (ADR-0051): `NUCLEO`.
- **Um tipo de notificação novo** entra no `MODULO_POR_TIPO`.
- **`CONTEXT.md`**: «Acesso de suporte» ganha os três níveis e «Operação GestPro» entra como termo.
- **Termos de Serviço**: uma cláusula que descreva o nível 2 — `[HUMANO]`, com a redacção que o #55 ditar.
- **O que este ADR não decide**: as obrigações da GestPro perante o Estado (ADR-0055), a territorialidade da
  escrita (ADR-0026/0050), o preço dos planos (ADR-0052), e papéis internos finos (§1, revêem-se com a equipa).

## Testes que o provariam

| Afirmação | Prova |
|---|---|
| A plataforma não lê conteúdo de tenant | `gate-plataforma` em `pnpm gates`; um import de serviço de domínio em `(plataforma)` parte o gate (caso negativo no teste do gate) |
| `criarTenant`/`actualizarTenant` deixaram de existir | `permissao-por-action-720` e o oráculo `gestao-tenants-plataforma-41`, ajustados pelo verificador |
| Sem aprovação não se entra | Integração: pedido criado, login da Identidade de suporte recusado; aprovado, aceite |
| O prazo é imposto | Integração com relógio fixo: sessão válida antes de `expiraEm`, recusada na primeira re-resolução depois, **sem** o cron ter corrido; e o cron desactiva `User` e Identidade (Keycloak dobrado) |
| Só leitura | Integração: o `User` de suporte tem exactamente o papel `LEITURA`; uma action de escrita devolve «Sem permissão» |
| Duas aprovações em corrida dão uma | Corrida determinista com `pg_stat_activity` (molde `caixa-fecho-tranca-558`) |
| O cliente vê tudo | Integração: `/definicoes/acessos-suporte` lista pedido, aprovação e fim; o `AuditLog` filtrado mostra os actos do `User` de suporte |
| Não conta para o limite | Integração: tenant no limite aprova um pedido sem `LIMITE_PLANO_UTILIZADORES` |
| Cada acto da Operação tem autor | Integração: pedido e término pela plataforma deixam linha em `AuditoriaPlataforma` com o `keycloakSub` |

## Plano de tickets (tracer bullets)

| # | Ticket | Bloqueado por | Fecha quando |
|---|---|---|---|
| T1 | Retirar `criarTenant` e `actualizarTenant` de `plataforma.actions.ts`; o serviço fica | — | `pnpm check` + oráculos ajustados pelo verificador |
| T2 | `gate-plataforma`: lista fechada de serviços importáveis pela área e pelas actions de plataforma | — | `pnpm gates` verde, com caso negativo |
| T3 | `AcessoSuporte` + pedido pela plataforma (Identidade desactivada no Keycloak, `AuditoriaPlataforma`, notificação) + `/definicoes/acessos-suporte` só de leitura (lista e recusa). Sem aprovação | T2 | Integração: pedido visível ao cliente, recusa grava autor; E2E do ecrã |
| T4 | Aprovação, `User` `LEITURA`, predicado de prazo na sessão, término pelo cliente e pela Operação, exclusão do limite | T3, **#55** `[BLOCKING]` | Integração das linhas «sem aprovação», «prazo», «só leitura», «corrida», «limite» |
| T5 | Cron `expirar-acessos-suporte` + agendador + runbook `agendador.md` | T4 | Integração do cron com Keycloak dobrado |
| T6 | Runbook `docs/runbooks/acesso-suporte.md` (níveis 0 e 1 já; nível 2 depois do #55) + `CONTEXT.md` | — | Revisão humana `[HUMANO]` |
| T7 | Cláusula dos Termos sobre o nível 2 | **#55** `[HUMANO]` | Texto aprovado |

Fora do plano, de propósito: o script de correcção de slug/NUIT (§3) — escreve-se quando o primeiro caso aparecer.
