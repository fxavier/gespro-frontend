# 6. Faturação, Caixa e Tesouraria

> **Para quem:** Administrador, Gestor, Financeiro (tudo); Operador (caixa); Leitura (consulta) · **Onde:** menu › Finanças & Contabilidade › Faturação, Séries de documento, Caixa, Tesouraria, Compromissos

## Objectivo do módulo

Este capítulo junta os ecrãs do grupo **Finanças & Contabilidade** onde se lida com dinheiro a entrar e a sair:

- **Faturação** emite os documentos fiscais (faturas, notas de crédito) e os comerciais que os antecedem (cotações e proformas), cada um com a sua numeração oficial, e regista os **pagamentos** dos clientes.
- **Caixa** controla o dinheiro físico de um turno: fundo inicial, vendas do POS e recebimentos em numerário, sangrias e reforços, e contagem das notas e moedas no fecho.
- **Tesouraria** projecta o saldo da empresa para as próximas semanas ou meses, a partir das faturas por cobrar, das contas por pagar, dos salários processados e dos compromissos.
- **Compromissos** regista as obrigações e os direitos que não nascem de nenhum documento do sistema (rendas, prestações, financiamentos).

O objectivo é responder, a qualquer momento, a três perguntas: **o que facturámos e o que já recebemos? o dinheiro da gaveta está certo? vamos ter dinheiro para pagar o que aí vem?**

| | |
|---|---|
| **Que problema resolve** | Numeração de facturas com saltos, propostas perdidas, cobranças esquecidas, diferenças de caixa sem explicação, falta de dinheiro descoberta no dia do pagamento. |
| **Quem usa** | Financeiro (faturação, cobranças, tesouraria); Operador (caixa); Gestor (propostas a clientes). |
| **O que entra** | Clientes e linhas a facturar (com o motivo de isenção nas linhas a 0 %), pagamentos recebidos, o fundo, as sangrias, os reforços e a contagem da caixa, compromissos futuros. |
| **O que sai** | Documentos fiscais numerados e o seu PDF (as faturas com hash de integridade), faturas pagas/vencidas, sessões de caixa fechadas com diferença, projecção de saldo com a primeira data de ruptura. |
| **Liga-se a** | [Vendas & POS](04-vendas-e-pos.md) (vendas e notas), [Contabilidade](05-contabilidade.md) (cada documento e pagamento lança), [Fornecedores](02-fornecedores-e-servicos.md) e [Recursos Humanos](07-recursos-humanos.md) (saídas previstas). |

A emissão de faturas a partir de uma venda, e as notas de crédito e de débito do lado comercial, estão em [Vendas e POS](04-vendas-e-pos.md) e não se repetem aqui.

### Caixa e tesouraria: não são a mesma coisa

É a distinção mais importante deste capítulo. Confundir as duas dá números que parecem certos e estão errados.

| | **Caixa** | **Tesouraria** |
|---|---|---|
| O que mede | O dinheiro físico (notas e moedas) de **uma sessão de caixa** | Todo o dinheiro disponível da empresa: **caixa + saldo contabilístico das contas bancárias activas** |
| Pergunta a que responde | «Quanto dinheiro devia estar nesta gaveta agora?» | «Vamos ter dinheiro suficiente nas próximas semanas?» |
| Inclui o que os clientes nos devem? | Não | Não no saldo de hoje. As faturas por cobrar entram na **projecção**, na data em que se espera recebê-las |
| Saldo bancário | Não conta | Conta, lido da contabilidade (não de um valor escrito à mão na conta bancária) |
| Onde se vê | **Caixa** (`/caixa`) | **Tesouraria** (`/tesouraria`) |

## Exemplo prático — da proposta ao dinheiro no banco

**Situação:** a Construções Machava pede preço para uma obra. O Carlos (Financeiro) trata da proposta, da factura e da cobrança; a Ana (Operador) fecha a caixa ao fim do dia; no meio do mês o Carlos olha para as próximas semanas.

**1. Proposta → proforma → factura** → [Cotação](#como-criar-e-enviar-uma-cotação) · [Proforma](#como-criar-uma-proforma-e-convertê-la-em-fatura)

| Passo | Resultado |
|---|---|
| Cotação: 100 × CIM-50 a 650,00 + 200 × VAR-12 a 480,00, **Enviar** | `COT/…` **Enviada** · Subtotal 161 000,00 · IVA 25 760,00 · **Total 186 760,00** |
| O cliente aceita: **Aceitar** → **Converter em proforma** | `COT/…` **Convertida** · `PRO/…` em Rascunho |
| O financeiro do cliente aprova: **Enviar** → **Aceitar** → **Converter em factura** | `FAT/…` **Emitida**, vence a 30 dias · lançamento D 411 186 760,00 / C 711 161 000,00 e 44331 25 760,00 |

Cotação e proforma **não são documentos fiscais** e não lançam nada; só a factura.

**2. Cobrar** → [Como registar o pagamento de uma fatura](#como-registar-o-pagamento-de-uma-fatura)

| Data | Recebimento | Forma | Estado da factura | Lançamento |
|---|---:|---|---|---|
| dia 20 | 100 000,00 | Transferência bancária → BCI | **Parcialmente Paga** (pendente 86 760,00) | D conta do BCI / C 411 |
| dia 31 do mês seguinte | — | (passou o vencimento) | **Marcar como vencida** → **Vencida** | — |
| dia 35 | 86 760,00 | Transferência bancária → BCI | **Paga** | D conta do BCI / C 411 |

**3. Reforçar e fechar a caixa da Ana** → [Sangria ou reforço](#como-registar-uma-sangria-ou-um-reforço) · [Fecho](#como-fechar-o-caixa)

A meio da tarde a Ana fica sem trocos e o gerente traz 2 500,00 MT do cofre: **Registar reforço**, Motivo «Trocos do cofre».

| Movimento da sessão `CXS/…` | Valor |
|---|---:|
| Abertura (fundo inicial) | 5 000,00 |
| Vendas POS em dinheiro | 11 716,00 |
| Reforço — trocos do cofre | 2 500,00 |
| **Saldo esperado** | **19 216,00** |

A Ana conta 19 × Nota MT 1000, 2 × Nota MT 100 e 1 × Moeda MT 10, 1 × Moeda MT 5, 1 × Moeda MT 1 = **19 216,00**. O **Resumo do Fecho** mostra **Saldo Esperado** 19 216,00 e **Diferença** 0,00 → **Confirmar Fecho**. As vendas por M-Pesa ou a crédito não entram nesta conta: não passaram pela gaveta.

**4. Olhar para as próximas semanas** → [Compromisso](#como-registar-um-compromisso) · [Projecção](#como-ler-a-projecção)

O Carlos regista dois **Compromissos** mensais — «Renda do armazém» (Saída, 35 000,00, dia 5) e «Prestação leasing carrinha» (Saída, 22 500,00, dia 20) — e abre a **Tesouraria** com Horizonte 90 dias, **Semanal**, cenário **Base**. Vê a entrada de 186 760,00 (ou do que ainda estiver pendente) na semana do vencimento, as saídas mensais, os salários processados e as contas a pagar. Se aparecer **Primeira ruptura**, muda para **Pessimista** e envia o endereço da página à gerência.

**Resultado esperado:** documentos numerados sem saltos (`COT/2026/…`, `PRO/2026/…`, `FAT/2026/…`), a factura **Paga** com dois recebimentos, a sessão **Fechada** com diferença zero e uma projecção que mostra, semana a semana, se o dinheiro chega.

## Conceitos

| Termo | O que é |
|---|---|
| Série de documento | A sequência de numeração de um tipo de documento num ano (por exemplo, `FAT/2026`). Há uma série por tipo e por ano: faturas (`FAT`), notas de crédito (`NC`), notas de débito (`ND`), proformas (`PRO`), cotações (`COT`), sessões de caixa (`CXS`), entre outras. |
| Numeração sem lacunas | Cada documento recebe o número seguinte da série no momento em que é gravado, no formato `PREFIXO/ANO/000001`, sempre da série do **ano da data de emissão** (hora de Maputo): uma fatura datada de 2027 precisa que a série `FAT/2027` exista. Se a gravação falhar, o número não é gasto. |
| Ordem das datas na série | Nas séries de fatura, fatura-recibo, nota de crédito e nota de débito, a **Data de Emissão** não pode ser anterior (dia de Maputo) à do último documento da mesma série: o documento seguinte é sempre do mesmo dia ou de um dia posterior. Uma data anterior é recusada antes de gastar o número. As vendas no POS ficam sempre com a data e hora do servidor no momento da venda. |
| Fatura | Documento fiscal. Depois de emitida não se edita nem se apaga: corrige-se com uma nota de crédito. |
| Motivo de isenção | Texto legal obrigatório em cada linha de um documento fiscal com IVA a 0 % (por exemplo, «Isento nos termos do artigo 9.º do Código do IVA»). Sai no PDF junto da linha («Motivo de isenção: …»). |
| Hash de integridade | Código calculado na emissão de cada Factura e Factura-Recibo, encadeado com o do documento anterior da mesma série. Aparece no detalhe e no PDF; qualquer alteração posterior deixaria de bater com ele. |
| Cotação / Proforma | Proposta enviada ao cliente / documento preliminar com os valores da futura fatura. Nenhuma é documento fiscal. |
| Sessão de caixa | Um turno de caixa, de um utilizador, entre a abertura e o fecho. Tem número próprio (`CXS/…`). Cada utilizador só pode ter uma aberta de cada vez; várias pessoas podem ter cada uma a sua. |
| Movimento de caixa | Cada entrada ou saída de dinheiro na sessão: Abertura, Venda, Recebimento, Sangria, Reforço, Devolução, Pagamento, Fecho, Ajuste. **Pagamento** é uma saída: um pagamento a fornecedor, ou da folha salarial, feito em numerário a partir da sessão. |
| Diferença | No fecho: o dinheiro contado menos o dinheiro que devia estar. Positiva é excedente; negativa é falta. |
| Cenário | Hipótese sobre quando os clientes pagam: **Optimista**, **Base** ou **Pessimista**. As saídas nunca mudam de cenário para cenário. |
| Compromisso | Obrigação (saída) ou direito (entrada) com data, ainda não pago nem recebido, que não nasce de um documento do sistema. |

## Ecrãs

| Ecrã | Endereço | Para quê | Perfis (acção) |
|---|---|---|---|
| Faturação (Dashboard) | `/faturacao/dashboard` | Total faturado, recebido, pendente e vencidas; últimas faturas; atalhos **Cotações**, **Proformas**, **Notas de Crédito**, **Nova Fatura** e **Ver todas as faturas** | Consulta |
| Faturas | `/faturacao` | **Total Faturado**, **Recebido**, **Pendente**, **Faturas Vencidas**; filtro por **Estado**, pesquisa por número; menu **⋯** com **Ver detalhe** e **Descarregar PDF** | Consulta |
| Nova Fatura | `/faturacao/nova` | Emitir uma fatura | Adm., Gestor, Fin. |
| Detalhe da fatura | `/faturacao/<id>` | Separadores **Linhas** e **Detalhes** (observações, **Hash de integridade**); **Registar pagamento**, **Marcar como vencida**, **Descarregar PDF** | Consulta; acções Adm., Gestor, Fin. |
| Registar pagamento | `/faturacao/<id>/pagamento` | Recebimento total ou parcial | Adm., Gestor, Fin. |
| Cotações | `/faturacao/cotacoes` | Lista e **Nova Cotação** | Adm., Gestor, Fin. |
| Proformas | `/faturacao/proforma` | Lista e **Nova Proforma** | Adm., Gestor, Fin. |
| Notas de Crédito | `/faturacao/nota-credito` | Lista e **Nova Nota de Crédito**; no detalhe, **Liquidar** e **Cancelar** | Adm., Gestor, Fin. |
| Séries de documento | `/faturacao/series` | Séries de faturação; **Nova série**, **Criar séries de ‹ano seguinte›** | Consulta; configurar Adm., Fin. |
| Caixa (Gestão de Caixa) | `/caixa` | **Estado Actual do Caixa** (o seu), **Sessões Abertas**/**Sessões Fechadas**, lista de sessões (**Número**, **Abertura**, **Fecho**, **Fundo Inicial**, **Entradas**, **Diferença**, **Estado**), **Abrir Caixa** | Adm., Gestor, Fin., Operador |
| Abrir Caixa | `/caixa/abertura` | Abrir uma sessão com o fundo inicial | Adm., Gestor, Fin., Operador |
| Fechar caixa | `/caixa/fechamento` | Contar o dinheiro e fechar a sua sessão aberta | Adm., Gestor, Fin., Operador |
| Detalhe da sessão | `/caixa/<id>` | Resumo e **Movimentos**; **Registar reforço**, **Registar sangria**, **Cancelar sessão**, **Fechar caixa** | ver [Como consultar uma sessão de caixa](#como-consultar-uma-sessão-de-caixa) |
| Reforço / Sangria / Cancelar | `/caixa/<id>/reforco` · `/caixa/<id>/sangria` · `/caixa/<id>/cancelar` | Juntar ou retirar dinheiro; cancelar sessão aberta por engano | Reforço e sangria: Adm., Gestor, Fin., Operador; cancelar: Adm., Gestor, Fin. |
| Tesouraria | `/tesouraria` | **Projecção de Tesouraria** | Consulta |
| Compromissos | `/tesouraria/compromissos` | Lista e **Novo Compromisso** | Consulta; escrita Adm., Gestor, Fin. |

## Faturação
<!-- captura: 06-faturacao-caixa-tesouraria/faturacao-dashboard.png | /faturacao/dashboard -->
![Dashboard de Faturação](img/06-faturacao-caixa-tesouraria/faturacao-dashboard.png)

O caminho normal de um negócio é **Cotação → Proforma → Fatura**, mas nenhum passo é obrigatório: pode emitir uma fatura directamente.

### Séries de documento e numeração

Não precisa de criar séries para começar: ao registar a empresa, o sistema cria uma série por tipo de documento para o ano corrente (e, se o registo for em Dezembro, também para o ano seguinte). Para um ano novo, as séries são criadas quando se **abre o exercício contabilístico** desse ano em **Contabilidade › Exercícios** (ou automaticamente, na data configurada em **Configurações**) — veja [Contabilidade](05-contabilidade.md); a mensagem de confirmação diz quantas foram criadas.

A série **não se escolhe** nos formulários: cada documento é numerado na série **activa** do seu tipo no ano da **Data de Emissão** (hora de Maputo), e é essa a série que fica gravada no documento.

#### Gerir as séries de faturação
<!-- captura: 06-faturacao-caixa-tesouraria/series.png | /faturacao/series -->
**Séries de documento** mostra as séries dos sete documentos de faturação — Factura, Nota de Crédito, Nota de Débito, Factura Pró-forma, Cotação, Recibo e Factura-Recibo (`FR`, a das vendas POS pagas) — com o **próximo número**, o estado (**Activa**/**Inactiva**) e quantos documentos já numerou. Por omissão mostra o ano corrente; filtre por tipo, ano ou estado. As séries dos outros documentos (vendas, compras, caixa, stock, transporte…) só se criam automaticamente e não aparecem aqui.

**Quem pode:** todos os que vêem a faturação consultam. Criar, editar, activar, desactivar e eliminar exige a permissão *Configurar séries de faturação* (por omissão, Administrador e Financeiro).

**Regras:**
- Só pode haver **uma série activa por tipo de documento e por ano**. Para mudar de prefixo, desactive primeiro a actual e depois crie (ou active) a nova.
- Uma série nova só pode ser do **ano corrente ou do seguinte**. O formato é sempre `PREFIXO/ANO/000001`.
- O **número inicial** serve para continuar a numeração de outro sistema (por exemplo, começar em 488).
- Enquanto a série não numerou nenhum documento, pode corrigir o prefixo e o número inicial, ou eliminá-la. Depois, só a pode activar ou desactivar.
- Desactivar a única série activa de um tipo no ano corrente trava a emissão desse documento até activar outra — o ecrã avisa antes de confirmar.

**Criar uma série:** **Nova série** → **Tipo**, **Ano**, **Prefixo** (até 10 letras, algarismos ou hífen) e **Número inicial**; a pré-visualização mostra o primeiro número → **Guardar**.

**Criar de uma vez as séries do ano seguinte:** antes de Janeiro, **Criar séries de ‹ano seguinte›** (por exemplo, **Criar séries de 2027**) → **Criar séries**. É criada uma série activa, a começar no n.º 1 e com o prefixo habitual (`FAT`, `NC`, …), para **cada tipo de documento** que ainda não tenha série nesse ano — incluindo os de vendas, compras, caixa e stock. Os que já têm ficam como estão, por isso pode repetir sem risco. A mensagem diz «N séries de 2027 criadas.» ou «Todos os tipos já tinham séries de 2027; nada foi criado.». O botão só aparece a quem pode configurar séries.

### Como emitir uma fatura
<!-- captura: 06-faturacao-caixa-tesouraria/fatura-nova.png | /faturacao/nova -->
![Formulário Nova Fatura](img/06-faturacao-caixa-tesouraria/fatura-nova.png)

**Antes de começar:** permissão de emitir faturas (Administrador, Gestor, Financeiro); o seu e-mail confirmado (ver [Erros frequentes](#erros-frequentes)); o cliente registado (ver [Vendas e POS](04-vendas-e-pos.md)).

1. **Faturação** › **Nova Fatura**.
2. Em **Cliente e datas**, escolha o **Cliente** (pesquisa por parte do nome ou do código), a **Data de Emissão** e a **Data de Vencimento** (não anterior à emissão).
3. Em **Linhas da Fatura**: **Descrição**, **Qtd**, **Preço Unit.**, **Desc.** (desconto em valor, nunca maior do que quantidade × preço) e **IVA %** (16% ou 0% (isento)). Numa linha a **0% (isento)** aparece o campo obrigatório **Motivo de isenção \*** — escreva a base legal; sem ele a fatura não é emitida. **Adicionar linha** para mais linhas. **Subtotal**, **IVA** e **Total** actualizam-se à medida que escreve; o valor de cada linha é arredondado a 2 casas (meio para cima), pelo mesmo cálculo do POS.
4. Opcional: **Observações** para o cliente. **Emitir Fatura**.

**Resultado:** «Fatura emitida com sucesso.» A fatura fica **Emitida**, com o número seguinte da série (por exemplo `FAT/2026/000105`), e não pode ser alterada.

> **Atenção:** uma fatura (ou nota de crédito) cuja **Data de Emissão** caia num mês com o **IVA já apurado ou declarado** é recusada antes de ser numerada — mesmo que só tenha linhas a 0 %, porque entra na base da declaração. Use uma data de um período por apurar, ou peça à contabilidade que estorne o apuramento.

**Efeitos noutros módulos**
- **Contabilidade:** lançamento automático no diário de vendas: débito Clientes c/c (411), crédito Vendas (711) e, se houver IVA, crédito IVA liquidado (44331). Veja [Contabilidade](05-contabilidade.md).
- **Tesouraria:** o valor por receber entra na projecção na data de vencimento.
- **Clientes:** a fatura fica no histórico de transacções do cliente (ver [Vendas e POS](04-vendas-e-pos.md#como-ver-e-exportar-o-histórico-de-um-cliente)).
- **Apuramento do IVA:** a partir de Janeiro de 2026, um mês com linhas de fatura a 0 % é recusado no apuramento do IVA, por depender do pro rata (ver [Como apurar o IVA](05-contabilidade.md#como-apurar-o-iva-de-um-período)).

### Como consultar uma fatura e obter o PDF
<!-- captura: 06-faturacao-caixa-tesouraria/faturas-lista.png | /faturacao -->
![Lista de faturas](img/06-faturacao-caixa-tesouraria/faturas-lista.png)

Em **Faturação › Ver todas as faturas**, clique numa linha (ou **⋯ › Ver detalhe**). O detalhe mostra **Número**, **Cliente**, **Data de Emissão**, **Vencimento**, **Moeda**, **Total**, **Total Pago** e **Pendente**; o separador **Linhas** tem cada linha e **Subtotal**, **Desconto**, **Base IVA**, **IVA**, **Total**; o separador **Detalhes** tem as observações e o **Hash de integridade** (as faturas emitidas antes de o sistema o gravar não o têm, e o campo não aparece). Os valores aparecem na moeda da factura: uma factura antiga em USD ou EUR mostra «US$» ou «€», nunca «MT».

<!-- captura: 06-faturacao-caixa-tesouraria/fatura-detalhe.png | /faturacao >primeiro -->
![Detalhe de uma fatura](img/06-faturacao-caixa-tesouraria/fatura-detalhe.png)

**Descarregar PDF** (no detalhe ou no menu **⋯** da lista) gera o PDF fiscal a partir do documento emitido: emitente e adquirente com NUIT, linhas (com o motivo de isenção nas linhas a 0 %), resumo de IVA por taxa, totais e o hash de integridade, quando existe.

### Como registar o pagamento de uma fatura

**Antes de começar:** permissão de registar pagamento de factura (Administrador, Gestor, Financeiro); em **Numerário**, permissão de operar o caixa e **o seu caixa aberto** (o dinheiro entra na sua sessão); nas outras formas, permissão de movimentar contas bancárias e uma conta bancária activa do tipo certo (Administrador, Gestor e Financeiro têm as duas); o período contabilístico da data do pagamento aberto.

1. Abra a fatura (**Emitida**, **Parcialmente Paga** ou **Vencida**) › **Registar pagamento**.
2. Confira o resumo («Total … · pago … · pendente …») e o **Valor**, que vem com o valor em aberto; para um pagamento parcial, escreva um valor menor.
3. **Data do pagamento** (não anterior à emissão).
4. **Forma de pagamento**: Transferência bancária, Cheque, M-Pesa, e-Mola ou Numerário. Fora do numerário, escolha a **Conta bancária** — transferência e cheque mostram contas correntes, de poupança ou a prazo; M-Pesa e e-Mola só carteiras móveis.
5. **Registar pagamento**.

**Resultado:** «Pagamento da factura ‹número› registado.» A fatura passa a **Paga** se o pendente chegar a zero, ou a **Parcialmente Paga**. Um valor acima do pendente é recusado.

**Efeitos noutros módulos**
- **Contabilidade:** lançamento «Recebimento da factura ‹número›», com a data do pagamento: débito **111 Caixa** (numerário, diário de Caixa) ou da conta contabilística da conta bancária (diário de Banco); crédito **411 Clientes c/c**.
- **Caixa:** em numerário, um movimento **Recebimento** na sua sessão, que conta para o saldo esperado no fecho.
- **Tesouraria:** o valor recebido sai das entradas previstas e passa a saldo.
- **Clientes:** cada recebimento é uma entrada nova no histórico do cliente.

> **Nota:** o pagamento regista-se no detalhe da fatura em **Faturação**; o ecrã de faturas de **Vendas & POS** só tem o PDF.

### Como marcar uma fatura como vencida

A partir do **dia seguinte** ao vencimento, uma fatura **Emitida** ou **Parcialmente Paga** mostra **Marcar como vencida** (permissão de gerir faturas: Administrador, Gestor, Financeiro). Clique e confirme em **Marcar como vencida** («O prazo de pagamento já passou. A factura passa ao estado Vencida e continua a aceitar pagamentos.»).

**Resultado:** «Factura ‹número› marcada como vencida». A fatura continua a aceitar pagamentos.
> **Atenção:** o sistema **não** marca as faturas como vencidas sozinho. Faça-o na rotina de cobranças (por exemplo, todas as segundas-feiras, filtrando a lista por **Emitida**).

### Como criar e enviar uma cotação
<!-- captura: 06-faturacao-caixa-tesouraria/cotacoes-lista.png | /faturacao/cotacoes -->
![Lista de cotações comerciais](img/06-faturacao-caixa-tesouraria/cotacoes-lista.png)

**Antes de começar:** permissão de criar cotações (Administrador, Gestor, Financeiro).

1. **Faturação** › **Cotações** › **Nova Cotação**.
2. **Cliente** (pesquisa por código, nome ou NUIT), **Data de Emissão** e **Data de Validade** (posterior à emissão). A numeração usa a série activa de cotações do ano da emissão.
3. **Linhas da Cotação**, como numa fatura.
4. Opcional: **Condições Comerciais** (prazo de entrega, forma de pagamento, garantias) e **Observações**. **Criar Cotação** — nasce em **Rascunho**.
5. Abra-a e clique **Enviar** quando a entregar ao cliente: fica **Enviada** («<número> enviada ao cliente.»).

Nas listas de **Cotações** e **Proformas**, o menu **⋯** mostra **Ver detalhe** e só as acções que o estado e o seu perfil permitem:

| Lista | Acção no menu ⋯ | Aparece quando o documento está |
|---|---|---|
| Cotações | **Converter em Proforma** | Aceite |
| Cotações | **Rejeitar** | Enviada |
| Cotações | **Cancelar** | Rascunho |
| Proformas | **Converter em Fatura** | Aceite |
| Proformas | **Cancelar** | Rascunho, Enviada ou Aceite |

**Enviar** e **Aceitar** fazem-se no detalhe do documento.

### Como registar a resposta do cliente a uma cotação

Na cotação **Enviada**: se o cliente aceitou, **Aceitar** (passa a **Aceite**); se recusou, **Rejeitar**, escreva o **Motivo** (por exemplo «preço acima do orçamento do cliente») e confirme — fica **Rejeitada** e deixa de poder ser convertida. Nada se apaga.

### Como converter uma cotação em proforma

Na cotação **Aceite**, **Converter em proforma** → confirme em **Converter em proforma**. Nasce uma proforma com as mesmas linhas e valores, em **Rascunho**, com a data de hoje e numerada na série activa de proformas do ano corrente; abre-se o seu detalhe. A cotação fica **Convertida** e não volta atrás. Se ainda não estiver aceite: «Só uma cotação aceite pelo cliente se converte em proforma. Envie-a e registe a aceitação primeiro.»

### Como criar uma proforma e convertê-la em fatura

1. **Faturação** › **Proformas** › **Nova Proforma** (ou converta uma cotação).
2. **Cliente** (código, nome ou NUIT), **Data de Emissão**, **Data de Validade** e **Linhas da Proforma** → **Criar Proforma** (série activa de proformas do ano da emissão).
3. **Enviar** quando a entregar; **Aceitar** quando o cliente aceitar; **Converter em factura** → confirme em **Converter em factura**.

**Resultado:** é emitida uma fatura com as mesmas linhas e valores, já **Emitida**, com a data de hoje (série activa de faturas do ano corrente) e **vencimento a 30 dias**. A proforma fica **Convertida**; a mensagem é «<proforma> convertido — <número da fatura>.» e abre-se o detalhe da fatura. A fatura convertida lança e entra na tesouraria como qualquer outra (débito 411, crédito 711 e 44331).

Cotações e proformas não pedem motivo de isenção: na fatura convertida, as linhas a 0 % levam o texto legal fixo «Isento de IVA nos termos do Código do IVA.» (ou, se a empresa estiver no regime de isenção, «Isento de IVA — sujeito passivo enquadrado no regime de isenção (Código do IVA).»).

### Como emitir uma nota de crédito

1. **Faturação** › **Notas de Crédito** › **Nova Nota de Crédito**.
2. **Factura a creditar** (pesquisa pelo número; só aparecem faturas com valor por creditar, «… · saldo …»), **Data de Emissão** e **Motivo** (série activa de notas de crédito do ano da emissão).
3. **Linhas da Nota de Crédito**: itens e valores a creditar; uma linha a 0 % pede o **Motivo de isenção**, como na fatura. **Emitir Nota de Crédito**.

**Resultado:** «Nota de crédito emitida com sucesso.» Fica **Emitida**, com número da série `NC`, e é criado automaticamente o lançamento contabilístico. Não se emite nota de crédito sobre uma fatura cancelada, nem com data num mês de IVA apurado ou declarado (ver a caixa **Atenção** em [Como emitir uma fatura](#como-emitir-uma-fatura)). Se a fatura vem de uma venda com comissão, a comissão do vendedor é [acertada](04-vendas-e-pos.md#o-que-acontece-à-comissão-quando-a-venda-muda) na proporção creditada.

### Como liquidar uma nota de crédito

**Antes de começar:** permissão *Liquidar nota de crédito* (Administrador, Gestor, Financeiro). A nota tem de estar **Emitida**; a liquidação é sempre pelo total da nota.

1. Em **Notas de Crédito**, abra a nota (**⋯ › Ver detalhe**) › **Liquidar**.
2. **Forma**:
   - **Compensação na factura** (seguida do número da factura original) — abate o valor ao que o cliente ainda deve nessa fatura. Só aparece se a fatura estiver por pagar (Emitida, Parcialmente paga ou Vencida) e o saldo em aberto (mostrado) for pelo menos o total da nota.
   - **Devolução ao cliente** — o dinheiro sai para o cliente. Escolha a **Forma de pagamento** e, se não for numerário, a **Conta bancária**; em numerário é preciso o caixa aberto. Só aparece a quem pode operar o caixa (numerário) ou registar movimentos bancários (restantes formas).
3. **Data da liquidação** (não anterior à emissão da nota) › **Liquidar ‹valor da nota›**.

**Resultado:** «‹número› liquidada.» A nota fica **Liquidada**, com a forma e a data no detalhe.
- **Compensação:** o valor pago da fatura original sobe o total da nota (fica Paga ou Parcialmente paga). Não há lançamento novo: a nota já abateu o crédito ao cliente quando foi emitida.
- **Devolução:** lançamento 411 a débito contra a conta do meio (Caixa ou a conta bancária) a crédito; em numerário, também a saída na sessão de caixa.

### Como cancelar uma nota de crédito, uma proforma ou uma cotação

**Antes de começar:** permissão *Cancelar nota de crédito*, *Cancelar factura proforma* ou *Gerir cotações*, conforme o documento (Administrador, Gestor e Financeiro têm as três).

Abra o documento (ou o menu ⋯ da lista) › **Cancelar** › **Motivo** (obrigatório, pelo menos 3 caracteres) › confirme. Fica **Cancelado**, com o motivo no detalhe; as observações não mudam.

| Documento | Quando se cancela | Notas |
|---|---|---|
| Nota de crédito | Só **Emitida** | O lançamento é **estornado** com a data de hoje e o detalhe liga ao estorno; a comissão que a nota tinha abatido é reposta. Recusado se o mês da emissão já tiver o **IVA apurado ou declarado** ou o período estiver fechado — corrija então com uma **nota de débito** |
| Proforma | Rascunho, Enviada ou Aceite | — |
| Cotação | Só **Rascunho** | Uma cotação já enviada não se cancela: use **Rejeitar** |

## Caixa
<!-- captura: 06-faturacao-caixa-tesouraria/caixa-sessoes.png | /caixa -->
![Gestão de Caixa](img/06-faturacao-caixa-tesouraria/caixa-sessoes.png)

### Como abrir o caixa
<!-- captura: 06-faturacao-caixa-tesouraria/caixa-abertura.png | /caixa/abertura -->
![Abertura de Caixa](img/06-faturacao-caixa-tesouraria/caixa-abertura.png)

**Antes de começar:** permissão de abrir caixa (Administrador, Gestor, Financeiro, Operador) e nenhuma sessão já aberta em seu nome.

1. **Caixa** › **Abrir Caixa**.
2. **Preparação**: confirme os quatro pontos da **Lista de Verificação** (contou o dinheiro, verificou notas e moedas, confirmou o total, identifica-se como responsável do turno) › **Prosseguir**.
3. **Dados**: **Fundo Inicial (MZN)** — o dinheiro físico na gaveta — e, opcional, **Observações**.
4. Confira o **Resumo da Abertura** › **Confirmar Abertura**.

**Resultado:** «Caixa aberto com sucesso!». Sessão **Aberta** com o número seguinte da série `CXS`; o primeiro movimento é a **Abertura**, com o valor do fundo.

### Relação com o POS

O POS trabalha sempre sobre o caixa aberto do utilizador (ver [Vendas e POS](04-vendas-e-pos.md)):

- Abrir o **POS** sem caixa aberto leva-o a **Abertura de Caixa** e, depois de abrir, de volta ao POS.
- Cada venda finalizada regista na sessão um movimento **Venda** só pela parte paga em **dinheiro**. Cartão, M-Pesa, e-Mola, transferência e crédito não passam pela gaveta (entram na contabilidade pelo documento da venda) e por isso não criam diferença no fecho.
- **Anular venda** devolve a parte em dinheiro pela sessão de caixa aberta **de quem anula** (não pela sessão da venda, que no dia seguinte já pode estar fechada).
- Uma devolução com reembolso feita com o caixa aberto regista um movimento **Devolução** (saída).
- Fechar ou cancelar a sessão de caixa fecha também as sessões do POS abertas sobre ela; com vendas pendentes no POS, é recusado até as concluir ou anular.

### Como consultar uma sessão de caixa
<!-- captura: 06-faturacao-caixa-tesouraria/caixa-sessao-detalhe.png | /caixa >primeiro -->
![Detalhe de sessão de caixa](img/06-faturacao-caixa-tesouraria/caixa-sessao-detalhe.png)

Em **Caixa**, clique numa sessão (ou **⋯ › Ver detalhe**). O resumo mostra **Fundo inicial**, **Entradas**, **Saídas**, **Saldo esperado** (**Saldo esperado ao fecho**, numa sessão fechada), **Contagem física** e **Diferença**; **Movimentos** lista, por ordem, **Data**, **Tipo**, **Descrição** e **Valor** (com sinal + ou −).

Numa sessão **aberta**, **Entradas**, **Saídas** e **Saldo esperado** são os do momento — serve como leitura do caixa a meio do turno. Na lista, a coluna **Entradas** de uma sessão aberta também já mostra o valor do momento; a **Diferença** só fica preenchida depois do fecho. O topo tem **Registar reforço**, **Registar sangria**, **Cancelar sessão** e **Fechar caixa**, cada um só para quem tem a permissão (o Operador vê os três primeiros; **Cancelar sessão** é só de Administrador, Gestor e Financeiro, e só enquanto a sessão não tiver movimentos além da abertura).

### Como fechar o caixa
<!-- captura: 06-faturacao-caixa-tesouraria/caixa-fecho.png | /caixa/fechamento -->
![Fecho de Caixa](img/06-faturacao-caixa-tesouraria/caixa-fecho.png)

**Antes de começar:** permissão de fechar caixa (Administrador, Gestor, Financeiro, Operador). Só fecha a **sua** sessão aberta. **Fechar caixa** (na lista ou no detalhe) abre o fecho da sessão em que clicou, se ainda estiver aberta; senão, ou se abrir **Fechar caixa** directamente, mostra a sua própria sessão aberta (ou «Sem Sessão Activa»). Uma sessão de outra pessoa chega a aparecer, mas a confirmação é recusada com «Esta sessão de caixa pertence a outro utilizador».

1. **Caixa** › **⋯ › Fechar caixa** na sua sessão (ou **Fechar caixa** no detalhe).
2. **Sessão**: confira a **Sessão a Fechar** (Número, Estado, Abertura, Fundo Inicial) › **Prosseguir para Contagem**.
3. **Contagem**: unidades de cada nota (**Nota MT 1000** a **Nota MT 20**) e moeda (**Moeda MT 10** a **Moeda MT 1**); o **Total Contado** soma-se sozinho › **Prosseguir**.
4. **Confirmação**: confira o **Resumo do Fecho** — **Fundo Inicial**, **Saldo Esperado** (fundo + entradas − saídas do turno), **Total Contado** e **Diferença** —, opcionalmente **Observações do Fecho** › **Confirmar Fecho**.

**Resultado:** «Caixa fechado com sucesso!». A sessão fica **Fechada** (não reabre); ficam gravados o total contado, os totais de entradas e saídas, a diferença e um movimento **Fecho**.

**Efeitos noutros módulos:**
- **POS:** as sessões do POS sobre este caixa fecham ao mesmo tempo. Com vendas pendentes, o fecho é recusado («Existem N vendas pendentes nas sessões POS deste caixa. Conclua-as ou anule-as antes de encerrar o caixa.») e nada muda.
- **Tesouraria:** enquanto aberta, a sessão conta para o saldo de abertura da projecção pelo saldo do momento.

### Como registar uma sangria ou um reforço

**Antes de começar:** sessão **Aberta**; permissão de sangria ou de reforço de caixa (Administrador, Gestor, Financeiro e Operador têm as duas — ver [Perfis de sistema](00-primeiros-passos.md#perfis-de-sistema)).

1. Abra a sessão › **Registar sangria** (retirar, por exemplo para o cofre) ou **Registar reforço** (juntar, por exemplo trocos).
2. **Valor (MZN) \*** (maior que zero) e **Motivo \*** (por exemplo «Depósito no cofre às 13h»).
3. **Registar sangria** / **Registar reforço**.

**Resultado:** «Sangria registada.» / «Reforço registado.» e volta ao detalhe. O movimento aparece como «Sangria: ‹motivo›» (nas **Saídas**) ou «Reforço: ‹motivo›» (nas **Entradas**), e o **Saldo esperado** do fecho já o inclui. Não lança nada na contabilidade.

### Como cancelar uma sessão de caixa

Serve para uma sessão aberta por engano, antes de qualquer venda ou movimento; com movimentos, o caminho é o fecho.

**Antes de começar:** só quem abriu a sessão a cancela, com a permissão de cancelar sessões (Administrador, Gestor, Financeiro — o Operador não a tem: a sessão dele, aberta por engano, fecha-se). A sessão tem de estar **Aberta** e sem movimentos além da **Abertura**.

1. Abra a sessão › **Cancelar sessão** › **Motivo \*** › **Cancelar sessão**.
2. Confirme em **Confirmar cancelamento** («A sessão fica CANCELADA e deixa de aceitar movimentos. Esta operação não se desfaz.»).

**Resultado:** «Sessão ‹número› cancelada.» Fica **Cancelada**, com o motivo nas observações, e pode abrir uma nova. As sessões do POS sobre ela são fechadas, como no fecho.

## Tesouraria
<!-- captura: 06-faturacao-caixa-tesouraria/tesouraria-projecao.png | /tesouraria -->
![Projecção de Tesouraria](img/06-faturacao-caixa-tesouraria/tesouraria-projecao.png)

A **Projecção de Tesouraria** responde a: com o que já está combinado, quanto dinheiro vamos ter em cada dia, semana ou mês? É calculada na hora e não fica gravada: cada vez que abre a página, é recalculada com os dados desse momento. O que entra é o que diz a caixa **Âmbito da projecção**:

| Entra | Como |
|---|---|
| Saldo de abertura | Dinheiro das sessões de caixa abertas (fundo inicial + entradas − saídas do turno, incluindo as vendas já feitas) + saldo contabilístico das contas bancárias activas, à data de hoje |
| Faturas por cobrar | Entradas: o valor por pagar das faturas **Emitidas**, **Parcialmente Pagas** e **Vencidas**, na data de vencimento (ajustada pelo cenário) |
| Contas a pagar em aberto | Saídas, na data de vencimento (ver [Fornecedores e serviços](02-fornecedores-e-servicos.md)) |
| Payrolls processados | Saídas, pelo custo total para a empresa (ver [Recursos Humanos](07-recursos-humanos.md)) |
| Compromissos activos | Entradas ou saídas, na data prevista e nas repetições (ver [Compromissos](#compromissos)) |

**Não entram** vendas futuras ainda não faturadas: a projecção é, de propósito, conservadora nas entradas — não é uma previsão de vendas. Valores já vencidos e por pagar ou receber entram no **primeiro período**, assinalados com «N em atraso».

As contas bancárias configuram-se em **Finanças & Contabilidade › Contas Bancárias** (ver [Contabilidade](05-contabilidade.md#como-criar-desactivar-ou-reactivar-uma-conta-bancária)); uma conta desactivada sai do saldo de abertura. O saldo vem sempre dos lançamentos contabilísticos; duas contas bancárias ligadas à mesma conta contabilística contam uma só vez.

### Como ler a projecção

1. Abra **Tesouraria** e escolha:
   - **Horizonte**: quantos dias projectar.
   - **Granularidade**: **Diária** (até 90 dias), **Semanal** (até 180) ou **Mensal** (até 365). Mudar para uma com limite menor reduz o horizonte automaticamente.
   - **Cenário**: **Optimista**, **Base** ou **Pessimista** (tabela abaixo).
2. Leia os indicadores: **Saldo de abertura** (o disponível hoje); **Menor saldo projectado** (a vermelho, com «saldo negativo no horizonte», se for negativo); **Primeira ruptura** (início do primeiro período — dia, semana ou mês — com saldo negativo, ou **Sem ruptura**); **Perfil de atraso de cobrança** (quantos dias, em média, os clientes pagaram depois do vencimento nas faturas pagas dos últimos 180 dias, com o desvio σ e a amostra).
3. Veja o gráfico **Saldo projectado** e a tabela (**Período**, **Entradas**, **Saídas**, **Saldo inicial**, **Saldo final**); os períodos com saldo final negativo têm um sinal de aviso.

Os filtros ficam no endereço da página: copie-o para um colega ver a mesma projecção.

| Cenário | Recebimentos de clientes | Pagamentos |
|---|---|---|
| **Optimista** | Na data de vencimento | Na data de vencimento |
| **Base** | Vencimento + atraso médio histórico | Na data de vencimento |
| **Pessimista** | Vencimento + atraso médio + um desvio; faturas vencidas há mais de 90 dias são excluídas | Na data de vencimento |

Avisos possíveis:
- **Não há origens de saldo configuradas**: nenhuma conta bancária activa nem sessão de caixa aberta. O saldo de abertura aparece como «—», porque zero seria falso.
- **Histórico de cobrança insuficiente**: menos de 20 faturas pagas nos últimos 180 dias. O cenário **Base** usa a hipótese optimista e o título da tabela diz «cenário Optimista».
- Sem atrasos registados, uma nota explica que Optimista e Base coincidem.

A **demonstração de fluxos de caixa (DFC)** — o que aconteceu ao dinheiro num período já decorrido — está em **Finanças & Contabilidade › Demonstração de Fluxos de Caixa** (ver [Contabilidade](05-contabilidade.md#ecrãs)).

## Compromissos
<!-- captura: 06-faturacao-caixa-tesouraria/compromissos-lista.png | /tesouraria/compromissos -->
![Compromissos de Tesouraria](img/06-faturacao-caixa-tesouraria/compromissos-lista.png)

**Compromissos de Tesouraria** lista rendas, prestações de empréstimos, financiamentos a receber, etc. Filtre por **Tipo** (Entrada, Saída), **Recorrência** (Única, Mensal, Trimestral, Anual) e **Estado** (Activo, Inactivo), ou pesquise pela descrição. Não registe aqui o que já existe no sistema (faturas, contas a pagar, salários): contaria duas vezes.

### Como registar um compromisso
<!-- captura: 06-faturacao-caixa-tesouraria/compromisso-novo.png | /tesouraria/compromissos/novo -->
![Novo Compromisso](img/06-faturacao-caixa-tesouraria/compromisso-novo.png)

**Antes de começar:** permissão de escrita de tesouraria (Administrador, Gestor, Financeiro).

1. Em **Compromissos** (ou **Tesouraria**), **Novo Compromisso**.
2. **Descrição** (ex.: «Renda do armazém»), **Tipo** (**Entrada** a receber / **Saída** a pagar), **Valor (MT)**, **Data prevista**, **Recorrência** (**Única**, **Mensal**, **Trimestral**, **Anual**), **Fim da recorrência** (só se não for Única; sem fim, repete-se até ao fim do horizonte) e **Observações** (opcional).
3. **Guardar**.

**Resultado:** «Compromisso criado.» Entra de imediato na projecção; as repetições calculam-se na hora, dentro do horizonte, e não ficam gravadas uma a uma.

**Alterar, desactivar ou eliminar:** clique no compromisso (ou no botão de editar), altere e **Guardar** («Compromisso actualizado.»); para o tirar da projecção sem o apagar, desligue **Activo — entra na projecção** (o compromisso passa a **Inactivo**: guardado, mas fora da projecção; volta a **Activo** pelo mesmo interruptor). Para eliminar, botão de eliminar na linha › **Eliminar compromisso?** — não afecta nenhum documento do sistema.

## Estados

### Fatura

| Estado | Significado | Pode passar a | Quem |
|---|---|---|---|
| Emitida | Documento fiscal emitido, por pagar | Paga, Parcialmente Paga (**Registar pagamento**) · Vencida (**Marcar como vencida**, a partir do dia seguinte ao vencimento) | Administrador, Gestor, Financeiro |
| Parcialmente Paga | Parte do valor recebida | Paga, Parcialmente Paga (novo pagamento) · Vencida | Administrador, Gestor, Financeiro |
| Vencida | Passou o vencimento e foi marcada como vencida | Paga, Parcialmente Paga (pagamento) | Administrador, Gestor, Financeiro |
| Paga | Totalmente recebida | — (final) | — |
| Cancelada | Anulada | — (final) | — |

### Nota de crédito

| Estado | Significado | Pode passar a | Quem |
|---|---|---|---|
| Emitida | Documento fiscal emitido | Liquidada, Cancelada | Financeiro, Gestor, Administrador (**Liquidar**, **Cancelar**) |
| Liquidada | O crédito foi usado ou devolvido | — (final) | — |
| Cancelada | Anulada, com motivo | — (final) | — |

### Cotação e proforma

Em ambas, as transições são feitas por Financeiro, Gestor e Administrador.

| Estado | Cotação: pode passar a | Proforma: pode passar a |
|---|---|---|
| Rascunho (criada, não enviada) | Enviada, Cancelada (**Enviar**, **Cancelar**) | Enviada, Cancelada (**Enviar**, **Cancelar**) |
| Enviada (entregue ao cliente) | Aceite, Rejeitada (**Aceitar**, **Rejeitar**; Expirada ainda sem botão) | Aceite, Cancelada (**Aceitar**, **Cancelar**; Expirada ainda sem botão) |
| Aceite (cliente aceitou) | Convertida (**Converter em proforma**) | Convertida, Cancelada (**Converter em factura**, **Cancelar**) |
| Rejeitada (cliente recusou, com motivo) | — (final) | — |
| Convertida (deu origem a proforma / fatura) | — (final) | — (final) |
| Expirada (passou a validade) | — (final) | — (final) |
| Cancelada (anulada, com motivo) | — (final) | — (final) |

### Sessão de caixa

| Estado | Significado | Pode passar a | Quem |
|---|---|---|---|
| Aberta | Turno em curso; recebe movimentos (incluindo sangrias e reforços) | Fechada (**Fechar caixa**) · Cancelada (**Cancelar sessão**, só sem movimentos além da abertura) | O próprio utilizador que a abriu, com a permissão correspondente |
| Fechada | Turno encerrado com contagem | — (final) | — |
| Cancelada | Anulada sem movimentos além da abertura, com motivo | — (final) | — |

## Erros frequentes

| Mensagem mostrada | Porquê | O que fazer |
|---|---|---|
| «Para emitir documentos fiscais é preciso confirmar o endereço de e-mail da conta…» | O seu e-mail ainda não foi confirmado. Faturas, notas de crédito e conversões de proforma em fatura ficam bloqueadas | Abra a ligação de confirmação que recebeu (o aviso no painel reenvia-a). Se confirmou há pouco, termine a sessão e entre de novo |
| «Série activa para tipo "…" no ano … não encontrada. Crie a série … primeiro.» | Não há série activa para o ano da data do documento | Abra o exercício desse ano em **Contabilidade › Exercícios** (ver [Contabilidade](05-contabilidade.md)); para o ano seguinte, use **Criar séries de ‹ano›**; para documentos de faturação, pode criar ou activar a série em **Séries de documento** |
| «Já existe uma série activa de … para …. Desactive-a primeiro.» | Segunda série activa do mesmo tipo e ano | Desactive a actual em **Séries de documento** e repita |
| «Já existe uma série com este prefixo para o mesmo tipo e ano.» | Já há uma série (activa ou não) com o mesmo tipo, ano e prefixo | Escolha outro prefixo, ou active a existente |
| «Esta série já numerou documentos: não pode ser alterada nem eliminada.» (ou sem **Editar** nem **Eliminar**) | A série já numerou documentos | Só a pode activar ou desactivar; para mudar de prefixo, desactive-a e crie outra |
| «O período AAAA-MM já tem o IVA apurado ou declarado: não aceita documentos nem movimentos nas contas de IVA. Use uma data de um período por apurar, ou estorne o apuramento desse período.» | A **Data de Emissão** da fatura ou nota de crédito cai num mês com IVA apurado ou declarado (mesmo com linhas só a 0 %) | Use uma data num período por apurar, ou peça à contabilidade que estorne o apuramento (ver [Contabilidade](05-contabilidade.md)) |
| «Cliente não encontrado» | O cliente escolhido já não existe nesta empresa | Confirme-o em **Clientes** e escolha-o de novo |
| «A data de emissão (…) é anterior à do documento … (…), o último desta série. …» | A **Data de Emissão** é de um dia anterior ao do último documento da mesma série (fatura, nota de crédito ou nota de débito) | Emita com a data do último documento ou posterior; uma correcção de um dia passado faz-se com nota de crédito/débito datada de hoje |
| «Data de vencimento não pode ser anterior à data de emissão» | Datas trocadas na fatura | Corrija a **Data de Vencimento** |
| «Data de validade deve ser posterior à data de emissão» | Datas trocadas na cotação ou proforma | Corrija a **Data de Validade** |
| «Taxa de IVA inválida — use 0.16 (16%) ou 0 (isento)» | Taxa de IVA fora das permitidas | Escolha 16% ou 0% |
| «O desconto não pode exceder o valor da linha (quantidade × preço).» | O **Desc.** de uma linha é maior do que quantidade × preço | Corrija o desconto (é um valor, não uma percentagem) |
| «Indique o motivo de isenção (IVA a 0%).» (no campo) ou «A linha N tem IVA a 0%: indique o motivo de isenção ou de não sujeição.» | Uma linha a 0 % sem **Motivo de isenção** | Escreva a base legal no campo **Motivo de isenção** |
| «Não é possível emitir NC para factura cancelada» | A fatura original está cancelada | Confirme a fatura a creditar |
| «Factura original não encontrada» | A fatura escolhida já não existe nesta empresa | Escolha-a de novo |
| «Só uma cotação aceite pelo cliente se converte em proforma…» / «Só uma proforma aceite pelo cliente se converte em factura…» | O documento ainda não foi aceite | **Enviar** e depois **Aceitar** |
| «Já existe uma sessão de caixa aberta (CXS/…)» | Já tem um caixa aberto | Use a sessão aberta ou feche-a primeiro |
| «Sem Sessão Activa» / «É necessário ter uma sessão de caixa aberta para efectuar o fecho.» | Nenhuma sessão aberta em seu nome | **Abrir Caixa** |
| «Fundo inicial não pode ser negativo» | Fundo inicial negativo | Escreva zero ou um valor positivo |
| «Existem N vendas pendentes nas sessões POS deste caixa. Conclua-as ou anule-as antes de encerrar o caixa.» | Ao fechar ou cancelar, há vendas por concluir no POS | Conclua ou anule-as no POS e repita |
| «Esta sessão de caixa pertence a outro utilizador» | Tentou fechar ou cancelar a sessão de outra pessoa | Só quem abriu a sessão a fecha ou cancela |
| «Sessão não pode ser cancelada com movimentos registados. Use o fecho.» | A sessão já tem movimentos além da abertura | [Feche o caixa](#como-fechar-o-caixa) |
| «Valor deve ser positivo» | Valor do compromisso, da sangria ou do reforço zero ou negativo | Escreva um valor maior que zero |
| «Motivo obrigatório» | Sangria, reforço ou cancelamento de sessão sem motivo | Escreva o motivo |
| «Data de fim da recorrência não pode ser anterior à data prevista.» | Fim da recorrência antes da primeira data | Corrija o **Fim da recorrência** |
| «Compromisso único não admite data de fim de recorrência.» | Recorrência **Única** com data de fim | Apague o fim ou escolha outra recorrência |
| «Granularidade … admite no máximo … dias.» | Horizonte acima do permitido (endereço alterado à mão) | Use os filtros da página |

## Perguntas frequentes

**Porque é que o saldo da Tesouraria não é igual ao que o banco me diz?** A tesouraria usa o saldo **contabilístico** das contas bancárias: movimentos do banco ainda não lançados não aparecem. Para acertar os dois, use a reconciliação bancária (ver [Contabilidade](05-contabilidade.md)).

**Porque é que a projecção não mostra as vendas que esperamos fazer no próximo mês?** Porque só inclui o que já está datado e combinado. Um recebimento certo ainda não faturado (por exemplo, um contrato) regista-se como compromisso de **Entrada**.
