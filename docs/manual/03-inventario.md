# 3. Inventário & Activos

> **Para quem:** Administrador, Gestor, Operador (consulta: Financeiro, Leitura) · **Onde:** menu › Inventário & Activos

## Objectivo do módulo

Este módulo guarda o catálogo de produtos que a empresa compra e vende, controla quanto stock existe e onde está (armazéns, lojas, prateleiras) e regista os bens da própria empresa (**activos**: computadores, viaturas, máquinas), com documentos, manutenções e contagens físicas.

O objectivo é que **o número no ecrã seja o número na prateleira**: saber a cada momento o que há, onde está, o que está reservado e o que tem de ser reposto — e conhecer o estado e o valor dos bens da empresa.

| | |
|---|---|
| **Que problema resolve** | Rupturas descobertas ao balcão, diferenças entre sistema e armazém sem explicação, equipamentos sem dono, sem manutenção e sem valor conhecido. |
| **Quem usa** | Operador (movimentos, contagens, activos e manutenções); Gestor (catálogo, activos e aprovação de diferenças de contagem); Administrador (amortização). |
| **O que entra** | Categorias de produto, produtos (SKU, preços, IVA, stock mínimo), localizações, entradas, saídas, transferências, contagens; activos, movimentações, manutenções e inventários físicos. |
| **O que sai** | Saldo por produto e localização, lista de reposição, ajustes de contagem; ficha de cada activo com movimentações, amortização mensal e manutenções; resultado do inventário físico. |
| **Liga-se a** | [Compras](01-compras.md) (entradas), [Vendas & POS](04-vendas-e-pos.md) (saídas e reservas), [Produção](08-projetos-e-producao.md) (consumo e produto acabado). |

O stock muda pelos movimentos registados aqui e pelas operações de outros módulos (ver [Efeitos de outros módulos no stock](#efeitos-de-outros-módulos-no-stock)).

> **Importante para o POS:** cada venda POS dá saída do **armazém activo principal** da empresa (o mais antigo). Mantenha aí o stock de venda ao balcão; stock transferido para outra localização deixa de estar disponível para o POS.

## Exemplo prático — montar o armazém e mantê-lo certo

**Situação:** a Ferragens Boa Obra tem um armazém, três produtos principais e um camião de entregas. A Ana (Operador) trata do dia-a-dia; a Marta (Gestor) do catálogo e dos activos.

**1. Localização e catálogo** — localização `ARM-01` «Armazém Central», tipo **Armazém** ([criar localização](#como-criar-uma-localização)); categoria «Materiais de construção» ([criar categoria](#como-criar-uma-categoria-de-produto)); produtos nessa categoria ([criar produto](#como-criar-um-produto)):

| SKU | Nome | Unidade | Compra | Venda | IVA | Stock mínimo |
|---|---|---|---:|---:|---|---:|
| CIM-50 | Cimento Portland 50 kg | Unidade | 520,00 | 650,00 | 16% | 40 |
| VAR-12 | Varão de aço 12 mm (12 m) | Unidade | 380,00 | 480,00 | 16% | 100 |
| TIN-20 | Tinta plástica branca 20 L | Unidade | 2 900,00 | 3 600,00 | 16% | 10 |

Os preços de venda são **sem IVA**; a margem bruta do cimento é 130,00 MT por saco (25 % sobre o custo).

**2. Movimentar o stock** → [entrada](#como-dar-entrada-de-stock) · [saída](#como-dar-saída-de-stock)

| Movimento | Produto | Qtd | Onde se regista | Saldo CIM-50 em ARM-01 |
|---|---|---:|---|---:|
| Chegada da compra | CIM-50 | 200 | Entrada, **Recebimento de compra** (depois de **Registar recepção** no pedido, em [Compras](01-compras.md)) | 200 |
| Vendas do mês (POS e facturas) | CIM-50 | −160 | (automático / Venda) | 40 |
| 3 sacos molhados pela chuva | CIM-50 | −3 | Saída, **Perda / quebra** | 37 |

**3. Contar e acertar** → [contagem](#como-fazer-uma-contagem-de-stock-e-acertar-o-stock). No fim do mês a Ana abre uma contagem cega e conta 36 sacos onde o sistema diz 37: diferença −1 (2,7 %, abaixo do limite de 5 %). **Reconciliar** cria a saída de ajuste; **Concluir** fecha. Saldo final: **36**.

**4. Ver o que repor** → [reposição](#como-ver-os-produtos-que-precisam-de-reposição). `/stock/reposicao` mostra CIM-50 (36 < 40) com **Stock Baixo**: é o sinal para uma nova requisição em [Compras](01-compras.md).

**5. Registar o camião como activo** → [registar activo](#como-registar-um-activo). Categoria `VIA` «Viaturas» (Linear, 5 anos, valor residual 10 %, preventiva a cada 90 dias); activo `VIA-001` «Camião Isuzu 4 t», 2 400 000,00 MT, **Valor Residual (MT)** 240 000,00, localização `ARM-01`, **Em Uso**. A cada 90 dias, uma [manutenção](#como-agendar-e-acompanhar-uma-manutenção) preventiva: ao **Iniciar**, o camião passa a **Em Manutenção**; ao concluir, volta a **Em Uso**.

**6. Amortizar o camião** → [amortização](#como-processar-a-amortização-do-mês). No fim de cada mês o Sérgio (Administrador) processa a amortização: (2 400 000,00 − 240 000,00) ÷ 60 meses = **36 000,00 MT por mês**; ao fim de 12 meses, acumulada 432 000,00 MT e valor líquido 1 968 000,00 MT.

**Resultado esperado:** **Movimentações** mostra entradas, saídas e o ajuste de contagem; o saldo do cimento bate com a prateleira; o camião tem ficha, documentos, manutenções e amortização. (A frota — motoristas, rotas, combustível — gere-se em [Transporte](09-transporte.md).)

## Conceitos

| Termo | O que é |
|---|---|
| Produto | Artigo do catálogo, com **SKU** único, preços de compra e venda, taxa de IVA e stock mínimo. |
| Categoria de produto | Agrupa produtos (cada produto pertence a uma). Não confundir com a categoria de **activo**. |
| Localização | Sítio físico de stock ou activos: Armazém, Escritório, Departamento, Filial, Prateleira, Sala, Andar, Área Técnica. |
| Saldo de stock | Quantidade de um produto numa localização. |
| Reservado / Disponível | Reservado: guardado para encomendas de venda ou produção por entregar. Disponível = saldo − reservado. |
| Movimento de stock | Entrada, saída, ajuste ou transferência. Não se apaga. |
| Stock mínimo | Abaixo dele, o produto aparece em **Reposição de Stock**. |
| Activo | Bem da empresa com código interno, valor de compra, vida útil e estado. |
| Categoria de activo | Agrupa activos e define método de amortização, vida útil e intervalo de manutenção preventiva. |
| Movimentação de activo | Mudança de localização ou de responsável, registada no separador **Movimentações**. |
| Amortização mensal | Parte de (valor de compra − valor residual) considerada gasta em cada mês, segundo o método e a vida útil. |
| Contagem de stock | Contagem real dos produtos; na reconciliação, o stock é acertado pela quantidade contada. **Cega:** quem conta não vê o saldo do sistema. |
| Inventário físico | Verificação dos **activos** (não dos produtos): encontrado ou não, e em que estado. |

## Ecrãs

| Ecrã | Endereço | Para quê | Perfis |
|---|---|---|---|
| Dashboard | /inventario | Indicadores Total de Ativos, Em Uso, Em Manutenção, Manutenções Pendentes; atalhos para Ativos, Manutenção, Categorias, Localizações, Inventário Físico, Movimentações; **Novo Ativo** | Todos consultam |
| Produtos | /produtos | Catálogo: criar, ver (com stock por localização), editar, arquivar | Gravar: Administrador, Gestor, Operador |
| Categorias de produto | /produtos/categorias | Categorias de **produtos** (também pelo botão **Categorias** dos Produtos) | Idem |
| Categorias de activos | /inventario/categorias | Categorias de **activos** | Idem |
| Activos | /inventario/ativos | Registo, estados, documentos e movimentações (**Movimentar**: /inventario/ativos/‹activo›/movimentar) | Idem |
| Movimentações | /inventario/movimentacoes | Histórico e registo de entradas, saídas e transferências | Idem |
| Inventário Físico | /inventario/fisico | Inventários de activos | Idem |
| Manutenção | /inventario/manutencao | Manutenções preventivas e correctivas | Idem |
| Localizações (atalho no Dashboard) | /inventario/localizacoes | Armazéns, lojas, salas | Idem |
| Contagens de Stock (sem menu) | /inventario/contagens | Contagens de produtos e reconciliação | Idem; aprovar discrepâncias: Administrador, Gestor |
| Transferências de Stock (sem menu) | /inventario/transferencias | Transferências entre localizações | Todos consultam |
| Dashboard de Stock (sem menu) | /stock/dashboard | Produtos, alertas de stock mínimo, movimentações | Todos consultam |
| Reposição de Stock (sem menu) | /stock/reposicao | Produtos abaixo do stock mínimo | Todos consultam |
| Relatórios de Inventário (sem menu) | /inventario/relatorios | Ligações para Amortização, Abate (/inventario/abate) e Reconciliação (/inventario/reconciliacao) — estas duas só de consulta | Todos consultam |
| Amortização de Ativos | /inventario/amortizacao | Valor original, valor líquido e % amortizada dos activos em uso; **Processar amortização do mês** | Processar: Administrador |

Os endereços antigos /stock/movimentacao e /stock/movimentacao/nova levam a **Movimentações** e **Nova Movimentação**.

<!-- captura: 03-inventario/dashboard.png | /inventario -->
![Dashboard de Inventário](img/03-inventario/dashboard.png)

## Tarefas

Salvo indicação, as tarefas pedem o perfil Administrador, Gestor ou Operador.

### Como criar uma localização

1. No Dashboard do inventário, atalho **Localizações** › **Nova Localização**.
2. **Código \*** (ex.: ARM-01), **Nome \***, **Tipo \***; opcionais **Endereço**, **Descrição**, **Capacidade**.
3. Clique em **Criar Localização**.

**Resultado:** «Localização criada com sucesso!»; fica disponível para stock, activos e inventário físico. Não se altera depois de criada: o **⋯** (só nas activas) tem apenas **Desactivar** › **Desactivar** («Localização "…" desactivada.»), que a retira para novos activos e novo stock.

O plano de subscrição limita as localizações activas do tipo **Armazém**: 1 no Básico, 5 no Profissional, sem limite no Empresarial (os outros tipos não contam). No limite, a criação é recusada com «O plano … permite até … e esse limite já foi atingido…» — mude de plano em **Definições › Subscrição** ou desactive um armazém.

### Como criar uma categoria de produto

1. **Inventário & Activos › Categorias de produto** (ou **Categorias** nos Produtos) › **Nova categoria**.
2. **Identificação:** **Nome \*** (ex.: Materiais de construção); **Cor** (identifica a categoria nas listagens) e **Descrição** opcionais. **Estado:** **Categoria activa** ligado.
3. Clique em **Criar categoria**.

**Resultado:** «Categoria criada.»; aparece no campo **Categoria** do produto. Para alterar, clique na linha (ou **⋯ › Editar**) › **Guardar alterações** («Categoria actualizada.»). Os nomes são únicos.

### Como criar um produto

**Antes de começar:** pelo menos uma categoria de produto (sem nenhuma, o formulário mostra «Ainda não há categorias de produto.» e **Criar categoria**).

1. **Produtos** › **Novo Produto**.
2. **Identificação:** **SKU \***, **Nome \***, **Categoria \***, **Unidade de Medida \*** (Unidade, Quilograma, Litro, Metro, Caixa ou Pacote); **Marca** e **Descrição** opcionais.
3. **Preços e Stock:** **Preço de Compra (MT) \***, **Preço de Venda (MT) \***, **Taxa de IVA** (**16%**, já escolhida, ou **0% (isento)**; não há outras) e **Stock Mínimo**.
4. Clique em **Criar Produto**.

**Resultado:** «Produto criado com sucesso!»; **Activo**, utilizável em vendas, POS e movimentos. Criar o produto não lhe dá stock: este entra por uma entrada (incluindo a de uma compra) ou pela produção.

<!-- captura: 03-inventario/produtos-lista.png | /produtos -->
![Catálogo de Produtos](img/03-inventario/produtos-lista.png)

<!-- captura: 03-inventario/produto-novo.png | /produtos/novo -->
![Formulário Novo Produto](img/03-inventario/produto-novo.png)

### Como consultar, editar ou arquivar um produto

- **Consultar:** pesquise por SKU, nome ou marca, ou filtre por **Estado**; a linha abre o detalhe (SKU, categoria, preços, **Margem**, **IVA**, **Stock Mínimo**, separadores **Stock** e **Variantes**). **Stock por localização** mostra **Quantidade**, **Reservada** e **Disponível** em cada localização (ou «Sem stock registado em nenhuma localização.»), a quem pode consultar o inventário.
- **Editar:** **Editar** (detalhe ou **⋯**) › **Guardar Alterações** — «Produto actualizado com sucesso.» O SKU não muda.
- **Arquivar:** **⋯ › Arquivar** e confirme — «Produto "…" arquivado.»; fica **Inactivo** e deixa de poder ser editado.

> **Atenção:** o separador **Variantes** é só de consulta: ainda não se criam variantes neste ecrã.

### Como dar entrada de stock

1. **Movimentações** › **Nova Movimentação** › cartão **Entrada**.
2. **Produto** (e **Variante**, se aplicável); **Localização de destino** e **Quantidade** (a unidade aparece por baixo).
3. Opcional, em **Referência**: **Tipo de documento** (Recebimento de compra, Ajuste de inventário, Devolução de venda, Produção (saída), Manual), **Nº do documento**, **Motivo**, **Observações**.
4. Clique em **Registar Entrada** — «Entrada de stock registada com sucesso.»

> **Nota:** para mercadoria de fornecedores, registe primeiro **Registar recepção** no pedido de compra, em [Compras](01-compras.md) — é ela que cria a conta a pagar. Como os itens de Compras não estão ligados ao catálogo, a recepção não mexe no stock deles («sem produto (não entra em stock)»): dê a entrada aqui, com **Recebimento de compra** e o número da guia do fornecedor.

<!-- captura: 03-inventario/movimentacao-nova.png | /inventario/movimentacoes/nova -->
![Escolha do tipo de movimentação](img/03-inventario/movimentacao-nova.png)

<!-- captura: 03-inventario/movimentacao-entrada.png | /inventario/movimentacoes/nova/entrada -->
![Registar Entrada de Stock](img/03-inventario/movimentacao-entrada.png)

### Como dar saída de stock

1. **Nova Movimentação** › **Saída**; **Produto** (e **Variante**); **Localização de origem** e **Quantidade**.
2. Opcional: **Tipo de documento** (Venda, Ordem de produção, Perda / quebra, Ajuste de inventário, Manual), **Motivo**, **Observações**.
3. Clique em **Registar Saída** — «Saída de stock registada com sucesso.»

Só sai o stock **disponível** (saldo − reservado): com saldo 10 e 10 reservados, não se dá saída de 10 por aqui — o reservado só sai quando a encomenda ou a ordem de produção o consome. Sem stock suficiente, aparece «Stock insuficiente na localização de origem para a quantidade indicada. Ajuste a quantidade ou escolha outra localização.» O stock nunca fica negativo e o reservado nunca passa do saldo: a base de dados garante-o.

### Como transferir stock entre localizações

1. **Nova Movimentação** › **Transferência**; **Produto** (e **Variante**).
2. **Localização de origem** e **Localização de destino** (o destino não lista a origem), **Quantidade**, **Motivo** (obrigatório), **Observações**.
3. Clique em **Registar Transferência**.

**Resultado:** painel **Transferência concluída** com o **Movimento de saída** na origem e o **Movimento de entrada** no destino; o saldo total não muda. **Registar outra** repete; **Ver transferências** abre **Transferências de Stock** (Produto, Qtd, Origem, Destino, Data — cada transferência em duas linhas; botões **Nova Transferência** e **Ver Todas as Movimentações**).

> **Atenção:** em **Transferências de Stock**, **Produto**, **Origem** e **Destino** mostram ainda códigos internos. Para ver nomes, use **Movimentações** com **Tipo** «Transferência (saída)» ou «Transferência (entrada)».

### Como consultar as movimentações

**Movimentações** lista os movimentos mais recentes (**Tipo**, **Produto** com nome e SKU, **Qtd**, **Motivo**, **Data**) — os registados aqui e os de compras, vendas, produção e contagens. O filtro **Tipo** escolhe Entrada, Saída, Ajuste, Transferência (entrada) ou Transferência (saída); **Pesquisar movimentações…** procura no nome ou SKU e no motivo.

<!-- captura: 03-inventario/movimentacoes-lista.png | /inventario/movimentacoes -->
![Movimentações de Stock](img/03-inventario/movimentacoes-lista.png)

### Como ver os produtos que precisam de reposição

Abra /stock/reposicao (ou **Reposição** no Dashboard de Stock). Uma linha por produto cujo saldo total (todas as localizações) está abaixo do **Stock Mínimo**: **Produto**, **Localização** (o nome, «Várias localizações» ou «Sem stock»), **Saldo Actual**, **Reservado**, **Disponível** e o alerta **Stock Baixo**.

### Como fazer uma contagem de stock (e acertar o stock)

1. Confirme que há uma série de numeração activa para contagens de stock no ano corrente ([Faturação, Caixa e Tesouraria](06-faturacao-caixa-tesouraria.md)) e abra /inventario/contagens › **Nova Contagem**.
2. **Configuração da Contagem:** **Responsável \*** (você), **Contagem Cega** («Não (saldos visíveis)» ou «Sim (saldos ocultos até fecho)»), **Localização (opcional)** e **Categoria (opcional)** (ou «Todas as localizações» / «Todos os produtos»), **Observações**.
3. **Abrir Contagem**: recebe número, fica **Em Contagem** e cria uma linha por produto e localização com stock, com o **Saldo Sistema** do momento.
4. Em **Itens de Contagem**, escreva **Qtd. Contada** e clique no ✓: o item passa a **Contado** e **Diferença** mostra o desvio.
5. Para um item que não contou, ou cuja diferença está explicada e **não deve** mexer no stock: ícone **Justificar discrepância**, motivo (5+ caracteres) › **Guardar Justificativa**. Fica **Justificado** e nunca é ajustado, mesmo com quantidade contada.
6. Sem itens **Pendentes**: **Reconciliar** › **Confirmar Reconciliação**.
7. **Concluir** › **Confirmar Conclusão**.

**Resultado:** a reconciliação cria uma entrada por item **Contado** com diferença positiva e uma saída por cada diferença negativa, com o motivo «Ajuste de contagem …»; esses itens passam a **Ajustado** e a contagem a **Reconciliada**. Depois de **Concluir**, não se altera. **Cancelar Contagem** › **Confirmar Cancelamento** anula-a (não depois de Concluída).

**Diferenças acima de 5 %** do **Saldo Sistema** (ou com saldo 0) precisam de aprovação: quem pode aprovar discrepâncias (Administrador, Gestor — não o Operador) clica em **Reconciliar** e fica registado como aprovador; para os outros, é recusada com «… acima do limiar de 5%. A reconciliação requer aprovação de um utilizador com permissão para aprovar discrepâncias.» Em alternativa, justifique o item.

**Efeitos noutros módulos:** os ajustes aparecem em **Movimentações** e alteram o stock disponível para vendas e POS. Nenhum lançamento contabilístico.

> **Atenção:** nas colunas **Produto** e **Localização** dos itens (e na mensagem acima de 5 %) aparecem ainda códigos internos.

<!-- captura: 03-inventario/contagem-detalhe.png | /inventario/contagens >primeiro -->
![Detalhe de uma contagem de stock](img/03-inventario/contagem-detalhe.png)

### Como criar uma categoria de activo

1. **Categorias de activos** (página **Categorias de Ativos**) › **Nova Categoria**.
2. **Identificação:** **Código \*** (ex.: EQ-TI), **Nome \***, **Descrição**. **Amortização:** **Método de Amortização** (Linear, Dígitos dos Anos, Unidades de Produção, Saldos Decrescentes), **Vida Útil (anos) \***, **Valor Residual (%)**, **Intervalo Preventiva (dias)**.
3. Clique em **Criar Categoria** — «Categoria criada com sucesso!»

Para alterar, **⋯ › Editar** › **Guardar Alterações** (o **Código** não muda; **Categoria activa** desligado impede o uso em novos activos).

<!-- captura: 03-inventario/categorias-lista.png | /inventario/categorias -->
![Categorias de Ativos](img/03-inventario/categorias-lista.png)

### Como registar um activo

**Antes de começar:** uma categoria de activo e uma localização activa.

1. **Activos** (página **Gestão de Ativos**) › **Novo Ativo**.
2. **Informações Básicas:** **Código Interno \*** (ex.: INF-001), **Categoria \***, **Nome do Ativo \***; **Descrição**, **Marca**, **Modelo**, **Número de Série**.
3. **Informações Financeiras:** **Data de Aquisição \***, **Valor de Compra (MT) \***, **Vida Útil (anos) \***, **Valor Residual (MT)**.
4. **Localização e Estado:** **Localização \***, **Estado Inicial** (Novo ou Em Uso), **Método de Amortização**. **Informações Adicionais:** **Observações**.
5. Clique em **Guardar Ativo** — «Ativo criado com sucesso!»

<!-- captura: 03-inventario/ativos-lista.png | /inventario/ativos -->
![Gestão de Ativos](img/03-inventario/ativos-lista.png)

### Como mudar o estado de um activo (colocar em uso, baixar, arquivar)

1. Abra o activo; no topo (e no **⋯** da lista) aparecem só os estados permitidos (por exemplo **Em Uso**, **Em Manutenção**, **Obsoleto**, **Baixado**).
2. Clique no estado. Para **Baixado**, escreva em **Observações** o motivo (opcional) › **Confirmar Baixa** — irreversível.
3. Um activo **Baixado** pode ainda sair das listas com **Arquivar** › **Arquivar Ativo** (também irreversível).

**Resultado:** «Ativo transitado para …» ou «Ativo arquivado com sucesso.». Para alterar dados (categoria, nome, descrição, marca, modelo, valor de compra, vida útil, localização), **Editar** › **Guardar Alterações** — não num activo **Baixado**.

### Como anexar documentos a um activo

1. Separador **Documentos** › **Tipo de documento** (Manual, Certificado, Garantia, Factura / Nota Fiscal ou Outro).
2. **Carregar documento do ativo** e escolha o ficheiro (PDF, imagem ou Office, máx. 10 MB) — «Documento carregado com sucesso.»; **Carregar outro** repete.

**Resultado:** o documento aparece em **Documentos anexados**, com tipo e data; **Descarregar** abre-o; caixote › **Remover** apaga-o de vez. O detalhe tem ainda **Informações**, **Movimentações** e **Amortização** (método, vida útil e, depois de processada, % amortizada e acumulada).

<!-- captura: 03-inventario/ativo-detalhe.png | /inventario/ativos >primeiro -->
![Detalhe de um activo](img/03-inventario/ativo-detalhe.png)

### Como movimentar um activo (mudar de localização ou de responsável)

1. No activo (que não pode estar **Baixado**), **Movimentar**. **Transferência** mostra a origem (localização e responsável actuais).
2. Indique **Localização de destino** (nome ou código; só activas), **Responsável de destino** (nome ou e-mail), ou ambos; **Motivo** (obrigatório) e **Observações (opcional)**.
3. Clique em **Registar movimentação** — «Movimentação registada.»

**Resultado:** o activo fica com a nova localização e/ou responsável (o estado não muda); a movimentação aparece em **Movimentações** (Data, Tipo, Localização, Responsável, Motivo). Um destino igual à situação actual é recusado com «A transferência não muda a localização nem o responsável do ativo».

### Como processar a amortização do mês

**Antes de começar:** perfil Administrador; os activos a amortizar estão **Em Uso**.

1. /inventario/relatorios › cartão **Amortizações** › **Ver Relatório** (ou /inventario/amortizacao).
2. **Processar amortização do mês** e confirme na janela «Processar a amortização de MM/AAAA?».

**Resultado:** calcula a amortização do mês corrente (hora de Maputo) de cada activo **Em Uso** que ainda não a tenha, pelo seu método, vida útil e valor residual — por exemplo «Amortização de 10/2026: 3 ativo(s) processado(s).», ou «A amortização de 10/2026 já estava processada.». Repetir é seguro: nenhum activo é amortizado duas vezes no mesmo mês, e os adquiridos depois desse mês ficam de fora.

**Efeitos noutros módulos:** nenhum — **não cria lançamentos contabilísticos**; registe-os com um [lançamento manual](05-contabilidade.md#como-criar-um-lançamento-manual).

> **Atenção:** só se processa o mês corrente. Um mês que ficou por processar já não se processa a partir deste ecrã.

### Como agendar e acompanhar uma manutenção

1. **Manutenção** › **Nova Manutenção**.
2. **Informações Básicas:** **Ativo \***, **Tipo \*** (Preventiva, Corretiva, Inspecção, Calibração), **Título \***, **Descrição \***. **Agendamento e Prioridade:** **Prioridade** (Baixa, Média, Alta, Crítica), **Data Agendada \***, **Custo Estimado (MT)**, **Observações**.
3. **Criar Manutenção** — fica **Agendada**.
4. Acompanhe com os botões: **Iniciar** (→ **Em Andamento**), **Aguardar orçamento** (→ **Orçamento**), **Retomar** (→ **Em Andamento**), **Concluir** (→ **Concluída**), **Cancelar** › motivo opcional › **Confirmar Cancelamento**.

**Resultado:** cada mudança mostra «Manutenção transitada para …» (ou «Manutenção cancelada.»). Ao **Iniciar**, um activo **Em Uso** passa automaticamente a **Em Manutenção**; ao concluir, volta a **Em Uso**; cancelar não muda o activo. O activo e as peças têm de ser da própria empresa. O detalhe tem **Detalhes**, **Custos** e **Relatório**; as manutenções agendadas com data passada contam em «Manutenções Pendentes».

> **Atenção:** ainda não se regista o **Custo Real** nos ecrãs. A edição altera título, prioridade, data agendada, descrição, custo estimado e observações.

<!-- captura: 03-inventario/manutencao-lista.png | /inventario/manutencao -->
![Manutenção de Ativos](img/03-inventario/manutencao-lista.png)

### Como criar um inventário físico de activos

1. **Inventário Físico** › **Novo Inventário**.
2. **Identificação:** **Código \*** (ex.: INV-2026-001), **Data de Início \***, **Título \***; **Data Prevista de Conclusão**, **Localização Principal**, **Descrição**, **Observações**.
3. **Criar Inventário** — «Inventário físico criado com sucesso!»; fica **Planeado**, com separadores **Detalhes**, **Contagem**, **Equipa** e **Discrepâncias** e totais Ativos esperados, Contados, Discrepâncias e Progresso.

### Como contar os activos num inventário físico

1. **Agendar** («Inventário agendado.» → **Agendado**); no dia, **Iniciar** (→ **Em andamento**): em **Contagem** surge uma linha por activo da empresa, com o **Estado esperado**.
2. Em cada linha, **Registar contagem**: **Encontrado** ou **Não encontrado**, **Estado encontrado**, **Observações** › **Registar contagem** («Contagem registada.»). O ecrã abre com **Encontrado** e o estado esperado (ou a contagem anterior).
3. O **Resultado** passa de «Por contar» a «Encontrado»/«Não encontrado»; não encontrado, ou noutro estado, fica com «· discrepância» e conta em **Discrepâncias**.
4. **Pausar** / **Retomar** interrompem (pausado, não se regista contagem).
5. Todos contados: **Concluir** («Inventário concluído.»).

**Resultado:** **Concluído**, com totais de contados e discrepâncias. **Cancelar inventário** (antes de concluído) anula-o sem volta. Concluir não altera os activos: corrija-os na ficha ([estado](#como-mudar-o-estado-de-um-activo-colocar-em-uso-baixar-arquivar) ou [movimentação](#como-movimentar-um-activo-mudar-de-localização-ou-de-responsável)).

> **Atenção:**
> - A contagem inclui **todos** os activos da empresa, qualquer que seja a **Localização Principal**.
> - O inventário não se edita depois de criado, e **Equipa** não permite acrescentar membros.
> - Para contar **produtos**, use as [Contagens de Stock](#como-fazer-uma-contagem-de-stock-e-acertar-o-stock).

<!-- captura: 03-inventario/fisico-lista.png | /inventario/fisico -->
![Inventário Físico](img/03-inventario/fisico-lista.png)

## Efeitos de outros módulos no stock

| Operação | Onde | Efeito no stock |
|---|---|---|
| Recepção de mercadoria | [Compras](01-compras.md) | Entrada de cada item ligado a um produto do catálogo, na localização de destino (os itens criados em Compras não têm produto: entrada manual) |
| Venda no POS | [Vendas & POS](04-vendas-e-pos.md) | Saída imediata |
| Encomenda de venda confirmada / entregue / cancelada | [Vendas & POS](04-vendas-e-pos.md) | Reserva, depois saída ou libertação da reserva |
| Devolução ou troca de venda | [Vendas & POS](04-vendas-e-pos.md) | Entrada do devolvido (e saída do dado em troca) |
| Ordem de produção | [Projetos e Produção](08-projetos-e-producao.md) | Ao liberar, reserva os materiais no armazém de código `MP`; **Registar consumo** dá-lhes saída de imediato; ao concluir, saída do reservado e entrada do produto acabado no armazém `PA`; ao cancelar, liberta as reservas |

Todos aparecem em **Movimentações**; sem stock suficiente, a operação do outro módulo é recusada com a mesma mensagem.

## Estados

### Produto

**Activo** (em uso em compras, vendas e stock) → **Inactivo** com **Arquivar** (Administrador, Gestor, Operador); Inactivo não se edita.

### Activo

| Estado | Significado | Pode passar a |
|---|---|---|
| Novo | Registado, ainda não em utilização | Em Uso, Baixado |
| Em Uso | Em utilização normal | Em Manutenção, Em Transferência, Obsoleto, Baixado |
| Em Manutenção | Em reparação ou revisão (também ao **Iniciar** uma manutenção) | Em Uso, Obsoleto, Baixado |
| Em Transferência | A ser mudado de sítio | Em Uso, Baixado |
| Obsoleto | Já não serve, mas ainda não saiu | Baixado |
| Baixado | Saiu do património; irreversível | Pode ser **Arquivado** |

Todas as mudanças de estado (activo, manutenção, contagem, inventário físico): Administrador, Gestor, Operador.

### Manutenção

| Estado | Pode passar a |
|---|---|
| Agendada | Em Andamento (**Iniciar**), Cancelada |
| Em Andamento | Orçamento (**Aguardar orçamento**), Concluída (**Concluir**), Cancelada |
| Orçamento | Em Andamento (**Retomar**), Cancelada |
| Concluída · Cancelada | — (finais) |

### Contagem de stock

| Estado | Significado | Pode passar a |
|---|---|---|
| Em Contagem | Aberta, a registar quantidades | Reconciliada, Cancelada |
| Reconciliada | Ajustes aplicados | Concluída, Cancelada |
| Concluída | Fechada, inalterável | — |
| Cancelada | Anulada | — |

O filtro inclui também **Rascunho**, mas as contagens abertas no ecrã começam em **Em Contagem**. Cada **item** está **Pendente**, **Contado**, **Justificado** ou **Ajustado**.

### Inventário físico

| Estado | Pode passar a |
|---|---|
| Planeado | Agendado (**Agendar**), Cancelado |
| Agendado | Em andamento (**Iniciar**, gera a lista), Cancelado |
| Em andamento | Concluído (**Concluir**, sem activos por contar), Pausado (**Pausar**), Cancelado |
| Pausado | Em andamento (**Retomar**), Cancelado |
| Concluído · Cancelado | — (finais; Cancelado não se retoma) |

## Erros frequentes

| Mensagem mostrada | Porquê | O que fazer |
|---|---|---|
| Stock insuficiente. Disponível: X, solicitado: Y. / Stock insuficiente para a quantidade indicada. | A origem não tem a quantidade **disponível** (saldo − reservado) | Reduza, mude de localização ou registe primeiro uma entrada |
| Localização de origem e destino não podem ser iguais | Mesma localização na transferência | Escolha outro destino |
| Motivo é obrigatório | Transferência de stock ou movimentação de activo sem motivo | Preencha o motivo |
| Quantidade deve ser positiva | Quantidade zero ou negativa | Indique mais de zero |
| Já existe um produto com o SKU "…". | SKU repetido | Use outro SKU |
| Taxa de IVA deve ser 0 (isento) ou 0.16 (16%) | Produto antigo gravado com outra taxa, editado sem escolher a taxa | Escolha **16%** ou **0% (isento)** |
| Já existe uma contagem em aberto (…) para esta localização. | Outra contagem **Em Contagem** na mesma localização | Termine ou cancele a existente |
| Série activa para tipo "CONTAGEM_STOCK" no ano … não encontrada. Crie a série … primeiro. | Falta a série das contagens do ano | Peça a quem gere as séries (Administrador ou Financeiro) que a crie |
| Existem N item(s) PENDENTE(s) sem justificativa. Registe contagem ou justifique antes de reconciliar. | Itens por contar | Conte ou justifique cada um |
| Item …: discrepância de X% acima do limiar de 5%. A reconciliação requer aprovação de um utilizador com permissão para aprovar discrepâncias. | Diferença acima de 5 % (ou saldo 0) sem permissão de aprovar | Confirme; peça ao Administrador ou Gestor que reconcilie, ou justifique o item |
| Não é possível reconciliar: a quantidade contada fica abaixo do stock reservado (… contado X, reservado Y). Liberte as reservas em excesso … | Contou-se menos do que está reservado para encomendas ou ordens de produção; a reconciliação não altera nada | Cancele ou ajuste as encomendas/ordens que detêm as reservas desse produto e reconcilie de novo (ou justifique o item) |
| Justificativa deve ter pelo menos 5 caracteres · Indique a quantidade contada | Justificação curta; ✓ sem quantidade | Corrija |
| Contagem "…" não está em estado EM_CONTAGEM. · Este item já foi ajustado na reconciliação. | Contagem já reconciliada, concluída ou cancelada; item já acertado | Abra nova contagem, se preciso |
| Transição inválida (activo): de "…" para "…". | Mudança de estado não permitida ([Estados](#activo)) | Use os botões do detalhe |
| Já existe uma categoria com o nome "…". | Categoria de produto repetida | Outro nome, ou edite a existente |
| O plano … permite até … armazém(ns) activo(s), e esse limite já foi atingido. Para acrescentar mais, mude de plano em Definições › Subscrição (/definicoes/faturacao) ou desactive um armazém. | Armazém acima do limite do plano | Mude de plano ou desactive um armazém |
| A transferência não muda a localização nem o responsável do ativo | Destino igual à situação actual | Escolha outra localização ou responsável |
| Ativo não encontrado · Produto não encontrado | Na manutenção, activo ou peça que não pertence à empresa (ou foi removido) | Escolha um activo e peças da lista |
| Existem N ativos por contar · Só é possível registar contagens com o inventário em andamento | Concluir com activos por contar; contar com o inventário pausado, concluído ou cancelado | Conte os que faltam; retome o inventário |
| Ficheiro demasiado grande (máx. 10 MB). · Tipo de ficheiro não permitido. | Documento acima de 10 MB ou formato não aceite | Comprima, divida ou converta para PDF |

## Perguntas frequentes

**Onde vejo quanto stock tenho de um produto?** No separador **Stock** do produto (quantidade, reservada e disponível por localização); em **Reposição de Stock**, os abaixo do mínimo; em **Movimentações**, o histórico.

**Qual é a diferença entre «Inventário Físico» e «Contagens de Stock»?** O primeiro verifica **activos**; as segundas contam **produtos** e acertam o stock.

**Posso apagar um movimento de stock errado?** Não. Registe o movimento contrário (por exemplo, uma entrada para anular uma saída errada) e explique no **Motivo**.

**O Financeiro e o perfil Leitura podem usar este módulo?** Consultam todas as páginas, mas não criam nem alteram registos.
