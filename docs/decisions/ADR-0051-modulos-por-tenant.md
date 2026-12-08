# ADR-0051 — Módulos por tenant: direito, ligação e estado efectivo

- **Estado**: Aceite (2026-11-29, por Xavier Francisco)
- **Data**: 2026-11-28
- **Contexto**: Spec 26 (`.kiro/specs/26-modulos-por-tenant/`) — cada tenant escolhe os módulos que subscreve e
  pode desligar os que não quer usar
- **Emenda**: [ADR-0049](./ADR-0049-catalogo-planos-administrador-plataforma.md) §2 e Alternativas — cai a recusa
  de «funcionalidades como interruptores de módulo»; as funcionalidades continuam a ser texto, e os módulos
  passam a ser um item **tipado** do plano, separado delas.
  [ADR-0027](./ADR-0027-modelo-comercial-planos-limites.md) §1 — o preço continua a ser do escalão; acrescenta-se
  o **módulo adicional**, com preço próprio, como segundo eixo. O assento continua rejeitado.
- **Concretiza**: [ADR-0011](./ADR-0011-fronteira-autorizacao.md) — a BD autoriza; a permissão efectiva passa a
  ser papel ∩ módulo
- **Relacionados**: [ADR-0009](./ADR-0009-moeda-faturacao-saas.md) (Stripe, USD),
  [ADR-0014](./ADR-0014-cache-e-rate-limit-distribuido.md) (cache), [ADR-0015](./ADR-0015-auditoria-documentos-financeiros.md)
  (auditoria), [ADR-0024](./ADR-0024-gates-arquitectura.md) (gates), [ADR-0033](./ADR-0033-exercicio-contabilistico.md) (fecho de período),
  [ADR-0034](./ADR-0034-apuramento-iva.md) (IVA dedutível), [ADR-0041](./ADR-0041-pos-documento-fiscal-contabilidade.md) (venda POS), [ADR-0032](./ADR-0032-aplicacao-da-leitura.md)
  (Leitura e `permiteEmLeitura`)
- **Skills**: `engineering:architecture`, `domain-modeling`, `prisma-conventions`, `api-conventions`, `ui-conventions`

## Contexto

Hoje todos os Tenants vêem todos os módulos. O ADR-0049 §2 disse-o por extenso — «hoje todos os planos vêem
todos os módulos» — e remeteu os interruptores de módulo para «outro ADR, se algum dia». É este.

O pedido tem duas metades que **não são a mesma coisa**:

1. **Subscrever** — o Tenant escolhe que módulos compra. É uma pergunta **comercial**: tem preço, tem Stripe,
   e quem decide o catálogo é a GestPro.
2. **Desligar** — o Tenant não quer ver um módulo a que tem direito (uma ONG que não usa POS, uma empresa
   de serviços que não usa Produção). É uma **preferência** do cliente, sem dinheiro envolvido.

O ADR-0027 já pagou caro por dois motivos a partilhar um interruptor (`ConfiguracaoFiscal.statusAtivo`, escrito
pelo Stripe e pela GestPro, onde «quem escrever por último ganha»). Este ADR não repete o erro: cada metade tem
o seu escritor, e o que o produto aplica é **derivado**, nunca guardado.

Achados verificados no código em 2026-11-28:

- **A fronteira já existe, só falta o eixo.** As permissões são `modulo:accao[:sub]` (`prisma/seed/rbac.ts`,
  21 prefixos), e **três** sítios decidem por elas: `createSafeAction`, `withApi` e `exigirPermissaoPagina`
  (26 `layout.tsx`), este último com a mesma função (`podeVerRota`, `lib/permissoes-rotas.ts`) que filtra a
  `AppSidebar`. Filtrar as permissões por módulo fecha os três de uma vez.
- **As permissões vêm da sessão**, resolvidas em `resolverUtilizadorLocal` (`lib/auth.ts`) e re-resolvidas a
  cada 15 minutos (ADR-0011 §3). Com duas instâncias do ERP atrás do proxy (ADR-0026/0050), uma invalidação de
  cache em memória só chega à instância que a fez.
- **Há trabalho sem sessão**: cinco rotas em `src/app/api/cron/*` (uma delas de módulo: `transporte-alertas`) e
  o webhook do Stripe.
- **A integração entre domínios é por contrato** (`baixarStock`, `emitirDocumentoEmTx`,
  `registarLancamentoContabilistico`…), chamada dentro da tx do consumidor e **sem** verificação de permissão.
  Um módulo ligado que consome um desligado não falha em lado nenhum — escreve stock num inventário que o
  cliente já não vê.
- **O prefixo da permissão não é o módulo.** `financas:tesouraria:*` e `financas:banca:reconciliacao` são
  tesouraria; `financas:*` é contabilidade. O mapeamento tem de ser por prefixo mais comprido, explícito.
- **A Assinatura tem um só `stripePriceId`**: hoje uma subscrição Stripe é um único item.

## Decisão

### 1. O módulo é um tipo de código; o que se vende dele são valores

Como os limites no ADR-0049 §2: **que módulos existem**, que permissões e rotas abrangem e de que outros
dependem é **código** (`src/lib/modulos.ts`, client-safe, sem `server-only`). Um módulo novo é código novo —
não há forma de o administrador criar um módulo que nada aplica. **Em que plano está incluído** e **quanto custa
à parte** são **dados**, editáveis em `/plataforma`.

Catálogo (verificado contra o código e fechado no grill de 2026-11-29 — ver «Registo do grill» no fim; as
314 permissões de `rbac.ts` caem cada uma num só módulo pelo prefixo mais comprido, por segmento):

| Código | Abrange (prefixos de permissão) | Rotas | Depende de |
|---|---|---|---|
| `NUCLEO` — **sempre activo, não se vende nem se desliga** | `core_tenancy`, `admin`, `assinatura`, `clientes`, `fornecedores`, `produtos`, `financas` (contabilidade geral, IVA, exercício, DFC, contas bancárias, meios de pagamento), `compras:conta-pagar`, `compras:pagamento` | `/dashboard`, `/core-tenancy`, `/definicoes`, `/clientes`, `/fornecedores` (inclui `/fornecedores/contas-pagar`), `/produtos`, `/contabilidade` (excepto `/contabilidade/reconciliacao`) | — |
| `FATURACAO` | `faturacao` | `/faturacao` | NUCLEO |
| `INVENTARIO` | `inventario` | `/inventario` (excepto as rotas de ATIVOS) | NUCLEO |
| `ATIVOS` | `ativos` | `/inventario/ativos`, `/inventario/amortizacao`, `/inventario/abate`, `/inventario/manutencao` | INVENTARIO |
| `CAIXA` | `caixa` | `/caixa` | NUCLEO |
| `VENDAS_POS` | `vendas`, `pos`, `comissoes` | `/vendas`, `/pos` | FATURACAO, INVENTARIO, CAIXA |
| `COMPRAS` | `compras` (requisições, cotações, pedidos, recepções, aprovações) | `/compras` | INVENTARIO |
| `SERVICOS` | `servicos` (contratos, agendamentos e técnicos de serviços **prestados a clientes**) | `/servicos` | NUCLEO |
| `TESOURARIA` | `financas:tesouraria`, `financas:conciliar`, `financas:banca:reconciliacao` | `/tesouraria`, `/contabilidade/reconciliacao` | NUCLEO |
| `RH` | `rh` (inclui payroll, recrutamento, benefícios) | `/rh` | NUCLEO |
| `PROJETOS` | `projetos` | `/projetos` | NUCLEO |
| `PRODUCAO` | `producao` | `/producao` | INVENTARIO |
| `TRANSPORTE` | `transporte` | `/transporte` | NUCLEO |
| `TICKETS` | `tickets` | `/tickets` | NUCLEO |
| `ANALYTICS` | `analytics` | `/analytics` | NUCLEO |

O NÚCLEO existe porque a contabilidade geral é o destino de quase todos os contratos: desligá-la partiria a
partida dobrada de todos os outros módulos. Tudo o que não é NÚCLEO é opcional. As **contas a pagar** são NÚCLEO
porque o apuramento do IVA tira delas o IVA dedutível (`apuramento-iva.service`, «4432x — dedutível: ContaPagar»)
e podem ser manuais, sem cadeia de compras: em COMPRAS, um Tenant sem Compras não deduzia IVA nenhum.

As dependências são **duras**: um módulo só fica activo com todas as suas dependências activas. Cada uma tem
razão no código:

| Dependência | Razão |
|---|---|
| ATIVOS → INVENTARIO | `ativos.service` lê `Localizacao`; as rotas vivem sob `/inventario` e o `inventario/layout.tsx` exige `inventario:ver` |
| VENDAS_POS → INVENTARIO | `baixarStock` por item, incondicional (o `Produto` não tem tipo não-stockável); reservas, devoluções, trocas |
| VENDAS_POS → FATURACAO | `emitirDocumentoEmTx` na venda POS e na encomenda convertida (ADR-0041) |
| VENDAS_POS → CAIXA | venda POS em dinheiro entra na sessão de caixa |
| COMPRAS → INVENTARIO | `entradaStock` na recepção |
| PRODUCAO → INVENTARIO | consumo e entrada de stock; lê `Localizacao` |

Uma integração que é útil mas não necessária **não** é dependência: o consumidor degrada com elegância, e
cada uma fica listada no catálogo (`integracoesOpcionais`):

| Consumidor → fornecedor | Tipo | Comportamento com o fornecedor não `ACTIVO` |
|---|---|---|
| FATURACAO, NUCLEO (contas a pagar), RH (payroll) → CAIXA | escrita (`registarMovimentoCaixa` em numerário) | numerário recusado por `caixa:operar`, que já não está nas permissões efectivas; os outros meios passam. **Lacuna:** `conta-pagar.service` não verifica `caixa:operar` (hoje só o trava a sessão `ABERTA`) — a fechar na implementação |
| CAIXA → VENDAS_POS | escrita (`fecharSessoesPOSDoCaixaEmTx` no fecho) | sem sessões POS abertas, não faz nada |
| NUCLEO (IVA) → FATURACAO | leitura de cálculo (`Fatura`, `NotaCredito`) | lê sempre — ver §4 |
| TESOURARIA (projecção) → FATURACAO, CAIXA, RH | leitura de cálculo (`Fatura`, `SessaoCaixa`, `Payroll`) | lê sempre |
| RH (payroll) → VENDAS_POS | leitura de cálculo (`Comissao` aprovada) | lê sempre |
| FATURACAO → VENDAS_POS | leitura (valida `vendaId`) | lê sempre |
| ANALYTICS e `/dashboard` → todos | apresentação (KPI por domínio) | a secção do módulo só aparece com ele `ACTIVO` ou `LEITURA` |

**Contratos do NÚCLEO que vivem em ficheiros de outros módulos** — chamá-los **não** cria dependência:
`proximoNumeroSerie` (em `faturacao.service`; usado por compras, produção, encomendas, caixa),
`resolverContaMeioPagamento` (`meio-pagamento.service`) e `registarHistoricoTransacaoEmTx` (histórico do cliente,
em `comercial/`). O `transitar` que projectos, produção, qualidade, risco e recrutamento importam de `rh.service`
é o helper genérico da máquina de estados, não integração com RH.

### 2. Três perguntas, três donos

| Pergunta | Onde vive | Escritor único | Leitor |
|---|---|---|---|
| **Direito** — o Tenant pagou por este módulo? | `PlanoModulo` (incluído no plano) ∪ `AssinaturaModulo` (adicional) | Administrador de plataforma (`PlanoModulo`); checkout + webhook do Stripe (`AssinaturaModulo`) | `estadoModulos` |
| **Ligação** — o Tenant quer usá-lo? | `ModuloTenant.ligado` | O ADMIN do Tenant, pela action `configurarModulo` (permissão nova `core_tenancy:modulos:configurar`) | `estadoModulos` |
| **Estado efectivo** — o que o produto aplica agora | **em lado nenhum** | — (derivado) | pipelines, páginas, barra lateral, crons |

**Tenant sem Assinatura = direito a todos os módulos.** Sem facto comercial não se corta nada: o acesso
de um Tenant sem Assinatura já é arbitrado por `estadoDeAcesso()`, e em produção todo o Tenant nasce com
Assinatura no provisionamento (emenda de 2026-11-30, decisão humana no nó 1.4).

O Stripe nunca escreve na ligação; o Tenant nunca escreve no direito. Um adicional cancelado não desliga nada
— tira o direito, e o estado deriva. Um módulo desligado pelo cliente não deixa de ser pago — continua com
direito, e religa sem checkout.

**Ausência de linha em `ModuloTenant` = ligado.** Vale para os Tenants **novos**: não recebem linha nenhuma até o
ADMIN desligar algo. Os Tenants **existentes** recebem, na migração da Fase 1, uma linha por módulo não-NÚCLEO
(`ligado = true`, `primeiraActivacaoEm` preenchida) — não para os ligar, que já o estariam, mas para os marcar
como já usados (§3) e nenhum perder a vista dos seus dados.

### 3. O estado efectivo é uma função pura, com quatro valores

`estadoModulos({ direito, desligados, jaUsados }, catalogo = MODULOS) → Record<CodigoModulo, EstadoModulo>`, em
`src/lib/modulos.ts`, sem I/O. Recebe os **desligados** (e não os ligados) porque a ausência de linha é «ligado»;
recebe o catálogo como parâmetro para os property tests correrem sobre catálogos gerados. Avalia-se por ordem topológica das dependências:

| Estado | Quando | O que o Tenant vê |
|---|---|---|
| `ACTIVO` | NÚCLEO; ou direito ∧ ligado ∧ todas as dependências `ACTIVO` | Tudo, conforme os papéis |
| `DESLIGADO` | direito ∧ ¬ligado | Nada no menu nem nas rotas; aparece em `/definicoes/modulos` com «Ligar» |
| `LEITURA` | ¬DESLIGADO ∧ (¬direito ∨ dependência não activa) ∧ já usado | Vê e exporta o que é seu; não grava. Faixa com a razão e o caminho («Adicionar módulo», «Ligar Inventário») |
| `INDISPONIVEL` | ¬DESLIGADO ∧ (¬direito ∨ dependência não activa) ∧ nunca usado | Nada no menu; aparece em `/definicoes/modulos` com a razão: «Disponível para adicionar» (sem direito) ou «Depende de Inventário» (com direito, dependência não activa) |

Os quatro casos são exaustivos e exclusivos: com direito e desligado é `DESLIGADO`; com direito, ligado e as
dependências activas é `ACTIVO`; todo o resto é `LEITURA` ou `INDISPONIVEL` conforme «já usado».

«Já usado» = `ModuloTenant.primeiraActivacaoEm` preenchido, escrito **só** pela primeira escrita de dados
bem-sucedida numa action do módulo `ACTIVO` (design §4). Ligar e desligar não contam: um módulo ligado e nunca
usado não se torna visível em Leitura. Um Tenant que nunca usou Produção não precisa de ver uma Produção
vazia em Leitura. Duas regras impedem que «nunca usado» esconda dados do cliente — o erro que o ADR-0027 recusou:

- **Marcar o uso de M marca o fecho das dependências de M** (um só `UPDATE … WHERE primeiraActivacaoEm IS NULL`).
  O VENDAS_POS escreve `MovimentoStock` por `baixarStock` sem correr uma action de INVENTARIO; sem esta regra, o
  stock de um Tenant só de POS desapareceria ao perder o direito. Invariante: `jaUsado(m) ⇒ jaUsado(d)` para toda
  a dependência `d` de `m`.
- **A migração da Fase 1 marca todos os módulos não-NÚCLEO como já usados em todos os Tenants existentes**
  (linha `ModuloTenant` com `ligado = true`). É conservador: o pior caso é um módulo vazio em Leitura, nunca
  um dado escondido. «Ausência de linha = ligado» continua a valer para os Tenants novos.

Erra-se de propósito para o lado do «já usado»: o falso positivo custa um ecrã vazio, o falso negativo custa
arquivo fiscal invisível.

**`LEITURA` de um módulo não tem prazo nem fecha.** É a Leitura do ADR-0027 §6 aplicada a uma fatia do Tenant,
sem o temporizador: os documentos de um módulo podem ser fiscais, e reter o arquivo de outra empresa por um
módulo não pago é a mesma alavanca que o ADR-0027 já recusou.

### 4. Uma só aplicação: a permissão efectiva

O estado aplica-se **filtrando permissões**, num único ponto `server-only`:

```
permissoesEfectivas(sessao, estados) =
  { p ∈ sessao.permissions | estados[moduloDaPermissao(p)] = ACTIVO }
  ∪ { p ∈ sessao.permissions | estados[moduloDaPermissao(p)] = LEITURA ∧ eLeitura(p) }
```

- `moduloDaPermissao` = prefixo mais comprido do catálogo. Uma permissão sem módulo é **erro de gate**, nunca
  «núcleo por omissão».
- Nas Server Actions, `LEITURA` do módulo reutiliza a declaração `permiteEmLeitura` do ADR-0032: o pipeline
  recusa com `MODULO_EM_LEITURA` a action do módulo em Leitura que não a declare. Não se inventa uma segunda
  lista de leituras.
- Os três pontos de decisão (`createSafeAction`, `withApi`, `exigirPermissaoPagina`) passam a chamar
  `permissoesEfectivas`. A barra lateral, a `CommandPalette` e os widgets do dashboard recebem as permissões
  efectivas do Server Component do layout — continua a ser **uma** decisão para menu e página (#76).
- **O estado lê-se do Postgres em cada pedido**, memoizado por pedido (`React.cache`), e **não** se guarda na
  sessão. Razões: efeito imediato ao desligar (sem os 15 minutos do ADR-0011); correcto com N instâncias, sem
  invalidação distribuída; e o custo é uma leitura indexada de dezenas de linhas por pedido. Se o k6 (ADR-0018)
  mostrar custo, entra a cache do ADR-0014 com invalidação por evento — decisão adiada, não recusada.
- Página de módulo `DESLIGADO`/`INDISPONIVEL` mostra o padrão partilhado «Módulo não activo» (com o caminho para
  `/definicoes/modulos` a quem tem `core_tenancy:modulos:configurar`), não 404 nem «Sem permissão». API: 403 com
  código `MODULO_DESLIGADO` / `MODULO_INDISPONIVEL` / `MODULO_EM_LEITURA`.
- **Crons e trabalho sem sessão** declaram o seu módulo e só processam Tenants em que ele está `ACTIVO`.
  Notificações de um módulo não activo não se geram.
- **Contratos entre domínios não verificam módulo.** Quem chama um contrato está dentro de uma action já
  verificada, e o fecho por dependências do §3 garante que o fornecedor está `ACTIVO` sempre que o consumidor
  está. Verificar no contrato seria verificar duas vezes a mesma coisa em sítios diferentes.
- **O `ctx.permissions` que os pipelines entregam ao handler é o conjunto efectivo**, não o da sessão. É isso
  que faz as verificações já existentes dentro dos serviços (`caixa:operar` para numerário em
  `faturacao.service` e `payroll.service`) degradarem sozinhas quando a CAIXA não está activa.
- **As leituras de cálculo nunca filtram pelo estado do módulo-fonte; só a apresentação filtra.** O IVA
  liquidado conta as facturas emitidas antes de a FATURACAO ser desligada; a projecção conta o que falta
  receber; o payroll paga as comissões aprovadas antes de o VENDAS_POS ser desligado. Filtrar tornaria uma
  declaração fiscal e um salário função de uma preferência. O que esconde é a UI: menu, rota e secções de KPI
  (no `/analytics` **e** nos widgets do `/dashboard`, que existe com ou sem ANALYTICS). Uma leitura entre
  módulos **nunca escreve** no módulo-fonte.

### 5. Ligar e desligar

- **Desligar** é recusado com `MODULO_COM_DEPENDENTES` (listando-os) se houver dependentes ligados, e com o
  código da pré-condição se o módulo tiver trabalho em curso que não pode ficar órfão. **Critério:** é
  pré-condição só o trabalho em curso de M que bloqueia algo **fora** de M — o NÚCLEO ou um módulo que continua
  activo. O resto não precisa: desligar é preferência e religar é imediato. Pré-condições:

  | Módulo | Código | O que bloquearia | Acção de encerramento |
  |---|---|---|---|
  | `CAIXA` | `SESSAO_CAIXA_ABERTA` | `fecharPeriodo` (NÚCLEO) recusa com o mesmo impedimento | `fecharSessaoCaixa` (`caixa:fecho`), `cancelarSessaoCaixa` (`caixa:cancelar`) |
  | `TESOURARIA` | `RECONCILIACAO_EM_ANDAMENTO` | `fecharPeriodo` recusa com o mesmo impedimento | `fecharPeriodoAction`, `cancelarPeriodoAction` de `reconciliacao.actions.ts` (`financas:banca:reconciliacao`; não é o `fecharPeriodo` da contabilidade) |
  | `VENDAS_POS` | `RESERVAS_STOCK_ACTIVAS` | `ReservaStock ATIVA` de encomendas `CONFIRMADA` e de vendas com origem `ENCOMENDA` (ambas `documentoReferenciaTipo 'Venda'`; a pré-condição conta as duas) prende stock no INVENTARIO, e nada as expira | `cancelarEncomenda` (`vendas:encomendas:cancelar`), `cancelarVenda` (`vendas:cancelar`) |
  | `PRODUCAO` | `RESERVAS_STOCK_ACTIVAS` (filtrado por `documentoReferenciaTipo 'OrdemProducao'`) | a ordem reserva os materiais em `PLANEADA → LIBERADA` e só os liberta em `CANCELADA`; nada as expira | `cancelarOrdemProducao` (**nova**, `producao:anular`, só `→ CANCELADA`; o `transitarStatusOrdemProducaoAction` aceita qualquer transição e em LEITURA deixaria produzir) |

  Ficam de fora, pelo critério: folha de pagamento por pagar (não bloqueia nada fora do RH; paga-se por
  lançamento manual ou religando), contagem de stock aberta (com o INVENTARIO desligado, os dependentes também
  estão) e sessão POS aberta (o fecho de caixa fecha-as). O catálogo
  (client-safe) declara, por módulo, os **códigos** das pré-condições e as `accoesDeEncerramento`; as funções,
  que têm I/O, vivem em `PRE_CONDICOES_DESLIGAR` no `modulos.service`, cada uma com teste; o gate confere a
  correspondência 1:1. «Libertar a reserva» não é encerramento: `libertarStock` é só contrato, sem Server Action.
- Desligar **não apaga, não anula e não fecha** nada. Documentos emitidos continuam emitidos; lançamentos
  gerados continuam na contabilidade (que é NÚCLEO e os mostra).
- **Ligar** é imediato quando há direito e as dependências estão activas; senão `MODULO_SEM_DIREITO` (com o
  caminho para adicionar) ou `MODULO_DEPENDENCIA_INACTIVA`.
- Configurar módulos é uma escrita: em Leitura do Tenant (ADR-0032) não passa.
- Ligar e desligar gravam no `AuditLog` do Tenant (via `audit-extension`), com autor e motivo opcional.

### 6. Perder o direito nunca é uma acção nossa sobre os dados

Descer de plano, cancelar um adicional, ou o administrador retirar um módulo de um plano: o módulo passa a
`LEITURA` (ou `INDISPONIVEL`, se nunca usado), e os seus dependentes com ele. **Nunca se recusa a descida de
plano** por causa disto e nunca se apaga nada — é o «Excedido» do ADR-0027 §4 aplicado a módulos. O ecrã de
plano mostra, antes de confirmar, que módulos passam a Leitura.

Como a perda de direito não verifica pré-condições, um módulo pode chegar a `LEITURA` com trabalho em curso — e
uma caixa aberta numa CAIXA em Leitura bloquearia o `fecharPeriodo` para sempre. Por isso, cada pré-condição do
§5 tem a sua **acção de encerramento** declarada no catálogo (`accoesDeEncerramento`), e essas — e só essas —
passam em `LEITURA` **do módulo**. Não passam na Leitura do Tenant (ADR-0032): lá não se escreve nada, e o
fecho de período também não. Não é uma segunda lista de leituras: é o mínimo que *desfaz* trabalho em curso, em
correspondência um-para-um com as pré-condições (o gate confere).

Fora disso, em `LEITURA` não há excepções. Uma factura emitida por receber numa FATURACAO em Leitura recebe-se
por lançamento manual no NÚCLEO (D 12x / C 411); a factura fica `EMITIDA` ao lado de um 411 saldado. Marcar o
recebimento com `permiteEmLeitura` deixá-lo-ia passar também na Leitura do Tenant — misturaria as duas Leituras.

Editar `PlanoModulo` é retroactivo, como os limites (ADR-0049 §2); o formulário mostra quantas Assinaturas
são afectadas (`COUNT` agregado, nunca lista de clientes) e grava em `AuditoriaPlataforma`.

### 7. Modelo comercial: plano com módulos incluídos + módulos adicionais

> **Emendado pelo [ADR-0052](./ADR-0052-modelo-comercial-quatro-planos-precos-na-plataforma.md) (2026-12-01):** quatro planos, com o Custom (zero módulos incluídos, só adicionais, nunca o Núcleo grátis); o ERP cria os `Price`. A Fase 1 abaixo mantém-se; a Fase 2 segue o ADR-0052.

- **Fase 1 (sem Stripe novo).** `PlanoModulo` diz que módulos cada plano inclui. A migração inclui **todos** os
  módulos em **todos** os planos de origem: zero mudança de comportamento no deploy. A partir daí o comercial
  reparte-os no `/plataforma` sem deploy. Já entrega o «desligar» ao cliente.
- **Fase 2 (adicionais pagos).** `ModuloAdicional` (global, sem `tenantId`) é o catálogo de venda à parte:
  preço de exibição mensal/anual em USD e Price IDs do Stripe, como o `Plano` (ADR-0049 §4: o Stripe é a fonte do
  valor cobrado; o ERP não cria `Price`). Um adicional é um **item** (`subscription_item`) na **mesma** subscrição
  Stripe da Assinatura — uma fatura, um ciclo, proração do Stripe. O webhook é o escritor de `AssinaturaModulo`
  (`stripeSubscriptionItemId` único), com a mesma ordenação por `created` do #561.
- Um módulo incluído no plano não se vende como adicional ao mesmo Tenant (o checkout não o oferece).
- **Trial**: direito a **todos** os módulos durante os 14 dias, para experimentar; ligados por omissão os do
  plano escolhido. No checkout pré-seleccionam-se os adicionais que o Tenant tem ligados; os que não pagar
  passam a `LEITURA` ao sair do Trial — sem perder dados.
- O preço do adicional é **do módulo**, nunca por utilizador: o ADR-0027 §1 continua a valer contra o assento.

### Alternativas consideradas

| Opção | Prós | Contras |
|---|---|---|
| **Direito + ligação separados, estado derivado; plano + adicionais** ✅ | Dois donos, dois sítios (lição do ADR-0027); desligar sem dinheiro; Fase 1 sem Stripe | Duas tabelas comerciais e uma de preferência; o pipeline lê o estado por pedido |
| Um booleano `activo` por módulo e Tenant | Uma tabela | Stripe e cliente a escrever no mesmo sítio: um pagamento religa o que o cliente desligou, um cancelamento apaga a preferência — exactamente o `statusAtivo` do ADR-0027 |
| Só módulos incluídos no plano | Stripe inalterado | Não dá a «liberdade de escolher» pedida; o cliente muda de escalão para ter um módulo |
| À la carte puro (preço = Σ módulos) | Máxima liberdade | Desfaz o ADR-0027 §1; preço imprevisível para a PME; limites ficam sem casa |
| Módulos como `Plano.funcionalidades` (texto) | Zero schema | Texto não é autorização — o ADR-0049 §2 já o recusou |
| Catálogo de módulos em tabela editável | Módulo novo sem deploy | Módulo que nada aplica: a promessa decorativa do ADR-0027 §2 |
| Filtrar na emissão da sessão (`resolverUtilizadorLocal`) | Zero custo por pedido | Até 15 min para desligar morder; nada para os crons; com N instâncias, sem invalidação |
| Verificar módulo dentro de cada contrato entre domínios | Defesa em profundidade | Duplica o fecho por dependências, em dezenas de sítios; contrato passa a conhecer comercial |
| Desligar = esconder **e** recusar leitura dos dados | Simples | Para perda de direito, retém arquivo fiscal do cliente (ADR-0027) |
| Subscrição Stripe separada por adicional | Isolamento de falhas | N faturas, N ciclos, N dunnings para um cliente; a Assinatura deixa de ser 1:1 |

Racional: o que torna isto arriscado não é esconder menus — é que «o cliente desligou», «o cliente não pagou» e
«a GestPro tirou do plano» são três factos com três donos. Guardá-los separados e derivar o resto é o que impede
o próximo `statusAtivo`.

## Consequências

- **Schema** (`plataforma.prisma`): `PlanoModulo`, `ModuloTenant` (Fase 1); `ModuloAdicional`,
  `AssinaturaModulo` (Fase 2). Código de módulo é `String` validado contra o catálogo de código; um teste
  garante que os códigos na base são um subconjunto do catálogo.
- **Migração de dados** da Fase 1 escrita à mão: insere todos os módulos não-NÚCLEO em todos os planos, e uma
  linha `ModuloTenant` (`ligado = true`, `primeiraActivacaoEm` preenchida) por módulo não-NÚCLEO e Tenant
  existente (§3).
  O seed cria `PlanoModulo` se não existir e **não** actualiza (mesma regra do ADR-0049 para os planos).
- **Pipelines e guarda de página** passam a depender de `permissoesEfectivas`. É a parte frágil: um sítio que
  continue a ler `session.user.permissions` directamente fura o módulo. Gate novo (§ abaixo).
- **Gate `gate-modulos.mjs`** (ADR-0024): toda a permissão do catálogo RBAC pertence a exactamente um módulo;
  toda a rota de `PERMISSAO_POR_ROTA` resolve para um módulo; toda a rota em `api/cron/*` declara módulo;
  nenhum ficheiro fora de `permissoes-efectivas.ts` e `auth.ts` lê `session.user.permissions`; toda a action
  sem `permission` declara `modulo`; toda a pré-condição de desligar tem acção de encerramento, e toda a acção
  de encerramento existe como Server Action.
- **Rotas**: `PERMISSAO_POR_ROTA` ganha `/contabilidade/reconciliacao` (`financas:banca:reconciliacao`) e as
  quatro rotas de ATIVOS (`ativos:read`), com `layout.tsx` próprio a chamar `exigirPermissaoPagina` — o
  `inventario/layout.tsx` só verifica INVENTARIO. `/procurement` não está no mapa e fica fora do catálogo (só
  redirecciona para `/compras`). *Emenda #717:* `/stock` também estava fora, por se julgar «fechada por omissão» —
  mas isso só valia para a barra lateral; a página abria a qualquer sessão. Passa a `inventario:ver`, no prefixo
  do INVENTARIO, com `layout.tsx` próprio, e o `gate-rotas` recusa qualquer página do dashboard fora do mapa.
- **Limpeza à parte** (fora do spec 26): `financas:fechar_caixa` e `financas:conciliar` não são usadas em
  `src/`; caem em NUCLEO/TESOURARIA pelo prefixo, sem efeito.
- **RBAC**: o catálogo de permissões não muda; ganha `core_tenancy:modulos:configurar` (ADMIN). O ecrã de papéis
  mostra a cinzento as permissões de módulos não activos.
- **Endpoint público** `GET /api/publico/planos` ganha `modulos: string[]` e, na Fase 2, `adicionais` (aditivo).
  O site tem de os aceitar antes da Fase 2 (mesma lição do ADR-0049 achado 2).
- **Registo/onboarding**: passo opcional «Que módulos vai usar?», que escreve `ModuloTenant.ligado = false` nos
  que o cliente recusar. Nunca obrigatório.
- **Custo por pedido**: uma consulta a `PlanoModulo`/`AssinaturaModulo`/`ModuloTenant` por pedido autenticado.
  Medir no k6 antes de produção.
- **`CONTEXT.md`** ganha Módulo, Núcleo, Direito ao módulo, Módulo ligado/desligado, Módulo em Leitura,
  Indisponível, Já usado, Módulo adicional — e Plano passa a «determina … os módulos incluídos».
- **Fica de fora**: módulos por utilizador (isso é RBAC), preços em MZN, cupões, sub-módulos (ex.: payroll à parte
  de RH — se vier, é um módulo novo no catálogo), produto não-stockável (para o POS vender serviços sem
  INVENTARIO; hoje quem vende só serviços usa a FATURACAO sozinha), e o administrador de plataforma ligar/desligar módulos de um
  Tenant concreto (gestão de tenants continua fora do `/plataforma`, ADR-0049 §5).

## Registo do grill (2026-11-29)

Verificação do catálogo contra o código (`rbac.ts`; imports e leituras Prisma entre
`apps/erp/src/server/services/<dominio>/`) e decisões do `/grill-with-docs`. O ADR estava então **Proposto** (aceite depois — ver abaixo).

| # | Achado no código | Decisão |
|---|---|---|
| D1 | `registarMovimentoCaixa` chamado por faturação, contas a pagar e payroll; `caixa:*` estava em VENDAS_POS, que depende de FATURACAO → ciclo | Módulo `CAIXA` próprio; VENDAS_POS → CAIXA; os outros são integração opcional por `caixa:operar` efectivo |
| D2 / Q4a | Rotas de activos sob `/inventario`, guardadas por `inventario:ver`; `ativos.service` lê `Localizacao` | ATIVOS separado, dependência dura de INVENTARIO; rotas não mudam |
| D3 / Q2 | IVA dedutível, reconciliação e spec 24 lêem `ContaPagar`; `/fornecedores/contas-pagar` já guardada por `fornecedores:ver`; `ContratoServico`/`AgendamentoServico` têm `clienteId` | Contas a pagar no NÚCLEO; `SERVICOS` módulo próprio (serviços prestados) |
| D4 | `/contabilidade/reconciliacao` resolvia para o NÚCLEO pela rota e para TESOURARIA pela permissão | Rota em TESOURARIA e no `PERMISSAO_POR_ROTA` |
| D5 | Leituras Prisma directas entre módulos (projecção, IVA, payroll ← comissões, faturação ← venda, analytics) não declaradas | Integrações opcionais de leitura; leituras de cálculo nunca filtram, só a apresentação (§4) |
| D6 | `proximoNumeroSerie`, `resolverContaMeioPagamento`, `registarHistoricoTransacaoEmTx` vivem fora do NÚCLEO | São contratos do NÚCLEO; não criam dependência (§1) |
| D7 | `financas:fechar_caixa`, `financas:conciliar` sem uso | Limpeza fora do spec 26 |
| Q1 | FATURACAO só é consumida (escrita) por VENDAS_POS; o IVA só a lê | Opcional; em LEITURA sem excepção para recebimentos (§6) |
| Q3 | `baixarStock` incondicional; `Produto` sem tipo | VENDAS_POS → INVENTARIO dura |
| Q4b | `analytics.service` só lê; serve `/analytics` e `/dashboard` | ANALYTICS opcional; secções filtradas por módulo-fonte nos dois ecrãs |
| Q5 | — | Coluna `primeiraActivacaoEm`; fecho por dependências; migração marca os Tenants existentes (§3) |
| Q6 | `fecharPeriodo` recusa com `SESSAO_CAIXA_ABERTA` e `RECONCILIACAO_EM_ANDAMENTO`; `ReservaStock ATIVA` (encomendas, vendas por encomenda, ordens de produção) sem expiração | Critério «bloqueia algo fora de M»; quatro pré-condições (PRODUCAO acrescentada na harmonização de 2026-11-29, com a action nova `cancelarOrdemProducao`); acções de encerramento em LEITURA do módulo (§5, §6) |
| Q7 | — | `[HUMANO]` **Parcial (2026-11-30):** repartição pelos planos de origem decidida — Básico: Faturação, Inventário, Caixa, Vendas e POS; Profissional: + Compras, Serviços, Tesouraria, RH, Activos, Analytics; Empresarial: todos (runbook `deploy-railway.md`, passo 11). **Preços dos adicionais não confirmados:** o modelo comercial muda (quatro planos, com um Custom sem módulos incluídos e preços definidos em `/plataforma` na moeda escolhida), o que reabre o ADR-0009, o ADR-0049 §4 e a alternativa «à la carte» deste ADR — fica para um ADR novo. A Fase 2 (task 2.0) está suspensa até lá |

### Harmonização e aceitação (2026-11-29)

Spec 26 alinhado com este ADR (R1–R12): assinatura `estadoModulos({ direito, desligados, jaUsados }, catalogo)`;
códigos das pré-condições e acções de encerramento no catálogo, funções no `modulos.service`; PRODUCAO com
pré-condição `RESERVAS_STOCK_ACTIVAS` e action nova `cancelarOrdemProducao`. Três contradições internas fechadas
antes da aceitação: §2 passa a dizer que os Tenants existentes recebem linhas na migração; só a escrita de dados
marca «já usado» (nunca o ligar); `INDISPONIVEL` cobre também «com direito, dependência não activa, nunca usado».
**Aceite por Xavier Francisco em 2026-11-29.** Q7 continua `[HUMANO]` para a Fase 2.
