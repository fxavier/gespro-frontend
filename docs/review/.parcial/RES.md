## Resiliência

### [RES-01] A imagem standalone não corre o hook de instrumentação: além do OTel (#692), perdem-se a guarda de arranque do #552 e as sondas
- **Categoria:** Resiliência
- **Severidade:** Alta
- **Confiança:** Média. O build local inspeccionado é de 23/09; o defeito coincide com o diagnóstico da #692.
- **Esforço estimado:** M
- **Evidência:**
  - Num build local, `apps/erp/.next/server/instrumentation.js` existe. Em `apps/erp/.next/standalone/apps/erp/.next/server/` não existe, e falta também `.next/standalone/node_modules/@opentelemetry`. É o mesmo build: `BUILD_ID` coincide.
  - `apps/erp/instrumentation-node.ts:17-18` corre `verificarDriverRateLimit()`, a guarda do #552. `:22-24` arranca `startProbes()`.
  - O smoke da imagem passa `-e RATE_LIMIT_MEMORIA_EM_PRODUCAO=1` (`.github/workflows/ci.yml:628`), por isso nunca prova que a guarda corre na imagem.
- **Problema:** sem `instrumentation.js` no standalone, o `register()` não corre de todo. A guarda que devia recusar produção sem Valkey não actua, e os gauges `keycloak_available`/`valkey_available` nunca são actualizados.
- **Impacto:** se `RATE_LIMIT_DRIVER` desaparecer da configuração, cada réplica passa a contar sozinha e o limite efectivo multiplica-se pelo número de réplicas. Os gauges de dependências em `/api/metrics` ficam vazios.
- **Recomendação:** corrigir na raiz da #692 (rastreio do standalone e inclusão do hook). No job `image` do CI: arrancar sem `RATE_LIMIT_*` e afirmar 500 em `/api/health`; e afirmar a linha `[instrumentation]` no log.
- **Critérios de aceitação:**
  - [ ] `docker run` da imagem sem `RATE_LIMIT_DRIVER` responde 500 em `/api/health`.
  - [ ] Com o Valkey configurado, `/api/metrics` expõe `valkey_available 1` ao fim de 30 s.
  - [ ] O job `image` do CI cobre os dois casos.
- **Referências:** #692, #552, ADR-0014, ADR-0019
- **Labels:** `resiliencia`, `observabilidade`, `ci`, `bug`, `p1`

### [RES-02] Em produção não há alertas nem SLOs: métricas não recolhidas, regras só locais, monitor externo por montar
- **Categoria:** Resiliência
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - As regras e o alertmanager existem só em `infra/local/observabilidade/alerts/{rules,alertmanager}.yaml`.
  - `.railway/railway.ts:128-132`: o OTLP está em `preserve()` «até haver destino».
  - `docs/runbooks/deploy-railway.md:318-320`: BD, login e cron sem cobertura no Railway. `:330-342`: os monitores são todos [HUMANO]. `:359`: o alerta sintético está «(pendente)».
  - `.railway/railway.ts:68-71`: a sonda só actua no deploy.
- **Problema:** em produção não se detectam taxa de 5xx, latência p95 nem `/api/ready` a 503. Um processo vivo mas pendurado nunca é reiniciado.
- **Impacto:** uma falha da BD, do Keycloak ou de um cron só é notada quando um cliente reclama. O SLO de 99,5 % (ADR-0019) não é medido.
- **Recomendação:** antes de abrir a clientes, montar um monitor externo (`/api/ready`, `.well-known` e heartbeats dos 5 crons) e o webhook `Failed`/`Crashed`. Escolher um destino OTLP gerido e portar as regras de 5xx e p95.
- **Critérios de aceitação:**
  - [ ] O ensaio sintético de `deploy-railway.md:359` está registado, com T1−T0 ≤ 10 min.
  - [ ] Existe um alerta de 5xx > 1 % em 5 min, provado por disparo.
  - [ ] Os 5 heartbeats têm `CRON_HEARTBEAT_URL`.
- **Referências:** ADR-0019, ADR-0050 §D4/D5, #576, #693
- **Labels:** `resiliencia`, `observabilidade`, `humano`, `p1`

### [RES-03] Recuperação de dados não garantida: PITR manual, restauro nunca ensaiado, nenhuma cópia fora do Railway, e um `apply` pode apagar bases
- **Categoria:** Resiliência
- **Severidade:** Alta. Passa a Crítica no dia em que houver dados de clientes.
- **Confiança:** Média. A semântica de apagamento do `apply` vem da documentação interna e não foi verificada no Railway.
- **Esforço estimado:** M
- **Evidência:**
  - `.railway/railway.ts:8-9`: «o que ele omitir é APAGADO no `apply`». `:39-41`: o PITR «liga-se à mão».
  - `docs/runbooks/deploy-railway.md:106` (o passo 6 é [HUMANO]); `:282` (a troca para a base restaurada faz-se por `apply`); `:298` (ensaio PITR «(pendente)»).
  - `docs/runbooks/ensaio-restauro.md:69` diz «pendente, sem produção».
  - ADR-0050 §D3: a janela de PITR, o RPO de 5 min e os 35 dias estão por confirmar.
  - ADR-0020 deixou a exportação lógica para S3 «como evolução».
  - `infra/README.md:12`: o bucket de documentos nunca foi aplicado.
- **Problema:** a única cópia da BD está no mesmo fornecedor e no mesmo projecto, depende de um clique manual e nunca foi restaurada. A troca para a base restaurada é feita por um `apply` que apaga o que não estiver declarado.
- **Impacto:** perda de dados fiscais possível por erro de operação ou incidente do fornecedor. O RPO e o RTO não estão medidos.
- **Recomendação:**
  - Confirmar D3 e activar o PITR nas duas bases.
  - Acrescentar um `pg_dump` lógico diário, cifrado, para o bucket S3 com Object Lock, com um restauro provado.
  - Exigir que o `railway config plan` seja revisto em PR, com recusa automática se o plano apagar um `postgres()`.
  - Fazer o ensaio PITR antes do primeiro cliente.
- **Critérios de aceitação:**
  - [ ] O ensaio PITR tem RPO e RTO medidos.
  - [ ] Existe um dump diário fora do Railway, com restauro provado.
  - [ ] Um script bloqueia um plano que apague `erp-db` ou `keycloak-db`.
- **Referências:** ADR-0020, ADR-0050 §5/§6, `docs/runbooks/restauro-bd.md`
- **Labels:** `resiliencia`, `dados`, `backup`, `humano`, `p1`

### [RES-04] Chamadas a Keycloak, SMTP e S3 sem timeout: uma dependência lenta pendura pedidos
- **Categoria:** Resiliência
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - Os `fetch` sem `signal` estão em:
    - `apps/erp/src/server/auth/keycloak.ts:119`, `:144` (refresh), `:191`, `:219`;
    - `apps/erp/src/server/auth/direct-grant.ts:155` (login);
    - `apps/erp/src/server/auth/reconciliacao.ts:73,87`.
  - O refresh corre no callback JWT (`apps/erp/src/lib/auth.ts:383`).
  - `apps/erp/src/server/email/smtp.ts:44-49`: o nodemailer não tem `connectionTimeout`/`socketTimeout`.
  - `apps/erp/src/lib/storage/objeto/s3.ts:37-41`: o `S3Client` não tem timeouts no `requestHandler`.
  - Contraste: `captcha.ts:57`, `plausible.ts:232` e `probes.ts` já usam `AbortSignal.timeout`.
- **Problema:** o desenho «Keycloak indisponível → mantém a sessão» só funciona se o erro for rápido. Com um Keycloak lento, cada pedido que precisa de renovar a sessão fica preso até ao timeout do undici (300 s). O mesmo acontece ao login.
- **Impacto:** pedidos acumulam e as réplicas saturam. Uma dependência periférica provoca 500 em cascata.
- **Recomendação:** um helper `fetchComTecto(url, init, ms)` (3 s para OIDC, 5 s para a Admin API), em que um abort conta como `indisponivel`. No nodemailer: `connectionTimeout`/`greetingTimeout` 10 s e `socketTimeout` 30 s. No S3: `NodeHttpHandler({ connectionTimeout, requestTimeout })`.
- **Critérios de aceitação:**
  - [ ] Teste: com um `fetch` que nunca resolve, `renovarTokens` devolve `indisponivel` em ≤ 3 s.
  - [ ] `git grep "fetch(" -- src/server/auth` só encontra chamadas com `signal`.
  - [ ] As opções de SMTP e S3 têm timeouts explícitos.
- **Referências:** ADR-0010, ADR-0014 §4
- **Labels:** `resiliencia`, `integracoes`, `p2`

### [RES-05] Postgres sem tectos de tempo: pool sem `connectionTimeoutMillis`, sem `statement_timeout`, migrações sem `lock_timeout`
- **Categoria:** Resiliência
- **Severidade:** Média
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/server/db/client.ts:7`: `new PrismaPg({ connectionString })`, sem `max` nem `connectionTimeoutMillis`.
  - `git grep -i "lock_timeout\|statement_timeout"` em `apps/erp/prisma`, `apps/erp/src` e `infra` não encontra nada.
  - `.railway/railway.ts:76`: `preDeployTimeoutSeconds: 900`.
  - `apps/erp/src/app/api/ready/route.ts:19`: `SELECT 1` sem tecto.
- **Problema:** com o pool esgotado ou a BD lenta, os pedidos (incluindo `/api/ready`) esperam indefinidamente. Um `ALTER TABLE` à espera de lock bloqueia a tabela durante até 15 min, enquanto a versão anterior continua a servir.
- **Impacto:** indisponibilidade durante deploys com DDL; falhas difíceis de diagnosticar.
- **Recomendação:**
  - `PrismaPg({ connectionString, max, connectionTimeoutMillis: 5000 })`, dimensionado por réplica.
  - `statement_timeout` de 30 s no URL da app.
  - `SET lock_timeout = '5s'` nas migrações com DDL, imposto por gate.
  - `/api/ready` com tecto de 2 s.
- **Critérios de aceitação:**
  - [ ] Com a BD parada, `/api/ready` devolve 503 em ≤ 3 s.
  - [ ] Um gate recusa uma migração com `ALTER TABLE` sem `lock_timeout`.
  - [ ] O dimensionamento do pool está documentado.
- **Referências:** ADR-0050 §5, #574
- **Labels:** `resiliencia`, `base-de-dados`, `p2`

### [RES-06] Omissões silenciosas em produção: `EMAIL_PROVIDER` cai em `noop` e `STORAGE_DRIVER` em `local`, sem validação de ambiente no arranque
- **Categoria:** Resiliência
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/server/email/index.ts:12`: `EMAIL_PROVIDER ?? 'noop'`, e `notificacao.service.ts:174-177` marca a notificação `ENVIADO` mesmo no `noop`.
  - `apps/erp/src/lib/storage/objeto/index.ts:19`: `STORAGE_DRIVER ?? 'local'`, isto é, o disco efémero e não partilhado do contentor.
  - Não há schema de ambiente. O padrão certo já existe em `captcha.ts:33-36`, que recusa `none` em produção.
- **Problema:** hoje o `.railway/railway.ts:115,123` está correcto, mas se uma variável desaparecer não há erro nenhum.
- **Impacto:** documentos carregados perdem-se no redeploy ou ficam numa só réplica. E-mails de verificação e de subscrição ficam marcados como enviados sem nunca terem saído.
- **Recomendação:** um schema Zod de ambiente, validado no arranque e no `migrar` quando `NODE_ENV=production`. Deve exigir `EMAIL_PROVIDER=smtp`, `STORAGE_DRIVER=s3`, `S3_*`, `AUTH_SECRET`, `KEYCLOAK_*`, `CRON_SECRET`, `STRIPE_*` e `RATE_LIMIT_DRIVER`. Depende do RES-01.
- **Critérios de aceitação:**
  - [ ] A imagem com `NODE_ENV=production` e sem `STORAGE_DRIVER` falha e nomeia a variável.
  - [ ] Há um teste unitário por variável em falta.
- **Referências:** ADR-0022 §4, #552
- **Labels:** `resiliencia`, `configuracao`, `p2`

### [RES-07] Envio de e-mail «dispara e esquece» sem nova tentativa: uma falha transitória de SMTP ou um deploy perdem a notificação
- **Categoria:** Resiliência
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/src/server/services/plataforma/notificacao.service.ts:147`: `void enviarEmailNotificacao(...)`.
  - `:180-185`: qualquer erro passa a `FALHA`, que é terminal.
  - Não há varredor de `PENDENTE`, e o `ROTAS_CRON` (`infra/railway/servicos.ts:35-41`) não tem nenhuma rota de notificações.
- **Problema:** falta o lado consumidor do «persistir-depois-enviar». Um SIGTERM a meio deixa a notificação `PENDENTE` para sempre, e um erro temporário do SMTP vira `FALHA` definitiva.
- **Impacto:** avisos de fim de trial e de pré-fecho de Leitura (ADR-0032) podem nunca chegar ao cliente.
- **Recomendação:** um cron `/api/cron/despachar-notificacoes` que reprocessa `PENDENTE` antigas e `FALHA` com `tentativas < N`, com backoff e `FOR UPDATE SKIP LOCKED`. Entra nos dois sítios do agendador.
- **Critérios de aceitação:**
  - [ ] Teste de integração: o SMTP falha uma vez e o e-mail sai na corrida seguinte.
  - [ ] Uma notificação `PENDENTE` com mais de 10 min é reprocessada.
  - [ ] A rota consta do crontab, do `ROTAS_CRON` e do runbook.
- **Referências:** ADR-0032, CLAUDE.md §Notificações
- **Labels:** `resiliencia`, `notificacoes`, `p2`

### [RES-08] Crons sem tranca, com o `curl` a repetir em timeout, e a paridade crontab↔Railway fora do CI
- **Categoria:** Resiliência
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `infra/railway/cron/chamar.sh:28-29`: `--max-time 1800 --retry 2 --retry-delay 30`. O `curl` repete depois de um timeout, enquanto o servidor ainda processa a primeira chamada.
  - `apps/erp/src/lib/api/with-cron.ts:14` não tem `pg_try_advisory_lock`, e `docs/runbooks/agendador.md:87` confirma que a tranca ainda não existe.
  - `infra/railway/cron/verificar-horarios.sh` não é chamado no `.github/workflows/ci.yml`.
- **Problema:** `abrir-exercicio` e `reconciliar-identidades` podem correr em duplicado. Uma rota nova pode entrar no crontab local e nunca correr em produção.
- **Impacto:** trabalho duplicado, colisões únicas e corridas «Failed» espúrias; deriva do agendador.
- **Recomendação:** `pg_try_advisory_lock(hashtext('cron:'||rota))` no `withCron`, que devolve 409 se a rota já estiver a correr. Tirar a nova tentativa em timeout. Correr `verificar-horarios.sh` no CI.
- **Critérios de aceitação:**
  - [ ] Duas chamadas concorrentes dão 200 + 409.
  - [ ] O CI falha se o `ROTAS_CRON` divergir do crontab.
- **Referências:** #572, ADR-0032
- **Labels:** `resiliencia`, `cron`, `p2`

### [RES-09] Migrações sem garantia de expand/contract nem reversão com 2 réplicas a servir
- **Categoria:** Resiliência
- **Severidade:** Média
- **Confiança:** Média
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/docker-entrypoint.sh:24-26`: o expand/contract é só uma regra escrita, sem gate.
  - Exemplos de contract no mesmo release que o expand:
    - `apps/erp/prisma/migrations/20261013150000_catalogo_planos/migration.sql:60` (`DROP COLUMN`);
    - `20260914094238_renomear_conta_pai_para_conta_mae` (RENAME);
    - `20260919014129_exercicio_e_periodo_contabilistico/migration.sql:159` (`SET NOT NULL`).
  - `.railway/railway.ts:67`: o `preDeploy` migra enquanto a versão anterior serve.
  - Não há migrações *down*.
- **Problema:** durante a troca, as réplicas antigas servem sobre o schema novo. Uma coluna removida ou renomeada dá 500 até a troca acabar. A única reversão é o restauro.
- **Impacto:** erros visíveis em cada deploy com DDL destrutivo; uma reversão custa o RTO (4 h).
- **Recomendação:** um `gate-migracoes.mjs` que recuse `DROP COLUMN`/`RENAME`/`SET NOT NULL` sem um marcador `-- contract: <PR de expand>`. No runbook, um passo para anotar o timestamp de PITR antes do `migrar`, e roll-forward como opção por omissão.
- **Critérios de aceitação:**
  - [ ] O gate falha uma migração com `DROP COLUMN` sem marcador.
  - [ ] O runbook tem um procedimento de reversão.
- **Referências:** #574, ADR-0050 §5, ADR-0022 §6
- **Labels:** `resiliencia`, `migracoes`, `gates`, `p2`

### [RES-10] Não há ambiente de pré-produção: o `main` publica directamente em produção, contra o ADR-0022 §1
- **Categoria:** Resiliência
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `.railway/railway.ts:32,47`: `RAMO = "main"`, com um único ambiente.
  - ADR-0022:49-65: «`dev` primeiro, sempre».
  - `docs/runbooks/deploy-railway.md:347` manda ensaiar «num ambiente de ensaio», que não existe.
- **Problema:** cada merge verde no `main` migra e publica em produção sem ensaio contra Keycloak, Valkey e S3 reais.
- **Impacto:** defeitos de integração e de migração chegam directamente aos clientes.
- **Recomendação:** um ambiente `staging` no mesmo `railway.ts`, parametrizado por `ctx.environment`, com deploy automático a partir do `main` e promoção manual para produção.
- **Critérios de aceitação:**
  - [ ] Existe `staging` no IaC.
  - [ ] Produção só faz deploy depois de verde em staging.
- **Referências:** ADR-0022, ADR-0050
- **Labels:** `resiliencia`, `entrega`, `humano`, `p2`

### [RES-11] Encerramento: o SIGTERM do OTel corre contra o `process.exit` do Next, e crons mais longos que o drenar são cortados
- **Categoria:** Resiliência
- **Severidade:** Baixa
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/instrumentation-node.ts:90-92`: `sdk.shutdown()` é lançado sem que ninguém espere por ele.
  - O Next faz `process.exit(143)` depois do `server.close()`.
  - `.railway/railway.ts:80` tem `drainingSeconds: 30`, contra `chamar.sh:29` com `--max-time 1800`.
- **Problema/Impacto:** os últimos spans perdem-se em cada deploy, e as corridas de cron em curso são cortadas e ficam «Failed».
- **Recomendação:** `NEXT_MANUAL_SIG_HANDLE=1` com um handler único: `close`, depois `sdk.shutdown()` com espera, depois `$disconnect()`, e só então `exit`. Alinhar o drenar com a janela dos crons.
- **Critérios de aceitação:**
  - [ ] Um SIGTERM durante um pedido de 10 s deixa o pedido terminar com 200 e exporta um span.
- **Referências:** #692, ADR-0050
- **Labels:** `resiliencia`, `p3`

### [RES-12] Runbooks e CLAUDE.md contradizem o código em pontos operacionais
- **Categoria:** Resiliência
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `docs/runbooks/deploy-railway.md:307` fala de um «circuit breaker» que não existe: `rate-limiter-valkey.ts:109-119` faz fail-open por pedido, com `commandTimeout` de 500 ms.
  - `deploy-railway.md:416` diz `0.0.0.0`, mas o `Dockerfile:109` tem `HOSTNAME="::"`.
  - O CLAUDE.md promete 500 sem Valkey, o que não se verifica (RES-01).
- **Problema/Impacto:** em incidente decide-se com base em comportamento que não existe.
- **Recomendação:** corrigir os três textos. Ponderar um breaker simples para evitar os 500 ms extra por pedido com o Valkey pendurado.
- **Critérios de aceitação:**
  - [ ] Os textos batem com o código.
- **Referências:** ADR-0014 §4
- **Labels:** `documentacao`, `resiliencia`, `p3`

### [RES-13] Entrega: o SCA só bloqueia «critical», não há scan da imagem nem de segredos, e o `.railway/railway.ts` não é verificado no CI
- **Categoria:** Resiliência
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `.github/workflows/ci.yml:142`: `pnpm audit --prod --audit-level=critical`.
  - Não há trivy, grype, gitleaks nem CodeQL nos workflows.
  - `deploy-railway.md:66-68`: o pacote `railway` não é dependência, por isso o `.railway/railway.ts` nunca é compilado no CI.
  - `perf.yml:8`: «MODO PERMISSIVO».
- **Problema/Impacto:** vulnerabilidades *high* e CVEs da imagem passam; um erro de tipos no IaC só aparece no `plan` manual.
- **Recomendação:**
  - Subir o audit para `--audit-level=high`, com allowlist.
  - Trivy no job `image` e gitleaks no CI.
  - `tsc` do `.railway/`.
  - Perf bloqueante depois de fixada a linha de base.
- **Critérios de aceitação:**
  - [ ] Os jobs novos são *required checks*.
  - [ ] O CI compila o `.railway/railway.ts`.
- **Referências:** spec 15, spec 17, ADR-0024
- **Labels:** `ci`, `seguranca`, `entrega`, `p3`
