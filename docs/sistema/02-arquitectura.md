# 2. Arquitectura

> **Estado a 2026-10-24** — `origin/main` em `c00b3e28`. O racional de cada decisão vive nos ADRs citados;
> as regras normativas de código vivem em [`CLAUDE.md`](../../CLAUDE.md) e `.claude/skills/*` e não se
> repetem aqui.

## Estilo: monólito modular

Um único deployable Next.js (`apps/erp`) com fronteiras de domínio explícitas. A comunicação entre
domínios faz-se **só por funções de contrato publicadas**, nunca por import de internals de outro
módulo. Decisão e alternativas: [ADR-0001](../decisions/0001-stack-e-scaffolding.md) (Next.js + Prisma
em vez de Spring) e [ADR-0003](../decisions/0003-gate-wave1-arbitragens.md) (contratos canónicos, sem
tipos-espelho).

**Porquê monólito:** um só developer, transacções que atravessam domínios (venda → stock → documento
fiscal → contabilidade → caixa) e necessidade de consistência forte em documentos fiscais.
Microserviços trariam sagas e consistência eventual para um problema que uma `$transaction` resolve. O
custo é disciplina de fronteiras — imposta por convenção, revisão e gates de CI, não pelo compilador.

![Arquitectura de alto nível (camadas lógicas e alvo Railway)](../diagramas/02-arquitectura-alto-nivel.png)

*Fonte: [`diagramas/02-arquitectura-alto-nivel.drawio`](../diagramas/02-arquitectura-alto-nivel.drawio).
O site de marketing aparece «alojamento: por decidir» — o ADR-0050 só cobre o ERP e os seus serviços de
apoio.*

## Camadas do backend

![Arquitectura de baixo nível](../diagramas/03-arquitectura-baixo-nivel.png)

| Camada | Onde | Responsabilidade |
|---|---|---|
| Borda | `src/proxy.ts` (convenção `proxy` do Next 16, #533) | Cabeçalhos de segurança e CSP com nonce, CORS, `PUBLIC_PATHS`, sessão ausente → 307 `/auth/login`, guarda de `/plataforma` |
| Entrada — leitura | `page.tsx` (Server Component) | `auth()` → `runWithTenantContext` → serviço. Nunca faz fetch à própria API |
| Entrada — mutação | `src/server/actions/*.actions.ts` via `createSafeAction` (`src/server/safe-action.ts`) | sessão → permissão → Zod → recusa em Leitura → contexto de tenant → handler → `ActionResult<Serializado<T>>`. Com `plataforma: true` corre o pipeline do administrador de plataforma (sem tenant) |
| Entrada — HTTP | `src/app/api/**/route.ts` via `withApi` (`src/lib/api/with-api.ts`) | Exportações, PDF, webhooks, cron, probes; envelope de resposta ([API](05-api.md)) |
| Domínio | `src/server/services/<modulo>/*.service.ts` (`server-only`) | Regras; `BusinessRuleError` com código estável; máquinas de estado `TRANSICOES_*` + `transitar*()` |
| Dados | `src/server/db/client.ts` | `prisma` estendido (`tenant-extension` + `audit-extension`) e `prismaBase` (cru) |
| Schema | `prisma/schema/*.prisma` | Um ficheiro por domínio + `tenant`/`auth`; URL do datasource em `prisma.config.ts` (Prisma 7) |

Componentes e dependências entre módulos:

![Componentes (UML)](../diagramas/04-componentes-uml.png)

Convenções normativas desta camada: [`api-conventions`](../../.claude/skills/api-conventions/SKILL.md)
(actions, handlers, serviços, validação) e [`prisma-conventions`](../../.claude/skills/prisma-conventions/SKILL.md).

## Fluxo de dados

![Fluxo de dados](../diagramas/06-fluxo-de-dados.png)

- **Leitura de página** — o Server Component obtém a sessão, abre `runWithTenantContext` e chama o
  serviço. A guarda de consulta do módulo (`exigirPermissaoPagina`, no `layout.tsx` da rota) recusa antes
  disso quem não tem a permissão de leitura (#76 — ver [Segurança](04-seguranca-e-identidade.md#autorização)).
- **Mutação** — Client Component → Server Action. Nunca lança para o cliente: devolve `ActionResult`.
  `Decimal` é serializado para `string` antes de atravessar a fronteira RSC.
- **Exportação, PDF, webhook, cron, probes** — Route Handler via `withApi` (excepções em [API §6](05-api.md)).
- **Uploads** — o browser envia directamente para o armazenamento por **POST assinado** com
  `content-length-range` e o **SHA-256 do ficheiro** (`x-amz-checksum-sha256`); o servidor só assina
  (`/api/documentos/presign`, `src/lib/storage/pedido-upload.ts`). O driver `s3` recusa assinar sem
  checksum na AWS real (#575, #643; [ADR-0017](../decisions/ADR-0017-ciclo-vida-armazenamento.md)).

## Integração entre domínios (transaccional)

Chaves estrangeiras entre domínios são **escalares** (`clienteId String` + índice), nunca `@relation`.
A consistência vem de chamar a função de contrato do outro domínio **dentro da mesma `$transaction`**,
recebendo o `tx` do chamador:

| Fornecedor do contrato | Funções (ficheiro) | Consumidores |
|---|---|---|
| Inventário (A) | `entradaStock`, `baixarStock`, `reservarStock`, `confirmarConsumoStock`, `libertarStock` (`inventario/`) | vendas/POS, devoluções, recepção de compras, produção, manutenção de activos |
| Finanças — contabilidade (D) | `registarLancamentoContabilistico` (partida dobrada; resolve o período e recusa período fechado) (`financas/contabilidade.service.ts`) | faturação, POS, payroll, contas a pagar, pagamentos, reconciliação, encerramento |
| Finanças — faturação (D) | `proximoNumeroSerie` (série do **ano do documento**), `emitirDocumentoEmTx`, `emitirNotaCreditoEmTx` (`financas/faturacao.service.ts`) | POS e vendas convertidas de encomenda ([ADR-0041](../decisions/ADR-0041-pos-documento-fiscal-contabilidade.md)), devoluções/trocas, todas as séries |
| Finanças — caixa (D) | `registarMovimentoCaixa` (`financas/caixa.service.ts`; tranca a sessão `FOR SHARE`) | POS, pagamentos em numerário |

Exemplo canónico — a venda POS, numa única transacção (número, venda, stock, Factura-Recibo ou
Factura, lançamento D meio/411 · C 711 · C 44331, movimento de caixa, histórico):

![Sequência — venda POS (ADR-0041)](../diagramas/08-sequencia-venda-pos.png)

Fluxos ligados hoje: venda/POS → stock + documento fiscal + contabilidade + caixa · encomenda convertida
→ documento fiscal (#608; vendas antigas regularizadas por `scripts/regularizar-vendas-encomenda.ts`, #612) ·
recepção → stock + conta a pagar + lançamento · factura e notas → contabilidade · pagamento de factura
→ D meio / C 411 · produção → consumo/entrada de stock · payroll → contabilidade. Nem todos têm UI
completa — ver [Lacunas conhecidas](08-lacunas-conhecidas.md).

## Padrões transversais

Envelopam os pipelines sem mudar contratos.

| Preocupação | Onde | Regra |
|---|---|---|
| Isolamento de tenant | `src/server/db/tenant-extension.ts` | `AsyncLocalStorage` com `{tenantId, userId}`; `tenantId` nunca vem do cliente. Detalhe em [Domínios e dados](03-dominios-e-dados.md#multi-tenancy) |
| Dinheiro | `Prisma.Decimal` em todo o lado | Nunca `number`; arredondamento de linha só por `arredondarLinha`; desconto nunca excede `quantidade × preço` (#617) |
| Numeração | `proximoNumeroSerie` | `UPDATE … RETURNING` com tranca dentro da tx do documento; sem lacunas |
| **Trancas nas transições** | `trancarLinha` (faturação), `trancarSessaoCaixa` (caixa), `SELECT … FOR UPDATE` em `venda.service`, `producao.service`, `devolucao.service`, `compras`, `conta-pagar`, `ativos`, `inventario-fisico`, `encerramento-exercicio`, `plano-admin` | Primeiro `SELECT id … WHERE id = … AND "tenantId" = … FOR UPDATE`, **depois** ler o estado e decidir; `FOR SHARE` para quem só precisa que a linha não mude. Fecha as corridas de duplo clique #554, #555, #557 (ordem de produção), #558 (sessão de caixa: fecho, cancelamento, movimentos), #559 (venda). Ordem única para evitar deadlock (#835): documento de origem → `Venda → Comissao → Fatura`/notas → `SaldoStock` (`trancarSaldosStock`) → séries → diários ([`CLAUDE.md`](../../CLAUDE.md) §«Ordem global de trancas») |
| Máquinas de estado | `TRANSICOES_*` nos serviços; cópia client-safe em `src/lib/state-machines.ts` (29 mapas) | Transição inválida → `BusinessRuleError('TRANSICAO_INVALIDA')` (409), nunca `Error` cru |
| Auditoria | `src/server/db/audit-extension.ts` → `AuditLog`; `AuditoriaPlataforma` para acções sem tenant | Ver [Segurança § Auditoria](04-seguranca-e-identidade.md#auditoria) |
| Observabilidade | `src/server/observability/*`, `instrumentation.ts`, `instrumentation-node.ts` | Logger com redacção de PII; `requestId` num ALS **separado** do tenant; métricas RED; `/api/health`, `/api/ready`, `/api/metrics` ([ADR-0005-c](../decisions/ADR-0005-observabilidade.md), [ADR-0019](../decisions/ADR-0019-telemetria-slo.md)) |
| Segurança HTTP | `src/proxy.ts`, `src/lib/security/headers.ts`, `src/lib/api/cors.ts` | Ver [Segurança § Defesas HTTP](04-seguranca-e-identidade.md#defesas-http) |
| Limitação de tráfego | `src/server/security/rate-limiter*.ts`, `ip-cliente.ts`, `arranque-rate-limit.ts` | Porta com adaptadores memória/Valkey; Valkey obrigatório em produção; IP pelo proxy de confiança (#552, [ADR-0014](../decisions/ADR-0014-cache-e-rate-limit-distribuido.md)) |
| Documentos | `src/lib/documents/*`, `src/lib/reporting/*`, `src/lib/pdf` | PDF fiscal **reflecte** o documento emitido, nunca recalcula ([ADR-0005-a](../decisions/0005-motor-pdf.md)) |
| Armazenamento | `src/lib/storage/objeto/*` | Chave prefixada pelo tenant, verificada na escrita e antes de assinar GET/DELETE; SHA-256 no upload |
| Notificações | `plataforma/notificacao.service.ts`, `src/server/email/*` | Persistir dentro da tx, enviar **depois** do commit (`despacharNotificacoes`) |
| Fuso | `src/lib/format-date.ts`, `src/lib/periodo-fiscal.ts` | Dia fiscal em `Africa/Maputo`; nunca `+2` à mão |

## UI

- **Sem modais.** Criar, editar e detalhar são rotas próprias; `AlertDialog` só para confirmar acções
  destrutivas. Molde de referência: `src/app/(dashboard)/compras/requisicoes/**`.
- `page.tsx` de listagem/detalhe é **sempre** Server Component; interactividade em componentes-folha.
- Composição a partir de `src/components/patterns/*` (PageHeader, DataTable, FilterBar, StatusBadge,
  KpiCard, DetailShell, FormPage, `upload-documento`…).
- Formulários: `react-hook-form` + `zodResolver` com o schema de `src/lib/validations/<modulo>.ts`; o
  `dispatch` do `useActionState` corre dentro de `startTransition`.
- A barra lateral (`AppSidebar`) e a guarda de página partilham `PERMISSAO_POR_ROTA`
  (`src/lib/permissoes-rotas.ts`): um atalho para «Sem permissão» é impossível por construção.

Normativo: [`ui-conventions`](../../.claude/skills/ui-conventions/SKILL.md) e [`CLAUDE.md`](../../CLAUDE.md)
§«Regras invioláveis» (fronteira RSC, hidratação por fuso, redirect fora de transição, formulários
desmontados pela revalidação).

## Gates de arquitectura

`pnpm gates` (`apps/erp/scripts/gate-*.mjs`) falha o merge se houver: `Dialog` fora de `AlertDialog`;
`'use client'` em `page.tsx` de listagem/detalhe; imports de `@/data/` em `src/app`; Server Actions
sem declaração de comportamento em Leitura (`gate-leitura`); escrita directa em `Lancamento`/
`PartidaLancamento` fora do `contabilidade.service.ts` (`gate-periodo`). Racional:
[ADR-0024](../decisions/ADR-0024-gates-arquitectura.md).

## Site de marketing

`apps/site` é estático (sem base de dados nem Keycloak). Preços, funcionalidades e limites vêm de
`GET /api/publico/planos` do ERP, lidos do catálogo `Plano` na base de dados (ordem incluída,
ADR-0049); `/comecar` responde 307 para `NEXT_PUBLIC_APP_URL/registo` preservando `plano` e `utm_*`. O
formulário de registo vive no ERP ([ADR-0031](../decisions/ADR-0031-entrada-imediata-registo-publico.md)).
Monorepo: [ADR-0006](../decisions/ADR-0006-monorepo-site.md).

## Decisões-chave

| Tema | ADR |
|---|---|
| Stack | [0001](../decisions/0001-stack-e-scaffolding.md) |
| Identidade e autorização | [0010](../decisions/ADR-0010-keycloak-fornecedor-identidade.md), [0011](../decisions/ADR-0011-fronteira-autorizacao.md), [0013](../decisions/ADR-0013-migracao-identidade.md), [0029](../decisions/ADR-0029-login-no-erp-direct-grant.md), [0030](../decisions/ADR-0030-palavra-passe-inicial-atribuida.md) |
| Comercial, planos e acesso | [0009](../decisions/ADR-0009-moeda-faturacao-saas.md), [0027](../decisions/ADR-0027-modelo-comercial-planos-limites.md), [0031](../decisions/ADR-0031-entrada-imediata-registo-publico.md), [0032](../decisions/ADR-0032-aplicacao-da-leitura.md), [0049](../decisions/ADR-0049-catalogo-planos-administrador-plataforma.md) |
| Contabilidade e fiscal | [0015](../decisions/ADR-0015-auditoria-documentos-financeiros.md), [0033](../decisions/ADR-0033-exercicio-contabilistico.md), [0034](../decisions/ADR-0034-apuramento-iva.md), [0035](../decisions/ADR-0035-encerramento-exercicio.md), [0039](../decisions/ADR-0039-nota-debito-contabilidade.md), [0040](../decisions/ADR-0040-balancete-verificacao-phc.md), [0041](../decisions/ADR-0041-pos-documento-fiscal-contabilidade.md), [0042](../decisions/ADR-0042-custo-das-vendas-inventario.md) |
| Tesouraria e banca | [0036](../decisions/ADR-0036-projecao-tesouraria.md), [0037](../decisions/ADR-0037-demonstracao-fluxos-caixa.md), [0038](../decisions/ADR-0038-reconciliacao-bancaria-automatica.md) |
| Orçamental e financiamentos (**só ADR, sem código**) | [0043](../decisions/ADR-0043-dominio-orcamental-financiamentos.md)–[0048](../decisions/ADR-0048-prestacao-contas-evidencia.md) |
| Infra e operação | [0014](../decisions/ADR-0014-cache-e-rate-limit-distribuido.md), [0017](../decisions/ADR-0017-ciclo-vida-armazenamento.md)–[0022](../decisions/ADR-0022-provisionamento-ambientes.md), [0026](../decisions/ADR-0026-adiamento-fornecedor-infraestrutura.md), [0050](../decisions/ADR-0050-producao-no-railway.md) |

Índice completo e próximo número livre: [`decisions/README.md`](../decisions/README.md).
