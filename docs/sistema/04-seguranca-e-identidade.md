# 4. Segurança e identidade

> **Estado a 2026-10-24** — `origin/main` em `c00b3e28`.

Princípio: **o Keycloak responde «quem és»; o Postgres responde «o que podes»**
([ADR-0011](../decisions/ADR-0011-fronteira-autorizacao.md)).

## Autenticação

![Sequência — início de sessão](../diagramas/07-sequencia-login.png)

*Fonte: [`diagramas/07-sequencia-login.drawio`](../diagramas/07-sequencia-login.drawio).*

- **Ecrã de login próprio** por Direct Access Grant (`grant_type=password`, segredo do cliente só no
  servidor — `src/server/auth/direct-grant.ts`, [ADR-0029](../decisions/ADR-0029-login-no-erp-direct-grant.md)).
  Decisão tomada **contra** a RFC 9700 §2.4, conscientemente: perde-se federação/SSO empresarial, MFA
  fica reduzida a OTP, e a protecção anti-força-bruta do Keycloak vê o IP do servidor — daí o limitador
  próprio. Se SSO ou WebAuthn voltarem a ser requisito, é este ADR que se substitui.
- **Login por Server Action** (`src/app/(auth)/auth/login/actions.ts`, #657): `entrarComPalavraPasse`
  chama o `signIn` do Auth.js **no servidor**. Elimina a corrida do token CSRF do cliente (`GET
  /api/auth/csrf` concorrente com `GET /api/auth/session` emitia tokens diferentes → `MissingCSRF` com
  credenciais certas). A protecção de origem passa a ser a das Server Actions do Next. O mesmo padrão
  serve o registo e a mudança de palavra-passe, que não passam pelo `createSafeAction` (ainda não há
  sessão). Recusas viajam no `code` do `CredentialsSignin` (`MotivoRecusaLogin`); um destino ilegível
  conta como falha (*fail-closed*). Em `next dev`, `logging.serverFunctions: false` impede que as
  palavras-passe dos argumentos acabem nos logs.
- **Limitador de tentativas** por IP **e** por conta (`loginLimiter`, `src/lib/auth.ts`); excedido, a
  resposta é a mesma de credenciais erradas. As falhas do Keycloak contam, excepto «indisponível».
- **Destino depois do login** (#551): `destinoSeguro()` (`src/lib/destino-seguro.ts`), usado no formulário
  e no `src/proxy.ts`, só aceita caminho relativo da mesma origem — recusa `//host`, `/\host`, formas
  percent-encoded e pathnames que resolvem para `//`; omissão `/dashboard`. Fecha o *open redirect* por
  `callbackUrl`. O formulário faz carregamento completo (`location.assign`), não `router.push`.
- Realm único `gespro` para todos os tenants ([ADR-0010](../decisions/ADR-0010-keycloak-fornecedor-identidade.md));
  versionado em `infra/keycloak/realm-gespro.json` (`verifyEmail: false` obrigatório — ADR-0031 §2-ter).
  Produção importa uma variante **sem** os utilizadores de demonstração (ADR-0050 §3, #572).
- **Uma Identidade pertence a exactamente um tenant**; o e-mail é único em todo o sistema. Uma identidade
  preexistente no realm **nunca se reaproveita**: `garantirUtilizador` devolve `criado: false` e quem o
  recebe recusa com `EMAIL_JA_REGISTADO` antes de escrever o que quer que seja (#549). Excepção única
  (#581): no registo público, a retoma de uma `Idempotency-Key` com o **mesmo corpo** (fingerprint com a
  palavra-passe) reclama a identidade que a tentativa anterior criou, se o `sub` devolvido for o gravado
  em `ChaveIdempotencia.keycloakSubCriado`. Órfã sem retoma possível: runbook
  [`identidade-orfa-registo.md`](../runbooks/identidade-orfa-registo.md).
- Primeiro acesso: registo self-service com entrada imediata e e-mail por confirmar
  ([ADR-0031](../decisions/ADR-0031-entrada-imediata-registo-publico.md)); convite por e-mail; ou
  palavra-passe atribuída com troca obrigatória ([ADR-0030](../decisions/ADR-0030-palavra-passe-inicial-atribuida.md)).
  Se o e-mail do convite falhar, **Reenviar convite** na ficha do utilizador volta a enviá-lo enquanto a
  identidade tiver `VERIFY_EMAIL`/`UPDATE_PASSWORD` por cumprir; conta para o limite de convites (#583,
  adenda ao ADR-0013).
  Recuperação de palavra-passe self-service (`/auth/recuperar`) leva o browser ao domínio público do
  Keycloak.
- E-mail por confirmar bloqueia **emitir documentos fiscais e convidar colegas**
  (`exigirEmailConfirmadoParaEmitir`; no POS, na abertura da sessão). Ligação de confirmação assinada com
  `EMAIL_VERIFY_SECRET`, sem estado, válida 24 h (`src/server/auth/ligacao-verificacao.ts`).
- **Sessão**: cookie Auth.js (JWT) com `maxAge` = *SSO Session Max* do realm (`KEYCLOAK_SSO_MAX_SECONDS`,
  omissão 12 h). Dentro do JWT, `resolverEm` força a **re-resolução a cada 15 min** (utilizador, papéis,
  permissões, estado de acesso): revogar papel, desactivar utilizador ou fechar subscrição produz efeito em
  **≤ 15 min** sem novo login.
- Acesso de suporte: o pessoal GestPro não tem identidade nos tenants; cria-se uma temporária por
  incidente (parecer jurídico pendente, #55).

## Keycloak

| Controlo | Estado | Fonte |
|---|---|---|
| Eventos de autenticação | `eventsEnabled` com **22 tipos** (login, credenciais, `EXECUTE_ACTION_TOKEN`, bloqueios por força-bruta…), retenção 90 dias; `adminEventsEnabled` **sem** detalhes (os corpos têm dados pessoais); listener `jboss-logging` | `realm-gespro.json`, teste `realm-eventos.test.ts`, adenda ao ADR-0011 (#54) |
| Força-bruta | `bruteForceProtected` ligado | `realm-gespro.json` |
| Consola de administração | **Não pública.** O serviço `keycloak` não tem domínio; o `keycloak-borda` (Caddy) só deixa passar `/realms/gespro/*` e `/resources/*`. A consola abre-se por **túnel SSH** (`KC_HOSTNAME_ADMIN=http://localhost:18080`, `ssh -L`) | ADR-0050 §3 (D2, #664), `infra/railway/keycloak-borda/`, runbook [`deploy-railway`](../runbooks/deploy-railway.md) |
| ERP → Keycloak | Rede privada (`KEYCLOAK_ISSUER_INTERNO`); issuer público só para o browser | ADR-0050 §3 |
| Base de dados | `keycloak-db` própria, PITR, restauro para o mesmo instante que o `erp-db` | ADR-0050 §1, [ADR-0020](../decisions/ADR-0020-continuidade-recuperacao.md) |

## Autorização

- Catálogo de **314 permissões** (`modulo:accao[:sub]`) e 5 papéis de sistema em
  `apps/erp/prisma/seed/rbac.ts`, versionado com o código. Papéis por tenant (`Role`, `isSystem`), com
  papéis personalizados possíveis. Uma permissão nova só chega aos tenants existentes com `pnpm db:seed`
  (aditivo) ou migração que a ligue.
- Aplicação no **servidor**: cada Server Action declara `permission`; cada Route Handler declara a sua no
  `withApi`; cada módulo do dashboard tem guarda de consulta no `layout.tsx`
  (`exigirPermissaoPagina`). A barra lateral e as guardas partilham `PERMISSAO_POR_ROTA`
  (`src/lib/permissoes-rotas.ts`, #76) — só com códigos do catálogo (um código inexistente esconderia a
  rota a todos, como acontecia às Compras).

| Papel | Âmbito (derivado de `ROLE_PERMISSIONS`) |
|---|---|
| ADMIN | Tudo no tenant |
| GESTOR | Tudo excepto: permissões e integrações, `core_tenancy:configurar`, plano de contas, fecho e reabertura de período, **abrir/encerrar/reabrir exercício e aplicar resultado**, declaração de IVA, estorno de lançamentos, configuração/validação da DFC, séries, apagar colaboradores, `ativos:admin` |
| FINANCEIRO | `financas:*` (incl. **abrir exercício**, #143) excepto reabrir período, encerrar/reabrir exercício, aplicar resultado e validar a DFC; `faturacao:*`, `caixa:*`, `analytics:*`, `rh:payroll:*`, pagamentos e contas a pagar a fornecedores; leituras |
| OPERADOR | Leituras (sem utilizadores, auditoria, DFC nem exportação de mapas financeiros) + inventário (sem `inventario:admin` nem aprovar discrepâncias), produção, transporte, tickets, POS, caixa operacional, serviços, criar/submeter requisições e recepções, vendas básicas, `ativos:write`, self-service RH |
| LEITURA | Só consulta e exportação |

## Administrador de plataforma

Pessoal GestPro que gere **tenants e o catálogo de planos** — não é um papel de tenant
([ADR-0049](../decisions/ADR-0049-catalogo-planos-administrador-plataforma.md) §5, `CLAUDE.md`).

- Papel de realm Keycloak `plataforma-admin`; a sessão é **sem `tenantId`** e o proxy leva-a para
  `/plataforma`. Uma sessão **com** tenant nunca tem `plataformaAdmin`, mesmo que a identidade tenha o papel
  (`auth.ts` descarta-o; #549).
- Guardas: `exigirPlataformaAdmin()` (`src/server/auth/plataforma-admin.ts`) nos Server Components e
  `createSafeAction({ plataforma: true })` nas actions — ambas devolvem **404** (a área não se revela) e
  recusam `tenantId` no input.
- **Gestão de tenants é só de plataforma** (#41): `criar/actualizar/desactivar/reactivarTenant` eram
  `core_tenancy:configurar`, que o ADMIN de qualquer tenant tem — um cliente podia desactivar outro. Regra
  geral: uma action que recebe o id de um tenant do cliente é de plataforma.
- Trilho próprio: `AuditoriaPlataforma` (acção `CRIAR`/`ACTUALIZAR`/`ARQUIVAR`/`DESARQUIVAR`/`APAGAR`,
  `keycloakSub`, antes/depois, `requestId`), escrito à mão na mesma transacção
  (`tenant-admin.service.ts`, `plano-admin.service.ts`).

## Isolamento entre tenants

Ver [Domínios e dados § Multi-tenancy](03-dominios-e-dados.md#multi-tenancy). Resumo: contexto por
`AsyncLocalStorage`, `tenantId` nunca do cliente, filtros explícitos nos métodos não-scoped e em `$queryRaw`,
404 em acesso cruzado, prefixo de tenant nas chaves de armazenamento. Cada revisão de *wave* procura
activamente fugas cross-tenant; as mais recentes fechadas: #41 (gestão de tenants), #550 (manutenção de
activo aceitava activo e peças de outro tenant), #865 e #659.

- **#865** — documentos de viatura e motorista só registam um anexo cuja key esteja na pasta do próprio
  registo (`keyDoRecurso`, senão `STORAGE_KEY_OUTRO_REGISTO`); o documento de activo confirma que o activo é
  do tenant antes de o criar (404).
- **#659** — a contagem do inventário físico recusa uma `localizacaoEncontradaId` de outro tenant (404); a
  reconciliação ignora as que contagens antigas tenham deixado, em vez de mover o activo para lá; o abate e o
  arquivo de activo filtram por `tenantId` na leitura e na escrita. Segunda parte: todas as FKs que o
  inventário recebe do cliente (manutenção — técnico, responsável, fornecedor; activo — categoria, local,
  fornecedor, responsável, departamento, projecto; categoria-mãe; categoria do produto; local-mãe e
  responsável da localização; produto/variante/local da entrada de stock; local, categoria e responsável da
  contagem; locais, categorias, responsável e equipa do inventário físico; «confirmada por» da movimentação)
  passam por `exigirReferenciasDoTenant` (`services/inventario/referencias-tenant.ts`), que conta
  `{ id, tenantId }` no modelo de destino e devolve 404. As escritas por id do domínio levam `tenantId` no
  `where` mesmo quando uma leitura scoped as precede.

Padrão destas correcções: um id que vem do cliente e aponta para outra entidade confirma-se com
`findFirst({ id, tenantId })` antes de gravar; dados antigos já gravados não se apagam — quem os lê ignora-os.

## Modo de Leitura

`createSafeAction` e `withApi` recusam escritas com `ACESSO_LEITURA` quando a assinatura está em
`LEITURA`. Leituras declaram `permiteEmLeitura: true` (imposto por `gate-leitura`). Pagar e exportar
nunca se travam ([ADR-0032](../decisions/ADR-0032-aplicacao-da-leitura.md)).

## Defesas HTTP

| Controlo | Implementação |
|---|---|
| Headers | `src/proxy.ts` é o dono único: CSP com nonce por pedido (aplicada com `CSP_ENFORCE=true` em produção e na pilha local, #739; relatórios em `/api/csp-report`; excepção para o Turnstile em `/registo`; **nenhuma página é estática** — o nonce não cabe em HTML prerendered, e o job `build` do CI falha com uma página no `prerender-manifest.json`, [ADR-0053](../decisions/ADR-0053-csp-nonce-sem-paginas-estaticas.md), #61), HSTS, `X-Frame-Options`, `nosniff`, Referrer-Policy, Permissions-Policy |
| Rotas públicas | `PUBLIC_PATHS` em `src/proxy.ts`: `/auth/`, `/api/auth/`, probes, `/api/publico/*`, webhooks, `/api/cron/` (com segredo próprio) |
| CORS | Allowlist `ALLOWED_ORIGINS`; nunca wildcard |
| IP do cliente | `ipDoCliente()` (`src/server/security/ip-cliente.ts`, #552): `X-Forwarded-For` lido **pela direita**, descontando `TRUSTED_PROXY_HOPS` (omissão 1); `x-real-ip` só sem XFF. Substituiu seis leituras do primeiro valor (forjável) em login, registo, recuperação, verificação de e-mail e webhook. O site de marketing aplica a mesma regra (e a mesma variável) no limite do formulário de contacto — `identificarCliente()`, `apps/site/src/lib/rate-limit.ts` (#661) |
| Limitação de tráfego | Porta com adaptador memória ou Valkey ([ADR-0014](../decisions/ADR-0014-cache-e-rate-limit-distribuido.md)). **Em produção o Valkey é obrigatório** (`verificarDriverRateLimit`, `src/server/security/arranque-rate-limit.ts`): sem `RATE_LIMIT_DRIVER=valkey` e `VALKEY_URL`, a instrumentação falha e **todos os pedidos respondem 500**, `/api/health` incluído — é o health check que impede a instância de entrar ao serviço. Excepção explícita `RATE_LIMIT_MEMORIA_EM_PRODUCAO=1` só no `perf.yml`. Detalhe em [API §1](05-api.md) |
| Anti-abuso no registo | Campo-armadilha + rate-limit + Cloudflare Turnstile (`CAPTCHA_PROVIDER`; `none` é recusado em produção — *fail-closed*) ([ADR-0016](../decisions/ADR-0016-anti-abuso-registo.md)) |
| Uploads | POST assinado com `content-length-range` e **SHA-256 do ficheiro** na política; o driver `s3` recusa assinar sem checksum na AWS real (#575, #643) |
| Webhooks Stripe | Assinatura verificada; idempotência por `EventoWebhookStripe`; eventos aplicados por ordem de `created` (#561); transições de assinatura por compare-and-set; eventos não resolvidos → 503 para o Stripe reentregar |
| Segredos | Zero no repositório; `.env` local não versionado; em produção variáveis seladas do Railway |
| Métricas | `/api/metrics` exige `Authorization: Bearer <METRICS_SECRET>` e **recusa (503) sem a variável** (*fail-closed*, #191) |
| Dependências | Next 16.4.1 corrige GHSA-2464-fhr4-w9xw e GHSA-673q-mjm6-r5xr (RCE) |

## Auditoria

| Trilho | O quê | Onde |
|---|---|---|
| `AuditLog` (por tenant) | Automático em escritas **singulares** de modelos em `AUDIT_MODELS` (quem, quando, antes/depois). `upsert`/`*Many` **não** são auditados: escritas que têm de ficar no trilho usam `findFirst` + operação singular. Gravado na mesma transacção, com `requestId` e `keycloakSub`, e com NIB, BI, NUIT, NISS e salários redigidos | `src/server/db/audit-extension.ts`; consulta em `/core-tenancy/auditoria` e `GET /api/audit` |
| `AuditoriaPlataforma` (global) | Acções do administrador de plataforma (tenants, planos) | Ver acima |
| Eventos do Keycloak | Autenticação e administração (90 dias) | Realm `gespro` |
| Documentos financeiros | Append-only; estorno/nota em vez de `UPDATE` | [ADR-0015](../decisions/ADR-0015-auditoria-documentos-financeiros.md) |

O `AuditLog` é append-only na base (#749): triggers recusam `UPDATE`, `DELETE` e `TRUNCATE`. Só o expurgo de um tenant
nunca verificado (`apagarTenantEmTx`) abre uma passagem, para o `DELETE` desse tenant e até ao fim da transacção. Isto
protege contra erros e contra a aplicação; não protege contra quem é dono da base. O `AuditoriaPlataforma` não tem esta
protecção.

Os dados que o titular pode mandar apagar não entram no trilho: `Candidato`, `Candidatura`, `Entrevista` e
`DocumentoColaborador` estão fora de `AUDIT_MODELS` de propósito (#750). O serviço regista a eliminação só com ids e
contagens. Ver [purga-dados-pessoais](../runbooks/purga-dados-pessoais.md).

## Riscos em aberto

| Risco | Impacto | Mitigação actual / próximo passo |
|---|---|---|
| Direct grant (RFC 9700) | Sem SSO/WebAuthn | Limitador próprio por IP e conta; reavaliar ao primeiro cliente que exija SSO |
| CSP em report-only (resolvido no #739) | XSS não bloqueado pelo browser | `CSP_ENFORCE=true` no Railway e na pilha local; violações em `/api/csp-report` |
| Produção nunca exercida | Consola do Keycloak, borda e `X-Forwarded-For` só provados localmente | Provas `[HUMANO]` do runbook `deploy-railway` (`/admin` pelo domínio público não pode devolver a consola; XFF forjado não chega aos eventos) |
| Credencial AWS da app por chave estática | Não cumpre o ADR-0022 §3 (federação) | Utilizador IAM dedicado, política mínima sem `BypassGovernanceRetention`, rotação `[HUMANO]` até haver OIDC Railway→AWS (ADR-0050 §2) |
| Residência dos dados na UE (D1) | Conformidade com a Lei 3/2017 e Convenção de Malabo não verificada | Parecer jurídico (#55, ADR-0050 §Riscos) |
| Destino OTLP e alertas por decidir (D4, D5) | Incidentes de segurança sem alerta | ADR-0050 §7 |
