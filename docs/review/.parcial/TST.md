## Testes

### [TST-01] As golden fixtures de DFC, projecção e balancete nunca correm no CI
- **Categoria:** Testes
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/src/server/services/financas/__tests__/projecao.golden.test.ts:28-33` define `const noCI = Boolean(process.env.CI)`, com o comentário «No CI … a fixture nunca bate». `:68` usa `describe.skipIf(!hasDB || noCI)`.
  - O mesmo padrão repete-se em `dfc.golden.test.ts:50,60`, `balancete-verificacao.golden.test.ts:34,129`, `dfc-golden-sentinela.autoteste.test.ts:28,114` e `dfc.impedimentos-isolamento.test.ts:89,118`.
  - O job `test` (`.github/workflows/ci.yml:150-205`) corre com `CI=true`.
- **Problema:** os oráculos externos da spec 22 e do ADR-0040 dependem do dia em que o seed correu e de a base local não ter resíduos. Por isso só correm localmente, onde falham por resíduos e acabam ignorados.
- **Impacto:** uma regressão na DFC, na projecção ou no balancete de verificação passa todos os gates de merge. O verificador que a doutrina agentic declara «externo» não trava nada.
- **Recomendação:** tornar as fixtures independentes da data, com relógio congelado ou data-âncora num tenant próprio dentro do Testcontainers (molde: `test/integration/tesouraria-tenant-sintetico.test.ts`). Depois movê-las para `test/integration/` e retirar o `noCI`.
- **Critérios de aceitação:**
  - [ ] `rg "noCI" apps/erp/src` não devolve nada.
  - [ ] O job `integration` executa os cinco oráculos, sem os saltar.
  - [ ] Uma alteração deliberada numa rubrica da DFC deixa o job vermelho.
- **Referências:** #237, spec 22, ADR-0036/0037/0040
- **Labels:** `testes`, `ci`, `financas`, `p1`

### [TST-02] O «teste de isolamento multi-tenant» não exercita a extensão de tenant
- **Categoria:** Testes
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/test/integration/tenant-isolation.test.ts:37-41` cria um `PrismaClient` cru. Em `:96-99` diz «a extensão multi-tenant … não está aqui» e testa um `WHERE` escrito à mão. Em `:53-58` afirma `count >= 0`, que é sempre verdade.
  - Nenhum teste referencia `tenantExtension`, `TENANT_MODELS` ou `INJECT_WHERE` (`src/server/db/tenant-extension.ts:45-102`).
- **Problema:** o mecanismo central de isolamento não tem testes directos:
  - injecção em `create*`, `find*`, `*Many`, `count`, `aggregate` e `groupBy`;
  - o filtro `deletedAt`;
  - as excepções a essa injecção;
  - as operações que deliberadamente não injectam.

  A cobertura que existe é indirecta: há 404 cross-tenant em cerca de 50 testes de serviços.
- **Impacto:** uma alteração à extensão passa despercebida em qualquer modelo sem caso 404 próprio, por exemplo remover `groupBy` de `INJECT_WHERE`. O nome do ficheiro dá uma falsa garantia.
- **Recomendação:** reescrever o teste contra o `prisma` estendido, com dois tenants e uma tabela de operação × modelo. Cobrir também `SEM_CONTEXTO_TENANT` e as quatro operações que não injectam, documentadas como contrato. Juntar um teste que derive `TENANT_MODELS` do dmmf e o compare com uma lista aprovada.
- **Critérios de aceitação:**
  - [ ] Os testes usam `prisma` de `@/server/db/client` dentro de `runWithTenantContext`.
  - [ ] Cobrem `findMany`, `findFirst`, `count`, `aggregate`, `groupBy`, `updateMany`, `deleteMany`, `create`, `createMany` e o filtro `deletedAt`.
  - [ ] Remover `groupBy` de `INJECT_WHERE` deixa o teste vermelho.
- **Referências:** CLAUDE.md «Multi-tenancy»; spec 17
- **Labels:** `testes`, `security`, `multi-tenant`, `p1`

### [TST-03] A permissão declarada em cada action não tem oráculo; acções fiscais críticas não têm teste negativo
- **Categoria:** Testes
- **Severidade:** Alta
- **Confiança:** Média
- **Esforço estimado:** M
- **Evidência:**
  - Por ficheiro de actions, contando os testes que importam o módulo:
    - com 0 testes: `financas-iva.actions` (4 actions), `fluxo-caixa.actions` (9), `reconciliacao.actions` (16), `tesouraria.actions` (6), `transporte.actions` (30), `modulos.actions` e `verificacao-email.actions`;
    - `faturacao.actions` (38 actions) só é importado por 2 testes.
  - Nenhum teste nega a um papel sem permissão `emitirFatura` (`apps/erp/src/server/actions/faturacao.actions.ts:80`), `emitirNotaCredito` (`:119`), `emitirNotaDebito` (`:168`) ou `fecharPeriodo` (`contabilidade.actions.ts:296`).
  - O pipeline genérico está testado (`safe-action-leitura.test.ts:99-117`, `modulos-pipeline-26`).
- **Problema:** o par action → código de permissão nunca é verificado. Uma `permission: 'faturacao:ver'` copiada para uma action de emissão compila e passa nos gates e em toda a suite.
- **Impacto:** escalada de privilégio dentro do tenant: OPERADOR ou LEITURA a emitir documentos fiscais, fechar períodos ou apurar IVA. O #41 é um precedente.
- **Recomendação:**
  - Expor a `permission` como metadado do `createSafeAction`.
  - Criar um teste tabular que compare todas as actions exportadas com um snapshot action→permissão aprovado; o diff do snapshot revê-se como RBAC.
  - Juntar testes de integração negativos para as acções fiscais críticas.
- **Critérios de aceitação:**
  - [ ] O snapshot cobre 100 % das actions exportadas.
  - [ ] Trocar a permissão de `emitirFatura` faz o teste falhar.
  - [ ] Há FORBIDDEN de integração para `emitirFatura`, `emitirNotaCredito`, `fecharPeriodo`, `apurarIva` e a venda POS.
- **Referências:** `prisma/seed/rbac.ts`; #41; ADR-0051
- **Labels:** `testes`, `security`, `rbac`, `p1`

### [TST-04] As trancas de concorrência estão provadas de forma desigual: há testes por sorte e transições sem teste
- **Categoria:** Testes
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** L
- **Evidência:**
  - Seguem o molde determinista com `pg_stat_activity` 11 ficheiros, entre eles `caixa-fecho-tranca-558`, `venda-transitar-tranca-559`, `ordem-producao-tranca-557`, `periodo-trancamento` e `nc-accoes`.
  - Usam `Promise.allSettled` sem forçar a sobreposição, ou seja, por sorte:
    - `apps/erp/test/integration/conta-pagar-pagamento-concorrente-554.test.ts:110`;
    - `folha-pagamento-concorrente-555.test.ts:122,140,158`;
    - `lancamento-estorno-concorrente.test.ts:165`;
    - `series-documento.test.ts:132`.
  - Têm tranca no código mas nenhum teste de corrida contra PG:
    - `registarPagamento` da factura (`faturacao.service.ts:1173`);
    - abertura de sessão POS (`sessao-pos-caixa.ts:25`);
    - devolução (`devolucao.service.ts:289`);
    - aplicação de resultado (`aplicacao-resultado.service.ts:119`);
    - abertura de reconciliação (`reconciliacao.service.ts:123`).
  - A numeração sem lacunas sob concorrência só é afirmada de forma indirecta (`hash-documento-336.test.ts:312-316`).
- **Problema:** já houve cinco defeitos de corrida reais (#554, #555, #557, #558, #559). Um teste por sorte passa mesmo que a tranca seja removida.
- **Impacto:** pagamentos duplicados, folha paga duas vezes, `totalPago` perdido, buracos ou duplicados na numeração fiscal.
- **Recomendação:**
  - Converter #554, #555 e o estorno para o molde `caixa-fecho-tranca-558`.
  - Acrescentar testes deterministas para as cinco transições sem teste.
  - Acrescentar um teste de N emissões concorrentes que afirme a sequência `{1..N}`.
- **Critérios de aceitação:**
  - [ ] Remover o `FOR UPDATE` de cada serviço listado deixa o teste vermelho em 10 de 10 corridas.
  - [ ] Existe um teste de N≥8 emissões que afirma uma sequência contígua.
- **Referências:** CLAUDE.md «Trancas nas transições»; #253; #554–#559
- **Labels:** `testes`, `concorrencia`, `financas`, `p1`

### [TST-05] O webhook Stripe nunca é testado com uma assinatura nem com um payload reais
- **Categoria:** Testes
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/app/api/webhooks/__tests__/stripe-handler.test.ts:21-24` dobra `verificarAssinaturaWebhook`.
  - `assinatura.service.test.ts:34,81,609-620` dobra `constructEvent`.
  - `test/integration/stripe-ordem-eventos-561.test.ts:69-80` monta eventos mínimos à mão.
  - Não há `generateTestHeaderString` nem fixtures de eventos Stripe.
- **Problema:** a integração é verificada contra objectos inventados. Ficam por provar o HMAC real, a tolerância de timestamp e os campos lidos nas formas reais dos eventos.
- **Impacto:** uma actualização do SDK (`^22.3.2`) ou da versão da API pode mudar a forma dos eventos sem aviso, com assinaturas que não activam, Leitura indevida ou acesso grátis. A Fase 2 do ADR-0052 vai mexer neste webhook.
- **Recomendação:** acrescentar fixtures JSON capturadas pelo Stripe CLI e um teste do Route Handler assinado com `generateTestHeaderString`.
- **Critérios de aceitação:**
  - [ ] Há 5 ou mais fixtures reais versionadas.
  - [ ] `POST /api/webhooks/stripe` com assinatura real afirma a transição na base.
  - [ ] Um timestamp fora da tolerância dá 400.
- **Referências:** ADR-0009; ADR-0021; ADR-0052; #561
- **Labels:** `testes`, `billing`, `contrato`, `p2`

### [TST-06] Testes de IVA e de estorno fabricam lançamentos por INSERT directo e com número inventado
- **Categoria:** Testes
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/test/integration/apuramento-iva-estorno-concorrente.test.ts:73-96`: `db.lancamento.create({ numero: '000001', … })` seguido de `partidaLancamento.createMany`.
  - O mesmo acontece em `apuramento-iva-estorno-periodo-fechado.test.ts:57,73`, `apuramento-iva-prorata-isentas.test.ts:82,98,137`, `apuramento-iva-reproducibilidade.test.ts:157,195,385,400`, `lancamento-estorno-concorrente.test.ts:47,63` e `abertura-leitores-por-datas.test.ts:154,174,555,572`.
  - Ao todo são 13 escritas de lançamento e 8 de partidas em 8 ficheiros.
  - `scripts/gate-periodo.mjs:52,69,92` exclui os testes.
- **Problema:** o estado de partida não passa por `criarLancamento`/`registarLancamentoContabilistico`, contra a regra «o número nunca se inventa».
- **Impacto:** se o escritor real mudar a forma do lançamento, os testes do apurador ficam verdes enquanto o produto falha.
- **Recomendação:** um helper de teste que semeie pelos escritores reais. Estender o `gate-periodo` a `test/`, com excepções justificadas.
- **Critérios de aceitação:**
  - [ ] `rg "\.lancamento\.create\(" test/integration` devolve 0 resultados ou só excepções comentadas.
  - [ ] Nenhum teste escreve `numero:` literal em `Lancamento`.
- **Referências:** CLAUDE.md «Exercício e período contabilístico», «Séries de documento»
- **Labels:** `testes`, `contabilidade`, `p2`

### [TST-07] Dois testes testam uma cópia local da lógica, não o código de produção
- **Categoria:** Testes
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/hooks/usePermissions.test.ts:21-28` define `buildCanFns` localmente e nunca importa o hook. Já está declarado como dívida em `docs/status.md:19`.
  - `src/server/services/comercial/__tests__/comissao-calculo.test.ts:39-60` reimplementa `calcularComissaoPura`. A lógica real está inline em `comissao.service.ts:289-296`; são 331 linhas de property tests sobre uma cópia.
- **Problema:** os testes passam qualquer que seja o comportamento do produto.
- **Impacto:** o cálculo de comissões, que alimenta o payroll, não tem oráculo real.
- **Recomendação:** extrair do serviço uma função pura exportada e apontar os testes para ela. Testar `usePermissions` com `renderHook`.
- **Critérios de aceitação:**
  - [ ] Os dois testes importam o código de produção.
  - [ ] Mudar o bónus de 10 % para 11 % no serviço deixa o teste vermelho.
- **Referências:** `docs/status.md:19`
- **Labels:** `testes`, `comercial`, `p2`

### [TST-08] Limiares de cobertura parados desde Julho e sem a suite de integração
- **Categoria:** Testes
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/vitest.config.ts:40-49` fixa `lines: 18, functions: 14, branches: 13, statements: 18`, com o comentário «DEVE subir ~5pp por trimestre». Não muda desde `c36dfedd` (2026-07-20).
  - O job `integration` (`ci.yml:253`) corre sem `--coverage`.
- **Problema/Impacto:** os serviços críticos são exercitados sobretudo pela integração, que fica fora da medição. Um serviço novo sem teste nenhum não mexe o limiar.
- **Recomendação:**
  - Medir também a integração e fundir os relatórios.
  - Subir os limiares para a baseline − 1pp.
  - Acrescentar limiares por directório (`services/financas`, `comercial`, `server/db`).
- **Critérios de aceitação:**
  - [ ] O relatório do CI inclui a integração.
  - [ ] Os limiares ficam ≥ baseline − 1pp.
  - [ ] Há limiares por pasta.
- **Referências:** spec 15
- **Labels:** `testes`, `ci`, `p2`

### [TST-09] No CI, os E2E retentam em silêncio e correm contra `next dev`, não contra o build de produção
- **Categoria:** Testes
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/playwright.config.ts:28-29`: o comentário «Não retentar em CI» é seguido de `retries: process.env.CI ? 1 : 0`.
  - `:87-91`: `webServer.command: 'pnpm dev'`.
  - O job `build` (`ci.yml:528-572`) não corre E2E contra `next start`.
- **Problema:** um teste instável passa à segunda tentativa. Defeitos que só aparecem em produção, que o CLAUDE.md documenta (interceptor `novo`, proxy fora de `src/`, Suspense no prerender), nunca são exercitados.
- **Impacto:** instabilidade e regressões de routing chegam ao `main`.
- **Recomendação:** `retries: 0`, ou falhar o job se houver testes `flaky`. Correr um subconjunto smoke (login, `novo` dos painéis, POS, emissão) contra `next build && next start`.
- **Critérios de aceitação:**
  - [ ] O comentário e a configuração dizem o mesmo.
  - [ ] Um teste flaky faz o job falhar.
  - [ ] Há um job E2E contra `next start` que cobre `/<lista>/novo`.
- **Referências:** CLAUDE.md «Golden standard», «Build de produção»; #530/#540
- **Labels:** `testes`, `e2e`, `ci`, `p2`

### [TST-10] E2E que saltam em silêncio quando falta um dado do seed
- **Categoria:** Testes
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:** `apps/erp/e2e/42-payroll-pagar-96.spec.ts:39`, `e2e/43-stock-saldos-80.spec.ts:113,146`, `e2e/47-utilizador-papeis-176.spec.ts:210` e `e2e/41-fatura-vencida.spec.ts:65` fazem `test.skip` condicionado a dados do tenant `demo`.
- **Problema/Impacto:** um resíduo ou uma mudança no seed transforma o teste em «skipped» e o job continua verde.
- **Recomendação:** cada spec cria o seu próprio pré-requisito. O CI falha se a contagem de testes skipped subir.
- **Critérios de aceitação:**
  - [ ] Nenhum `test.skip` condicionado a dados do `demo`.
  - [ ] O CI verifica a contagem de skipped.
- **Referências:** `e2e/helpers/db.ts`
- **Labels:** `testes`, `e2e`, `p3`

### [TST-11] O duplo global de módulos não é tipado e põe tudo ACTIVO
- **Categoria:** Testes
- **Severidade:** Baixa
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/test/setup-unit-modulos.ts:21-40` faz `vi.mock` de `@/server/modulos/estado` e de `modulos.service` (só `marcarModuloUsado`), sem `satisfies typeof import(...)`.
  - O módulo real exporta mais: `modulos.service.ts:56,101,119,195`.
- **Problema/Impacto:** a assinatura do duplo pode divergir do real sem erro. Nenhum teste unitário vê `DESLIGADO` ou `LEITURA`.
- **Recomendação:** tipar as fábricas e oferecer um helper `comModulos({ VENDAS: 'DESLIGADO' })`.
- **Critérios de aceitação:**
  - [ ] Mudar a assinatura de `contextoModulos` parte o `tsc` do setup.
  - [ ] Pelo menos um teste de menu ou KPI usa `DESLIGADO`.
- **Referências:** ADR-0051; spec 26
- **Labels:** `testes`, `modulos`, `p3`

### [TST-12] Integração dependente do relógio real, sem corrida nas fronteiras de ano
- **Categoria:** Testes
- **Severidade:** Baixa
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - Sete testes de integração derivam o ano do relógio real, por exemplo `apps/erp/test/integration/series-documento.test.ts:27-29` e `troca-serie-nc-tranca-331.test.ts:34`.
  - `tenant-bootstrap.ts:187-195` muda de comportamento em Dezembro.
  - Precedente: #699 (`6a9377ec`).
- **Problema/Impacto:** bombas-relógio que rebentam em todos os branches ao mesmo tempo, sem alteração de código.
- **Recomendação:** um workflow agendado com o relógio deslocado para 31/12 23:30, 01/01 00:30 (Maputo) e 28/29 de Fevereiro.
- **Critérios de aceitação:**
  - [ ] Workflow agendado com 3 datas-fronteira.
  - [ ] As falhas abrem issue automaticamente.
- **Referências:** #699; CLAUDE.md «Datas»
- **Labels:** `testes`, `ci`, `p3`
