# 1. Compras

> **Para quem:** administrador, gestor, operador (consulta: financeiro, leitura) · **Onde:** menu › Compras & Procurement

## Objectivo do módulo

O módulo de Compras leva uma necessidade de compra até à mercadoria no armazém e à dívida ao fornecedor: um colaborador regista uma **requisição** (o quê, porquê, para quando) e submete-a para **aprovação**; a empresa pede preços a vários fornecedores (**cotação**), escolhe o vencedor, converte a requisição num **pedido de compra**, acompanha-o e regista a **recepção**.

O objectivo é que **nenhuma compra aconteça sem justificação, aprovação e rasto**: quem pediu, quem aprovou, a que preço e a que fornecedor.

| | |
|---|---|
| **Que problema resolve** | Compras feitas «de boca» ou por WhatsApp, sem saber quem as autorizou nem se o preço era o melhor. |
| **Quem usa** | Quem precisa do material (Operador) pede; os aprovadores decidem; o Gestor cota e encomenda; a recepção regista-a o Gestor ou o Operador. |
| **O que entra** | A necessidade (itens, quantidades, preço estimado, justificação), as propostas dos fornecedores e as quantidades recebidas. |
| **O que sai** | Requisição aprovada, cotação adjudicada e pedido de compra numerados. Com cada recepção, a conta a pagar ao fornecedor e o lançamento da dívida na contabilidade. A entrada no stock ainda se faz em Inventário (ver *Limites*). |
| **Liga-se a** | [Fornecedores](02-fornecedores-e-servicos.md) (quem vende e as contas a pagar), [Inventário](03-inventario.md) (onde entra a mercadoria), [Contabilidade](05-contabilidade.md) (a dívida ao fornecedor). |

O grupo **Compras & Procurement** só aparece no menu a quem pode consultar Compras; os outros, num endereço de Compras, vêem «Sem permissão».

## Exemplo prático — reabastecer cimento e varão

**Situação:** a Ana Mabunda (Operador) nota que o cimento está a acabar e há uma obra grande a chegar. A Marta Sitoe (Gestor) aprova as requisições da loja e quer comparar dois fornecedores antes de encomendar.

| # | Quem | O quê | Tarefa | Resultado |
|---|---|---|---|---|
| 0 | Administrador ou gestor (uma vez) | Circuito «Requisições — circuito geral», tipo **Requisições de compra**, **Nível 1** «Gerência», 0 a 1 000 000 MT, Quórum **Qualquer um**, aprovadora a Marta | [Configurar circuito](#como-configurar-um-circuito-de-aprovação) | Circuito activo |
| 1 | Ana | Requisição: Prioridade Alta, Departamento Loja, Entrega Desejada daqui a 5 dias, Justificativa «Stock de cimento abaixo do mínimo e obra da Construções Machava confirmada»; Cimento Portland 50 kg · 200 · UN · 520,00 e Varão de aço 12 mm · 300 · UN · 380,00 | [Criar requisição](#como-criar-uma-requisição-de-compra) e submeter | **Valor Total Estimado 218 000,00 MZN**; **Rascunho** → **Em Aprovação** |
| 2 | Marta | **Aprovar…** › **Confirmar aprovação** | [Aprovar](#como-aprovar-ou-rejeitar-uma-requisição) | **Aprovada** (circuito de um nível) |
| 3 | Marta | Cotação: Data de Validade +7 dias, a requisição, convidados a Cimentos do Índico e um segundo fornecedor, os dois itens | [Criar cotação](#como-criar-um-pedido-de-cotação-rfq) e enviar | **Rascunho** → **Enviada** |
| 4 | Marta | Regista as duas propostas (tabela abaixo) | [Registar resposta](#como-registar-a-resposta-de-um-fornecedor) | **Respondida** |
| 5 | Marta | Adjudica à Cimentos do Índico (melhor preço, 3 dias) | [Adjudicar](#como-adjudicar-uma-cotação) | **Adjudicada** |
| 6 | Marta | **Converter em pedido** com essa cotação | [Converter](#como-converter-uma-requisição-aprovada-em-pedido-de-compra) | Pedido em **Rascunho**; requisição **Convertida** |
| 7 | Marta | **Enviar pedido**, **Confirmar pedido**, **Marcar em trânsito** | [Acompanhar](#como-enviar-confirmar-e-acompanhar-um-pedido-de-compra) | **Enviado** → **Confirmado** → **Em Trânsito** |
| 8 | Ana | **Registar recepção** em «Armazém Central (ARM-01)», com o número da guia, 200 e 300 | [Recepção](#como-registar-a-recepção-de-mercadoria) | **Recebido** |
| 9 | Ana | Entrada em [Inventário › Movimentações](03-inventario.md#como-dar-entrada-de-stock), Tipo de documento **Recebimento de compra** e o número da guia — necessária porque os itens do pedido não estão ligados ao catálogo ([Limites](#limites-desta-versão)) | — | Stock em `ARM-01` |

Propostas recebidas (passo 4):

| Fornecedor | Cimento | Varão | Prazo | Condições | Valor total |
|---|---:|---:|---|---|---:|
| Cimentos do Índico | 520,00 | 380,00 | 3 dias | 30 dias após factura | 218 000,00 |
| Segundo fornecedor | 540,00 | 395,00 | 5 dias | 30 dias | 226 500,00 |

Pedido nascido da conversão (passo 6), com Condições de pagamento «30 dias após factura» e Prazo de entrega 3 dias, vindos da proposta vencedora:

| Linha | Qtd | Preço | IVA | Total |
|---|---:|---:|---|---:|
| Cimento Portland 50 kg | 200 | 520,00 | 16 % | 104 000,00 |
| Varão de aço 12 mm | 300 | 380,00 | 16 % | 114 000,00 |
| **Subtotal · IVA · Total** | | | | **218 000,00 · 34 880,00 · 252 880,00** |

**Resultado esperado:** requisição **Convertida**; cotação **Adjudicada**, com «(vencedor)» ao lado da Cimentos do Índico; pedido de 252 880,00 MT **Recebido**; em **Fornecedores › Contas a Pagar**, uma conta **Aberta** de 252 880,00 MT à Cimentos do Índico («Recepção de mercadoria do pedido …»), a vencer 3 dias depois da recepção; no diário de Compras, débito 211 Mercadorias 218 000,00 e débito 44311 IVA suportado 34 880,00 / crédito 421 Fornecedores c/c 252 880,00; e `ARM-01` com 200 sacos e 300 varões.

## Conceitos

| Termo | O que é |
|---|---|
| Requisição de compra | Pedido interno de compra: departamento, prioridade, justificação e itens com preço estimado. Número automático. |
| Prioridade | Baixa, Média, Alta ou Urgente. Serve para ordenar e filtrar. |
| Circuito de aprovação | Regra que diz quem aprova: um ou mais níveis, cada um com faixa de valor, quórum e aprovadores. Um só circuito activo por tipo de documento. |
| Quórum | Quantos aprovadores do nível têm de aprovar: **Qualquer um**, **Todos** ou **Maioria**. Uma rejeição rejeita sempre. |
| Aprovação | Decisão sobre a requisição, nível a nível. A requisição mostra o progresso em «x/y níveis». |
| Cotação (RFQ) | Pedido de preços a um ou mais fornecedores, com os itens a cotar e uma data de validade. |
| Adjudicação | Escolha do vencedor de uma cotação, entre os que responderam. |
| Pedido de compra | Encomenda formal a um fornecedor, com preços, IVA, condições de pagamento, prazo e endereço de entrega. |
| Recepção | Registo da mercadoria que chegou, por item. Cada recepção em que entra mercadoria cria a sua conta a pagar, pelo valor recebido. |

## Ecrãs

| Ecrã | Endereço | Para quê | Perfis |
|---|---|---|---|
| Painel de Compras (sem entrada no menu) | /compras | Indicadores **Requisições abertas**, **Pedidos em andamento**, **Fornecedores activos**, **Total requisições**; botão **Nova Requisição** e atalhos para Requisições, Fornecedores, Pedidos e Serviços | Quem consulta Compras |
| Requisições | /compras/requisicoes | Indicadores **Total de Requisições**, **Pendentes de Aprovação**, **Aprovadas**, **Valor Total em Processo**; pesquisa por número, solicitante ou departamento; filtros **Estado** e **Prioridade**; clique numa linha abre um painel lateral (**Ver detalhe completo**) | Quem consulta Compras |
| Nova Requisição | /compras/requisicoes/novo | Criar uma requisição | Administrador, Gestor, Operador |
| Detalhe da requisição | /compras/requisicoes/‹id› | Separadores **Itens**, **Aprovações**, **Histórico** | Quem consulta Compras |
| Editar requisição | /compras/requisicoes/‹id›/editar | Alterar uma requisição em Rascunho | Administrador, Gestor, Operador |
| Rejeitar requisição | /compras/requisicoes/‹id›/rejeitar | Rejeitar, com motivo | Aprovadores (Administrador, Gestor) |
| Converter em pedido | /compras/requisicoes/‹id›/converter | Criar o pedido a partir da requisição aprovada | Administrador, Gestor |
| Cotações (RFQ) | /compras/cotacoes | Indicadores **Total de cotações**, **Em aberto**, **Com resposta**, **Adjudicadas**; pesquisa por número; filtro **Estado**; coluna **Fornecedores** = respostas / convidados | Quem consulta Compras |
| Nova Cotação | /compras/cotacoes/novo | Criar um pedido de cotação | Administrador, Gestor |
| Detalhe da cotação | /compras/cotacoes/‹id› | Separadores **Fornecedores** (estado do convite, data, prazo, valor) e **Itens** (respostas por item); ao lado Número, Data, Validade, Respostas e Vencedor | Quem consulta Compras |
| Registar resposta | /compras/cotacoes/‹id›/resposta | Proposta de um fornecedor convidado | Administrador, Gestor |
| Adjudicar | /compras/cotacoes/‹id›/adjudicar | Escolher o vencedor | Administrador, Gestor |
| Pedidos de Compra | /compras/pedidos | Indicadores **Total de Pedidos**, **Em Andamento**, **Recebidos**, **Valor Total**; pesquisa por número ou fornecedor; filtro **Estado** | Quem consulta Compras |
| Novo Pedido | /compras/pedidos/novo | Pedido sem passar pela requisição | Administrador, Gestor |
| Detalhe do pedido | /compras/pedidos/‹id› | Separador **Itens** (Qtd., **Recebido**, preço, IVA, subtotal); ao lado condições, entrega e ligações à requisição e cotação | Quem consulta Compras |
| Registar recepção | /compras/pedidos/‹id›/receber | Mercadoria recebida | Administrador, Gestor, Operador |
| Fechar em falta | /compras/pedidos/‹id›/fechar | Fechar um pedido parcialmente recebido, com motivo | Administrador, Gestor |
| Cancelar pedido | /compras/pedidos/‹id›/cancelar | Cancelar, com motivo | Administrador, Gestor |
| Circuitos de aprovação | /compras/configuracoes/circuitos-aprovacao (…/novo, …/‹id›/editar) | Listar, criar, alterar, activar ou desactivar circuitos | Administrador, Gestor |

Endereços antigos que reencaminham: `/procurement/...` (requisições, cotações, pedidos, aprovações, recebimentos); `/compras/recepcao` → Pedidos de Compra; `/compras/orcamentos` → Cotações; `/compras/fornecedores` e `/compras/documentos` → lista de fornecedores.

<!-- captura: 01-compras/painel.png | /compras -->
![Painel de Compras](img/01-compras/painel.png)

<!-- captura: 01-compras/requisicoes-lista.png | /compras/requisicoes -->
![Lista de requisições de compra](img/01-compras/requisicoes-lista.png)

## Tarefas

### Como configurar um circuito de aprovação

**Antes de começar:** perfil Administrador ou Gestor. Sem circuito activo, uma requisição submetida fica aprovada de imediato.

1. Abra **Compras & Procurement › Circuitos de aprovação** › **Novo circuito**.
2. Em **Circuito**: **Nome**; **Tipo de documento** (**Requisições de compra** ou **Pedidos de compra** — ver [Limites](#limites-desta-versão)); **Activo** (um só activo por tipo).
3. Em **Nível 1**: **Nome do nível**, **Valor mínimo (MT)**, **Valor máximo (MT)** e **Quórum**.
4. Em **Aprovadores**, **Adicionar aprovador…** e pesquise por nome ou email (o **X** retira). **Adicionar nível** / **Remover nível** gerem mais níveis.
5. Clique em **Criar circuito** («Circuito «‹nome›» criado.»).

**Como funciona na submissão:** contam os níveis cuja faixa inclui o valor da requisição; fora de todas as faixas, conta só o nível mais alto (nunca há aprovação sem decisão). Os níveis decidem-se por ordem: o seguinte só abre quando o anterior atinge o quórum.

**Editar ou desactivar:** **Editar** › altere (incluindo o interruptor **Activo**) › **Guardar alterações**; ou **Desactivar…** › **Desactivar circuito**. As requisições submetidas a seguir deixam de o usar (sem outro activo do mesmo tipo, ficam aprovadas de imediato). Para reactivar, edite-o.

### Como criar uma requisição de compra

**Antes de começar:** perfil Administrador, Gestor ou Operador.

1. **Requisições** › **Nova Requisição** (também no painel `/compras`).
2. **Informações Gerais:** **Data da Requisição** (hoje), **Prioridade** (por omissão Média), **Departamento** (obrigatório), **Entrega Desejada**, **Justificativa** (obrigatória, 10+ caracteres), **Observações**.
3. **Itens da Requisição:** em cada linha **Descrição do Item**, **Quantidade**, **Unidade** (UN, KG, L, M, M², CX, PC) e **Preço Est. (MZN)**; **Subtotal** e **Valor Total Estimado** são calculados. **Adicionar Item** acrescenta linhas; o caixote do lixo retira (com mais de uma linha).
4. Clique em **Guardar Requisição**.

**Resultado:** «Requisição criada com sucesso!»; a requisição fica em **Rascunho**, com número automático.

> **Dica:** os preços estimados contam — a [conversão em pedido](#como-converter-uma-requisição-aprovada-em-pedido-de-compra) usa-os.

<!-- captura: 01-compras/requisicao-nova.png | /compras/requisicoes/novo -->
![Formulário de nova requisição](img/01-compras/requisicao-nova.png)

### Operações comuns numa requisição

| Operação | Onde | Condição e perfil | Resultado |
|---|---|---|---|
| Consultar | Clique na linha (painel lateral com Solicitante, Departamento, Prioridade, Valor Total, Entrega Desejada e Aprovação) › **Ver detalhe completo**, ou **⋯ › Ver detalhe** | Quem consulta Compras | Detalhe com **Itens** (Descrição, Qtd., Unidade, Preço Est., Subtotal, Valor Total), **Aprovações** (Nível, email, Pendente/Aprovado/Rejeitado, data, observações; sem aprovações: «Nenhum processo de aprovação iniciado.») e **Histórico** («Aprovado por…», «Rejeitado por…», «Aguardando decisão de…») |
| Editar | **Editar** (ou **⋯ › Editar**) › **Guardar Alterações** — campos de **Informações Gerais** | **Rascunho**; Administrador, Gestor, Operador | «Requisição actualizada com sucesso!». O endereço de edição de uma requisição já submetida leva ao detalhe |
| Submeter | **Submeter para Aprovação** (ou **⋯ › Submeter**) | **Rascunho**; Administrador, Gestor, Operador | «Requisição submetida para aprovação com sucesso.» Sem circuito activo → **Aprovada**; com circuito → **Em Aprovação**, com as aprovações do primeiro nível aplicável |
| Cancelar | **Cancelar Requisição** (ou **⋯ › Cancelar**) › **Motivo do cancelamento** (obrigatório, até 500) › **Confirmar Cancelamento** | **Rascunho** ou **Aprovada** (Em Aprovação não se cancela); Administrador, Gestor | «Requisição cancelada.»; **Cancelada**, irreversível |

<!-- captura: 01-compras/requisicao-detalhe.png | /compras/requisicoes >primeiro -->
![Detalhe de uma requisição](img/01-compras/requisicao-detalhe.png)

### Como aprovar ou rejeitar uma requisição

**Antes de começar:** a requisição está **Em Aprovação**, é aprovador do nível em curso com decisão **Pendente** e o perfil permite decidir aprovações (Administrador, Gestor). Os botões só aparecem a quem cumpre tudo isto.

- **Aprovar:** **Aprovar…** › na janela «Aprovar a requisição ‹número›?», **Confirmar aprovação** (**Voltar** desiste). Mensagem «Requisição ‹número› aprovada (nível N).» Se o quórum foi atingido no último nível, passa a **Aprovada**; se há nível seguinte, criam-se as aprovações dele e continua **Em Aprovação**; se falta quórum (por exemplo, **Todos**), espera pelos outros.
- **Rejeitar:** **Rejeitar…** › **Motivo** (obrigatório, até 1000 caracteres; é o que o solicitante lê em **Aprovações**) › **Rejeitar**. «Requisição rejeitada.»; passa a **Rejeitada**. Basta uma rejeição, em qualquer nível, e não se desfaz: se a compra continuar necessária, crie uma nova requisição.

### Como criar um pedido de cotação (RFQ)

**Antes de começar:** perfil Administrador ou Gestor; os fornecedores estão [registados](02-fornecedores-e-servicos.md#como-registar-um-fornecedor).

1. **Cotações (RFQ)** › **Nova Cotação**.
2. **Dados da Cotação:** **Data de Validade** (obrigatória) e, se vier de uma requisição, **Requisição de Compra** (pesquisa por número ou departamento) — é esta ligação que permite depois converter a requisição.
3. **Fornecedores a Convidar:** pesquise por nome, código ou NUIT (o **X** retira). Precisa de pelo menos um para enviar; não se acrescentam depois de criada.
4. **Itens da Cotação:** **Descrição**, **Qtd**, **Unidade** e **Especificações** (opcional); **Adicionar item**. Os itens não vêm da requisição: escreva-os.
5. **Observações** (opcional) › **Criar Cotação**.

**Resultado:** «Cotação criada com sucesso.»; a cotação fica em **Rascunho**.

- **Enviar:** em Rascunho, **Enviar aos fornecedores** — «Cotação enviada aos fornecedores.», passa a **Enviada**. O sistema regista o envio mas não manda emails: faça chegar o pedido pelo meio habitual.
- **Cancelar:** em Rascunho, Enviada ou Respondida, **Cancelar cotação** e confirme — «Cotação cancelada.», **Cancelada** (irreversível; deixa de aceitar respostas e adjudicação).

<!-- captura: 01-compras/cotacoes-lista.png | /compras/cotacoes -->
![Lista de cotações](img/01-compras/cotacoes-lista.png)

<!-- captura: 01-compras/cotacao-nova.png | /compras/cotacoes/novo -->
![Formulário de nova cotação](img/01-compras/cotacao-nova.png)

### Como registar a resposta de um fornecedor

**Antes de começar:** cotação **Enviada** ou **Respondida**; perfil Administrador ou Gestor.

1. No separador **Fornecedores**, **Registar resposta** na linha do fornecedor.
2. **Preços por item:** **Preço unitário** em MZN. **Condições:** **Prazo de entrega (dias)** (obrigatório) e **Condições de pagamento**.
3. Clique em **Registar resposta**.

**Resultado:** «Resposta registada.»; o fornecedor passa a **Respondida**, com o valor total da proposta (Σ preço × quantidade, sem IVA); com a primeira resposta, a cotação passa a **Respondida**. Registar de novo abre os valores anteriores e substitui-os.

### Como adjudicar uma cotação

**Antes de começar:** cotação **Respondida**; perfil Administrador ou Gestor.

**Adjudicar** › **Fornecedor vencedor** (só os que responderam, com valor e prazo) › **Adjudicar**. «Cotação adjudicada.»; a cotação fica **Adjudicada** e o vencedor com «(vencedor)» em **Fornecedores**.

### Como converter uma requisição aprovada em pedido de compra

**Antes de começar:** requisição **Aprovada** com pelo menos uma cotação **Adjudicada** ligada a ela; perfil Administrador ou Gestor.

1. No detalhe da requisição, **Converter em pedido**.
2. Em **Cotação adjudicada**, escolha a cotação (número, vencedor, valor, prazo; com uma só, já vem escolhida) e clique em **Converter em pedido**.

**Resultado:** «Pedido ‹número› criado em rascunho.» e abre o pedido:
- **Fornecedor:** o vencedor; **Itens:** os da requisição, com os **preços estimados da requisição** (não os da proposta);
- **IVA:** a taxa do produto, se o item estiver ligado a um; senão 16%;
- **Condições de pagamento** e **Prazo de entrega:** os da proposta vencedora (na falta, «30 dias» e 30 dias); **Entrega prevista** = hoje + prazo; **Endereço de entrega:** «A definir».

A requisição passa a **Convertida**; o pedido mostra **Ver requisição** e **Ver cotação**. Sem cotação adjudicada, o ecrã mostra «Sem cotações adjudicadas» e **Voltar à requisição**.

### Como criar um pedido de compra

Para encomendar sem requisição (por exemplo, reposição combinada com o fornecedor). Para uma requisição aprovada, prefira [convertê-la](#como-converter-uma-requisição-aprovada-em-pedido-de-compra), que a deixa **Convertida**.

**Antes de começar:** perfil Administrador ou Gestor; fornecedor [registado](02-fornecedores-e-servicos.md#como-registar-um-fornecedor).

1. **Pedidos de Compra** › **Novo Pedido**.
2. **Fornecedor e Condições:** **Fornecedor** (nome, código ou NUIT), **Data do Pedido**, **Condições de Pagamento**, **Prazo de Entrega (dias)**, **Data de Entrega Prevista**, **Endereço de Entrega** (todos obrigatórios), **Centro de Custo** e, só como referência, **Requisição de Compra** e **Cotação** de origem.
3. **Itens do Pedido:** Descrição, Qtd, Unidade, Preço Unit., Desc. (desconto em MZN) e IVA % (16% ou 0% (isento)); **Subtotal**, **IVA** e **Total** são calculados.
4. **Observações** (opcional) › **Criar Pedido**.

**Resultado:** «Pedido de compra criado com sucesso.»; o pedido fica em **Rascunho**, com número automático.

<!-- captura: 01-compras/pedidos-lista.png | /compras/pedidos -->
![Lista de pedidos de compra](img/01-compras/pedidos-lista.png)

<!-- captura: 01-compras/pedido-novo.png | /compras/pedidos/novo -->
![Formulário de novo pedido de compra](img/01-compras/pedido-novo.png)

### Como enviar, confirmar e acompanhar um pedido de compra

**Antes de começar:** perfil Administrador ou Gestor.

| Estado actual | Botão | Mensagem | Novo estado |
|---|---|---|---|
| Rascunho | **Enviar pedido** | «Pedido enviado ao fornecedor.» | Enviado |
| Enviado | **Confirmar pedido** (o fornecedor confirmou) | «Pedido confirmado pelo fornecedor.» | Confirmado |
| Confirmado | **Marcar em trânsito** (a mercadoria saiu) | «Pedido marcado em trânsito.» | Em Trânsito |
| Rascunho, Enviado, Confirmado | **Cancelar pedido** › **Motivo** (obrigatório, até 500; junta-se às observações) › **Cancelar pedido** | «Pedido cancelado.» | Cancelado |

**Enviar pedido** regista o envio mas não o manda ao fornecedor. Um pedido Em Trânsito já não se cancela, e nesta versão não há ecrã para editar um pedido depois de criado.

### Como registar a recepção de mercadoria

**Antes de começar:** pedido **Em Trânsito** ou **Parcialmente Recebido**; perfil Administrador, Gestor ou Operador; a localização de destino existe e está activa ([Inventário](03-inventario.md#como-criar-uma-localização)).

1. No detalhe do pedido, **Registar recepção**.
2. **Recepção:** **Localização de destino \*** (por exemplo «Armazém Central (ARM-01)»), **Data da recepção \*** (hoje) e **Guia de remessa** (opcional).
3. **Quantidades recebidas:** cada item por receber mostra pedido, já recebido e em falta; indique o que chegou (0 nos que não chegaram).
4. Clique em **Registar recepção**.

**Resultado:** «Recepção registada.»; a coluna **Recebido** é actualizada e o pedido passa a **Parcialmente Recebido** (pode registar outra recepção para o que falta) ou **Recebido** (tudo recebido). Não se recebe mais do que o encomendado; se o resto não vier, [feche em falta](#como-fechar-um-pedido-em-falta).

**Efeitos noutros módulos:**
- **Contas a Pagar:** **cada recepção** com mercadoria cria uma conta **Aberta** ao fornecedor, «Recepção de mercadoria do pedido ‹número›», pelo valor recebido (com IVA), a vencer na **data da recepção** + **Prazo de entrega** do pedido. A soma das contas de um pedido completo é o seu total. Ver [Fornecedores e Serviços](02-fornecedores-e-servicos.md#como-consultar-as-contas-a-pagar).
- **Contabilidade:** com cada conta, lançamento no diário de Compras, na data da recepção: débito *211 Mercadorias* (sem IVA), débito *44311 IVA suportado* (IVA) e crédito *421 Fornecedores c/c* (total). Com o período contabilístico fechado, a recepção é recusada e nada fica gravado (nem stock, nem conta a pagar).
- **Valor zero:** se o que entrou vale 0,00 (preço zero, desconto de 100 %), não há conta a pagar, lançamento nem número consumido.
- **Inventário:** só itens ligados a um produto do catálogo dão entrada no stock; os criados nos formulários de Compras mostram «sem produto (não entra em stock)» — dê entrada em [Inventário › Movimentações](03-inventario.md#como-dar-entrada-de-stock).

### Como fechar um pedido em falta

Para quando o fornecedor entregou **parte** e **não vai entregar o resto**: o pedido deixa de aceitar recepções; o já recebido continua em stock e a dívida de cada recepção mantém-se.

**Antes de começar:** pedido **Parcialmente Recebido**; permissão de cancelar pedidos de compra (Administrador, Gestor).

1. **Fechar em falta** — o ecrã **Fechar pedido ‹número› em falta** lista o que fica por receber.
2. **Motivo** (obrigatório, até 500; por exemplo «o fornecedor descontinuou o artigo») › **Fechar em falta**.

**Resultado:** «Pedido fechado em falta.»; estado **Fechado em falta** (final), com o **Motivo do fecho em falta** no detalhe. Não lança nada na contabilidade nem mexe nas contas a pagar. Irreversível.

### Limites desta versão

- **Stock:** os itens de requisição, cotação e pedido não se ligam a produtos do catálogo, por isso a recepção não lhes dá entrada no stock — registe-a em [Inventário › Movimentações](03-inventario.md#como-dar-entrada-de-stock) com **Recebimento de compra** e o número da guia.
- **Rejeitar mercadoria:** a recepção só regista quantidades aceites; não há quantidades rejeitadas nem motivo de rejeição.
- **Preços do pedido convertido:** vêm da requisição, não da proposta, e o endereço fica «A definir». Como o pedido não se edita, se os preços forem diferentes use **Novo Pedido** em vez de converter.
- **Circuitos de pedidos de compra:** podem criar-se, mas enviar um pedido não inicia aprovação; só os de requisições têm efeito.
- **IVA dedutível:** a conta da recepção deixa o IVA em 44311 (IVA suportado), **não deduzido**, porque a factura do fornecedor costuma chegar depois; ainda não há caminho para o completar.
- **Validade das cotações:** passada a data, a cotação não muda sozinha para **Vencida**.

## Estados

### Requisição de compra

| Estado | Significado | Pode passar a | Quem |
|---|---|---|---|
| Rascunho | Criada, editável | Aprovada ou Em Aprovação (submeter), Cancelada | Submeter: Administrador, Gestor, Operador. Cancelar: Administrador, Gestor |
| Pendente | Intermédio da submissão (não fica visível na prática) | Em Aprovação, Cancelada | — |
| Em Aprovação | À espera dos aprovadores do nível em curso | Aprovada, Rejeitada | Aprovadores do nível |
| Aprovada | Pode seguir para cotação e pedido | Convertida, Cancelada | Administrador, Gestor |
| Rejeitada · Cancelada · Convertida | Finais (com motivo, nas duas primeiras) | — | — |

### Cotação

| Estado | Significado | Pode passar a | Quem |
|---|---|---|---|
| Rascunho | Criada, não enviada | Enviada, Cancelada | Administrador, Gestor |
| Enviada | Enviada aos fornecedores | Respondida, Cancelada | Administrador, Gestor |
| Respondida (filtro: «Com resposta») | Pelo menos uma resposta | Adjudicada, Cancelada | Administrador, Gestor |
| Adjudicada · Cancelada | Finais | — | — |
| Vencida | Validade passada (final). Nesta versão não é atribuída automaticamente | — | — |

Cada fornecedor convidado tem estado próprio em **Fornecedores**: **Pendente** até a resposta ser registada, depois **Respondida**.

### Pedido de compra

| Estado | Significado | Pode passar a | Quem |
|---|---|---|---|
| Rascunho | Criado, não enviado | Enviado, Cancelado | Administrador, Gestor |
| Enviado | Enviado ao fornecedor | Confirmado, Cancelado | Administrador, Gestor |
| Confirmado | O fornecedor confirmou | Em Trânsito, Cancelado | Administrador, Gestor |
| Em Trânsito | A caminho; aceita recepções | Parcialmente Recebido, Recebido | Administrador, Gestor, Operador |
| Parcialmente Recebido (filtro: «Recebido Parcial») | Parte recebida; aceita mais recepções | Recebido, Fechado em falta | Recepção: Administrador, Gestor, Operador. Fecho: Administrador, Gestor |
| Recebido (filtro: «Recebido Total») | Tudo recebido (final) | — | — |
| Fechado em falta (filtro: «Fechado em Falta») | O resto não vai chegar, com motivo (final) | — | — |
| Cancelado | Cancelado com motivo (final) | — | — |

## Erros frequentes

| Mensagem mostrada | Porquê | O que fazer |
|---|---|---|
| Departamento obrigatório · Justificativa obrigatória (mín. 10 caracteres) · Descrição obrigatória | Campos da requisição por preencher ou curtos | Corrija o campo assinalado |
| Valor deve ser positivo | Na requisição, quantidade zero | Indique uma quantidade maior que zero |
| Quantidade positiva · Preço positivo | Na cotação ou no pedido, quantidade ou preço a zero | Indique valores maiores que zero |
| Indique o motivo do cancelamento. · Indique o motivo da rejeição. | Cancelar ou rejeitar sem motivo | Escreva o motivo |
| A requisição já não está em aprovação; a decisão já não conta. | Outro aprovador já decidiu (por exemplo, quórum Qualquer um) ou o estado mudou | Actualize a página e veja **Aprovações** |
| Aprovação não encontrada ou já decidida | Decisão já registada, ou não é aprovador deste nível | Actualize a página |
| Apenas requisições em rascunho podem ser actualizadas | Já foi submetida | Crie uma nova requisição, se necessário |
| Transição inválida de requisição de compra: … | Acção não permitida no estado actual (por exemplo, cancelar Em Aprovação) | Verifique o estado e actualize a página |
| Já existe um circuito activo para este tipo de documento ("…"). Desactive-o antes de activar outro. | Segundo circuito activo do mesmo tipo | Desactive o existente ou guarde o novo inactivo |
| Workflow "…" já existe | Nome de circuito repetido | Escolha outro nome |
| Pelo menos um aprovador · valorMaximo deve ser maior que valorMinimo em cada nível | Nível sem aprovadores ou com faixa inválida | Corrija o nível |
| Data de validade obrigatória | Nova cotação sem validade | Escolha a data |
| Convide pelo menos um fornecedor antes de enviar a cotação | Cotação sem convidados | Crie nova cotação com os fornecedores (não se acrescentam depois) |
| Indique o preço unitário · O preço tem de ser positivo · Indique o prazo de entrega em dias · O prazo tem de ser positivo | Resposta do fornecedor incompleta | Preencha preços e prazo |
| Requisição não está aprovada (já foi convertida?) | Já convertida (por exemplo, clique duplo) ou estado mudou | Abra a requisição e siga a ligação para o pedido |
| Fornecedor obrigatório · Condições de pagamento obrigatórias · Endereço de entrega obrigatório · Data prevista obrigatória | Campos do pedido por preencher | Preencha os campos assinalados |
| Escolha a localização de destino. · Indique a quantidade recebida de pelo menos um item. | Recepção incompleta | Escolha a localização; indique o que chegou |
| Só faltam receber N ‹unidade›. | Quantidade acima do que está em falta | Corrija a quantidade |
| A localização de destino está inactiva | Localização desactivada | Escolha outra ou reactive-a em Inventário |
| Pedido não está em trânsito | Pedido nem Em Trânsito nem Parcialmente Recebido | **Marcar em trânsito** primeiro |
| Sem permissão para esta operação · Dados inválidos | Perfil sem permissão; dado inválido | Peça a acção a um gestor ou administrador; reveja o formulário |

## Perguntas frequentes

**Submeti a requisição e ela ficou logo «Aprovada». É normal?** Sim, sem circuito activo para requisições — ver [Como configurar um circuito de aprovação](#como-configurar-um-circuito-de-aprovação).

**Porque é que algumas requisições mostram o Solicitante como «Utilizador» seguido de quatro caracteres?** São anteriores à gravação do nome do utilizador; as novas mostram o nome.

**Recebi a mercadoria mas o stock não mudou. Porquê?** Os itens de Compras não estão ligados ao catálogo — ver [Limites desta versão](#limites-desta-versão).

**Posso cancelar a conta a pagar de uma recepção?** Não, em Contas a Pagar não se cancela; se a mercadoria tiver de ser devolvida, o ajuste faz-se com uma nota de crédito do fornecedor. O pagamento regista-se em [Fornecedores › Contas a Pagar](02-fornecedores-e-servicos.md#como-registar-um-pagamento-a-um-fornecedor).
