# Design: Módulos por tenant

Decisão de arquitectura: [ADR-0051](../../../docs/decisions/ADR-0051-modulos-por-tenant.md) (Aceite, 2026-11-29). Este documento diz
**onde** e **como**; o ADR diz **porquê**. Caminhos relativos a `apps/erp/`.

## 1. A decisão que comanda as outras

Filtrar **permissões** e não páginas, menus ou serviços. Os três pontos de decisão do sistema já decidem por
permissão; meter o módulo nesse único funil fecha actions, API, páginas e menu de uma vez, e o que escapar
(trabalho sem sessão, leituras directas da sessão) é enumerável por gate.

```
         Direito                         Ligação                    catálogo (código)
  PlanoModulo ∪ AssinaturaModulo      ModuloTenant.ligado          src/lib/modulos.ts
  (plataforma-admin / Stripe)         (ADMIN do tenant)
              └──────────────┬───────────────┘                            │
                             ▼                                            │
              lerEntradasEstado(tenantId)  ── React.cache por pedido      │
                             ▼                                            ▼
                     estadoModulos(...)  ─────── função pura ─────────────┘
                             ▼
             permissoesEfectivas(sessao, estados)
       ┌──────────────┬──────────────┼─────────────────┬──────────────────┐
 createSafeAction   withApi   exigirPermissaoPagina   layout → AppSidebar,   crons
                                                      CommandPalette, dashboard
```

## 2. Modelo de dados (indicativo — o schema final segue `prisma-conventions`)

`plataforma.prisma` (mesmo ficheiro de `Plano`/`Assinatura` → FKs dentro do domínio são permitidas):

```prisma
/// Fase 1 — módulos incluídos num Plano. Escritor: administrador de plataforma.
model PlanoModulo {
  planoCodigo String
  plano       Plano  @relation(fields: [planoCodigo], references: [codigo], onDelete: Restrict, onUpdate: Restrict)
  modulo      String   /// código do catálogo em src/lib/modulos.ts; validado no serviço
  createdAt   DateTime @default(now())
  @@id([planoCodigo, modulo])
}

/// Fase 1 — preferência do Tenant. Ausência de linha = ligado. Escritor: action configurarModulo.
model ModuloTenant {
  id                  String    @id @default(cuid())
  tenantId            String
  modulo              String
  ligado              Boolean   @default(true)
  primeiraActivacaoEm DateTime?  /// «já usado» — ver §4
  alteradoPorUserId   String?
  createdAt           DateTime  @default(now())
  updatedAt           DateTime  @updatedAt
  @@unique([tenantId, modulo])
  @@index([tenantId])
}

/// Fase 2 — catálogo de venda à parte (global, sem tenantId). Escritor: administrador de plataforma.
model ModuloAdicional {
  modulo              String   @id
  precoMensalUsd      Decimal  @db.Decimal(12, 2)
  precoAnualUsd       Decimal  @db.Decimal(12, 2)
  stripePriceIdMensal String?  @unique
  stripePriceIdAnual  String?  @unique
  arquivadoEm         DateTime?
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt
}

/// Fase 2 — direito por adicional. Escritor único: checkout + webhook Stripe.
model AssinaturaModulo {
  id                       String   @id @default(cuid())
  tenantId                 String
  assinaturaId             String
  assinatura               Assinatura @relation(fields: [assinaturaId], references: [id], onDelete: Restrict)
  modulo                   String
  estado                   EstadoAssinaturaModulo   /// ATIVO | A_TERMINAR | TERMINADO
  stripeSubscriptionItemId String?  @unique
  stripePriceId            String?
  inicio                   DateTime
  fim                      DateTime?
  ultimoEventoStripeEm     DateTime?  /// ordenação por created (#561)
  @@unique([assinaturaId, modulo])
  @@index([tenantId])
}
```

`ModuloTenant` e `AssinaturaModulo` têm `tenantId` → entram no `TENANT_MODELS` automaticamente (derivado do
DMMF). `findUnique`/`upsert` **não** são scoped: filtrar `tenantId` explicitamente.

## 3. Catálogo e função pura (`src/lib/modulos.ts`, client-safe)

```ts
export type CodigoModulo = 'NUCLEO' | 'FATURACAO' | 'INVENTARIO' | 'ATIVOS' | 'CAIXA' | 'VENDAS_POS' | 'COMPRAS'
  | 'SERVICOS' | 'TESOURARIA' | 'RH' | 'PROJETOS' | 'PRODUCAO' | 'TRANSPORTE' | 'TICKETS' | 'ANALYTICS';
export type EstadoModulo = 'ACTIVO' | 'DESLIGADO' | 'LEITURA' | 'INDISPONIVEL';

export interface DefinicaoModulo {
  codigo: CodigoModulo; nome: string; descricao: string; nucleo: boolean;
  dependeDe: readonly CodigoModulo[];
  prefixosPermissao: readonly string[];   // 'financas:tesouraria' vence 'financas'
  prefixosRota: readonly string[];
  integracoesOpcionais?: readonly { com: CodigoModulo; tipo: 'escrita' | 'leitura' | 'apresentacao'; descricao: string }[];
  preCondicoesDesligar?: readonly string[];  // só os códigos; as funções (I/O) vivem em PRE_CONDICOES_DESLIGAR
  accoesDeEncerramento?: readonly string[];  // nomes das Server Actions que passam em LEITURA do módulo (1:1 com as pré-condições)
}
export const MODULOS: Readonly<Record<CodigoModulo, DefinicaoModulo>>;

export function moduloDaPermissao(code: string): CodigoModulo | null;   // prefixo mais comprido, por segmento
export function moduloDaRota(caminho: string): CodigoModulo | null;
export function estadoModulos(
  e: { direito: ReadonlySet<CodigoModulo>; desligados: ReadonlySet<CodigoModulo>; jaUsados: ReadonlySet<CodigoModulo> },
  catalogo: Readonly<Record<CodigoModulo, DefinicaoModulo>> = MODULOS,   // parâmetro: property tests sobre catálogos gerados
): Record<CodigoModulo, EstadoModulo>;   // ordem topológica; Núcleo sempre ACTIVO
```

As pré-condições de desligar têm I/O → vivem em `src/server/services/plataforma/modulos.service.ts`, num mapa
`PRE_CONDICOES_DESLIGAR: Partial<Record<CodigoModulo, (tx, tenantId) => Promise<string | null>>>`
(`CAIXA` → `SESSAO_CAIXA_ABERTA`; `TESOURARIA` → `RECONCILIACAO_EM_ANDAMENTO`; `VENDAS_POS` →
`RESERVAS_STOCK_ACTIVAS` sobre `documentoReferenciaTipo 'Venda'`; `PRODUCAO` → `RESERVAS_STOCK_ACTIVAS` sobre
`'OrdemProducao'`). Critério e acções de encerramento: ADR-0051 §5–§6.

## 4. Deltas de código

| Ficheiro | Alteração |
|---|---|
| `src/lib/modulos.ts` (novo) | Catálogo, `moduloDaPermissao`, `moduloDaRota`, `estadoModulos` |
| `src/server/modulos/estado.ts` (novo, `server-only`) | `lerEntradasEstado(tenantId)` (uma query por tabela, `prismaBase` com `tenantId` explícito), `estadoDoTenant = cache(...)` |
| `src/server/modulos/permissoes-efectivas.ts` (novo) | `permissoesEfectivas(sessao)`, `exigirModuloActivo(codigo)`, `moduloActivo(tenantId, codigo)` |
| `src/server/safe-action.ts` | Depois do `tenantId` e antes da permissão: estados → permissão efectiva; `MODULO_*` antes de `ForbiddenError` quando a permissão existe no papel mas o módulo a corta; `MODULO_EM_LEITURA` reusa `permiteEmLeitura`. Nova opção `modulo?: CodigoModulo` para actions sem `permission` |
| `src/lib/api/with-api.ts` | Idem para Route Handlers; GET de export passa em `LEITURA` |
| `src/lib/auth.ts` → `exigirPermissaoPagina` | Usa `permissoesEfectivas`; módulo não activo → `<ModuloNaoActivo>` em vez de `<SemPermissao>` |
| `src/lib/permissoes-rotas.ts` | Inalterado na forma; o gate garante que cada prefixo tem módulo |
| `src/app/(dashboard)/layout.tsx` | Calcula permissões efectivas e passa-as à `AppSidebar` / `CommandPalette` (em vez de `session.user.permissions`) |
| `src/components/patterns/modulo-nao-activo.tsx` (novo) | Padrão partilhado, com razão e CTA |
| `src/components/patterns/status-badge.tsx` | Registar `ACTIVO`/`DESLIGADO`/`LEITURA`/`INDISPONIVEL` no mapa único |
| `src/server/services/plataforma/modulos.service.ts` (novo) | `listarModulosDoTenant`, `ligarModulo`, `desligarModulo` (dependentes, pré-condições, `primeiraActivacaoEm`, auditoria) |
| `src/server/actions/producao.actions.ts` | `cancelarOrdemProducao` (nova, `producao:anular`) — só `→ CANCELADA`, liberta as reservas; acção de encerramento de PRODUCAO |
| `src/server/actions/modulos.actions.ts` (novo) | `configurarModulo` — `permission: 'core_tenancy:modulos:configurar'`, `revalidate` do layout |
| `src/app/(dashboard)/definicoes/modulos/**` (novo) | Ecrã do Tenant (molde: `compras/requisicoes`; sem modais; confirmação inline) |
| `src/server/services/plataforma/plano-admin.service.ts` + `/plataforma/planos/**` | Secção «Módulos incluídos», com contagem de Assinaturas afectadas e `AuditoriaPlataforma` |
| `src/app/api/publico/planos/route.ts` + `apps/site/src/lib/planos.ts` | `modulos: string[]` (aditivo; o site aceita e ignora códigos desconhecidos) |
| `src/app/api/cron/*/route.ts` | Cada um declara `MODULO` (constante exportada); `transporte-alertas` filtra Tenants com `TRANSPORTE` activo |
| `notificacao.service.ts` | Não gera notificação de tipo pertencente a módulo não activo |
| dashboard / `analytics` | Widgets por módulo escondem-se quando não activo |
| `prisma/seed/rbac.ts` | `core_tenancy:modulos:configurar` (só ADMIN) + migração de dados para tenants existentes |
| `prisma/seed/*` | `PlanoModulo` com todos os módulos em todos os planos, sem actualizar existentes |
| `apps/erp/scripts/gate-modulos.mjs` (novo) + `apps/erp/scripts/gates.mjs` | Ver requisito 9 |

**`primeiraActivacaoEm`**: escrito **só** pelo `createSafeAction` na primeira escrita bem-sucedida num módulo `ACTIVO` sem essa data (UPDATE condicional
`WHERE primeiraActivacaoEm IS NULL`, fora do caminho crítico, idempotente). Marcar M marca também o fecho das
dependências de M (um só UPDATE sobre o conjunto). A migração da Fase 1 preenche a coluna em todos os módulos
não-Núcleo de todos os Tenants existentes (ADR-0051 §3). Alternativa recusada no grill (Q5): «já usado» =
existe pelo menos um registo do módulo — uma consulta por módulo, acoplada aos schemas de todos os domínios.

## 5. Fase 2 — Stripe

- Checkout: `line_items` = Price do Plano + Price de cada adicional ligado sem direito pelo Plano.
- Mudar adicionais numa subscrição activa: `subscriptionItems.create/del` com `proration_behavior` por omissão do
  Stripe, chamado pela action (permitida em Leitura do Tenant — é pagamento).
- Webhook (`customer.subscription.updated`): reconcilia `AssinaturaModulo` com `items.data[]` por
  `stripeSubscriptionItemId`; mapeia Price → módulo por `ModuloAdicional.stripePriceId*`; ordenação por `created`
  igual ao #561; evento desconhecido regista-se e não falha o webhook.
- `resolverPriceId` ganha a variante de adicional, com o mesmo recurso a env var e o mesmo `PRICE_NAO_CONFIGURADO`.

## 6. Invariantes (oráculos — escritos por quem não implementa)

- **I1** Núcleo é `ACTIVO` para toda a entrada.
- **I2** Se `m` é `ACTIVO`, toda a dependência de `m` é `ACTIVO` (fecho).
- **I3** `ACTIVO ⇒ m ∈ direito ∧ m ∉ desligados` (fora do Núcleo).
- **I4** `DESLIGADO ⇔ m ∈ direito ∧ m ∈ desligados`.
- **I5** `INDISPONIVEL ⇒ m ∉ jaUsados`; `LEITURA ⇒ m ∈ jaUsados`.
- **I5b** Totalidade: para toda a entrada, cada módulo tem exactamente um estado (inclui «com direito, ligado,
  dependência não activa, nunca usado» → `INDISPONIVEL`).
- **I6** Monotonia: acrescentar direito nunca tira um módulo de `ACTIVO`; desligar `m` nunca torna outro `ACTIVO`.
- **I7** `permissoesEfectivas ⊆ sessao.permissions`, sempre; com todos os módulos `ACTIVO`, igualdade.
- **I8** `moduloDaPermissao` é total sobre o catálogo RBAC e cada código resolve para um único módulo.
- **I9** `jaUsado(m) ⇒ jaUsado(d)` para toda a dependência `d` de `m` (sobre o resultado da marcação, não da
  função pura — teste de integração de `modulos.service`).
- **I10** Toda a pré-condição de desligar tem acção de encerramento, e essa acção passa em `LEITURA` do módulo e
  é recusada na Leitura do Tenant.

Property tests (fast-check) para I1–I7 sobre catálogos gerados aleatoriamente e sobre o catálogo real; I8 é teste
de exemplo + gate.

## 7. Riscos

| Risco | Mitigação |
|---|---|
| Um sítio continua a ler `session.user.permissions` e fura o módulo | Gate (leitura directa proibida fora de dois ficheiros) |
| Action sem `permission` escapa ao filtro | Opção `modulo` obrigatória nesses casos (gate) |
| Dependência real não declarada → módulo activo escreve em módulo desligado | INSPECT obrigatório das chamadas de contrato (`git grep` dos imports entre `src/server/services/<dominio>/`; o `gate-dominios` do ADR-0024 ainda não existe); teste de integração que desliga cada fornecedor e prova que o consumidor fica não activo |
| Migração tira módulos a quem os usa | Fase 1 inclui tudo em todos os planos; teste de migração sobre o seed demo: estados antes/depois todos `ACTIVO` |
| Custo da leitura por pedido | Medir no k6; se pesar, cache do ADR-0014 |
| E2E deixam o tenant `demo` com módulos desligados | O spec E2E religa no `afterAll`; cabeçalho diz o que deixa |
| Prefixo partilhado (`financas:*`) mal atribuído | Prefixo mais comprido por segmento + I8 + revisão humana da tabela do ADR |

## 8. Questões abertas — todas resolvidas no grill de 2026-11-29 (ADR-0051, «Registo do grill»)

- **Q1** `FATURACAO` é opcional ou Núcleo?
  **Resolvida:** opcional, dependente só do Núcleo. O IVA só lê facturas; a numeração (`proximoNumeroSerie`) é
  contrato do Núcleo, apesar de viver em `faturacao.service`. Em `LEITURA` não há excepção para recebimentos:
  recebe-se por lançamento manual no Núcleo (D 12x / C 411).
- **Q2** Contas a pagar e `servicos:*` ficam em `COMPRAS`?
  **Resolvida:** contas a pagar (`compras:conta-pagar`, `compras:pagamento`, `/fornecedores/contas-pagar`) no
  **Núcleo** — o IVA dedutível sai de `ContaPagar`, e podem ser manuais. `servicos:*` é o módulo próprio
  **`SERVICOS`** (serviços prestados a clientes: contratos e agendamentos têm `clienteId`), dependente do Núcleo.
- **Q3** `VENDAS_POS` depende duramente de `INVENTARIO`?
  **Resolvida:** sim. `baixarStock` é incondicional e o `Produto` não tem tipo não-stockável; quem vende só
  serviços usa a FATURACAO sozinha. Produto não-stockável fica fora de âmbito.
- **Q4** `ATIVOS` separado de `INVENTARIO`? `ANALYTICS` vendável ou Núcleo?
  **Resolvida:** ATIVOS separado, com dependência **dura** de INVENTARIO (`Localizacao`; rotas sob
  `/inventario`). ANALYTICS opcional, dependente do Núcleo; as secções de KPI do `/analytics` e do `/dashboard`
  só aparecem com o módulo-fonte `ACTIVO` ou `LEITURA`. Se se vende à parte é a Q7.
- **Q5** «Já usado»: coluna ou existência de registos?
  **Resolvida:** coluna `primeiraActivacaoEm`; marcar M marca o fecho das dependências (I9); a migração marca os
  Tenants existentes.
- **Q6** Pré-condições de desligar?
  **Resolvida:** critério «trabalho em curso de M que bloqueia algo fora de M». `CAIXA` → `SESSAO_CAIXA_ABERTA`;
  `TESOURARIA` → `RECONCILIACAO_EM_ANDAMENTO`; `VENDAS_POS` → `RESERVAS_STOCK_ACTIVAS`; `PRODUCAO` → `RESERVAS_STOCK_ACTIVAS` (ordens liberadas reservam
  materiais), com a action nova `cancelarOrdemProducao`. A folha de pagamento sai.
  Cada uma tem acção de encerramento que passa em `LEITURA` do módulo (I10).
- **Q7** `[HUMANO]` Fase 2: preço dos adicionais e que módulos saem dos planos de origem — decisão comercial,
  **por tomar** (task 2.0). Não bloqueia a Fase 1.

Achados do mesmo grill fora das Q (ADR-0051 §1): módulo `CAIXA` próprio (desfaz o ciclo FATURACAO ↔ VENDAS_POS);
`/contabilidade/reconciliacao` em TESOURARIA; leituras de cálculo entre módulos nunca filtram por estado (§4);
`conta-pagar.service` não verifica `caixa:operar` no numerário (lacuna a fechar no nó 1.4 ou 1.6).
