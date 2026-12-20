# 5. Contabilidade

> **Para quem:** Financeiro, Administrador, Gestor (sem fecho de períodos nem estornos) · Leitura (só consulta) · **Onde:** menu › Finanças & Contabilidade

## Objectivo do módulo

O módulo guarda a escrita da empresa em partidas dobradas, segundo o Plano Geral de Contabilidade baseado nas NIRF
(PGC-NIRF, Decreto n.º 70/2009). A maior parte dos lançamentos chega sozinha dos outros módulos (facturas, notas de
crédito e de débito, pagamentos, contas a pagar, salários); aqui regista os lançamentos manuais, consulta o razão, o
balancete, o balanço e a DRE, reconcilia os bancos, apura o IVA, fecha os meses e encerra o ano.

O objectivo é ter **uma contabilidade sempre em dia e verificável**: o contabilista deixa de passar o mês a copiar
documentos e passa a conferir, corrigir excepções e fechar.

| | |
|---|---|
| **Que problema resolve** | Contabilidade feita semanas depois, a partir de papéis; IVA calculado em folha de cálculo; meses «fechados» que continuam a mudar. |
| **Quem usa** | Financeiro e contabilista; o Administrador fecha o ano e reabre o que for preciso. |
| **O que entra** | Os lançamentos automáticos dos outros módulos, os lançamentos manuais e os extractos bancários. |
| **O que sai** | Razão, balancete (exportação CSV, Excel e PDF), balanço, DRE, DFC, apuramento do IVA com mapas de suporte, reconciliação bancária fechada, meses e anos encerrados. |
| **Liga-se a** | Todos os módulos que movimentam dinheiro: [Vendas](04-vendas-e-pos.md), [Faturação e Caixa](06-faturacao-caixa-tesouraria.md), [Fornecedores](02-fornecedores-e-servicos.md), [Recursos Humanos](07-recursos-humanos.md). |

O princípio que atravessa o módulo: **um lançamento confirmado nunca se altera nem se apaga — corrige-se com um
estorno**, e **um mês fechado não aceita mais escrita**.

## Exemplo prático — o fim do mês do contabilista

**Situação:** é dia 2 do mês seguinte. O Carlos Nhantumbo (Financeiro) quer fechar Outubro na Ferragens Boa Obra.
Vendas, facturas, pagamentos e salários já lançaram sozinhos; falta o que só ele sabe.

**1. Depósito do dinheiro da loja no banco** → [Como criar um lançamento manual](#como-criar-um-lançamento-manual).
No dia 31 a Marta depositou no BCI 16 000,00 MT do caixa; nenhum documento o lança, por isso o Carlos cria:

| Data | Diário | Histórico | Conta | D/C | Valor |
|---|---|---|---|---|---:|
| 31/10 | BN Banco | Depósito do caixa da loja | conta PGC do BCI | D | 16 000,00 |
| | | | 111 Caixa | C | 16 000,00 |

Fica em **Rascunho**; com **Lançamento equilibrado**, **Confirmar** → **Lançado** → [Como confirmar](#como-confirmar-lançar-um-lançamento).

**2. Conferir o Razão** → [Como consultar o Razão Geral](#como-consultar-o-razão-geral-de-uma-conta): conta **111
Caixa**, por períodos, de 10 a 10 — **Saldo anterior**, cada venda em dinheiro, o depósito de 16 000,00 a crédito e o
**Saldo final**, que tem de bater com o dinheiro na gaveta.

**3. Reconciliar o BCI** → [Como reconciliar uma conta bancária](#como-reconciliar-uma-conta-bancária): importa o
extracto CSV de Outubro; o motor sugere os pares (o depósito de 16 000,00, a transferência a um fornecedor); a comissão
de manutenção de 350,00 aparece em **Excepções** → **Contabilizar** propõe **6981 Serviços bancários** → grava, confirma,
**Executar reconciliação** e fecha com **diferença residual 0,00**.

**4. Apurar o IVA de Outubro** → [Como apurar o IVA](#como-apurar-o-iva-de-um-período)

| | MT |
|---|---:|
| IVA liquidado (44331) no mês | 33 592,00 |
| IVA dedutível (4432x) | 0,00 |
| **IVA a pagar (4437)** | **33 592,00** |

Descarrega o **Suporte Declaração Periódica — Modelo A** e os mapas de clientes e fornecedores.

**5. Regularizar o inventário de Outubro** → [Como regularizar o inventário](#como-regularizar-o-inventário-custo-das-vendas):
em **Regularização de inventário**, na linha `2026-10`, **Regularizar**; confere o **Inventário final por produto** e o
**Custo das mercadorias vendidas** e grava com **Regularizar 2026-10** — é este lançamento que põe a margem na DRE.

**6. Balancete e fecho** → [Como gerar o Balancete](#como-gerar-o-balancete) · [Como fechar um período](#como-fechar-um-período-mês):
Balancete 2026, períodos 10..10 → **Balancete equilibrado**; em **Exercícios**, **Fechar período** em `2026-10`. Depois
de entregar a declaração à AT, **Marcar declarado**.

**7. No fim do ano** o Sérgio (Administrador) encerra o exercício e aplica o resultado quando os sócios aprovarem as
contas — exemplo numérico em [Como encerrar o exercício](#como-encerrar-o-exercício-fim-do-ano).

**Resultado esperado:** `2026-10` **Fechado** (lançar com data de Outubro é recusado com «O período 2026-10 está fechado
e não aceita lançamentos. Para lançar nele, reabra-o em Contabilidade › Exercícios (período 2026-10 → Reabrir),
indicando o motivo.»); IVA **Apurado** (ou **Declarado à AT**); inventário **Regularizado**; BCI reconciliado.

## Conceitos

| Termo | O que é |
|---|---|
| Exercício | O ano contabilístico (ex.: «Exercício 2026», 1 de Janeiro a 31 de Dezembro), com **13 períodos**. |
| Período | Os períodos 1 a 12 são os meses (`2026-01` … `2026-12`); o **Período 13 (encerramento)** (`2026-13`) é para os lançamentos de fim de ano. Cada um está **Aberto** ou **Fechado**. |
| Lançamento · Partida | Registo com data, diário, histórico e pelo menos duas partidas (conta, lado Débito/Crédito, valor); débitos = créditos. |
| Período fiscal do lançamento | **Decidido pela data** (dia civil em Maputo): 14/03/2026 fica em `2026-03`. Não se escolhe à mão. |
| Diário | Agrupa por natureza (Vendas, Compras, Caixa, Banco, Operações, Salários, Abertura, Encerramento, Outros). A numeração recomeça em cada diário, em cada período. |
| Rascunho · Anulado | Rascunho: gravado sem efeito (fora do balancete, razão e DRE), impede o fecho do período, ainda se corrige. Anulado: rascunho que não se lançou, guardado com o motivo para não abrir buraco na numeração. |
| Estorno | Contra-lançamento com as partidas invertidas que anula um lançamento confirmado; o original fica visível, **Estornado**. |
| Plano de contas | As contas PGC-NIRF da empresa. Só as **contas de movimento** («Aceita Lançamentos» ligado) recebem lançamentos; as outras agregam. |
| Apuramento do IVA | Lançamento mensal que salda IVA liquidado, dedutível e regularizações contra 4435 e passa o resultado para 4437 (a pagar) ou 4438 (a recuperar). |
| Reconciliação bancária | Comparação entre o extracto do banco e a conta PGC desse banco. |
| Regularização de inventário | Lançamento mensal do sistema de inventário periódico que apura o custo das mercadorias vendidas: CMV = inventário inicial + compras do período − inventário final. |
| Integração das vendas POS | Quando a venda POS chega ao diário de vendas: **Imediata** (um lançamento por venda) ou **Por sessão POS** (um lançamento por sessão e período, ao fechar a sessão). |

### Como se relacionam exercício, períodos e lançamentos

- **Cada lançamento pertence a um só período**, pela sua data — também os automáticos (uma factura de 3 de Abril lança
  em `2026-04`).
- **Período Aberto** aceita lançamentos novos e estornos com data nesse mês. **Período Fechado** recusa qualquer escrita
  nesse mês — incluindo facturas, notas de crédito ou de débito e estornos — com «O período 2026-03 está fechado e não
  aceita lançamentos. Para lançar nele, reabra-o em Contabilidade › Exercícios (período 2026-03 → Reabrir), indicando o
  motivo.». Corrige-se estornando com data num período aberto, ou pedindo a reabertura.
- **Os meses fecham por ordem**: não se fecha Março com Fevereiro aberto.
- **O exercício seguinte abre sozinho** (por omissão a 1 de Dezembro), com os 13 períodos e as séries de documentos
  ([Configurações](#como-configurar-a-abertura-automática-do-exercício)); um documento num ano sem exercício cria-o
  nesse momento. Com o anterior já encerrado, recebe também o **lançamento de abertura** (diário AB).
- **O ano fecha em três passos** ([Como encerrar o exercício](#como-encerrar-o-exercício-fim-do-ano)): encerramento
  provisório, aplicação do resultado (88 → 59) e encerramento definitivo.

## Ecrãs

| Ecrã | Endereço | Para quê | Perfis (escrita) |
|---|---|---|---|
| Dashboard | `/contabilidade` | Indicadores (lançamentos pendentes e efectuados, contas, diários) e atalhos | — |
| Plano de Contas | `/contabilidade/plano-contas` | Criar, editar, desactivar e reactivar contas | Administrador, Financeiro |
| Diários | `/contabilidade/diarios` | Criar e editar diários | Administrador, Financeiro, Gestor |
| Lançamentos | `/contabilidade/lancamentos` | Criar, editar e anular rascunhos; confirmar; estornar | Administrador, Financeiro, Gestor (estornar: Administrador, Financeiro) |
| Razão Geral | `/contabilidade/razao-geral` | Movimentos de uma conta com saldo acumulado | — |
| Balancete | `/contabilidade/balancete` | Balancete de verificação por exercício e período | — |
| Reconciliação · Regras de sugestão | `/contabilidade/reconciliacao` · `…/reconciliacao/regras` | Importar extracto, confirmar pares, fechar períodos; conta de contrapartida que **Contabilizar** propõe | Administrador, Financeiro, Gestor |
| Exercícios | `/contabilidade/exercicios` | 13 períodos; fechar e reabrir períodos; abrir, encerrar, reabrir e encerrar definitivamente o exercício; aplicar o resultado; PDF arquivados | Ver cada tarefa |
| Balanço · DRE | `/contabilidade/balanco` · `/contabilidade/dre` | Balanço por classes até um período; DRE; **Exportar PDF** | — |
| Demonstração de Fluxos de Caixa | `/contabilidade/dfc` | DFC pelo método indirecto, por períodos completos; **Exportar PDF**; **Configurar rubricas** (`/contabilidade/fluxo-caixa/rubricas`) | — |
| Centros de Custo | `/contabilidade/centros-custo` | Dimensão analítica cruzada com as partidas | — |
| Contas Bancárias | `/contabilidade/contas-bancarias` | Contas, conta PGC ligada, tolerâncias; criar, editar, desactivar, reactivar (também pelo botão em Reconciliação) | Administrador, Gestor, Financeiro |
| Apuramento de IVA | `/contabilidade/iva` | Apurar, estornar e declarar; mapas | Ver cada tarefa |
| Regularização de inventário | `/contabilidade/regularizacao-inventario` | Sistema de inventário; por período, estado, inventário final e custo das vendas; **Regularizar**, **Ver detalhe**, **Estornar** | Administrador, Financeiro |
| Configurações | `/contabilidade/configuracoes` · `…/meios-pagamento-pos` · `…/contas-vendas-familia` · `…/integracao-pos` | Abertura automática do exercício, naturezas de nota de débito, contas dos meios de pagamento do POS, contas de vendas por família, integração das vendas POS | Administrador, Financeiro, Gestor |

Faturação, Séries de documento, Caixa, Tesouraria e Compromissos, também neste grupo do menu, estão em
[Faturação, Caixa e Tesouraria](06-faturacao-caixa-tesouraria.md). Cada entrada só aparece a quem a pode consultar; o
endereço aberto directamente sem permissão é recusado (em Contas Bancárias, «Sem permissão»).

<!-- captura: 05-contabilidade/dashboard.png | /contabilidade -->
![Dashboard da Contabilidade](img/05-contabilidade/dashboard.png)

## Tarefas

### Como consultar e manter o plano de contas

**Antes de começar:** consultar, todos os perfis; criar ou editar, permissão de escrita no plano de contas
(Administrador e Financeiro).

1. Abra **Finanças & Contabilidade › Plano de Contas**: Código, Nome, Classe, Tipo, Natureza, Lançamentos (Sim/Não) e
   Estado, com filtros **Classe** e **Tipo**. O detalhe mostra identificação, **Movimento do exercício** (Débitos,
   Créditos, Saldo devedor/credor, Movimentos) e **Hierarquia**; numa conta de movimento, **Ver razão** abre o Razão
   Geral no exercício corrente.
2. **Nova Conta**:
   - **Identificação:** Código (sem pontos — ex.: `111`, `44331`), Nível (1 a 4), Nome.
   - **Classificação:** Classe («Classe 1 — Meios financeiros» a «Classe 8 — Resultados», pelo primeiro algarismo do
     código), Tipo, Natureza (Devedora/Credora), **Conta Mãe** (pesquisa no servidor por código ou nome; **Nenhuma
     (conta raiz)** deixa-a sem mãe; ao editar, não oferece a própria conta nem as sub-contas, para não criar ciclos) e
     **Aceita Lançamentos** (só nas contas de movimento, as «folhas»); Descrição (opcional).
3. **Guardar Conta** → «Conta criada.» (ou «Conta actualizada.»).

**Regras**
- Numa conta com lançamentos, **código, classe, tipo, natureza, nível e conta mãe ficam bloqueados**; só nome e descrição
  mudam. Para reclassificar, crie uma conta nova e desactive a antiga.
- **Desactivar** (no detalhe) só numa conta **sem** lançamentos: **Desactivar conta** → «Conta ‹código› desactivada.».
  **Reactivar** › **Reactivar conta** → «Conta ‹código› reactivada.»; volta aos novos lançamentos, nada do registado muda.
- **Natureza no plano entregue:** classe 6 devedora, classe 7 credora; na classe 4, conta a conta — **credoras**, por
  exemplo, 421 Fornecedores c/c, 44331 IVA liquidado e as 42x (excepto 429), 43x, 46x, 47x e 48x; as restantes, como 411
  Clientes c/c, **devedoras**. A natureza decide o lado do saldo no balancete.

<!-- captura: 05-contabilidade/plano-contas.png | /contabilidade/plano-contas -->
![Plano de Contas PGC-NIRF](img/05-contabilidade/plano-contas.png)

### Como criar ou editar um diário

Permissão de escrita em diários (Administrador, Financeiro, Gestor). Cada empresa recebe nove diários: VD Vendas, CP
Compras, CX Caixa, BN Banco, OP Operações, SL Salários, AB Abertura, EN Encerramento e OT Outros. O **EN** é reservado ao
encerramento e não aparece no formulário; no **AB** só se lança à mão no primeiro exercício (saldos iniciais).

**Novo Diário** (ou **Editar**) › **Código** (máx. 10 caracteres), **Natureza**, **Nome**, **Activo** (um diário inactivo
deixa de servir novos lançamentos) › **Guardar Diário** → «Diário criado.». **Ver lançamentos** no detalhe lista os
lançamentos do diário.

### Como criar um lançamento manual

**Antes de começar:** permissão de criar lançamentos (Administrador, Financeiro, Gestor); o período da data **Aberto**.

1. Em **Lançamentos**, **Novo Lançamento**.
2. **Informações Gerais:** **Data do Lançamento**, **Diário**, **Histórico** (identifica o lançamento no razão),
   **Observações**.
3. **Partidas (Débito = Crédito):** por linha, **Conta** (pesquisa no servidor por código ou nome — ex.: «6981» ou
   «bancários» —, todas as contas de movimento activas de qualquer classe), **Tipo** (**D — Débito** ou **C —
   Crédito**), **Valor (MZN)** e histórico da partida. **Adicionar Partida**; mínimo duas.
4. Confira **Lançamento equilibrado**; com **Diferença (bloqueia submissão)** não é aceite. Cada partida é arredondada ao
   cêntimo (meio para cima) **antes** de se verificar o equilíbrio, e grava-se o valor arredondado: 86,205 + 13,795 =
   100,00 falha (86,21 + 13,80). Use no máximo duas casas.
5. **Guardar Lançamento** → «Lançamento criado com sucesso!». Fica em **Rascunho**, já numerado no diário e período, e
   **ainda não conta** nos mapas.

<!-- captura: 05-contabilidade/lancamento-novo.png | /contabilidade/lancamentos/novo -->
![Novo lançamento com partidas dobradas](img/05-contabilidade/lancamento-novo.png)

### Como confirmar (lançar) um lançamento

Permissão de confirmar (Administrador, Financeiro, Gestor). Em **Lançamentos**, filtre **Estado: Rascunho**, abra o
lançamento e **Confirmar** (ou **⋯ › Confirmar**); leia o aviso («Depois de lançado fica imutável… Correcções
posteriores fazem-se por estorno, nunca por alteração.») e **Confirmar** → «Lançamento confirmado.», estado **Lançado**:
entra no balancete, razão, DRE e apuramento do IVA. Um rascunho errado não se confirma para estornar — corrige-se ou
anula-se (tarefa seguinte).

### Como corrigir ou anular um rascunho

Permissão «Criar e editar lançamentos» (Administrador, Financeiro, Gestor); só em **Rascunho**.

- **Corrigir:** **Editar** › **Histórico**, **Observações**, **Data** (no mesmo período, **Aberto**) e **Partidas** —
  diário e número não mudam › confira **Lançamento equilibrado** › gravar → «Lançamento actualizado.», continua em
  **Rascunho**.
- **Anular:** **Anular** › **Motivo** (mínimo 3 caracteres; ex.: «lançado em duplicado — o correcto é o 000012») ›
  **Anular lançamento** → «Lançamento ‹número› anulado.». Fica **Anulado**, sai da lista por omissão (filtro **Estado:
  Anulado**) e deixa de impedir o fecho. **Não se recupera** — crie um lançamento novo se precisar.

<!-- captura: 05-contabilidade/lancamentos.png | /contabilidade/lancamentos -->
![Lista de lançamentos](img/05-contabilidade/lancamentos.png)

### Como estornar um lançamento

Um lançamento **Lançado** nunca se edita: estorna-se. Permissão de estornar (Administrador e Financeiro); o período da
**data do estorno** aberto.

1. No lançamento, **Estornar** (ou **⋯ › Estornar**).
2. **Data do estorno** (por omissão hoje; decide o período, pode ser outro mês) e **Motivo** (obrigatório).
3. **Estornar lançamento** → «Lançamento N estornado.».

**Resultado:** novo lançamento, já **Lançado**, com partidas invertidas e histórico «ESTORNO: …»; o original fica
**Estornado** e visível, com ligações cruzadas («Estornado por …» / «Este é o estorno de …»). Só se estorna uma vez.
Estornar o lançamento de uma factura não anula a factura — isso faz-se em [Faturação](06-faturacao-caixa-tesouraria.md).

> **IVA já apurado:** num período com IVA **Apurado** ou **Declarado à AT**, é recusado qualquer lançamento (novo, editado
> ou estorno) que toque nas contas de IVA (44…): «O período … já tem o IVA apurado ou declarado: não aceita documentos nem
> movimentos nas contas de IVA.». Use uma data de um período por apurar, ou estorne o apuramento. Excepção: o estorno do
> próprio lançamento do apuramento.

<!-- captura: 05-contabilidade/lancamento-detalhe.png | /contabilidade/lancamentos >primeiro -->
![Detalhe de um lançamento](img/05-contabilidade/lancamento-detalhe.png)

### Como consultar o Razão Geral de uma conta

1. Abra **Razão Geral** e escolha a **Conta** (só contas de movimento; pesquisa por código ou nome).
2. Modo **Por datas** (**De** e **Até**) ou **Por períodos** (**Exercício**, **Do período** e **Ao período**, «01 —
   Janeiro» a «12 — Dezembro»; **Incluir período 13** acrescenta «13 — Encerramento» e, desmarcado, um intervalo que
   acabava no 13 passa a acabar no 12; um período inicial depois do final é acertado ao final).
3. **Consultar**: Data, Histórico, Débito, Crédito e **Saldo Acum.**, entre a linha **Saldo anterior** e a linha **Saldo
   final** (saldo anterior + movimento, com os totais de Débito e Crédito).

Só contam lançamentos **Lançados** e **Estornados** (estornado e estorno anulam-se). Clicar no código de uma conta de
movimento no Balancete abre o Razão dessa conta no mesmo exercício e intervalo.

> **Saldo anterior:** por períodos, inclui os períodos anteriores do exercício e, em contas de balanço (classes 1–5 e 8)
> sem lançamento de abertura, os exercícios anteriores; por datas, tudo o que tem data anterior a «De».

### Como gerar o Balancete

1. Abra **Balancete** (por omissão: exercício corrente, período 01 ao mês actual).
2. **Exercício**, **Período inicial**, **Período final** e, se quiser, **Incluir período 13 (encerramento)** › **Aplicar**.

O quadro «Exercício aaaa — períodos 01..mm» tem Conta, Descrição, três pares de colunas e a linha **Totais**:

| Colunas | O que mostram |
|---|---|
| **Movimento do período** (Débito, Crédito) | Lançamentos dos períodos escolhidos — pelo período do lançamento, não pela data (é assim que o 13 se distingue do 12). |
| **Acumulado** (Débito, Crédito) | Do período 01 ao período final, mais a abertura. |
| **Saldo** (Devedor, Credor) | Acumulado a débito − a crédito, do lado onde cai. Saldo **contra natureza** (ex.: Caixa credora) aparece a cor de aviso; não é erro. |

Só contam **Lançados** e **Estornados**; por omissão, contas sem movimento nem acumulado não aparecem. As contas surgem em
hierarquia (cada mãe soma as sub-contas, com subtotal por classe); uma conta com a cadeia de mães interrompida aparece
sempre, como topo próprio, qualquer que seja o **Grau máximo** — o saldo nunca fica fora dos totais.

| Filtro (com **Aplicar**) | O que faz |
|---|---|
| **Grau máximo** | Até que nível mostrar (**Todos** ou 1 a 7). |
| **Ver apenas contas de razão** | Só contas de nível 2. |
| **Conta inicial** · **Conta final** · **Classe** | Intervalo de códigos · uma classe (ou **Todas**). |
| **Apresentação** | **Por período e acumulado**, **Por período** ou **Acumulado**. |
| **Excluir contas** · **Pesquisar** | Códigos separados por vírgulas (ex.: `121, 6112`) · código ou nome. |
| **Ver contas sem movimento e saldo** · **Ver apenas contas com saldo** | Inclui as contas a zero, ou só as com saldo. |

Os filtros mudam só o que se vê: **Totais** e equilíbrio são sempre do balancete completo. **Exportar CSV**, **Exportar
Excel** e **Exportar PDF** descarregam o que está mostrado. O balancete não se escolhe por datas livres (use o Razão).

O indicador **Balancete equilibrado** verifica **Movimento**, **Acumulado** e **Saldos**; se uma falha, aparece
**Balancete desequilibrado** com a igualdade em falta — há lançamentos desequilibrados e o período não fecha.

**Abertura implícita.** Sem lançamento de abertura (diário `AB`), o balancete calcula-a sem gravar nada: saldos das
classes 1–5 e 8 anteriores entram no acumulado, e o resultado das classes 6 e 7 dos anos anteriores numa linha em itálico
**«Resultados de exercícios anteriores por encerrar» (implícita)**, com aviso de exercícios por encerrar. Havendo abertura
implícita aparece a nota «Este balancete inclui abertura implícita…». Termos no [glossário](../../CONTEXT.md#balancete-de-verificação);
decisão no [ADR-0040](../decisions/ADR-0040-balancete-verificacao-phc.md).

> **Nota:** a imagem é uma captura anterior ao ecrã actual (pode mostrar o botão «registar» do antigo protótipo, já
> retirado, e não ter todos os campos). Vale o texto.

<!-- captura: 05-contabilidade/balancete.png | /contabilidade/balancete -->
<!-- recaptura pendente (#301): a imagem é anterior ao ecrã actual (ADR-0040, sem o botão do protótipo retirado pela #282). Recapturar com a ferramenta de capturas acordada; não substituir à mão. -->
![Balancete de verificação (captura anterior ao ecrã actual)](img/05-contabilidade/balancete.png)

### Como abrir um exercício manualmente

Normalmente não é preciso (abre sozinho). Permissão de abrir exercício (Administrador e Financeiro). Em **Exercícios**,
**Abrir exercício** › **Ano** › **Abrir exercício** → «Exercício 2027 aberto. N série(s) de documento criadas.»: o
exercício, os 13 períodos (**Aberto**) e as séries do ano. Se já existia: «Exercício 2027 já existia — operação
idempotente.» e nada muda.

### Como escolher o sistema de inventário

Decide se o custo das mercadorias vendidas entra na contabilidade. Permissão de fechar período (Administrador e
Financeiro).

Em **Finanças & Contabilidade › Regularização de inventário**, no topo, **Sistema de inventário**:

- **Periódico — regularização mensal**: para quem vende mercadorias. Cada mês fecha com uma
  [regularização de inventário](#como-regularizar-o-inventário-custo-das-vendas).
- **Não aplicável — sem mercadorias**: para quem só presta serviços. Sem o sistema periódico, as vendas não têm custo na
  DRE, e um período em que houve movimentos de stock **não fecha** enquanto o sistema não for escolhido.

**Guardar** → «Sistema de inventário guardado».

### Como regularizar o inventário (custo das vendas)

O stock sai nas vendas sem lançar o custo; o custo das mercadorias vendidas (CMV) apura-se uma vez por mês:
**CMV = inventário inicial (Ei) + compras do período − inventário final (Ef)**, com cada produto valorizado ao **custo
médio do período** — (valor do Ei + valor recebido) ÷ (quantidade do Ei + quantidade recebida).

**Antes de começar:** sistema **Periódico**; o mês já terminou e está **Aberto**; o mês anterior já regularizado (as
regularizações fazem-se por ordem: o inventário final de um mês é o inicial do seguinte); permissão de fechar período
(Administrador e Financeiro).

1. Em **Regularização de inventário**, a lista mostra cada período com **Estado do período**, **Regularização**
   (**Por regularizar** ou **Regularizada** com a versão), **Inventário final** e **Custo das vendas**. Na linha do mês,
   **Regularizar**.
2. O ecrã **Regularizar inventário ‹período›** mostra **Inventário inicial (Ei)**, **Compras do período**, **Inventário
   final (Ef)** e **Custo das mercadorias vendidas**, o **Lançamento a gravar** e, por produto, **Qtd. inicial**, **Valor
   inicial**, **Qtd. recebida**, **Valor recebido**, **Qtd. final**, **Custo unitário**, **Valor final** e **Origem do
   custo**.
3. Na **primeira** regularização (feita no primeiro período aberto), declare em **Inventário inicial — custo unitário**
   o custo de cada produto que tinha stock no início do mês; o preço de compra do catálogo aparece só como sugestão.
4. Em **Produtos sem custo conhecido** (com stock no fim do mês, mas sem inventário inicial nem compra no período),
   declare o custo unitário de cada um.
5. **Recalcular** para ver os números com os custos declarados; depois **Regularizar ‹período›**.

**Resultado:** «Inventário de ‹período› regularizado»; o período fica **Regularizada** (v1). Sem movimento, a
regularização fica registada sem lançamento.

**Efeitos noutros módulos:** lançamento no diário de Operações, com a data do último dia do mês: débito **223** /
crédito **211** (as compras do período) e débito **6112** / crédito **223** (o custo das vendas). A conta 223 fica com o
inventário final. Na primeira regularização, um saldo antigo de 211 vai também a 223, com a diferença em **6112** e, na
parte de exercícios já encerrados, em **59 Resultados transitados** (linhas **Saldo de compras anterior (211)**, **Custo
anterior levado a 6112** e **Levado a 59 Resultados transitados**). O balancete e a DRE passam a mostrar a margem.

**Corrigir:** no detalhe do período (**Ver detalhe**), **Estornar** › **Motivo (mínimo 10 caracteres)** › **Estornar
regularização** → «Regularização v‹n› estornada»; o período volta a **Por regularizar** e a próxima regularização é a
versão seguinte. Nada se apaga. Estornam-se da última para trás, e só num período aberto. Se depois da regularização
entrar uma compra com data nesse mês, o fecho recusa até estornar e regularizar de novo.

<!-- captura: 05-contabilidade/regularizacao-inventario.png | /contabilidade/regularizacao-inventario -->
![Regularização de inventário](img/05-contabilidade/regularizacao-inventario.png)

### Como fechar um período (mês)

Fechar tranca o período: nenhum lançamento — manual ou de outro módulo — entra com data nesse mês.

**Antes de começar:** permissão de fechar período (Administrador e Financeiro). Ordem recomendada: conferir documentos →
confirmar rascunhos → fechar sessões POS e caixas → reconciliar bancos → **apurar o IVA** → **regularizar o inventário** →
**fechar o período** → declarar o IVA à AT.

1. Em **Exercícios**, cada exercício mostra os 13 períodos (Período, Código, Início, Fim, Estado, Fechado em, Acções).
2. Na linha do período, **Fechar período** → «Período fechado», estado **Fechado**; ou o quadro «N impedimentos para
   fechar» com **todos** os impedimentos de uma vez:

| Impedimento (mensagem) | Como resolver |
|---|---|
| Existem lançamentos em rascunho no período. | Em **Lançamentos**, filtro **Rascunho**: confirme, corrija ou anule ([Como corrigir ou anular um rascunho](#como-corrigir-ou-anular-um-rascunho)). |
| Existe pelo menos uma sessão de caixa aberta com abertura neste período. | Feche a sessão em **Caixa** ou, se aberta por engano e sem movimentos, cancele-a ([capítulo 6](06-faturacao-caixa-tesouraria.md#caixa)). |
| Existe uma reconciliação bancária em curso que abrange datas deste período. | Em **Reconciliação**, feche ou cancele o período de reconciliação **Aberto** ou **Em reconciliação** que toca o mês. |
| Há vendas POS deste período à espera de serem lançadas na contabilidade: a integração por sessão faz o lançamento ao fechar a sessão POS. … | Só com a integração **Por sessão POS**. O quadro lista as sessões: feche-as (ou o caixa delas) — ver [Como fechar a sessão POS](04-vendas-e-pos.md#como-fechar-a-sessão-pos). |
| Existem facturas, notas de crédito ou notas de débito emitidas neste período sem o lançamento contabilístico correspondente. | O quadro lista cada documento, com ligação para o seu detalhe. Não é normal e um lançamento manual não resolve (o documento continua sem ligação): contacte o suporte com os números. |
| O balancete do período não está equilibrado — o total dos débitos é diferente do total dos créditos. | Veja o **Balancete** do mês e corrija com estornos. |
| O período anterior ainda está aberto. | Feche primeiro o mês anterior. |
| O apuramento do IVA do período ainda não foi executado. | Apure em **Apuramento de IVA** (mesmo com resultado zero). |
| O inventário do período ainda não foi regularizado, e sem isso a DRE não tem o custo das mercadorias vendidas. … | Sistema periódico: [regularize o inventário](#como-regularizar-o-inventário-custo-das-vendas) do mês. |
| Houve movimentos de stock neste período, mas o sistema de inventário ainda não foi escolhido, por isso o custo das vendas não é apurado. … | Escolha o sistema em **Regularização de inventário** (ver [Como escolher o sistema de inventário](#como-escolher-o-sistema-de-inventário)). |
| Depois da regularização do inventário entraram compras com data neste período. … | **Estorne** a regularização e regularize de novo. |

Com o período fechado, é recusada qualquer operação que lance com data nesse mês — facturas, notas de crédito ou de
débito, contas a pagar e os seus pagamentos, recepções de compras, salários, estornos.

> **Período 13:** sem IVA a apurar; só verifica rascunhos, balancete desequilibrado e Dezembro aberto. Fecha-o o
> encerramento do exercício.

<!-- captura: 05-contabilidade/exercicios.png | /contabilidade/exercicios -->
![Exercícios e os seus 13 períodos](img/05-contabilidade/exercicios.png)

### Como reabrir um período fechado

Operação excepcional, com motivo e registo. Permissão de reabrir período — só o **Administrador** (nem Financeiro nem
Gestor). **Não se reabre** um período com IVA **Declarado à AT**: corrige-se por regularização no período seguinte
(44341/44342).

Em **Exercícios**, no período **Fechado**, **Reabrir** › **Motivo (mínimo 10 caracteres)** (vai para o trilho de
auditoria) › **Reabrir período** → «Período 2026-03 reaberto com sucesso». O apuramento de IVA existente mantém-se; para
o refazer, estorne-o.

### Como apurar o IVA de um período

**Antes de começar**
- Permissão de apurar IVA (Administrador, Financeiro, Gestor).
- Período **Aberto**, sem rascunhos, e todos os documentos fiscais do mês com lançamento.
- Desde Janeiro de 2026, o produto **recusa apurar** um mês em que alguma factura, nota de débito ou nota de crédito
  tenha linhas a taxa diferente de 16 % — **incluindo isentas a 0 %** — porque a dedução depende do pro rata, que não
  está implementado. Compras sem IVA não contam. Esse mês apura-se com o contabilista, fora do produto.

1. Em **Apuramento de IVA**, cada exercício lista os períodos (Período, Intervalo, Estado período, Apuramento IVA — **Não
   apurado**, **Apurado**, **Declarado à AT** — e Acção).
2. **Apurar** › leia o que vai acontecer › **Apurar IVA do período 2026-03** → «IVA apurado com sucesso para o período
   2026-03».

O sistema lê os saldos de IVA do mês (4432x dedutível, 4433x liquidado, 4434x regularizações), gera um lançamento
**Lançado** no diário de Operações, no último dia do mês, histórico «Apuramento IVA 2026-03», que salda essas contas
contra 4435 e passa o resultado para **4437 IVA a pagar** ou **4438 IVA a recuperar** (o crédito de meses anteriores em
4438 volta ao apuramento), e grava as linhas para os mapas.

**Ver detalhe** mostra **IVA Liquidado**, **IVA Dedutível**, **Regularizações**, **Crédito Reportado** e **IVA a Pagar**
ou **IVA a Recuperar**, e as **Linhas do apuramento** (Conta, Nome (à data), Tipo, Base imponível, Taxa, Imposto,
Divergência). Com diferenças entre base × taxa e o imposto do razão: «Existem divergências nas linhas acima» — confirme a
origem antes de declarar. Uma recusa mostra o motivo ([Erros frequentes](#erros-frequentes)); documentos sem lançamento
são listados pelo número.

<!-- captura: 05-contabilidade/iva.png | /contabilidade/iva -->
![Apuramento de IVA por período](img/05-contabilidade/iva.png)

### Como descarregar, corrigir e declarar o IVA

**Mapas** (todos os perfis, incluindo Leitura): no detalhe do apuramento, em **Mapas de suporte**, cada clique descarrega
um CSV com o período no nome (ex.: `mapa-iva-declaracao-2026-03-v1.csv`):

| Mapa | Conteúdo e origem |
|---|---|
| **Suporte Declaração Periódica** (Modelo A) | Base e imposto por taxa, das linhas **gravadas** no apuramento (pedido anos depois, dá os mesmos números). Topo: período, versão, estado, data e referência de entrega, resumo (liquidado, dedutível, regularizações, crédito reportado, saldo, a pagar, a recuperar); depois linhas e totais; em **Avisos**, cada linha em que base × taxa difere do razão. |
| **Mapa de Clientes** · **Mapa de Fornecedores** | Por documento, NUIT e imposto liquidado/dedutível — das facturas e contas a pagar do mês. |
| **Antiguidade do Crédito** | Crédito em 4438 por período de origem, de todos os apuramentos que deram IVA a recuperar. |

**Corrigir (estornar)** — só enquanto **não** declarado; permissão de apurar IVA; período **Aberto** (se fechado, peça a
reabertura). **Estornar** › **Motivo (mínimo 10 caracteres)** › **Estornar apuramento**: o lançamento é estornado **no
último dia do mesmo período** e o apuramento fica **Estornado**. Corrija e **Apurar** de novo — nova versão (v2, v3…); as
anteriores ficam no histórico.

> **Porque se estorna primeiro:** um período com IVA apurado ou declarado não aceita documentos fiscais (facturas, notas
> de crédito/débito — mesmo só com linhas a 0 %), anulações nem lançamentos nas contas de IVA, para a declaração não
> deixar de bater com a contabilidade. Estorne, corrija e apure de novo.

**Declarar** — permissão de declarar IVA (Administrador e Financeiro), depois de entregar a declaração: num apuramento
**Apurado**, **Marcar declarado** › **Data de entrega à AT** e **Referência da entrega** › **Confirmar declaração** →
«Apuramento marcado como declarado à AT». **Irreversível:** não se estorna e o período não reabre; correcções seguintes
por regularização (44341/44342) num período seguinte.

### Como reconciliar uma conta bancária

Compara, conta a conta, o extracto do banco com os lançamentos da conta PGC desse banco.

**Antes de começar**
- Permissão de reconciliar (Administrador, Financeiro, Gestor).
- A conta bancária criada, **activa** e ligada à **sua própria** subconta PGC ([Como criar, desactivar ou reactivar uma
  conta bancária](#como-criar-desactivar-ou-reactivar-uma-conta-bancária)); as inactivas não aparecem. Duas contas
  activas na mesma conta PGC dão o aviso «Conta contabilística partilhada» e bloqueiam a reconciliação.
- Extracto em **CSV ou XLSX, até 5 MB**, com data, descrição e valor (opcionais: referência, tipo D/C, data-valor,
  saldo). Sem tipo, o sinal do valor decide entrada ou saída.

1. **Abrir período:** em **Reconciliação**, clique na conta (cabeçalho com banco e conta PGC) › **Abrir período** ›
   **Início**, **Fim**, **Saldo inicial** e **Saldo final** do extracto › **Abrir período**. Um só período em aberto por
   conta, sem sobrepor um já reconciliado.
2. **Importar:** **Importar extracto** › **Extracto** › **Importar e reconciliar**. Com uma linha errada, **nada é
   importado** e o ecrã lista todas as linhas com erro. Reimportar ou sobrepor extractos não duplica movimentos («Este ficheiro já tinha sido importado nesta conta — nada foi alterado.»).
3. **Motor:** corre na importação e com **Executar reconciliação** (ex.: depois de confirmar lançamentos). Procura pares
   por referência exacta, referência normalizada, documento, valor + natureza + data, valor dentro da tolerância e
   descrição. Por omissão **não confirma nada sozinho**.
4. **Tratar o resultado** (indicadores **Excepções**, **Sugestões**, **Em trânsito**, **Reconciliados**):
   - **Sugestões** — pares com **Regra · confiança** e **Diferença**: escolha-os (ou **Todas nesta página**) e
     **Confirmar N**; acima da tolerância pede **Justificação** (mín. 10 caracteres). **Rejeitar** liberta os dois
     movimentos e o motor não volta a propor o par.
   - **Excepções** — **Banco sem contabilização**, **Contabilidade sem banco**, **Diferença de valor**, **Divergência**:
     **Contabilizar** (movimento do banco sem lançamento) abre **Novo Lançamento** preenchido com data, histórico e
     partidas sugeridas (ex.: comissões e encargos → 6981 Serviços bancários; sem regra, «Nenhuma regra de sugestão se
     aplica: escolha a conta de contrapartida.») — grave, **confirme** e volte a **Executar reconciliação**;
     **Reconciliar manualmente (x + y)** junta movimentos dos dois lados (**Extracto bancário** e **Contabilidade**), com
     **Justificação** obrigatória (mín. 10); **Ignorar** retira o movimento.
   - **Em trânsito e pendentes** — lançamentos à espera do banco (tolerância de dias, 5 por omissão) ou por classificar;
     continuam a ser procurados nos extractos seguintes, mesmo depois de o período fechar.
   - **Reconciliados** — **Reverter** devolve os movimentos a pendentes (fica registo); não num período fechado.
   - **Ignorados** — **Reactivar** devolve às pendentes.
5. **Fechar:** **Período em curso** mostra **Saldo reconciliado**, **Saldo contabilístico**, **Diferença residual** e o
   **Mapa de fecho** (saldos do extracto, movimentos, em trânsito, bancários por contabilizar, diferenças aceites,
   diferença de abertura, saldo final da contabilidade, saldo reconciliado). **Fechar período** (com diferença residual,
   **Justificação da diferença residual**) → «Período reconciliado e fechado.»: o mapa fica gravado (exportável em
   **XLSX** ou **CSV**) e as reconciliações deixam de se reverter. **Cancelar período** anula-o sem afectar movimentos
   (não se reabre: abre-se outro).

Um período de reconciliação **Aberto** ou **Em reconciliação** impede o fecho dos meses contabilísticos que abrange.

<!-- captura: 05-contabilidade/reconciliacao.png | /contabilidade/reconciliacao -->
![Reconciliação bancária — contas](img/05-contabilidade/reconciliacao.png)

<!-- captura: 05-contabilidade/reconciliacao-conta.png | /contabilidade/reconciliacao >primeiro -->
![Reconciliação de uma conta — vista de excepções](img/05-contabilidade/reconciliacao-conta.png)

### Como configurar as regras de sugestão e as tolerâncias da reconciliação

Permissão de reconciliar (Administrador, Financeiro, Gestor).

**Regras de sugestão** — a conta de contrapartida que **Contabilizar** propõe. Cada empresa nasce com uma regra para
comissões, encargos, taxas, imposto de selo e manutenção (6981). Só sugerem: lançar é sempre do utilizador. Em
**Reconciliação**, **Regras de sugestão** › **Nova regra** › **Padrão** (palavras da descrição separadas por `|`, ex.:
`COMISSAO|ENCARGO|TAXA`), **Movimento** (**Entrada** ou **Saída** — saída = dinheiro que sai), **Conta bancária** (uma ou
todas), **Conta de contrapartida** (activa, que aceite lançamentos, não de banco), **Prioridade**, **Descrição** ›
**Guardar** → «Regra criada.». Não se elimina: **Desactivar** / **Activar** (as sugestões já aceites não mudam).

**Tolerâncias** — em **Contas Bancárias**, clique na conta, secção **Reconciliação** (aplicam-se na próxima **Executar
reconciliação**):

| Campo | O que faz | Omissão |
|---|---|---|
| Tolerância de dias | Diferença máxima entre data contabilística e do extracto (0 a 60) | 5 |
| Tolerância de valor | Diferença aceite sem justificação; 0 = qualquer diferença impede o par automático | 0,00 |
| Correspondência por referência / por valor / por descrição | Critérios do motor | Sim / Sim / Não |
| Reconciliação automática · Limiar de confiança | Confirma sozinha as sugestões acima do limiar (50 a 100) | Não · 90 |
| Permitir agregação · Máximo de movimentos agregados | Pares de vários movimentos para um (3 a 20, contando os dois lados) | Não · 5 |

### Como criar, desactivar ou reactivar uma conta bancária

Contas bancárias e carteiras M-Pesa/e-Mola aparecem nos pagamentos, nos meios de pagamento do POS, na reconciliação e no
saldo da Tesouraria. Consultar: todos os perfis de sistema; criar, editar, desactivar e reactivar: Administrador, Gestor
e Financeiro. A conta PGC tem de existir: subconta de movimento da classe 1, só desta conta bancária.

- **Criar:** **Finanças & Contabilidade › Contas Bancárias** › **Nova Conta Bancária** › **Identificação** (**Banco**,
  **Agência**, **Número de Conta**, **Tipo de Conta** — **Corrente**, **Poupança**, **Depósito a prazo** ou **Carteira
  móvel (M-Pesa, e-Mola)** —, **Moeda**), **Ligação Contabilística** (**Conta PGC**) e, se quiser, **Reconciliação** ›
  **Guardar** → «Conta bancária criada.», estado **Activo**. O saldo não se escreve: lê-se do razão da conta PGC.
- **Moeda:** só **MZN**: um recebimento ou pagamento lança na conta o montante em meticais. Uma conta antiga noutra moeda mantém-se e pode editar-se
  com a sua moeda, mas não aparece nos pagamentos nem nos meios do POS; se a escolher por outra via, o pedido é recusado
  («… só se recebe e paga por contas em meticais (MZN) …»). Se a conta for de facto em meticais, mude a **Moeda** para
  **MZN** e volta a poder usá-la.
- **Desactivar / reactivar:** clique na conta › **Desactivar…** (ou **Reactivar…**) › **Desactivar conta** (ou
  **Reactivar conta**) → «Conta «‹banco› — ‹número›» desactivada.» (ou «reactivada.»). Inactiva, deixa de ser oferecida
  nos pagamentos (facturas, contas a pagar, salários, notas de crédito), sai da reconciliação e do saldo de abertura da
  Tesouraria; o histórico mantém-se e a mudança fica no trilho de auditoria.

> **Importante:** se a conta estiver em **Meios de pagamento do POS**, a confirmação avisa «Atenção: esta conta está
> configurada no POS para …». A configuração **não muda sozinha** — as vendas continuam a debitá-la. Escolha outra em
> [Meios de pagamento do POS](#como-configurar-as-contas-dos-meios-de-pagamento-do-pos), onde aparece «(inactiva)».

### Como consultar o Balanço

**Balanço** (`/contabilidade/balanco`) › **Exercício** e **Até ao período** (01 a 12 ou **13 — Encerramento**; por
omissão o 13 se o exercício estiver encerrado, senão o 12). Blocos **Activo**, **Capital próprio** e **Passivo** com
totais; antes do encerramento, o Capital próprio tem **Resultado do período (por apurar)**. **Activo** e **Capital
próprio + Passivo** têm de dar **Equilibrado**. **Exportar PDF** → `balanco-<ano>-p<período>.pdf`. É um balanço por
classes, de acompanhamento — não o modelo oficial. A **DRE** também tem **Exportar PDF**, com as datas e o centro de
custo escolhidos.

### Como encerrar o exercício (fim do ano)

Apura o resultado do ano e transporta os saldos. Três passos, todos **só pelo Administrador**:
**Aberto** ⇄ (**Encerrar** / **Reabrir**) **Encerrado (Provisório)** → (**Encerrar definitivamente**) **Encerrado**; o
resultado aplica-se já no exercício seguinte.

1. **Encerramento provisório.** Requer os doze meses fechados (logo, o IVA de cada um apurado), o Período 13 aberto e sem
   rascunhos e o exercício anterior encerrado (encerram por ordem). Em **Exercícios**, no cartão do ano, **Encerrar
   exercício** › **Estimativa do imposto** (MT; **0** se não houver) › **Encerrar exercício** → «Exercício 2026 encerrado
   provisoriamente.». No Período 13, diário EN, até três lançamentos (só os com valores): apuramento dos resultados
   (classes 6 e 7 saldadas contra 81/82 e transferidas para 83), estimativa do imposto (débito 851 / crédito 4411) e
   resultado líquido (para **88**). O Período 13 fica **Fechado**; o exercício seguinte, se existir, recebe a **abertura**
   (diário AB, 1 de Janeiro, saldos das classes 1 a 5 e 8). Ficam arquivados no cartão os PDF do **Balanço**, **DRE** e
   **Balancete**. Faltando condições: **Não é possível encerrar** com todos os impedimentos.
   *Exemplo:* rendimentos (classe 7) 5 000 000,00 e gastos (classe 6) 4 200 000,00 → resultado antes de imposto
   **800 000,00**; com estimativa de 256 000,00 (32 %, ilustrativo — confirme taxa e matéria colectável com o
   contabilista), a **88** fica credora de **544 000,00**.
2. **Reabrir exercício** (ajuste pedido pela auditoria): **Reabrir exercício** › **Motivo** (mín. 10 caracteres). Os
   lançamentos do encerramento e a abertura do ano seguinte são **estornados**; os meses continuam fechados — reabra o
   que precisar, corrija e volte a encerrar. Recusado se o ano seguinte já tiver meses fechados ou o resultado aplicado
   (anule primeiro a aplicação).
3. **Aplicar resultado** (após aprovação das contas): no cartão do exercício encerrado, **Aplicar resultado** › **Data da
   deliberação** (no ano seguinte, num mês aberto) e **Referência da acta** (ex.: «Acta n.º 3/2027»). Lança no diário de
   Operações 88 → **59 Resultados transitados** (no exemplo, débito 88 / crédito 59 de 544 000,00); a distribuição faz-se
   depois a partir de 59. Um engano corrige-se com **Anular aplicação** (com motivo).
4. **Encerramento definitivo** (contas aprovadas): **Encerrar definitivamente** › confirmar. **Irreversível** — nenhum
   período volta a aceitar lançamentos.

### Como configurar a abertura automática do exercício

Permissão de configuração financeira (Administrador, Financeiro, Gestor; sem ela, «Acesso não autorizado»). Em
**Configurações › Calendário contabilístico**, **Abertura automática do exercício** com **Dia** (1–28) e **Mês** (1–12)
— por omissão 1 de Dezembro › **Guardar configurações** → «Configurações guardadas com sucesso.». No dia escolhido abre o
exercício seguinte com os 13 períodos e as séries; desligada, abre-se à mão em **Exercícios**.

### Como configurar a conta de cada natureza de nota de débito

Cada nota de débito credita a conta da sua natureza ([Vendas e POS](04-vendas-e-pos.md#como-emitir-uma-nota-de-débito)).
Permissão de configuração financeira. **Configurações** › **Naturezas de nota de débito** › **Configurar contas por
natureza de nota de débito** › para **Acerto de preço**, **Juros de mora**, **Despesas repercutidas**, **Penalização** e
**Outro**, escolha a conta (contas de movimento activas: **classe 6** para despesas repercutidas, **classe 7** para as
outras; **Sem conta — escolhida em cada nota de débito** obriga quem emite a escolher) › **Guardar** na linha →
«‹Natureza›: conta guardada.». Omissões de origem: 711, 781, 769; despesas repercutidas e Outro sem conta. Vale para as
notas seguintes.

### Como configurar as contas dos meios de pagamento do POS

Dinheiro debita sempre **111 Caixa** e crédito **411 Clientes c/c** — não se configuram. Para cartão, transferência,
M-Pesa e e-Mola, escolhe-se a conta bancária debitada; sem conta, **121 Depósitos à ordem**. Permissão de configuração
financeira; contas bancárias activas. **Configurações** › **Meios de pagamento do POS** › **Configurar contas dos meios de
pagamento** › por meio, a conta (M-Pesa e e-Mola só carteiras móveis; cartão e transferência, contas bancárias; **Sem
conta — debita 121 Depósitos à ordem** volta à omissão) › **Guardar** → «Cartão: conta guardada.» (ou o meio alterado).
Vale para as vendas seguintes.

### Como escolher como as vendas POS chegam à contabilidade

O documento fiscal (Factura-Recibo ou Factura) sai sempre no momento da venda; o que se escolhe é quando a venda é
lançada no diário de vendas. Permissão de configuração financeira (Administrador, Financeiro, Gestor).

**Configurações** › **Integração das vendas POS** › **Configurar integração das vendas POS** › **Modo de integração das
vendas POS**:

- **Imediata — um lançamento por venda** (por omissão): cada venda lança no momento em que é feita.
- **Por sessão POS — um lançamento por sessão e período**: o lançamento junta as vendas da sessão e é feito ao fechar a
  sessão POS (ou o caixa). Enquanto a sessão estiver aberta, o período não fecha e o IVA não se apura.

**Guardar** → «Modo de integração guardado. Vale para as sessões POS abertas a partir de agora.» Cada sessão POS fica com o
modo em vigor quando abriu. Notas de crédito, liquidações e recebimentos lançam sempre no acto. O que acontece ao fechar
a sessão está em [Como fechar a sessão POS](04-vendas-e-pos.md#como-fechar-a-sessão-pos).

<!-- captura: 05-contabilidade/integracao-pos.png | /contabilidade/configuracoes/integracao-pos -->
![Integração das vendas POS](img/05-contabilidade/integracao-pos.png)

### Como configurar a conta de vendas de cada família de produtos

A receita (sem IVA) de cada linha credita a conta de vendas da **família** (categoria) do produto; uma família sem conta,
e as linhas sem produto, creditam **711 Mercadorias**. Vale para a factura, a venda POS e, em estorno, a nota de crédito.
Permissão de configuração financeira. **Configurações** › **Contas de vendas por família** › **Configurar contas de vendas
por família** › por família, a conta (contas de movimento activas do grupo **71** — ex.: 712 Produtos acabados; **Omissão —
711 Mercadorias** retira a conta) › **Guardar** na linha → «‹Família›: conta de vendas guardada.». Uma conta fora do grupo
71 é recusada. Vale para os documentos seguintes; os já emitidos não mudam.

<!-- captura: 05-contabilidade/configuracoes.png | /contabilidade/configuracoes -->
![Configurações de Contabilidade](img/05-contabilidade/configuracoes.png)

### Efeitos de outros módulos na contabilidade

Criados automaticamente, já **Lançados**, com a data do documento:

| Acção noutro módulo | Lançamento gerado |
|---|---|
| Emitir factura · nota de crédito | Vendas: débito 411; crédito da conta de vendas da família de cada linha (711 sem conta) e 44331 · o inverso, na parte creditada. |
| Emitir nota de débito | Vendas: débito 411; crédito da conta da natureza (711, 781, 769 ou a escolhida) e 44331. |
| Vender no POS ([Vendas e POS](04-vendas-e-pos.md)) | Vendas, pelo documento (Factura-Recibo ou Factura): débito da conta do meio (111 dinheiro, 411 crédito, a configurada ou 121); crédito da conta de vendas da família de cada linha (711 sem conta) e 44331. Com a integração **Por sessão POS**, um lançamento por sessão e período, ao fechar a sessão. |
| Anular uma venda POS | Nota de crédito (inverso da venda) e devolução: débito 411; crédito das contas dos meios originais. |
| Conta a pagar ou recepção de compra | Compras: débito da conta de gasto/existências (e 4432x, só com o documento do fornecedor completo); crédito 421. A recepção não lança IVA dedutível. |
| Pagar conta a pagar · receber factura ([capítulo 6](06-faturacao-caixa-tesouraria.md#como-registar-o-pagamento-de-uma-fatura)) | Caixa ou Banco: débito 421 / crédito 111 ou conta do banco · débito 111 ou conta do banco / crédito 411. |
| Processar e pagar a folha ([Recursos Humanos](07-recursos-humanos.md)) | Salários; o pagamento, na data indicada, credita 111 (numerário) ou a conta bancária. |
| Regularizar o inventário | Operações, último dia do mês: débito 223 / crédito 211 (compras do período) · débito 6112 / crédito 223 (custo das vendas). |
| Encerrar · abrir · aplicar resultado · apurar IVA | EN, Período 13 (6/7 → 81/82 → 83; 851/4411; → 88) · AB, 1 de Janeiro (classes 1–5 e 8) · Operações, data da deliberação (88 → 59) · Operações, último dia do mês. |

Com o período fechado, a operação é recusada com «O período … está fechado e não aceita lançamentos. …» (no POS: «O
período contabilístico … está fechado — não é possível vender nele. …»).

## Estados

- **Lançamento:** **Rascunho** (sem efeito; impede fecho e apuramento; editável) → **Lançado** (**Confirmar**) ou
  **Anulado** (**Anular**, com motivo; final, fora da lista por omissão) — Administrador, Financeiro, Gestor · **Lançado**
  (imutável; os automáticos nascem aqui) → **Estornado** (**Estornar**: Administrador, Financeiro; final, ambos visíveis).
- **Período:** **Aberto** → **Fechado** (**Fechar período**, sem impedimentos: Administrador, Financeiro) → **Aberto**
  (**Reabrir**, com motivo: Administrador; nunca com IVA Declarado à AT).
- **Exercício** (só Administrador): **Aberto** → **Encerrado (Provisório)** → **Aberto** (**Reabrir exercício**) ou
  **Encerrado** (definitivo, final).
- **Apuramento de IVA:** *(Não apurado)* → **Apurado** (**Apurar**: Administrador, Financeiro, Gestor) → **Estornado**
  (mesmos perfis; final, permite nova versão) ou **Declarado à AT** (Administrador, Financeiro; final, tranca a
  reabertura).
- **Período de reconciliação** (Administrador, Financeiro, Gestor): **Aberto** (motor por correr) → **Em reconciliação** →
  **Reconciliado** (final, mapa gravado); **Aberto** e **Em reconciliação** → **Cancelado** (final).
- **Movimento na reconciliação:** **Pendente** · **Em Trânsito** (dentro da tolerância de dias) · **Banco sem
  contabilização** · **Contabilidade sem banco** (fora da tolerância) · **Diferença de valor** · **Divergência** ·
  **Reconciliado** / **Reconciliado manualmente** (volta a Pendente se revertido) · **Ignorado** (volta com **Reactivar**).

## Erros frequentes

| Mensagem mostrada | Porquê | O que fazer |
|---|---|---|
| O período 2026-03 está fechado e não aceita lançamentos. Para lançar nele, reabra-o em Contabilidade › Exercícios (período 2026-03 → Reabrir), indicando o motivo. | A data do lançamento, estorno ou documento cai num período fechado. | Data num período aberto, ou reabertura pelo Administrador. |
| Débitos (…) devem ser iguais a créditos (…) / Débitos (…) ≠ Créditos (…) | Desequilíbrio (depois de arredondar cada partida a duas casas). | Corrija até «Lançamento equilibrado». |
| Mínimo de 2 partidas por lançamento | Só uma partida. | Adicione uma do lado oposto. |
| O período … já tem o IVA apurado ou declarado: não aceita documentos nem movimentos nas contas de IVA. … | Lançamento, estorno ou documento fiscal (mesmo só a 0 %) num período apurado ou declarado. | Data de um período por apurar, ou estorne o apuramento. |
| Conta "…" não aceita lançamentos directos / Conta "…" já existe | Conta de agregação / código repetido. | Conta de movimento / outro código. |
| Esta conta já tem N movimento(s): … não pode(m) ser alterado(s). Crie uma conta nova e desactive esta. | Mudar código, classe, tipo, natureza, nível ou mãe de conta com lançamentos. | Só nome/descrição, ou conta nova. |
| Conta tem lançamentos — não pode ser desativada | A conta tem histórico. | Deixe de lançar nela. |
| Transição inválida: LANCADO → LANCADO … / O lançamento já foi estornado ou mudou de estado entretanto. / Período 2026-03 já está fechado / O apuramento já não está apurado (foi estornado ou declarado entretanto). | Outra pessoa fez a mesma operação ao mesmo tempo; só uma fica. | Actualize a página e veja o estado actual. |
| O apuramento do IVA do período … já foi declarado à AT (referência: …). A correcção deve ser feita por regularização no período seguinte … | Reabrir período com IVA declarado. | Regularização (44341/44342) num período aberto. |
| Não é possível reabrir um período de um exercício encerrado | Exercício encerrado em definitivo. | Corrija no exercício seguinte. |
| O exercício está encerrado provisoriamente. Reabra primeiro o exercício para reabrir um período. | Mês de exercício em encerramento provisório. | Reabra o exercício (Administrador) e depois o mês. |
| Motivo deve ter pelo menos 10 caracteres | Motivo de reabertura curto. | Escreva um motivo mais completo. |
| O período … já tem um apuramento activo (versão N). Para corrigir, estorne-o e execute de novo. | Já há apuramento Apurado ou Declarado. | Estorne (se não declarado) e apure de novo. |
| O período … tem N lançamento(s) em rascunho. Confirme ou elimine antes de apurar. | Rascunhos no mês. | Confirme-os ou anule-os. |
| O período … tem N documento(s) fiscal(is) sem lançamento: … Contacte o suporte do GestPro com estes números. | Documentos sem lançamento; um lançamento manual não os liga nem levanta a recusa. | Contacte o suporte com os números. |
| Pro rata não suportado — apuramento recusado («Este período tem operações isentas (a 0 %), à taxa reduzida de 5 % ou fora do campo do imposto. … consulte o seu contabilista para apurar este período fora do produto.») | Desde Janeiro de 2026, documentos do mês com linhas a taxa diferente de 16 %, incluindo 0 %. | Apure com o contabilista, fora do produto; regularizações ou nova tentativa não levantam a recusa. |
| Formato de extracto não suportado: … Use CSV ou XLSX. / O extracto excede o tamanho máximo de 5 MB. | Extensão errada, ou ficheiro grande. | Exporte em CSV/XLSX; divida por períodos mais curtos. |
| Há N contas bancárias activas na mesma conta contabilística … | Contas bancárias a partilhar a conta PGC. | Ligue cada uma à sua subconta PGC. |
| A conta bancária indicada está inactiva e não pode ser utilizada. | Conta desactivada entretanto. | Outra conta, ou reactive-a. |
| Já existe um período de reconciliação em aberto para esta conta. / O período sobrepõe-se a outro já reconciliado nesta conta. | Um só período aberto por conta; datas a tocar um período fechado. | Feche ou cancele o em curso; comece no dia seguinte ao último reconciliado. |
| A reconciliação tem uma diferença residual de … MT: justifique-a para fechar o período. | Diferença por explicar. | Resolva excepções/sugestões ou justifique. |
| Não se reconciliam entradas com saídas. | Movimentos de naturezas diferentes. | Só entradas, ou só saídas, dos dois lados. |
| Um dos movimentos já tem correspondência: rejeite-a primeiro. | Movimento reservado por uma sugestão. | Rejeite a sugestão e tente de novo. |
| A correspondência pertence a um período já reconciliado. | Reverter num período fechado. | Registe o ajuste no período seguinte. |

## Perguntas frequentes

**Posso lançar em Janeiro de 2027 antes de o exercício 2027 abrir?** Sim: o exercício é criado no primeiro lançamento com
essa data.
