# Estado do Programa de Modernização — GestPro ERP

## 🧾 Spec 25 / #721 — cadeia de hash pelo número inteiro (2026-12-18)

A emissão de FT/FR, o selo de NC/ND e o verificador diário (#571, ADR-0054) liam o documento anterior por ordem
**textual** de `numero`: acima de 999 999 a cadeia partia e o verificador acusava divergências num tenant íntegro.
Passam todos a ordenar pelo inteiro (`length(numero), numero`). Oráculo: `test/integration/cadeia-numero-inteiro-721.test.ts`.
O resto do #721 é humano (`ready-for-human`): WS-0 junto da AT, ficheiro mensal (WS-1, depende do modelo da AT) e
assinatura RSA com KMS (WS-2, ADR-0054 §adiado). **Até lá o GestPro não produz a comunicação mensal de facturas à
AT** — limitação a declarar aos clientes sujeitos passivos de IVA.

## 🛡️ CI do `main` protegido (#573) — entregue (2026-12-18)

Os **12** jobs do `ci.yml` passaram a checks obrigatórios do `main` (eram 5: faltavam a11y, SCA, cobertura, site,
build, imagem e Terraform); lista e regras no cabeçalho do `ci.yml`. O `main` está verde desde 2026-12-12 (corridas
`49024881047`, `49099498065`, `49102642228` seguidas; idem em 2026-12-18). As corridas «cancelled» do `main` são a
`concurrency` (um merge novo cancela a corrida do anterior), não falhas. **Humano**: decidir se liga `enforce_admins`
e `strict` (hoje desligados — ver cabeçalho do `ci.yml`).

## 🧩 Módulos por tenant (ADR-0051 · spec 26) — Fase 1 entregue em PRs (2026-11-30)

Grafo `.claude/grafos/26-modulos-por-tenant.md`, fecho em [`handoff/26-modulos-fecho.md`](handoff/26-modulos-fecho.md).
Cada tenant liga e desliga 15 módulos (`src/lib/modulos.ts`); permissão efectiva = papel ∩ módulo, lida por pedido nos
três pipelines (`createSafeAction`, `withApi`, `exigirPermissaoPagina`), no menu, na CommandPalette, nos KPI, nos crons
e nas notificações; sexto gate `gate-modulos`; ecrã `/definicoes/modulos` (ADMIN), módulos por plano em
`/plataforma/planos/[id]/editar`, aviso na mudança de plano e passo opcional no onboarding. A migração de dados deixa
todos os tenants existentes com tudo ligado e «já usado»: o deploy não muda o comportamento de ninguém.

PRs: #679 (1.1 catálogo + ADR) · #680 (1.3 schema e migração) · #681 (1.2 gate) · #682 (1.4 serviço) · #683 (1.10
planos, endpoint, site) · #684 (1.5 pipelines) · #685 (1.6 violações + `caixa:operar` nas contas a pagar) · #686 (1.9
crons/notificações) · #687 (1.7 menu/dashboard) · #688 (1.8 `/definicoes/modulos` + E2E 69) · #689 (1.10-UI, 1.11,
1.12). **Ordem de merge**: #679 → #680 → #682 → #684 → #685 → {#686, #687} → #688 → #689; o #683 entra depois do #680
(antes do #689); o #681 entra **com** o #685 (sozinho deixa `pnpm gates` vermelho). Todos com base `main`.

**Dívida**: `contextoModulos` faz 3 queries por action/handler
(k6 contra a linha de base do ADR-0018 por correr); `estadoDoTenant` memoizado por pedido; gate por texto (aliases escapam). **Humano**: Q7 comercial (Fase 2); repartir os módulos
pelos planos em `/plataforma` (hoje todos têm tudo); limpar `financas:fechar_caixa` e `financas:conciliar`; actualizar o
Next 16.4.1 (`SecurityFatalError` no build); ADR-0051 está `Aceite`.

## 🔒 Limites do plano sob concorrência (#560) — entregue (2026-12-18)

Os limites de utilizadores e armazéns (ADR-0027, #98) contavam fora de qualquer transacção: 5 pedidos simultâneos com 1 lugar livre criavam 5. Agora a contagem que decide corre na tx da escrita, depois de `pg_advisory_xact_lock` por tenant e recurso (`exigirLugarNoPlanoEmTx`); nos utilizadores, a recusa dentro da tx compensa o Keycloak (identidade criada apagada, reactivada desligada). ADR-0027 ganha o §3-bis (a corrida deixa de ser aceite). Oráculo: `test/integration/limites-plano-corrida-560.test.ts`.

## 🔒 CSP aplicada sem páginas estáticas — ADR-0053 e verificação pós-build (#61) — (2026-12-18)

O defeito do #61 (com `CSP_ENFORCE=true` o login prerendered saía sem nonce e não hidratava; o `next-themes` também) foi corrigido no #739: o layout raiz lê `headers()` e todas as páginas passam a dinâmicas. O #61 fecha o que faltava: a escolha do mecanismo e o custo ficam no [ADR-0053](decisions/ADR-0053-csp-nonce-sem-paginas-estaticas.md) (Proposto), e o job `build` do CI corre `scripts/verificar-rotas-estaticas-61.mjs` sobre o `prerender-manifest.json` — uma página nova prerendered (`force-static`, `revalidate`, `generateStaticParams`) falha o merge. Única excepção: `/_global-error` do Next. Oráculo: `src/lib/__tests__/rotas-estaticas-csp-61.test.ts`.

## 🔑 Registo público — órfã de um 5xx reclamável pela retoma idempotente (#581) — entregue (2026-12-18)

`ChaveIdempotencia.keycloakSubCriado` guarda o `sub` criado pelo pedido; a retoma da mesma chave com o mesmo corpo
reclama-o (adenda ao ADR-0031 §2-bis, proposta). O 5xx do provisionamento sai `retomavel: true` e o `/registo` reenvia
a tentativa original se nenhum campo mudar. Runbook novo: [`runbooks/identidade-orfa-registo.md`](runbooks/identidade-orfa-registo.md). **Humano**: aceitar a
adenda; smoke contra Turnstile real (a retoma não re-verifica o captcha).

## ✉️ Reenviar o convite (#583) — entregue (2026-12-18)

«Reenviar convite» na ficha do utilizador (`userAdminService.reenviarConvite`): volta a disparar o e-mail de acções
do Keycloak quando o do convite falhou. Só com `VERIFY_EMAIL`/`UPDATE_PASSWORD` por cumprir (lido no Keycloak por
`obterIdentidade`), mesmas guardas do convite e o mesmo balde do limitador de convites; trilho `REENVIAR_CONVITE`.
Adenda ao ADR-0013; oráculo `test/integration/reenviar-convite-583.test.ts`.


## 📜 ADR-0031 §2-quater e ADR-0013 §2 — identidade preexistente recusada (#582) — docs (2026-12-18)

A regra da #549 (PR #578, #579) passa a estar nos ADRs: identidade Keycloak que o pedido não criou (`garantirUtilizador` → `criado: false`) é recusada com `EMAIL_JA_REGISTADO` sem lhe tocar, no registo público e no `criarUtilizador`; o `provisionarTenant` recebe o `keycloakSub` de quem o chama. O ADR-0013 deixa de chamar «inofensiva» à identidade órfã e regista que ela bloqueia o e-mail (#581, por fazer). Oráculo: `src/lib/__tests__/docs-identidade-preexistente-582.test.ts`. O estado dos dois ADRs não muda (acto humano, ADR-0023).

## 🧾 Regularização das vendas POS anteriores ao ADR-0041 (#335, #753) — script entregue (2026-12-18)

`apps/erp/scripts/regularizar-vendas-pos.ts` (dry-run por omissão, `--aplicar` para escrever): cada venda POS `CONCLUIDA`/`FATURADA` sem `faturaId` ganha Factura-Recibo (ou Factura, se a crédito; sem cliente, ao Consumidor Final) e o lançamento D meio / C 711 / C 44331, com a data da venda, pela emissão do POS (`emitirDocumentoEmTx`). Período fechado / IVA apurado / data anterior ao último documento da série (#731) / documento, devolução ou lançamento já existentes ficam no relatório sem escrita (saída 2). Decisão em adenda ao ADR-0041 §9. **Por fazer**: correr `--aplicar` nos tenants (no `demo` local o dry-run lista 57 vendas, todas bloqueadas pelo #731 — a série FR já tem documentos de Outubro; são as excepções registadas). Continua por fazer também o `--aplicar` do #612 (abaixo).

## 🧾 Regularização das recepções parciais sem dívida (#618) — script entregue (2026-12-18)

`apps/erp/scripts/regularizar-recepcoes-sem-divida.ts` (dry-run por omissão, `--aplicar` para escrever): cada recepção com aceite > 0 sem `ContaPagar` (recepções parciais anteriores ao #567) ganha a sua CP e o lançamento D 211 / D 44311 / C 421, na data da recepção, pelo mesmo núcleo do `registarRecebimento` (`reconhecerDividaDaRecepcaoEmTx`). Período fechado / IVA apurado / CP sem recepção no pedido ficam no relatório sem escrita. **Por fazer**: correr `--aplicar` nos tenants (na base local o dry-run não encontra nenhuma; não há produção).

## 🧾 Regularização das vendas de encomenda sem factura (#612) — script entregue (2026-10-21)

`apps/erp/scripts/regularizar-vendas-encomenda.ts` (dry-run por omissão, `--aplicar` para escrever): as vendas
convertidas de encomenda antes do #608 passam a ter documento fiscal — estorno do lançamento antigo + emissão pela
via do POS, com a data original; período fechado / IVA apurado ficam no relatório sem escrita. Decisão em adenda ao
ADR-0041 §9. **Por fazer**: correr `--aplicar` nos tenants (no `demo` local o dry-run lista 12 vendas a crédito).

## 🗂️ Catálogo de planos na base de dados e administrador de plataforma (ADR-0049 · #523) — entregue (2026-10-15)

Run `planos-plataforma`: issues #523 (ADR) e #524–#527, PRs #528–#532. O catálogo saiu da constante `lib/planos.ts`
para a tabela global `Plano` (#524/#529), com `Assinatura.planoAssinatura` em texto e FK `Restrict`, `arquivadoEm` em
vez de apagar e Price ID da tabela ?? `STRIPE_PRICE_<CODIGO>_<CICLO>`. O administrador de plataforma é o papel de realm
Keycloak `plataforma-admin`, com sessão sem tenant e área própria em `/plataforma` (#525/#530); gere os planos em
`/plataforma/planos`, com trilho global `AuditoriaPlataforma` (#526/#531). Funcionalidades e limites do plano chegam
ao site e ao ecrã de facturação (#527/#532). ADR em
[`decisions/ADR-0049-catalogo-planos-administrador-plataforma.md`](decisions/ADR-0049-catalogo-planos-administrador-plataforma.md)
(**Proposto** — marcá-lo `Aceite` é um acto humano); documentação alinhada no #536.

**Seguimento**: #533 (middleware → `src/proxy.ts`, convenção do Next 16), #534 (avisos do formulário de planos,
Price ID duplicado por campo, acção de auditoria como enum), #535 (ordem dos planos no site e grelha com 4+ planos),
#59 (o site desembrulha `{ data }` antes de validar e regista no servidor cada queda para o catálogo de demonstração,
com o motivo — o desencontro de forma que pôs preços de demonstração no ar vivia em silêncio).

## 📚 Documentação do sistema e manual de utilizador (2026-09-24)

ADR-0023 §2–3 executado: `docs/README.md` é o ponto de entrada; `docs/sistema/` (8 capítulos, incl.
[referência da API](sistema/05-api.md)) e `docs/manual/` (12 capítulos, 121 capturas marcadas) descrevem
`3ea52bd`; `DOCUMENTACAO.md` movido para `docs/historico/`. Capturas geradas por `pnpm --filter erp e2e:manual`. O levantamento encontrou ~120 lacunas, consolidadas por gravidade em
[`sistema/08-lacunas-conhecidas.md`](sistema/08-lacunas-conhecidas.md) — o padrão dominante é
*last-mile* (serviço sem ecrã) e estado sem escritor; as 128 lacunas foram abertas como issues
(`needs-triage` + `gravidade:A|M|B`); as 24 de gravidade **A**: #76, #77, #78, #79, #80, #81, #82, #83, #84, #85, #86, #87, #88, #89, #90, #91, #92, #93, #94, #95, #96, #97, #98, #99.

## 🧾 Venda POS com documento fiscal (ADR-0041 · PRD #304) — S1–S9 entregues (2026-10-02)

Ramo da run `pos-documento-fiscal`. A venda POS emite **Factura-Recibo** (paga) ou **Factura** (a crédito) e lança
D meio / C 711 / C 44331 na transacção da venda; «Anular venda» emite NC total com devolução pelos meios originais,
saída de caixa e reentrada de stock; contas dos meios em `/contabilidade/configuracoes/meios-pagamento-pos`. Fecha,
no código, as lacunas A #82, #83 e #84 (issues por fechar no merge). S9 ([#313](https://github.com/fxavier/gespro-frontend/issues/313)): prova ponta-a-ponta (integração IVA/balancete/DFC e E2E `27-pos-documento-fiscal`).

**Dívida declarada** (detalhe em [`sistema/08-lacunas-conhecidas.md`](sistema/08-lacunas-conhecidas.md)):
[#317](https://github.com/fxavier/gespro-frontend/issues/317) (crédito a cliente suspenso/inactivo pela API), [#318](https://github.com/fxavier/gespro-frontend/issues/318) (limite de crédito não aplicado),
[#322](https://github.com/fxavier/gespro-frontend/issues/322) (anular venda a crédito/mista), custo das vendas por inventário periódico desde o #764 (ADR-0042 passo 1, ainda `Proposto`; o permanente, passo 2, por fazer), `processarDevolucao` e
`criarTroca` sem ecrã, número de troca inventado (`TRC-<timestamp>`), vendas POS anteriores ao ADR-0041 sem documento ([#335](https://github.com/fxavier/gespro-frontend/issues/335)). Outros follow-ups da run: #325–#334, #336, #337 ([HUMANO] confirmação legal).

**Desempenho por medir** ([#338](https://github.com/fxavier/gespro-frontend/issues/338)): o k6 `pos-venda` antes/depois (critério da #313) **não correu** — os utilizadores de carga
não estão no realm Keycloak local (falta o `partialImport` de `infra/keycloak/perf-users.json`, passo do
`.github/workflows/perf.yml`) e o `perf/.generated/seed-manifest.json` é anterior à #240 (senha por omissão; re-correr
`pnpm db:seed:volume`). Os dois passos ficam para um humano; o método está preparado (antes = `f398dac`, depois = a
cabeça desta run; 5 corridas `PROFILE=baseline VUS=10 DURATION=60s`; SLO p95 < 1500 ms).

## 💧 Demonstração de Fluxos de Caixa (spec 22 · WS-2 · issue #153) — entregue, à espera do parecer (2026-09-26)

Grafo [`.claude/grafos/dfc.md`](../.claude/grafos/dfc.md), ramo `ws-2-dfc` (worktree `wt/feat-dfc`), sob o
[ADR-0037](decisions/ADR-0037-demonstracao-fluxos-caixa.md) `Aceite`. Nós `adr` a `fecho` entregues, e o `fecho` está
à espera da revisão do orquestrador.

- **Entregue**: `/contabilidade/dfc` (método indirecto) e `/contabilidade/fluxo-caixa/rubricas`, com o mapeamento
  versionado e a validação por versão.
- **Regras**:
  - uma conta com movimento e sem mapeamento é **impedimento**, e o mapa não sai;
  - `DFC_NAO_ARTICULA` corre em produção;
  - a DFC só lê `Lancamento` (`gate-periodo` a zero).
- **Saídas**: PDF em `GET /api/contabilidade/dfc/export` e E2E `18-dfc`.
- **Handoff**: [`handoff/feat-22-fluxo-de-caixa.md`](handoff/feat-22-fluxo-de-caixa.md), secção «WS-2».

**Por fazer:**

- **Parecer contabilístico `[HUMANO]`** (ticket 11): até lá, qualquer cliente real vê «Mapeamento por validar».
- **Bloqueio aberto**: «Validar» às vezes grava e não sai do ecrã. O botão fica em «A validar…» em ~1 de cada 10
  submissões; diagnóstico e três voltas no handoff, em «Bloqueios».

**Dívida declarada** (detalhe no handoff):

- errata humana ao ADR-0037 E2 (`saldoContabilAte` → saldos dos mesmos balancetes), com o registo de
  `RUBRICA_CAIXA_UNICA`;
- período 13 na DFC (ADR-0035);
- ~~`AuditLog` fora da transacção~~ (resolvido, #749);
- histórico de versões sem paginação;
- `CommandPalette` sem filtro por permissão;
- emitente (nome e NUIT) no PDF, por decidir;
- balancete ainda com o defeito do último dia;
- tenants `perf-*` com impedimento na DFC (contas `9.n` por mapear de propósito).

**Dívida transversal de acessibilidade — contraste AA a 4,47:1 em tabelas com negativos a vermelho.** Com o rato
sobre uma linha, o `text-destructive` de um valor negativo sobre o `hover:bg-muted/50` da `TableRow` fica a
**4,47:1** no tema claro (#e7000b sobre #f4f8ff), abaixo dos 4,5:1 do AA. Afecta **a DRE, o razão e o balancete** (e
qualquer tabela da casa com negativos a vermelho e hover). O axe só o apanha se o rato ficar sobre a linha.

- Na DFC foi contornado: retirou-se o hover das tabelas do mapa (`[&_tr:hover]:bg-transparent`).
- A correcção de raiz é de marca: um token de hover mais claro ou um vermelho mais escuro em `packages/brand/tokens.css`,
  seguida do axe nas duas apps.

Origem: revisão do nó `pagina`, MINOR 2 ([`handoff/dfc-pagina.md`](handoff/dfc-pagina.md)).

## 🔄 Ciclo contabilístico e fiscal (ADR-0033/0034/0035) — Fases 0 e 1 feitas (2026-09-19)

Ramo `ciclo-contabilistico`. Os três ADRs estão **`Proposto`** — passá-los a `Aceite` é acto humano, e
a parte legal do ADR-0034 (Lei n.º 10/2025) continua por conferir contra o Boletim da República
([issue #64](https://github.com/fxavier/gespro-frontend/issues/64), `needs-info`).

| Fase | Estado | Notas de gate |
|---|---|---|
| 0 — os três achados do ADR-0033 | ✅ `16005a7` | Estorno que invertia o balancete em vez de o zerar; rascunhos contados nos mapas; DRE a zero por prefixos com ponto contra códigos PGC sem ponto. Corrigir o terceiro destapou mais três defeitos que os zeros escondiam: duplo cômputo da classe 78, classes 68/69 trocadas contra o plano (a linha «Impostos» mostrava juros), e o `.abs()` a apresentar reversões de gasto como gasto |
| 1 — exercício, período e trancamento | ✅ `d6666cc` · `80b12e6` · `cd509d4` | REJEITADO (BLOCKER: schemas Zod com `cuid()` contra períodos uuid do backfill — nenhum período existente podia ser fechado; 9 MAJOR) → corrigido → APROVADO. Migration com backfill em três tempos sobre 100 271 lançamentos: 0 órfãos, 0 divergências. Trancamento `FOR SHARE`/`FOR UPDATE` provado contra Postgres real nos dois entrelaçamentos. §4 tocou **17** chamadores, não os «quatro» que o ADR conta |

**Dívida declarada, por ordem de quem a fecha:**

- ~~O fecho de período não grava o balancete tal como estava ao fechar (ADR-0033 §8.2), nem
  correlaciona por `requestId`/`keycloakSub` (§8.4).~~ **Fechada pelo #752**: cada fecho, incluindo o do
  período 13 pelo encerramento do exercício, cria um `FechoPeriodo` append-only (adenda do ADR-0033).
  Os períodos fechados antes disso ficam sem fotografia. Não há ecrã: consulta-se por SQL. Fechar e
  reabrir um período continuam sem linha de `AuditLog` (§8.1).
- **A sétima pré-condição de fecho — apuramento do IVA feito — está ausente de propósito**
  (ADR-0033 §6, depende do `ApuramentoIva` da Fase 2). Declarada em comentário nos dois sítios
  (`fecharPeriodo` e `reabrirPeriodo`); a lista não finge estar completa.
- **`pnpm test:integration` salta em silêncio e devolve exit 0** quando o Testcontainers não
  arranca — foi assim que o teste de concorrência da Fase 1 chegou a dar-se por verificado sem
  nunca ter corrido. Localmente falha com `Expected Reaper to map exposed port 8080` em Docker
  Desktop. No CI corre (job próprio, Ryuk desactivado, *status check* obrigatório). Enquanto for
  assim, «integração verde» em local não quer dizer nada.
- **`ExercicioContabil.criadoPorId` distingue autoria por uma sentinela** (`ctx.userId === 'cron'`)
  em vez de um campo próprio. Funciona; é frágil.


## ✅ Wave 7 — Funcionalidades em falta (specs wave-7/01–06) COMPLETA (2026-07-24)
Auditoria ao código revelou que **quase todo o backend já existia** — o trabalho foi *last-mile* (rotas em falta, ligar UI a actions reais, de-mock) + **uma peça de infra nova: storage de objetos S3 com presigned URLs**. 6 agentes `feat-*` em paralelo (1 worktree cada), plugin `rtk`. Ordem de merge determinística: **doc-core → stock → rh-formacoes → ativos → fornecedores → transporte** — **zero conflitos** (`state-machines.ts` auto-mergiu; deltas de schema herdados do doc-core, ancestral comum). `pnpm check` verde (**1199 testes**, de 1148 na Wave 6), `pnpm gates` verde, `pnpm build` verde (2 apps), migração `2000_wave7` aplicada, seed completo. **`pnpm e2e` (contra build de produção): 36/37** — os 3 fluxos novos com mutação (criar formação, saída de stock com `STOCK_INSUFICIENTE`, entrega ponta-a-ponta criar→atribuir→transitar→prova) passam. **1 falha pré-existente** (`02-requisicao`, o bug conhecido do interceptor `@panel/(.)[id]` que captura `novo` em build de produção — herdado do golden standard, documentado desde a Wave 5, **não é regressão da Wave 7**). Os testes E2E novos falharam à primeira só por matcher/selector (número `ENT/2026/…` vs `/ENT-/`; `getByLabel('Produto')` ambíguo) — corrigidos no orquestrador; o produto estava correto.

| Spec | Estado | Migração | Notas de gate |
|---|---|---|---|
| 01 doc-core — storage S3 | ✅ mergido | `2000` (`storageKey/contentType/tamanhoBytes` nos 4 modelos de documento) | REJEITADO (BLOCKER: download assinava GET de key de origem-cliente sem reafirmar o prefixo do tenant → leitura cross-tenant; MAJOR: download sem permissão por recurso) → corrigido (asserção `key.startsWith(prefixoTenant(ctx.tenantId))` + `PERMISSAO_ESCRITA_POR_RECURSO`) → APROVADO. `derivarKey` property-tested; presign `withApi` (allowlist+10MB), adapter `local` p/ dev/CI, Terraform (bucket privado+SSE+CORS+IAM mínima) |
| 04 stock — entrada/saída/transferência | ✅ mergido | — | APROVADO (só NITs). Ambos os formulários "nova movimentação" eram mocks (`setTimeout`+`console.log`) → ligados às actions transaccionais reais; rota duplicada `/stock/movimentacao` consolidada na canónica |
| 05 rh-formacoes | ✅ mergido | — | APROVADO. Rotas `nova`+`[id]` (a lista já lá ligava, rotas não existiam); MAJOR de estados de participante por mapear no `StatusBadge` + NIT Enter-to-submit corrigidos |
| 03 ativos — categorias + docs | ✅ mergido | — | REJEITADO (BLOCKER cross-tenant no delete de objeto de storage via key forjada) → corrigido (asserção de prefixo na escrita+delete) → APROVADO. Rota `categorias/[id]/editar` (corrige 404); fechou o gap de delete de órfãos S3 |
| 02 fornecedores — contactos + docs | ✅ mergido | — | REJEITADO (mesmo BLOCKER cross-tenant no delete + falta de teste) → corrigido + teste de segurança → APROVADO. **Causa-raiz dos "contactos 0"**: `CreateFornecedorSchema` não tinha o campo `contactos` → Zod descartava-o silenciosamente; corrigido no schema (não no serviço, que já fazia o nested create) |
| 06 transporte — de-mock + rotas + KPIs | ✅ mergido | — | APROVADO (MAJOR = dívida de módulo: forms em `FormData`). De-mock página-a-página, 10 rotas nova/editar, KPIs reais, comandos (prova de entrega/manutenção/checklist), docs viatura/motorista. Corrigiu enum de combustível errado que o mock escondia (`GASOLEO/GPL`→`GASOLINA/DIESEL/ETANOL/GNV`). **tsc partiu na integração** (FormData `string`→enum das actions) → corrigido com Zod `safeParse` (narra o tipo e valida no cliente) |

**Vetor de segurança recorrente (apanhado em 3 workstreams pelo `code-reviewer`):** a `meta.key` do presign é derivada server-side mas volta ao cliente e é reenviada nas actions de registo (`url: z.string().url()` aceita `gestpro-storage:tenant/OUTRO/...`); sem asserção de prefixo, o `delete`/`presignGet` operavam sobre a key → destruição/leitura cross-tenant. **Correção-raiz na escrita** (rejeitar key sem prefixo do tenant no registo) + defesa em profundidade no delete/download. Fechado em doc-core, ativos e fornecedores.

**Follow-ups documentados (handoffs `feat-0{1..6}-*.md`):** limite hard de 10MB no PUT S3 (POST-policy), recurso `colaborador` sem modelo/action de documento, `terraform apply` real não corrido (sem AWS no ambiente), migrar forms de transporte para RHF+zodResolver (dívida de módulo), otimização de rota/portal do motorista/eventos assíncronos (fora de âmbito, spec 06), validade opcional de documento (exigiria migração), discrepância de versão de TS no monorepo (raiz resolve 5.9.3 e mostra 2 erros pré-existentes em rotas de PDF; erp pinado em 5.8.3, que o `pnpm check` usa — alinhar).

## ✅ Wave 6 — Website de Marketing + Onboarding (specs 18–19) COMPLETA (2026-07-23)
2 agentes `feat-*` em paralelo (1 worktree cada). Repositório convertido em **monorepo pnpm + Turborepo**: ERP em `apps/erp/`, site de marketing em `apps/site/`, config partilhada em `packages/{tsconfig,eslint-config}`, tokens de marca em `packages/brand`. Ordem de merge determinística: **18 §1 (monorepo) isolado primeiro → 19 (onboarding) → 18 (resto, site)**. `pnpm check` verde (**1148 testes**, de 952 na Wave 5), `pnpm gates` verde, **build das 2 apps verde** (`turbo run build`), migration `1900` aplicada, seed completo.

| Spec | Estado | Migration | Notas de gate |
|---|---|---|---|
| 18 §1 monorepo | ✅ mergido | — | mecânico; ERP move-se para `apps/erp/` via `git mv`; scripts da raiz delegam em `pnpm --filter erp`/`turbo run`. **Fix de ambiente:** sem `.npmrc` com `public-hoist-pattern[]=@types/*`, pacotes em `.pnpm/` resolviam `@types/react` **fora do repo** → `tsc` com React duplicado (`unique symbol` em `key`). `.env` movido de raiz → `apps/erp/.env` (dotenv carrega do cwd da app). `pnpm install` exige `CI=true` (aborta sem TTY) |
| 19 onboarding/provisionamento | ✅ mergido | `1900` (Assinatura FK escalar + EventoWebhookStripe/TokenHandoff/TokenVerificacaoEmail/ChaveIdempotencia + enums EstadoAssinatura/CicloFaturacao + `User.emailVerificado`) | REJEITADO (2 BLOCKER + 9 MAJOR) → corrigido → APROVADO. BLOCKERs: (1) transição de assinatura em check-then-act — 2 webhooks Stripe concorrentes podiam deixar tenant pago em SUSPENSA → **compare-and-set** (`estado: actual` no `where`, `count!==1`→transição perdida); (2) evento sem tenant resolvido marcado como processado e 200 → Stripe deixava de reentregar → **não grava + 503/Retry-After** para eventos de faturação não resolvidos, e persiste `stripeCustomerId` antes de `subscriptions.create()` |
| 18 site de marketing | ✅ mergido | — | APROVADO (revisão dirigida: sem preços hardcoded, `Idempotency-Key` presente, site relaia `handoffToken` sem inspeccionar claims; relocação de tokens ERP→`packages/brand` value-idêntica). a11y **32/32** WCAG 2.2 AA (11 rotas × 2 temas + movimento reduzido); site lint/typecheck/test 49 testes verdes |

**Conflito de merge:** só `pnpm-lock.yaml` (18↔19) — regenerado com `CI=true pnpm install --no-frozen-lockfile`. ADRs 0006 (monorepo) já no repo; 0007 (Motion), 0008 (analytics privacy-first), 0009 (moeda faturação SaaS) entregues. `stripe@^22` adicionado ao ERP.

**Gaps herdados (follow-up, documentados nos handoffs `feat-1{8,9}-*.md`):** (1) rate-limiter em memória por processo (spec 17) — precisa de Redis antes de abrir o registo público; (2) smoke real contra a API Stripe test-mode não corrido (sem `sk_test_` no ambiente) — chamadas de saída só cobertas com SDK mockado, e os 6 `Price` USD têm de ser criados no Dashboard; (3) fiscalidade MZ da própria subscrição por validar (ADR-0009) — bloqueante antes de produção; (4) Lighthouse ≥95 e deploy real do site não corridos no ambiente (base construída: SSG/ISR, fontes self-hosted, AVIF/WebP, axe verde); (5) locale `en` é stub que degrada para PT-PT (Req 6.1); (6) 6 menores da revisão do 19 em `docs/handoff/feat-19-onboarding.md` §5c (campo `erro` do webhook nunca escrito, cron sem `withApi`, `handoffToken` em claro na `ChaveIdempotencia`, login ambíguo cross-tenant com mesmo email). O provedor de captcha ainda não foi fixado — `captchaToken` vai vazio, mitigado por campo-armadilha + rate-limit dos dois lados.

## ✅ Wave 5 — Funcionalidades + produção (specs 10–17) COMPLETA (2026-07-21)
8 agentes `feat-*` em paralelo (1 worktree cada), merge determinístico e migrations só pelo orquestrador. `pnpm check` verde (**952 testes**, de 767 na Wave 4), `pnpm gates` verde, **build de produção verde** (`output: standalone`), seed completo, **smoke autenticado das 20 páginas novas + exports CSV/XLSX** OK.

| Spec | Estado | Migration | Notas de gate |
|---|---|---|---|
| 10 vendas — encomendas/devoluções/trocas/vendedores | ✅ mergido | `1000` (Encomenda/Devolucao/Troca/Vendedor + enum ENCOMENDA/NOTA_DEVOLUCAO) | REJEITADO 2× (3 BLOCKERs transaccionais: caixa dessincronizada, stock não decrementado, devolução sem NC; depois typecheck vermelho no enum de stock)→corrigido→APROVADO |
| 11 projetos — cronograma/riscos/qualidade/comunicações | ✅ mergido | `1100` (RiscoProjeto/RegistoQualidade/ComunicacaoProjeto/ConfiguracaoProjeto) | APROVADO; 5 findings de UI fechados (badge de tipo, contraste, cores hardcoded→tokens, handoff) |
| 12 relatórios/documentos/exportação | ✅ mergido | — (sem schema; `@react-pdf/renderer`) | APROVADO; PDF fiscal reflecte documento emitido, export CSV/XLSX Decimal-lossless; 2 MAJOR fechados; shim de tipos removido pós-install |
| 13 notificações & email | ✅ mergido | `1300` (Notificacao/PreferenciaNotificacao; `nodemailer`) | REJEITADO 2× (BLOCKER cross-tenant no destinatário; depois tsc no filtro do cron)→corrigido→APROVADO |
| 14 observabilidade & operações | ✅ mergido | — (`pino`/OTel/`prom-client`) | APROVADO; envelopes sem quebra de contrato, ALS de requestId separado, health/ready/metrics; MAJOR wiring de métricas fechado |
| 15 CI/CD & testes | ✅ mergido | — (`.github/**`, `testcontainers`) | REJEITADO (4 BLOCKERs de pipeline: cobertura 3× real, skip mascara falha em CI, NODE_ENV parte build, lockfile)→corrigido→APROVADO |
| 16 infraestrutura & deploy | ✅ mergido | — (`Dockerfile`, `infra/**` Terraform) | APROVADO; App Runner + RDS + Secrets Manager; 4 MAJOR de IaC fechados (NAT, Performance Insights, secrets individuais, lock files); zero segredos no repo |
| 17 segurança & hardening | ✅ mergido | — (`middleware.ts` (hoje `src/proxy.ts`), headers `next.config.ts`) | APROVADO; CORS wildcard removido, CSP(nonce)/HSTS/frame/nosniff, rate-limit alargado, revisão multi-tenant sem BLOCKERs; Aviso 1 (headers importáveis) fechado |

Ordem de merge: 10 → 11 → 13 → 12 → 14 → 17 → 15 → 16. Conflitos aditivos resolvidos pelo orquestrador (`state-machines.ts`, `status-badge.tsx`, `pessoas-projetos.prisma`, `.gitignore`, `next.config.ts`); `health/route.ts` (14 vs 16) resolvido pela versão do 14 (withApi público) com `version`+`Cache-Control` do 16. Deps consolidadas num único `pnpm install`/lockfile por merge.

**2 bugs de integração apanhados no smoke (não visíveis no `pnpm check`):** (1) `/auth/login` sem Suspense boundary para `useSearchParams` partia o build de produção (`output: standalone`) → envolto em Suspense; (2) o middleware do 17 redirigia `/api/health,/ready,/metrics` para login → isentos nos PUBLIC_PATHS (probes precisam de 200 sem sessão).

**qa-e2e (Playwright, 5 fluxos críticos contra build de produção): 27/28 verdes.** Login, caixa, POS, faturação e 3/4 de requisições passam com os envelopes de observabilidade/segurança da Wave 5 intactos. **1 falha pré-existente (NÃO regressão da Wave 5; resolvida em 2026-09-27, #237 — painel + `AbrirRotaReal`):** `02-requisicao` "criar requisição" — navegação client-side para `/compras/requisicoes/novo` mostra a listagem em vez do formulário, porque o interceptor de parallel route `@panel/(.)[id]` captura o segmento literal `novo` (valor válido para `[id]`), ativando modo de interceção que preserva o `children` na lista. Origem: commit base `6adef31` (golden standard, 16 Jul), anterior à Wave 4/5; só se manifesta em build de produção (acesso directo ao URL funciona). **Recomendação ao owner** (fora do âmbito 04–17, por isso não alterado): mudar o interceptor `(.)[id]` para não colidir com rotas estáticas irmãs (`novo`), ou tornar o painel resiliente a `notFound()` (devolver `null` em vez de propagar o 404 ao slot). **Dívida herdada dos pareceres (follow-up):** ver handoffs `feat-1{0..7}-*.md` — janelas de corrida estreitas em NC de devolução/troca, `CSP_ENFORCE` só após smoke em produção, formulários do spec 11 com schema Zod local, `terraform apply` exige NAT/PI/secrets já corrigidos mas não aplicados.

## ✅ Wave 4 — Funcionalidades em falta (specs 04–09) COMPLETA (2026-07-20)
6 agentes `feat-*` em paralelo (1 worktree cada), merge determinístico e migrations só pelo orquestrador. `pnpm check` verde (**767 testes**), `pnpm gates` verde, seed completo aplicado.

| Spec | Estado | Migration | Notas de gate |
|---|---|---|---|
| 04 reconciliação bancária | ✅ mergido | `0400` (itemParId + unique extratoReferencia) | review APROVADO; 3 MAJOR de concorrência → follow-up |
| 05 contagem/reconciliação de stock | ✅ mergido | `0500` (ContagemStock/ItemContagemStock + `CONTAGEM_STOCK`) | REJEITADO→corrigido (reconciliar atómico, tenantId na tx, lançamento em qtd removido)→APROVADO |
| 06 processamento salarial | ✅ mergido | `0600` (FolhaPagamento/LinhaPayroll/TabelaINSS/EscalaoIRPS) | APROVADO; motor 100% cobertura; 3 MAJOR fechados (cancelar idempotente, timeout tx, líquido negativo) |
| 07 recrutamento | ✅ mergido | `0700` (Vaga/Candidato/Candidatura/Entrevista/Historico) | REJEITADO (Decimal SC→CC + bypass máquina de estados)→corrigido→APROVADO |
| 08 benefícios | ✅ mergido | `0800` (Beneficio/BeneficioColaborador) | APROVADO; contrato `linhasPayrollDeBeneficios` para o payroll |
| 09 correções e páginas | ✅ mergido | `0900` (rename enum `TREZENTOS_SESSENTA`→`GRAU_360`, RENAME VALUE) | APROVADO; 2 MAJOR fechados (EquipaService.listar, rota equipa/nova) |

Ordem de merge: 04 → 05 → 06 → 07 → 08 → 09. Conflitos de schema (`pessoas-projetos.prisma`), `state-machines.ts`, `rbac.ts`, `status-badge.tsx` resolvidos aditivamente pelo orquestrador. Infra: `gespro-db` em **:5433** (5432 ocupada), `wt/` excluído de tsc/eslint, teste `tenant-context` alinhado com `runWithTenantContext` async.

**Wave 5 (specs 10–17)**: COMPLETA — ver secção no topo do documento.

## ✅ PROGRAMA COMPLETO (2026-07-11)
Os 3 specs entregues e verificados. `pnpm check` verde (569 testes), `pnpm gates` verde (Dialog 0, `'use client'` 0, `src/data` 0), **28 E2E Playwright** + **13 axe (0 violações WCAG AA)** verdes.
- **Backend**: 144 modelos Prisma, 240 permissões, multi-tenancy, Auth.js (argon2/rate-limit/reset/convite/auditoria), PGC-NIRF (504 contas), integração transaccional real (venda→stock→caixa; receção→stock→conta a pagar; factura→contabilidade; produção→stock; numeração sequencial).
- **UI**: 219 páginas, golden standard sem-modais replicado, Server Components a consumir serviços reais, tokens/dark-mode, patterns, POS full-screen, wizards, kanban DnD, ecrã de auditoria.
- **`zoer_chatbot`**: removido por decisão do owner (rota + hook + componente + dep `@npm_chat2db/zoer-copilot`).
- **Dívida documentada**: custo-hora de produção (tabela de taxas horárias), isolamento de testes de integração (testcontainers vs DB partilhada).
- Login demo: `admin@demo.mz`/`demo1234` (+ gestor/financeiro/operador/leitura). DB: `docker compose up -d` + `pnpm db:seed`.


> Fonte de verdade operacional do orquestrador. Atualizada ao fim de cada wave.

## Legenda de waves
- **Wave 0** — Fundação backend (sequencial, BLOCKING)
- **Wave 1** — Contratos de domínio (7 workstreams paralelos)
- **Wave 2** — Implementação de domínio (7 workstreams paralelos)
- **Wave 3** — Integração transaccional (sequencial)
- **Wave UI-0..2** — Modernização de UI

## Nota de arranque (2026-07-10)
Ao arranque, os specs `01/02/03` e os agentes `.claude/agents/*` **não estavam
disponíveis** — executei a Wave 0 a partir das skills normativas. **Durante a
sessão**, os specs `01/02/03` e o roster completo de agentes foram provisionados.
Re-baseline feito: os specs existem e são a fonte de verdade; a Wave 0 que entreguei
é enxuta face ao `spec 01` (ver [ADR-0002](decisions/0002-wave0-enxuta-vs-spec01.md)).
Decisão de stack (Next.js+Prisma, não Spring): [ADR-0001](decisions/0001-stack-e-scaffolding.md).

## Inventários de domínio (2026-07-10) — input da Wave 1
7 inventários paralelos read-only (A–G) concluídos sobre o código mock. Consolidados
em [docs/handoff/00-mapa-entidades-conflitos.md](handoff/00-mapa-entidades-conflitos.md):
mapa de propriedade de entidades, **20 conflitos a arbitrar** (dois `Cliente`, três
`Cotacao`, dois `Fornecedor`/`PedidoCompra`, `Ativo` sem tenantId, PGC-NIRF placeholder,
numeração partida, kanban afinal read-only, produção sem tipos, Rota dupla-def, …) e
contratos de integração inter-workstream. Gate da Wave 1 depende desta arbitragem.

## Quadro de progresso

| Workstream | Wave | Estado | Notas |
|---|---|---|---|
| backend-foundation | 0α+0β | ✅ | argon2, rate-limit, auditoria, PGC (504 contas), 240 permissões |
| domain-* (7) | 1 contratos | ✅ | 144 modelos, gate code-review APROVADO |
| domain-* (7) | 2 implementação | ✅ | serviços+property tests+actions+seeds; gate APROVADO (2 BLOCKERs + 8 bugs corrigidos) |
| domain-* (7) | 3 integração | ✅ | 5 wirings reais (venda→stock→caixa; receção→stock→conta a pagar; factura→contabilidade; produção→stock; numeração unificada) |
| ui-* (7) | UI-0–2 | ⬜ próximo | spec 03 — depende de decisão do owner |

**Backend Waves 0–3 COMPLETO** (2026-07-10): `pnpm check` exit 0, **569 testes** (incl. integração real contra Postgres). DB com login/RBAC/auditoria/PGC-NIRF + dados demo dos 7 domínios. Dívida conhecida: 1 TODO (custo-hora de produção — tabela de taxas), testes de integração na DB partilhada (isolar com testcontainers), 2.5/2.7 (Server Components + remoção de mocks) a fazer com a UI.

## Wave 1 — Contratos ✅ (2026-07-10)
7 agentes de domínio em paralelo + 0-beta. `pnpm check` exit 0 (prisma validate 144 modelos, tsc 0, eslint 0 erros, 56 testes). Reconciliações do orquestrador no gate:
- **`TENANT_MODELS`/`SOFT_DELETE_MODELS` derivados do `dmmf`** (auto-registo por presença de `tenantId`/`deletedAt`; exclui `LoginAttempt` global) — adicionar um módulo novo já não toca no ficheiro partilhado. 109 modelos tenant-scoped.
- **WS E normalizado para FK escalar** (removidas 19 `@relation` a Tenant + back-refs em `tenant.prisma`) → 7 WS consistentes, `tenant.prisma` desacoplado dos domínios.
- MZ utils: `common.ts` e `mocambique.ts` ambos delegam no mesmo `validarNUIT/BI` (sem divergência) — mantidos.
- Modelos: A=17, B=27, C=12, D=~21, E=27, F=21, G=1(+fundação). Contratos expostos: A(stock), D(lançamento/caixa/série).

### Gate de code-review — 1.ª passagem: REJEITADO (6 BLOCKERs) → ADR-0003
Causa-raiz: consumidores (B/C/E) criaram **tipos-espelho locais** dos contratos dos fornecedores (A/D) que divergiam — `tsc` passava mas a integração da Wave 2 falharia. Arbitragens em [ADR-0003](decisions/0003-gate-wave1-arbitragens.md).

### Ronda de correção (8 agentes via SendMessage, contexto intacto) → gate VERDE
- Fornecedores A/D exportam contratos canónicos; consumidores B/C/E/F **importam** (espelhos eliminados). Removidos os espelhos, o **`tsc` passa a ser o fiscal dos contratos**.
- `TipoSerieDocumento` unificado (18 valores, todos os documentos); `proximoNumeroSerie(tx, tipo, ctx)` assinatura única.
- `tenantId` em todas as tabelas-filho → **139 modelos tenant-scoped** (auto-derivados do dmmf). IVA fração (0.16). `lojaId` removido. Interfaces Rota/Entrega/Abastecimento (F), ContaPagar/Comissão TRANSICOES.
- `pnpm check` exit 0 (validate 144 modelos, tsc 0, eslint 0 erros, 56 testes). 6 BLOCKERs grep-verificados fechados.
- **Re-review focado: APROVADO** — 6 BLOCKERs fechados, sem novas divergências.
- Dívida aceite documentada: paridade enum Prisma↔Zod (`TipoSerieDocumento`) — parity test na Wave 2.

### Infra DB (2026-07-10)
`docker-compose.yml` (PG17) + `.env`. **Migration `20260710071120_init` aplicada** (145 tabelas). Seed de fundação: 5 utilizadores demo (admin/gestor/financeiro/operador/leitura @demo.mz, senha `demo1234`) + 5 roles (84/64/23/22/21 permissões). `prisma.config.ts` ganhou `datasource.url`; seed ganhou `dotenv/config`.

## Fase UI (spec 03)
- **UI-0** ✅ tokens + layout (sessão real) + 13 patterns + golden standard `compras/requisicoes`. Gate: REJEITADO (BLOCKER RSC: funções a atravessar a fronteira servidor→cliente crashavam a listagem — o `pnpm check` não apanha) → corrigido → APROVADO.
- **UI-1** ✅ (núcleo) 7 agentes migraram o núcleo dos 7 domínios (215 page.tsx, **0 `'use client'` em listagem/detalhe**, patterns, actions reais). Gate combinado: `pnpm check` verde + **smoke autenticado em runtime** (login real, 25 páginas). O smoke apanhou **4 crashes que o `pnpm check` não vê**: 3 client components a fazer value-import de `TRANSICOES_*` de módulos `server-only` (→ extraído `src/lib/state-machines.ts` client-safe) e `analytics` com `dynamic({ssr:false})` num Server Component (→ wrapper client). Todas as páginas amostradas: 200.
  - **Cauda para UI-2**: 22 páginas ainda com `Dialog` (sub-páginas/wizards de produção/rh/projetos/vendas/clientes), 4 detalhes ainda a ler `src/data`, alguns estados em falta no `status-badge` (fallback gracioso).
  - **Lição de processo**: verificação de UI exige **smoke autenticado em runtime**, não só `pnpm check`.
- **UI-2** ⬜ próximo: limpar a cauda (Dialog→rotas, remover `src/data`), a11y (axe), E2E Playwright dos fluxos críticos, gates de CI.

## Wave 2 — Implementação ✅ GATE PASSADO (2026-07-10)
Code-review rejeitou (2 BLOCKERs de tenant + 9 avisos) → ronda de correção (6 WS) → **gate verde**. Ver [ADR-0004](decisions/0004-gate-wave2-e-plano-wave3.md).
- **BLOCKERs fechados**: fuga cross-tenant em `marcarItemReconciliado` (D) e `registarVisualizacao` (F).
- **Bugs de correção**: stock atómico (A), máquina de estados na prova de entrega (F), fallback de aprovação (B), `catch` dentro de tx (C), custeio de produção (E), validação de FKs por tenant (D).
- **WS B `prisma as any` removido** → revelou **8 bugs escondidos** (6 `create` sem `tenantId`!) — todos corrigidos; o typecheck agora cobre WS B.
- `pnpm check` exit 0 (**512 testes**), seed completo aplicado. Dívida: alguns testes tocam a DB partilhada (flaky) — isolar por tenant/testcontainers na fase de qualidade.
- **Wave 3** (5 pontos de wiring stubs→reais) planeada em ADR-0004; aguarda ok do owner.

### (histórico da 1.ª passagem)
7 WS implementados: **509 testes verdes** (`pnpm check` exit 0). Seed completo aplicado à DB (Fornecedor 5, Cliente 5, RequisicaoCompra 5, Colaborador 2, Viatura 2, **ContaPGC 502**, **Permission 240**). Reconciliações do gate: seed do compras alinhado ao schema (enums/campos); catálogo de permissões expandido 84→**240** (cobre as 169 usadas pelas actions, 0 em falta); `seed/index.ts` liga os 7 domínios. Padrão comum: D/E/F usam `prismaBase.$transaction` (client cru) com `tenantId` explícito — **em revisão** (isolamento). Adiado p/ fase UI: 2.5 (Server Components) e 2.7 (remoção de mocks).

### Detalhe original (histórico)
7 agentes de domínio (contexto Wave 1 intacto), tasks 2.1–2.4: serviços que cumprem as interfaces, property tests + unit (≥80%), Server Actions via `createSafeAction`, seeds dos mocks (D: +ContaPGC das 504 contas). **Adiado para a fase de UI**: 2.5 (conversão de páginas para Server Components) e 2.7 (remoção de mocks) — evita partir as páginas mock antes da migração visual. Cross-WS via interfaces (mock nos testes; integração transaccional real = Wave 3). Merge por mim na ordem A,D,B,C,E,F,G após parecer.

## Wave 0 — Fundação ✅ GATE VERDE (2026-07-10)

`pnpm check` exit 0 = `prisma validate` + `tsc --noEmit` + `eslint` (0 erros) + `vitest` (7/7).

| # | Entregável | Estado |
|---|---|---|
| 1 | Deps backend (Prisma 7.8, Auth.js v5, bcrypt, vitest, fast-check, pg adapter) + `pnpm check` | ✅ |
| 2 | Schema folder Prisma: datasource, generator, Tenant, User, Role, Permission, join tables, AuditLog | ✅ |
| 3 | `server/db/client.ts` (base + extended) + `tenant-extension.ts` (AsyncLocalStorage, TENANT_MODELS, soft delete) | ✅ |
| 4 | Hierarquia `AppError` (`lib/errors.ts`) | ✅ |
| 5 | `createSafeAction` + `ActionResult` (`server/safe-action.ts`), `withApi` (`lib/api/with-api.ts`), `paginate()` | ✅ |
| 6 | Auth.js Credentials+JWT (sessão com tenant/permissões) + `can()`/`requirePermission()` + route handler | ✅ |
| 7 | Seeds RBAC (10 permissões) + tenant/role/utilizador demo | ✅ |
| 8 | vitest + testes (errors, paginate property-test, contexto de tenant) | ✅ |
| 9 | Gate `pnpm check` verde | ✅ |

### Decisões e desvios da Wave 0
- **Prisma 7**: `url` saiu do schema → `prisma.config.ts` + driver adapter `@prisma/adapter-pg`.
- **Auth.js**: Credentials + JWT **sem** PrismaAdapter (login real só precisa de User+bcrypt) — dispensa tabelas Account/Session/VerificationToken. Login multi-tenant passa `tenant` (slug) opcional.
- **`next lint` removido no Next 16** e `eslint.config.mjs` (FlatCompat) rebentava com eslint 9 → reescrito para flat config nativo do `eslint-config-next`. `lint` agora é `eslint .`.
- **Middleware de protecção**: adiado. A protecção de rotas far-se-á no layout do `(dashboard)` (Server Component) na integração de UI — evita o split edge/node do Auth.js. Auth.js está configurado e usável já.

### Bloqueios / dívida conhecida
- **Migrations adiadas**: ambiente sem `DATABASE_URL`. Schema valida offline; a 1ª migration gera-se quando houver Postgres (`pnpm db:migrate:dev`). Credenciais demo: `admin@demo.mz` / `demo1234` (após `pnpm db:seed`).
- **140 violações de lint pré-existentes** (`react-hooks/purity|immutability|set-state-in-effect`, regras novas do React Compiler no eslint-config-next 16) nas 195 páginas → rebaixadas a **warning**; a levar a zero nas waves de UI. Código novo cumpre o ruleset completo.
- **`revalidateTag`→`updateTag`**: Next 16 mudou a assinatura de `revalidateTag`; `safe-action` usa `updateTag(tag)`.

## Decisões (ADR)
- [0001 — Stack e scaffolding do programa](decisions/0001-stack-e-scaffolding.md)
