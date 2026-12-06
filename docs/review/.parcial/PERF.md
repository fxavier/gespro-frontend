## Performance

### [PERF-01] Faltam os índices de FK que as cargas de relação do Prisma usam (I2–I4 nunca aplicados; 116 relações no mesmo padrão)
- **Categoria:** Performance
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `perf/sql/proposed-indexes.sql:23-47` propõe `ItemVenda(vendaId)`, `PagamentoVenda(vendaId)` e `LinhaFatura(faturaId, ordemLinha)`. Nenhuma migração os contém.
  - Os modelos só têm índices que começam por `tenantId`: `apps/erp/prisma/schema/comercial.prisma:416,433`; `financas.prisma:861`; `financas.prisma:647` (`PartidaLancamento @@index([tenantId, lancamentoId])`).
  - Medição: `perf/explain/q08-itemvenda-por-venda-antes.txt:3` mostra um Seq Scan de 614 ms. No `q10`, `LinhaFatura` dá 556 ms a frio; com o índice, 0,11–0,17 ms.
  - Caminhos quentes:
    - `src/server/services/comercial/venda.service.ts:549` (`include: { itens, pagamentos }` dentro da tx do POS);
    - `faturacao.service.ts:1138` (listagem de facturas);
    - `contabilidade.service.ts:1026,1414` (partidas).
  - Varrimento do schema: 116 `@relation(fields:[fk])` sem nenhum índice que comece pela FK.
- **Problema:** o `include` faz `WHERE fk IN (...)` sem `tenantId`, e o índice `(tenantId, fk)` não serve (o PG17 não tem skip scan). O resultado é um Seq Scan sobre a tabela de todos os tenants.
- **Impacto:** acontece em cada venda POS (dentro da tx que tranca a série), em cada página de facturas e no diário. O custo cresce com o volume **global**, não com o do tenant.
- **Recomendação:**
  - Acrescentar `@@index([vendaId])`, `@@index([faturaId, ordemLinha])`, `@@index([lancamentoId])`, etc., começando pelas linhas de documento e pelas partidas.
  - Migrações com `CREATE INDEX CONCURRENTLY` escritas à mão.
  - Um gate que recuse `@relation(fields:[x])` sem índice que comece por `x`.
- **Critérios de aceitação:**
  - [ ] Migração com I2, I3, I4 e `PartidaLancamento(lancamentoId)`; `migrate diff` vazio.
  - [ ] `EXPLAIN (ANALYZE, BUFFERS)` de Q08–Q10 abaixo de 1 ms, guardado em `perf/explain/*-depois.txt`.
  - [ ] Gate com as excepções a zero ou justificadas.
- **Referências:** ADR-0018 §5; `docs/handoff/w8-desempenho.md` §4–§5
- **Labels:** `performance`, `database`, `p1`

### [PERF-02] A paginação por cursor com `orderBy` não-único devolve a tabela inteira (D4), e falta o índice I1 do MovimentoStock
- **Categoria:** Performance
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/src/server/db/paginate.ts:18-29` usa `cursor:{id}` + `skip:1` sem desempate.
  - Cerca de 45 chamadores ordenam por uma coluna não-única, por exemplo `stock.service.ts:395`, `contabilidade.service.ts:1422`, `faturacao.service.ts:2368` e `compras/fornecedor.service.ts:208`.
  - `perf/explain/q06-stock-pagina-funda-capturada-antes.txt:3` mostra `rows=204088` numa página de 51.
  - `prisma/schema/inventario.prisma:263-268` não tem `(tenantId, createdAt)`.
  - Na fase A, a listagem deu 6 919 ms p95 e a página funda 13 252 ms, contra um SLO de 800 ms.
- **Problema:** o Prisma emite SQL sem `LIMIT` efectivo e aplica o `take` em memória.
- **Impacto:** a listagem de movimentos de stock falha hoje o SLO em 8× a 16×. O export genérico herda o mesmo custo. Cresce linearmente com o histórico do tenant.
- **Recomendação:** o `paginate` passa a acrescentar sempre `{ id }` ao `orderBy` (ou keyset explícito), e cria-se o I1 `MovimentoStock(tenantId, createdAt, id)`.
- **Critérios de aceitação:**
  - [ ] Teste: a página N devolve no máximo `take+1` linhas, medido pelo log de queries.
  - [ ] `EXPLAIN` de Q05/Q07 abaixo de 1 ms.
  - [ ] k6 `movimentos-stock.js` com p95 abaixo de 800 ms.
- **Referências:** handoff w8-desempenho D4, Q05–Q07
- **Labels:** `performance`, `database`, `p1`

### [PERF-03] KPIs de páginas calculados com `findMany({ take: 1000 })` em vez de `aggregate`/`count`, e errados acima de 1 000 registos
- **Categoria:** Performance
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/app/(dashboard)/faturacao/page.tsx:32-46`: 3× `listarFaturas({take:1000})`, cada uma com `linhas` (`faturacao.service.ts:1137-1140`), só para somar `total`.
  - `faturacao/dashboard/page.tsx:32-45`: 4×.
  - `fornecedores/lista/page.tsx:68-76`: dois em sequência, com o comentário «pode ser implementado com countQuery».
  - Há 10 ficheiros no total (`git grep "take: 1000" -- 'src/app/**/page.tsx'`).
- **Problema:** cada visita transfere até 4 × 1 001 documentos mais as suas linhas, e ocupa 4–8 ligações do pool. Os KPIs ficam **errados** acima de 1 000 documentos, porque somam só a primeira página.
- **Impacto:** a página de entrada das finanças fica lenta e mostra números errados. Algumas visitas concorrentes esgotam o pool e arrastam o POS.
- **Recomendação:** serviços `kpis*` com `groupBy`/`_sum`/`_count`, e as cascatas sequenciais passam a `Promise.all`.
- **Critérios de aceitação:**
  - [ ] Nenhum `take: 1000` em `page.tsx`, com gate ou lint.
  - [ ] Teste com mais de 1 000 facturas: os KPIs batem com `SUM`/`COUNT` em SQL.
- **Referências:** CLAUDE.md «Acima de uma página de registos…»; handoff D6
- **Labels:** `performance`, `bug`, `p1`

### [PERF-05] A venda POS tranca a série no início da tx e serializa todas as vendas do tenant
- **Categoria:** Performance
- **Severidade:** Média
- **Confiança:** Média
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/src/server/services/comercial/venda.service.ts:485-496`: `proximoNumeroSerie('VENDA')` é o primeiro passo da tx, seguido de `include` (`:549`), baixas de stock (`:563`), emissão (`:675`) e lançamento.
  - `contabilidade.service.ts:488-490` tranca o `Diario`.
  - Na fase A, Q15 mediu 20,4 ms de espera média de lock.
- **Problema:** a série fica trancada durante toda a tx, incluindo os seq scans do PERF-01. O débito por tenant fica limitado a 1/(duração da tx).
- **Impacto:** aceitável com 1–3 caixas. Com 10× terminais na mesma série, as tx entram em fila e esbarram no `timeout` de 5 s.
- **Recomendação:**
  - Medir primeiro (k6 com N terminais no mesmo tenant).
  - Mover a numeração para o fim da tx.
  - Ordenar as baixas por `(produtoId, localizacao)`.
  - Avaliar séries por terminal.
- **Critérios de aceitação:**
  - [ ] k6 com 10 VUs no mesmo tenant: p95 abaixo de 1 500 ms e 0 deadlocks.
  - [ ] A numeração continua sem lacunas.
- **Referências:** CLAUDE.md (ordem de trancas); ADR-0041
- **Labels:** `performance`, `concorrencia`, `p2`

### [PERF-06] CPU síncrona no pedido: PDF do balancete até 3 000 linhas (~11 s de event loop) e XLSX em memória, sem limite global
- **Categoria:** Performance
- **Severidade:** Alta
- **Confiança:** Média
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/src/lib/documents/balancete-paginas.ts:15-17`: `MAX_LINHAS_PDF_BALANCETE = 3000` a ~3,7 ms/linha.
  - `pdf/balancete-pdf.tsx:302` usa `renderToBuffer`.
  - `src/lib/reporting/xlsx.ts:66` usa `XLSX.write` síncrono.
  - `src/lib/api/with-api.ts:214-216`: o limite de exportação é por utilizador e rota, não global.
- **Problema:** um PDF grande congela o processo durante segundos. POS, webhooks e `/api/health` ficam parados.
- **Impacto:** dois contabilistas a exportar no fecho do mês param o ERP inteiro com 2 réplicas, e a sonda pode reciclar a instância a meio.
- **Recomendação:**
  - Baixar o tecto interactivo para ~150 linhas, ou gerar o PDF num `worker_thread` com semáforo.
  - XLSX em streaming (`exceljs` `WorkbookWriter`).
  - Métrica de event-loop lag.
- **Critérios de aceitação:**
  - [ ] A métrica de event-loop lag existe.
  - [ ] Um PDF de 3 000 linhas em paralelo com k6 POS degrada o p95 do POS no máximo 20 %.
- **Referências:** CLAUDE.md (`@react-pdf` síncrono); `perf/README.md`
- **Labels:** `performance`, `resiliencia`, `p1`

### [PERF-08] O cron `transporte-alertas` faz O(alertas × utilizadores × ~6 consultas) e envia e-mails sem limite, para todos os tenants num só pedido
- **Categoria:** Performance
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/src/app/api/cron/transporte-alertas/route.ts:79-100`: dois `for` encaixados com `await notificacaoService.emitir`.
  - `notificacao.service.ts:63-147`: cada `emitir` faz `estadoDoTenant` (3 consultas), 3 `findFirst`, `create` e um `void` de e-mail.
  - `route.ts:121`: um `for` sequencial sobre todos os tenants.
- **Problema/Impacto:** com 100 tenants × 20 alertas × 5 utilizadores são ~70 000 consultas sequenciais, acima dos 30 min do `--max-time`. Isso dispara o retry do `curl` (RES-08) e milhares de envios SMTP concorrentes.
- **Recomendação:**
  - Ler o estado dos módulos e as preferências uma vez por tenant.
  - Gravar com `createManyAndReturn` e despachar com concorrência limitada.
  - Processar os tenants em lotes.
- **Critérios de aceitação:**
  - [ ] Teste com 3 tenants × 10 alertas × 5 utilizadores: o número de consultas é O(tenants).
  - [ ] No máximo N envios SMTP concorrentes.
- **Referências:** `docs/runbooks/agendador.md`; CLAUDE.md «Notificações»
- **Labels:** `performance`, `cron`, `p2`

### [PERF-09] Pesquisas `contains`/`insensitive` (71 usos) sem índice trigram, incluindo pesquisa por JOIN sobre MovimentoStock
- **Categoria:** Performance
- **Severidade:** Média
- **Confiança:** Média
- **Esforço estimado:** M
- **Evidência:**
  - 71 `mode: 'insensitive'` em `apps/erp/src/server/services`; 0 `pg_trgm` em `prisma/`.
  - `stock.service.ts:367-386` pesquisa `produto.nome/sku` e `motivo` sobre MovimentoStock.
- **Problema/Impacto:** `ILIKE '%x%'` percorre todas as linhas do tenant. Nas tabelas de histórico cresce linearmente.
- **Recomendação:** `pg_trgm` com índices GIN nas colunas pesquisadas das tabelas grandes. No histórico, filtrar por `produtoId`.
- **Critérios de aceitação:**
  - [ ] `EXPLAIN` da pesquisa de movimentos abaixo de 100 ms na BD de volume.
- **Referências:** ADR-0018
- **Labels:** `performance`, `database`, `p2`

### [PERF-10] `contextoModulos`: 2 round-trips sequenciais por action e handler, sem memoização fora de RSC
- **Categoria:** Performance
- **Severidade:** Baixa
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:** `apps/erp/src/server/modulos/estado.ts:36-50` faz `Promise.all` seguido de `planoModulo.findMany`. O `React.cache` em `:76-79` só memoiza em RSC. Já é dívida declarada em `docs/status.md:18-19`.
- **Problema/Impacto:** 3 consultas fixas em 100 % das mutações. A cache entre pedidos está proibida pelo ADR-0051.
- **Recomendação:** uma única consulta com JOIN.
- **Critérios de aceitação:**
  - [ ] `lerEntradasEstado` faz 1 ida à base.
  - [ ] `modulos-pipeline-26` continua verde.
- **Referências:** ADR-0051
- **Labels:** `performance`, `tech-debt`, `p3`

### [PERF-11] Analytics: KPI de stock hidrata todos os `SaldoStock`, cache por instância e tags globais
- **Categoria:** Performance
- **Severidade:** Baixa
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/server/services/plataforma/analytics.service.ts:121-124`: `findMany` sem `take`, com a soma feita em JS.
  - `:449-497`: `unstable_cache` com tags iguais para todos os tenants.
- **Problema/Impacto:** a agregação em JS escala com N tenants × réplicas por minuto (limitada pelo `revalidate: 60`).
- **Recomendação:** `SUM`/`COUNT(DISTINCT)` em SQL, e tags com `tenantId` (ver ARQ-13).
- **Critérios de aceitação:**
  - [ ] Uma consulta agregada por métrica.
- **Referências:** ADR-0014
- **Labels:** `performance`, `p3`

### [PERF-12] A linha de base de desempenho está por fechar: a fase B nunca correu e o gate de CI é permissivo
- **Categoria:** Performance
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `perf/baseline.json` não existe, e o `perf/README.md` diz que o comparador está em «modo permissivo».
  - `docs/handoff/w8-desempenho.md` §1: as tasks 3.4, 3.5 e 3.9 (tenants por instância) estão por fechar.
- **Problema/Impacto:** as regressões entram sem sinal e a capacidade de produção é desconhecida.
- **Recomendação:** aplicar PERF-01/02, correr a fase B e versionar a baseline. O job `perf` passa a bloqueante.
- **Critérios de aceitação:**
  - [ ] `perf/baseline.json` versionado; o job falha com mais de 20 % de degradação.
  - [ ] O número de tenants por instância fica registado.
- **Referências:** ADR-0018; `.github/workflows/perf.yml`
- **Labels:** `performance`, `humano`, `p2`
