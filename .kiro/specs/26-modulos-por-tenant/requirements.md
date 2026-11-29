# Requisitos: Módulos por tenant — subscrever, ligar e desligar

## Introdução

Hoje todos os Tenants vêem todos os módulos e o Plano só controla limites (ADR-0027) e texto
(`Plano.funcionalidades`, ADR-0049 §2). Este spec dá ao Tenant duas liberdades distintas:

1. **escolher os módulos que subscreve** — os incluídos no Plano e, na Fase 2, módulos adicionais pagos;
2. **desligar módulos** a que tem direito e que não quer usar.

A decisão de arquitectura está no **ADR-0051**. A regra que atravessa o spec: *direito* (comercial), *ligação*
(preferência do cliente) e *estado efectivo* (o que o produto aplica) são três coisas — duas guardadas, com
escritores distintos, e uma derivada por função pura.

**Fases**
- **Fase 1** — catálogo de módulos em código, `PlanoModulo`, ligar/desligar, aplicação em todos os pontos de
  decisão. Sem Stripe novo. Na migração, todos os planos incluem todos os módulos: zero mudança no deploy.
- **Fase 2** — módulos adicionais pagos como itens da subscrição Stripe.

**Fora de âmbito**: módulos por utilizador (é RBAC), preços em MZN, cupões, sub-módulos, o administrador de
plataforma actuar sobre um Tenant concreto.

## Glossário (proposto para `CONTEXT.md` — dono: `domain-modeling`)

| Termo | Definição | Não é |
|---|---|---|
| **Módulo** | Fatia funcional do ERP definida em código: permissões, rotas, dependências | Uma Permissão; uma linha de `funcionalidades` |
| **Núcleo** | O módulo sempre activo (contabilidade geral, entidades mestre, administração) | Um módulo que se vende |
| **Direito ao módulo** | O Tenant pode usar o módulo porque o Plano o inclui ou porque o comprou como adicional | Estar ligado |
| **Módulo adicional** | Módulo vendido à parte do Plano, com preço próprio, como item da mesma subscrição | Um assento; outro Plano |
| **Ligado / Desligado** | Preferência do Tenant sobre um módulo com direito | Ter ou não ter pago |
| **Módulo em Leitura** | Módulo já usado que perdeu o direito (ou uma dependência): vê e exporta, não grava, sem prazo | A Leitura do Tenant (ADR-0027 §6), que tem 30 dias e abrange tudo |
| **Indisponível** | Módulo nunca usado que não pode estar activo — sem direito, ou com uma dependência não activa: só aparece na lista de módulos, com a razão | Desligado; Módulo em Leitura |
| **Já usado** | Módulo em que o Tenant gravou, directamente ou por um dependente; na dúvida, conta como usado | Ter registos visíveis; estar ligado |

_Evitar_: activar/desactivar módulo (colide com Utilizador desactivado), feature flag, add-on (usar «módulo adicional»).

## Requisitos

### Requisito 1 — Catálogo de módulos em código

**User story:** Como engenharia, quero que os módulos existam em código, para que nenhum módulo anunciado deixe
de ser aplicado.

1. O sistema SHALL definir o catálogo em `apps/erp/src/lib/modulos.ts` (client-safe): código, nome, descrição,
   `nucleo`, `dependeDe[]`, `prefixosPermissao[]`, `prefixosRota[]`, os **códigos** das pré-condições de desligar,
   `accoesDeEncerramento[]` e integrações opcionais. As funções das pré-condições (têm I/O) SHALL viver em
   `PRE_CONDICOES_DESLIGAR` no `modulos.service`, em correspondência 1:1 com os códigos do catálogo.
2. Toda a Permissão de `prisma/seed/rbac.ts` SHALL pertencer a exactamente um módulo, pelo prefixo mais comprido.
3. Toda a rota de `PERMISSAO_POR_ROTA` SHALL resolver para um módulo.
4. O grafo de dependências SHALL ser acíclico, e toda a dependência SHALL corresponder a uma chamada de contrato
   real entre domínios (verificada no INSPECT por `git grep` dos imports entre domínios).
5. O Núcleo SHALL estar sempre `ACTIVO`, para qualquer Tenant, em qualquer Plano.

### Requisito 2 — Estado efectivo derivado

1. O sistema SHALL calcular o estado de cada módulo com uma função pura
   `estadoModulos({ direito, desligados, jaUsados }, catalogo = MODULOS)` com os valores `ACTIVO`, `DESLIGADO`, `LEITURA`,
   `INDISPONIVEL` (ADR-0051 §3).
2. O estado efectivo SHALL NOT ser persistido em coluna nenhuma.
3. WHEN uma dependência de um módulo não está `ACTIVO`, o módulo SHALL NOT estar `ACTIVO`.
4. A ausência de linha em `ModuloTenant` SHALL significar «ligado».
5. «Já usado» SHALL ser `ModuloTenant.primeiraActivacaoEm` preenchida. A primeira escrita bem-sucedida numa action
   de um módulo `ACTIVO` sem essa data SHALL preenchê-la (ligar e desligar SHALL NOT preenchê-la) (UPDATE condicional `WHERE primeiraActivacaoEm IS NULL`,
   idempotente) para o módulo **e para o fecho das suas dependências** (ADR-0051 §3).
6. A migração da Fase 1 SHALL criar, para cada Tenant existente e cada módulo não-Núcleo, uma linha `ModuloTenant`
   com `ligado = true` e `primeiraActivacaoEm` preenchida. Tenants novos SHALL NOT receber linhas por omissão.

### Requisito 3 — Aplicação em todos os pontos de decisão

1. `createSafeAction`, `withApi` e `exigirPermissaoPagina` SHALL decidir com `permissoesEfectivas`
   (papel ∩ módulo), lida do Postgres em cada pedido e memoizada por pedido.
2. WHEN um módulo é desligado, a escrita seguinte de qualquer utilizador do Tenant, em qualquer instância, SHALL
   ser recusada (sem esperar pela re-resolução de 15 min).
3. Em módulo `LEITURA`, uma action sem `permiteEmLeitura` SHALL ser recusada com `MODULO_EM_LEITURA`;
   exportações e consultas SHALL passar.
4. A `AppSidebar`, a `CommandPalette` e os widgets do dashboard SHALL mostrar só o que a página correspondente
   abre (uma decisão para os dois, #76).
5. Uma página de módulo não activo SHALL mostrar «Módulo não activo» com o caminho para `/definicoes/modulos`
   a quem o pode configurar; a API SHALL responder 403 com `MODULO_DESLIGADO` / `MODULO_INDISPONIVEL` /
   `MODULO_EM_LEITURA`.
6. Toda a rota em `src/app/api/cron/*` SHALL declarar o seu módulo e SHALL processar apenas Tenants com esse
   módulo `ACTIVO`. Notificações de módulos não activos SHALL NOT ser geradas.
7. Os contratos entre domínios SHALL NOT verificar módulo (ADR-0051 §4). Nas integrações opcionais (ADR-0051 §1):
   - **escrita** opcional (ex.: numerário → CAIXA) SHALL degradar pela permissão efectiva do fornecedor no
     `ctx.permissions` (ex.: `caixa:operar`), verificada pelo serviço consumidor;
   - **leitura de cálculo** (IVA, projecção, comissões no payroll) SHALL NOT filtrar pelo estado do módulo-fonte, e
     SHALL NOT escrever nele;
   - **apresentação** (`/dashboard`, `/analytics`) SHALL mostrar a secção de um módulo só com ele `ACTIVO` ou `LEITURA`.
8. O `ctx.permissions` que `createSafeAction` e `withApi` entregam ao handler SHALL ser o conjunto efectivo
   (`permissoesEfectivas`), nunca o da sessão.
9. As acções de encerramento declaradas no catálogo SHALL passar com o módulo em `LEITURA` e SHALL ser recusadas
   na Leitura do Tenant (ADR-0032).

### Requisito 4 — Ligar e desligar (Tenant)

**User story:** Como ADMIN do Tenant, quero desligar os módulos que não uso, para que a minha equipa só veja
o que interessa.

1. O sistema SHALL ter `/definicoes/modulos`, guardada por `core_tenancy:modulos:configurar` (só ADMIN),
   que lista todos os módulos com estado, razão e acção disponível.
2. Desligar SHALL ser recusado com `MODULO_COM_DEPENDENTES` (listando-os) quando há dependentes ligados, e
   com o código da pré-condição quando esta falha. É pré-condição só o trabalho em curso de M que bloqueia algo
   **fora** de M — o Núcleo ou um módulo que continua activo (sessão de caixa aberta; reconciliação em andamento; reservas de stock activas de vendas/encomendas e de
   ordens de produção — ADR-0051 §5).
   Cada pré-condição SHALL ter acção de encerramento, que SHALL passar em `LEITURA` do módulo e SHALL NOT passar
   na Leitura do Tenant.
3. Desligar SHALL NOT apagar, anular, fechar ou alterar registo nenhum.
4. Ligar SHALL ser recusado com `MODULO_SEM_DIREITO` ou `MODULO_DEPENDENCIA_INACTIVA` quando aplicável.
5. Ligar/desligar SHALL gravar no `AuditLog` do Tenant (autor, módulo, antes/depois, motivo opcional).
6. Em Leitura do Tenant (ADR-0032), configurar módulos SHALL ser recusado.
7. O ecrã SHALL pedir confirmação explícita ao desligar, dizendo o que deixa de aparecer e que nada é apagado
   (padrão sem modais — `ui-conventions`).

### Requisito 5 — Direito pelo Plano (Fase 1)

1. `PlanoModulo` SHALL dizer que módulos não-Núcleo cada Plano inclui; o escritor único é o Administrador de
   plataforma em `/plataforma/planos`.
2. A migração SHALL incluir todos os módulos em todos os planos de origem.
3. Retirar um módulo de um Plano SHALL ser retroactivo; o formulário SHALL mostrar o número de Assinaturas
   afectadas antes de gravar e SHALL gravar em `AuditoriaPlataforma`.
4. `GET /api/publico/planos` SHALL incluir `modulos: string[]` por plano (aditivo).
5. O ecrã `/definicoes/faturacao` SHALL mostrar, na mudança de plano, que módulos passariam a Leitura.

### Requisito 6 — Perda de direito

1. WHEN um módulo perde o direito, SHALL passar a `LEITURA` (sem prazo), ou a `INDISPONIVEL` se nunca usado; nunca
   a `DESLIGADO`.
2. A descida de Plano SHALL NOT ser recusada por causa de módulos.
3. Nenhum dado SHALL ser apagado por perda de direito.

### Requisito 7 — Módulos adicionais pagos (Fase 2)

1. `ModuloAdicional` (global) SHALL guardar preço de exibição mensal/anual em USD e Price IDs do Stripe;
   escritor: Administrador de plataforma.
2. Um adicional SHALL ser um item na mesma subscrição Stripe da Assinatura; `AssinaturaModulo` SHALL ser escrita
   só pelo checkout/webhook, idempotente (`stripeSubscriptionItemId` único) e ordenada por `created` (#561).
3. Um módulo incluído no Plano do Tenant SHALL NOT ser oferecido como adicional.
4. Durante o Trial, o Tenant SHALL ter direito a todos os módulos; à saída, os adicionais não pagos SHALL passar
   a `LEITURA`.
5. Adicionar/remover adicional SHALL funcionar em Leitura do Tenant (é pagamento — ADR-0032 excepções).

### Requisito 8 — Onboarding

1. O onboarding SHALL ter um passo opcional «Que módulos vai usar?», que só escreve `ligado = false` nos recusados.
2. O passo SHALL poder ser saltado sem efeito.

### Requisito 9 — Gates e testes

1. `apps/erp/scripts/gate-modulos.mjs` SHALL falhar com: permissão sem módulo ou com dois; rota do mapa sem módulo;
   cron sem módulo declarado; leitura directa de `session.user.permissions` fora de `permissoes-efectivas.ts`
   e `auth.ts`; action sem `permission` e sem `modulo`; pré-condição sem acção de encerramento, ou acção de
   encerramento que não existe como Server Action. Entra em `pnpm gates`, com testes próprios.
2. `estadoModulos` SHALL ter property tests dos invariantes I1–I7 do design §6; I8 SHALL ser teste de exemplo e
   gate; I9 e I10 SHALL ser testes de integração de `modulos.service` e dos pipelines.
3. A transição ligado↔desligado SHALL ser testada nos dois sentidos contra o serviço real
   (`estado-com-escritor`, definição em CLAUDE.md §«Loops e grafos»), sem `INSERT` directo.
4. E2E: desligar um módulo esconde-o do menu e da rota, e a escrita seguinte falha; religar restaura.
5. Suite de integração **inteira** verde antes de entregar (CLAUDE.md, «Dois PRs verdes»).

### Requisito 10 — Desempenho e observabilidade

1. O custo da leitura de estado por pedido SHALL ser medido no cenário k6 de navegação antes da Fase 2.
2. Recusas por módulo SHALL ser contadas em métrica (`modulo.recusa{codigo,motivo}`) e logadas sem PII.
