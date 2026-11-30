# 1. Visão geral

> **Estado a 2026-10-24** — `origin/main` em `c00b3e28` (PR #671). Documento regenerado a cada fecho de
> *wave* (ADR-0023 §4). Se contradisser o código, o código ganha — e abre-se nota em
> [`status.md`](../status.md).

## O que é

O GestPro é um ERP **SaaS multi-tenant** para PME moçambicanas: compras, fornecedores, inventário e
activos, vendas e POS, faturação, contabilidade PGC-NIRF (Decreto 70/2009) com IVA, encerramento do
exercício e DFC, caixa e tesouraria, reconciliação bancária, recursos humanos com payroll (INSS/IRPS),
projectos, produção, transporte e suporte. Moeda MZN, fuso `Africa/Maputo`, validações NUIT/BI, UI
inteira em português de Portugal.

Cada empresa cliente é um **tenant**: fronteira de isolamento de todos os dados de negócio. O acesso é
governado por uma **Assinatura** (trial → activa → Leitura durante 30 dias → fechada) sobre um **Plano**
do catálogo, e a autenticação é delegada no **Keycloak**. Acima dos tenants existe o **administrador de
plataforma** (papel de realm `plataforma-admin`, sessão sem tenant), que gere tenants e o catálogo de
planos em `/plataforma` ([ADR-0049](../decisions/ADR-0049-catalogo-planos-administrador-plataforma.md)).

![Diagrama de contexto (C4 — nível 1)](../diagramas/01-contexto.png)

*Fonte editável: [`diagramas/01-contexto.drawio`](../diagramas/01-contexto.drawio). Caixas a tracejado
(destino OTLP, monitor externo) são decisões abertas do ADR-0050 (D4, D5).*

## Números que ajudam a calibrar

Contados em `c00b3e28`; recontam-se com os comandos indicados.

| | | Como se conta |
|---|---|---|
| Aplicações | 2 — `apps/erp` (produto) e `apps/site` (marketing + funil) | `ls apps` |
| Pacotes partilhados | 3 — `brand`, `eslint-config`, `tsconfig` | `ls packages` |
| Páginas do ERP | 434 `page.tsx` | `find apps/erp/src/app -name page.tsx` |
| Modelos Prisma | 192, em 10 ficheiros de schema (+ `schema.prisma` com o gerador) | `grep -c '^model ' prisma/schema/*.prisma` |
| Permissões / papéis de sistema | 314 / 5 (ADMIN, GESTOR, FINANCEIRO, OPERADOR, LEITURA) | `PERMISSIONS` e `SYSTEM_ROLES` em `prisma/seed/rbac.ts` |
| Server Actions | ~461, em 28 ficheiros | `createSafeAction(` em `src/server/actions` |
| Route Handlers | 29 (ver [API](05-api.md)) | `find src/app/api -name route.ts` |
| ADRs | 52 ficheiros, até ao ADR-0050 (três colidem no nº 0005 — citam-se `ADR-0005-a/-b/-c`) | [`decisions/README.md`](../decisions/README.md) |

## Estado de produção

**Fornecedor escolhido, nunca exercido.** O ADR-0026 adiou a escolha; o
[ADR-0050](../decisions/ADR-0050-producao-no-railway.md) (**Proposto**, 2026-10-22) fixa-a: produção num
projecto **Railway** em `europe-west4-drams3a` (Amesterdão), com Postgres gerido (PITR) para o ERP e outro
para o Keycloak, Keycloak atrás de uma borda Caddy (`keycloak-borda`), Valkey para o rate-limit, cinco
serviços `cron-<rota>` como agendador, e documentos num bucket **AWS S3** (UE) com Object Lock, provisionado
pelo único módulo Terraform que se mantém (`infra/modules/storage`). O IaC do Railway vive em
`.railway/railway.ts` (ERP) e `infra/railway/` (serviços de apoio).

O runbook [`deploy-railway.md`](../runbooks/deploy-railway.md) diz-o sem rodeios: **nada correu ainda contra
uma conta Railway**; os passos `[HUMANO]` (conta, domínio, DNS, credenciais, primeiro deploy) são os que
transformam o IaC em garantia. Até lá a referência continua a ser o **ambiente local**
(`docker compose --profile full`), que materializa as mesmas capacidades. Topologia, deploy e alertas:
[Operação](06-operacao.md).

Decisões abertas que condicionam a produção (ADR-0050 §Riscos): **D1** residência dos dados fora de
Moçambique (parecer jurídico pendente, junto com o #55); **D3** janela de PITR do plano Railway; **D4**
destino OTLP; **D5** mecanismo dos alertas de `/api/ready` e do agendador.

A maioria dos ADRs da Wave 8 em diante está `Proposto`. Passar um ADR a `Aceite` é um acto humano.

## Stack

Versões confirmadas em `apps/erp/package.json`, `Dockerfile` e `docker-compose.yml`.

| Camada | Tecnologia |
|---|---|
| Runtime | Node 22 LTS (`node:22.23.4-alpine`, fixado por digest no `Dockerfile`; imagem construída no CI, #577) |
| Web | Next.js **16.4.1** (App Router, Turbopack, `output: 'standalone'`; inclui as correcções GHSA-2464-fhr4-w9xw e GHSA-673q-mjm6-r5xr), React 19, TypeScript 5 |
| Validação | Zod **4** (`^4.6.7`) — mesmo schema no formulário (`zodResolver`) e na Server Action |
| UI | Tailwind 4, shadcn/Radix, `packages/brand` (tokens únicos), `react-hook-form` 7 |
| Dados | PostgreSQL 17, Prisma **7.8** (schema multi-ficheiro, `@prisma/adapter-pg`) |
| Identidade | Keycloak **26.7.0** + Auth.js v5 (`next-auth@5.0.0-beta.32`, sessão JWT) |
| Cache / limites | Valkey 8 (`ioredis`) — obrigatório em produção (#552) |
| Documentos | `@react-pdf/renderer` 4 (runtime Node); CSV/XLSX (`exceljs`) com `Decimal` sem perdas |
| Armazenamento | API S3 (`@aws-sdk/client-s3`): MinIO local, AWS S3 em produção |
| Pagamentos SaaS | Stripe (`stripe@22`, USD, [ADR-0009](../decisions/ADR-0009-moeda-faturacao-saas.md)) |
| Anti-abuso | Cloudflare Turnstile no registo público (`CAPTCHA_PROVIDER`, [ADR-0016](../decisions/ADR-0016-anti-abuso-registo.md)) |
| E-mail | SMTP via `nodemailer` 10 (Mailpit local) |
| Observabilidade | pino 10, OpenTelemetry (`sdk-node`), `prom-client` 15 |
| Testes | Vitest 4 + fast-check 4, Testcontainers 10, Playwright 1.61 + axe, k6 |
| Monorepo | pnpm 12 workspaces + Turborepo 2 |

## Casos de uso

![Casos de uso por actor](../diagramas/09-casos-de-uso.png)

*Fonte: [`diagramas/09-casos-de-uso.drawio`](../diagramas/09-casos-de-uso.drawio). O detalhe funcional de
cada caso de uso está no [manual de utilizador](../manual/README.md).*

## Onde continuar

- Como as peças encaixam: [Arquitectura](02-arquitectura.md)
- O que está onde nos dados: [Domínios e dados](03-dominios-e-dados.md)
- Quem pode o quê: [Segurança e identidade](04-seguranca-e-identidade.md)
- Como se põe em produção e se opera: [Operação](06-operacao.md)
- O que está partido hoje: [Lacunas conhecidas](08-lacunas-conhecidas.md)
