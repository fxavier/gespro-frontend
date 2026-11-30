# 2. Fornecedores e Serviços

> **Para quem:** administrador, gestor (fornecedores, contas a pagar e pagamentos); financeiro (contas a pagar e pagamentos); operador (serviços e agendamentos); leitura (consulta) · **Onde:** menu › Fornecedores

## Objectivo do módulo

Este grupo reúne três áreas: a ficha de cada **fornecedor**, com contactos e documentos; as **contas a pagar** a fornecedores — criadas pela recepção de compras ou registadas à mão — e os seus pagamentos; e o catálogo de **serviços** que a empresa presta, com **agendamentos** e **contratos** recorrentes.

O objectivo é duplo: **saber a quem se deve, quanto e até quando** — e pagar deixando o rasto certo na contabilidade e na caixa — e **vender serviços com a mesma disciplina com que se vendem produtos**.

| | |
|---|---|
| **Que problema resolve** | Facturas de fornecedores perdidas numa gaveta, pagamentos em atraso sem ninguém saber, serviços prestados sem marcação nem preço de tabela. |
| **Quem usa** | Gestor (fornecedores, contratos, contas a pagar); Financeiro (contas a pagar e pagamentos); Operador (serviços e agendamentos). |
| **O que entra** | Dados do fornecedor (NUIT, condições), contas a pagar, pagamentos; catálogo de serviços e marcações. |
| **O que sai** | Contas a pagar lançadas na contabilidade (crédito 421 Fornecedores); pagamentos lançados (débito 421) e, em numerário, saídas na caixa; agendamentos e contratos numerados. |
| **Liga-se a** | [Compras](01-compras.md) (a recepção cria a conta a pagar), [Contabilidade](05-contabilidade.md), [Caixa e Tesouraria](06-faturacao-caixa-tesouraria.md) (as contas a pagar entram na projecção). |

## Exemplo prático — um fornecedor, um pagamento e um serviço de entrega

**Situação:** a Ferragens Boa Obra começa a trabalhar com a Cimentos do Índico, tem uma conta a pagar vencida a outro fornecedor e quer cobrar as entregas em obra como serviço.

**1. Registar o fornecedor** → [Como registar um fornecedor](#como-registar-um-fornecedor): Código `FOR-0001`, **Pessoa Jurídica**, «Cimentos do Índico, SA», NUIT `400100200`, **Preferencial**, 30 Dias para Pagamento, contacto Rui Langa (Comercial, **Principal**). O código fica gravado tal como foi escrito. Em **Documentos**, carrega a certidão de NUIT (tipo **NUIT**) → [Como carregar documentos](#como-carregar-documentos-de-um-fornecedor).

**2. Pagar uma conta vencida** → [Como registar um pagamento a um fornecedor](#como-registar-um-pagamento-a-um-fornecedor). O indicador **Vencidas** conta a conta de **58 000,00 MT**, que no detalhe mostra «· 2 dias de atraso». A Marta paga por **Transferência bancária** da conta **BCI**, com a referência da transferência:

| Resultado | |
|---|---|
| Estado da conta | **Paga** |
| Lançamento (diário de Banco) | Débito **421 Fornecedores c/c** 58 000,00 · Crédito conta PGC do BCI 58 000,00 |
| Caixa | Nada (só o numerário mexe na caixa) |

*Variante:* pagando 20 000,00 em **Numerário**, teria de ter o seu caixa aberto; sairia um movimento **Pagamento** da sessão e a conta ficaria **Parcialmente Paga** (ou continuaria **Vencida**).

**3. Vender a entrega em obra como serviço** → [Como criar um serviço](#como-criar-um-serviço): `SRV-0001`, **Transporte**, «Entrega e descarga em obra (até 10 km)», 1 500,00 MT a 16 % (total 1 740,00), 120 minutos, **Unidade**, **Requer agendamento**. Depois, **Novo Agendamento** para a Construções Machava, amanhã das 08:00 às 10:00, «Obra da Machava» → [Como agendar](#como-agendar-um-serviço-para-um-cliente): Preço 1 500,00 vindo do serviço, IVA 16 %; fica **Pendente**, `AGD-00001`, total 1 740,00. Como o cliente recebe material todas as semanas, a Marta regista um **contrato** mensal de **6 000,00 MT** com o serviço de entrega, `CTRT-0001`, renovação automática → [Como criar um contrato](#como-criar-um-contrato-de-serviço).

**Resultado esperado:** a conta sai das **Vencidas**; o pagamento tem **Ver lançamento**; `SRV-0001` está no catálogo; `AGD-00001` na lista de agendamentos; `CTRT-0001` **Activo**.

## Conceitos

| Termo | O que é |
|---|---|
| Fornecedor | Empresa ou pessoa a quem se compra. NUIT e código (escrito ao registar, por exemplo FOR-0001) únicos na empresa. |
| Classificação | Preferencial, Regular ou Novo. Para filtrar e destacar. |
| Contacto | Pessoa de contacto (Principal, Secundário, Técnico ou Financeiro). |
| Documento | Ficheiro na ficha do fornecedor (Contrato, NUIT, Certificação ou Outro), com validade opcional. |
| Conta a pagar | Dívida a um fornecedor com vencimento; mostra valor original, pago e restante. |
| Pagamento | Liquidação, total ou parcial, de uma conta a pagar. Cada pagamento gera um lançamento. |
| Serviço | Item do catálogo de serviços (instalação, manutenção, reparação…), com código (escrito por quem o cria, único), preço, IVA, duração e categoria opcional. |
| Categoria de serviço | Agrupamento do catálogo (por exemplo «Manutenção»), escolhido no campo **Categoria** do serviço. |
| Agendamento | Marcação de um serviço para um cliente, com data, horas e local. Código automático AGD-00001… |
| Contrato de serviço | Acordo recorrente (mensal, trimestral, semestral ou anual) para um ou mais serviços. Código escrito por quem o cria, único. |
| Arquivo (de fornecedor) | Retira o fornecedor da lista principal e passa-o a Inactivo. Reversível: fica em **Arquivados** e pode ser reactivado. |

## Ecrãs

| Ecrã | Endereço | Para quê | Perfis |
|---|---|---|---|
| Lista de Fornecedores | /fornecedores/lista (`/fornecedores` leva aqui) | Indicadores **Total de Fornecedores**, **Fornecedores Activos**, **Fornecedores Preferenciais**, **Total em Compras**; pesquisa por nome, NUIT ou código; filtros **Estado**, **Classificação**, **Tipo**; **⋯** com **Ver detalhe**, **Editar**, **Arquivar** | Todos consultam |
| Arquivados | /fornecedores/lista?arquivados=1 | Fornecedores arquivados (**Activos** volta) | Todos consultam |
| Novo Fornecedor · Editar | /fornecedores/novo · /fornecedores/‹id›/editar | Registar · alterar (incluindo **Estado**) | Administrador, Gestor |
| Ficha do fornecedor | /fornecedores/‹id› | Separadores **Informações**, **Contactos**, **Documentos**; ao lado Código, NUIT, Email, Telefone, Classificação, Total Compras, Avaliação, Última Compra | Todos consultam |
| Gerir contactos · Gerir documentos | /fornecedores/‹id›/contactos · /fornecedores/‹id›/documentos | Acrescentar, editar e remover contactos; carregar e remover documentos | Administrador, Gestor |
| Contas a Pagar | /fornecedores/contas-pagar | Indicadores **Total de contas**, **A pagar** (restante das contas Aberta, Parcialmente Paga ou Vencida), **Vencidas** (em dívida com vencimento anterior a hoje — o dia do vencimento não conta), **Liquidadas** (Paga); filtro **Estado**; colunas Número, Fornecedor, Descrição, Vencimento («‹N›d atraso»), Estado, Restante | Todos consultam |
| Nova conta a pagar | /fornecedores/contas-pagar/nova | Registar uma dívida à mão | Administrador, Gestor, Financeiro |
| Detalhe da conta | /fornecedores/contas-pagar/‹id› | Fornecedor, Emissão, Vencimento («· N dias de atraso»), Valor original, pago e restante; separador **Pagamentos** | Todos consultam |
| Registar pagamento · Cancelar conta | /fornecedores/contas-pagar/‹id›/pagar · …/cancelar | Pagar · cancelar com motivo | Administrador, Gestor, Financeiro |
| Serviços | /servicos/lista (`/servicos` leva aqui) | Indicadores **Total de Serviços**, **Serviços Activos**, **Disponíveis**, **Total de Vendas**; pesquisa por nome, código ou descrição; filtro **Tipo** | Todos consultam |
| Novo Serviço · Detalhe · Editar | /servicos/novo · /servicos/lista/‹id› · …/editar | Criar · consultar (**Informações**, **Avaliações**, Categoria) · alterar | Criar/editar: Administrador, Gestor, Operador |
| Agendamentos | /servicos/agendamentos | Indicadores **Total de Agendamentos**, **Pendentes**, **Confirmados**, **Concluídos**; pesquisa por serviço, cliente ou código; filtro **Estado**; colunas Código, Serviço, Cliente, Técnico, Data, Estado, Total | Todos consultam |
| Novo Agendamento · Detalhe · Concluir | /servicos/agendamentos/novo · …/‹id› · …/‹id›/concluir | Agendar · consultar e mudar estado · concluir com notas | Administrador, Gestor, Operador |
| Contratos | /servicos/contratos | Indicadores **Total de contratos**, **Activos**, **Pausados**, **A expirar (30 dias)**; filtro **Estado** | Todos consultam |
| Novo Contrato · Detalhe | /servicos/contratos/novo · …/‹id› | Criar · consultar (**Informações**, **Serviços**) | Criar: Administrador, Gestor |
| Categorias de serviço (sem entrada no menu) | /servicos/categorias (…/novo, …/‹id›/editar) | Lista, **Nova Categoria**, **Editar** | Administrador, Gestor |

<!-- captura: 02-fornecedores-e-servicos/fornecedores-lista.png | /fornecedores/lista -->
![Lista de fornecedores](img/02-fornecedores-e-servicos/fornecedores-lista.png)

## Tarefas

### Como registar um fornecedor

**Antes de começar:** perfil Administrador ou Gestor; NUIT do fornecedor (9 dígitos).

1. Na lista, **Novo Fornecedor**.
2. **Identificação:** **Código** (obrigatório, gravado tal como escrito, único e inalterável depois), **Tipo** (Pessoa Física ou Pessoa Jurídica), **Nome / Razão Social**, **NUIT**, **Email** (obrigatórios) e **Telefone**.
3. **Condições Comerciais:** **Classificação** (por omissão Regular), **Dias para Pagamento** (por omissão 30), **Condições de Pagamento**, **Observações**.
4. **Contactos** (opcional): **Adicionar contacto** com Nome, Cargo, Tipo, Email e Telefone.
5. Clique em **Guardar Fornecedor**.

**Resultado:** «Fornecedor criado com sucesso!»; fica **Activo**. Nos formulários de Compras e de conta a pagar, o fornecedor escolhe-se pesquisando por nome, código ou NUIT.

<!-- captura: 02-fornecedores-e-servicos/fornecedor-novo.png | /fornecedores/novo -->
![Formulário de novo fornecedor](img/02-fornecedores-e-servicos/fornecedor-novo.png)

### Operações comuns na ficha do fornecedor

| Operação | Como | Perfil | Resultado |
|---|---|---|---|
| Editar | **Editar** › altere (incluindo **Estado**: Activo, Inactivo, Suspenso) › **Guardar Alterações** | Administrador, Gestor | «Fornecedor actualizado com sucesso!» |
| Gerir contactos | Separador **Contactos** › **Gerir contactos** › **Novo contacto** (Nome, Cargo, Tipo, Email, Telefone; **Contacto activo** controla se aparece como preferencial) › **Guardar Contacto**; lápis edita; caixote › **Remover** apaga (definitivo) | Administrador, Gestor | «Contacto adicionado.» |
| Arquivar | **Arquivar Fornecedor** (ou **⋯ › Arquivar**) › **Confirmar Arquivo** — sem botão se já estiver Inactivo | Administrador, Gestor | «Fornecedor arquivado com sucesso.»; passa a **Inactivo** e a **Arquivados** |
| Reactivar | **Arquivados** › abra › **Reactivar** › **Confirmar reactivação** | Administrador, Gestor | «Fornecedor reactivado.»; volta **Activo**, mesmo que antes estivesse Suspenso |

Para suspender sem arquivar, use **Editar** e mude o **Estado** para Suspenso ou Inactivo.

<!-- captura: 02-fornecedores-e-servicos/fornecedor-detalhe.png | /fornecedores/lista >primeiro -->
![Ficha de um fornecedor](img/02-fornecedores-e-servicos/fornecedor-detalhe.png)

### Como carregar documentos de um fornecedor

**Antes de começar:** perfil Administrador ou Gestor; PDF, imagem ou Office até 10 MB.

1. Separador **Documentos** › **Gerir documentos** › **Carregar documento**.
2. **Tipo de documento** (Contrato, NUIT, Certificação ou Outro) e **Validade (opcional)**.
3. Clique na área **Carregar documento do fornecedor** e escolha o ficheiro.

**Resultado:** «Documento carregado com sucesso.»; o documento aparece com Nome, Tipo, Data Upload e Validade. Clique no nome para descarregar; o caixote, confirmado, apaga o ficheiro definitivamente.

### Como arquivar um fornecedor

Ver **Arquivar** e **Reactivar** em [Operações comuns na ficha do fornecedor](#operações-comuns-na-ficha-do-fornecedor).

### Como consultar as contas a pagar

Abra **Fornecedores › Contas a Pagar** (indicadores e colunas no [quadro dos Ecrãs](#ecrãs)). A caixa de pesquisa (*Pesquisar por número ou fornecedor…*) ainda não filtra a lista nesta versão. O filtro **Estado › Vencida** mostra só as contas gravadas com esse estado; para todas as que estão fora de prazo, use o indicador **Vencidas** e os dias de atraso.

**De onde vêm as contas:** cada recepção de mercadoria de um pedido de compra cria uma, pelo valor recebido ([Compras](01-compras.md#como-registar-a-recepção-de-mercadoria)); dívidas sem pedido (renda, serviços, uma factura avulsa) registam-se [à mão](#como-criar-uma-conta-a-pagar-à-mão).

<!-- captura: 02-fornecedores-e-servicos/contas-pagar-lista.png | /fornecedores/contas-pagar -->
![Lista de contas a pagar](img/02-fornecedores-e-servicos/contas-pagar-lista.png)

### Como criar uma conta a pagar à mão

**Antes de começar:** perfil Administrador, Gestor ou Financeiro; fornecedor registado; a conta do plano de contas onde se reconhece o gasto ou as existências (por exemplo, da classe 6).

1. **Contas a Pagar** › **Nova conta a pagar**.
2. **Dívida:** **Fornecedor \*** (nome, NUIT ou código), **Conta contabilística (débito) \*** (código ou nome; só contas activas de movimento), **Descrição \*** (por exemplo «Renda do armazém — Outubro»), **Valor (MZN) \***, **Data de emissão \*** (hoje), **Data de vencimento \***, **Observações**.
3. Clique em **Criar conta a pagar**.

**Resultado:** «Conta a pagar criada.» e abre o detalhe, **Aberta**, com número automático.

**Efeitos noutros módulos:** lançamento no diário de Compras, na data de emissão: débito da conta escolhida, crédito *421 Fornecedores c/c*, pelo total. Não regista IVA dedutível. Com o período contabilístico dessa data fechado, a conta não é criada.

### Como registar um pagamento a um fornecedor

**Antes de começar:** perfil Administrador, Gestor ou Financeiro; conta Aberta, Parcialmente Paga ou Vencida.

1. **Registar pagamento** no detalhe (ou **⋯ › Registar pagamento**).
2. **Valor (MZN)** vem com o restante; escreva menos para um pagamento parcial.
3. **Data do pagamento** e **Forma de pagamento**:
   - **Transferência bancária** ou **Cheque:** a **Conta bancária** de saída (corrente, poupança ou a prazo);
   - **M-Pesa** ou **e-Mola:** a **Conta bancária** da carteira móvel (criada em **Contabilidade › Contas bancárias**, tipo **Carteira móvel (M-Pesa, e-Mola)**);
   - **Numerário:** a **Sessão de caixa aberta** por si. Sem sessão, aparece «Não há sessão de caixa aberta. Para pagar em numerário, abra o caixa em Caixa › Abertura antes de continuar.» e **Registar pagamento** fica inactivo.
4. **Referência** e **Observações** (opcionais) › **Registar pagamento**.

**Resultado:** «Pagamento registado.»; o pagamento surge em **Pagamentos** (Número, Data, Valor, Forma e referência, Lançamento) e a conta passa a **Paga** ou **Parcialmente Paga**. Uma conta Vencida continua Vencida até ficar totalmente paga.

**Efeitos noutros módulos:**
- **Contabilidade:** débito *421 Fornecedores c/c*; crédito *111 Caixa* no diário de Caixa (Numerário) ou, nas outras formas, na conta PGC da conta bancária escolhida, no diário de Banco. **Ver lançamento** na linha do pagamento abre-o.
- **Caixa:** em **Numerário**, uma saída do tipo **Pagamento** na sua sessão, que conta para o saldo esperado no fecho. As outras formas não mexem na caixa ([Faturação, Caixa e Tesouraria](06-faturacao-caixa-tesouraria.md)).

<!-- captura: 02-fornecedores-e-servicos/conta-pagar-detalhe.png | /fornecedores/contas-pagar >primeiro -->
![Detalhe de uma conta a pagar](img/02-fornecedores-e-servicos/conta-pagar-detalhe.png)

### Como cancelar uma conta a pagar

**Antes de começar:** perfil Administrador, Gestor ou Financeiro; conta Aberta ou Vencida **sem pagamentos** e **não nascida de uma recepção**. O botão só aparece quando a conta se pode cancelar.

1. **Cancelar conta** › **Motivo** (obrigatório, até 500; por exemplo «factura emitida em duplicado pelo fornecedor») › **Cancelar conta**.

**Resultado:** «Conta ‹número› cancelada.»; **Cancelada**, com o **Motivo do cancelamento** no detalhe. O lançamento de reconhecimento da dívida (crédito 421) é **estornado na data de hoje**.

**O que não se cancela:**
- **Conta com pagamentos** (Parcialmente Paga ou Paga): «Esta conta já tem pagamentos registados (…) e não pode ser cancelada.» Um pagamento corrige-se estornando o seu lançamento.
- **Conta de uma recepção** (o detalhe mostra **Origem**, «Esta conta nasceu da recepção de mercadoria de um pedido de compra…», e **Ver pedido**): corrige-se com uma nota de crédito do fornecedor ([Compras](01-compras.md#como-registar-a-recepção-de-mercadoria)).

### Como criar um serviço

**Antes de começar:** perfil Administrador, Gestor ou Operador.

1. **Fornecedores › Serviços** › **Novo Serviço**.
2. **Informações básicas:** **Código \*** (gravado tal como escrito, único), **Tipo de serviço \*** (Instalação, Manutenção, Reparação, Consultoria, Limpeza, Transporte ou Outro), **Categoria** (uma das [categorias](#como-criar-uma-categoria-de-serviço) activas; sem escolha, «Sem categoria»), **Nome do serviço \***, **Descrição**.
3. **Preços e duração:** **Preço (MT) \***, **Taxa IVA** (16%, por omissão, ou 0% (isento)), **Duração (minutos) \***, **Unidade de medida** (Unidade, Hora, Dia, Mês ou Projecto).
4. **Configurações:** **Disponível**, **Requer agendamento**, **Requer técnico**, **Observações**.
5. Clique em **Guardar Serviço**.

**Resultado:** «Serviço criado com sucesso!»

- **Alterar:** **Editar** (ou **⋯ › Editar**), com o **Código** só de leitura › **Guardar Serviço** — «Serviço actualizado com sucesso!»
- **Retirar do catálogo:** **Arquivar Serviço** (ou **⋯ › Arquivar**) › **Confirmar Arquivo** — «Serviço arquivado com sucesso.»; fica inactivo e indisponível para novos agendamentos.

<!-- captura: 02-fornecedores-e-servicos/servicos-lista.png | /servicos/lista -->
![Catálogo de serviços](img/02-fornecedores-e-servicos/servicos-lista.png)

<!-- captura: 02-fornecedores-e-servicos/servico-novo.png | /servicos/novo -->
![Formulário de novo serviço](img/02-fornecedores-e-servicos/servico-novo.png)

### Como agendar um serviço para um cliente

**Antes de começar:** perfil Administrador, Gestor ou Operador; cliente na ficha de clientes ([Vendas e POS](04-vendas-e-pos.md)) e serviço no catálogo.

1. **Fornecedores › Agendamentos** › **Novo Agendamento**.
2. **Serviço e cliente:** **Serviço**, **Cliente \*** (código, nome ou NUIT); **E-mail de contacto** e **Telefone de contacto** vêm da ficha e podem ser corrigidos.
3. **Data e local** (todos necessários): **Data**, **Hora início**, **Hora fim**, **Duração (min)**, **Local**, **Endereço**, **Cidade**, **Província**.
4. **Preço:** **Preço (MZN)** vem do serviço e pode mudar; **Desconto (MZN)**; **Taxa IVA** (16% ou 0% (isento)) — vem sempre a 16%, mesmo que o serviço seja isento.
5. Clique em **Criar agendamento**.

**Resultado:** «Agendamento criado com sucesso.»; **Pendente**, código AGD-00001…, total = (Preço − Desconto) × (1 + Taxa IVA). O detalhe mostra, em **Informações**, serviço, cliente e contactos, técnico, data, horário, duração, local e observações; ao lado Código, Estado, Preço, Desconto, Taxa IVA e Total.

> **Atenção:** nesta versão não há ecrã para atribuir um técnico a um agendamento.

<!-- captura: 02-fornecedores-e-servicos/agendamentos-lista.png | /servicos/agendamentos -->
![Lista de agendamentos](img/02-fornecedores-e-servicos/agendamentos-lista.png)

<!-- captura: 02-fornecedores-e-servicos/agendamento-novo.png | /servicos/agendamentos/novo -->
![Formulário de novo agendamento](img/02-fornecedores-e-servicos/agendamento-novo.png)

### Como mudar o estado de um agendamento

**Antes de começar:** perfil Administrador, Gestor ou Operador. No detalhe só aparecem os botões permitidos:

| Estado | Botões | Notas |
|---|---|---|
| Pendente | **Confirmar** («Agendamento confirmado.»), **Cancelar agendamento** | |
| Confirmado | **Iniciar** («Agendamento em andamento.»), **Não compareceu**, **Cancelar agendamento** | |
| Em Andamento | **Concluir**, **Cancelar agendamento** | **Concluir** abre **Concluir Agendamento**: **Notas de conclusão** (até 2000 caracteres) › **Concluir** — «Agendamento concluído.» |

**Não compareceu** e **Cancelar agendamento** pedem confirmação («O agendamento fica fechado e não pode voltar atrás.»). **Concluído**, **Cancelado** e **Não Compareceu** são finais.

### Como criar um contrato de serviço

**Antes de começar:** perfil Administrador ou Gestor; cliente na ficha de clientes.

1. **Fornecedores › Contratos** › **Novo Contrato**.
2. **Identificação:** **Código** (obrigatório, gravado tal como escrito, único) e **Cliente** (código, nome ou NUIT); o **Nome do cliente** vem da ficha e pode ser corrigido.
3. **Serviços incluídos:** marque um ou mais.
4. **Vigência e valor:** **Início**, **Fim**, **Periodicidade** (Mensal, Trimestral, Semestral ou Anual), **Valor mensal (MZN)**, **Renovação automática**, **Observações**.
5. Clique em **Criar contrato**.

**Resultado:** «Contrato criado com sucesso.»; **Activo**. O detalhe mostra em **Informações** Cliente, Periodicidade, Início, Fim, Renovação automática e Dias para expirar; em **Serviços**, os serviços incluídos com ligação; ao lado Código, Estado e Valor mensal.

> **Atenção:** nesta versão não há ecrã para pausar, renovar ou encerrar um contrato; a pesquisa da lista (*Pesquisar por código ou cliente…*) ainda não filtra, e **A expirar (30 dias)** conta todos os contratos, não só os que terminam nos próximos 30 dias.

<!-- captura: 02-fornecedores-e-servicos/contratos-lista.png | /servicos/contratos -->
![Lista de contratos de serviço](img/02-fornecedores-e-servicos/contratos-lista.png)

<!-- captura: 02-fornecedores-e-servicos/contrato-novo.png | /servicos/contratos/novo -->
![Formulário de novo contrato](img/02-fornecedores-e-servicos/contrato-novo.png)

### Como criar uma categoria de serviço

**Antes de começar:** perfil Administrador ou Gestor. Sem entrada no menu: abra `/servicos/categorias`.

1. **Nova Categoria** › **Nome \***, **Descrição**, **Ordem**, **Ativa** › **Criar Categoria**.

**Resultado:** «Categoria criada com sucesso.»; passa a poder escolher-se no campo **Categoria** do serviço (só as activas). Para alterar, **Editar** na linha › **Guardar Categoria** («Categoria actualizada com sucesso.»); desligar **Ativa** deixa de a oferecer.

## Estados

### Fornecedor

| Estado | Significado | Pode passar a | Quem |
|---|---|---|---|
| Activo | Em uso (inicial) | Inactivo, Suspenso | Administrador, Gestor (Editar ou Arquivar) |
| Inactivo | Fora de uso; se arquivado, só em **Arquivados** | Activo, Suspenso (Editar); Activo (**Reactivar**, se arquivado) | Administrador, Gestor |
| Suspenso | Temporariamente suspenso | Activo, Inactivo | Administrador, Gestor |

### Conta a pagar

| Estado | Significado | Pode passar a | Quem |
|---|---|---|---|
| Aberta | Por pagar | Parcialmente Paga, Paga, Cancelada (sem pagamentos e fora de recepções) | Administrador, Gestor, Financeiro |
| Parcialmente Paga | Com pagamentos e valor restante | Paga | Administrador, Gestor, Financeiro |
| Vencida | Fora de prazo. Não é atribuído automaticamente; o indicador **Vencidas** e os dias de atraso contam qualquer conta em dívida com vencimento anterior a hoje | Paga, Cancelada (sem pagamentos) | Administrador, Gestor, Financeiro |
| Paga · Cancelada | Finais (Cancelada com motivo) | — | — |

### Agendamento de serviço

| Estado | Significado | Pode passar a |
|---|---|---|
| Pendente | À espera de confirmação | Confirmado, Cancelado |
| Confirmado | Marcação confirmada | Em Andamento, Cancelado, Não Compareceu |
| Em Andamento | Serviço a decorrer | Concluído, Cancelado |
| Concluído | Prestado (final); só estes podem ser avaliados | — |
| Cancelado · Não Compareceu | Finais | — |

Todas as mudanças: Administrador, Gestor, Operador.

### Contrato de serviço

**Activo** (inicial), **Pausado**, **Encerrado**, **Cancelado** — nesta versão não há ecrã para mudar o estado.

## Erros frequentes

| Mensagem mostrada | Porquê | O que fazer |
|---|---|---|
| NUIT deve ter exactamente 9 dígitos · NUIT inválido — deve ter 9 dígitos não repetidos | NUIT com tamanho errado ou inválido (por exemplo, 111111111) | Confirme o NUIT junto do fornecedor |
| Já existe um fornecedor com o NUIT ‹n.º›. | NUIT já registado | Procure o fornecedor na lista |
| Erro interno (ao registar um fornecedor) | O NUIT pertence a um fornecedor arquivado | Procure-o em **Arquivados** e use **Reactivar** |
| Já existe um fornecedor com o código «‹código›». · Já existe um serviço com o código «‹código›». · Já existe um contrato com o código «‹código›». | Código já usado | Escolha outro código |
| Código obrigatório | Campo Código vazio (fornecedor, serviço ou contrato) | Escreva o código |
| Nome obrigatório · Email inválido | Nome com menos de 2 caracteres ou email mal escrito | Corrija os campos |
| Ficheiro demasiado grande (máx. 10 MB). · Tipo de ficheiro não permitido. | Documento acima de 10 MB, ou não PDF/imagem/Office | Reduza ou converta para PDF |
| Valor do pagamento (X) excede o valor restante (Y) | Pagamento acima da dívida | Indique um valor igual ou inferior ao restante |
| Conta a pagar já liquidada ou cancelada | Conta Paga ou Cancelada | Nada a pagar |
| A conta bancária é obrigatória para esta forma de pagamento. | Transferência, Cheque, M-Pesa ou e-Mola sem conta | Escolha a **Conta bancária** |
| Escolha o fornecedor. · Escolha a conta contabilística a debitar. | Nova conta a pagar incompleta | Preencha o campo |
| Data de vencimento deve ser igual ou posterior à data de emissão | Vencimento anterior à emissão | Corrija as datas |
| Indique o motivo | Cancelar a conta sem motivo | Escreva o motivo |
| Valor deve ser positivo | Preço do serviço ou valor mensal do contrato a zero | Indique um valor maior que zero |
| ID de serviço inválido · ID de cliente obrigatório | Serviço ou cliente por escolher | Escolha-o |
| Hora inválida — formato HH:MM | Hora mal preenchida | Use o formato 09:00 |
| Pelo menos um serviço | Contrato sem serviços | Marque pelo menos um |
| Sem permissão para esta operação | Perfil sem permissão | Peça a acção a um gestor ou administrador |

## Perguntas frequentes

**Quem escolhe o código dos fornecedores, serviços e contratos?** Quem os regista: fica gravado tal como escrito, único na empresa e inalterável. Só os agendamentos têm código automático (AGD-00001…).

**O perfil Financeiro pode registar pagamentos a fornecedores?** Sim: regista pagamentos, cria contas a pagar à mão e cancela-as, como o Administrador e o Gestor. Não aprova compras, não emite pedidos de compra, não regista recepções nem edita fornecedores.
