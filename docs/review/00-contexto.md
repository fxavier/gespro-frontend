# 00 — Contexto da revisão técnica

- **Data:** 2026-12-06
- **Commit revisto:** `d7a2b3a7` (main)
- **Âmbito:** monorepo inteiro. O foco é `apps/erp`; `apps/site`, `packages/*` e `infra/` também entram.
- **Fora de âmbito:** `wt/`, que guarda 30 worktrees fantasma anteriores ao monorepo e está no `.gitignore`.
- **Modo:** só leitura. Os únicos ficheiros criados estão em `docs/review/`.

## 1. Stack e versões

| Camada | Tecnologia | Versão (fonte) |
|---|---|---|
| Runtime | Node.js | 24.17 no host; o CI testa em 22 (`.github/workflows/ci.yml`, `NODE_VERSION`) |
| Gestor / monorepo | pnpm + Turborepo | pnpm 12.8.1 (`package.json#packageManager`), turbo ^2.5.8 |
| Framework web | Next.js (App Router, Turbopack, `output: 'standalone'`) | 16.4.6 (`apps/erp/package.json`) |
| UI | React 19, Tailwind 4, shadcn/Radix | `^19`, `^4` |
| Linguagem | TypeScript | `^5` |
| ORM / BD | Prisma 7 (driver-adapter `@prisma/adapter-pg`) + PostgreSQL 17 | `^7.8.0`; 68 migrações em `apps/erp/prisma/migrations/` |
| Validação | Zod 4 + `@hookform/resolvers` 5 | `^4.6.7` |
| Sessão | Auth.js (`next-auth`) sobre Keycloak 26.7 | `5.0.0-beta.32` (beta) |
| Pagamentos | Stripe | `^22.3.2` |
| Cache / rate-limit | Valkey (ioredis) | `^5.6.1` |
| Armazenamento | S3 / MinIO (`@aws-sdk/client-s3`) | `^3.940.0` |
| Observabilidade | OpenTelemetry → otel-lgtm (Grafana) | `@opentelemetry/api` 1.10.0 |
| Testes | Vitest 4, Playwright 1.61, Testcontainers, k6 (imagem Docker) | — |
| Produção | Railway (ADR-0050); Terraform AWS só para o bucket de documentos | `infra/railway/`, `infra/storage-prod/` |

## 2. Módulos e bounded contexts

O sistema é um monólito modular. O schema Prisma está repartido por domínio em `apps/erp/prisma/schema/*.prisma`:

| Domínio (schema) | Serviços (`src/server/services/`) | Exemplos |
|---|---|---|
| `tenant`, `auth`, `plataforma` | `plataforma/` | Tenant, utilizadores/RBAC, Assinatura, Plano, PlanoModulo/ModuloTenant, notificações, auditoria |
| `comercial` | `comercial/` | Clientes, vendas, POS, encomendas, devoluções, trocas, comissões |
| `compras` | `compras/` | Requisições, procurement, fornecedores, serviços, contas a pagar |
| `inventario` | `inventario/` | Produtos, stock, contagem, activos, amortização, manutenção |
| `financas` | `financas/` | Caixa, contabilidade PGC-NIRF, faturação, séries, exercícios/períodos, IVA, tesouraria, DFC |
| `reconciliacao` | `reconciliacao/` | Reconciliação bancária |
| `pessoas-projetos` | `pessoas-projetos/` | RH, payroll (INSS/IRPS), recrutamento, benefícios, projetos, produção |
| `operacoes` | `operacoes/` | Transporte, tickets/SLA |

Por cima dos domínios há uma camada transversal de 15 **módulos comerciais** (`src/lib/modulos.ts`, ADR-0051). A permissão efectiva é papel ∩ módulo.

## 3. Fluxos principais

- **Leitura de página:**
  1. Server Component;
  2. `exigirPermissaoPagina`;
  3. serviço dentro de `runWithTenantContext`.
- **Mutação:**
  1. Client Component;
  2. Server Action com `createSafeAction`, que encadeia sessão → Leitura → módulo → permissão → Zod → contexto de tenant;
  3. serviço;
  4. `ActionResult`.
- **API, export, webhook e cron:** Route Handlers com `withApi`. Há 29 `route.ts` em `src/app/api/`.
- **Transacções entre domínios:** funções de contrato dentro da mesma `$transaction`. Exemplos: venda POS → stock + caixa + documento + lançamento; recepção → stock + conta a pagar; factura → contabilidade.
- **Registo público e self-service:**
  1. `/registo` (Turnstile);
  2. provisionamento do tenant + Keycloak;
  3. Trial;
  4. checkout Stripe;
  5. webhook;
  6. Assinatura.

## 4. Integrações externas

| Integração | Onde | Notas |
|---|---|---|
| Keycloak (OIDC + Direct Access Grant + Admin API) | `src/server/auth/keycloak.ts`, `direct-grant.ts`, `src/lib/auth.ts` | O ecrã de login é do ERP (ADR-0029) |
| Stripe (checkout, portal, webhook) | `src/server/billing/stripe-client.ts`, `src/app/api/webhooks/` | O Stripe é a fonte de verdade do valor cobrado (ADR-0009); ADR-0052 por implementar |
| SMTP | `src/server/email/smtp.ts` (porta `EmailProvider`, com `noop`) | Padrão persistir-depois-enviar |
| S3 / MinIO | `@aws-sdk/client-s3` | Bucket com Object Lock (ADR-0050 §2) |
| Valkey | Rate limit (ADR-0014) | Obrigatório em produção (#552) |
| Cloudflare Turnstile | `src/server/security/captcha.ts`, `/registo` | Anti-abuso (ADR-0016) |
| Plausible | `src/server/analytics/plausible.ts` | — |
| OTLP | `instrumentation.ts`, `src/server/observability/` | Issues #692 e #693 abertas |

## 5. Identidade e autorização

- **Identidade:** realm Keycloak `gespro` (`infra/keycloak/realm-gespro.json`). O `User.keycloakSub` liga a identidade ao utilizador local. A sessão é do Auth.js (JWT) e é re-resolvida no intervalo do ADR-0011.
- **Autorização:** RBAC por tenant. O catálogo de permissões e os papéis ADMIN, GESTOR, FINANCEIRO, OPERADOR e LEITURA estão em `prisma/seed/rbac.ts`. A permissão efectiva (papel ∩ módulo) é lida por pedido.
- **Modo de Leitura:** uma Assinatura fora de TRIAL/ATIVA passa a LEITURA. Os pipelines recusam escritas com `ACESSO_LEITURA`.
- **Administrador de plataforma:** papel de realm `plataforma-admin`, com sessão sem tenant, área `/plataforma` e trilho próprio em `AuditoriaPlataforma`.
- **Perímetro:** `src/proxy.ts` define os `PUBLIC_PATHS`, a CSP com nonce (report-only por omissão), HSTS e os restantes cabeçalhos. O CORS funciona por allowlist.

## 6. Tenancy

- **Modelo:** base partilhada, com isolamento por linha (`tenantId`).
- **Extensão Prisma:** `src/server/db/tenant-extension.ts` usa `AsyncLocalStorage`. Injecta o `tenantId` em `create`/`findMany`/etc. **Não** o faz em `findUnique`/`update`/`delete`/`upsert`; aí são os serviços que filtram, por regra documentada. O client cru `prismaBase` não tem extensão nenhuma.
- **Isolamento:** não há RLS no Postgres. Uma leitura cross-tenant deve devolver 404.

## 7. Fontes de requisitos

- `.kiro/specs/01-…` a `26-…`, cada uma com `requirements.md`, `design.md` e `tasks.md`.
- `docs/decisions/`: 54 ADRs, com índice em `README.md`.
- `docs/handoff/` (contratos e handoffs) e `docs/status.md` (estado e dívida).
- `CONTEXT.md` (glossário).
- `docs/manual/` (manual do utilizador).
- Skills normativas em `.claude/skills/`.
- **Contratos OpenAPI/AsyncAPI:** não existem.

## 8. Sinal objectivo (ferramentas)

Ver a secção «Resultados» abaixo, preenchida com o output real (os ficheiros brutos ficaram em `docs/review/.sinais/`, só locais e não versionados).
Ferramentas ausentes no host: `trivy`, `semgrep`, `osv-scanner`, `k6` (só por imagem Docker), `psql`. Presente: `gitleaks`.

### Resultados (corrida local de 2026-12-06, commit `d7a2b3a7`)

| Ferramenta | Resultado | Leitura |
|---|---|---|
| `prisma validate` | válido | — |
| `tsc --noEmit` | **28 erros** (`.sinais/tsc.txt`); 2.ª corrida igual | Todos dizem que modelos/campos não existem no cliente Prisma (`moduloTenant`, `planoModulo`, `compromissoTesouraria`…) ou que faltam tipos OTel. O **cliente gerado local está desactualizado** face ao schema (o enum não tem `TROCA`, o DMMF diverge). Não corri `prisma generate`, porque escreve em `node_modules`. A CI do `main` em `decd5230` (#702) passou o mesmo `tsc`. **Não é achado**; registado como limitação. |
| `eslint .` | 0 erros, **114 avisos** | Sem tecto de avisos: ver ARQ-01. |
| `pnpm gates` | todos verdes | — |
| `vitest run --coverage` | 5321 ✓ · **13 ✗** (15 ficheiros) · 57 skip | As falhas são do mesmo cliente desactualizado (`Invalid prismaBase.*` invocation, enum sem `TROCA`, autoteste do duplo vs DMMF) e de testes contra a base local (golden/sentinela). Há também 1 timeout conhecido (`extracto.parser`, máquina carregada). A cobertura não foi emitida porque a corrida falhou. |
| `pnpm audit --prod` | 86 (36 high · 44 moderate · 6 low) | SEC-07 |
| `pnpm audit` (com dev) | 161 (1 critical · 76 high · 71 moderate · 13 low) | SEC-07; a critical está só em dev |
| `gitleaks` (histórico) | 10 | Todos falsos positivos (valores de teste, `PLACEHOLDER`, SHA num patch, sessão expirada); ver ISSUES.md §Falsos positivos |
| `gitleaks` (árvore `apps/`) | 59 | 54 em `.next/` (artefactos de build não versionados), 5 em testes/E2E/`playwright` (os mesmos valores de teste). Falsos positivos. |
