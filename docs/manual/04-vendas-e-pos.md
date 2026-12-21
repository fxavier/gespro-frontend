# 4. Vendas & POS

> **Para quem:** Administrador, Gestor, Operador (balcão/POS), Financeiro (emissão de documentos fiscais), Leitura (consulta) · **Onde:** menu › Vendas & POS

## Objectivo do módulo

O grupo **Vendas & POS** reúne tudo o que acontece do lado do cliente: vender ao balcão no **POS**, registar e
acompanhar **encomendas**, emitir **faturas**, corrigi-las com **notas de crédito** e **notas de débito**, tratar
**devoluções** e **trocas**, gerir **vendedores** e **comissões**, e manter a ficha de **clientes**. Cada venda no POS
emite o seu documento fiscal (**Factura-Recibo**, ou **Factura** se tiver uma parte a crédito), baixa o stock, entra
na contabilidade e, na parte paga em dinheiro, na sessão de caixa aberta.

O objectivo é **vender depressa sem perder controlo**: o balcão só escolhe produtos e meios de pagamento; o sistema
garante o documento fiscal, o stock, a caixa e a contabilidade, de uma só vez e sem números saltados.

| | |
|---|---|
| **Que problema resolve** | Vendas sem factura, stock que não bate com as vendas, dinheiro da gaveta sem explicação, facturas corrigidas «à mão». |
| **Quem usa** | Operador (balcão e POS); Gestor (clientes, encomendas, anulações, devoluções, comissões); Financeiro (facturas, notas de crédito e de débito). |
| **O que entra** | Clientes (com NUIT), produtos do inventário, a venda e um ou mais meios de pagamento. |
| **O que sai** | Factura-Recibo ou Factura numerada, saída de stock (ou reserva, nas encomendas), movimento na caixa (só dinheiro), lançamento contabilístico, nota de crédito nas anulações, comissão do vendedor. |
| **Liga-se a** | [Inventário](03-inventario.md), [Caixa](06-faturacao-caixa-tesouraria.md#caixa), [Contabilidade](05-contabilidade.md), [Recursos Humanos](07-recursos-humanos.md) (comissões no salário). |

Séries de numeração, painel de faturação, proformas, cotações e pagamentos de faturas estão em
[Faturação, Caixa e Tesouraria](06-faturacao-caixa-tesouraria.md). Este capítulo trata a emissão a partir das vendas.

> **Regra de ouro — um documento emitido não se altera.** Uma fatura, nota de crédito ou nota de débito emitida não
> tem botão para editar nem para apagar. Um erro corrige-se com outro documento:
> - o cliente pagou **a mais** ou devolveu mercadoria → **nota de crédito** sobre a fatura;
> - ficou **por cobrar** algum valor (preço abaixo do acordado, serviço extra, portes) → **nota de débito**.
>
> Assim fica sempre registado o que foi faturado e porque é que mudou.

> **Importante — confirme o seu e-mail antes de emitir documentos fiscais.** Se a empresa foi registada pelo site e
> ainda não abriu a ligação de confirmação recebida por e-mail, pode usar o sistema (configurar, importar, exportar),
> mas **não pode emitir faturas, notas de crédito nem notas de débito — nem vender no POS**, porque cada venda POS emite
> um documento fiscal, que é irreversível e tem efeito para terceiros. Abra a ligação; se já confirmou há pouco e o
> sistema ainda recusa, termine a sessão e entre outra vez.

## Exemplo prático — balcão, cliente a crédito e uma correcção de preço

**Situação:** a Ana (Operador) está ao balcão com o caixa aberto (fundo de 5 000,00 MT). A Construções Machava,
cliente empresarial com 30 dias de prazo, compra a crédito. Mais tarde descobre-se uma factura com o preço errado.

**1. Cliente empresarial** → [Como criar um cliente](#como-criar-um-cliente): Pessoa Jurídica, «Construções
Machava, Lda», NUIT `400300400`, **Dias de Pagamento** 30, **Limite de Crédito** 500 000.

**2. Três vendas no POS** → [Como vender no POS](#como-vender-no-pos)

| # | Cliente | Carrinho | Subtotal | IVA 16 % | Total | Pagamento | Documento |
|---|---|---|---:|---:|---:|---|---|
| 1 | Consumidor Final | 10 × CIM-50 + 1 × TIN-20 | 10 100,00 | 1 616,00 | **11 716,00** | Dinheiro: recebe 12 000,00, **troco 284,00** | Factura-Recibo `FR/…` (Paga) |
| 2 | Consumidor Final | 20 × VAR-12 | 9 600,00 | 1 536,00 | **11 136,00** | M-Pesa | Factura-Recibo `FR/…` (Paga) |
| 3 | Construções Machava | 50 × CIM-50 | 32 500,00 | 5 200,00 | **37 700,00** | Crédito | Factura `FAT/…` (Emitida, vence a 30 dias) |

Na venda 1 o painel mostra «Troco: MT 284,00»; na 3, a crédito, o cliente é obrigatório — nunca o Consumidor Final.

*E se o cliente da venda 2 pagasse 10 000,00 por M-Pesa e o resto em dinheiro?* Uma linha M-Pesa de 10 000,00 e
**Adicionar pagamento** (a nova linha vem em **Dinheiro** com os 1 136,00 em falta). Continua a ser uma só
Factura-Recibo de 11 136,00; só 1 136,00 entram na gaveta e o lançamento debita a conta da carteira M-Pesa por
10 000,00 e **111 Caixa** por 1 136,00.

**3. O que o sistema fez sozinho**

| | Venda 1 | Venda 2 | Venda 3 |
|---|---|---|---|
| Stock | −10 CIM-50, −1 TIN-20 | −20 VAR-12 | −50 CIM-50 |
| Caixa da Ana | **+11 716,00** | — (não é dinheiro) | — (crédito) |
| Débito | 111 Caixa | conta da carteira M-Pesa | 411 Clientes c/c |
| Crédito | 711 Vendas 10 100,00 · 44331 IVA 1 616,00 | 711 9 600,00 · 44331 1 536,00 | 711 32 500,00 · 44331 5 200,00 |

**4. Corrigir sem apagar**

- *Engano ao balcão:* se o cliente da venda 1 desistisse, **Anular venda** emite uma nota de crédito total de
  11 716,00, o dinheiro sai da gaveta da Ana e os 10 sacos e a lata voltam ao armazém →
  [Como anular uma venda POS](#como-anular-uma-venda-pos). A anulação desfaz sempre a venda **inteira**; na venda 3,
  a crédito, a nota de crédito abate os 37 700,00 à factura e não sai dinheiro.
- *Preço errado numa factura:* 200 varões facturados a 450,00 em vez de 480,00 → **nota de débito** de **Acerto de
  preço**, linha «Acerto de preço — varão 12 mm» · 200 · 30,00 · IVA 16 % → **6 000,00 + 960,00 = 6 960,00**, com a
  factura como **Factura de referência** → [Como emitir uma nota de débito](#como-emitir-uma-nota-de-débito).
  Lançamento: débito 411 6 960,00 / crédito 711 6 000,00 e 44331 960,00.
- *Mercadoria danificada:* 5 sacos da venda 3 rasgados → **nota de crédito** sobre a factura da venda 3 de 5 × 650,00
  + IVA = **3 770,00**, motivo **Produto com defeito** → [Como emitir uma nota de crédito](#como-emitir-uma-nota-de-crédito).
  Em **Factura a creditar**, a factura aparece com o saldo creditável (37 700,00).

**5. Encomenda para entrega futura** → [Como registar uma encomenda](#como-registar-uma-encomenda-de-cliente):
a Construções Machava pede 100 sacos para daqui a uma semana. A Marta cria a encomenda `ENC/…` (**Rascunho**); no dia
seguinte o cliente passa para 120 e ela corrige com **Editar**. Depois **Confirmar** numa localização do armazém: os
120 sacos ficam **reservados** e a encomenda passa a **Confirmada** →
[Como confirmar, converter ou cancelar uma encomenda](#como-confirmar-converter-ou-cancelar-uma-encomenda).

**Resultado esperado:** em **Faturas**, as duas Factura-Recibo e a Factura de 37 700,00; em `/vendas`, as vendas 1 e
2 **Concluídas** e a 3 **Faturada**; a Ana tem uma comissão **Pendente** por venda; a encomenda está **Confirmada**,
com stock reservado. A cobrança da factura de 37 700,00 regista-se em [Faturação](06-faturacao-caixa-tesouraria.md#como-registar-o-pagamento-de-uma-fatura).

## Conceitos

| Termo | O que é |
|---|---|
| Venda | Registo de uma venda a um cliente, com itens, pagamentos e histórico de estados. Número próprio (ex.: `VND/2026/000123`). A **Origem** diz de onde veio: POS, Encomenda, E-Commerce ou Manual. |
| POS | O terminal de venda ao balcão. Só funciona com uma **sessão de caixa** aberta em seu nome. |
| Factura-Recibo | Documento fiscal da venda paga no acto (série `FR/…`): factura e recibo ao mesmo tempo, nasce já **Paga**. |
| Consumidor Final | Cliente técnico de cada empresa (código `CF-000000`, NUIT `999999999`). Uma venda POS sem cliente sai em nome dele. Não se edita nem se desactiva. |
| Sessão POS | O período de trabalho de um vendedor no terminal, ligado à sua sessão de caixa. Abre sozinha ao entrar no POS com o caixa aberto e fecha sozinha quando o caixa é fechado ou cancelado. |
| Encomenda (Pedido) | Pedido de um cliente para entrega futura, com data prevista e numeração própria (`ENC/…`). |
| Fatura | Documento fiscal que diz ao cliente quanto deve e até quando. Nasce **Emitida** e não se altera. |
| Série de documento | Numeração sequencial de cada tipo de documento, por ano (ex.: `FAT/2026`), criada automaticamente; ver [Faturação, Caixa e Tesouraria](06-faturacao-caixa-tesouraria.md). |
| Nota de crédito | **Reduz** o valor de uma fatura emitida (devolução, defeito, erro de valor, desconto posterior). Refere sempre uma fatura original. |
| Nota de débito | **Aumenta** o que o cliente deve (serviços não faturados, correcção de preço, custos logísticos). Refere o cliente. |
| Natureza da nota de débito | O *porquê* do débito, que decide a conta a crédito: acerto de preço (é venda), juros de mora, despesas repercutidas, penalização ou outro. |
| Anulação de venda POS | Desfaz uma venda POS inteira com uma nota de crédito total: a parte paga volta pelos meios originais, a parte a crédito é abatida à factura, o stock volta ao armazém. |
| Devolução | Mercadoria devolvida pelo cliente, com motivo e opção de reembolso. Numeração `NDV/…`; é aprovada antes de ser processada. |
| Troca | Devolução aprovada seguida de venda de substituição: o crédito da devolução paga o artigo novo e só a diferença muda de mãos. Numeração `TRC/…`. |
| Vendedor · Comissão | Pessoa que vende, com meta mensal · valor a pagar-lhe por uma venda, pelas **regras de comissão** (Pendente → Aprovada → Paga). |
| NUIT | Número Único de Identificação Tributária — 9 dígitos, obrigatório na ficha do cliente. |
| Taxa de IVA | Só há duas: **16 %** (normal) e **0 %** (isento), em produtos, vendas, encomendas, devoluções, faturas e notas; outra taxa é recusada. |
| Desconto da linha | Nas faturas e notas é um valor em MT e **nunca excede a linha** (quantidade × preço); nas encomendas é uma percentagem. |

## Ecrãs

| Ecrã | Endereço | Para quê | Perfis |
|---|---|---|---|
| Vendas & POS › Dashboard | `/vendas/dashboard` | Indicadores (Volume Total, Total Vendas, Concluídas, Em Curso), 10 vendas recentes, **Ver todas** | Quem vê vendas |
| Vendas (sem menu: **Ver todas**) | `/vendas` · `/vendas/<venda>` · `…/anular` | Lista com filtros **Estado** e **Origem**; detalhe com **Itens**, **Pagamentos**, **Histórico** e **Submeter**, **Confirmar**, **Cancelar Venda**, **Talão**, **Anular venda** | Consulta: quem vê vendas |
| Vendas & POS › Pedidos | `/vendas/pedidos` · `/vendas/pedidos/<encomenda>` · `…/confirmar` | Encomendas: **Nova Encomenda**, **Editar**, **Confirmar** (escolha da localização da reserva), **Converter em Venda**, **Cancelar Encomenda** | Administrador, Gestor |
| Vendas & POS › POS | `/pos` | Terminal de venda ao balcão | Administrador, Gestor, Operador |
| Vendas & POS › Faturas | `/vendas/faturas` | Lista e **Nova Fatura**; detalhe com **Baixar PDF** | Emitir: Administrador, Gestor, Financeiro |
| Vendas & POS › Notas de Crédito | `/vendas/notas-credito` | Lista e **Nova Nota de Crédito** | Emitir: Administrador, Gestor, Financeiro |
| Vendas & POS › Notas de Débito | `/vendas/notas-debito` · `…/<nota>` · `…/liquidar` · `…/cancelar` | Lista e **Nova Nota de Débito**; detalhe (**Linhas**, **Detalhes**), **Liquidar** e **Cancelar** | Administrador, Gestor, Financeiro |
| Vendas & POS › Clientes | `/clientes` · `/clientes/<cliente>/desactivar` | Lista, **Novo Cliente**, ficha, desactivação com motivo | Escrita: Administrador, Gestor |
| Histórico de Transacções (sem menu) | `/clientes/historico` | Transacções por cliente, exportação CSV/XLSX | Quem vê clientes |
| Dashboard e Relatórios de Clientes (sem menu) | `/clientes/dashboard` · `/clientes/relatorios` | Indicadores e carteira, exportação CSV/XLSX | Quem vê clientes |
| Devoluções (sem menu) | `/vendas/devolucoes` · `…/<devolução>` · `…/processar` | **Nova Devolução**; **Aprovar**/**Rejeitar** (Pendente), **Processar**/**Criar Troca** (Aprovada) | Administrador, Gestor |
| Trocas (sem menu) | `/vendas/trocas` · `/vendas/trocas/nova` | Lista e **Nova Troca** a partir de uma devolução aprovada | Administrador, Gestor |
| Vendedores (sem menu) | `/vendas/vendedores` | **Novo Vendedor**; perfil com **Editar** e **Desactivar** | Administrador, Gestor |
| Comissões (sem menu) | `/vendas/comissoes` · `…/<comissão>` · `…/regras/nova` | Lista e indicadores; **Aprovar**, **Marcar como paga**, **Cancelar comissão**; regras | Administrador, Gestor |

Os ecrãs sem entrada no menu abrem-se escrevendo o endereço depois do endereço do GestPro. O menu só mostra o que o
seu perfil pode consultar (sem a permissão de ver vendas, não aparecem os ecrãs `/vendas/…`; sem a de operar o POS, o
**POS**; sem a de ver clientes, **Clientes**); o endereço aberto directamente mostra **Sem permissão**.

<!-- captura: 04-vendas-e-pos/dashboard.png | /vendas/dashboard -->
![Dashboard de Vendas](img/04-vendas-e-pos/dashboard.png)

## Tarefas

### Como vender no POS

**Antes de começar**
- Permissão de operar o POS (Administrador, Gestor ou Operador).
- **Sessão de caixa aberta em seu nome** — quem vende presta contas do dinheiro no fecho. Sem ela, o POS leva-o à
  abertura de caixa e volta ao POS assim que registar o fundo ([capítulo 6](06-faturacao-caixa-tesouraria.md)).
- Pelo menos um **armazém activo** com stock dos produtos ([Inventário](03-inventario.md)).
- **E-mail confirmado** e **período contabilístico de hoje aberto**. O POS verifica isto (e o caixa) ao abrir a sessão
  e recusa logo à entrada, dizendo o que falta e levando-o ao sítio onde se resolve — em vez de falhar com o cliente ao
  balcão.

**Passos**
1. Abra **Vendas & POS › POS**. Com o caixa aberto, aparece «A iniciar o POS…» e o terminal abre; no topo do painel
   direito vê **Sessão POS** e o seu código.
2. Procure o produto em **Pesquisar produto (/ ou F2)…** — nome, SKU ou código de barras, em **todo** o catálogo de
   produtos activos — ou clique no cartão (sem pesquisa, a grelha mostra os primeiros produtos activos por ordem
   alfabética). Cada clique acrescenta uma unidade.
3. No carrinho, **+** e **−** mudam a quantidade e o caixote do lixo retira a linha. O painel mostra **Subtotal**,
   **IVA** e **Total**.
4. Clique **Finalizar (F10)**. O painel de pagamento abre com **uma linha pelo total**, no meio da venda anterior (ou
   **Dinheiro**; depois de uma venda a crédito, volta sempre a **Dinheiro**).
5. Em **Método de pagamento**, escolha **Dinheiro**, **Cartão**, **M-Pesa**, **e-Mola**, **Transferência** ou
   **Crédito** — os botões mudam sempre a **última** linha.
6. Em **Pagamentos (valor recebido, MT)**, escreva o valor recebido (vírgula decimal, até 2 casas).
   - **Adicionar pagamento** cria uma nova linha em **Dinheiro** com o valor em falta (mude-lhe o meio e o valor);
     o caixote do lixo retira uma linha.
   - Por baixo, «Em falta: MT …» enquanto a soma não chega ao total, ou «Troco: MT …» quando o dinheiro passa dele.
   - **Só o dinheiro dá troco.** Se o excesso não puder sair das linhas em dinheiro, aparece «O excesso só pode ser
     troco em dinheiro.» — acerte o valor do cartão, M-Pesa, e-Mola ou transferência.
7. Com uma linha **Crédito**, escolha o **Cliente \*** (código, nome ou NUIT): tem de ser um cliente identificado e
   activo — não o Consumidor Final —, porque a factura sai em nome dele.
8. Clique **Pagar MT …** ou, com crédito, **Facturar a crédito MT …** — só fica disponível quando os pagamentos cobrem
   o total.

**Atalhos:** `/` ou `F2` — pesquisar; `F10` — finalizar; `Esc` — voltar ao carrinho ou, no carrinho, limpá-lo;
`+`/`-` — aumentar ou diminuir a última linha.

**Resultado**
- «Venda VND/… registada com sucesso!», com **Imprimir talão**; o carrinho fica vazio.
- Com parte a crédito acima do **Limite de Crédito**, também o aviso «O cliente … passa a ter … MT de crédito
  utilizado, acima do limite de crédito de … MT.» — **não impede** a venda; decida com o gestor.
- A venda fica em `/vendas` com Origem **POS** e estado **Concluída** (paga) ou **Faturada** (com crédito); o separador
  **Pagamentos** mostra cada meio, valor e troco.
- **Documento fiscal**, no mesmo momento e ligado à venda, visível em **Faturas**:
  - paga (por um ou vários meios) → **Factura-Recibo** (`FR/…`), **Paga**; sem cliente, em nome do Consumidor Final;
  - com parte a crédito → **Factura** (`FAT/…`), a vencer pelo prazo do cliente: **Emitida** se toda a crédito,
    **Parcialmente Paga** se outra parte foi paga no acto. O resto cobra-se como qualquer factura ([capítulo 6](06-faturacao-caixa-tesouraria.md)).
- Produtos a 0 % saem com o motivo de isenção legal da empresa, preenchido pelo sistema.
- Se algo falhar (stock, período, série, conta), nada fica registado — nem venda, nem documento, nem número.

**Efeitos noutros módulos**
- **Stock:** sai do armazém activo principal (o mais antigo); sem stock suficiente a venda é recusada.
- **Caixa:** só a parte em **dinheiro** (sem o troco) entra na sua sessão, como «Venda VND/…».
- **Contabilidade:** débito da conta de cada meio (uma linha por meio) e crédito da conta de vendas da família de cada
  produto (**711 Vendas** sem conta configurada) e de **44331 IVA liquidado**. Dinheiro → **111 Caixa**; crédito → **411 Clientes c/c**; cartão, transferência, M-Pesa e e-Mola → a
  conta configurada em **Contabilidade › Configurações › Meios de pagamento do POS** (sem configuração, **121
  Depósitos à ordem**). Com a integração **Por sessão POS**, o documento sai na venda e o lançamento junta as vendas da
  sessão quando ela fecha — ver [Como escolher como as vendas POS chegam à contabilidade](05-contabilidade.md#como-escolher-como-as-vendas-pos-chegam-à-contabilidade).
  O custo das mercadorias vendidas não se lança venda a venda: entra no fim do mês, pela
  [regularização de inventário](05-contabilidade.md#como-regularizar-o-inventário-custo-das-vendas).
- **Comissões:** é registada, com a venda, uma comissão **Pendente** para quem vendeu.

> **Importante:** o **talão** (**Imprimir talão**, ou **Talão** no detalhe da venda) **não é documento fiscal**; o
> documento fiscal está em **Faturas**.

<!-- captura: 04-vendas-e-pos/pos.png | /pos -->
![Terminal POS](img/04-vendas-e-pos/pos.png)

### Como fechar a sessão POS

1. No terminal, clique no ícone de saída ao lado de **Sessão POS** («Fechar sessão POS»).
2. Na janela **Fechar sessão POS?**, clique **Fechar Sessão**. Aparece «Sessão POS encerrada.».

Enquanto o caixa continuar aberto, voltar ao POS abre uma nova sessão POS; para terminar o dia, feche o caixa
([capítulo 6](06-faturacao-caixa-tesouraria.md)). **Fechar só o caixa também serve:** fecha sozinho as sessões POS
abertas nele.

Com a integração **Por sessão POS**, fechar a sessão (ou o caixa) lança na contabilidade as vendas dessa sessão: um
lançamento por período, com a data do último documento. O detalhe da sessão de caixa mostra, em **Integração
contabilística das sessões POS**, cada sessão com a ligação ao seu lançamento («Lançamento ‹número› de ‹data› · N
documentos · total»); uma sessão ainda aberta diz «As vendas desta sessão são lançadas na contabilidade quando a sessão
fechar.». Esse lançamento não se estorna à mão: uma venda corrige-se por nota de crédito
([anular](#como-anular-uma-venda-pos) ou [devolução](#como-registar-uma-devolução)).

O fecho (da sessão POS ou do caixa) é **recusado enquanto houver vendas Pendentes** nessas sessões — só acontece com
vendas antigas, porque as do POS nascem Concluídas ou Faturadas. Abra `/vendas`, filtre **Origem: POS** e **Estado:
Pendente** e use **Confirmar** em cada uma. A janela diz «Vendas pendentes nesta sessão não serão afectadas», mas a
recusa acontece na mesma (mensagens em [Erros frequentes](#erros-frequentes)).

### Como consultar, confirmar ou cancelar uma venda

**Consultar:** em **Vendas & POS › Dashboard**, **Ver todas** (ou `/vendas`). Use **Pesquisar por número ou nome do
cliente…** e os filtros **Estado** e **Origem**; o número abre o detalhe com **Itens**, **Pagamentos** (método, valor,
troco) e **Histórico** (cada mudança de estado com data e motivo; a primeira linha mostra só o estado com que a venda
nasceu). Numa venda com documento fiscal, o campo **Documento fiscal** abre a Factura-Recibo ou Factura em Facturação,
onde **Descarregar PDF** descarrega o PDF fiscal; o talão também indica o documento.

| Acção | Quando | Botão | Resultado | Permissão |
|---|---|---|---|---|
| Submeter | Rascunho | **Submeter** | **Pendente** — «Venda submetida com sucesso.» | Administrador, Gestor, Operador |
| Confirmar | Pendente | **Confirmar** | **Confirmada** — «Venda confirmada com sucesso.» | Administrador, Gestor, Operador |
| Cancelar | Não Concluída, Cancelada nem Devolvida | **Cancelar Venda** › **Motivo (opcional)** › **Confirmar Cancelamento** | **Cancelada**; comissão cancelada ou, se já paga, [acertada](#o-que-acontece-à-comissão-quando-a-venda-muda); vinda de encomenda, o stock reservado é libertado | Administrador, Gestor |

Também se chega às acções pelo menu da linha na lista. O cancelamento não se reverte.

> **Importante:** uma venda **com documento fiscal** (as do POS e as convertidas de encomendas) não tem **Cancelar
> Venda** e o sistema recusa cancelá-la ou dá-la como devolvida: «A venda … tem documento fiscal: use «Anular venda»
> (nota de crédito total) ou registe uma devolução.» Venda POS → [Como anular uma venda POS](#como-anular-uma-venda-pos);
> venda de encomenda → [nota de crédito](#como-emitir-uma-nota-de-crédito) ou [devolução](#como-registar-uma-devolução).

### Como anular uma venda POS

Desfaz uma venda POS **inteira** sem tocar no documento original: nota de crédito total sobre a Factura-Recibo ou a
Factura, a parte paga devolvida pelos meios com que foi paga, a parte a crédito abatida à factura e o stock de volta ao
armazém — tudo de uma vez. Serve para vendas **Concluídas** e **Faturadas**, no próprio dia ou depois.

**Antes de começar**
- Permissão de cancelar vendas (Administrador, Gestor). Com parte em dinheiro, também a de operar o caixa; com cartão,
  M-Pesa, e-Mola ou transferência, a de movimentar contas bancárias. A parte a crédito não pede permissão extra.
- Com dinheiro a devolver, **quem anula tem uma sessão de caixa aberta em seu nome**: o dinheiro sai dessa gaveta — não
  da sessão onde a venda foi feita nem da de um colega.
- O documento não pode ter já outra nota de crédito; com parte a crédito, a factura não pode ter recebido pagamentos em
  **Faturação** depois da venda.
- O período contabilístico de hoje aberto.

**Passos**
1. Abra a venda em `/vendas` e clique **Anular venda** (só numa venda POS **Concluída** ou **Faturada** com documento).
2. Leia o resumo: **Total**, quanto é abatido à factura e quanto sai em dinheiro da sua gaveta.
3. Escreva o **Motivo** (fica na nota de crédito e no histórico) e clique **Anular venda**.

**Resultado**
- «Venda VND/… anulada — nota de crédito emitida.»; a venda passa a **Cancelada**.
- **Comissão:** cancelada se ainda não foi paga; se já foi, é criado um
  [acerto](#o-que-acontece-à-comissão-quando-a-venda-muda) negativo.
- Nota de crédito de todas as linhas, liquidada logo, em **Notas de Crédito**.
- **Contabilidade:** a nota estorna a venda (débito 711 e 44331, crédito 411) e a devolução credita os meios de
  pagamento originais; a parte a crédito fica compensada na factura, que deixa de ter valor em aberto. O documento
  original e o seu lançamento ficam como estavam.
- **Caixa:** a parte em dinheiro sai da sua sessão como «Anulação da venda VND/… (NC …)». **Stock:** cada produto
  volta à localização de onde saiu.
- Se algo falhar (sem caixa, período fechado…), nada fica registado.

> **Não se anulam aqui:** a venda de substituição de uma troca (nota de crédito em Facturação), as vendas que não
> vieram do POS e as vendas POS antigas sem documento fiscal. O ecrã **Anular** explica o motivo em cada caso.

### Como registar uma encomenda de cliente

**Antes de começar:** permissão de criar encomendas (Administrador, Gestor); o cliente tem de existir.

1. Em **Vendas & POS › Pedidos**, clique **Nova Encomenda**.
2. Em **Informações da Encomenda**: **Cliente \*** (código, nome ou NUIT), **Vendedor** (opcional), **Data Prevista de
   Entrega** e **Notas**.
3. Em **Itens da Encomenda**, por linha: **Produto \*** (propõe o preço de catálogo), **Qtd.**, **Preço Unit. (MT)** e
   **Desconto (%)**; **Adicionar Item** para mais.
4. Clique **Criar Encomenda**: «Encomenda criada com sucesso»; número `ENC/…`, estado **Rascunho**. O detalhe mostra
   **Estado**, **Total**, **Data Prevista** e os **Itens da Encomenda** (com a coluna **Entregue**).

**Corrigir em Rascunho:** **Editar** (só em Rascunho; permissão de editar encomendas — Administrador, Gestor) abre
**Editar Encomenda** preenchido — cliente, vendedor, data, notas e linhas. **Guardar Alterações** → «Encomenda
actualizada»; o número não muda.

<!-- captura: 04-vendas-e-pos/pedidos.png | /vendas/pedidos -->
![Encomendas de Venda](img/04-vendas-e-pos/pedidos.png)

<!-- captura: 04-vendas-e-pos/encomenda-nova.png | /vendas/pedidos/novo -->
![Nova Encomenda de Venda](img/04-vendas-e-pos/encomenda-nova.png)

### Como confirmar, converter ou cancelar uma encomenda

Cada acção pede a sua permissão (o Administrador e o Gestor têm as três; sem ela, «Sem permissão para esta operação»).

| Acção | Quando | Passos | Resultado |
|---|---|---|---|
| Confirmar (reservar stock) | **Rascunho**, com stock disponível na localização | **Confirmar** › em **Reserva de stock**, a **Localização \*** › **Confirmar Encomenda** | «Encomenda confirmada; stock reservado.» → **Confirmada**; cada linha reservada nessa localização. Já não se edita. |
| Converter em venda | **Confirmada** ou **Parcialmente Entregue**; cliente **Activo**, não o Consumidor Final; **e-mail confirmado** | **Converter em Venda** › **Converter** | «Encomenda … convertida em venda.» Venda a crédito pelo total, Origem **Encomenda**, estado **Faturada**, com a factura `FAT/…` emitida (como no POS), a vencer pelos **Dias de Pagamento** do cliente. Stock reservado consumido; lançamento débito **411**, crédito **711** e **44331**; comissão **Pendente** para o vendedor da encomenda (o utilizador associado ao vendedor; sem vendedor, quem converte; vendedor sem utilizador associado não gera comissão); encomenda **Concluída**. |
| Cancelar | **Rascunho**, **Confirmada** ou **Parcialmente Entregue** | **Cancelar Encomenda** › **Confirmar cancelamento** | «Encomenda … cancelada.»: stock reservado libertado; sai da listagem. Não se reverte. |

> **Nota:** a venda convertida já está facturada — aparece em **Faturas** e conta na dívida do cliente. Para a desfazer
> ou devolver parte, use a [nota de crédito](#como-emitir-uma-nota-de-crédito) ou a [devolução](#como-registar-uma-devolução).
> **Não emita uma factura manual pelo mesmo valor.**

### Como emitir uma fatura

**Antes de começar**
- Permissão de emitir faturas (Administrador, Gestor, Financeiro) e **e-mail confirmado**.
- Uma série de fatura activa para o ano da data de emissão (normalmente `FAT/<ano>`, criada automaticamente). A série
  não se escolhe: é a activa de faturas desse ano.
- A data de emissão não pode cair num período com o IVA já apurado ou declarado (ver [Erros frequentes](#erros-frequentes)).

**Passos**
1. Em **Vendas & POS › Faturas**, clique **Nova Fatura**.
2. Abre-se o formulário da **Faturação**. Em **Cliente e datas**: **Cliente \***, **Data de Emissão \***
   e **Data de Vencimento \*** (30 dias por omissão; não anterior à de emissão). Só se emite em meticais (MZN).
3. Em **Linhas da Fatura**, por linha: **Descrição \***, quantidade, preço unitário, desconto
   (no máximo quantidade × preço) e **IVA** — **16% (padrão)** ou **0% (isento)**. Numa linha a 0 % preencha o **Motivo
   de isenção \*** (ex.: «Isento nos termos do artigo 9.º do Código do IVA»); sem ele a fatura não é emitida.
   **Adicionar linha** para mais.
4. Reveja — depois de emitida não se altera — e clique **Emitir Fatura**.

**Resultado**
- «Fatura emitida com sucesso.»; número da série (ex.: `FAT/2026/000001`), estado **Emitida**. Acima do **Limite de
  Crédito** do cliente, aparece também um aviso — a fatura é emitida na mesma. Só um cliente **Activo** recebe uma
  fatura a crédito.
- O detalhe mostra **Total**, **Subtotal**, **IVA**, **Vencimento**, as linhas, o **Resumo Financeiro** e o **Hash de
  integridade**; **Baixar PDF** descarrega o PDF fiscal.
- **Contabilidade:** lançamento automático, no mesmo momento (débito 411; crédito 711 e 44331).
- **Stock:** a fatura **não** mexe no stock nem fica ligada a uma venda do POS — é um documento independente.
- O pagamento regista-se em **Faturação** (`/faturacao/<fatura>` › **Registar pagamento**) — ver
  [capítulo 6](06-faturacao-caixa-tesouraria.md#como-registar-o-pagamento-de-uma-fatura).

> **IVA a 0 % e apuramento:** desde 2026, um mês com linhas a 0 % (faturas, notas de crédito ou de débito) não pode
> ser apurado no sistema — a dedução passa a depender do pro rata, que não está implementado. Ver
> [Contabilidade](05-contabilidade.md#como-apurar-o-iva-de-um-período).

<!-- captura: 04-vendas-e-pos/faturas.png | /vendas/faturas -->
![Lista de faturas](img/04-vendas-e-pos/faturas.png)

<!-- captura: 04-vendas-e-pos/fatura-nova.png | /faturacao/nova -->
![Nova Fatura](img/04-vendas-e-pos/fatura-nova.png)

<!-- captura: 04-vendas-e-pos/fatura-detalhe.png | /vendas/faturas >primeiro -->
![Detalhe de uma fatura](img/04-vendas-e-pos/fatura-detalhe.png)

### Como emitir uma nota de crédito

**Reduz** o valor de uma fatura emitida: mercadoria devolvida, defeito, valor cobrado a mais, venda cancelada ou
desconto posterior.

**Antes de começar:** permissão de emitir notas de crédito (Administrador, Gestor, Financeiro) e **e-mail confirmado**.
A fatura tem de estar **Emitida**, **Parcialmente Paga**, **Paga** ou **Vencida** e ter **saldo creditável** (total
menos as notas de crédito já emitidas) — o ecrã só mostra essas.

1. Em **Vendas & POS › Notas de Crédito**, clique **Nova Nota de Crédito**.
2. Abre-se o formulário da **Faturação**. Em **Factura original**: a factura a creditar (pesquisa pelo número; cada
   opção mostra número, data e **saldo** creditável), **Data de Emissão** e **Motivo** — escreva-o ou escolha uma das
   sugestões: Devolução de mercadoria, Produto com defeito, Erro no valor cobrado, Cancelamento de venda ou Desconto
   posterior. Numera-se na série activa de notas de crédito do ano da data.
3. Em **Linhas da Nota de Crédito**: **Descrição \***, **Quantidade**, **Preço (MT)**, **Desconto (MT)**, **IVA** (a 0 %, o
   **Motivo de isenção \***). Credite só o que está a corrigir.
4. Clique **Emitir Nota de Crédito**.

**Resultado:** «Nota de crédito emitida com sucesso.»; estado **Emitida**, com ligação à **Fatura Original**. É criado o
lançamento de estorno (o inverso do da fatura). A fatura original **não muda** de estado nem de valor. O sistema recusa
uma nota que, somada às já emitidas, ultrapasse o total da fatura. Se a fatura vem de uma venda com comissão, a
comissão é [acertada](#o-que-acontece-à-comissão-quando-a-venda-muda) na mesma proporção.

<!-- captura: 04-vendas-e-pos/nota-credito-nova.png | /faturacao/nota-credito/nova -->
![Nova Nota de Crédito](img/04-vendas-e-pos/nota-credito-nova.png)

### Como emitir uma nota de débito

**Cobra a mais** ao cliente algo que ficou de fora: serviço adicional, actualização contratual, correcção de preço,
custos logísticos.

**Antes de começar:** permissão de emitir notas de débito (Administrador, Gestor, Financeiro) e **e-mail confirmado**.

1. Em **Vendas & POS › Notas de Débito**, clique **Nova Nota de Débito**.
2. Escolha o **Cliente \*** e a **Data de emissão \*** (numera-se na série activa de notas de débito do ano da data).
3. Escolha a **Natureza \***: **Acerto de preço** (por omissão), **Juros de mora**, **Despesas repercutidas**,
   **Penalização** ou **Outro**.
4. Confira a **Conta a crédito**: vem da natureza e muda com ela. Sem conta por omissão (Despesas repercutidas e Outro,
   de origem) é obrigatória — em despesas repercutidas, a conta de gasto (classe 6) que a despesa originou.
5. Opcionalmente, a **Factura de referência** (facturas desse cliente com saldo, com número, data e saldo; escolha
   primeiro o cliente).
6. **Motivo \***: Serviços adicionais não faturados, Actualização contratual, Correcção de preço, Custos logísticos
   adicionais ou Outro; e **Observações**.
7. Linhas: **Descrição \***, **Quantidade**, **Preço (MT)**, **Desconto (MT)**, **IVA** 16% ou 0% (isento, com
   **Motivo de isenção \***). Para um valor único (ex.: juros), quantidade 1 e o valor no preço.
8. Clique **Emitir Nota de Débito**.

**Resultado:** «Nota de débito emitida com sucesso!»; estado **Emitida**. Lançamento: débito **411 Clientes c/c** pelo
total; crédito da **conta a crédito** pelo valor sem IVA e **44331 IVA liquidado** pelo IVA. Clique na linha para
abrir o detalhe e [liquidar ou cancelar](#como-liquidar-ou-cancelar-uma-nota-de-débito).

**Porque há naturezas.** Nem todo o débito é venda: correcção de preço é receita de vendas; juros de mora, rendimento
financeiro; portes repassados, recuperação de gasto; penalização, outro rendimento. Misturar tudo em «vendas» incha o
volume de negócios. As contas por omissão configuram-se em **Contabilidade › Configurações › Naturezas de nota de
débito** ([Contabilidade](05-contabilidade.md#como-configurar-a-conta-de-cada-natureza-de-nota-de-débito)):

| Natureza | Conta a crédito por omissão |
|---|---|
| Acerto de preço | 711 Vendas |
| Juros de mora | 781 Juros obtidos |
| Penalização | 769 Outros rendimentos |
| Despesas repercutidas | — (escolhida em cada nota, classe 6) |
| Outro | — (escolhida em cada nota, classe 7) |

<!-- captura: 04-vendas-e-pos/nota-debito-nova.png | /vendas/notas-debito/nova -->
![Nova Nota de Débito](img/04-vendas-e-pos/nota-debito-nova.png)

### Como liquidar ou cancelar uma nota de débito

A nota tem de estar **Emitida**. Liquidar e cancelar pedem cada uma a sua permissão (Administrador, Gestor,
Financeiro); os botões só aparecem a quem a tem. O detalhe (`/vendas/notas-debito/<nota>`) mostra em **Linhas** as
linhas e totais e em **Detalhes** o motivo, a **Natureza**, a **Conta a crédito**, a factura de referência, o
lançamento da emissão, depois de liquidada, a ligação ao lançamento do recebimento e, depois de cancelada, o
**Motivo** e o estorno.

**Liquidar (o cliente pagou)**
1. No detalhe, **Liquidar**. Em **Recebimento** recebe-se o **total** da nota.
2. **Data do recebimento \*** e **Forma de pagamento \*** (só as permitidas: Numerário exige operar o caixa; as outras,
   movimentar contas bancárias). Fora do numerário, a **Conta bancária**; em numerário, o ecrã mostra a sua sessão de
   caixa aberta — sem ela, «Não tem sessão de caixa aberta…» e o botão fica desactivado.
3. **Liquidar** → «Nota de débito ‹número› liquidada.», estado **Liquidada**. Lançamento: débito da conta do meio (111
   Caixa, ou a do banco/carteira), crédito **411**, pelo total; em numerário, também recebimento na sua sessão de caixa.
   Em **Detalhes**, **Lançamento do recebimento › Ver lançamento** abre-o.

**Cancelar (a nota estava errada):** **Cancelar**, escreva o motivo e confirme → **Cancelada**, com o lançamento da
emissão **estornado com a data de hoje** (se já tinha sido estornado à mão na contabilidade, não se estorna outra vez:
o detalhe liga a esse estorno). Se o período da emissão já tem o IVA apurado, o cancelamento é recusado e
nada muda — corrija com uma nota de crédito.

**Liquidada** e **Cancelada** são finais.

### Como registar uma devolução

**Antes de começar:** permissão de criar devoluções (Administrador, Gestor).

1. Em `/vendas/devolucoes`, clique **Nova Devolução**.
2. Em **Informações da Devolução**: **Cliente \*** e **Venda (opcional)** (pesquisa pelo número; só vendas desse
   cliente). **Escolha a venda sempre que vier de uma venda facturada**: o sistema mostra «Factura de origem: …» e
   pré-preenche os itens. **Motivo \*** (Defeito, Produto errado, Insatisfação, Excesso de pedido, Avaria no
   transporte, Outro), **Reembolso ao cliente** se devolver dinheiro, e **Observações**. O reembolso só se marca com
   uma venda com factura; sem ela, «O reembolso sai pela nota de crédito: escolha uma venda com factura.»
3. Em **Itens a Devolver**:
   - **com venda facturada**, cada linha vem da factura (produto, preço e IVA só de leitura) com «até N de M
     facturados»: acerte a **Qtd.** (máximo: facturado e ainda não creditado) e retire o que não é devolvido. Se já foi
     tudo creditado: «Tudo o que foi facturado nesta venda já foi creditado: não há nada a devolver.»;
   - **sem venda facturada**, **Produto \*** (nome ou SKU), **Qtd.** e **Valor Unit. (MT)**; **Adicionar Item**. Só dá
     entrada de stock.
4. Clique **Registar Devolução**: «Devolução criada com sucesso», número `NDV/…`, estado **Pendente**. Nada muda ainda
   no stock, na caixa nem na contabilidade.

> **Regras da devolução com factura:** o preço é sempre **o da factura** (líquido do desconto da linha); só se devolve o
> facturado e ainda não creditado; **só há reembolso contra nota de crédito** — o dinheiro nunca sai da caixa sem
> documento fiscal. Sem factura: só entrada de stock, sem nota de crédito, reembolso nem **Criar Troca**. Para desfazer
> uma venda POS inteira, [anule-a](#como-anular-uma-venda-pos); para corrigir o valor facturado, [nota de crédito](#como-emitir-uma-nota-de-crédito).

### Como aprovar, processar ou rejeitar uma devolução

**Antes de começar:** permissão de aprovar, processar ou rejeitar (Administrador e Gestor têm as três). Com
**Reembolso ao cliente**, quem processa precisa de **sessão de caixa aberta** em seu nome; com factura (emite nota de
crédito), de **e-mail confirmado**.

1. Em `/vendas/devolucoes`, abra a devolução.
2. **Pendente:** **Aprovar** (e **Aprovar** na janela) → «Devolução … aprovada.»; ou **Rejeitar** → «Devolução …
   rejeitada.» — irreversível: não se processa nem dá troca.
3. **Aprovada:** **Processar**, escolha em **Entrada do stock devolvido** a **Localização \*** e clique **Processar
   Devolução** → «Devolução processada.», estado **Processada**.

**Resultado**
- **Stock:** os artigos entram na localização escolhida.
- **Nota de crédito:** com factura, emitida pelos artigos devolvidos na série activa; o detalhe mostra **Ver nota de
  crédito**.
- **Caixa:** com reembolso, o valor sai da sua sessão («Reembolso devolução NDV/…») e liquida a nota de crédito. Sem
  caixa aberto: «Esta devolução reembolsa o cliente em dinheiro: abra uma sessão de caixa antes de a processar.» e o
  botão fica indisponível.
- **Comissão:** a da venda perde a parte devolvida, por um
  [acerto](#o-que-acontece-à-comissão-quando-a-venda-muda).
- O **Histórico** mostra aprovação (ou rejeição) e processamento.

### Como criar uma troca

Parte de uma devolução **Aprovada** com factura: o cliente devolve um artigo e leva outro; o crédito da devolução paga
o novo e só a diferença muda de mãos.

**Antes de começar:** permissão de criar trocas (Administrador, Gestor) e **e-mail confirmado**; se a troca movimentar
dinheiro (diferença paga em dinheiro ou a devolver), **sessão de caixa aberta** em seu nome.

1. No detalhe da devolução, **Criar Troca** (ou `/vendas/trocas` › **Nova Troca** › em **Devoluções aprovadas com
   factura**, **Escolher**).
2. Confira em **Devolução NDV/…** os artigos e o **Crédito da devolução**.
3. Em **Substituição**: **Produto \*** (nome, SKU ou código de barras), **Quantidade**, **Preço Unit. (MT)** (vem o de
   venda) e a **Localização \*** onde o artigo devolvido entra.
4. Em **Diferença**, veja **Substituto**, **Crédito** e **A pagar pelo cliente** ou **A devolver ao cliente**; se o
   cliente paga, o **Meio de pagamento da diferença** (Dinheiro, Cartão, Transferência, M-Pesa ou e-Mola).
5. **Criar Troca** → «Troca TRC/… criada.».

**Resultado:** de uma vez, a **nota de crédito** da devolução e uma **Factura-Recibo** da substituição, paga pelo
crédito (e pela diferença); a devolução fica **Processada**. O devolvido entra e o substituto sai da mesma localização.
Caixa só se houver dinheiro a receber ou devolver. A venda de substituição não se anula pelo POS (nota de crédito em
Facturação). A diferença paga-se no acto — a troca não aceita crédito; para pagar mais tarde, emita uma factura em
Facturação. A comissão da venda original perde a parte devolvida e a venda de substituição gera uma comissão
**Pendente** para o **mesmo vendedor**, seja quem for que faz a troca (se a venda original não tinha comissão, a troca
não cria nenhuma).

### Como gerir vendedores e regras de comissão

Administrador e Gestor (criar, editar e desactivar pedem cada uma a sua permissão; os botões só aparecem a quem a tem).

- **Novo vendedor:** `/vendas/vendedores` › **Novo Vendedor** › **Nome \***, **Email**, **Telefone**, **Meta Mensal
  (MT)**, **Observações** › **Criar Vendedor** → «Vendedor criado com sucesso» e abre o perfil. Os activos aparecem no
  campo **Vendedor** da [Nova Encomenda](#como-registar-uma-encomenda-de-cliente).
- **Editar:** no perfil, **Editar** › **Nome \***, **Email**, **Telefone**, **Meta Mensal (MT)**, **Estado** (Activo,
  Inactivo, Suspenso), **Observações** › **Guardar alterações** → «Vendedor actualizado».
- **Desactivar:** no perfil, **Desactivar** › **Desactivar** → «Vendedor desactivado.». Fica **Inactivo**, não é
  apagado (continua na listagem, comissões mantêm-se); reactiva-se em **Editar** › **Estado** **Activo**.
- **Regra de comissão:** `/vendas/comissoes/regras/nova` (ou **Nova Regra** nas comissões do vendedor) › **Nome \***,
  **Tipo \*** (Fixa, Escalonada, Por Categoria, Por Meta, Por Período), **Descrição \***, **Percentual Base (%) \***,
  e opcionalmente **Percentual Bónus (%)**, **Prioridade**, **Ativa**; em **Aplicação (opcional)**, **Vendedor**
  (vazio = todos), **Data de Início** e **Data de Fim** (dias inteiros, hora de Maputo, ambos incluídos) › **Criar
  Regra** → «Regra de comissão criada com sucesso.».
- **Regra Por Categoria:** exige a **Categoria** de produtos. Numa venda, o seu percentual aplica-se à **soma** dos
  artigos dessa categoria; o resto da venda continua a render pela regra geral (fixa, escalonada ou por período, mais o
  bónus de meta). Exemplo: venda de 11 600 MT (10 000 sem IVA), 4 000 em artigos da categoria a 10 % e 6 000 noutros
  artigos com a regra geral a 5 % → 400 + 6 960 × 5 % = 748 MT. O **%** da comissão mostra o percentual efectivo
  (748 / 11 600 = 6,45 %).
- **Consultar comissões:** `/vendas/comissoes` mostra **Total Comissões**, **Pendentes**, **Pagas**, **Valor Total** e a
  lista (**Venda**, **%**, **Valor Base**, **Comissão**, **Estado**, **Data**). Cada venda POS gera uma comissão; sem
  regra própria do vendedor, 5 %.

### Como aprovar, pagar ou cancelar uma comissão

Aprovar e cancelar exigem gerir comissões; marcar como paga, pagar comissões — nos perfis de sistema, ambas só do
Administrador e do Gestor (o Financeiro não paga comissões).

1. Em `/vendas/comissoes` (ou **Últimas Comissões** no perfil do vendedor), clique no valor da comissão.
2. **Pendente** › **Aprovar** › **Aprovar** → «Comissão aprovada.».
3. **Aprovada** › **Marcar como paga** › confirmar → «Comissão marcada como paga.»; **Paga em** fica com a data de hoje.
4. **Pendente** ou **Aprovada** › **Cancelar comissão** › **Motivo** › **Cancelar Comissão** → «Comissão cancelada.»; o
   motivo fica em **Motivo do cancelamento**.

Pagas e canceladas são finais. **Marcar como paga** só regista o pagamento: **não** gera lançamento nem movimento de
caixa. Use-o só para o que paga **fora do salário**: as comissões aprovadas entram na
[folha de salários](07-recursos-humanos.md#como-processar-a-folha-de-salários-do-mês) e passam a **Paga** quando a folha é
paga. Uma comissão que já está numa folha processada não tem botões; para a retirar, cancele a folha.

### O que acontece à comissão quando a venda muda

O valor de uma comissão nunca se altera. O que a venda perde fica num **acerto**: uma linha nova, em regra negativa,
marcada **Acerto** na lista e ligada à comissão que corrige. O detalhe da comissão mostra os **Acertos** e a **Comissão
depois dos acertos**.

| O que acontece à venda | Comissão ainda não paga | Comissão já paga, ou numa folha processada |
|---|---|---|
| Cancelada ou anulada | **Cancelada** | Acerto negativo pelo valor que restava |
| Devolução ou nota de crédito | Acerto na proporção do valor creditado (devolver metade tira metade) | O mesmo acerto, descontado na folha seguinte |
| Troca | Acerto da parte devolvida e comissão nova da substituição | O mesmo, com o acerto descontado na folha seguinte |
| Nota de crédito cancelada | Acerto positivo, que repõe a comissão | O mesmo, pago na folha seguinte |

- O acerto de uma comissão por pagar **avança com ela**: aprovar, pagar ou cancelar a comissão faz o mesmo ao acerto.
- O acerto de uma comissão já paga nasce **Aprovado** e entra na primeira folha a processar. Se o vendedor acertar contas
  por fora, abra o acerto e clique **Marcar como regularizado**. Um acerto não se cancela.
- Uma comissão paga por uma folha anterior a Dezembro de 2026 ainda aparece **Aprovada**. Antes de devolver ou anular a
  venda, veja [o que fazer](07-recursos-humanos.md#como-processar-a-folha-de-salários-do-mês).
- Os acertos só abatem **comissões**, nunca o salário: ver
  [a folha do mês](07-recursos-humanos.md#como-processar-a-folha-de-salários-do-mês).

### Como criar um cliente

**Antes de começar:** permissão de criar clientes (Administrador, Gestor) e o **NUIT** do cliente (9 dígitos; não há
dois clientes com o mesmo NUIT na empresa).

1. Em **Vendas & POS › Clientes**, clique **Novo Cliente**.
2. **Informações Gerais:** **Tipo de Cliente** (Pessoa Física, Pessoa Jurídica, Revendedor), **Nome / Razão Social**,
   **NUIT**, **BI (opcional)**, **Email**, **Telefone**, **Categoria** (Novo, Regular, VIP), **Estado** (Activo,
   Inactivo, Suspenso), **Observações**.
3. **Condições Comerciais:** **Dias de Pagamento** (ex.: 30) e **Limite de Crédito (MT)** (0 = sem limite). O limite
   **não bloqueia**: acima dele o documento é emitido com um aviso.
4. **Endereço Principal** (de faturação): **Rua / Avenida**, **Número**, **Bairro**, **Cidade**, **Província**.
5. **Guardar Cliente** → «Cliente criado com sucesso!» e volta à lista.

<!-- captura: 04-vendas-e-pos/clientes.png | /clientes -->
![Lista de clientes](img/04-vendas-e-pos/clientes.png)

### Como consultar, editar ou desactivar um cliente

1. Em **Clientes**, pesquise por nome, NUIT, email ou código, ou filtre por **Tipo**, **Estado** e **Categoria**. O
   nome abre a ficha: **Informações** (contactos, **Crédito** com **Limite** e **Utilizado**, observações),
   **Endereços** e **Contactos**.
2. **Editar** › alterações › **Guardar Alterações**.
3. **Desactivar Cliente** na ficha (ou **Desactivar** na linha; só em cliente **Activo** ou **Suspenso**) abre
   **Desactivar Cliente**: **Motivo (opcional)** até 500 caracteres (fica no histórico) › **Confirmar Desactivação**
   (ou **Voltar**) → «Cliente desactivado com sucesso.».

**Resultado e regras**
- O cliente desactivado fica **Inactivo**, sai da lista e de todas as escolhas de cliente; documentos antigos mantêm o
  nome. **Não se desfaz pelos ecrãs** (deixa de ter ficha). Para pôr um cliente de lado por algum tempo, use **Editar**
  › **Estado** **Suspenso** ou **Inactivo** — continua na lista (filtro **Estado**) e volta a **Activo** pelo mesmo
  **Editar**.
- Só clientes **Activos** aparecem em novas faturas, notas de débito, encomendas e vendas a crédito no POS. **Inactivo**
  ou **Suspenso** não compra a crédito (POS, factura ou conversão de encomenda); a pronto, sim.
- Um cliente com facturas por pagar não se desactiva (dívida = facturas em aberto: total menos o pago e as notas de
  crédito emitidas).

Para saber quanto o cliente deve, veja as facturas dele em **Faturas**, ou a **Dívida Total** e os maiores devedores em
**Relatórios de Clientes** (`/clientes/relatorios`), que contam pelas facturas em aberto.

<!-- captura: 04-vendas-e-pos/cliente-detalhe.png | /clientes >primeiro -->
![Ficha de cliente](img/04-vendas-e-pos/cliente-detalhe.png)

### Como ver e exportar o histórico de um cliente

1. Abra `/clientes/historico` e, na coluna **Clientes** (os primeiros 100, por ordem alfabética), clique no cliente.
2. A tabela mostra **Data**, **Tipo**, **Referência**, **Descrição**, **Valor** e **Estado**, da mais recente para a
   mais antiga (até 100).
3. **CSV** ou **XLSX** exporta **todas** as transacções do cliente.

**O que entra** (uma linha no mesmo momento; as linhas nunca se alteram nem se apagam):

| Quando | Tipo | Descrição | Estado |
|---|---|---|---|
| Emissão de Factura-Recibo ou Factura (POS, **Faturas**, troca, conversão de encomenda) | **VENDA** | «Factura-Recibo …» / «Factura …» | **Concluído** (FR) / **Pendente** (Factura por pagar) |
| Pagamento de uma factura em Faturação (cada recebimento é linha nova; a da factura não muda) | **PAGAMENTO** | «Recebimento da factura …» | **Concluído** |
| Desactivação com motivo (gravada, mas o cliente já não aparece na coluna **Clientes**) | **Ajuste** | «Cliente desactivado. Motivo: …» | — |

Não entram notas de crédito e de débito, anulações e devoluções, nem documentos anteriores a esta versão.

<!-- captura: 04-vendas-e-pos/clientes-historico.png | /clientes/historico -->
![Histórico de Transacções](img/04-vendas-e-pos/clientes-historico.png)

## Estados

**Venda**

| Estado | Significado | Pode passar a | Quem |
|---|---|---|---|
| Rascunho | Em preparação. | Pendente (**Submeter**), Cancelada | Submeter: Administrador, Gestor, Operador. Cancelar: Administrador, Gestor |
| Pendente | Registada (vendas manuais e POS antigas). | Confirmada (**Confirmar**), Faturada, Cancelada | Idem |
| Confirmada | Aceite. | Em Preparação, Faturada, Cancelada | Cancelar: Administrador, Gestor |
| Em Preparação | A preparar para entrega. | Faturada, Cancelada | Cancelar: Administrador, Gestor |
| Faturada | Com fatura (venda POS com crédito; venda convertida de encomenda). | Concluída; Devolvida (só sem documento fiscal); Cancelada (venda POS, só por **Anular venda**) | Anular: Administrador, Gestor |
| Concluída | Terminada (venda POS paga). | Cancelada, só por **Anular venda** | Administrador, Gestor |
| Cancelada · Devolvida | Anulada · mercadoria devolvida. | — (finais) | — |

As acções disponíveis são **Submeter**, **Confirmar**, **Cancelar Venda** e **Anular venda**; o POS e a conversão de
encomendas criam as vendas já no estado final.

**Sessão POS:** **Aberta** (a vender) → **Fechada** (**Fechar Sessão**, ou ao fechar ou cancelar o caixa; Administrador,
Gestor, Operador) ou **Suspensa** (pausa; volta a Aberta ou fecha com o caixa). **Fechada** é final.

**Encomenda** (todas as acções: Administrador, Gestor)

| Estado | Significado | Pode passar a |
|---|---|---|
| Rascunho | Criada; pode ser editada. | Confirmada (**Confirmar**), Cancelada (**Cancelar Encomenda**) |
| Confirmada | Aceite; stock reservado. | Concluída (**Converter em Venda**), Parcialmente Entregue, Cancelada |
| Parcialmente Entregue | Parte entregue. | Concluída (**Converter em Venda**), Cancelada |
| Concluída | Convertida em venda. | — (final) |
| Cancelada | Anulada; reserva libertada; sai da listagem. | — (final) |

**Fatura** (acções em [capítulo 6](06-faturacao-caixa-tesouraria.md)): **Emitida** (estado inicial) → Paga, Parcialmente
Paga, Vencida, Cancelada · **Parcialmente Paga** → Paga, Vencida · **Vencida** (passou o vencimento sem pagamento
total) → Paga, Parcialmente Paga, Cancelada · **Paga** e **Cancelada** são finais.

**Nota de crédito e nota de débito:** **Emitida** (inicial) → **Liquidada** (valor acertado com o cliente) ou
**Cancelada** — ambas finais. Administrador, Gestor, Financeiro (na nota de débito, **Liquidar** e **Cancelar** no
detalhe).

**Devolução** (Administrador, Gestor): **Pendente** → **Aprovada** (**Aprovar**) ou **Rejeitada** (**Rejeitar**, final)
· **Aprovada** → **Processada** (**Processar** ou **Criar Troca**; stock recebido e crédito tratado, final).

**Comissão** (Administrador, Gestor): **Pendente** (calculada na venda) → **Aprovada** (**Aprovar**) ou **Cancelada**
(**Cancelar comissão**, ou automaticamente se a venda for cancelada ou anulada) · **Aprovada** → **Paga** (folha de
salários paga, ou **Marcar como paga**) ou **Cancelada** · **Paga** e **Cancelada** são finais: o que a venda perder
depois entra num [acerto](#o-que-acontece-à-comissão-quando-a-venda-muda).

**Cliente** (Administrador, Gestor)

| Estado | Pode passar a |
|---|---|
| Activo | Inactivo (**Desactivar Cliente** ou **Editar**), Suspenso (**Editar**) |
| Suspenso | Inactivo (**Desactivar Cliente** ou **Editar**), Activo (**Editar**) |
| Inactivo | Activo (**Editar**) — só se ficou Inactivo por **Editar**; desactivado com **Desactivar Cliente**, sai da lista e não volta pelos ecrãs |

## Erros frequentes

| Mensagem mostrada | Porquê | O que fazer |
|---|---|---|
| Para emitir documentos fiscais é preciso confirmar o endereço de e-mail da conta — um documento fiscal é irreversível e tem efeito para terceiros. … | A conta ainda não confirmou o e-mail. | Abra a ligação de confirmação (o aviso no painel reenvia-a). Se já confirmou, termine a sessão e entre de novo. |
| Sem permissão para esta operação | O perfil não tem a permissão (ex.: Financeiro a vender no POS, Operador a cancelar uma venda). | Peça a um Administrador ([Plataforma e Administração](11-plataforma-e-administracao.md)). |
| Stock insuficiente de «‹produto›»: disponível …, pedido …. | Não há stock no armazém para a quantidade do carrinho. | O POS volta ao carrinho e assinala a linha («Stock insuficiente: só há … disponível. Reduza a quantidade ou remova.»): reduza a quantidade, retire o produto ou dê entrada em [Inventário](03-inventario.md). |
| Stock disponível insuficiente. Disponível: …, solicitado: …. | Ao confirmar uma encomenda, a localização não tem stock livre para reservar. | Outra localização, ou entrada de stock. |
| Nenhum armazém activo encontrado. Crie pelo menos um armazém no módulo de stock. | A empresa não tem armazém activo. | Crie um em [Inventário](03-inventario.md). |
| Sessão de caixa … não está aberta | A sessão de caixa do POS foi fechada. | Abra o caixa e volte ao POS. |
| Uma venda a crédito exige um cliente identificado (não o Consumidor Final). | **Crédito** sem cliente, ou com o Consumidor Final. | Escolha o **Cliente \***. |
| Em falta: MT … / O excesso só pode ser troco em dinheiro. / Valor inválido: positivo, até 2 casas decimais. | Pagamentos não cobrem o total, passam dele num meio sem troco, ou valor mal escrito. | Acerte as linhas; **Pagar** só fica disponível com a soma certa. |
| O cliente … passa a ter … MT de crédito utilizado, acima do limite de crédito de … MT. | Aviso, não erro: o documento foi emitido acima do limite. | Decida com o gestor se continua a vender a crédito. |
| Um cliente suspenso ou inactivo não pode comprar a crédito. Reactive o cliente ou receba a pronto. | Crédito, fatura ou conversão de encomenda para cliente Suspenso ou Inactivo. | Reactive em **Editar** ou receba a pronto. |
| A venda … tem documento fiscal: use «Anular venda» (nota de crédito total) ou registe uma devolução. | Tentou cancelar ou dar como devolvida uma venda com documento fiscal (do POS ou convertida de encomenda). | Venda POS: **Anular venda**. Venda de encomenda: nota de crédito ou devolução. |
| A venda VND/… no estado FATURADA não se cancela directamente: só uma nota de crédito a desfaz. | **Cancelar Venda** numa venda **Faturada** ou **Concluída** sem documento fiscal (ex.: venda POS antiga). | Já não se cancela pelos ecrãs; fale com o Financeiro. |
| … é um cliente técnico do POS e não pode ser alterado nem desactivado. | Editar ou desactivar o Consumidor Final. | Nada a fazer: é do sistema. |
| Existem N vendas pendentes. Feche-as antes de encerrar a sessão. / Existem N vendas pendentes nas sessões POS deste caixa. Conclua-as ou anule-as antes de encerrar o caixa. | Vendas Pendentes na sessão POS, ou nas sessões POS do caixa a fechar ou cancelar. | Confirme-as em `/vendas` e volte a fechar. |
| Para pagar em numerário é necessário ter uma sessão de caixa aberta. Abra o caixa em Caixa › Abertura antes de pagar em numerário. | Anulação com parte em dinheiro sem caixa aberto em seu nome. | Abra o seu caixa e volte a anular. |
| Não tem permissão para operar o caixa: a devolução em dinheiro não é possível. / Não tem permissão para movimentar contas bancárias: a devolução por cartão ou carteira móvel não é possível. | A anulação devolveria dinheiro por um meio que o perfil não movimenta. | Peça a anulação a quem tenha a permissão. |
| A factura da venda … já tem a nota de crédito …: a anulação total creditá-la-ia duas vezes. | O documento já tem uma nota de crédito. | Corrija o resto por [nota de crédito](#como-emitir-uma-nota-de-crédito). |
| O saldo em aberto da factura … (…) é inferior ao valor a compensar da nota de crédito (…). | Anulação de venda com crédito cuja factura já recebeu pagamentos. | Trate em Faturação (nota de crédito e devolução do pago). |
| A factura … (…) já tem … creditados: uma nota de crédito de … excede o total. | A nota, somada às emitidas, passa do total. | Reduza ao saldo mostrado em **Factura a creditar**. |
| Série activa para tipo "…" no ano … não encontrada. Crie a série … primeiro. | Sem numeração para esse tipo no ano da data. | Veja as séries no [capítulo 6](06-faturacao-caixa-tesouraria.md) e confirme a data de emissão. |
| Data de vencimento não pode ser anterior à data de emissão | Datas trocadas. | Corrija a **Data de vencimento**. |
| O desconto não pode exceder o valor da linha (quantidade × preço). | Numa fatura, nota de crédito ou nota de débito, o **Desconto (MT)** da linha é maior do que quantidade × preço. | Corrija o desconto (é um valor em MT, não uma percentagem). |
| Indique o motivo de isenção (IVA a 0%). / A linha N tem IVA a 0%: indique o motivo de isenção ou de não sujeição. | Linha a 0 % sem motivo de isenção. | Preencha o **Motivo de isenção**. |
| O período … já tem o IVA apurado ou declarado: não aceita documentos nem movimentos nas contas de IVA. … | Emitir um documento fiscal (mesmo só com linhas a 0 %), ou cancelar/anular algo que mexe em IVA, com data num período já apurado. | Use uma data de um período por apurar, ou estorne o apuramento em Contabilidade. |
| Há campos por corrigir acima — a encomenda não foi criada. | Falta cliente, produto ou quantidade válida. | Corrija os campos a vermelho. |
| Só é possível converter encomendas confirmadas em venda. | A encomenda já não está Confirmada. | Actualize a página e veja o estado. |
| NUIT deve ter exactamente 9 dígitos / NUIT inválido — deve ter 9 dígitos não repetidos | NUIT incompleto ou inválido. | Confirme o NUIT com o cliente. |
| Cliente tem … MT em facturas por pagar | Desactivar cliente com facturas em aberto. | Registe pagamentos (ou notas de crédito) antes. |
| Sem factura de origem não há nota de crédito: a devolução não pode ter reembolso. | **Reembolso ao cliente** sem venda com factura. | Escolha a venda com factura; sem ela, só entrada de stock. |
| ‹produto› não consta da factura … / ‹produto›: o preço … não é o facturado na … | Item fora da factura, ou preço diferente do facturado. | Devolva só itens da factura, ao preço dela (o ecrã pré-preenche). |
| ‹produto›: só N de M facturados na … ainda não foram creditados. | Quantidade acima do facturado não creditado (verifica-se também ao processar). | Reduza; além disso, só nota de crédito manual. |
| A factura escolhida não é a da venda … | A factura não pertence à venda. | Escolha a venda e deixe o sistema usar a factura dela. |
| Esta devolução reembolsa o cliente em dinheiro: abra uma sessão de caixa antes de a processar. | Reembolso sem caixa aberto em seu nome. | Abra o caixa e volte a **Processar**. |
| Esta troca movimenta dinheiro na gaveta: abra uma sessão de caixa … | Diferença da troca em dinheiro sem caixa aberto. | Abra o caixa ou, se o cliente paga, outro meio. |
| A nota de crédito … da devolução … está CANCELADA: … / … está LIQUIDADA: … | A nota de crédito da devolução já não tem crédito para usar. | Fale com o Financeiro: corrige-se em Faturação. |

## Perguntas frequentes

**Enganei-me numa fatura. Posso corrigi-la?** Não directamente: [nota de crédito](#como-emitir-uma-nota-de-crédito) para o
que estava a mais e, se for o caso, nova fatura ou [nota de débito](#como-emitir-uma-nota-de-débito) para o que ficou por
cobrar.

**Preciso de emitir uma fatura para uma venda do POS?** Não. A venda já emitiu a Factura-Recibo ou a Factura; outra
fatura duplicaria a receita.

**Onde estão as cotações e as proformas?** Em [Faturação, Caixa e Tesouraria](06-faturacao-caixa-tesouraria.md).
