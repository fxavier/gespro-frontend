## Dimensão D — Arquitectura e qualidade de código (commit `d7a2b3a7`)

Revi tudo em modo só de leitura. Os únicos ficheiros que criei foram scripts no scratchpad. Todos os caminhos são relativos a `apps/erp/`, salvo indicação em contrário.

### [ARQ-01] A fronteira entre domínios e o trilho de auditoria não têm gate: o ADR-0024 ficou por executar
- **Categoria:** Arquitetura
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `scripts/gates.mjs:26-33` corre só 6 gates: dialog, use-client, data-imports, leitura, periodo e modulos. Não há `gate-dominios.mjs` nem `gate-auditoria.mjs` em `scripts/`.
  - `docs/decisions/ADR-0024-gates-arquitectura.md:37-45` define a regra. Só se pode importar `index.ts` ou `*.interface.ts` de outro domínio. A lista branca fecha-se em `stock.service`, `caixa.service`, `faturacao.service` e `contabilidade.service`. O ADR-0024 continua `Proposto` (`docs/decisions/README.md:101`).
  - Violações hoje, medidas com `git grep` dos imports cruzados em `src/server/services/*` (sem `__tests__`):
    - `financas/meio-pagamento.service` é importado por comercial, compras e pessoas-projetos.
    - `comercial/cliente.service` é importado por `plataforma/documentos.service.ts:11` e `plataforma/export.service.ts:12`.
    - `pessoas-projetos/producao.service` é importado por `plataforma/export.service.ts:13`.
    - `../financas/fora-de-fecho-e-abertura` é importado por `reconciliacao/importacao.service.ts:7` e `reconciliacao/reconciliacao.service.ts:7`.
    - `comercial/sessao-pos-caixa` é importado por `financas/caixa.service.ts:28`.
    - `comercial/historico-transacao` é importado por `financas/faturacao.service.ts:26`.
  - Os pontos 4 e 5 do mesmo ADR também não estão feitos. `typescript: "^5"` continua sem fixar em `apps/erp/package.json:135` e `apps/site/package.json:43`. O tecto de avisos de lint (`docs/handoff/w8-lint.md`) não existe, e o `lint` é `eslint .` sem `--max-warnings`.
  - Auditoria (ADR-0015/0024 §2): `src/server/db/audit-extension.ts:11-47` não inclui `Fatura`, `NotaDebito`, `MovimentoCaixa`, `SessaoCaixa`, `PeriodoContabil` nem `ApuramentoIva` (estão em `prisma/schema/financas.prisma:299,328,384,659,801,925`). Em `:55` há um comentário que ainda diz «Serão adicionados na Wave 2: 'LancamentoContabil', 'Fatura', 'MovimentoCaixa'». Existem 84 `prismaBase.$transaction` em `src/server`, e a extensão não vê essas escritas.
- **Problema:** a invariante central do monólito modular só se mantém por disciplina. Já há pelo menos 7 imports fora da lista branca que o próprio ADR aprovou. Os documentos fiscais emitidos (factura, nota de débito) não deixam linha nenhuma no `AuditLog`.
- **Impacto:** o acoplamento vai crescendo sem que se veja, e a separação de domínios fica cada vez mais cara (ver ARQ-04). O trilho de auditoria fiscal tem lacunas nos documentos que mais importam.
- **Recomendação:** implementar `gate-dominios.mjs` com a lista branca do ADR e uma lista de excepções declaradas para as 7 violações actuais (ou publicá-las no `index.ts` do domínio). Implementar `gate-auditoria.mjs`. Fixar a versão do TypeScript. Introduzir o tecto de avisos. Decidir o estado do ADR-0024 (acto humano).
- **Critérios de aceitação:**
  - [ ] `pnpm gates` corre `dominios` e `auditoria`.
  - [ ] Um import de `*/x.service.ts` de outro domínio fora da lista branca faz o gate falhar (teste do próprio gate).
  - [ ] `Fatura`, `NotaDebito`, `MovimentoCaixa` e `SessaoCaixa` estão em `AUDIT_MODELS`, ou o serviço escreve o trilho explicitamente.
  - [ ] `typescript` com versão exacta nas duas apps.
- **Referências:** ADR-0024 §1-5, ADR-0015, CLAUDE.md («Arquitectura — monólito modular»)
- **Labels:** architecture, tech-debt, ci-gates, audit

### [ARQ-02] Comercial e finanças dependem um do outro, e plataforma depende dos domínios
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - Comercial depende de finanças: `src/server/services/comercial/index.ts:18-19` importa `caixaService` e `faturacaoService`. `comercial/encomenda.service.ts:27` e `regularizacao-encomenda.service.ts:39-40` fazem o mesmo.
  - Finanças depende de comercial: `financas/caixa.service.ts:28` importa `fecharSessoesPOSDoCaixaEmTx` e `financas/faturacao.service.ts:26` importa `registarHistoricoTransacaoEmTx`.
  - Plataforma, que é uma camada de fundação, importa de domínios em `plataforma/export.service.ts:12-13`, `documentos.service.ts:10-12`, `analytics.service.ts:6` e `relatorios.service.ts:13`.
- **Problema:** há um ciclo de módulos entre comercial e finanças. Os dois ficheiros de comercial que finanças importa são contratos publicados, mas o sentido ficou invertido: finanças passou a conhecer o POS. A plataforma (exportação e documentos) agrega domínios por import directo em vez de usar uma porta.
- **Impacto:** não é possível extrair nem testar finanças sem comercial. Também é a fonte de ordens de import frágeis e de grafos de dependência difíceis de raciocinar.
- **Recomendação:** inverter as duas dependências de finanças para comercial com um hook injectado ou um callback de «ao fechar caixa» registado pela composição em `comercial/index.ts`, que já faz DI. Para a plataforma, criar um registo de exportadores/documentos por domínio.
- **Critérios de aceitação:**
  - [ ] `git grep "services/comercial" -- src/server/services/financas` devolve 0 resultados.
  - [ ] O `gate-dominios` (ARQ-01) proíbe `financas → comercial`.
  - [ ] Os testes de integração `caixa-fecho-tranca-558` e venda POS continuam verdes.
- **Referências:** ADR-0024, ADR-0041 (fluxo POS)
- **Labels:** architecture, coupling

### [ARQ-03] `@relation` entre domínios: ContaBancaria (finanças) e os modelos da reconciliação
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - Em `prisma/schema/financas.prisma:756-761`, `ContaBancaria` declara `MovimentoBancario[]`, `MovimentoContabilistico[]`, `ImportacaoExtracto[]`, `CorrespondenciaBancaria[]` e `PeriodoReconciliacao[]`.
  - Em `prisma/schema/reconciliacao.prisma:88,134,171,215,299` há `contaBancaria ContaBancaria @relation(...)`.
  - Foi a única relação cross-domínio encontrada fora da fundação `tenant`/`auth`, com um script sobre os 11 ficheiros do schema.
- **Problema:** a casa proíbe `@relation` a modelos de outro workstream (CLAUDE.md: «FKs cross-domínio são escalares… nunca `@relation`»). Aqui a relação é bidireccional, por isso `financas.prisma` deixa de ser auto-contido.
- **Impacto:** a regra fica com uma excepção que ninguém declarou, e o próximo domínio vai copiá-la. Qualquer alteração à reconciliação obriga a mexer no schema de finanças, que tem 49 KB.
- **Recomendação:** passar a `contaBancariaId String` com índice e retirar os campos inversos de `ContaBancaria`. Em alternativa, registar a excepção num ADR (adenda ao ADR-0038) e no gate.
- **Critérios de aceitação:**
  - [ ] Um script ou gate que liste `@relation` entre ficheiros de domínio diferentes devolve 0 resultados, ou só excepções declaradas.
  - [ ] `migrate diff` vazio depois da mudança.
- **Referências:** CLAUDE.md «Integração entre domínios», ADR-0038
- **Labels:** architecture, prisma

### [ARQ-04] ADR-0025 (separar pessoas-projetos) por executar: o domínio continua monolítico
- **Categoria:** Arquitetura
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** L
- **Evidência:**
  - `prisma/schema/pessoas-projetos.prisma` tem 55,6 KB, o maior ficheiro do schema. `src/server/services/pessoas-projetos/` junta RH, payroll, recrutamento, benefícios, projectos e produção (17 ficheiros).
  - O ADR-0025 está `Proposto` (`docs/decisions/README.md:102`) e depende do ADR-0024, também por fazer.
  - Ligação real entre áreas: `producao.service.ts` usa `proximoNumeroSerie` e `stock.interface`. `payroll.service.ts:25` usa `registarMovimentoCaixa`.
- **Problema:** o ponto de conflito de merges que o ADR identificou continua lá. A produção, que conversa sobretudo com o inventário, vive no mesmo módulo que o RH.
- **Impacto:** serializa trabalho paralelo e complica a fronteira de módulos comerciais do ADR-0051 (RH e produção são módulos distintos sobre o mesmo domínio técnico).
- **Recomendação:** executar primeiro o ARQ-01, porque o gate protege a separação. Depois separar em `pessoas`, `projetos` e `producao`, como o ADR propõe, ou declarar o ADR rejeitado.
- **Critérios de aceitação:**
  - [ ] Existem três ficheiros de schema e três pastas de serviços.
  - [ ] O `gate-dominios` está verde.
  - [ ] O ADR-0025 tem um estado decidido.
- **Referências:** ADR-0025, ADR-0024
- **Labels:** architecture, tech-debt

### [ARQ-05] 37 páginas e componentes lêem o Prisma directamente, saltando a camada de serviços
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `git grep -l "from '@/server/db/client'"` em `src/app/(dashboard)` e `src/components` dá 37 ficheiros: rh 13, produção 11, projectos 6, transporte 5, inventário 1, mais `components/onboarding/checklist-onboarding.tsx`.
  - Exemplos: `src/app/(dashboard)/rh/page.tsx:18,36-45,76` (`prisma.colaborador.count/findMany`), `rh/ferias/page.tsx:12,46`, `producao/custos/page.tsx:10,35-36,71` (`prisma.ordemProducao.aggregate`).
  - As actions abrem a transacção com o cliente cru: `src/server/actions/producao.actions.ts:164,179,190,200,210,261` (`prismaBase.$transaction(...)`). Em `inventario.actions.ts:146,154` acontece o mesmo, com `_tx as never`.
- **Problema:** contradiz o fluxo normativo do CLAUDE.md («Server Component chama o serviço directamente»). As regras de leitura (estados que contam como «activo», exclusões, `deletedAt`) ficam espalhadas pelas páginas, e a fronteira de transacção sobe até à camada de actions.
- **Impacto:** regras de agregação duplicadas e divergentes (KPIs da página ≠ serviço ≠ exportação). Nenhum teste de serviço cobre estas leituras. O filtro de tenant depende da extensão estar aplicada (`prisma`) e não de um contrato.
- **Recomendação:** mover as leituras para funções `listar*`/`kpi*` nos serviços dos domínios, e mover a abertura da `$transaction` para o serviço. Acrescentar um gate que recuse `@/server/db/client` em `src/app/(dashboard)` e em `src/components`.
- **Critérios de aceitação:**
  - [ ] `git grep -l "@/server/db/client" -- 'src/app/(dashboard)' src/components` devolve 0 resultados.
  - [ ] Nenhuma action chama `prismaBase.$transaction`.
  - [ ] O gate novo está em `pnpm gates`.
- **Referências:** CLAUDE.md «Fluxo de dados», skill `api-conventions`
- **Labels:** architecture, layering

### [ARQ-06] Notificações: o e-mail é despachado com `void` depois da resposta, e nada recolhe o que fica PENDENTE ou FALHA
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `src/server/services/plataforma/notificacao.service.ts:139` grava `estadoEnvio: 'PENDENTE'`.
  - `:147` faz `void enviarEmailNotificacao(...)` (fire-and-forget).
  - `:183` marca `FALHA` sem nova tentativa.
  - `despacharNotificacoes(ids)` (`:200-240`) só trata ids passados pelo chamador.
  - Nenhuma rota em `src/app/api/cron/*` (abrir-exercicio, expirar-registos, expirar-trials, reconciliar-identidades, transporte-alertas) varre `Notificacao` em PENDENTE ou FALHA.
- **Problema:** «persistir-depois-enviar» está meio implementado. A persistência é duradoura, mas o envio depende de o processo sobreviver até a promessa terminar. Uma reciclagem, um deploy ou um OOM a meio deixa a notificação PENDENTE para sempre, e uma falha SMTP transitória fica FALHA definitiva. O próprio CLAUDE.md já registou um incidente desta família («nada as varre»).
- **Impacto:** e-mails de convite, reset e alertas de subscrição perdem-se em silêncio. Em produção com 2 instâncias e deploys contínuos (Railway), a janela é real.
- **Recomendação:** criar um cron `/api/cron/despachar-notificacoes` que trate PENDENTE com mais de N minutos e FALHA com `tentativas < k`, com backoff. Acrescentar a coluna `tentativas` e reclamar as linhas com `FOR UPDATE SKIP LOCKED` (2 instâncias). Registar a rota nos dois sítios (compose e runbook do agendador).
- **Critérios de aceitação:**
  - [ ] Teste de integração: uma notificação PENDENTE «abandonada» é enviada pelo cron.
  - [ ] Uma FALHA transitória é repetida até ao tecto.
  - [ ] Duas execuções concorrentes não enviam duas vezes.
  - [ ] `docs/runbooks/agendador.md` actualizado.
- **Referências:** CLAUDE.md «Notificações fora do `notificacao.service.criar()`», ADR-0032
- **Labels:** reliability, notifications, outbox

### [ARQ-07] Totais de documento: o mesmo cálculo está copiado 5 vezes, o dinheiro passa por `number` no Zod, e o núcleo confia no chamador
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - `src/server/services/financas/faturacao.service.ts` tem o mesmo laço `subtotal/ivaTotal` em `:146-153` (`calcularTotaisLinhas`), `:1386-1391` (NC), `:1981-1986` (ND), `:2217-2222` (proforma) e `:2386-2391` (cotação). Só a primeira cópia está numa função.
  - `src/lib/validations/faturacao.ts:100-102` calcula a linha em `Decimal` e devolve `subtotal.toNumber()`, `ivaItem.toNumber()` e `total.toNumber()`. O serviço reconverte com `new Prisma.Decimal(l.ivaItem.toFixed(2))`.
  - `comercial/encomenda.service.ts:247-255,263-280` passa a `emitirDocumentoEmTx` um `subtotal/ivaItem/total` calculado pelo chamador. O núcleo soma-os sem recalcular.
- **Problema:**
  - Uma regra fiscal (arredondamento por linha e soma) vive em 5 cópias.
  - O cálculo monetário fica na camada de validação e atravessa `number`, contra a regra «dinheiro sempre Decimal».
  - O núcleo partilhado por POS, encomendas e trocas aceita totais que não verifica.
- **Impacto:** uma correcção de arredondamento (como a #570) tem de acertar em 5 sítios. Um chamador novo do núcleo pode emitir uma factura cujo total não bate com as linhas, e o documento é append-only.
- **Recomendação:** extrair `somarLinhas(linhas): {subtotal, ivaTotal, total}` em `Decimal` e usá-la nos 5 pontos. Fazer o transform do Zod devolver strings ou Decimal. Em `emitirDocumentoEmTx`, recalcular as linhas com `arredondarLinha` (`lib/vendas-totais.ts:45`) e recusar a divergência (`TOTAIS_NAO_BATEM`).
- **Critérios de aceitação:**
  - [ ] `git grep -n "ivaTotal = ivaTotal.plus" -- src/server` devolve 1 ocorrência.
  - [ ] Property test: para linhas aleatórias, o total gravado é igual à Σ de `arredondarLinha`.
  - [ ] Teste: `emitirDocumentoEmTx` com `subtotal` adulterado lança erro.
- **Referências:** ADR-0041, #570, CLAUDE.md «Dinheiro e documentos»
- **Labels:** domain-logic, money, duplication

### [ARQ-08] Dois formulários e duas rotas para emitir a mesma factura, e Zod local em 68 ficheiros de UI
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - Há duas rotas para a mesma emissão: `src/app/(dashboard)/faturacao/nova/_components/nova-fatura-form.tsx` (362 linhas) e `src/app/(dashboard)/vendas/faturas/nova/_components/nova-fatura-form.tsx` (382 linhas). As duas chamam `emitirFatura`, mas o primeiro declara um `FormSchema` local (`:36-53`) e o segundo usa `EmitirFaturaSchema` (`:72`).
  - Os pontos de entrada também estão duplicados: `faturacao/page.tsx:136`, `faturacao/dashboard/page.tsx:185` vs `vendas/faturas/page.tsx:165` e `src/app/dashboard/page.tsx:147`. O padrão repete-se para notas de crédito (`faturacao/nota-credito/nova` vs `vendas/notas-credito/nova`).
  - `git grep -l 'z\.object(' -- src/app` dá 68 ficheiros e 77 schemas locais.
  - A taxa `0.16` está escrita à mão em cerca de 10 formulários, por exemplo `vendas/faturas/nova/_components/nova-fatura-form.tsx:63,343,351`, `vendas/notas-debito/nova/...:96,358,435,440` e `vendas/pedidos/_components/nova-encomenda-form.tsx:71`. Existe `src/lib/iva.ts:3` (`TAXAS_IVA`, `TAXA_IVA_NORMAL`), que um dos formulários já usa.
  - Há 399 `z.string().cuid()` em produção (por exemplo `src/lib/validations/contabilidade.ts:187,201,276`), contra a regra `idEntidade()` (`src/lib/validations/common.ts:164`). Hoje não encontrei nenhum aplicado a ids uuid (contas e rubricas já usam `idEntidade`), mas o bootstrap gera uuid (`src/server/provisioning/tenant-bootstrap.ts:43,382`).
- **Problema:** contradiz a regra «mesmo schema de `lib/validations`» e a de não duplicar UI. As validações do cliente divergem por rota, e a taxa legal está espalhada por literais.
- **Impacto:** uma mudança na taxa de IVA ou no formulário de emissão tem de ser feita em N sítios, e o utilizador vê comportamentos diferentes conforme o menu por onde entrou. Basta uma geração de id passar a uuid (como aconteceu ao PGC) para os `.cuid()` recusarem registos reais.
- **Recomendação:** escolher uma rota canónica para emissão e notas e redireccionar a outra. Usar `TAXA_IVA_NORMAL` em todos os formulários. Substituir `.cuid()` por `idEntidade()` com um codemod. Acrescentar um lint `no-restricted-syntax` para `.cuid()` e para o literal `0.16` em `src/app`.
- **Critérios de aceitação:**
  - [ ] Há uma única `nova-fatura-form.tsx`.
  - [ ] `git grep -n "0\.16" -- 'src/app/**/*.tsx'` devolve 0 resultados.
  - [ ] `git grep -c "\.cuid()" -- src` devolve 0 resultados fora de testes.
  - [ ] Os E2E de emissão estão verdes.
- **Referências:** CLAUDE.md «Formulários», «Identificadores em Zod», skill `ui-conventions`, ADR-0024 (unificação de formulários)
- **Labels:** duplication, forms, validation

### [ARQ-09] Cerca de 7,9 mil linhas de código morto de protótipo, incluindo um AuthProvider com tenant falso montado em toda a app
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `src/lib/storage/*-storage.ts` (7 ficheiros, todos com `localStorage`) não tem nenhum importador. A única referência é um comentário em `comercial/cliente.service.ts:4`.
  - `src/data/*.ts` tem 8 ficheiros de mocks. O único importador é `system-modules`, usado pelo `Dashboard.tsx` morto.
  - `src/components/auth/{AuthPage,LoginForm,RegisterForm}.tsx`, `src/components/configuracoes/*Tab.tsx` (4) e `src/components/dashboard/Dashboard.tsx` não têm importadores (`git grep -w`).
  - Total com `wc -l`: 7 930 linhas.
  - `src/lib/auth-context.tsx:72-91` constrói um `Tenant` fictício (`planoAssinatura: 'profissional'`, `statusAtivo: true`, `taxaIvaDefault: 16`) e está montado globalmente em `src/components/providers.tsx:5,20`. Os únicos consumidores de `useAuth()` são os componentes mortos acima.
  - `src/types/tenant.ts:14` (`'basico' | 'profissional' | 'empresarial'`) e `RegisterForm.tsx:26-31` reintroduzem um catálogo de planos constante, que o ADR-0049 proíbe.
  - O CLAUDE.md está desactualizado: aponta `projetos/lista/{novo,[id]/editar}` como protótipos com `localStorage`, mas hoje usam o serviço real (`novo/page.tsx:7` é só um comentário). Os `localStorage` reais são os ficheiros mortos acima.
- **Problema:** há código morto que parece real, e dados falsos de tenant e plano estão disponíveis em contexto global.
- **Impacto:** o próximo programador ou agente pode consumir `useAuth().tenant` e mostrar um plano ou IVA inventados. Inflaciona a superfície de revisão e a busca. A doutrina do CLAUDE.md fica errada.
- **Recomendação:** apagar os ficheiros listados, o `AuthProvider` e `src/types/tenant.ts`, ou reduzir o tipo ao que for usado. Acrescentar `knip` (ou equivalente) ao CI. Corrigir o parágrafo «Páginas-protótipo» do CLAUDE.md.
- **Critérios de aceitação:**
  - [ ] `git grep -l "localStorage\." -- src` devolve 0 resultados fora de testes e preferências de UI.
  - [ ] `knip` sem ficheiros não usados em `src/components` e `src/lib`.
  - [ ] `pnpm check`, `pnpm build` e `pnpm e2e` verdes.
- **Referências:** ADR-0049, CLAUDE.md «Páginas-protótipo que parecem reais»
- **Labels:** dead-code, tech-debt, docs

### [ARQ-10] `ConfiguracaoFiscal.statusAtivo` não está morto: é uma segunda fonte de verdade do estado do tenant
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - O CLAUDE.md diz «`ConfiguracaoFiscal.statusAtivo` está morto: não é lido nem escrito por ninguém».
  - Na realidade é escrito em `src/server/services/plataforma/tenant-admin.service.ts:352-355` (desactivar → `false`), `:367-370` (reactivar → `true`), `tenant-provisioning.service.ts:213` e `prisma/seed/plataforma.ts:28`.
  - É lido em `tenant-admin.service.ts:123-127`, como filtro da listagem de plataforma, e em `:35` (`mapCfg`). Também está em `src/lib/validations/plataforma.ts:80`.
  - A coluna está em `prisma/schema/plataforma.prisma:34`.
- **Problema:** o filtro «activo/inactivo» da plataforma lê uma cópia de `Tenant.deletedAt`, mantida em paralelo, em vez do dono declarado (`estadoDeAcesso()`, `Tenant.deletedAt`). A documentação afirma o contrário.
- **Impacto:** se alguém passar a escrever `deletedAt` por outro caminho (uma compensação de provisionamento, um script), a listagem de plataforma diverge do acesso real. O próximo agente confia no CLAUDE.md e remove a coluna, partindo o filtro.
- **Recomendação:** fazer o filtro `statusAtivo` derivar de `Tenant.deletedAt` (ou de `estadoDeAcesso`). Deixar de escrever a coluna e removê-la com uma migração (o ticket #38 já prevê). Corrigir o CLAUDE.md.
- **Critérios de aceitação:**
  - [ ] `git grep -n statusAtivo -- src prisma/seed` devolve 0 resultados fora de testes de regressão.
  - [ ] Teste de integração: tenant desactivado aparece como inactivo na listagem.
  - [ ] `migrate diff` vazio.
- **Referências:** ADR-0027 §6, ADR-0032, CLAUDE.md «Modo de leitura»
- **Labels:** data-model, dead-code, docs

### [ARQ-11] Fugas ao sistema de tipos: 223 `as unknown as` e 137 `as never` em produção
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - Contagem com `git grep`, sem `__tests__` nem `*.test.*`.
  - `as unknown as`: `financas/faturacao.service.ts` 42 (por exemplo `:601,621,646,662` `as unknown as SerieDocumento`, `:1111,1121,1145` `as unknown as FaturaCompleta`), `contabilidade.service.ts` 38, `compras/compras.service.ts` 16 (`:506,795,1016,1119,1395` `tx as unknown as Prisma.TransactionClient`).
  - `as never`: `inventario/ativos.service.ts` 13 (`:177,187,225,250`, enums), `manutencao.service.ts` 12, `tenant-bootstrap.ts` 11, `server/safe-action.ts:201,275` (`input as never`).
  - Em contraste, há 0 `@ts-ignore`/`@ts-expect-error` e 1 `any`.
- **Problema:** as interfaces de domínio (`*.interface.ts`) declaram tipos à mão que não derivam do Prisma, e as diferenças entre o cliente estendido e o `TransactionClient` resolvem-se por cast. O compilador deixa de detectar quando um enum ou um modelo muda.
- **Impacto:** o `pnpm check` dá uma falsa segurança. Uma mudança de schema (renomear um enum, retirar um campo) compila e só rebenta em runtime ou na serialização para o cliente.
- **Recomendação:** derivar os tipos de retorno com `Prisma.XGetPayload<typeof include>`. Usar um tipo `TxClient` único compatível com os dois clientes (`services/types.ts`). Usar os enums do `@prisma/client` em vez de string mais cast. Fixar um tecto de contagem no CI que só pode descer.
- **Critérios de aceitação:**
  - [ ] O gate de contagem (`as unknown as` + `as never`) está no CI com o tecto actual.
  - [ ] `faturacao.service.ts` e `contabilidade.service.ts` têm menos de 5 casts cada.
  - [ ] `tsc` verde.
- **Referências:** ADR-0024 §4 (tecto)
- **Labels:** type-safety, tech-debt

### [ARQ-12] Serviços-deus de 1 000 a 3 300 linhas no núcleo fiscal
- **Categoria:** Arquitetura
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** L
- **Evidência:**
  - `wc -l`: `financas/contabilidade.service.ts` 3 279, `financas/faturacao.service.ts` 2 616, `compras/compras.service.ts` 1 512, `pessoas-projetos/payroll.service.ts` 1 398, `comercial/venda.service.ts` 1 227, `plataforma/assinatura.service.ts` 1 180, `financas/projecao.service.ts` 1 142, `pessoas-projetos/producao.service.ts` 1 015.
  - `faturacao.service.ts` junta séries, factura, NC, ND, proforma, cotação e pagamentos, e é ao mesmo tempo o ponto de entrada de contratos (`proximoNumeroSerie`) para 6 domínios.
- **Problema:** o ponto de entrada dos contratos (D) é também o maior ficheiro de implementação. Qualquer alteração a proformas toca no ficheiro que todos os domínios importam.
- **Impacto:** conflitos de merge, revisão difícil, e é aqui que se concentram os casts (ARQ-11) e as duplicações (ARQ-07).
- **Recomendação:** partir por agregado (`series.service`, `fatura.service`, `nota-credito.service`, `nota-debito.service`, `proforma-cotacao.service`), mantendo `financas/index.ts` como fachada estável. Fazer o mesmo à contabilidade (lançamentos, períodos, mapas).
- **Critérios de aceitação:**
  - [ ] Nenhum `*.service.ts` acima de 1 200 linhas.
  - [ ] Os imports cruzados passam a ir para `financas/index.ts`.
  - [ ] Suites unitária e de integração verdes.
- **Referências:** ADR-0024
- **Labels:** maintainability, refactor

### [ARQ-13] Serviços acoplados a `next/cache` com tags globais, quatro delas nunca invalidadas
- **Categoria:** Arquitetura
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `src/server/services/plataforma/analytics.service.ts:2,451-475` e `relatorios.service.ts:10,136,142` usam `unstable_cache`. As tags são globais, não incluem o tenant (`analytics.interface.ts:23-37`).
  - `safe-action.ts:210` chama `updateTag(t)`. Contagem de `revalidate.tags` nas actions: `vendas` 7, `stock` 3, `compras`/`financas`/`rh`/`operacoes` 0.
  - O contrato escrito em `analytics.interface.ts:18-20` («as actions … DEVEM incluir a tag relevante») não é cumprido.
- **Problema:** a lógica de domínio depende do framework, e a invalidação está metade por ligar. Uma escrita de um tenant invalida a cache de todos.
- **Impacto:** os KPIs de compras, finanças, RH e operações ficam até 60 s desactualizados depois de uma escrita, e a invalidação global multiplica o trabalho com mais tenants. Os serviços não correm fora do Next (seed, scripts, workers).
- **Recomendação:** mover a cache para a camada de página ou action, ou para uma porta de cache injectável. Usar tags por tenant (`vendas:${tenantId}`). Ligar as tags em falta, ou retirar a promessa da interface.
- **Critérios de aceitação:**
  - [ ] `git grep "next/cache" -- src/server/services` devolve 0 resultados.
  - [ ] Cada `ANALYTICS_TAGS` é invalidada por pelo menos uma action (teste estático).
- **Referências:** CLAUDE.md «Camadas backend» (serviços puros)
- **Labels:** caching, coupling

### [ARQ-14] Contrato de API: envelope de erro próprio (não RFC 9457) e `/api/publico` sem versão nem esquema partilhado entre apps
- **Categoria:** Arquitetura
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `src/lib/api/with-api.ts:249-259` responde `{ error: { code, message } }` com `err.status`. O mesmo formato aparece à mão em `src/app/api/webhooks/stripe/route.ts:41,49,70,88,135`. Não há `application/problem+json` em `src`.
  - `src/app/api/publico/planos/route.ts:22-30` não tem versão no caminho nem em cabeçalho.
  - O consumidor `apps/site/src/lib/planos.ts:25-68` redefine o esquema em Zod, sem pacote partilhado (`packages/` só tem brand, eslint-config e tsconfig).
- **Problema:** o formato é consistente dentro do ERP (27 das 29 rotas passam por `withApi`), mas é proprietário. O contrato entre o ERP e o site está duplicado e sem versão.
- **Impacto:** uma alteração ao payload de planos parte o site sem que o tipo acuse. O ADR-0052 vai mexer nesse payload. Clientes externos futuros não têm um formato normalizado.
- **Recomendação:** extrair o esquema de `/api/publico/planos` para um `packages/contratos` consumido pelas duas apps. Prefixar a API pública com `/api/publico/v1` ou um cabeçalho de versão. Decidir num ADR se o envelope adopta RFC 9457 (`type`, `title`, `status`, `detail`, `code`).
- **Critérios de aceitação:**
  - [ ] Um único schema Zod importado pelo ERP (resposta) e pelo site (parse).
  - [ ] Teste de contrato no CI.
  - [ ] ADR com a decisão sobre o formato de erro.
- **Referências:** spec 19, ADR-0009, ADR-0052
- **Labels:** api, contracts

## Falsos positivos descartados
- **Idempotência e ordenação do webhook Stripe (#561):** estão correctas. `EventoWebhookStripe.stripeEventId` é `@unique` na mesma tx (`src/app/api/webhooks/stripe/route.ts:24-27`). A trava de ordem é feita por compare-and-set com `ultimoEventoStripeEm` (`assinatura.service.ts:206-224,811-828`). O ciclo de vida do cron usa a mesma CAS.
- **Totais do POS:** `calcularTotaisVendaPOS` é partilhado entre o terminal, `venda.service` e `troca.service`, sem duplicação.
- **`FILTRO_LANCAMENTO_MAPA`:** há uma única definição (`contabilidade.service.ts:89`) e não há literais `'LANCADO','ESTORNADO'` espalhados.
- **Route Handlers sem `withApi`:** só `auth/[...nextauth]` e `cron/abrir-exercicio`. A segunda usa `withCron`, o que é legítimo.
- **Serviços e sessão:** nenhum serviço importa `next-auth`/`@/lib/auth`. Os únicos acoplamentos ao framework são os do ARQ-13.
- **Dívida declarada no código:** 0 TODO/FIXME/HACK/XXX, 0 `@ts-ignore`/`@ts-expect-error`, 1 `any` e 4 `eslint-disable` em produção.
- **ADR-0051:** o `cache()` de `server/modulos/estado.ts:76` é o `cache` do React, que vale só por pedido. Não viola «nunca se guarda».
- **`.cuid()` em ids uuid:** não encontrei nenhum caso hoje. O risco é só latente (ARQ-08).

## Limitações
- Não corri `pnpm check`, `pnpm gates`, `knip` nem o build, por ser só leitura. A detecção de código morto usou `git grep` por nome e caminho, e pode haver mais ficheiros mortos além dos listados.
- A conformidade com os ADR-0033 a 0035 e 0041 foi verificada por amostragem: `proximoNumeroSerie` com data, `gate-periodo` e lançamento guardado. Não li os ADRs na íntegra nem verifiquei todos os caminhos de emissão.
- A contagem de imports cruzados só cobre `src/server/services/*`. Actions e páginas importam serviços de vários domínios por desenho, e não as contei como violação.
- A auditoria (ARQ-01) só cobriu `financas.prisma`. Não analisei os outros domínios nem a escrita explícita de trilho por serviço além de `encerramento-exercicio` e `aplicacao-resultado`.
