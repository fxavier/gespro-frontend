# 7. Desenvolvimento

> **Estado a 2026-10-24** — `origin/main` em `c00b3e2`. Este capítulo resume e encaminha; as fontes
> normativas são o [`CLAUDE.md`](../../CLAUDE.md) (regras invioláveis, comandos, armadilhas),
> o [`Usage.md`](../../Usage.md) (cadeia ideia → ADR → tickets → código) e as skills em
> `.claude/skills/*`. Em conflito, ganham elas.

## Arranque

Requisitos: Node 22 LTS (o mesmo da imagem), pnpm 12 (`packageManager` fixado), Docker.

```bash
pnpm install                       # sem TTY: CI=true pnpm install
docker compose up -d               # Postgres 17 (porta 5432, WAL arquivado) + Keycloak 26.7 (realm gespro)
pnpm db:migrate:dev                # só em terminal interactivo; em CI/scripts: npx prisma migrate deploy
pnpm db:seed                       # tenant demo + dados dos domínios + exercício
pnpm dev                           # ERP em http://localhost:3000 (Turbopack)
pnpm dev:site                      # site de marketing em http://localhost:3100
```

Utilizadores do seed: `admin@demo.mz` / `demo1234` (e `gestor@`, `financeiro@`, `operador@`,
`leitura@`). Administrador de plataforma: `plataforma@gespro.mz` (só no realm de desenvolvimento).
Pilha completa igual à de produção: [Operação › Ambiente local](06-operacao.md#ambiente-local-de-referência).

## Estrutura

```
apps/erp/                    ERP (Next 16.4, React 19, Prisma 7, Auth.js 5 beta, Zod 4)
  prisma/schema/             11 ficheiros (auth, comercial, compras, financas, inventario, operacoes,
                             pessoas-projetos, plataforma, reconciliacao, tenant, schema)
  prisma/migrations/         66 migrações;  prisma/seed/  seeds e rbac.ts (catálogo de permissões)
  src/app/(dashboard)/       páginas autenticadas por módulo;  src/app/api/  route handlers
  src/server/services/       domínio;  src/server/actions/  mutações;  src/server/db/  cliente + extensões
  src/lib/                   validações Zod, state-machines, format-*, api, storage, reporting
  src/components/patterns/   biblioteca de UI a usar
  e2e/                       Playwright;  scripts/  gates e scripts operacionais
apps/site/                   site de marketing (sem base de dados)
packages/                    brand, tsconfig, eslint-config
infra/  .railway/  perf/  docs/
wt/                          worktrees git-ignoradas (muitas pré-monorepo — não editar)
```

> `find`/`grep -r` a partir da raiz entram em `wt/` e devolvem ficheiros fantasma. Usa `git grep`/`rg`
> ou parte de `apps/erp/`.

## Comandos

| Comando (raiz) | Faz |
|---|---|
| `pnpm check` | `prisma validate && tsc --noEmit && eslint . && vitest run` no ERP |
| `pnpm gates` | Os cinco gates de arquitectura (abaixo) |
| `pnpm build` | `turbo run build` — `next build` standalone do ERP e do site |
| `pnpm test` / `pnpm typecheck` / `pnpm lint` | via Turbo, em todos os pacotes |
| `pnpm test:integration` | Vitest com `vitest.integration.config.ts` (Testcontainers, Postgres real) |
| `pnpm e2e` · `pnpm e2e:a11y` | Playwright, projectos `e2e` e `a11y` (ERP e site) |
| `pnpm --filter erp e2e:manual` | Capturas do manual de utilizador |
| `pnpm db:generate` · `db:seed` · `db:seed:volume` · `db:studio` | Prisma |

## Verificação

| Gate | Apanha | Não apanha |
|---|---|---|
| `pnpm check` | schema, tipos, lint, unitários (inclui goldens contra a BD local) | erros RSC em runtime, erros só do build, formulários que não submetem |
| `pnpm gates` | `dialog` (Dialog fora de AlertDialog em `src/app`), `use-client` (páginas de listagem/detalhe têm de ser Server Components), `data-imports` (`@/data/` em `src/app`), `leitura` (action sem `revalidate` e sem `permiteEmLeitura`), `periodo` (escrita em `Lancamento`/`PartidaLancamento` fora de `contabilidade.service.ts`) | — |
| `pnpm build` | prerender, `useSearchParams` sem `Suspense`, standalone | — |
| `pnpm test:integration` | trancas, concorrência, contratos entre domínios contra Postgres real | **nada** se o Testcontainers não arrancar (sai 0 em silêncio) — no CI é status check obrigatório |
| `pnpm e2e` / `e2e:a11y` | fluxos críticos com Keycloak real; WCAG AA | — |
| Smoke autenticado | o que só se vê no browser | — |

O CI corre tudo isto e mais `sca`, `image` e `terraform` ([Operação › CI](06-operacao.md#ci)).

Em produção (`next start`/standalone) o processo responde 500 a tudo sem `RATE_LIMIT_DRIVER=valkey` +
`VALKEY_URL` (#552); para smoke numa só instância: `RATE_LIMIT_MEMORIA_EM_PRODUCAO=1 npx next start -p <porta>`.

### E2E

- O projecto `setup` reescreve `apps/erp/playwright/.auth/admin.json`; no fim:
  `git checkout -- apps/erp/playwright/.auth/admin.json`. Para scripts ad-hoc, corre
  `npx playwright test --project=setup` **numa invocação à parte**.
- **Outra porta** (worktree, segundo ERP): o `webServer.url` está fixo em `:3000` e o
  `reuseExistingServer` só olha para essa porta, por isso `BASE_URL` não chega. Usa um config temporário
  em `apps/erp/` (`{ ...base, webServer: undefined }`) e `BASE_URL=http://localhost:3109 npx playwright
  test -c <cfg> --project=e2e`. O segundo ERP precisa de `.env` copiado, `npx prisma generate` e
  `AUTH_URL`/`NEXTAUTH_URL`/`NEXT_PUBLIC_APP_URL` apontados à porta nova.
- O servidor dos E2E arranca com `RATE_LIMIT_REGISTO_DESLIGADO=1` (ignorado com `NODE_ENV=production`)
  — o E2E 36 regista um tenant por corrida.
- Vários specs deixam documentos no tenant `demo` (cada cabeçalho diz o quê); a sentinela do
  `projecao.golden` acusa-os.

## Convenções

Não se copiam aqui — vivem nas skills, que o CI e a revisão aplicam:

| Área | Skill |
|---|---|
| Prisma: `tenantId`, `Decimal`, enums, índices, soft delete, migrações | `prisma-conventions` |
| Server Actions, serviços, `withApi`, Zod, `AppError` | `api-conventions` |
| UI sem modais, patterns, tokens, Server Components, formulários | `ui-conventions` |
| INSS, IRPS, tabelas por vigência, payroll → contabilidade | `fiscalidade-mz` |
| Tesouraria vs caixa, projecção, DFC | `fluxo-de-caixa-conventions` |
| Método | `tdd`, `diagnosing-bugs`, `domain-modeling`, `revisao-dois-eixos`, `tracer-bullet-tickets` |
| Estado lido por uma decisão tem escritor em produção | `estado-com-escritor` (skill de conta, não está em `.claude/skills/`) |

### Armadilhas que já custaram caro

- **Zod 4 (#625).** `required_error`/`invalid_type_error`/`errorMap` são ignorados — usa
  `erroDeTipo(…)`; `.partial()` aplica os `.default()` — usa `parcial(schema)`; `.multipleOf(0.01)`
  aceita `0.1 + 0.2` — dinheiro é `dinheiro()`/`duasCasas()`. Tudo em `src/lib/validations/common.ts`;
  oráculo em `__tests__/zod4-oraculo-625.test.ts`. Formulário com transform:
  `useForm<z.input<typeof S>, unknown, z.output<typeof S>>`.
- **Trancas nas transições** (#554, #555, #557, #558, #559). Um duplo clique é uma corrida. Dentro da
  `$transaction`: primeiro `SELECT id FROM "<Tabela>" WHERE id = … AND "tenantId" = … FOR UPDATE`,
  **depois** ler o estado e decidir (`FOR SHARE` se só precisas que a linha não mude). Ordem fixa para
  não haver deadlock: documento de origem → `Venda → Comissao → Fatura`/notas →
  `SaldoStock` → séries → diários (a regra completa está no CLAUDE.md, «Ordem global de trancas»). Teste
  determinista: tranca no teste, `Promise.all` das duas chamadas, espera por `wait_event_type = 'Lock'` em `pg_stat_activity`. Os unitários que dobram o `tx` à mão
  partem com `tx.$queryRaw is not a function` — corre os unitários do módulo, não só a integração.
- **Séries de documento.** Tipo novo em `TipoSerieDocumento` → `SERIES_INICIAIS`
  (`tenant-bootstrap.ts`); sem isso a emissão falha em **todos** os tenants.
- **Datas.** Dia civil de Maputo (`inicioDoDia`/`fimDoDia`, `diaIsoMaputo`); nunca
  `toLocaleDateString` no servidor. Em testes com `pg` directo, `timestamp` sem fuso é lido na hora
  local da máquina — compara com literais SQL.
- **WAL local a encher o disco.** O `gespro-db` arquiva WAL sem retenção; uma cópia falhada pára a
  reciclagem e o `pg_wal` cresce (já chegou a 247 GB). Sintoma «archive command failed»; diagnóstico e
  limpeza (`pg_archivecleanup`) no `CLAUDE.md`.
- **Merge com conflitos** pode deixar o `main` sem compilar com os dois lados verdes: `tsc --noEmit`
  antes do push.

## Receita: funcionalidade nova num domínio

1. Termos novos em [`CONTEXT.md`](../../CONTEXT.md); decisão não trivial → ADR (próximo número no
   [índice](../decisions/README.md), actualizado no mesmo PR).
2. Modelo em `prisma/schema/<dominio>.prisma`: `tenantId`, índices, `Decimal` para dinheiro; FKs para
   outros domínios **escalares**.
3. Migração (abaixo). Configuração por tenant nova → omissão em `tenant-bootstrap.ts` **e**
   `INSERT … SELECT` na migração para os existentes. Permissão nova → `rbac.ts`, `pnpm db:seed` e
   migração de dados para os papéis existentes.
4. Serviço com `Ctx`; regras em `BusinessRuleError` com código estável; transições validadas na
   máquina de estados e **trancadas** antes de decidir; efeitos noutro domínio só por função de contrato
   dentro da mesma `$transaction`.
5. Schema Zod em `src/lib/validations/<modulo>.ts` (ids com `idEntidade()`, helpers Zod 4).
6. Server Action com `permission`, `revalidate` e, se for leitura, `permiteEmLeitura: true`.
7. Página Server Component + folhas cliente; estados novos no mapa do `StatusBadge`; mensagens sem
   jargão (teste `mensagens-jargao-107`).
8. Testes: unitários/propriedade no serviço, integração para trancas e contratos, E2E se for fluxo
   crítico. `check` + `gates` + `build` + smoke autenticado.
9. Um estado que decide o que o utilizador vê **tem de ter escritor em produção** e teste da
   transição — a maior parte das lacunas históricas era isto.

## Migrações

```bash
cd apps/erp
mig="prisma/migrations/$(date +%Y%m%d%H%M%S)_<nome>"; mkdir -p "$mig"
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema --script > "$mig/migration.sql"
npx prisma migrate deploy
```

- Renomear coluna ou valor de enum: o diff gera drop+create (perde dados). Escreve `ALTER … RENAME …`
  à mão (constraints incluídas) e `prisma migrate resolve --applied <migração>`.
- No fim, o mesmo `migrate diff` tem de devolver *empty migration*.
- **Não** corras `prisma format` (reformata os onze ficheiros). Valida com `npx prisma validate`.
- Depois de `prisma generate`, reinicia o `pnpm dev` (`touch apps/erp/next.config.ts`).
- Em produção as migrações correm no **pre-deploy** do Railway, uma vez por deploy
  ([Operação](06-operacao.md#migrações-pre-deploy-nunca-no-arranque-574)). Migração longa → rever o
  `preDeployTimeoutSeconds` (900 s). Destrutiva → duas fases (ADR-0022 §6).

## Trabalho com agentes

Doutrina em [`agentic/00-doutrina-loop-e-grafo.md`](../agentic/00-doutrina-loop-e-grafo.md); grafos
por ADR em `.claude/grafos/`; registos de corrida em `.scratch/sdlc/<run>/RUN.md`; handoffs em
[`handoff/`](../handoff/). Issues no GitHub (`fxavier/gespro-frontend`) com as etiquetas de
`docs/agents/triage-labels.md`.
