# ADR-0057 — Venda POS: integração contabilística diferida, por sessão POS

- **Estado**: Aceite (2026-12-19) — construído (#334): tickets 1–7; o ticket 0 (granularidade) foi confirmado pelo utilizador na recomendação do ADR
- **Data**: 2026-12-18
- **Contexto**: O ADR-0041 §9 deixou de fora o «modo de integração diferido» que a issue original previa por
  configuração do tenant; só o modo imediato (um lançamento por documento, na transacção da venda) existe.
  A #334 pede que o diferido seja especificado antes de ser construído: em lote ou por sessão? Quem fecha?
- **Depende de**: [ADR-0041](./ADR-0041-pos-documento-fiscal-contabilidade.md) (documento e lançamento da venda POS),
  [ADR-0033](./ADR-0033-exercicio-contabilistico.md) (períodos e pré-condições do fecho),
  [ADR-0034](./ADR-0034-apuramento-iva.md) (§4, `DOCUMENTO_SEM_LANCAMENTO` no apuramento)
- **Relacionados**: [ADR-0054](./ADR-0054-integridade-documentos-fiscais.md) (hash e trigger dos documentos),
  [ADR-0035](./ADR-0035-encerramento-exercicio.md), [ADR-0037](./ADR-0037-demonstracao-fluxos-caixa.md) (DFC),
  [ADR-0051](./ADR-0051-modulos-por-tenant.md) (acções de encerramento)
- **Issue**: #334

## Contexto

O que o código faz hoje, verificado:

- `vendaService.criar` (origem `POS`) chama, numa só `$transaction`, `emitirDocumentoEmTx` (Factura-Recibo ou
  Factura), que numera, sela (hash do #571), grava as linhas com a conta de vendas de cada uma
  (`LinhaFatura.contaVendasCodigo`, #917) e regista o lançamento de `construirLancamentoVendaPOS`
  (D meio de pagamento / C 71x / C 44331), ligando-o em `Fatura.lancamentoId`.
- Um balcão com 400 vendas por dia gera 400 lançamentos no diário `VENDAS`. É isso que alguns contabilistas
  não querem ver no razão: o PHC CS oferece a integração por documento **ou** em lote, e a issue original
  pedia a escolha por tenant.
- `fecharPeriodo` (`contabilidade.service.ts`) devolve todos os impedimentos de uma vez; entre eles
  `SESSAO_CAIXA_ABERTA` (sessão de caixa aberta no período) e `DOCUMENTO_SEM_LANCAMENTO` (factura, NC ou ND
  emitida com `lancamentoId` nulo). O apuramento do IVA (`apuramento-iva.service.ts`, ADR-0034 §4) recusa com o
  mesmo código e lista os documentos.
- `devolverNotaCreditoPelosMeiosOriginaisEmTx` (anulação POS) descobre por onde o dinheiro entrou lendo as
  partidas **a débito do lançamento da factura** (`Fatura.lancamentoId`). Assume um lançamento por documento.
- O fecho da sessão de caixa (`caixa.fecharSessao` e `cancelarSessao`) fecha as sessões POS que vivem sobre ela
  (`fecharSessoesPOSDoCaixaEmTx`, #270), trancando-as `FOR UPDATE` **antes** da `SessaoCaixa`. O fecho isolado
  da sessão POS (`sessaoPOSService.fechar`) não é transaccional nem tranca.
- O trigger do #571 deixa passar a escrita de `Fatura.lancamentoId` depois da emissão («lançamentos continuam a
  passar», ADR-0054 §2), e o hash não o inclui.

## Decisão

### 1. Granularidade: um lançamento por sessão POS e por período, no fecho da sessão

Opções consideradas:

| Opção | Contra |
|---|---|
| **A. Por sessão POS, no fecho** (escolhida) | A sessão já é a unidade que o operador fecha e que o caixa confere; não há agendador nem estado novo à espera. |
| B. Lote periódico (diário/mensal), por cron ou à mão | Precisa de agendador (nada chama `/api/cron/*` em produção, ADR-0026 §5), de um dono humano que se esquece e de regras de corte; uma venda pode ficar semanas sem lançamento. |
| C. Por sessão de caixa | Uma sessão de caixa pode ter várias sessões POS (vendedores); agrega pessoas diferentes num lançamento e complica a anulação. Não traz nada que A não tenha. |

A integração corre **na mesma transacção que fecha a sessão POS**, qualquer que seja o caminho do fecho:
`sessaoPOSService.fechar`, `fecharSessoesPOSDoCaixaEmTx` (fecho e cancelamento do caixa). Não há acção
«integrar» separada: sessão POS `FECHADA` ⇔ sessão integrada. **Quem fecha é quem já fecha hoje** — o operador
(ou o responsável do caixa, ao fechar o caixa); o contabilista não tem passo novo.

Uma sessão que atravessa a fronteira de um período (aberta a 31, fechada a 1) gera **um lançamento por período**
em que tem documentos — o IVA e a receita ficam no período da data do documento, como no modo imediato.

Só entram no modo diferido os documentos emitidos por `vendaService.criar` com origem `POS` numa sessão POS em
modo diferido (§6). Continuam **sempre imediatos**: a venda de troca (`trocaService.criar`, não tem sessão POS),
a encomenda convertida (#563), a factura de Facturação, as NC, as ND, os recebimentos e a regularização de
vendas históricas (`scripts/regularizar-vendas-pos.ts`, #335).

### 2. O documento fiscal continua imediato; só o lançamento se adia

Nada muda na emissão do documento: numeração na série dentro da tx da venda, hash encadeado (#571), NUIT
congelado, linhas com `contaVendasCodigo`, recusa de período fechado e de IVA apurado
(`exigirPeriodoSemIvaApurado`), `DATA_ANTERIOR_AO_ULTIMO_DOCUMENTO_DA_SERIE` (#731), stock, caixa (só o
numerário) e idempotência (ADR-0041 §5). O verificador de integridade (ADR-0054 §3) não sabe que o modo existe.

O que se adia é só o `registarLancamentoContabilistico` da emissão. Para que a venda continue a falhar **ao
balcão** por erro de configuração (conta inexistente, conta-mãe, conta inactiva), e não horas depois no fecho,
a emissão diferida corre o mesmo `prepararLancamentoEmTx` sobre o lançamento que teria criado, e **grava as
partidas que teria lançado** numa tabela própria, append-only:

```
PartidaVendaPOSDiferida(id, tenantId, faturaId, sessaoPOSId, contaId, tipo D/C, valor, createdAt)
```

São exactamente as partidas de `construirLancamentoVendaPOS` para aquele documento, com as contas
resolvidas **no acto** (meio de pagamento pela configuração do tenant, receita por `contaVendasCodigo`). Mudar
a conta de um meio a meio da sessão não muda o que essa venda vai lançar — o mesmo princípio do #917.
Não é `PartidaLancamento` (o `gate-periodo` continua a valer: só o `contabilidade.service` escreve no razão).

### 3. O lançamento agregado e a ligação aos documentos

No fecho da sessão, por período: um `Lancamento` no diário `VENDAS`, `origem: VENDA`,
`documentoOrigemTipo: 'SessaoPOS'`, `documentoOrigemId: <sessaoPOSId>`, data = `dataEmissao` do **último**
documento da sessão nesse período (cai sempre dentro do período), histórico «Integração das vendas POS da
sessão … (N documentos, FR … a FR …)». As partidas são a soma, por `(conta, tipo)`, das
`PartidaVendaPOSDiferida` desses documentos — uma função pura `agregarPartidasVendaPOS`. Invariante:
Σ débitos = Σ créditos = Σ totais dos documentos.

A ligação escreve-se na mesma tx:

- `Fatura.lancamentoId` de **cada** documento agregado = id do lançamento agregado (N facturas → 1 lançamento).
  O trigger do #571 permite-o; a doutrina «quem emite guarda o lançamento que criou» mantém-se, com o
  lançamento a nascer no fecho e não na emissão.
- `IntegracaoSessaoPOS(id, tenantId, sessaoPOSId, periodoId, lancamentoId, numeroDocumentos, total, createdAt)`
  com `@@unique([tenantId, sessaoPOSId, periodoId])` — a prova de que a integração correu uma vez, e o
  que o ecrã da sessão mostra.

O que deixa de poder assumir «um lançamento por documento», e passa a ler as partidas congeladas:

- `devolverNotaCreditoPelosMeiosOriginaisEmTx`: quando a factura tem `PartidaVendaPOSDiferida`, os débitos
  (meios originais) vêm daí, integrada ou não a sessão; senão, como hoje, de `Fatura.lancamentoId`. Ler o
  lançamento agregado devolveria pelos meios de toda a sessão.
- O detalhe da factura mostra o lançamento como «lançamento de integração da sessão POS …», não como seu.

Nenhum outro serviço lê as partidas de `Fatura.lancamentoId` hoje (verificado: as facturas só se corrigem
por NC, e o `scripts/backfill-lancamento-fatura.ts` salta as que já têm lançamento). Um leitor novo que precise
das partidas **do documento** lê `PartidaVendaPOSDiferida` primeiro.

O lançamento de integração **não se estorna à mão**: `estornarLancamentoEmTx` recusa-o com
`LANCAMENTO_DE_INTEGRACAO_POS` (pelo `documentoOrigemTipo 'SessaoPOS'`, como já recusa a aplicação do resultado e
a regularização de inventário). Estorná-lo deixaria N documentos emitidos com um lançamento estornado e sem
receita nem IVA no razão; um erro numa venda corrige-se por NC. (O estorno manual do lançamento de **um**
documento no modo imediato é hoje permitido e fica fora deste ADR.)

### 4. Fecho de período e apuramento do IVA: impedimento próprio

Um documento à espera de integração tem `lancamentoId` nulo. O invariante «nenhum período fecha com documentos
sem lançamento» não se enfraquece; reparte-se o motivo para que o utilizador saiba o que fazer:

- **`VENDAS_POS_POR_INTEGRAR`** (novo): facturas do período com `lancamentoId` nulo **e** com
  `PartidaVendaPOSDiferida`. O detalhe lista as **sessões POS** (número, vendedor, caixa, aberta desde), não os
  documentos — a acção é «fechar a sessão».
- `DOCUMENTO_SEM_LANCAMENTO` passa a contar só os documentos sem lançamento **e** sem partidas diferidas — o
  defeito de sempre, que continua a pedir suporte.

A união dos dois é exactamente o conjunto de hoje. Vale nos dois sítios: `fecharPeriodo` (pré-condição 4, a
seguir a `SESSAO_CAIXA_ABERTA`, no `impedimentos: string[]` devolvido todo de uma vez) e o apuramento do IVA
(que recusa com `VENDAS_POS_POR_INTEGRAR` e a lista das sessões antes de `DOCUMENTO_SEM_LANCAMENTO`).
Texto pt-PT em `lib/textos-recusa-contabilidade.ts`. O período 13 não leva a verificação (como a 4 hoje).

Como as sessões POS de um caixa fecham com ele (#270), na prática `VENDAS_POS_POR_INTEGRAR` só aparece ao lado
de `SESSAO_CAIXA_ABERTA` ou para uma sessão POS aberta sobre um caixa de outro período; o novo impedimento é o
que diz **qual** sessão. E como o período e o IVA não fecham com documentos por integrar, o lançamento
agregado nunca encontra o seu período trancado: a integração no fecho não tem `PERIODO_FECHADO` como modo de
falha.

### 5. Concorrência e trancas

Ordem da integração, dentro da tx do fecho da sessão POS:

`SessaoPOS (FOR UPDATE)` → `Fatura` dos documentos a integrar (`ORDER BY id FOR UPDATE`) → período
(`FOR SHARE`, dentro de `registarLancamentoContabilistico`) → e só depois, no fecho do caixa, `SessaoCaixa (FOR UPDATE)`.

- **Venda concorrente com o fecho**: a venda tranca `SessaoPOS FOR SHARE → SessaoCaixa FOR SHARE`
  (`exigirSessoesDaVendaPOSEmTx`, #730). Ou a venda espera pelo fecho e recusa `SESSAO_POS_FECHADA`, ou o fecho
  espera pela venda e a vê; nenhuma venda fica fora do agregado.
- **Fecho do caixa**: a integração de cada sessão POS corre dentro de `fecharSessoesPOSDoCaixaEmTx`, **antes**
  de `trancarSessaoCaixa`, como o fecho das sessões POS já corre hoje. Integrar depois de trancar a
  `SessaoCaixa` faria ciclo com a anulação (`Venda → Comissao → Fatura → SessaoCaixa`): o fecho seguraria a
  caixa à espera da `Fatura` que a anulação segura à espera da caixa.
- **Anulação, devolução e troca** nunca trancam a `SessaoPOS` da venda original (hoje não trancam; passa a ser
  regra escrita). Com isso, `SessaoPOS → Fatura` (integração) e `Venda → Comissao → Fatura → SessaoCaixa`
  (anulação) não fecham ciclo: no pior caso a integração espera pela anulação, que não espera por ela.
- **Duplo fecho**: o segundo lê, sob a tranca, a sessão já `FECHADA` e recusa (`TRANSICAO_INVALIDA`); o
  `@@unique` de `IntegracaoSessaoPOS` é a rede.
- `sessaoPOSService.fechar` passa a ser uma `$transaction` com `SELECT … FOR UPDATE` na `SessaoPOS` e a decidir
  pelo estado lido sob a tranca (hoje lê e escreve sem tranca nem tx).

### 6. Configuração

- **Onde**: `ConfiguracaoFiscal.integracaoVendasPOS`, enum novo `IntegracaoVendasPOS { IMEDIATA, POR_SESSAO }`,
  `@default(IMEDIATA)`. O default da coluna cobre os tenants que existem e o `tenant-bootstrap` não precisa de
  linha nova; nenhum tenant muda de comportamento sem o pedir. Enum novo inteiro numa migração (não é
  `ADD VALUE`, não precisa de duas).
- **Ecrã**: `/contabilidade/configuracoes/integracao-pos`, permissão existente `financas:configurar` (como os
  meios de pagamento POS, ADR-0041 §4 — uma permissão nova não chega aos papéis dos tenants existentes).
  Escrita singular (`findFirst` + `update`) para ficar no `AuditLog`.
- **Regra de mudança**: o modo **fixa-se na abertura da sessão POS** (`SessaoPOS.integracao`, gravado por
  `sessaoPOSService.abrir` (action `abrirSessaoPOS`) a partir da configuração, imutável). Mudar a configuração vale para as sessões abertas a
  seguir e nunca recusa — uma sessão é inteira num modo, e nenhuma sessão viva precisa de ser fechada para
  mudar. As sessões anteriores à coluna ficam `IMEDIATA` (default).
- O seed de demonstração **não** liga o modo: as golden da DFC, projecção e balancete (`financas-golden/`)
  assumem o imediato.

### 7. Anulações, devoluções e trocas de vendas ainda por integrar

Regra única: **só o lançamento da emissão é diferido**. NC, liquidação da NC, devolução em numerário e
recebimentos lançam no acto, como hoje, integrada ou não a sessão da venda original.

- **Anulação POS** (`vendaService.anular`): NC total (D 71x pela conta da linha, #917 / D 44331 / C 411) e
  devolução pelos meios originais (D 411 / C meio), lidos das `PartidaVendaPOSDiferida` (§3). Antes do fecho, a
  71x e a 44331 da sessão ficam transitoriamente negativas pelo valor anulado; no fecho o agregado credita-as
  pela venda, e o saldo líquido é o do modo imediato. A factura anulada **entra** no agregado — foi emitida; a
  NC corrige-a, nunca a exclui.
- **Devolução e troca** (back-office): iguais. A Factura-Recibo da troca é imediata (§1).
- **Recebimento de uma Factura a crédito** ainda por integrar (`registarPagamento`, D meio / C 411): lança no
  acto; a 411 do cliente fica transitoriamente credora até ao fecho.
- Saldo transitório só existe dentro de um período que não pode fechar (§4); nenhum mapa fechado o vê.

## Consequências

- O diário `VENDAS` passa de um lançamento por venda a um por sessão POS e período, para os tenants que o
  escolherem. Razão e balancete por período ficam iguais ao cêntimo aos do modo imediato depois do fecho (é o
  oráculo, §Testes).
- Leitores **por datas** (razão diário, DRE de um intervalo, DFC, projecção) vêem a receita da sessão inteira
  na data do último documento, e nada enquanto a sessão está aberta. É o que «diferido» quer dizer; o mapa de
  IVA e os documentos continuam ao dia.
- A reconciliação bancária vê um débito na 121 por sessão e por conta de meio, em vez de um por venda.
- `DOCUMENTO_SEM_LANCAMENTO` deixa de ser a mensagem de um modo de operação normal; continua a ser defeito.
- Uma sessão POS esquecida aberta trava o fecho do período e o apuramento do IVA com um motivo que diz qual;
  já hoje o caixa dela trava o fecho com `SESSAO_CAIXA_ABERTA`.
- Custo: duas tabelas (`PartidaVendaPOSDiferida`, `IntegracaoSessaoPOS`), uma coluna na configuração, uma na
  sessão POS e um enum; o fecho da sessão POS ganha uma leitura por documento da sessão.

## Testes que provam a decisão

Por ordem de qualidade do oráculo (o verificador não é quem implementa; ninguém adapta um destes ao código):

1. **Property test** de `agregarPartidasVendaPOS`: para listas arbitrárias de partidas por documento
   (fast-check), o agregado é equilibrado, Σ por `(conta, tipo)` = Σ das entradas, e lista vazia → nenhum
   lançamento.
2. **Equivalência** (integração, Testcontainers): a mesma sequência de vendas — numerário, cartão, mista,
   crédito, uma anulada, uma devolvida, famílias com contas 71x diferentes — em dois tenants, um `IMEDIATA` e
   outro `POR_SESSAO`; depois do fecho da sessão, `gerarBalanceteVerificacao` do período é **igual conta a
   conta ao cêntimo**, e o apuramento do IVA dá a mesma base e o mesmo imposto.
3. **Documento imediato**: antes do fecho, cada venda tem documento numerado, com hash, `verificarIntegridadeFiscal`
   sem divergências, `lancamentoId` nulo e `PartidaVendaPOSDiferida` a somar o total.
4. **Impedimentos**: com a sessão aberta, `fecharPeriodo` devolve `VENDAS_POS_POR_INTEGRAR` (com a sessão no
   detalhe) e **não** `DOCUMENTO_SEM_LANCAMENTO`; o apuramento recusa com `VENDAS_POS_POR_INTEGRAR`. Uma factura
   sem lançamento e sem partidas diferidas continua a dar `DOCUMENTO_SEM_LANCAMENTO`.
5. **Fronteira de período**: sessão com vendas em dois períodos → dois lançamentos, cada um no seu período,
   todas as facturas ligadas, duas linhas em `IntegracaoSessaoPOS`.
6. **Trancas** (molde `test/integration/caixa-fecho-tranca-558.test.ts`, espera em `pg_stat_activity`):
   venda concorrente com o fecho (a venda fica dentro do agregado ou recusa `SESSAO_POS_FECHADA`, nunca fora
   dele com sessão fechada); anulação concorrente com o fecho do caixa sem deadlock; duplo fecho → uma
   integração.
7. **Snapshot do modo**: mudar a configuração com uma sessão aberta não muda o modo dela; a sessão seguinte
   abre no modo novo. Estado lido por predicado com escritor em produção, provado nos dois sentidos.
8. **Partidas congeladas**: mudar a conta do meio `CARTAO` a meio da sessão não muda o débito da venda
   anterior no agregado nem na devolução pelos meios originais.
9. **Unitários** que dobram o `tx` à mão (`vendaService`, `sessaoPOS`, `caixa`): a tranca nova no fecho da
   sessão POS parte os duplos com `tx.$queryRaw is not a function` — corre os do módulo.
10. Suite de integração **inteira** e `financas-golden/` verdes sem re-derivar fixtures (o seed não liga o modo).

## Plano de construção (tickets tracer-bullet)

Migrações: só o orquestrador as gera (CLAUDE.md); os tickets que precisam de schema dizem-no e esperam por ela.

- [ ] 0. `[HUMANO]` Aceitar este ADR (`Proposto` → `Aceite`) e confirmar com o contabilista que um
  lançamento por sessão e período, datado do último documento, é aceitável no regime moçambicano (o
  documento fiscal não muda; muda a granularidade do diário). Nenhum gate substitui isto.
  ✅ Gate: estado `Aceite` no ADR e no índice.

- [ ] 1. `[BLOCKING]` Fixar o núcleo puro da agregação
  - [ ] 1.1 `apps/erp/src/server/services/financas/integracao-pos.ts`: `agregarPartidasVendaPOS(partidas)`
    (soma por `(contaId, tipo)`, Decimal, ordem estável).
  - [ ] 1.2 Oráculo (verificador distinto): `__tests__/integracao-pos.property.test.ts` (teste 1).
  ✅ Gate: `npx vitest run src/server/services/financas/__tests__/integracao-pos.property.test.ts` verde.

- [ ] 2. `[BLOCKING]` Schema e configuração (migração do orquestrador)
  - [ ] 2.1 `prisma/schema/plataforma.prisma`: enum `IntegracaoVendasPOS`, `ConfiguracaoFiscal.integracaoVendasPOS @default(IMEDIATA)`.
  - [ ] 2.2 `prisma/schema/comercial.prisma`: `SessaoPOS.integracao IntegracaoVendasPOS @default(IMEDIATA)`.
  - [ ] 2.3 `prisma/schema/financas.prisma`: `PartidaVendaPOSDiferida`, `IntegracaoSessaoPOS` (FKs escalares, índices por `tenantId`).
  ✅ Gate: `npx prisma validate` + `migrate diff --from-config-datasource --to-schema prisma/schema --script` devolve *empty migration* depois do `migrate deploy`.

- [ ] 3. Emitir a venda POS em modo diferido, com partidas congeladas
  - [ ] 3.1 `venda.service.ts` `sessaoPOSService.abrir`: grava `SessaoPOS.integracao` da configuração.
  - [ ] 3.2 `faturacao.service.ts` `emitirDocumentoEmTx`: opção `lancamento: 'IMEDIATO' | 'DIFERIDO'`; no
    diferido, `prepararLancamentoEmTx` sim, `registarLancamentoContabilistico` não, `PartidaVendaPOSDiferida` sim.
  - [ ] 3.3 `vendaService.criar`: passa `DIFERIDO` quando a sessão POS é `POR_SESSAO`.
  ✅ Gate: integração — testes 3 e 7 verdes.

- [ ] 4. Integrar no fecho da sessão POS (os dois caminhos)
  - [ ] 4.1 `integracao-pos.ts` `integrarSessaoPOSEmTx(tx, sessaoPOSId, ctx)`: tranca facturas, agrupa por
    período, `registarLancamentoContabilistico`, liga `Fatura.lancamentoId`, grava `IntegracaoSessaoPOS`.
  - [ ] 4.2 `sessaoPOSService.fechar` em `$transaction` com `FOR UPDATE`; chama 4.1.
  - [ ] 4.3 `sessao-pos-caixa.ts` `fecharSessoesPOSDoCaixaEmTx`: chama 4.1 por sessão, antes de o caixa trancar.
  - [ ] 4.4 `contabilidade.service.ts` `estornarLancamentoEmTx`: recusa `LANCAMENTO_DE_INTEGRACAO_POS` (§3).
  ✅ Gate: integração — testes 2 e 5 verdes; teste 6 (trancas) verde; estorno manual do agregado recusado.

- [ ] 5. Impedimento `VENDAS_POS_POR_INTEGRAR` no fecho e no apuramento
  - [ ] 5.1 `contabilidade.service.ts` `fecharPeriodo` e `apuramento-iva.service.ts`: repartir a contagem (§4).
  - [ ] 5.2 `lib/textos-recusa-contabilidade.ts`: texto pt-PT; ecrã de fecho mostra as sessões.
  ✅ Gate: integração — teste 4 verde; `mensagens-jargao-107.test.ts` verde.

- [ ] 6. Devolução pelos meios originais a partir das partidas congeladas
  - [ ] 6.1 `faturacao.service.ts` `devolverNotaCreditoPelosMeiosOriginaisEmTx`: lê `PartidaVendaPOSDiferida` quando existe.
  ✅ Gate: integração — anulação antes e depois do fecho (parte do teste 2) e teste 8 verdes.

- [ ] 7. Ecrã de configuração e detalhe
  - [ ] 7.1 `/contabilidade/configuracoes/integracao-pos` (página SC + formulário RHF, action com
    `financas:configurar` e `revalidate`).
  - [ ] 7.2 Detalhe da sessão POS e da factura: ligação ao lançamento de integração.
  ✅ Gate: `pnpm check` + `pnpm gates` verdes; E2E novo que muda o modo, abre sessão, vende, fecha o caixa e
  vê o lançamento agregado (contra `next start`).

- [ ] 8. Fecho
  ✅ Gate: `npx vitest run -c vitest.integration.config.ts` inteiro (~15 min) e `financas-golden/` verdes sem
  `-u`; `pnpm build` verde.
