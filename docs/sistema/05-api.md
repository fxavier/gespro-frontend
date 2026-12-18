# 5. API HTTP

> **Estado a 2026-10-24** — `origin/main` em `c00b3e2`. Regenerado a cada fecho de *wave* (ADR-0023 §4);
> se contradisser o código, o código ganha.
>
> **Para quem:** engenheiros que mantêm o ERP, integram com ele ou operam a plataforma.
> **Código:** `apps/erp/src/app/api/**/route.ts` (**29** ficheiros), `src/lib/api/with-api.ts`,
> `src/lib/api/with-cron.ts`, `src/server/safe-action.ts`, `src/proxy.ts`,
> `src/server/security/rate-limiter.ts`, `src/lib/errors.ts`.

## 1. Modelo

### 1.1 Duas portas, duas finalidades

| Necessidade | Mecanismo | Onde |
|---|---|---|
| Mutação a partir da UI | **Server Action** (`createSafeAction`) | `src/server/actions/<modulo>.actions.ts` |
| Leitura de página | Server Component chama o serviço dentro de `runWithTenantContext` | `src/app/(dashboard)/**/page.tsx` |
| Exportação (CSV/XLSX/PDF), download de anexos, webhook, cron, sondas, funil público | **Route Handler** (`withApi`) | `src/app/api/**/route.ts` |

**Nenhuma das duas é uma API pública de domínio.** As Server Actions são chamadas pelo protocolo
interno do Next.js (POST com cabeçalho `Next-Action`, identificador gerado no build e instável entre
versões). Os Route Handlers são um conjunto fechado de endpoints de finalidade única: não há CRUD por
HTTP — não se criam facturas, clientes ou lançamentos por aqui. Um integrador externo que precise de
escrever no ERP precisa de um ADR primeiro.

### 1.2 Pipeline `withApi`

`withApi(handler, opts?)` envolve todos os Route Handlers excepto `/api/auth/[...nextauth]`.

| Opção | Efeito |
|---|---|
| `permission` | Permissão **estática** exigida (código de `prisma/seed/rbac.ts`). Permissões dinâmicas (por módulo ou recurso) verificam-se no handler com `ctx.permissions.has(…)` |
| `public: true` | Sem sessão nem contexto de tenant (sondas, crons, webhook, funil). `ctx.tenantId`/`ctx.userId` = `''` |
| `permiteEmLeitura` | Deixa um método de escrita passar com o tenant em Leitura (§1.5). Nenhuma rota a usa hoje |
| `limitarExportacao` | Passa pelo `exportLimiter` com a chave `${userId}::export::${rota normalizada}` antes do handler (#196) |
| `query` / `params` | Schemas Zod da query string e dos parâmetros de rota (#188); resultado em `ctx.query`/`ctx.params` |

Ordem por pedido: `requestId` (UUID v4) e rota normalizada (`/api/faturacao/[id]/pdf`) → **sessão**
(`auth()`; sem utilizador → 401) → **permissão** estática (403) → **Leitura** (método de escrita sem
`permiteEmLeitura` → 409 `ACESSO_LEITURA`) → **limite de exportação** (429) → **validação** Zod de
`query`/`params` (422) → contexto (`runWithRequestContext` e, fora das públicas,
`runWithTenantContext`, que activa o isolamento da extensão Prisma) → **handler** → logs
`request start/end`, métricas RED e `http_requests_total`/`http_request_duration_ms` → cabeçalho
**`x-request-id`** em todas as respostas, erros incluídos.

`withCron(handler)` (`src/lib/api/with-cron.ts`) é `withApi({ public: true })` mais a verificação de
`Authorization: Bearer <CRON_SECRET>`. As seis rotas `/api/cron/*` usam-no (#186).

### 1.3 Envelopes

```json
{ "data": { "…": "…" } }
{ "error": { "code": "VALIDACAO", "message": "Parâmetros inválidos", "details": { "fieldErrors": {} } } }
{ "error": { "code": "ERRO_INTERNO", "message": "Erro interno", "traceId": "<x-request-id>" } }
```

- `details` só aparece quando o erro o traz (em `VALIDACAO` é o `flatten()` do Zod).
- Num 5xx o corpo leva `error.traceId` = `x-request-id` = `requestId` dos logs (#187); a stack fica só
  no log.
- Excepções ao envelope: ficheiros (CSV/XLSX/PDF), redireccionamentos (302/303), `health`/`ready`
  (formato próprio) e `publico/registo` (contrato publicado próprio, com `data`/`error` acrescentados
  — §3.7).

### 1.4 `AppError` → HTTP (`src/lib/errors.ts`)

| Classe | `code` | HTTP |
|---|---|---|
| `ValidationError` | `VALIDACAO` | 422 |
| `UnauthorizedError` | `NAO_AUTENTICADO` | 401 |
| `ForbiddenError` | `SEM_PERMISSAO` | 403 |
| `NotFoundError` | `NAO_ENCONTRADO` | 404 |
| `AcessoLeituraError` | `ACESSO_LEITURA` | 409 |
| `BusinessRuleError` | código estável do domínio (`TRANSICAO_INVALIDA`, `PERIODO_IVA_APURADO`, `MES_REFERENCIA_FUTURO`, …) | 409 |
| `AppError` (base) | livre | o do construtor (400 por omissão) |
| qualquer outro | `ERRO_INTERNO` | 500 |

- **Cross-tenant é 404, nunca 403** — um id de outra empresa responde como um id inexistente.
- **`ACESSO_LEITURA` é 409, não 403**: é o estado da subscrição, não falta de permissão.
- **Sem sessão, uma rota autenticada responde 307** para `/auth/login?callbackUrl=…` (o `proxy` actua
  antes do handler); o 401 do `withApi` só se vê com cookie presente mas inválido.

### 1.5 Modo de Leitura

Uma `Assinatura` que sai de `TRIAL`/`ATIVA` passa 30 dias em `LEITURA` (ADR-0027 §6, ADR-0032). O
estado vem de `session.user.acesso` (re-resolvido no intervalo do ADR-0011), nunca de uma leitura da
`Assinatura` por pedido.

- No `withApi`, `GET` passa sempre — **exportar nunca se trava** (#33). Rotas `public` não têm sessão:
  o webhook do Stripe e os crons continuam a escrever (é assim que o cliente sai da Leitura).
- Rotas autenticadas com método de escrita (bloqueadas em Leitura): `POST /api/documentos/presign` e
  `PUT /api/documentos/local/{key}`.
- No `createSafeAction` a regra é outra (§4.3): **nenhuma** action corre sem `permiteEmLeitura`.

### 1.6 Limitação de tráfego

Porta em `src/server/security/rate-limiter.ts`; adaptador por `RATE_LIMIT_DRIVER` (`memory` por
processo, ou `valkey` partilhado com `VALKEY_URL`). **Em produção o driver `valkey` é obrigatório**
(#552): sem ele o hook de instrumentação lança e o processo responde 500 a todos os pedidos — o
health check impede a instância de entrar ao serviço (`RATE_LIMIT_MEMORIA_EM_PRODUCAO=1` só para
smoke de instância única).

Resposta: `429` com `Retry-After` e `{"error":{"code":"RATE_LIMIT_EXCEEDED","message":"Demasiados pedidos. Tente mais tarde."}}`.

| Limitador | Janela / máx. | Valkey em baixo | Chave | Usado por |
|---|---|---|---|---|
| `exportLimiter` | 10 / 1 min | aberta | `${userId}::export::${rota}` | as 13 rotas com `limitarExportacao` (tabela §2) — um balde **por rota** |
| `presignLimiter` | 30 / 1 min | aberta | `${userId}::presign` | `documentos/presign` |
| `registoLimiter` | 3 / 1 h | **fechada** | `${ip}::registo`, depois `${email}::registo` | `publico/registo` e `/registo` |
| `verificacaoEmailLimiter` | 20 / 15 min | aberta | `${ip}::verificar-email` | `publico/verificar-email` |
| `webhookLimiter` | 100 / 1 min | aberta | `${ip}::stripe-webhook` | `webhooks/stripe` |
| `loginLimiter` | 10 / 15 min (conta **falhas**) | aberta | `${ip}::login` e `${identificador}::login` | `authorize` do provider Credentials (`src/lib/auth.ts`) |
| `recuperacaoIpLimiter` / `recuperacaoEmailLimiter` | 10 / 1 h · 5 / 1 h | **fechada** | `${ip}::recuperacao` · `${email}::recuperacao` | `/auth/recuperar` (Server Action) |
| `inviteLimiter`, `extractoLimiter`, `reenvioVerificacaoLimiter` | 20 / 1 h · 10 / 1 min · 3 / 1 h | aberta | — | Server Actions |

O IP sai de `ipDoCliente` (`src/server/security/ip-cliente.ts`, #552): `x-forwarded-for` lido **pela
direita**, descontando `TRUSTED_PROXY_HOPS` (omissão 1); `x-real-ip` só sem XFF; sem nenhum, `unknown`.

### 1.7 CORS

`src/lib/api/cors.ts`, só nas rotas do funil (`publico/planos`, `publico/registo`). Allowlist em
`ALLOWED_ORIGINS`; nunca `*`; `Vary: Origin` e `Access-Control-Max-Age: 86400` sempre. As duas rotas
passam `credentials: false`; o preflight anuncia exactamente o que o método principal aceita
(`GET, OPTIONS` nos planos — #197; `POST, OPTIONS` + `Content-Type, Idempotency-Key` no registo). As
rotas autenticadas não emitem CORS.

### 1.8 `proxy.ts` e `PUBLIC_PATHS`

`src/proxy.ts` (convenção `proxy` do Next 16, runtime Node) corre em tudo excepto `_next/static`,
`_next/image` e `favicon.ico`. É o **único** dono dos cabeçalhos de segurança (CSP com nonce, HSTS,
X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy) e dos caminhos públicos. Fora de
`PUBLIC_PATHS`, sem JWT válido → 307 para o login. A `callbackUrl` só aceita caminhos da mesma origem
(`src/lib/destino-seguro.ts`, #551: recusa `//`, `/\` e esquemas). Sessão em `pagamento` (assinatura
`FECHADA` por falta de pagamento, #99) só vê a página da subscrição.

`PUBLIC_PATHS` (prefixo): `/auth/`, `/api/auth/`, `/api/health`, `/api/ready`, `/api/metrics`,
`/api/publico/registo`, `/api/publico/planos`, `/api/publico/verificar-email`, `/api/webhooks/stripe`,
`/registo`, `/api/cron/`, `/contactos`, `/_next/`, `/favicon.ico`. Uma rota nova sem sessão **tem** de
entrar aqui, senão o chamador recebe 307.

### 1.9 Credenciais próprias

| Mecanismo | Rotas | Verificação |
|---|---|---|
| Sessão Auth.js (cookie JWT) + permissão | todas as de negócio | `withApi` |
| `Bearer <CRON_SECRET>` | `/api/cron/*` | `withCron`; `CRON_SECRET` ausente → 401 sempre |
| `Bearer <METRICS_SECRET>` | `/api/metrics` | comparação timing-safe; sem segredo → **503** (fail-closed, #191) |
| `Stripe-Signature` | `/api/webhooks/stripe` | `constructEvent` sobre o corpo cru com `STRIPE_WEBHOOK_SECRET` |
| HMAC-SHA256 em `?t=` | `/api/publico/verificar-email` | `EMAIL_VERIFY_SECRET`, prazo 24 h |
| Nenhuma (+ captcha, limite, `Idempotency-Key`) | `publico/registo`, `publico/planos`, `health`, `ready` | — |

---

## 2. Inventário de rotas

Gerado a partir do código (`grep` dos `export const <MÉTODO>` e das opções de `withApi` em cada
`route.ts`). **Exp.** = `limitarExportacao` (§1.6). **L** = passa em modo Leitura.

| Método | Caminho | Autenticação · permissão | Limite | L | Finalidade |
|---|---|---|---|:-:|---|
| GET | `/api/audit` | sessão · `admin:ver_auditoria` | — | ✓ | Trilho de auditoria paginado |
| GET, POST | `/api/auth/[...nextauth]` | público (Auth.js; fora do `withApi`) | `loginLimiter` | — | Sessão (callback, csrf, session, signout) |
| GET | `/api/contabilidade/balancete/export` | sessão · `financas:exportar` | Exp. | ✓ | Balancete de verificação CSV/XLSX/PDF (ADR-0040) |
| GET | `/api/contabilidade/balanco/export` | sessão · `financas:exportar` | Exp. | ✓ | Balanço por classes em PDF (ADR-0035 §8) |
| GET | `/api/contabilidade/dfc/export` | sessão · `financas:exportar` | Exp. | ✓ | Demonstração de fluxos de caixa em PDF (ADR-0037) |
| GET | `/api/contabilidade/dre/export` | sessão · `financas:exportar` | Exp. | ✓ | DRE em PDF (ADR-0035 §8) |
| GET | `/api/contabilidade/exercicios/[id]/encerramento/[documento]` | sessão · `financas:exportar` | Exp. | ✓ | 302 para o PDF arquivado no encerramento |
| GET | `/api/conta/exportacao-integral` | sessão · `assinatura:gerir` | Exp. | ✓ | Todos os dados do tenant num ZIP de CSV (#709); responde também com a Assinatura `FECHADA` |
| GET | `/api/cron/abrir-exercicio` | `CRON_SECRET` | — | — | Abertura do exercício por tenant |
| GET | `/api/cron/expirar-registos-nao-verificados` | `CRON_SECRET` | — | — | Expurgo de registos não verificados > 7 dias |
| GET | `/api/cron/expirar-trials` | `CRON_SECRET` | — | — | Ciclo de vida das subscrições |
| GET | `/api/cron/reconciliar-identidades` | `CRON_SECRET` | — | — | Divergências Keycloak ↔ `User` (só reporta) |
| GET | `/api/cron/transporte-alertas` | `CRON_SECRET` | — | — | Estado dos documentos de frota + notificações |
| GET | `/api/cron/despachar-notificacoes` | `CRON_SECRET` | — | — | Reenvio dos e-mails de notificação por entregar (#758) |
| GET | `/api/documentos/[id]/download` | sessão · leitura do recurso (dinâmica) | — | ✓ | 302 para URL assinada (300 s) |
| PUT, GET | `/api/documentos/local/[...key]` | sessão · escrita do recurso no PUT (só `STORAGE_DRIVER=local`) | — | GET | Armazenamento local (dev/CI) |
| POST | `/api/documentos/presign` | sessão · escrita do recurso (dinâmica) | `presignLimiter` | ✗ | Assina upload directo |
| GET | `/api/export/[modulo]` | sessão · por módulo (dinâmica) | Exp. | ✓ | Exportação CSV/XLSX genérica |
| GET | `/api/faturacao/[id]/pdf` | sessão · `faturacao:leitura` | Exp. | ✓ | PDF fiscal da factura |
| GET | `/api/financas/iva/mapas/[periodo]` | sessão · `financas:iva:mapas` | Exp. | ✓ | Mapas de suporte ao IVA (CSV) |
| GET | `/api/health` | público | — | — | Liveness |
| GET | `/api/metrics` | `METRICS_SECRET` | — | — | Métricas Prometheus |
| GET, OPTIONS | `/api/publico/planos` | público (CORS) | — | — | Catálogo de planos para o site |
| POST, OPTIONS | `/api/publico/registo` | público (CORS, captcha, `Idempotency-Key`) | `registoLimiter` | — | Registo self-service de uma empresa |
| GET | `/api/publico/verificar-email` | token HMAC | `verificacaoEmailLimiter` | — | Confirma o e-mail do administrador |
| GET | `/api/ready` | público | — | — | Readiness (`SELECT 1`) |
| GET | `/api/reconciliacao/periodos/[id]/export` | sessão · `financas:banca:reconciliacao` | Exp. | ✓ | Mapa de fecho da reconciliação bancária |
| GET | `/api/rh/payroll/[id]/recibo` | sessão · `rh:payroll:read` | Exp. | ✓ | Recibo de vencimento em PDF |
| GET | `/api/rh/payroll/mapas/inss` | sessão · `rh:payroll:read` | Exp. | ✓ | Mapa mensal INSS (CSV) |
| GET | `/api/rh/payroll/mapas/irps` | sessão · `rh:payroll:read` | Exp. | ✓ | Mapa mensal IRPS (CSV) |
| POST | `/api/webhooks/stripe` | assinatura Stripe | `webhookLimiter` | — | Estado da subscrição |

Nos exemplos, `$ERP` é a origem (`http://localhost:3000`; `:8080` atrás do proxy da pilha completa) e
`$COOKIE` o cookie de sessão copiado de um browser (`authjs.session-token=…`; em HTTPS
`__Secure-authjs.session-token`).

---

## 3. Referência por grupo

### 3.1 Sessão — `/api/auth/[...nextauth]`

Reexporta os `handlers` do Auth.js v5 (`src/lib/auth.ts`); sem `x-request-id` nem métricas do pipeline.
Um só provider, `Credentials`, que faz **Direct Access Grant** ao Keycloak (ADR-0029) com
`identificador` + `palavraPasse`; `strategy: 'jwt'`, `maxAge` = *SSO Session Max* do Keycloak,
`pages.signIn = '/auth/login'`, `pages.error = '/auth/erro'`.

**Login por Server Action (#657).** O formulário `/auth/login` já **não** chama o `signIn` do cliente
(`next-auth/react`): esse caminho lê `GET /api/auth/csrf` e envia o token ao lado do cookie
`authjs.csrf-token`, que os `GET /api/auth/session` concorrentes do `SessionProvider` reemitiam —
resultado `MissingCSRF` com credenciais certas. Hoje `entrarComPalavraPasse`
(`src/app/(auth)/auth/login/actions.ts`) chama o `signIn` **do servidor**, que escreve o cookie na
resposta da action; o `authorize` não muda (Keycloak, `loginLimiter` por IP e por conta com os
cabeçalhos do pedido original). Devolve `{ ok: true }` ou `{ ok: false, codigo }` (o
`MotivoRecusaLogin`); depois do êxito a página faz carregamento completo do destino (já filtrado pelo
`destinoSeguro`). `next.config.ts` desliga `logging.serverFunctions` para que o `next dev` não registe
palavras-passe. O contrato das sub-rotas (`/api/auth/session`, `/api/auth/signout`, …) é o da
biblioteca.

### 3.2 `GET /api/audit`

`AuditLog` do tenant, paginado por cursor, ordem `createdAt desc`. Query (Zod, `opts.query`):
`cursor`, `take` (omissão 20, tecto 100; não numérico → 422), `entity`, `userId`. Resposta
`{ data: { items, nextCursor } }`; cada item `id, entity, entityId, action, data, ip, createdAt,
userId, user{id,nome,email}`.

### 3.3 Tarefas agendadas — `/api/cron/*`

Contrato (detalhe operacional no [runbook do agendador](../runbooks/agendador.md)): `GET` +
`Authorization: Bearer <CRON_SECRET>`; sem cabeçalho, valor errado **ou segredo por definir** →
`401 {"error":{"code":"NAO_AUTENTICADO","message":"Token inválido."}}`. Todas idempotentes e todas por
`withCron`. Falha inesperada → 500 `ERRO_INTERNO`. Os tenants percorridos vêm de
`listarTenantsComAcesso()` (com assinatura em `TRIAL`/`ATIVA`/`LEITURA`, não apagados — #198, #429).

| Rota | Horário (UTC) | Efeito | Resposta `data` |
|---|---|---|---|
| `abrir-exercicio` | `0 2 * * *` | Por tenant, no dia/mês de `ConfiguracaoFiscal` (omissão 1/12, `aberturaExercicioAutomatica`), abre o exercício do ano de Maputo **e** o seguinte: `ExercicioContabil` + 13 períodos + séries (ADR-0033 §3). `?ano=AAAA` (2020–2099) força esse ano em todos — recuperação; inválido → 400 `ANO_INVALIDO` | `anoForcado, anoMaputo, totalTenants, nOk, nErro, nSaltouConfig, nSaltouData, resultados[]` |
| `expirar-trials` | `0 3 * * *` | Fim do Trial → Leitura; aviso a 7 dias do fecho; fim da Leitura → Fechada (ADR-0032). Para o fecho da Leitura é o **único** mecanismo | `trialsEmLeitura, fechadas, avisos, avaliadas` |
| `expirar-registos-nao-verificados` | `10 3 * * *` | Expurga, em Postgres e no Keycloak, tenants registados há > 7 dias sem e-mail confirmado (ADR-0016) | `elegiveisEncontrados, expurgados, falhas` |
| `reconciliar-identidades` | `15 3 * * *` | Compara utilizadores do realm `gespro` com `User`; **reporta, nunca repara** (ADR-0013 §3). `localSemKeycloak > 0` = utilizadores que não conseguem entrar | `keycloakSemLocal, localSemKeycloak, sinteticosIgnorados, totalKeycloak, totalLocal, alerta` |
| `transporte-alertas` | `30 3 * * *` | Recalcula `VALIDO`/`PROXIMO_EXPIRAR`/`EXPIRADO` dos documentos de viatura e motorista e notifica quem tem `transporte:viatura:listar`. Os e-mails saem depois da resposta. Se algum tenant falhar, os outros correm e a resposta é 500 `ERRO_INTERNO` **com** `data` (#755) | `tenants, nErro, totalViaturasActualizadas, totalMotoristasActualizados, totalNotificacoesEmitidas, resultados[]` (+ aliases obsoletos `…Motoistas…`, #201) |
| `despachar-notificacoes` | `*/15 * * * *` | Reenvia e-mails de notificação por entregar: `PENDENTE` sem reserva há > 10 min ou com a reserva (30 min) expirada, e `FALHA` com espera vencida e < 5 tentativas. Reserva atómica (`FOR UPDATE SKIP LOCKED`); os e-mails saem antes da resposta, até 500 por corrida. 500 se algum desfecho ficou por gravar (#758) | `reservadas, enviadas, falhadas, porRegistar` |

Os horários são a fonte única `infra/local/cron/crontab`, espelhada em `ROTAS_CRON`
(`infra/railway/servicos.ts`) — um serviço `cron-<rota>` por rota em produção (ver
[Operação](06-operacao.md#agendador)). Uma rota nova entra nos dois sítios **e** no runbook.

```bash
curl -s "$ERP/api/cron/abrir-exercicio?ano=2027" -H "Authorization: Bearer $CRON_SECRET"
```

### 3.4 Anexos — armazenamento de objectos

Configuração única em `src/lib/storage/documento-config.ts`:

| Recurso | Upload (presign + PUT local) | Download |
|---|---|---|
| `fornecedor` | `fornecedores:editar` | `fornecedores:ver` |
| `ativo` | `ativos:write` | `ativos:read` |
| `viatura` | `transporte:viatura:documentos` | `transporte:viatura:listar` |
| `motorista` | `transporte:motorista:documentos` | `transporte:motorista:listar` |
| `colaborador` | `rh:colaboradores:update` | `rh:colaboradores:read` |
| `encerramento` | **só servidor** (`RECURSOS_SO_SERVIDOR`; o presign recusa) | `financas:exportar` (via rota do encerramento) |

Máximo 10 MB (`MAX_DOCUMENTO_BYTES`); tipos: PDF, PNG, JPEG, WebP, DOCX, XLSX, PPTX, texto. A key é
**sempre** derivada no servidor — `tenant/<tenantId>/<recurso>/<recursoId>/<uuid>-<nome>`; o cliente
nunca envia key nem prefixo. Driver por `STORAGE_DRIVER` (`s3` ou `local`).

**`POST /api/documentos/presign`** — corpo `recurso`, `recursoId` (`idEntidade()`: cuid ou uuid,
#195), `nome` (1–200), `contentType` (allowlist), `tamanho` (≤ 10 MB) e **`checksumSha256`** (SHA-256
do ficheiro em base64, 44 caracteres; opcional no schema). Resposta:

```json
{ "data": { "uploadUrl": "…", "uploadMethod": "POST", "uploadFields": { "…": "…" },
            "key": "tenant/…/fornecedor/…/5b1f…-alvara.pdf", "requiredHeaders": { "Content-Type": "application/pdf" },
            "urlRef": "gestpro-storage:tenant/…" } }
```

- **Driver `s3`**: **POST multipart com política assinada** (ADR-0017 §1, #430), com
  `content-length-range` até 10 MB e, quando enviado, `x-amz-checksum-algorithm=SHA256` +
  `x-amz-checksum-sha256` presos na política (#575). O S3 recusa bytes que não batam com o checksum, e
  um bucket com Object Lock recusa escritas sem checksum — por isso, **na AWS real o driver recusa
  assinar sem checksum**, com mensagem pt-PT (#643). O componente `upload-documento.tsx` calcula
  sempre o SHA-256 no browser (em `https`/`localhost`).
- **Driver `local`**: `uploadMethod: "PUT"` para `/api/documentos/local/<key>`.
- Erros: 422 `VALIDACAO` («Pedido de upload inválido» / «Recurso sem upload directo») · 403 · 429 ·
  409 `ACESSO_LEITURA`. Sem efeito persistente: o registo do anexo é uma Server Action com `urlRef`.

**`GET /api/documentos/[id]/download[?recurso=…]`** — procura o metadado **no tenant do contexto**
(nas tabelas de `fornecedor`, `ativo`, `viatura`, `motorista`, `colaborador`, por esta ordem sem
`recurso`), exige a **permissão de leitura** do recurso (#193), reafirma a key sob
`tenant/<tenantId>/` e responde 302 para uma URL assinada de 300 s. 404 para outro tenant, key fora do
prefixo ou documento sem ficheiro.

**`PUT|GET /api/documentos/local/[...key]`** — só com `STORAGE_DRIVER=local` (senão 404). Key sem
`..` e sob o tenant do contexto. `PUT` (≤ 10 MB, permissão de escrita do recurso por
`permissaoUploadDirecto`, #194) responde 200 vazio; `GET` devolve os bytes com `Cache-Control: no-store`.

### 3.5 Exportações e documentos fiscais

Todas `GET` (passam em Leitura) e todas com `limitarExportacao`. CSV com BOM UTF-8, separador `;`,
`\r\n`, `Decimal` como string com ponto; células de texto começadas por `= + - @` TAB ou CR levam `'`
(CSV injection, #294). XLSX grava decimais como número formatado (#300). `Content-Disposition:
attachment` e `Cache-Control: no-store`.

| Rota | Parâmetros | Saída | Notas |
|---|---|---|---|
| `export/[modulo]` | `formato=csv\|xlsx`; `clientes` · `producao-ordens` (`status` opcional) · `cliente-historico` (`clienteId` obrigatório) | `<nome>.csv/.xlsx` | Registo `EXPORT_REGISTRY` (`export.service.ts`); permissão por módulo (`clientes:ver`, `producao:ordens:read`); 100 por página até **5000 linhas** |
| `conta/exportacao-integral` | — | `gestpro-exportacao-integral-<AAAA-MM-DD>.zip` | Exportação integral (#709, Termos §5): `dados/<Modelo>.csv` por cada modelo com `tenantId` no `Prisma.dmmf` (mais `Tenant`, `UserRole`, `RolePermission`; fora só `EventoWebhookStripe` e `ChaveIdempotencia`), `manifesto.json` (linhas e colunas por ficheiro) e `LEIAME.txt`. Lê pelo `prismaBase` com `tenantId` explícito, **inclui** o apagado por soft delete, numa só transacção `REPEATABLE READ` só de leitura. Cabeçalhos = nomes dos campos; booleanos `true`/`false`, datas ISO UTC, JSON como texto. Permissão `assinatura:gerir` — a única com que se entra em `FECHADA` (#99). Os ficheiros carregados (objectos) ainda não vão no ZIP, só as chaves |
| `faturacao/[id]/pdf` | — | `<designacao>-<numero>.pdf` | `@react-pdf/renderer` a partir do documento **emitido** (`obterModeloFatura`), nunca recalculado |
| `financas/iva/mapas/[periodo]` | `periodo=AAAA-MM`; `tipo=declaracao\|clientes\|fornecedores\|antiguidade` | `mapa-iva-<tipo>-…csv` | A partir do `ApuramentoIva` gravado (`APURADO`/`DECLARADO`); a declaração inclui resumo e avisos e usa o código do período no nome (#199); `antiguidade` não exige apuramento do período |
| `contabilidade/balancete/export` | `formato=csv\|xlsx\|pdf` + os parâmetros da página | balancete | Mesma regra da página (`lerParametrosBalancete`/`balanceteApresentado`); PDF A4 horizontal recusado (422) acima de `MAX_LINHAS_PDF_BALANCETE` |
| `contabilidade/balanco/export` | `exercicioId`, `periodoFinal` (1–13) | PDF | Só PDF |
| `contabilidade/dre/export` | `dataInicio`, `dataFim`, `centroCustoId` | PDF | `FiltroDRESchema`: dia civil de Maputo inteiro |
| `contabilidade/dfc/export` | `dataInicio`, `dataFim` | PDF | Intervalo resolvido para períodos como a página; contas com movimento sem mapeamento → 422 com a lista (impedimento I7) |
| `contabilidade/exercicios/[id]/encerramento/[documento]` | `documento=balanco\|dre\|balancete` | 302 (300 s) | Só o encerramento **em vigor**; 404 se nunca encerrado, reaberto ou por arquivar |
| `reconciliacao/periodos/[id]/export` | `formato=csv\|xlsx` | `reconciliacao-<id>.*` | 12 rubricas + metadados (mapa gravado no fecho ou calculado) |
| `rh/payroll/[id]/recibo` | — | `recibo-<codigo>-<AAAA>-<MM>.pdf` | Data de pagamento em fuso de Maputo (#200) |
| `rh/payroll/mapas/inss` · `…/irps` | `mes` 1–12, `ano` 2020–2100 | `mapa-inss|irps-<AAAA>-<MM>.csv` | A partir de `PayrollService.mapaMensal`; valores das tabelas por vigência |

### 3.6 Sondas

| Rota | Comportamento |
|---|---|
| `GET /api/health` | Liveness: `200 {status:"ok", version, timestamp}` sem tocar na base. `version` = `APP_VERSION` (em produção o SHA do commit). É o `HEALTHCHECK` do Docker |
| `GET /api/ready` | Readiness: `SELECT 1` por `prismaBase`. `200 {status:"ready", db:"ok"}` ou `503 {status:"not_ready", db:"error"}`; o erro do driver vai só para o log com o `requestId` (#190). É o `healthcheckPath` do deploy no Railway e o alvo do monitor externo |
| `GET /api/metrics` | Prometheus (`prom-client`). `Bearer <METRICS_SECRET>` (401 se errado; **503 `METRICAS_DESACTIVADAS`** sem segredo). Séries: `http_requests_total`, `http_request_duration_ms` (por `method, route, status_code, tenant_id`), `keycloak_*`, `valkey_*`, `negocio_vendas_total`, `negocio_faturas_emitidas_total`, `negocio_stripe_webhook_falhas_total`, `negocio_tarefas_agendadas_em_falta`, mais as de processo. `userId`/`requestId` nunca são etiquetas |

### 3.7 Funil público

**`GET /api/publico/planos`** — catálogo para `apps/site`, lido da tabela global `Plano` (ADR-0049;
planos arquivados ficam de fora). `200 { data: { trialDias, planos[] } }`, cada plano com `id`,
`nome`, `descricao`, `limites` (`-1` = ilimitado), `funcionalidades`, `precoMensal`/`precoAnual`
`{valor, moeda}`, `destaque`. `Cache-Control: public, max-age=60, s-maxage=300,
stale-while-revalidate=600`.

**`POST /api/publico/registo`** (ADR-0031) — adaptador HTTP de `registarTenant()`
(`src/server/provisioning/registo-publico.ts`), a mesma função do ecrã `/registo`. Contrato publicado
em [`handoff/site-provisionamento.md`](../handoff/site-provisionamento.md) §2. Defesas por ordem:
limite por IP → `Idempotency-Key` → JSON → Zod → idempotência → limite por e-mail → captcha (Turnstile)
→ identidade no Keycloak → transacção Postgres (Tenant, ConfiguracaoFiscal, Assinatura `TRIAL`, RBAC,
User, PGC, séries, Notificação).

- Corpo (`RegistoTenantSchema`): `empresa{nome, nuit}`, `admin{nome, email}`, `senha` (10–200),
  `confirmacao`, `planoId`, `provincia`, `captchaToken`. Cabeçalho **`Idempotency-Key`** (8–200).
- `201 { tenantSlug, mensagem, data: { tenantSlug, mensagem } }`; o e-mail de verificação sai fora do
  caminho da resposta.
- Erros, com `traceId` no topo, `erro` (texto) e `error{code,message,details?,traceId}`:

| HTTP | `code` | Quando |
|---|---|---|
| 429 | `LIMITE_EXCEDIDO_IP` / `LIMITE_EXCEDIDO_EMAIL` | > 3/h por IP / por e-mail (com `Retry-After`) |
| 400 | `IDEMPOTENCY_KEY_OBRIGATORIA` · `JSON_INVALIDO` | cabeçalho em falta · corpo ilegível |
| 422 | `VALIDACAO` | Zod |
| 409 | `REGISTO_EM_CURSO` · `IDEMPOTENCY_KEY_REUTILIZADA` | mesma chave a correr · mesma chave, corpo diferente (SHA-256 do corpo) |
| 403 | `CAPTCHA_INVALIDO` | captcha inválido ou não configurado (Turnstile inacessível → modo degradado, ADR-0016) |
| 4xx/5xx | código do `AppError` | recusa determinística (NUIT/e-mail já registados, …) |
| 500 | `ERRO_INTERNO` | «Não foi possível concluir o registo.» |

A reentrega com a mesma chave e corpo devolve o 201 gravado (e reenvia o e-mail de propósito). O
`registoLimiter` falha **fechado**: sem Valkey, o registo público pára.

**`GET /api/publico/verificar-email?t=…`** (ADR-0031 §5) — responde **sempre 303**, para
`/dashboard?verificacao=<desfecho>` com sessão ou `/auth/login?verificacao=<desfecho>` sem ela;
`desfecho` ∈ `ok`, `expirada`, `invalida`, `erro`, `limitada`. Efeito: `emailVerified = true` no
Keycloak (idempotente, sem sessão concedida, sem estado).

### 3.8 `POST /api/webhooks/stripe`

Autenticação = assinatura do evento: corpo cru (`req.text()`) + `Stripe-Signature` +
`STRIPE_WEBHOOK_SECRET`. O tenant resolve-se pelos `stripeCustomerId`/`stripeSubscriptionId` que **nós**
guardámos, nunca pela metadata. Eventos (`processarEventoWebhook`, `assinatura.service.ts`):
`checkout.session.completed`, `customer.subscription.created|updated|deleted`, `invoice.paid`,
`invoice.payment_failed`, `customer.subscription.trial_will_end`.

- **Idempotência**: `EventoWebhookStripe.stripeEventId` `@unique`, inserido na transacção da lógica;
  reentrega → 200 `duplicado: true`.
- **Ordem (#561)**: o Stripe não garante ordem de entrega. `Assinatura.ultimoEventoStripeEm` guarda o
  `created` do último evento de estado aplicado (migração
  `20261022170000_assinatura_ultimo_evento_stripe`); a transição só escreve se a marca não for
  posterior ao evento (empates aplicam-se — `created` é ao segundo). Um evento **antigo** é registado
  (200) e ignorado; se o estado mudou entretanto, a decisão refaz-se contra o estado actual. Sem isto,
  um `subscription.updated (active)` atrasado reactivava uma subscrição já apagada.
  Seguimento (#660): o contador de *dunning* (`invoice.payment_failed`) só conta dentro da mesma trava
  e avança a marca (uma falha antiga não soma; um `invoice.paid` antigo não a apaga); um evento recente
  recusado por transição inválida (ex.: `subscription.deleted` sobre FECHADA) avança a marca na mesma; e
  na retentativa o *patch* e o aviso calculam-se a partir do estado relido (`invoice.paid` que encontra
  LEITURA grava `dataAtivacao` e avisa «Subscrição reactivada»).

| HTTP | Corpo | Quando |
|---|---|---|
| 200 | `{ data: { recebido: true, duplicado } }` | processado, duplicado ou antigo |
| 400 | `ASSINATURA_AUSENTE` / `ASSINATURA_INVALIDA` | sem cabeçalho / assinatura não confere (o Stripe não reentrega) |
| 429 | `RATE_LIMIT_EXCEEDED` | > 100/min do mesmo IP |
| 503 | `STRIPE_WEBHOOK_NAO_CONFIGURADO` | segredo em falta — 503 para o Stripe continuar a reentregar |
| 503 | `TENANT_NAO_RESOLVIDO` + `Retry-After: 30` | evento de faturação ainda sem tenant associado |
| 500 | `WEBHOOK_FALHOU` | erro no processamento (guardado em `EventoWebhookStripe.erro`; o Stripe reentrega) |

Os 5xx são deliberados: um evento perdido é um cliente que pagou e continua bloqueado. Localmente:
`stripe listen --forward-to "$ERP/api/webhooks/stripe"`.

---

## 4. Server Actions

A porta de **todas** as mutações da UI e de leituras interactivas (comboboxes remotas, KPIs). O
contrato é igual para todas; o que varia está na declaração. Convenções normativas: skill
`api-conventions`.

### 4.1 `createSafeAction` e `ActionResult<T>`

```ts
type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string; details?: unknown } };

createSafeAction({ schema, permission, revalidate, permiteEmLeitura, handler })   // de tenant
createSafeAction({ plataforma: true, schema, revalidate, handler })               // de plataforma
```

Pipeline: `requestId` → sessão (401) → permissão (403) → **Leitura** (409, depois da permissão de
propósito) → Zod (422, `flatten()` em `details`) → `runWithRequestContext` + `runWithTenantContext` →
handler → `revalidate` → `serializarDecimais`. **Nunca lança para o cliente**: um `AppError` vira
`{ ok: false, error }` com o código estável; outro erro vira `ERRO_INTERNO` com `details.traceId`. O
HTTP do `AppError` não viaja (o protocolo responde 200); o cliente decide pelo `code`.

**Actions de plataforma** (`plataforma: true`, ADR-0049): exigem o papel de realm `plataforma-admin`
numa sessão **sem tenant** (outro caso → 404), não estabelecem contexto de tenant, recusam `tenantId`
no input e registam em `AuditoriaPlataforma` (`keycloakSub`, acção, entidade, antes/depois,
`requestId`). Desde o #41 a gestão de tenants (criar, actualizar, desactivar, reactivar em
`plataforma.actions.ts`) só existe por este caminho.

### 4.2 `Decimal` na fronteira

O retorno atravessa a fronteira RSC; um `Prisma.Decimal` rebentaria a serialização **depois** do
commit. `serializarDecimais` (`src/server/serializar.ts`) converte `Decimal` → `string`
(`.toString()`) em profundidade; o tipo acompanha (`ActionResult<Serializado<T>>`). No cliente, dinheiro
devolvido por uma action é **sempre** string.

### 4.3 `permiteEmLeitura`

Com o tenant em Leitura nenhuma action corre (409), também leituras. Declaram a bandeira só:
**leituras** (`listar*`, `obter*`, `procurar*`, `gerar*` de mapas) e **as três de subscrição**
(`iniciarCheckout`, `abrirPortalCliente`, `cancelarSubscricao`) — pagar nunca se trava. O gate
`gate-leitura` recusa qualquer action **sem `revalidate`** que também não declare a bandeira.

### 4.4 Inventário

27 ficheiros em `src/server/actions/`, **455** actions (`^export const \w+ = createSafeAction`), **95**
com `permiteEmLeitura: true`, **13** de plataforma.

| Ficheiro | Actions | Leitura | Domínio |
|---|---:|---:|---|
| `beneficios` | 9 | 2 | RH — benefícios e atribuições |
| `caixa` | 10 | 5 | Caixa — sessões, sangria, reforço |
| `clientes` | 12 | 1 | Comercial — clientes, endereços, contactos |
| `comissoes` | 6 | 0 | Comercial — regras, aprovação e pagamento de comissões |
| `compras` | 25 | 3 | Compras — circuitos, requisições, cotações, pedidos, recepção |
| `contabilidade` | 43 | 15 | Finanças — PGC, diários, lançamentos, exercícios, encerramento, mapas |
| `faturacao` | 38 | 12 | Finanças — séries, facturas, NC/ND, pró-formas, pagamentos |
| `financas-iva` | 4 | 1 | Finanças — apuramento do IVA |
| `fluxo-caixa` | 9 | 3 | Finanças — DFC: rubricas, mapeamento, validação de versão |
| `fornecedores` | 14 | 1 | Compras — fornecedores, documentos, contas a pagar |
| `inventario` | 47 | 3 | Inventário — produtos, localizações, movimentos, contagens, activos |
| `notificacoes` | 3 | 4\* | Plataforma — notificações e preferências |
| `onboarding` | 3 | 3 | Plataforma — checkout, portal Stripe, cancelamento |
| `payroll` | 11 | 3 | RH — folhas, tabelas INSS/IRPS |
| `plataforma-planos` | 6 | 0 | Plataforma (`plataforma: true`) — catálogo de planos |
| `plataforma` | 15 | 0 | Tenant, configuração fiscal, utilizadores, papéis; gestão de tenants (`plataforma: true`) |
| `producao` | 22 | 5 | Produção — centros, BOM, roteiros, ordens, qualidade |
| `projetos` | 32 | 7 | Projectos — equipas, tarefas, timesheets, marcos |
| `reconciliacao` | 16 | 3 | Finanças — extractos, períodos, correspondências |
| `recrutamento` | 12 | 2 | RH — vagas, candidatos, admissão |
| `rh` | 23 | 3 | RH — colaboradores, férias, ausências, assiduidade, avaliações |
| `servicos` | 14 | 0 | Serviços — catálogo, técnicos, agendamentos, contratos |
| `tesouraria` | 6 | 4\* | Tesouraria — projecção e compromissos |
| `tickets` | 15 | 3 | Suporte — tickets, equipas, base de conhecimento |
| `transporte` | 29 | 6 | Transporte — viaturas, motoristas, documentos, actividades |
| `vendas` | 30 | 5 | Vendas — POS, terminais, encomendas, devoluções, trocas |
| `verificacao-email` | 1 | 1 | Plataforma — reenvio da verificação |

\* A contagem de `permiteEmLeitura: true` inclui ocorrências fora das declarações exportadas
(helpers/comentários) — por isso pode exceder o número de actions.

Fora do `createSafeAction`, por correrem **sem sessão**: `src/app/(auth)/auth/login/actions.ts`
(`entrarComPalavraPasse`, #657), `src/app/(auth)/auth/recuperar/actions.ts`,
`src/app/(auth)/auth/mudar-palavra-passe/actions.ts` e `src/app/registo/actions.ts`
(`registarTenantPublico` → `registarTenant()`).

---

## 5. Acrescentar um endpoint

1. Confirmar que é um Route Handler (ficheiro, webhook, cron, consumidor externo). Mutação da UI é
   Server Action.
2. `export const GET = withApi(handler, { permission, limitarExportacao?, query?, params? })`;
   `export const runtime = 'nodejs'` se tocar em PDF, S3, Stripe ou `node:crypto`.
3. Query e parâmetros com `opts.query`/`opts.params`; corpo com um schema de `src/lib/validations/`;
   ids com `idEntidade()`.
4. Permissão nova → `prisma/seed/rbac.ts` **e** `pnpm db:seed` (e migração de dados para tenants
   existentes).
5. Exportação, PDF ou mapa → `limitarExportacao: true`.
6. Sem sessão → `PUBLIC_PATHS` em `src/proxy.ts` e credencial própria.
7. `/api/cron/*` → `withCron`, `infra/local/cron/crontab`, `ROTAS_CRON` e runbook do agendador.
8. Escrita que tenha de passar em Leitura → `permiteEmLeitura: true`, justificado no PR.

## 6. Incoerências conhecidas (2026-10-24)

As da edição de 2026-09-24 foram quase todas corrigidas (#186–#201, #430, #551, #552, #575, #643, #657)
e saíram desta lista. Ficam:

- **Envelope `{ data }` não é universal**: `health`/`ready` e o contrato de `publico/registo` têm
  formato próprio (deliberado).
- **307 em vez de 401** para chamadores sem cookie (o `proxy` actua primeiro) — um consumidor
  programático tem de tratar o redireccionamento.
- **`cron/abrir-exercicio` valida `?ano` à mão** em vez de `opts.query` (400 `ANO_INVALIDO`, não 422).
- **`checksumSha256` é opcional no schema** do presign; a garantia na AWS real é a recusa do driver
  (#643), não o contrato HTTP.
- **Sem tranca entre corridas sobrepostas do mesmo cron** (`pg_try_advisory_lock` no `withCron`,
  #572) — o Railway não sobrepõe corridas, mas uma retentativa após 5xx pode.
- **`apps/site` ainda lê o primeiro `x-forwarded-for`** no seu limitador (`apps/site/src/lib/rate-limit.ts`;
  #661) — o ERP já lê pela direita.
- `faturacao:ver` e `faturacao:leitura` coexistem no catálogo; o PDF da factura exige a segunda.
