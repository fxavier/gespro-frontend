# 12. Casos práticos — um mês na vida de uma empresa

> **Para quem:** todos os perfis · **Onde:** atravessa todos os módulos · **Pré-requisito:** ter lido
> [Primeiros passos](00-primeiros-passos.md)

## Para que serve

Os capítulos 0 a 11 explicam cada módulo, ecrã e tarefa. Este capítulo mostra **como se encadeiam**: segue a
Ferragens Boa Obra durante o primeiro mês no GestPro, com os saldos a passar de um caso para o seguinte, para
que possa reproduzir tudo numa conta de teste e confirmar que obtém os mesmos números.

Cada caso tem: **Situação e quem faz** → **Passos** (cada um liga à tarefa detalhada; os cliques e campos estão
lá) → **Resultado** (o que o sistema fez sozinho e os saldos) → **Confirmar**.

> **Os valores são de exemplo.** Nomes, NUIT e pessoas são fictícios. Os preços de venda são **sem IVA**: o IVA
> de 16 % soma-se por linha, arredondado a 2 casas.

## A empresa do exemplo

| Item | Valor no exemplo |
|---|---|
| Empresa | Ferragens Boa Obra, Lda · NUIT 400500600 · Maputo Cidade · plano **Profissional** · Regime de IVA **Normal** |
| Pessoas | Sérgio Cossa (**ADMIN**) · Ana Mabunda (balcão e armazém, **OPERADOR**) · Carlos Nhantumbo (**FINANCEIRO**) |
| Armazém | `ARM-01` — Armazém Central (tipo Armazém) |
| Banco | BCI, conta à ordem · carteira M-Pesa da empresa |
| Fornecedor | `FOR-0001` Cimentos do Índico, SA · NUIT 400100200 · 30 dias |
| Cliente empresarial | Construções Machava, Lda · NUIT 400300400 · 30 dias · limite 500 000 MT |

| SKU | Produto (categoria «Materiais de construção») | Unid. | Compra (MT) | Venda s/ IVA (MT) | IVA | Stock mínimo |
|---|---|---|---:|---:|---|---:|
| CIM-50 | Cimento Portland 50 kg | Unidade | 520,00 | 650,00 | 16 % | 40 |
| VAR-12 | Varão de aço 12 mm (12 m) | Unidade | 380,00 | 480,00 | 16 % | 100 |
| TIN-20 | Tinta plástica branca 20 L | Unidade | 2 900,00 | 3 600,00 | 16 % | 10 |

**Mapa do mês (Outubro de 2026)**

| Dia | Caso | Quem |
|---|---|---|
| 1 | [1 — Pôr a empresa a funcionar](#caso-1--pôr-a-empresa-a-funcionar) | ADMIN |
| 2 | [2 — Comprar e dar entrada no stock](#caso-2--comprar-e-dar-entrada-no-stock) | ADMIN + OPERADOR |
| 3 | [3 — Um dia de balcão (POS + caixa)](#caso-3--um-dia-de-balcão-pos--caixa) | OPERADOR (+ ADMIN para anular) |
| 6 | [4 — Venda empresarial com proposta](#caso-4--venda-empresarial-com-proposta) | FINANCEIRO + OPERADOR |
| 7 | [5 — Entregar ao cliente](#caso-5--entregar-ao-cliente) | OPERADOR |
| 10 | [6 — Pagar a um fornecedor](#caso-6--pagar-a-um-fornecedor) | FINANCEIRO |
| 15 | [7 — Ver a tesouraria das próximas semanas](#caso-7--ver-a-tesouraria-das-próximas-semanas) | FINANCEIRO |
| 31 | [8 — Contagem de stock e reposição](#caso-8--contagem-de-stock-e-reposição) | OPERADOR |
| 31 | [9 — Salários do mês](#caso-9--salários-do-mês) | FINANCEIRO (+ ADMIN nas comissões) |
| 31+ | [10 — Fecho do mês](#caso-10--fecho-do-mês) | FINANCEIRO + ADMIN |

---

## Caso 1 — Pôr a empresa a funcionar

**Situação:** a empresa começa hoje. Antes de vender, precisa da conta, dos dados fiscais, dos colegas, do banco,
do armazém e do catálogo. **Quem faz:** Sérgio (ADMIN).

1. **Registar a empresa** em `/registo` (NUIT, Província, e-mail, palavra-passe com 10+ caracteres, plano
   **Profissional**) → [Como criar a conta da sua empresa](00-primeiros-passos.md#como-criar-a-conta-da-sua-empresa).
2. **Confirmar o e-mail** (ligação válida 24 h). Sem isto **não cria utilizadores, não emite documentos fiscais nem
   vende no POS** → [Como confirmar o endereço de e-mail](00-primeiros-passos.md#como-confirmar-o-endereço-de-e-mail-e-reenviar-a-ligação).
3. **Dados da empresa**: Regime de IVA **Normal**, Morada e Contactos — são o cabeçalho das facturas
   → [Como alterar os dados da empresa](11-plataforma-e-administracao.md#como-alterar-os-dados-da-empresa-e-a-configuração-fiscal).
4. **Colegas** → [Como criar um utilizador](11-plataforma-e-administracao.md#como-criar-um-utilizador-convite-ou-palavra-passe-atribuída):
   Ana (`ana@boaobra.co.mz`, **Convite por e-mail**, OPERADOR) e Carlos (`carlos@boaobra.co.mz`, **Definir
   palavra-passe agora**, FINANCEIRO — anote a palavra-passe provisória antes de **Já anotei — concluir**: não volta a
   ser mostrada). Se a Ana tentar entrar antes de concluir o convite, vê «O seu convite ainda não foi concluído. …»
   ([Como entrar pela primeira vez por convite](00-primeiros-passos.md#como-entrar-pela-primeira-vez-por-convite)).
   Mudanças de função fazem-se depois em **Editar › Papéis**
   ([Como mudar os papéis](11-plataforma-e-administracao.md#como-mudar-os-papéis-de-um-utilizador)).
   *Limites do plano* (contam os **activos**): Profissional 15 utilizadores e 5 armazéns; Básico 3 e 1 — chegaria à
   justa aqui ([Como consultar a subscrição](11-plataforma-e-administracao.md#como-consultar-a-subscrição)).
5. **Banco e M-Pesa**: BCI com Tipo **Corrente**, M-Pesa com **Carteira móvel (M-Pesa, e-Mola)**, moeda MZN, **cada
   uma na sua própria subconta PGC** — duas contas na mesma conta PGC bloqueiam a reconciliação
   → [Como criar uma conta bancária](05-contabilidade.md#como-criar-desactivar-ou-reactivar-uma-conta-bancária).
6. **Meios de pagamento do POS**: Cartão e Transferência → BCI; M-Pesa → carteira M-Pesa
   → [Como configurar as contas dos meios de pagamento do POS](05-contabilidade.md#como-configurar-as-contas-dos-meios-de-pagamento-do-pos).
7. **Séries** (`/faturacao/series`): `FAT/2026`, `FR/2026`, `NC/2026`, `ND/2026`, `PRO/2026`, `COT/2026` activas. Quem
   continua a numeração de outro sistema ajusta o **Número inicial** agora, antes do primeiro documento
   → [Séries de documento e numeração](06-faturacao-caixa-tesouraria.md#séries-de-documento-e-numeração).
8. **Armazém** `ARM-01` «Armazém Central», tipo **Armazém** — não se edita depois de criado
   → [Como criar uma localização](03-inventario.md#como-criar-uma-localização).
9. **Categoria** «Materiais de construção» — sem uma categoria o produto não grava
   → [Como criar uma categoria de produto](03-inventario.md#como-criar-uma-categoria-de-produto).
10. **Os três produtos** do catálogo (Taxa de IVA 16 % já vem escolhida) → [Como criar um produto](03-inventario.md#como-criar-um-produto).
11. **Cliente** Construções Machava: **Pessoa Jurídica**, Dias de Pagamento 30, Limite de Crédito 500 000
    → [Como criar um cliente](04-vendas-e-pos.md#como-criar-um-cliente).
12. **Fornecedor** Cimentos do Índico: Código `FOR-0001` (escrito por quem regista, não se altera depois), Dias para
    Pagamento 30 → [Como registar um fornecedor](02-fornecedores-e-servicos.md#como-registar-um-fornecedor).

**Resultado:** o registo criou o exercício 2026 com 13 períodos **Abertos**, o plano PGC-NIRF, os nove diários, as
séries do ano, os cinco papéis de sistema e o cliente técnico **Consumidor Final** (`CF-000000`).

**Confirmar:** o Dashboard já não mostra **Endereço de e-mail por confirmar** · Ana e Carlos **Activos** em
**Gerir Utilizadores** · o período do mês **Aberto** em **Exercícios** · os três SKU **Activos**, com o separador
**Stock** a dizer «Sem stock registado em nenhuma localização.» (ainda não houve compras).

---

## Caso 2 — Comprar e dar entrada no stock

**Situação:** armazém vazio. Comprar 200 sacos de cimento e 300 varões à Cimentos do Índico (e 30 latas de tinta a
outro fornecedor, cuja compra não se segue aqui). **Quem faz:** Ana (requisição, recepção, entrada) e Sérgio
(cotação e pedido). O circuito com dois fornecedores a cotar está no
[capítulo 1](01-compras.md#como-adjudicar-uma-cotação); aqui segue-se o caminho curto.

1. **Ana — requisição** (Prioridade **Alta**, «Loja», «Abertura de stock inicial da loja»): 200 × 520,00 + 300 × 380,00
   = **218 000,00 MZN** estimados → **Guardar Requisição** → **Submeter para Aprovação**. Sem circuito configurado
   fica logo **Aprovada** (com circuito, **Em Aprovação**) → [Como criar uma requisição](01-compras.md#como-criar-uma-requisição-de-compra).
2. **Sérgio — cotação** à Cimentos do Índico, validade +7 dias → **Enviar aos fornecedores**
   → [Como criar um pedido de cotação](01-compras.md#como-criar-um-pedido-de-cotação-rfq).
3. **Resposta**: 520,00 e 380,00, **Prazo de entrega (dias)** 3, «30 dias após factura» → **Adjudicar**
   → [Como registar a resposta](01-compras.md#como-registar-a-resposta-de-um-fornecedor) · [Como adjudicar](01-compras.md#como-adjudicar-uma-cotação).
4. **Converter em pedido** → [Como converter](01-compras.md#como-converter-uma-requisição-aprovada-em-pedido-de-compra):
   CIM-50 200 × 520,00 = 104 000,00 · VAR-12 300 × 380,00 = 114 000,00 · **Subtotal 218 000,00 · IVA 34 880,00 ·
   Total 252 880,00**.
5. **Enviar pedido** → **Confirmar pedido** → **Marcar em trânsito**
   → [Como acompanhar um pedido](01-compras.md#como-enviar-confirmar-e-acompanhar-um-pedido-de-compra).
6. **Ana — recepção** em `ARM-01`, guia do fornecedor, quantidades 200 e 300 → pedido **Recebido**
   → [Como registar a recepção](01-compras.md#como-registar-a-recepção-de-mercadoria).
7. **Ana — entrada no stock**, um movimento por produto (Tipo de documento **Recebimento de compra**, Nº = guia):
   200 CIM-50, 300 VAR-12 e 30 TIN-20. É necessário porque os itens de Compras não ficam ligados ao catálogo — a
   recepção mostra-os «sem produto (não entra em stock)» → [Como dar entrada de stock](03-inventario.md#como-dar-entrada-de-stock).

**Resultado:**

- **Contas a Pagar:** conta **Aberta** de **252 880,00** à Cimentos do Índico, «Recepção de mercadoria do pedido …»,
  a vencer **3 dias depois da recepção** (data da recepção + prazo de entrega do pedido, não os 30 dias das condições).
- **Contabilidade** (diário de Compras): D 211 Mercadorias 218 000,00 · D 44311 IVA suportado 34 880,00 / C 421
  Fornecedores c/c 252 880,00. O IVA fica em 44311 (IVA suportado), não deduzido.
- **Stock `ARM-01`:** CIM-50 **200** · VAR-12 **300** · TIN-20 **30**.

**Confirmar:** requisição **Convertida**, cotação **Adjudicada**, pedido **Recebido** · três entradas em
**Movimentações** · os saldos acima no separador **Stock** de cada produto.

---

## Caso 3 — Um dia de balcão (POS + caixa)

**Situação:** primeiro dia de vendas ao público. **Quem faz:** Ana (OPERADOR); o Sérgio (ADMIN) anula uma venda — o
Operador não anula.

1. **Abrir o caixa** com **Fundo Inicial 5 000,00** → sessão `CXS/2026/000001` **Aberta**, movimento **Abertura**
   → [Como abrir o caixa](06-faturacao-caixa-tesouraria.md#como-abrir-o-caixa).
2. **Vender no POS** (a sessão POS abre-se sobre o caixa; **F2** pesquisa, **F10** finaliza)
   → [Como vender no POS](04-vendas-e-pos.md#como-vender-no-pos):

   | # | Cliente | Carrinho | Subtotal | IVA 16 % | Total | Pagamento | Documento |
   |---|---|---|---:|---:|---:|---|---|
   | 1 | Consumidor Final | 10 × CIM-50 + 1 × TIN-20 | 10 100,00 | 1 616,00 | **11 716,00** | Dinheiro: recebido 12 000,00, troco **284,00** | `FR/…` Paga |
   | 2 | Consumidor Final | 20 × VAR-12 | 9 600,00 | 1 536,00 | **11 136,00** | M-Pesa | `FR/…` Paga |
   | 3 | Construções Machava | 50 × CIM-50 | 32 500,00 | 5 200,00 | **37 700,00** | **Crédito** (cliente identificado, nunca o Consumidor Final) | `FAT/…` Emitida, 30 dias |
   | 4 | Consumidor Final | 1 × TIN-20 | 3 600,00 | 576,00 | **4 176,00** | M-Pesa | `FR/…` Paga |

   *Pagamento dividido:* **Adicionar pagamento** acrescenta uma linha em **Dinheiro** pelo valor em falta; só a parte
   em dinheiro entra na gaveta.
3. **Reforço** de 2 500,00, Motivo «Trocos do cofre» → «Reforço registado.»
   → [Como registar uma sangria ou um reforço](06-faturacao-caixa-tesouraria.md#como-registar-uma-sangria-ou-um-reforço).
4. **Anular a venda 4** (cor errada): o Sérgio abre-a em `/vendas` → **Anular venda**, Motivo «Cliente devolveu — cor
   errada». O sistema emite a **nota de crédito** total, regista a devolução de 4 176,00 pelo meio original (carteira
   M-Pesa) e repõe a lata no stock; a Factura-Recibo **não se altera** → [Como anular uma venda POS](04-vendas-e-pos.md#como-anular-uma-venda-pos).
   Uma venda com documento fiscal **só** se desfaz assim (ou por devolução): mudá-la para Devolvida ou Cancelada é
   recusado com «A venda … tem documento fiscal: use «Anular venda» (nota de crédito total) ou registe uma devolução.»
   *Se tivesse sido paga em dinheiro*, a devolução sairia da sessão de caixa **aberta de quem anula** (o Sérgio teria
   de ter a sua), não da gaveta da Ana.
5. **Fechar o caixa** (fecha também a sessão POS). Só o dinheiro conta: 5 000,00 + 11 716,00 + 2 500,00 = **19 216,00**
   esperados. Contagem que bate: 19 × MT 1000 + 2 × MT 100 + 1 × MT 10 + 1 × MT 5 + 1 × MT 1 = 19 216,00 →
   **Diferença 0,00** → **Confirmar Fecho** → [Como fechar o caixa](06-faturacao-caixa-tesouraria.md#como-fechar-o-caixa).

**Resultado — contabilidade** (um lançamento **Lançado** por documento):

| Documento | Débito | Crédito |
|---|---|---|
| FR venda 1 | 111 Caixa 11 716,00 | 711 Vendas 10 100,00 · 44331 IVA liquidado 1 616,00 |
| FR venda 2 | Carteira M-Pesa 11 136,00 | 711 9 600,00 · 44331 1 536,00 |
| FAT venda 3 | 411 Clientes c/c 37 700,00 | 711 32 500,00 · 44331 5 200,00 |
| FR venda 4 | Carteira M-Pesa 4 176,00 | 711 3 600,00 · 44331 576,00 |
| NC anulação 4 | 711 3 600,00 · 44331 576,00 | 411 4 176,00 |
| Devolução 4 | 411 4 176,00 | Carteira M-Pesa 4 176,00 |

Fundo inicial, reforço e contagem ficam na sessão de caixa, sem lançamento. O custo das mercadorias vendidas não
se lança venda a venda: entra no fim do mês, com a regularização de inventário (Caso 10).

**Saldos do dia:** 711 **52 200,00 (C)** · 44331 **8 352,00 (C)** · 411 Construções Machava **37 700,00 (D)** · 111
**11 716,00 (D)** · Stock CIM-50 **140** · VAR-12 **280** · TIN-20 **29** (−1 −1 +1) · comissões **Pendentes** da Ana
nas vendas 1–3 (a da 4 cancelada pela anulação).

**Confirmar:** 3 Factura-Recibo e 1 Factura em **Faturas**, 1 nota em **Notas de Crédito** · sessão `CXS/…`
**Fechada**, Diferença 0,00 · venda 4 **Cancelada**, 1 e 2 **Concluídas**, 3 **Faturada**.

---

## Caso 4 — Venda empresarial com proposta

**Situação:** a Construções Machava pede preço para 100 sacos e 200 varões, aceita, pede proforma e depois a factura;
na entrega, 5 sacos chegam rasgados. **Quem faz:** Carlos (FINANCEIRO) ou um GESTOR; a saída de stock é da Ana —
o Financeiro não movimenta stock.

1. **Cotação** (validade +15 dias, «Entrega em 48 h na obra; pagamento a 30 dias»): CIM-50 100 × 650,00 = 65 000,00 ·
   VAR-12 200 × 480,00 = 96 000,00 · **Subtotal 161 000,00 · IVA 25 760,00 · Total 186 760,00** → **Enviar**
   → [Como criar e enviar uma cotação](06-faturacao-caixa-tesouraria.md#como-criar-e-enviar-uma-cotação).
2. **Aceitar** → **Converter em proforma** (`PRO/…`, Rascunho) → [Como converter em proforma](06-faturacao-caixa-tesouraria.md#como-converter-uma-cotação-em-proforma).
3. Proforma: **Enviar** → **Aceitar** → **Converter em factura**: `FAT/…` de **186 760,00**, **Emitida**, vencimento a
   30 dias → [Como converter em fatura](06-faturacao-caixa-tesouraria.md#como-criar-uma-proforma-e-convertê-la-em-fatura).
4. **Ana — saída de stock** (a factura não mexe no stock): `ARM-01`, Tipo de documento **Venda**, Motivo = n.º da
   factura, 100 × CIM-50 e 200 × VAR-12 → [Como dar saída de stock](03-inventario.md#como-dar-saída-de-stock).
5. **Nota de crédito** pelos 5 sacos (a lista mostra a factura com 186 760,00 por creditar), Motivo **Produto com
   defeito**: 5 × 650,00 = **3 250,00 + 520,00 = 3 770,00** → [Como emitir uma nota de crédito](04-vendas-e-pos.md#como-emitir-uma-nota-de-crédito).
6. **Liquidar** a nota por **Compensação na factura** → factura **Parcialmente Paga**, pendente **182 990,00**
   → [Como liquidar uma nota de crédito](06-faturacao-caixa-tesouraria.md#como-liquidar-uma-nota-de-crédito).
7. **Mais tarde — receber:** no vencimento, transferência de **182 990,00** para o BCI → **Registar pagamento** (valor
   preenchido com o pendente, Forma **Transferência bancária**, Conta **BCI**) → factura **Paga**. Parcial, ficaria
   Parcialmente Paga; sem pagamento, **Marcar como vencida** a partir do dia seguinte ao vencimento. O Operador não
   regista recebimentos → [Como registar o pagamento de uma fatura](06-faturacao-caixa-tesouraria.md#como-registar-o-pagamento-de-uma-fatura).

> **Descontos:** se a proposta tivesse desconto, nenhum pode passar do valor da linha — o formulário recusa com «O
> desconto não pode exceder o valor da linha (quantidade × preço).»

**Resultado:**

| Documento | Débito | Crédito |
|---|---|---|
| Factura | 411 186 760,00 | 711 161 000,00 · 44331 25 760,00 |
| Nota de crédito | 711 3 250,00 · 44331 520,00 | 411 3 770,00 |
| Liquidação por compensação | — (a nota já abateu o crédito) | — |
| Recebimento | Conta do BCI 182 990,00 | 411 182 990,00 |

Cotação e proforma não são documentos fiscais e não lançam nada. Os 5 sacos rasgados **não** voltam ao stock: a nota
de crédito não mexe no stock. **Stock:** CIM-50 140 → **40** · VAR-12 280 → **80**.

**Confirmar:** cotação e proforma **Convertidas** · antes do recebimento, factura **Parcialmente Paga** (Total Pago
3 770,00, Pendente 182 990,00) e nota **Liquidada** · no separador **Detalhes** da factura, o **Hash de
integridade**, e **Descarregar PDF** dá o PDF fiscal · em `/clientes/historico`, uma linha **VENDA** por factura (POS
37 700,00 e esta 186 760,00, ambas **Pendente**) e uma **PAGAMENTO** «Recebimento da factura …» de 182 990,00 — a nota
de crédito não entra no histórico ([Como ver o histórico](04-vendas-e-pos.md#como-ver-e-exportar-o-histórico-de-um-cliente)).

---

## Caso 5 — Entregar ao cliente

**Situação:** os 100 sacos e 200 varões do Caso 4 seguem para a obra, na Machava. **Quem faz:** Ana (OPERADOR);
viatura e motorista já registados.

1. **Nova Entrega**: Código do Cliente `400300400`, Cidade «Matola», Data Agendada amanhã, Prioridade **Alta**, itens
   CIM-50 · 100 · 5 000 kg e VAR-12 · 200 → **Criar Entrega**.
2. Separador **Ações**: Viatura e Motorista → **Guardar Recursos**.
3. **Agendada** → **Em Trânsito** → **Entregue** (Recebedor «Eng.º Tembe», Tipo de Prova **Assinatura**) → **Confirmar
   Entrega**. É aqui que se recolhe a prova dos sacos rasgados que justifica a nota de crédito do Caso 4.

→ [Como criar e acompanhar uma entrega](09-transporte.md#como-criar-e-acompanhar-uma-entrega)

**Confirmar:** entrega **Entregue**, com o separador **Prova de Entrega**.

---

## Caso 6 — Pagar a um fornecedor

**Situação:** a conta a pagar do Caso 2 — **252 880,00** à Cimentos do Índico, «Recepção de mercadoria do pedido …» —
venceu a 5 (3 dias depois da recepção a 2). Paga-se hoje, dia 10, por transferência do BCI. **Quem faz:** Carlos
(FINANCEIRO), o Sérgio ou um GESTOR.

1. Em **Contas a Pagar**, o indicador **Vencidas** conta-a e a linha mostra «5d atraso» (no detalhe, «· 5 dias de
   atraso»). O estado continua **Aberta** — não muda sozinho, por isso o filtro **Estado › Vencida** não a mostra
   → [Como consultar as contas a pagar](02-fornecedores-e-servicos.md#como-consultar-as-contas-a-pagar).
2. **Registar pagamento**: 252 880,00 (preenchido com o restante), **Transferência bancária**, **BCI**, Referência = n.º
   da transferência → [Como registar um pagamento](02-fornecedores-e-servicos.md#como-registar-um-pagamento-a-um-fornecedor).

**Resultado:** «Pagamento registado.», conta **Paga**, lançamento no diário de Banco **D 421 252 880,00 / C conta PGC
do BCI 252 880,00** (**Ver lançamento** na linha do pagamento). **Saldo 421 Cimentos do Índico: 0,00.**

*Variante em numerário* (ex.: 20 000,00): quem paga precisa do **seu próprio caixa aberto**; sai como movimento
**Pagamento** da sessão, a crédito de **111 Caixa** (diário de Caixa), e a conta fica **Parcialmente Paga**. Contas que
não vêm de compras (renda, serviços) criam-se em **Nova conta a pagar** e pagam-se igual
→ [Como criar uma conta a pagar à mão](02-fornecedores-e-servicos.md#como-criar-uma-conta-a-pagar-à-mão).

---

## Caso 7 — Ver a tesouraria das próximas semanas

**Situação:** a meio do mês, o Carlos quer saber se há dinheiro para a renda e a prestação da carrinha nas próximas
12 semanas. **Quem faz:** Carlos (FINANCEIRO).

1. **Compromissos** (só o que o sistema não conhece — facturas, contas a pagar e salários já entram sozinhos e
   contariam duas vezes) → [Como registar um compromisso](06-faturacao-caixa-tesouraria.md#como-registar-um-compromisso):
   Renda do armazém · **Saída** · 35 000,00 · dia 5 do próximo mês · Mensal; Prestação leasing carrinha · **Saída** ·
   22 500,00 · dia 20 do próximo mês · Mensal.
2. **Tesouraria**: Horizonte **90** dias, **Semanal**, Cenário **Base**. Ler **Saldo de abertura** → **Menor saldo
   projectado** → **Primeira ruptura** → tabela de períodos.

**Resultado esperado:** entrada de **182 990,00** na semana do vencimento da factura do Caso 4 (o pendente após a
compensação) e de 37 700,00 no vencimento da factura POS do Caso 3 · saídas mensais de 35 000,00 e 22 500,00 · a conta
a pagar do Caso 2 **já não aparece** (paga no Caso 6) · aviso **Histórico de cobrança insuficiente** (menos de 20
facturas pagas em 180 dias), com o cenário Base na hipótese optimista — esperado numa empresa nova.

> **Saldo de abertura** = saldo **contabilístico** do BCI, não o do extracto. Se o saldo trazido do sistema anterior
> não foi lançado (lançamento manual do contabilista), a projecção pode mostrar uma ruptura que não existe.

**Como agir:** havendo **Primeira ruptura**, ver o cenário **Pessimista** e enviar ao gestor o endereço da página
(os filtros vão nele).

---

## Caso 8 — Contagem de stock e reposição

**Situação:** último dia do mês; um saco rasgou-se no manuseamento. **Quem faz:** Ana (OPERADOR). **Saldo no sistema**
(Casos 2–4): CIM-50 **40** · VAR-12 **80** · TIN-20 **29**.

1. **Nova Contagem** cega (**Sim (saldos ocultos até fecho)**), todas as localizações e produtos → **Abrir Contagem**.
2. **Qtd. Contada**: CIM-50 **39** (−1, 2,5 %) · VAR-12 80 · TIN-20 29.
3. **Reconciliar** → **Concluir** → [Como fazer uma contagem](03-inventario.md#como-fazer-uma-contagem-de-stock-e-acertar-o-stock).

Uma diferença **acima de 5 %** precisa de aprovação: a Ana não a reconcilia, o Sérgio ou um Gestor sim (fica como
aprovador). Uma diferença explicada que **não** deve mexer no stock justifica-se (**Justificar discrepância**) e não é
ajustada.

**Resultado:** saída de 1 × CIM-50, motivo «Ajuste de contagem …», sem lançamento contabilístico. **Stock final:
CIM-50 39 · VAR-12 80 · TIN-20 29.** Em `/stock/reposicao` aparecem **CIM-50 (39 < 40)** e **VAR-12 (80 < 100)**, em
«Armazém Central», com o alerta **Stock Baixo** — ponto de partida de nova requisição (o Caso 2 recomeça).

---

## Caso 9 — Salários do mês

**Situação:** fim de Outubro; 3 colaboradores activos, pagos por transferência. **Quem faz:** Carlos (FINANCEIRO);
o Sérgio (ADMIN) aprova as comissões.

**Antes de começar:** colaboradores **Activos** com o salário base certo · assiduidade registada (horas extra) ·
ausências **aprovadas** (só faltas injustificadas e licenças sem vencimento descontam) · comissões da Ana **aprovadas**
e o e-mail do colaborador igual ao do utilizador vendedor ([Como aprovar uma comissão](04-vendas-e-pos.md#como-aprovar-pagar-ou-cancelar-uma-comissão))
· tabela INSS e escalões IRPS em vigor em **Payroll › Tabelas INSS/IRPS**.

1. **Processar Folha do Mês** (Outubro/2026) → folha **Pendente**. Só se processa a partir do próprio mês: Novembro,
   hoje, seria recusado com «A folha 11/2026 é de um mês futuro: só se processa a partir do próprio mês de
   referência» → [Como processar a folha](07-recursos-humanos.md#como-processar-a-folha-de-salários-do-mês).
2. **Rever** cada recibo; prémios ou adiantamentos por **Adicionar ajuste** enquanto Pendente; salário ou ausência
   corrigidos depois → **Recalcular** (ou processar de novo) → [Como corrigir um recibo](07-recursos-humanos.md#como-corrigir-um-recibo-antes-de-confirmar-recalcular-e-ajustes).
3. **Processar na contabilidade** no dia 31: valores fixos e lançamento de salários
   → [Como confirmar a folha na contabilidade](07-recursos-humanos.md#como-confirmar-a-folha-na-contabilidade).
4. **Pagar** a **2 de Novembro**: **Marcar como paga**, Data do pagamento 2 de Novembro, **Transferência bancária**,
   **BCI** → [Como marcar a folha como paga](07-recursos-humanos.md#como-marcar-a-folha-como-paga).
5. Descarregar os **recibos em PDF** e os mapas **INSS** e **IRPS** (CSV).

**Resultado:**

| Momento | Débito | Crédito |
|---|---|---|
| Processar na contabilidade | 622 (bruto) · 623 (INSS entidade) | 449 (INSS trabalhador + entidade) · 442 (IRPS) · 451 (outros descontos) · 4622 (líquido) |
| Marcar como paga | 4622 (líquido) | Conta PGC do BCI — **111 Caixa** se em numerário |

> **Importante — datas:** o processamento lança no **último dia do mês de referência** (31 de Outubro), seja qual for o
> dia do clique — se Outubro já estiver **fechado**, é recusado sem gravar nada: processe **antes do Caso 10** ou
> reabra o período. O pagamento lança na **Data do pagamento** (entre o processamento e hoje): a 2 de Novembro, fica
> em Novembro e fora da reconciliação de Outubro.

---

## Caso 10 — Fecho do mês

**Situação:** o Carlos (FINANCEIRO) fecha Outubro; só o Sérgio (ADMIN) pode reabrir. A ordem importa — o fecho
verifica todos os impedimentos de uma vez.

```
1 Conferir documentos → 2 Confirmar rascunhos → 3 Fechar caixas → 4 Reconciliar bancos
      → 5 Apurar o IVA → 6 Regularizar o inventário → 7 Balancete → 8 Fechar o período
      → 9 Declarar o IVA à AT
```

1. **Documentos:** todas as facturas e notas do mês têm lançamento (o fecho recusa se faltar algum).
2. **Rascunhos:** **Lançamentos › Estado: Rascunho** → **Confirmar**; um rascunho errado corrige-se com **Editar** ou
   descarta-se com **Anular**, sem estorno → [Como confirmar](05-contabilidade.md#como-confirmar-lançar-um-lançamento) ·
   [Como corrigir ou anular um rascunho](05-contabilidade.md#como-corrigir-ou-anular-um-rascunho).
3. **Caixas:** a da Ana fechou no Caso 3; uma sessão aberta por engano e sem movimentos → **Cancelar sessão**.
4. **Reconciliar o BCI** (período 1–31, saldos do extracto, CSV/XLSX até 5 MB)
   → [Como reconciliar](05-contabilidade.md#como-reconciliar-uma-conta-bancária):

   ```csv
   data;descricao;valor;referencia
   2026-10-10;TRF CIMENTOS DO INDICO;-252880,00;TRF0001234
   2026-10-31;COMISSAO MANUTENCAO CONTA;-350,00;
   ```

   A transferência do Caso 6 surge em **Sugestões** → **Confirmar**. A comissão de 350,00 surge em **Excepções › Banco
   sem contabilização** → **Contabilizar** (conta **6981 Serviços bancários** já preenchida) → confirmar o lançamento →
   **Executar reconciliação**. **Diferença residual 0,00** → **Fechar período**. Os salários (Caso 9) são de Novembro e
   entram na reconciliação de Novembro.
5. **Apurar o IVA** de `2026-10` → [Como apurar o IVA](05-contabilidade.md#como-apurar-o-iva-de-um-período):

   | | MT |
   |---|---:|
   | IVA liquidado — POS (1 616 + 1 536 + 5 200 + 576 − 576) | 8 352,00 |
   | IVA liquidado — factura do Caso 4 menos nota de crédito (25 760 − 520) | 25 240,00 |
   | IVA dedutível | 0,00 |
   | **IVA a pagar (4437)** | **33 592,00** |

   O dedutível é zero porque o IVA da compra do Caso 2 (34 880,00) ficou em 44311 sem a factura do fornecedor. Todos
   os documentos estão a 16 %, por isso não há recusa por pro rata. Descarregue em **Mapas de suporte** o **Suporte
   Declaração Periódica** e os **Mapas de Clientes** e **de Fornecedores** (CSV). **A partir daqui, Outubro não aceita
   mais documentos:** uma factura ou nota com data de Outubro é recusada com «O período 2026-10 já tem o IVA apurado ou
   declarado: não aceita documentos nem movimentos nas contas de IVA. Use uma data de um período por apurar, ou estorne
   o apuramento desse período.»
6. **Regularizar o inventário** de `2026-10` →
   [Como regularizar o inventário](05-contabilidade.md#como-regularizar-o-inventário-custo-das-vendas): na primeira vez,
   em **Regularização de inventário**, **Sistema de inventário** › **Periódico — regularização mensal** › **Guardar**;
   depois, na linha `2026-10`, **Regularizar**. Os itens da compra do Caso 2 não estão ligados ao catálogo, por isso
   CIM-50, VAR-12 e TIN-20 aparecem em **Produtos sem custo conhecido**: declare os preços de compra (520,00, 380,00 e
   2 900,00), **Recalcular** e **Regularizar 2026-10**. O lançamento (Operações, 31/10) passa as compras de 211 para 223 e
   leva o custo das vendas a 6112.
7. **Balancete** de 2026, períodos 10 a 10 → **Balancete equilibrado**; código da conta → **Razão Geral**; **Exportar
   PDF** (ou CSV / Excel) → [Como gerar o Balancete](05-contabilidade.md#como-gerar-o-balancete).
8. **Exercícios** › `2026-10` › **Fechar período**; com «N impedimentos para fechar», resolva-os todos e repita
   → [Como fechar um período](05-contabilidade.md#como-fechar-um-período-mês).
9. **Declarar à AT** depois de entregar: **Marcar declarado** (Data de entrega e Referência) → **Confirmar
   declaração**. **Irreversível:** o período deixa de poder ser reaberto; correcções por regularização num mês seguinte.

**Confirmar:** `2026-10` **Fechado** e `2026-11` **Aberto** em **Exercícios** · apuramento **Apurado** (ou **Declarado
à AT**) · inventário de `2026-10` **Regularizada** · período do BCI fechado com diferença zero · uma factura com data de Outubro é recusada com «O período 2026-10
está fechado e não aceita lançamentos. Para lançar nele, reabra-o em Contabilidade › Exercícios (período 2026-10 →
Reabrir), indicando o motivo.» — e só o Sérgio o pode reabrir.

> **E no fim do ano?** Fechado Dezembro, o Administrador encerra o exercício (resultado apurado no Período 13, abertura
> do ano seguinte), aplica o resultado quando os sócios aprovarem as contas e encerra em definitivo
> → [Como encerrar o exercício](05-contabilidade.md#como-encerrar-o-exercício-fim-do-ano).

---

## Saldos no fim do mês

Só as operações deste capítulo (antes do pagamento dos salários, que é de Novembro, e do recebimento do Caso 4, que
vence em Novembro):

| Conta / item | Saldo | De onde vem |
|---|---:|---|
| 711 Vendas | 209 950,00 (C) | 52 200,00 (Caso 3) + 161 000,00 − 3 250,00 (Caso 4) |
| 44331 IVA liquidado → 4437 IVA a pagar | 33 592,00 (C) | 8 352,00 + 25 240,00, transferido no apuramento (Caso 10) |
| 411 Construções Machava | 220 690,00 (D) | 37 700,00 (POS) + 186 760,00 − 3 770,00 (NC) |
| 421 Cimentos do Índico | 0,00 | 252 880,00 − 252 880,00 (Casos 2 e 6) |
| 211 Mercadorias | 218 000,00 (D) | Caso 2 (sem custo das vendas — 61/32 não é lançado) |
| 44311 IVA suportado | 34 880,00 (D) | Caso 2, não dedutível neste mês |
| 111 Caixa (contabilidade) | 11 716,00 (D) | Venda 1 |
| Carteira M-Pesa | 11 136,00 (D) | 11 136,00 + 4 176,00 − 4 176,00 (Caso 3) |
| BCI | −253 230,00 de movimentos | −252 880,00 (Caso 6) − 350,00 (comissão, Caso 10), mais o saldo de abertura |
| Gaveta de caixa (sessão) | 19 216,00 | Contada e fechada com diferença 0,00 |
| Stock `ARM-01` | CIM-50 39 · VAR-12 80 · TIN-20 29 | Casos 2, 3, 4 e 8 |

*Os salários de Outubro (Caso 9) acrescentam 622/623 contra 449/442/451/4622 com os valores da sua folha; não entram
neste quadro porque dependem dos salários base.*

## Onde cada acção deixa rasto

| Acção | Documento | Stock | Caixa | Contabilidade | Tesouraria |
|---|---|---|---|---|---|
| Recepção de compra (cada recepção) | Conta a pagar (uma por recepção) | — (entrada à mão) | — | 211 + 44311 ↔ 421 | Saída no vencimento |
| Conta a pagar à mão | Conta a pagar | — | — | conta escolhida ↔ 421 | Saída no vencimento |
| Venda POS paga | Factura-Recibo | Saída | Só a parte em dinheiro | 111 / conta do meio ↔ 711 + 44331 | — |
| Venda POS a crédito | Factura | Saída | — | 411 ↔ 711 + 44331 | Entrada no vencimento |
| Anular venda POS | Nota de crédito | Entrada | Saída do dinheiro (sessão de quem anula) | Estorno + devolução | — |
| Reforço / sangria | — | — | Entrada / saída na sessão | — | — |
| Factura (Faturação/Vendas) | Factura | — (saída à mão) | — | 411 ↔ 711 + 44331 | Entrada no vencimento |
| Pagamento de factura | Recebimento | — | Só em numerário (entra na sessão) | caixa/banco ↔ 411 | Sai das entradas previstas |
| Nota de crédito | Nota de crédito | — | Só se devolução em numerário | 711 + 44331 ↔ 411 | Reduz a entrada (se compensada) |
| Cotação / Proforma | — (não fiscal) | — | — | — | — |
| Entrada / saída de stock manual | Movimento | Sim | — | — | — |
| Contagem reconciliada | Movimentos de ajuste | Sim | — | — | — |
| Pagamento a fornecedor | Pagamento | — | Só em numerário | 421 ↔ banco/caixa | Retira a saída |
| Processar/pagar salários | Folha | — | Só se pagar em numerário | Diário de Salários (pagamento: 4622 ↔ banco/caixa) | Saída (payroll processado) |
| Compromisso | — | — | — | — | Entrada/Saída |
| Apurar IVA | Apuramento | — | — | 4433x/4432x ↔ 4435 → 4437/4438 | — |

## Perguntas frequentes

**Posso seguir estes casos numa empresa em produção?** Sim, mas tudo o que se emite é real — no Período de Teste os
documentos são fiscais como quaisquer outros. Para treinar, use uma conta de teste com outro e-mail.

**Os meus totais diferem por alguns centavos.** O GestPro arredonda o IVA **por linha**, a 2 casas (meio para cima), e
soma as linhas, com cálculo exacto (0,5 × 2,01 dá 1,01). Uma calculadora que aplica 16 % ao total pode diferir em
cêntimos; o valor certo é o do documento emitido.

**Porque é que o custo das vendas não aparece no balancete?** As saídas de stock não lançam custo: o custo das
mercadorias vendidas entra no fim do mês, quando regulariza o inventário (Caso 10, passo 6). Antes disso, o balancete do
mês ainda não tem a margem.

**Porque é que a compra do Caso 2 não entrou no stock sozinha?** Os itens de Compras não ficam ligados ao catálogo: a
recepção cria a conta a pagar e o lançamento, a entrada faz-se em **Movimentações** com **Recebimento de compra**.
