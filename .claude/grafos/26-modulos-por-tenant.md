# Grafo — ADR-0051 · Módulos por tenant (spec 26, Fase 1)

- **ADR**: `docs/decisions/ADR-0051-modulos-por-tenant.md` (Aceite, 2026-11-29)
- **Spec**: `.kiro/specs/26-modulos-por-tenant/{requirements,design,tasks}.md`
- **Branch / worktree**: `feat/26-modulos-por-tenant` em `wt/26-modulos-por-tenant` (a partir de `origin/main` `c00b3e28`)
- **Fora**: Fase 2 (adicionais pagos, Stripe, Q7 `[HUMANO]`)

```
 1.1-v ─▶ 1.1 ─┬─▶ 1.2-v ─▶ 1.2 ───────────────────────────────┐
               └─▶ 1.3⚙ ─▶ 1.4-v ─▶ 1.4 ─▶ 1.5-v ─▶ 1.5 ─┬─▶ 1.6-v ─▶ 1.6 ─┐
                     │                                    ├─▶ 1.7 ─▶ 1.8 ─▶ 1.12
                     │                                    ├─▶ 1.9-v ─▶ 1.9  │
                     └─▶ 1.10-v ─▶ 1.10 ─▶ 1.11           └─▶ 1.13-v ───────┴─▶ 1.14
```

Uma só worktree ⇒ os nós correm **em série** pela ordem da tabela; os ramos sem ficheiros partilhados
(1.9, 1.10) só correm em paralelo se o humano autorizar worktrees por nó.

## Papéis (doutrina §5)

| Papel | Quem | Escreve |
|---|---|---|
| Orquestrador | esta sessão | grafo, ledger, **migrações** (1.3), commits |
| Autor | `domain-plataforma` (núcleo, serviços, pipelines, crons); `ui-plataforma` (1.7, 1.8, 1.11, 1.12) | produção, no worktree |
| Verificador | `general-purpose` com prompt de verificador (nós `-v`); `qa-e2e` (1.13-v) | **só** `__tests__/`, `fixtures/`, `e2e/` |
| Revisor | `code-reviewer` + `revisao-dois-eixos` | nada; veto por BLOCKER |
| Humano | Xavier | veto absoluto; checkpoints abaixo |

Autor que altere o oráculo do seu nó (`git diff` sobre `__tests__/`/`fixtures/`/`e2e/` do nó) = BLOCKER.
Paragem por omissão: 3 iterações no mesmo vermelho ⇒ pára e devolve ao orquestrador.

## Nós

| Nó | Objectivo (uma pergunta) | Verificador externo | Veto | Estado |
|---|---|---|---|---|
| 1.1-v | Oráculos de `estadoModulos`/`moduloDaPermissao`: I1–I7 + I5b (fast-check, catálogos gerados e o real), I8 exemplo + totalidade sobre `PERMISSIONS` | `npx vitest run src/lib/__tests__/modulos*.test.ts` vermelho **só** por import em falta | revisor | **FEITO** (d4396148 + 3f86829b) |
| 1.1 | `src/lib/modulos.ts`: 15 módulos exactamente como ADR §1; prefixo mais comprido por segmento; ordem topológica | 1.1-v verde sem alterações + 3 mutações mortas declaradas (fecho de dependências; Núcleo desligável; LEITURA sem jaUsados) | verificador, revisor | **FEITO** (164→168 verdes; mutações 10/7/11 mortas; revisão: 2 MAJOR corrigidos) |
| 1.2-v | Testes do gate com fixtures: permissão órfã/dupla, rota órfã, cron sem módulo, leitura directa da sessão, action sem `permission` nem `modulo`, pré-condição sem encerramento, encerramento inexistente | `node --test scripts/__tests__/gate-modulos*` vermelho | revisor | por fazer |
| 1.2 | `scripts/gate-modulos.mjs` + entrada em `gates.mjs` | 1.2-v verde; `pnpm gates` **revela** violações existentes (lista no handoff, sem corrigir) | revisor | por fazer |
| 1.3 ⚙ | `PlanoModulo` + `ModuloTenant` + migração de dados (a) PlanoModulo × planos, (b) ModuloTenant por Tenant existente × não-Núcleo com `primeiraActivacaoEm`, (c) `core_tenancy:modulos:configurar` aos ADMIN; seed sem update | `prisma validate` · `migrate diff` vazio · teste: demo todo `ACTIVO` antes e depois, não-Núcleo com `primeiraActivacaoEm` | **humano** (checkpoint antes do deploy) | por fazer |
| 1.4-v | Integração de `modulos.service`: dependentes, 4 pré-condições, `MODULO_SEM_DIREITO`/`DEPENDENCIA_INACTIVA`, AuditLog, I9 (fecho de «já usado» — e a mutação «marcar sem o fecho»), I10, transição nos dois sentidos sem `INSERT` directo | `npx vitest run -c vitest.integration.config.ts test/integration/modulos-*` vermelho | revisor | por fazer |
| 1.4 | `modulos.service.ts` + `server/modulos/estado.ts` + `permissoes-efectivas.ts` + `cancelarOrdemProducao` (`producao:anular`, só `→ CANCELADA`) | 1.4-v verde · `pnpm check` | verificador, revisor | por fazer |
| 1.5-v | Pipelines: `MODULO_DESLIGADO`/`INDISPONIVEL`/`EM_LEITURA`; `permiteEmLeitura` passa em LEITURA; GET de export passa; efeito imediato sem renovar sessão; `ctx.permissions` **efectivo** no handler; encerramento passa em LEITURA do módulo e não na do Tenant; 1.ª escrita marca `primeiraActivacaoEm` + fecho; rotas ATIVOS e `/contabilidade/reconciliacao` fechadas | testes de integração/unitários do nó vermelhos | revisor | por fazer |
| 1.5 | `createSafeAction`, `withApi`, `exigirPermissaoPagina` → `permissoesEfectivas`; `ModuloNaoActivo`; opção `modulo`; escrita de `primeiraActivacaoEm`; `PERMISSAO_POR_ROTA` + 5 `layout.tsx` | 1.5-v verde · **suite de integração inteira** verde | **humano** (diff planeado antes), revisor | por fazer |
| 1.6-v | Teste da lacuna: pagamento de conta a pagar em numerário sem `caixa:operar` é recusado | teste vermelho | revisor | por fazer |
| 1.6 | Violações listadas no 1.2 (7 actions de tenant sem `permission`, ~10 leituras directas de `session.user.permissions`, 5 crons) + lacuna `conta-pagar` | `pnpm gates` a zero · 1.6-v verde | revisor | por fazer |
| 1.7 | Layout → `AppSidebar`, `CommandPalette`, widgets do `/dashboard` e secções do `/analytics` por módulo-fonte (`ACTIVO`/`LEITURA`); `StatusBadge` com os 4 estados | `pnpm build` · smoke autenticado: desligar TRANSPORTE tira menu e rota | revisor | por fazer |
| 1.8 | `/definicoes/modulos` + `modulos.actions.ts` (`configurarModulo`), sem modais, confirmação inline | `pnpm build` · `e2e:a11y` AA nos 2 temas · smoke | revisor | por fazer |
| 1.9-v | Cron `transporte-alertas` com dois tenants (um com TRANSPORTE desligado); notificação de módulo não activo não se gera | teste vermelho | revisor | por fazer |
| 1.9 | `MODULO` exportado em cada cron (transporte-alertas = TRANSPORTE; os outros quatro = NUCLEO); filtro de notificações | 1.9-v verde · gate do cron | revisor | por fazer |
| 1.10-v | Endpoint público com `modulos: string[]`; site aceita e ignora códigos desconhecidos | testes vermelhos | revisor | por fazer |
| 1.10 | `/plataforma/planos`: módulos incluídos, contagem de afectados, `AuditoriaPlataforma`; endpoint + `apps/site` | 1.10-v verde · `pnpm --filter site e2e:funil` | revisor | por fazer |
| 1.11 | `/definicoes/faturacao`: aviso de módulos que passam a Leitura na mudança de plano | `pnpm build` · smoke | revisor | por fazer |
| 1.12 | Onboarding: passo opcional «Que módulos vai usar?» | `pnpm build` · smoke | revisor | por fazer |
| 1.13-v | `e2e/69-modulos.spec.ts`: desligar → menu/rota/escrita recusados → religar restaura; `afterAll` religa tudo | escrito antes do 1.8 (vermelho: rota inexistente); verde sozinho depois | revisor | por fazer |
| 1.14 | Fecho: k6 da leitura por pedido vs linha de base ADR-0018; handoff; `docs/status.md`; CLAUDE.md (seis gates) | `pnpm check && pnpm gates` · suite de integração inteira · `pnpm e2e` do 69 | **humano** (G7) | por fazer |

## Checkpoints humanos

1. **Este grafo** (antes de qualquer nó).
2. **Antes de `migrate deploy` da 1.3**: SQL das três partes + contagem de linhas sobre o demo.
3. **Antes de editar os pipelines (1.5)**: diff planeado de `createSafeAction`/`withApi`/`exigirPermissaoPagina`,
   incluindo a escrita de `primeiraActivacaoEm` e o `ctx.permissions` efectivo.
4. **Fecho G7**: métricas, k6, riscos, acções humanas (Q7; repartição de módulos por plano em `/plataforma`;
   limpeza de `financas:fechar_caixa` e `financas:conciliar`), worktrees elegíveis para limpeza.

## Leitura obrigatória antes de qualquer nó

ADR-0051 (inteiro, incluindo «Registo do grill» e «Harmonização»); design §3, §4, §6; CONTEXT.md §Módulos;
CLAUDE.md §«Regras invioláveis»; skills `prisma-conventions`, `api-conventions`, `ui-conventions`, `tdd`.

## Ledger de verificação

| Comando | Onde | Linha de base (`d095da5e`) |
|---|---|---|
| `pnpm check` | raiz da worktree | **vermelho**: 4 ficheiros / 3 testes (5028 verdes) — todos golden/sentinelas da DFC e projecção (spec 22) contra a base local com resíduos: `dfc-golden-sentinela.autoteste`, `dfc.golden`, `dfc.impedimentos-isolamento`, `projecao.golden` |
| `pnpm gates` | raiz da worktree | verde (5 gates, 0 violações) |
| `npx vitest run -c vitest.integration.config.ts` | `apps/erp` | **vermelho**: 5 ficheiros / 4 testes (1548 verdes), com load average ~400: `devolucao-troca-documento`, `devolucao-troca-documento-2`, `fatura-pagamento-lancamento` (G5 e «a: NUMERARIO sem caixa:operar»), `hash-documento-336` (S: NUIT do emitente), `venda-pos-anulacao` — 2 *hook timeouts* de 60 s, 3 `PrismaClientKnownRequestError`, 1 asserção. Código = `origin/main`; repetir com a máquina livre antes de atribuir a este run |
| `pnpm build` | nós de UI/layout/build | — |
| `pnpm e2e` / `pnpm e2e:a11y` (ficheiro do nó, sozinho; depois `git checkout -- apps/erp/playwright/.auth/admin.json`) | nós de UI | — |
| `pnpm --filter site e2e:funil` | 1.10 | — |

Falhas pré-existentes conhecidas, a não atribuir a este run: `e2e/07-sessao.spec.ts:60`, `e2e/21-nc-proforma-cotacao.spec.ts:84`,
golden da spec 22 com resíduos na base local.
