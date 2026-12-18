# 8. Lacunas conhecidas

> **Estado a 2026-10-24** — `origin/main` em `c00b3e2`. Revisão item a item da edição de 2026-10-08
> contra o código e o `git log` (o acesso às issues do GitHub não estava disponível nesta revisão: o
> fecho de cada lacuna é dado pelo commit que a corrige, **não** pelo estado da issue — várias issues
> corrigidas podem continuar abertas). Itens marcados *não reverificado* foram mantidos da edição
> anterior sem nova confirmação no código.
>
> **Gravidade** — **A**: dados ou valores errados, efeito contabilístico/fiscal, ou segurança ·
> **M**: fluxo de negócio sem saída, ou bloqueio operacional · **B**: cosmético, incoerência,
> documentação.

## Resumo

Das ~70 lacunas abertas a 2026-10-08, **todas as de *last-mile*** (serviço sem ecrã) e de estado sem
escritor foram fechadas pelas ondas de 2026-10-08 a 2026-10-11 (PR #450 a #521) — ver
[Fechadas](#fechadas-desde-2026-10-08). O que resta divide-se em três grupos:

1. **Prontidão para produção** — o alvo (Railway, ADR-0050) está escrito mas não aplicado; alertas da
   aplicação, destino de telemetria e janela de PITR estão por decidir.
2. **Decisões contabilísticas/legais pendentes** — custo das vendas (ADR-0042), vendas POS antigas
   sem documento, mapeamento da DFC, residência dos dados.
3. **Seguimentos da auditoria pré-produção de 2026-10-22** (#659–#662) e dívida menor.

## Abertas

### A

| Lacuna | Onde | Origem |
|---|---|---|
| **Horas extra não descontam o almoço**: `horasExtras = max(0, (saída − entrada) − 8)`; `saidaAlmoco`/`retornoAlmoco` gravam-se mas não entram no cálculo — e as horas extra somam à folha. Um dia de 8 h com 1 h de almoço gera 1 h extra paga | `rh.service.ts` (registo de assiduidade) → `payroll.service.ts` (`_sum.horasExtras`) | achado do manual (2026-10-07), confirmado |
| **Custo das vendas não lançado**: a baixa de stock da venda não gera D 61 / C 32 — a DRE não mostra margem | venda/POS → contabilidade | ADR-0042 **Proposto** (sistema de inventário à espera de confirmação legal); [#332](https://github.com/fxavier/gespro-frontend/issues/332) |
| **Vendas POS anteriores ao ADR-0041 sem documento nem lançamento** — decisão fiscal/legal; o precedente do #612 não se aplica (aqui não há lançamento nenhum) | dados existentes | [#335](https://github.com/fxavier/gespro-frontend/issues/335) |
| **Inventário físico aceita `localizacaoEncontradaId` sem verificar o tenant** (referência para localização de outro tenant) | `inventario-fisico.service.ts` `registarContagem` | #659 (auditoria 2026-10-22) |
| **Produção não aprovisionada**: ADR-0050 Proposto; projecto Railway, PITR, segredos, domínios, storage e primeiro deploy por fazer | [Operação](06-operacao.md#antes-do-primeiro-cliente--humano) | ADR-0050 [HUMANO] 1–10 |
| **Sem alerta de aplicação em produção**: `/api/ready` a 503, login em baixo e cron falhado/não corrido não chegam a ninguém no Railway; monitor externo + heartbeats por escolher | `docs/runbooks/deploy-railway.md` §Alertas | #576 parcial; ADR-0050 D5 |
| **Janela de PITR do Railway (~4 semanas) abaixo dos 35 dias do ADR-0020 §2** e RTO de zona não prometido | Railway `erp-db`/`keycloak-db` | ADR-0050 D3 |
| **Residência dos dados na UE** sem parecer jurídico (Malabo art. 14 n.º 6; Lei 3/2017 art. 65 n.º 3) | — | ADR-0050 D1, junto com #55 |

### M

| Lacuna | Onde | Origem |
|---|---|---|
| **Facturas não passam a vencidas sozinhas**: `marcarVencida` só pelo botão «Marcar como vencida»; nenhum cron o faz (as contas a pagar derivam «vencida» na leitura, as facturas não) | `faturacao.service.ts`; `/api/cron/*` | achado do manual (2026-10-07), confirmado |
| Validação de `process.env` no arranque e tranca consultiva (`pg_try_advisory_lock`, 409) contra corridas sobrepostas do mesmo cron | `withCron`, arranque | #572 (resto) |
| Destino OTLP por escolher — sem ele, logs/métricas/traces de produção não saem do processo | `OTEL_EXPORTER_OTLP_*` em `preserve()` | ADR-0050 D4 |
| Webhook Stripe: contador de *dunning* fora da trava e *patch* desactualizado na retentativa (seguimento do #561) | `assinatura.service.ts` | #660 |
| Site de marketing ainda usa o **primeiro** `x-forwarded-for` no limitador (o ERP lê pela direita desde o #552) | `apps/site/src/lib/rate-limit.ts` | #661 |
| `docker compose --profile full` usa `minio/minio`/`minio/mc`, que saíram do Docker Hub (o CI já usa `pgsty/minio` por digest) | `docker-compose.yml` | #662 |
| Regularização das vendas de encomenda sem factura: script entregue, `--aplicar` por correr nos tenants | `apps/erp/scripts/regularizar-vendas-encomenda.ts` | #612 |
| Regularização das recepções parciais anteriores ao #567 (stock sem dívida): script entregue, `--aplicar` por correr nos tenants | `apps/erp/scripts/regularizar-recepcoes-sem-divida.ts` | #618 |
| DFC mostra «Mapeamento por validar» até ao parecer contabilístico [HUMANO] | `/contabilidade/dfc` | #153 |
| Conta de vendas por artigo/família (modelo PHC) | faturação | [#333](https://github.com/fxavier/gespro-frontend/issues/333) |
| Integração contabilística do POS em modo diferido, por configuração do tenant | POS | [#334](https://github.com/fxavier/gespro-frontend/issues/334) |
| Tenant `demo` recebe `PRORATA_NAO_SUPORTADO` nos períodos de 2026 com vendas a 0 % — impede apurar o IVA nas demonstrações (*não reverificado*) | seed `demo` | efeito do #208 |

### B

| Lacuna | Onde | Origem |
|---|---|---|
| Tecto do desconto (#617) só no servidor das linhas de documento: os formulários com schema local não o mostram; `desconto` sem tecto em agendamentos de serviço e em linhas de compra | `lib/validations/servicos.ts` (agendamento), `lib/validations/compras.ts` | #617 (parte) |
| Botão do PDF da factura com dois nomes: «Baixar PDF» em Vendas › Facturas, «Descarregar PDF» em Faturação e no recibo | `vendas/faturas/[id]/page.tsx` | achado do manual, confirmado |
| Anular venda POS sem caixa aberta mostra a mensagem de pagamento («Para pagar em numerário…») | `meio-pagamento.service.ts` (`SESSAO_CAIXA_NECESSARIA`) | revisão do PR #448, confirmado |
| `trancarLinha` não é exportado: `contabilidade.service.ts` tem as suas próprias cópias de `SELECT … FOR UPDATE` | `faturacao.service.ts:99` | confirmado |
| Terraform AWS «arquivado» pelo ADR-0050 §6 mas `infra/live/{dev,prod}` continua a compor a stack inteira (incl. `monitoring`) e corre no job `terraform` do CI | `infra/live/*` | contradição ADR ↔ código |
| O teste do índice de ADRs que o ADR-0023 §1 dá como mecanismo (`docs/decisions/__tests__/adr-index.test.ts`) não existe | `docs/decisions/` | confirmado (RUN `railway`) |
| Documentos vivos ainda a citar o alvo AWS: `docs/runbooks/agendador.md` (alertas) e `.claude/agents/w8-*` | — | RUN `railway` |
| Issues do balancete PHC (#279–#286) entregues pelo ADR-0040, por fechar | GitHub | *não reverificado* |
| E2E `20-balancete` sem caso positivo de «Saldo contra natureza» (o seed deixou de o ter) | `e2e/20-balancete*` | *não reverificado* |

## Fechadas desde 2026-10-08

Fecho pelo commit/PR que corrige; a linha da edição anterior foi retirada.

| Issue(s) | Lacuna | Fecho |
|---|---|---|
| #101, #265 | Formulários com id colado em vez de pesquisa | PR #464 |
| #102, #103 | `StatusBadge`: «Acesso Fechado» e estados sem etiqueta | PR #471 |
| #104 | KPIs sobre `take: 1/100` | PR #476 |
| #105, #106 | Filtros com valores fora do enum; `q` ignorado | PR #481 |
| #107 | Mensagens com jargão | PR #486, #506 |
| #114, #115 | Rotas inexistentes de compras/serviços; arquivar fornecedor irreversível | PR #474 |
| #116 | Valores do formulário de compras ignorados | PR #479 |
| #117, #118 | Inventário físico de activos; movimentação e amortização | PR #451, #455 |
| #120–#123 | Transferências vazias, dois «Concluir», ligações 404 | PR #483 |
| #124 | `inventario:admin` no OPERADOR | PR #485 |
| #125 | IVA do produto (placeholder 0.17) | PR #490 |
| #126 | Reposição com ids truncados | PR #492 |
| #128 | POS com um só meio de pagamento, 60 produtos, sem troco | PR #459 |
| #131 | Comissões sem transições na UI | PR #460 |
| #134, #135 | Histórico de clientes só pelo seed; comissões pelo id errado | PR #477 |
| #136 | Motivo da desactivação de cliente | PR #482 |
| #142, #143 | Etiquetas de classe no formulário de conta; FINANCEIRO não abria exercício | PR #473, #475 |
| #144, #145 | Mensagens de recusa; Centros de Custo e Contas Bancárias fora do menu | PR #478, #466 |
| #150 | `/caixa/fechamento` ignorava `?sessaoId=` | PR #496 |
| #154, #259 | Menus de cotações/pró-formas em qualquer estado | PR #472 |
| #158, #159 | Tabelas INSS/IRPS sem regras de vigência; recalcular payroll | PR #450, #454 |
| #160, #161 | Duplicados → «Erro interno»; formulário do colaborador incompleto | PR #487, #273 |
| #162, #163 | Benefícios: editar e suspender/terminar; upload na ficha do colaborador | PR #504, #498 |
| #164–#166 | Produção: ordens, BOM/roteiro, centros, qualidade | PR #461, #458, #452 |
| #167, #168 | Projectos: transições, tarefas, timesheets, marcos; configurações sem efeito | PR #453, `19e8f76` |
| #169, #173 | Tickets: agente, comentários; «Cancelar» em resolvidos, SLA, KPI | PR #456/#457, #515 |
| #170 | Rotas 404 em detalhes de tarefas, ordens, BOM, roteiros | rotas `[id]` existem (sem commit que cite a issue) |
| #171, #172, #174 | Transporte no menu; código de projecto duplicado; estados de viatura/motorista | PR #503, #508, #512 |
| #180, #202 | «Cancelar subscrição» fora de estado; papéis sem detalhe | PR #497 |
| #182, #183, #184, #185 | Pesquisa do cabeçalho; exportar relatório; notificações em Leitura; convite e palavra-passe provisória | PR #488, `bbe1140`, #495 |
| #187, #188, #189 | `traceId`, Zod e envelope no `withApi` | PR #493 |
| #192 | Runbook do agendador desalinhado | PR #499 |
| #193 | Download exigia permissão de escrita; `colaborador` sem download | PR #511 |
| #197 | Preflight de `/api/publico/planos` | PR #494 |
| #199, #200 | Mapa de declaração do IVA; data e cache do recibo | PR #513, #507 |
| #241 | Série de NC escolhida à mão na devolução/troca | PR #484 |
| #267 | Vários terminais POS com caixa própria | PR #462 |
| #298 | Conta órfã acima do grau máximo no balancete | PR #480 |
| #325, #326, #328 | Núcleos de liquidação de NC e de emissão; `TRANSICOES_VENDA` | PR #519, #520, #517 |
| #343, #345 | Selector do razão; `ComboboxRemoto` perdia o rótulo | PR #509, #500 |
| #373 | E2E 36 dependente do limite do `/registo` | PR #521 |
| #429 | Tenants sem `Assinatura` ignorados pelos crons | PR #516 |
| #430 | Tamanho máximo não imposto pela assinatura S3 | política POST (`38b4f42`), checksum SHA-256 (`aa67147`, #575), recusa sem checksum na AWS (`82b72f7`, #643) |
| #445 | Circuito de aprovação sem editar/desactivar; decisão de pedido terminal | PR #463 |
| #41 | Gestão de tenants por administrador de tenant | `040c826` — só por acção de plataforma, com `AuditoriaPlataforma` |
| #54 | Eventos de autenticação do Keycloak desligados | `6b05253`, `d452399` |
| #550 | Manutenção de activo aceitava activo e peças de outro tenant | `351d88a`, `7bcc97b` |
| #551 | `callbackUrl` do login aceitava destinos externos | `6f95bcd`, `1565b5a` |
| #552 | IP do primeiro `x-forwarded-for`; limitador em memória em produção | `27e68e9` |
| #554, #555, #557, #558, #559 | Corridas em transições (duplo clique) | trancas `FOR UPDATE` — `1dd2dee`, `6062119`, `4d5ace7` e anteriores |
| #561 | Webhook Stripe aplicava eventos fora de ordem | `e76a38b` |
| #574, #577 | Migrações no arranque de cada réplica; imagem nunca construída no CI | `5c8b28d`, `dca2f80`; job `image` |
| #575 | Continuidade abaixo do ADR-0020 (storage) | `aa67147` e módulo `storage` (Object Lock, réplica) |
| #613 | Folha de mês de referência futuro aceite | `cdb71a7` (`MES_REFERENCIA_FUTURO`) |
| #614 | CI de integração/E2E vermelho (MinIO, Keycloak) | PR #650, `272b3ae`, `8b8ee9e` |
| #617 (núcleo) | Desconto maior do que a linha | `a795140` |
| #622 | Documento a 0 % emitido em período com IVA apurado | `aa48f24` (`PERIODO_IVA_APURADO`) |
| #641–#644 | Terraform: CI, locks, buckets em dev, checksum | PR #645–#648 |
| #657 | Login recusado com `MissingCSRF` (credenciais certas) | `c831d67` — login por Server Action |
| #658 | E2E vermelhos por defeito de teste/dados | PR #669, #671 |
| — | Grupo «Compras & Procurement» invisível (achado do manual) | já fechado por #100/PR #394: o menu exige `compras:ver` (`lib/permissoes-rotas.ts`) |
| — | Integração no `main` com violação de FK na `audit-extension` | PR #668 |

## Como manter este capítulo

- Uma lacuna **nova** entra com gravidade, sítio no código e issue.
- Uma lacuna **fechada** sai da secção «Abertas» e entra em «Fechadas» com o commit ou PR que a
  corrige — e fecha-se a issue no mesmo PR.
- Revê-se a lista inteira a cada fecho de *wave* (ADR-0023 §4); se o estado das issues estiver
  acessível, cruza-se com ele.
