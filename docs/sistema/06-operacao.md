# 6. Operação

> **Estado a 2026-10-24** — `origin/main` em `c00b3e2`. Regenerado a cada fecho de *wave* (ADR-0023 §4).
>
> **Alvo de produção: Railway** ([ADR-0050](../decisions/ADR-0050-producao-no-railway.md), estado
> **Proposto** — aceitá-lo é um acto humano). O IaC está escrito e revisto; **o primeiro deploy ainda
> não foi feito** — os passos que exigem a conta estão marcados [HUMANO] no
> [runbook de deploy](../runbooks/deploy-railway.md). Até lá, o ambiente exercitado é a **pilha local
> de referência** (`docker compose --profile full`), que usa a mesma imagem.

## Produção no Railway

![Topologia de produção no Railway](../diagramas/10-deploy-railway.png)

Um projecto `gespro`, ambiente `production`, região **`europe-west4-drams3a`** (Amesterdão) — a única
europeia do Railway; a latência Maputo↔Amesterdão está **por medir** (ADR-0050 §1).

| Serviço | O que é | Exposto | Declarado em |
|---|---|---|---|
| `erp` | Imagem do `Dockerfile` da raiz, **2 réplicas**, pre-deploy de migrações, `healthcheck: /api/ready` (120 s) | `app.gespro.mz` | `.railway/railway.ts` |
| `erp-db` | Postgres gerido com PITR | rede privada | `.railway/railway.ts` |
| `keycloak` | `quay.io/keycloak/keycloak:26.7.0`, `start --optimized`, realm de produção (sem utilizadores de demonstração) | **nenhum** (consola só por túnel SSH, porta local 18080) | `infra/railway/servicos.ts` |
| `keycloak-db` | Postgres gerido próprio do Keycloak, com PITR | rede privada | `servicos.ts` |
| `keycloak-borda` | Caddy 2.11: só deixa passar `/realms/gespro/*` e `/resources/*` (ADR-0012 §4) | `auth.gespro.mz` | `servicos.ts` |
| `valkey` | `valkey/valkey:8.1.10-alpine`, sem persistência nem palavra-passe | rede privada | `servicos.ts` |
| `cron-<rota>` ×6 | `alpine` + `curl`; chama `/api/cron/<rota>` por `erp.railway.internal` e termina (`restartPolicyType: NEVER`) | — | `servicos.ts` (`ROTAS_CRON`) |

**Documentos fora do Railway.** Os Railway Buckets não têm versionamento, Object Lock nem ciclo de
vida; anexos e PDF fiscais vão para um **bucket S3 da AWS na UE** provisionado por
`infra/modules/storage` (ADR-0050 §2): Object Lock em GOVERNANCE com retenção por omissão de 10 anos,
réplica para segunda região, versionamento, POST assinado com `content-length-range` e SHA-256 do
ficheiro (#575, #640), `prevent_destroy` em prod (#644). A app chega lá por `STORAGE_DRIVER=s3`,
`S3_BUCKET`, `S3_REGION` e chave IAM dedicada (sem `BypassGovernanceRetention`) — ainda não há
federação OIDC Railway→AWS, o que fica como desvio ao ADR-0022 §3.

### IaC: `.railway/railway.ts`

O Config as Code (`railway.json`) está descontinuado pelo Railway (serviços novos não o podem adoptar;
deixa de ser lido a 2026-12-01). O IaC é **um** ficheiro TypeScript com o SDK `railway`
(`defineRailway`), que compõe `servicosDeApoio()` e `agendador()` de `infra/railway/servicos.ts`:

```bash
railway config plan      # rever — o que o ficheiro omitir é APAGADO no apply
railway config apply
```

- **Zero segredos no ficheiro.** Segredos são variáveis partilhadas (`ctx.shared.X` →
  `${{shared.X}}`) ou `preserve()` (valor posto à mão, selado). Os dois são [HUMANO] e vêm antes do
  primeiro `apply`.
- O `erp` só faz deploy de commits cujos checks do GitHub passaram (`checkSuites: true`) e só quando
  mudam `apps/erp/**`, `packages/**`, `Dockerfile`, lockfile ou workspace (`watchPatterns`).
- Fica na consola (e no runbook): criar o projecto, activar PITR, valores dos segredos, domínios,
  webhooks e monitores.

### Imagem

`Dockerfile` multi-stage na raiz, `output: 'standalone'`, utilizador `nextjs` (não-root), porta 3000,
`HEALTHCHECK` em `/api/health`, `HOSTNAME="::"` (dual-stack: a rede privada do Railway é IPv6-first). **Node 22 LTS fixado por digest** (`ARG NODE_IMAGE=node:22.23.4-alpine@sha256:…`,
#577). O job `image` do CI constrói a imagem, confirma que o Node da imagem é o `NODE_VERSION` do CI e
faz um smoke contra Postgres; o Railway reconstrói a partir do mesmo `Dockerfile` só depois de os checks
passarem. `APP_VERSION` = `RAILWAY_GIT_COMMIT_SHA` (visível em `/api/health`).

### Migrações: pre-deploy, nunca no arranque (#574)

`apps/erp/docker-entrypoint.sh`:

| Invocação | Efeito |
|---|---|
| `docker-entrypoint.sh migrar` | `prisma migrate deploy` e termina — é o **`preDeploy`** do `erp` (`preDeployTimeoutSeconds: 900`, dimensionado pelo *backfill* de `20260919014129_exercicio_e_periodo_contabilistico`) |
| sem argumentos | arranca o servidor; só migra se `MIGRAR_NO_ARRANQUE=1` |

O pre-deploy corre **uma vez** por deploy, na rede privada, antes de a versão nova receber tráfego; se
falhar, o deploy falha e a versão anterior continua. Na pilha local **só o `erp-1` migra**
(`MIGRAR_NO_ARRANQUE=1`); o `erp-2` espera que o `erp-1` esteja saudável. O «instantâneo antes da
migração» (ADR-0020 §2) é o instante anterior ao pre-deploy, registado no log — recupera-se por PITR.
Migrações destrutivas em duas fases (ADR-0022 §6); `migrate dev` nunca.

### Activação e drenagem

`healthcheck: /api/ready` com 120 s: uma versão que não chega à base **nunca recebe tráfego**.
`restartPolicyType: ON_FAILURE` (10 tentativas), `drainingSeconds: 30`. `TRUSTED_PROXY_HOPS=1` (a borda
do Railway, #552). O `healthcheckPath` só decide a activação — **não é sonda contínua** (ver Alertas).

## Ambiente local de referência

```bash
docker compose --profile full up -d --build   # segredos por .env na raiz (ver .env.example)
```

| Serviço | Imagem | Endereço | Papel |
|---|---|---|---|
| `proxy` | `caddy:2.11.4-alpine` | http://localhost:8080 | Balanceia `erp-1`/`erp-2`; cabeçalho `X-Gespro-Instancia` |
| `erp-1`, `erp-2` | `gespro-erp:local` (Dockerfile de produção) | via proxy | Só o `erp-1` migra (`MIGRAR_NO_ARRANQUE=1`) |
| `db` + `db-init` | `postgres:17-alpine` | :5432 | Bases `gespro` e `keycloak`; `archive_mode=on` (WAL arquivado) |
| `keycloak` | `quay.io/keycloak/keycloak:26.7.0` | http://localhost:8081 | Realm `gespro` de `infra/keycloak/` |
| `valkey` | `valkey/valkey:8-alpine` | — | Rate-limit partilhado |
| `minio` + `minio-init` | `cgr.dev/chainguard/minio` (os dois, fixada por digest, #662) | consola :9001 | Documentos (API S3) |
| `otel-lgtm` | `grafana/otel-lgtm:0.31.0` | Grafana :3002, OTLP 4317/4318 | Logs, métricas, traces, alertas |
| `mailpit` | `axllent/mailpit:v1.30.7` | http://localhost:8025 | SMTP de teste |
| `cron` | `alpine:3.22` | — | Chama `/api/cron/*` com `CRON_SECRET` (`infra/local/cron/crontab`) |
| `webhook-receptor` | `mendhak/http-https-echo:41` | — | Alvo dos webhooks de alerta |

Sem `--profile full` sobem só `db`, `db-init` e `keycloak` (desenvolvimento com `pnpm dev`).

## Configuração

Regra (ADR-0022 §4): **ambientes divergem por variáveis, nunca por código**. Inventário completo por
serviço no [runbook de deploy §Variáveis](../runbooks/deploy-railway.md#variáveis-por-serviço); as do
`erp` em produção:

| Grupo | Variáveis |
|---|---|
| Base | `DATABASE_URL`, `DIRECT_URL` (referências ao `erp-db`) |
| Sessão e URLs | `AUTH_SECRET`, `NEXTAUTH_URL`, `APP_URL`, `SITE_URL`, `ALLOWED_ORIGINS`, `AUTH_SESSION_MAX_AGE=900`, `KEYCLOAK_SSO_MAX_SECONDS=43200` |
| Keycloak | `KEYCLOAK_ISSUER` (público), `KEYCLOAK_ISSUER_INTERNO` (rede privada), `KEYCLOAK_CLIENT_SECRET` (partilhada) |
| Segurança | `TRUSTED_PROXY_HOPS=1`, `RATE_LIMIT_DRIVER=valkey` + `VALKEY_URL` (**obrigatórios**: sem eles o processo responde 500 a tudo, #552), `METRICS_SECRET`, `CRON_SECRET`, `EMAIL_VERIFY_SECRET`. `CSP_ENFORCE=true` (CSP estrita em vez de *report-only*; declarado no IaC e na pilha local desde o #739 — violações em `/api/csp-report`, log `csp.violacao`, métrica `csp_violacoes_total`) |
| Anti-abuso | `CAPTCHA_PROVIDER=turnstile`, `CAPTCHA_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (**build-time**: mudá-la exige rebuild) |
| E-mail | `EMAIL_PROVIDER=smtp`, `SMTP_*` (partilhadas com o Keycloak; STARTTLS 587) |
| Documentos | `STORAGE_DRIVER=s3`, `S3_BUCKET`, `S3_PESSOAL_BUCKET` (ADR-0054), `S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` |
| Faturação | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (Price IDs na tabela `Plano` ou `STRIPE_PRICE_<CODIGO>_<CICLO>`, ADR-0049). Com chave live (`sk_live_`/`rk_live_`) a cobrança só abre com `COBRANCA_AUTORIZADA=true` — acto humano, depois de o ADR-0021 passar a Aceite (#704); sem ela, `COBRANCA_NAO_AUTORIZADA` (503) |
| Telemetria | `OTEL_SERVICE_NAME=gespro-erp`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS` (sem endpoint, o SDK OTLP não arranca — destino por decidir, D4). Opcionais: `OTEL_BLRP_*` afinam o lote de logs (#904, omissões do SDK) |

A validação de `process.env` no arranque (falhar cedo com a lista do que falta) continua por fazer (#572).

## Agendador

Contrato inalterado entre ambientes ([runbook](../runbooks/agendador.md)): `GET` + `Bearer
<CRON_SECRET>`, horário UTC. Fonte única dos horários: `infra/local/cron/crontab`, espelhada em
`ROTAS_CRON`; `infra/railway/cron/verificar-horarios.sh` impede que divirjam.

| Hora (UTC) | Rota | Efeito |
|---|---|---|
| 02:00 | `abrir-exercicio` | Exercício + 13 períodos + séries, no dia configurado em `ConfiguracaoFiscal` |
| 03:00 | `expirar-trials` | Trial → Leitura; aviso a 7 dias; Leitura → Fechada |
| 03:10 | `expirar-registos-nao-verificados` | Expurgo de registos sem e-mail confirmado (> 7 dias) |
| 03:15 | `reconciliar-identidades` | Keycloak ↔ `User`: reporta, não repara |
| 03:30 | `transporte-alertas` | Estado dos documentos de frota e notificações |
| a cada 15 min | `despachar-notificacoes` | Reenvio dos e-mails de notificação por entregar (#758) |

Local: um contentor `cron` com `crond`. Railway: **seis serviços** `cron-<rota>` (um horário por
serviço); o `chamar.sh` faz o pedido e, **só com 2xx**, bate em `CRON_HEARTBEAT_URL`. Limites: o
horário pode variar alguns minutos; sem tranca para corridas sobrepostas (#572).

## Observabilidade

- **Logs** JSON (pino) com `requestId`, `tenantId`, `userId`, rota, estado e duração; PII e segredos
  redigidos. `x-request-id` em todas as respostas do `withApi`; um 5xx leva o mesmo valor em
  `error.traceId`. Cada registo, **já redigido**, sai por dois caminhos (#693, ADR-0019 §1): o stdout
  (que a plataforma recolhe e onde contam os filtros de métrica) e a API de logs do OpenTelemetry,
  exportada por OTLP para o Loki com o `trace_id`/`span_id` do pedido — o Grafana salta do log ao trace.
  Sem `OTEL_EXPORTER_OTLP_ENDPOINT` a API é no-op e só fica o stdout. A exportação é **em lote**
  (`BatchLogRecordProcessor`, #904): um pedido OTLP por lote — até 512 linhas ou 1 s, afinável pelas
  variáveis padrão `OTEL_BLRP_MAX_EXPORT_BATCH_SIZE`, `OTEL_BLRP_SCHEDULE_DELAY`, `OTEL_BLRP_MAX_QUEUE_SIZE`
  (2048; acima disso as linhas novas perdem-se no OTLP, não no stdout) e `OTEL_BLRP_EXPORT_TIMEOUT`. No
  SIGTERM o lote pendente é despejado antes de o processo sair: o `process.exit(143)` do Next espera pelo
  `sdk.shutdown()`, com tecto de 5 s (`server/observability/otel-lote.ts`).
- **Métricas** RED por rota e tenant, sondas de Keycloak e Valkey e sinais de negócio em `/api/metrics`
  ([API §3.6](05-api.md#36-sondas)); **traces** OTLP com instrumentação Prisma. A imagem standalone
  liga o NodeSDK no arranque (linha `[instrumentation] OpenTelemetry activo` no log, #692); o job
  «Docker image (build + smoke)» do CI prova-o contra um `otel-lgtm` real — span de `/api/ready` no
  Tempo e linha do logger no Loki.
- **Local**: `otel-lgtm` raspa `/api/metrics` (`infra/local/observabilidade/prometheus.yaml`), com
  painéis provisionados (`dashboards/01-visao-geral`, `02-latencia-por-rota`, `03-erros-por-tenant`,
  `04-sinais-negocio`) e alertas em `alerts/rules.yaml` + `alertmanager.yaml` → `webhook-receptor`.
- **Produção**: destino OTLP **por escolher** (D4; o ADR-0019 §1 nomeia Grafana Cloud como candidato).

SLOs ([ADR-0019](../decisions/ADR-0019-telemetria-slo.md)):

| Serviço | Objectivo | Janela |
|---|---|---|
| Disponibilidade do ERP | 99,5 % | 30 dias |
| Disponibilidade do login | 99,5 % | 30 dias |
| Latência de leitura p95 | < 800 ms | 7 dias |
| Latência de mutação p95 | < 1 200 ms | 7 dias |
| Erros 5xx | < 0,1 % | 7 dias |
| Webhook Stripe processado | 99,9 % em 5 min | 30 dias |

### Alertas (#576)

O Railway vê a plataforma, não a aplicação ([runbook de deploy §Alertas](../runbooks/deploy-railway.md#alertas-576)):

| Falha | Quem vê | Estado |
|---|---|---|
| Deploy `Failed`, serviço `Crashed` | Webhook de projecto do Railway → canal de serviço | [HUMANO] configurar |
| CPU, RAM, disco, volume das bases | Monitores do Railway (plano Pro) | [HUMANO] configurar |
| `/api/ready` a 503 (base inacessível, contentor vivo) | **Nada no Railway** → monitor externo HTTP de 1 em 1 min, 5 falhas (≤ 6 min; critério ≤ 10 min) | proposta; serviço por escolher (D5) |
| Login em baixo (borda ou Keycloak) | Monitor externo em `/realms/gespro/.well-known/openid-configuration` | idem |
| Cron falhou ou não correu | Heartbeat por rota (24 h, tolerância 1 h) via `CRON_HEARTBEAT_URL` | idem |

O módulo `infra/modules/monitoring` (CloudWatch + SNS + health check Route 53 de `/api/ready`; alarmes
`PAGINA-*`/`AVISO-*`, [runbook](../runbooks/alertas-producao.md)) cumpre o #576 **para o alvo AWS**, que
o ADR-0050 arquivou: está testado com `terraform test`, nunca aplicado, e não cobre o Railway.

## Continuidade

Objectivos ([ADR-0020](../decisions/ADR-0020-continuidade-recuperacao.md)): **RPO 5 min, RTO 4 h**,
base do ERP e do Keycloak tratadas como um sistema.

| | Local | Railway |
|---|---|---|
| Base | WAL arquivado (`archive_timeout=60`) + `infra/local/scripts/backup-base.sh` | **PITR** gerido (pgBackRest) em `erp-db` e `keycloak-db`; restauro cria serviço novo; um restauro coerente leva as **duas** ao mesmo instante |
| Retenção | sem limite (vigiar o volume de WAL — CLAUDE.md) | ~4 semanas no plano Pro, **abaixo dos 35 dias** do ADR-0020 §2 — D3, a confirmar |
| Documentos | MinIO | S3 com versionamento, Object Lock e réplica |
| Ensaio | `infra/local/scripts/ensaio-restauro.sh`, trimestral | [HUMANO] antes de haver clientes; registo em [ensaio-restauro](../runbooks/ensaio-restauro.md) |

Desvios declarados no ADR-0050: sem RTO de 30 min por falha de zona; uma região só («região inteira
em baixo — não coberto»).

## Runbooks

| Runbook | Para quê |
|---|---|
| [deploy-railway](../runbooks/deploy-railway.md) | Topologia, primeiro deploy por ordem, variáveis por serviço, Keycloak, PITR, alertas, verificação, limitações |
| [agendador](../runbooks/agendador.md) | Contrato das rotas `/api/cron/*`, horários, como testar e o que fazer se falharem |
| [alerta-erp-indisponivel](../runbooks/alerta-erp-indisponivel.md) | ERP não responde |
| [alerta-db-inacessivel](../runbooks/alerta-db-inacessivel.md) | `/api/ready` a 503 / base inacessível |
| [alerta-keycloak-indisponivel](../runbooks/alerta-keycloak-indisponivel.md) | Ninguém consegue entrar |
| [alerta-taxa-erro-elevada](../runbooks/alerta-taxa-erro-elevada.md) | Taxa de 5xx acima do SLO |
| [alertas-producao](../runbooks/alertas-producao.md) | Alarmes CloudWatch + SNS do alvo AWS (arquivado; nunca exercido) |
| [restauro-bd](../runbooks/restauro-bd.md) | Restaurar a base do ERP (local e PITR) |
| [restauro-keycloak](../runbooks/restauro-keycloak.md) | Restaurar a identidade |
| [identidade-orfa-registo](../runbooks/identidade-orfa-registo.md) | Registo falhado deixou identidade no Keycloak e o e-mail ficou bloqueado (#581) |
| [purga-dados-pessoais](../runbooks/purga-dados-pessoais.md) | Pedido de eliminação do titular: o que a aplicação apaga, o que fica retido, purga sob Object Lock |
| [eliminacao-tenant](../runbooks/eliminacao-tenant.md) | Pedido do cliente para eliminar a empresa inteira: pré-condições, simulação, `scripts/eliminar-tenant.ts`, ficheiros, o que fica retido |
| [ensaio-restauro](../runbooks/ensaio-restauro.md) | Registo dos ensaios cronometrados |

## Infraestrutura como código

| Pasta | Conteúdo | Estado |
|---|---|---|
| `.railway/railway.ts` + `infra/railway/` | Projecto Railway: `servicos.ts`, imagens de `keycloak` (realm de produção por `realm-producao.jq`), `keycloak-borda` (`Caddyfile`), `cron` (`chamar.sh`, `verificar-horarios.sh`) | **Activo**; nunca aplicado |
| `infra/modules/storage` | Bucket de documentos (Object Lock, réplica, CORS, IAM mínima) | **Activo** (ADR-0050 §2); `terraform test` no CI |
| `infra/modules/{network,rds,app,secrets,monitoring}`, `infra/live/{dev,prod}` | Stack AWS completa (VPC, RDS com PITR 35 dias, App Runner, Secrets Manager, CloudWatch) | Arquivado pelo ADR-0050 §6, **mas ainda no caminho** e testado no CI (ver [Lacunas](08-lacunas-conhecidas.md)) |
| `infra/bootstrap` | Bucket de estado e tranca | Para o stack de storage |
| `infra/keycloak` | Realm de desenvolvimento, tema `gespro`, script de importação | Activo |
| `infra/local` | Pilha de referência (cron, MinIO, observabilidade, Postgres, proxy, scripts de cópia/restauro) | Activo |

Providers: `aws ~> 5.80` nos módulos; os stacks commitam `.terraform.lock.hcl` multi-plataforma
(`linux_amd64`, `darwin_*`; #642), os módulos ignoram-no ([`infra/README.md`](../../infra/README.md)).

## CI

`.github/workflows/ci.yml` (push e PR):

| Job | O que garante |
|---|---|
| `lint-type` | `prisma validate`, `tsc`, ESLint |
| `gates` | `pnpm gates` — os cinco gates de arquitectura ([Desenvolvimento](07-desenvolvimento.md#verificação)) |
| `sca` | `pnpm audit --prod --audit-level=high` (#761; correcções por override limitado à major em `pnpm-workspace.yaml`, excepções só por GHSA em `auditConfig.ignoreGhsas`) |
| `test` | Migrações + seed + Vitest com cobertura |
| `integration` | Testcontainers contra Postgres real (status check obrigatório; MinIO por `cgr.dev/chainguard/minio` fixado por digest — a mesma referência do compose, #614/#662) |
| `e2e` | Playwright contra o **standalone do `next build`** (`apps/erp/scripts/ci-standalone.sh`), com Postgres + Keycloak do `docker compose` (#763). Três corridas: smoke `e2e/*.smoke.ts` (retries 0: cabeçalhos do proxy em produção, `/novo` por navegação client-side, POS e emissão de factura), a suite inteira, e o `07-sessao` com o servidor rearrancado com `AUTH_SESSION_MAX_AGE=8`. Instáveis (passaram só à 2.ª tentativa) no resumo do job, sem bloquear |
| `a11y` | Playwright + axe do ERP, contra o mesmo standalone (#763); o do site corre no job `site` |
| `site` | Build e testes de `apps/site` |
| `build` | `next build` (standalone) |
| `image` | `docker build` da raiz, Node da imagem = `NODE_VERSION`, smoke: sem `MIGRAR_NO_ARRANQUE` o arranque **não** migra (#574, #577) |
| `terraform` | Só quando `infra/**` ou `ci.yml` mudam: `terraform fmt -check -recursive infra` e `terraform test` dos módulos e de `live/prod`, com cache de plugins (#641) |

`perf.yml` (PR) corre os cenários k6 ([`perf/README.md`](../../perf/README.md)) com
`RATE_LIMIT_MEMORIA_EM_PRODUCAO=1`.

## Antes do primeiro cliente — [HUMANO]

Do ADR-0050 e do runbook, por esta ordem:

1. Aceitar o ADR-0050; criar o projecto Railway (Pro) e as variáveis partilhadas.
2. `railway config plan` / `apply`; `preserve()` por serviço; PITR nas duas bases e confirmar a janela (D3).
3. `terraform apply` do storage (região UE + réplica) e chave IAM da app.
4. Domínios `app.` e `auth.`; primeiro deploy pela ordem das dependências; smoke autenticado; medir latência.
5. Keycloak: apagar o administrador temporário do `master`; provar que `/admin` não responde pela borda; provar que um `X-Forwarded-For` forjado não chega aos eventos de login.
6. Webhook de projecto, monitores, monitor externo + 5 heartbeats (D5); ensaio sintético do alerta (≤ 10 min).
7. Ensaio de restauro cronometrado das duas bases para o mesmo instante.
8. Parecer jurídico sobre residência dos dados na UE (D1, com o #55); fiscalidade da subscrição (ADR-0021); `Price` USD no Stripe e smoke em test-mode.
9. Correr `apps/erp/scripts/regularizar-vendas-encomenda.ts --aplicar` nos tenants (#612). Desde o #731, uma venda cuja data é anterior à da última factura (ou factura-recibo) da série desse ano sai `BLOQUEADA` com `DATA_ANTERIOR_AO_ULTIMO_DOCUMENTO_DA_SERIE` — correr antes de emitir documentos novos nesse ano, ou decidir essas vendas à mão.
10. Correr `apps/erp/scripts/regularizar-recepcoes-sem-divida.ts` nos tenants (#618), de `apps/erp/`: `npx tsx -C react-server scripts/regularizar-recepcoes-sem-divida.ts` (dry-run, omissão; `--tenant <slug>` para um só) e depois `--aplicar`. Cria a conta a pagar e o lançamento D 211 / D 44311 / C 421 de cada recepção parcial anterior ao #567 que meteu stock sem dívida, na data da recepção e pelo telescópio do pedido. Fica no relatório, sem escrita: período fechado (`PERIODO_FECHADO`), IVA apurado (`PERIODO_IVA_APURADO`) e pedido com conta a pagar sem recepção fora do regime antigo completo (`PEDIDO_COM_CONTA_PAGAR_SEM_RECEPCAO`, decisão manual). Idempotente; sai com código 2 se houver bloqueadas.
11. Correr `apps/erp/scripts/regularizar-vendas-pos.ts` nos tenants (#335, #753), de `apps/erp/`: `npx tsx -C react-server scripts/regularizar-vendas-pos.ts` (dry-run, omissão; `--tenant <slug>` para um só) e depois `--aplicar`. Cada venda POS `CONCLUIDA`/`FATURADA` sem documento (anteriores ao ADR-0041) ganha a Factura-Recibo (ou Factura, se tem parte a crédito; sem cliente, ao Consumidor Final) e o lançamento D meio de pagamento / C 711 / C 44331, ambos com a data da venda; caixa e stock não se tocam. Fica no relatório, sem escrita e sem re-datar: período fechado (`PERIODO_FECHADO`), IVA apurado (`PERIODO_IVA_APURADO`), venda anterior ao último documento da série desse ano (`DATA_ANTERIOR_AO_ULTIMO_DOCUMENTO_DA_SERIE`, #731 — por isso correr **antes** de emitir documentos novos nesse ano), e para decisão manual `VENDA_JA_COM_DOCUMENTO`, `VENDA_COM_DEVOLUCAO`, `VENDA_COM_LANCAMENTO`. As bloqueadas são as excepções aceites da #753: guardar o relatório. Idempotente; sai com código 2 se houver bloqueadas. Os tenants `perf-*` (dados sintéticos, ADR-0018) não se regularizam — usar `--tenant`.
