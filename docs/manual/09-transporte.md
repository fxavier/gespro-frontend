# 9. Transporte e Logística

> **Para quem:** Administrador, Gestor, Operador (consulta: Financeiro, Leitura) · **Onde:** menu › Transporte & Logística

## Objectivo do módulo

O módulo de Transporte gere a frota: viaturas e documentos, motoristas e disponibilidade, rotas, actividades de transporte, entregas a clientes (com prova de entrega), abastecimentos e manutenções. O painel inicial mostra os indicadores e os alertas de documentos a expirar e de manutenções em atraso.

O objectivo é **pôr a mercadoria no cliente com a viatura e o motorista em condições** — documentos válidos, inspecção sem avarias, carta em dia — e saber quanto custa a frota em combustível e manutenção.

| | |
|---|---|
| **Que problema resolve** | Seguros e inspecções caducados descobertos numa operação STOP, entregas sem prova de recepção, combustível sem controlo de consumo. |
| **Quem usa** | Operador e responsável de logística; Gestor para os indicadores. |
| **O que entra** | Viaturas, documentos, motoristas, rotas, entregas, abastecimentos, manutenções e inspecções. |
| **O que sai** | Alertas de documentos a expirar, entregas com prova, consumo médio (km/L) e custo de combustível. |
| **Liga-se a** | [Vendas](04-vendas-e-pos.md) (o que se entrega), [Inventário](03-inventario.md) (a viatura como activo). |

> **Atenção:** os registos deste módulo não mexem no stock, na caixa nem na contabilidade. Uma entrega **Entregue** não baixa stock (a saída aconteceu na venda), a taxa de entrega não gera movimento de caixa e o combustível não lança na contabilidade — a factura do posto regista-se como despesa pelo circuito de fornecedores.

## Exemplo prático — entregar 100 sacos na obra da Machava

**Situação:** a Construções Machava comprou 100 sacos de cimento e 200 varões (ver [Faturação](06-faturacao-caixa-tesouraria.md#exemplo-prático--da-proposta-ao-dinheiro-no-banco)). A Ana organiza a entrega com o camião da loja e o motorista Jorge Mabote.

| # | Passo | Dados | Resultado |
|---|---|---|---|
| 1 | [Registar a viatura](#como-registar-uma-viatura) e [carregar documentos](#como-carregar-um-documento-de-viatura-ou-motorista) | `AAB 123 MC`, **Pesado de Mercadorias**, Isuzu NPR, **4** **Toneladas (ton)**, «Maputo»; **Seguro** e **Inspecção** com validade | Documentos **Válidos** |
| 2 | [Registar o motorista](#como-registar-um-motorista-e-gerir-a-disponibilidade) | Jorge Mabote, categorias «B, C», validade em 2028 | **Activo** |
| 3 | [Inspecção de rotina](#como-mudar-o-estado-de-uma-viatura-registar-manutenção-ou-inspecção) | pneus, travões e luzes **OK** | Um item em **Avaria** impediria iniciar a rota |
| 4 | [Planear e iniciar a rota](#como-planear-e-executar-uma-rota) | «Armazém → Obra Machava», 18 km, 45 min | **Planeada** → no dia **Activa**; camião **Em Actividade** |
| 5 | [Criar e acompanhar a entrega](#como-criar-e-acompanhar-uma-entrega) | Código do Cliente `400300400`, morada da obra, **Alta**, CIM-50 × 100 (5 000 kg), VAR-12 × 200 | **Agendada** → **Em Trânsito** → **Entregue**, Recebedor «Eng.º Tembe», prova **Assinatura** |
| 6 | [Abastecer no regresso](#como-registar-um-abastecimento) | **Diesel**, **60** L a **87,00** MT/L (valor de exemplo), 480 km desde o último | **Valor Total 5 220,00**; consumo médio **8 km/L** |

**Resultado esperado:** entrega **Entregue** com o separador **Prova de Entrega**; rota **Concluída** e camião de novo **Disponível**; o custo de combustível do mês no Dashboard; e, 30 dias antes de o seguro caducar, o alerta **A Expirar** no Dashboard e no sino de notificações.

## Conceitos

| Termo | O que é |
|---|---|
| Viatura | Veículo da frota, identificado pela **Matrícula**, com tipo, capacidade, estado e documentos. |
| Motorista | Pessoa habilitada a conduzir, com carta de condução, contacto e disponibilidade. |
| Documento | Livrete, inspecção, seguro, licença, manifesto, taxa de rádio (viatura) ou carta de condução, BI (motorista), com validade e ficheiro anexo. |
| Estado do documento | **Válido**, **A Expirar** (dentro do prazo de alerta, 30 dias por omissão) ou **Expirado**. Calculado pela validade ao carregar e recalculado todos os dias; não se escolhe à mão. |
| Actividade | Serviço de transporte (deslocação, missão de serviço, transporte de mercadorias ou de pessoal, manutenção em campo), numerado na série **ATI**. |
| Rota | Percurso planeado entre **Origem** e **Destino**, com viatura e motorista; código **RT/ano/número**. |
| Entrega | Compromisso de levar mercadoria a um cliente numa data; série **ENT**. |
| Prova de entrega | Nome de quem recebeu e assinatura, foto ou código. |
| Checklist (inspecção) | Verificação da viatura item a item (OK, Avaria, Falta). |
| Abastecimento | Combustível: litros, preço por litro, quilómetros. |

**Aptidão para iniciar uma rota ou actividade.** Ao passar a **Activa** (rota) ou **Em Curso** (actividade), o sistema exige viatura e motorista atribuídos e aptos: viatura **Disponível**, sem documentos expirados e com a última inspecção sem itens em **Avaria** ou **Falta**; motorista disponível, com carta válida e sem conflito de agenda. Nessa altura a viatura passa a **Em Actividade**; ao concluir ou cancelar volta a **Disponível**. Pausar a rota ou suspender a actividade mantém-na **Em Actividade**; trocar a viatura de uma rota ou actividade iniciada devolve a antiga a **Disponível** e ocupa a nova.

## Ecrãs

| Ecrã | Endereço | Para quê | Perfis |
|---|---|---|---|
| Transporte & Logística › Dashboard | `/transporte` | Indicadores, **Alertas Operacionais**, **Atividades Recentes**; **Nova Rota**, **Nova Atividade** | Todos com acesso |
| Transporte & Logística › Viaturas | `/transporte/veiculos` | **Gestão de Viaturas**; filtros **Estado**, **Tipo**; pesquisa por matrícula, marca ou modelo; **Nova Viatura** | Todos |
| Ficha da viatura | `/transporte/veiculos/<viatura>` | Separadores **Ações**, **Documentos**, **Manutenções**, **Última Inspecção** | Todos (acções: Admin, Gestor, Operador) |
| Transporte & Logística › Motoristas | `/transporte/motoristas` | **Gestão de Motoristas**; filtro **Estado**; pesquisa por nome ou número de carta; **Novo Motorista** | Todos |
| Ficha do motorista | `/transporte/motoristas/<motorista>` | Separadores **Documentos**, **Disponibilidade** | Todos |
| Transporte & Logística › Rotas | `/transporte/rotas` | Lista; filtro **Estado**; pesquisa por nome ou código; **Nova Rota** | Todos |
| Ficha da rota | `/transporte/rotas/<rota>` | Separadores **Ações**, **Pontos de Entrega**, **Descrição** | Todos |
| Transporte & Logística › Combustível | `/transporte/combustivel` | Abastecimentos e indicadores; filtro **Combustível**; pesquisa por viatura ou posto; **Registar Abastecimento** | Todos |
| Atividades (atalho no Dashboard) | `/transporte/atividades` | **Atividades de Transporte**; filtros **Estado**, **Prioridade**, **Tipo**; pesquisa por título ou código; **Nova Atividade** | Todos |
| Manutenção (atalho no Dashboard) | `/transporte/manutencao` | **Manutenção de Viaturas**: intervenções e custo total; filtro **Tipo**; pesquisa por viatura ou descrição | Todos |
| Detalhe da manutenção | `/transporte/manutencao/<manutenção>` | Data, quilometragem, responsável, oficina, descrição, peças, próxima manutenção; **Ver Viatura** | Todos |
| Transporte & Logística › Entregas | `/transporte/entregas` | **Entregas**; filtros **Estado**, **Prioridade**; pesquisa por número ou cliente; **Nova Entrega** | Todos |
| Ficha da entrega | `/transporte/entregas/<entrega>` | Separadores **Ações**, **Itens**, **Prova de Entrega** | Todos |
| Transporte & Logística › Documentos das viaturas | `/transporte/veiculos/documentos` | Todos os documentos de viaturas (só consulta) | Todos |
| Transporte & Logística › Documentos dos motoristas | `/transporte/motoristas/documentos` | **Documentos de Motoristas**, com contagem de expirados e a expirar (só consulta) | Todos |

As pesquisas procuram partes do texto, sem distinguir maiúsculas. Os documentos só se carregam na ficha da viatura ou do motorista. Sem permissão de consulta, o grupo **Transporte & Logística** não aparece no menu e os endereços mostram **Sem permissão**.

<!-- captura: 09-transporte/dashboard.png | /transporte -->
![Dashboard de Transporte](img/09-transporte/dashboard.png)

### O Dashboard

Indicadores: **Viaturas Disponíveis** (face ao total) · **Entregas em Trânsito** (com a percentagem de entregas feitas até à data agendada) · **Custo de Combustível** (soma dos abastecimentos) · **Alertas Activos** (documentos a expirar ou expirados e manutenções preventivas em atraso) · **Atividades em Curso** (face ao total) · **Total de Motoristas**.

**Alertas Operacionais** mostra até 10 alertas, por exemplo «Viatura ABC-123-MP: SEGURO (nº …) expira em …» ou «… manutenção preventiva prevista para … está em atraso.» — expirados a vermelho, os restantes a amarelo. Os alertas de documentos chegam também ao sino de notificações, uma vez por dia, quando o processo automático recalcula os estados; recebem-nos os utilizadores com permissão para consultar viaturas (todos os perfis de sistema).

## Tarefas

As acções desta secção exigem o perfil Administrador, Gestor ou Operador.

### Como registar uma viatura

1. **Viaturas** › **Nova Viatura**.
2. **Identificação**: **Matrícula**, **Tipo** (Ligeiro de Passageiros, Ligeiro de Mercadorias, Pesado de Mercadorias, Pesado de Passageiros, Motociclo, Outro), **Marca**, **Modelo**.
3. **Capacidade e Operação**: **Capacidade** e **Unidade** (Quilogramas (kg), Toneladas (ton), Metros cúbicos (m³), Passageiros), **Local de Actividade**, **Início de Actividade** e, opcionalmente, **Motorista Responsável**.
4. **Registar Viatura**.

**Resultado:** «Viatura registada.»; abre a ficha, no estado **Disponível**. Para alterar: **Editar** (na ficha ou no menu da linha) › **Guardar Alterações**. Uma viatura **Abatida** já não se edita.

<!-- captura: 09-transporte/viaturas-lista.png | /transporte/veiculos -->
![Gestão de Viaturas](img/09-transporte/viaturas-lista.png)

<!-- captura: 09-transporte/viatura-ficha.png | /transporte/veiculos >primeiro -->
![Ficha da viatura](img/09-transporte/viatura-ficha.png)

### Como carregar um documento de viatura ou motorista

**Antes de começar:** tenha o ficheiro (PDF, imagem ou Office, até 10 MB).

1. Na ficha da viatura (ou do motorista), separador **Documentos** › **Adicionar Documento**.
2. **Tipo de Documento** — viatura: Livrete, Inspecção, Seguro, Licença, Manifesto, Taxa de Rádio, Outro; motorista: Carta de Condução, Bilhete de Identidade, Outro.
3. **Número**, **Data de Emissão**, **Data de Validade** (posterior à emissão) e **Entidade Emissora**.
4. **Carregar ficheiro do documento** e escolha o ficheiro.

**Resultado:** «Documento carregado com sucesso.»; aparece na lista com **Descarregar ficheiro** e com o estado dado pela validade (**Válido**, **A Expirar** nos próximos 30 dias, ou **Expirado**).

> **Atenção:** preencha todos os campos **antes** de escolher o ficheiro — o documento é gravado no momento em que o ficheiro é carregado.

### Como mudar o estado de uma viatura, registar manutenção ou inspecção

A viatura não pode estar **Abatida**. Na ficha, separador **Ações**:

- **Mudar Estado** — clique num dos estados permitidos (ver [Estados](#estados)). Mensagem «Viatura em estado …».
- **Registar Manutenção** — **Tipo** (Preventiva ou Correctiva), **Data**, **Responsável**, **Descrição**; opcionalmente **Quilometragem**, **Fornecedor / Oficina**, **Custo (MZN)**, **Próxima Manutenção**, **Peças Substituídas**. Mensagem «Manutenção registada.»; aparece em **Manutenções** e em `/transporte/manutencao`. Uma Preventiva com **Próxima Manutenção** ultrapassada gera alerta no Dashboard.
- **Registar Inspecção (Checklist)** — **Data da Inspecção**, **Responsável** e, em **Itens**, o botão **Item** (+) com **Nome**, **Categoria** (Componente, Sobressalente, Acessório) e **Estado** (OK, Avaria, Falta). Mensagem «Checklist registado.»; a mais recente aparece em **Última Inspecção**.

### Como registar um motorista e gerir a disponibilidade

1. **Motoristas** › **Novo Motorista**.
2. **Dados Pessoais**: **Nome Completo**, **Contacto**; opcionalmente **Nº do BI**, **Local de Actividade**, **Morada**.
3. **Carta de Condução**: **Número da Carta**, **Categorias** (separadas por vírgula), **Data de Emissão**, **Validade**.
4. **Registar Motorista**.

**Resultado:** «Motorista registado.»; ficha no estado **Activo**. Em **Editar**, o campo **Estado** passa-o a **Inactivo** ou de volta a **Activo** › **Guardar Alterações** («Motorista atualizado.»). Nos formulários de rota, actividade, entrega e abastecimento só aparecem motoristas **Activos**.

Para o marcar indisponível: separador **Disponibilidade** › **Gerir Disponibilidade** › **Estado** **Indisponível**, **Motivo** (Férias, Ausência, Suspensão, Manual, Conflito de Agenda) e **Até (opcional)** › **Atualizar Disponibilidade** («Disponibilidade atualizada.»).

<!-- captura: 09-transporte/motoristas-lista.png | /transporte/motoristas -->
![Gestão de Motoristas](img/09-transporte/motoristas-lista.png)

### Como planear e executar uma rota

1. **Rotas** (ou **Nova Rota** no Dashboard) › **Nova Rota**.
2. **Rota**: **Nome**, **Origem**, **Destino**.
3. **Recursos e Planeamento**: **Viatura** e **Motorista** (podem ficar para depois), **Data de Início** e, opcionalmente, **Data de Fim**, **Distância (km)**, **Tempo Estimado (min)**, **Custo Estimado (MZN)**, **Descrição**, **Observações**.
4. **Criar Rota** — fica **Planeada**.
5. Na ficha, separador **Ações**: **Atribuir Viatura e Motorista** › **Guardar Recursos** (só em Planeada ou Pausada).
6. **Mudar Estado** › **Activa** para iniciar; depois **Pausada**, **Concluída** ou **Cancelada** (com **Motivo do Cancelamento** opcional › **Confirmar Cancelamento**).

**Resultado:** «Rota em estado …». O início verifica a [aptidão](#conceitos) da viatura e do motorista; concluir ou cancelar regista a data de fim e devolve a viatura a **Disponível**.

<!-- captura: 09-transporte/rota-nova.png | /transporte/rotas/novo -->
![Formulário Nova Rota](img/09-transporte/rota-nova.png)

### Como criar e acompanhar uma entrega

**Criar**

1. **Entregas** › **Nova Entrega**.
2. **Dados do Cliente**: **Código do Cliente**, **Nome**, **Telefone**. **Morada de Entrega**: **Endereço**, **Cidade**.
3. **Agendamento**: **Data Agendada**, **Prioridade** (Baixa, Normal, Alta, Urgente) e, se aplicável, **Taxa de Entrega (MZN)**.
4. **Recursos (opcional)**: **Viatura**, **Motorista**, **Rota**.
5. **Itens da Carga** (pelo menos um): **Código**, **Nome**, **Quantidade** e, opcionalmente, **Peso (kg)**, **Valor (MZN)**; **Adicionar Item** para mais linhas.
6. **Criar Entrega** — «Entrega criada com sucesso.»; fica **Pendente**.

**Atribuir recursos:** separador **Ações** › **Viatura**, **Motorista**, **Rota** › **Guardar Recursos** (só em Pendente ou Agendada).

**Fazer avançar** (separador **Ações** › **Mudar Estado**):

- **Agendada** e, no dia, **Em Trânsito** — imediatas.
- **Entregue** — em **Prova de Entrega**: **Recebedor**, **Tipo de Prova** (Assinatura, Foto ou Código) e **Nome/Assinatura**, **Referência da Foto** ou **Código de Confirmação** › **Confirmar Entrega**. Mensagem «Prova de entrega registada. Entrega concluída.»
- **Falhada** — **Motivo da Falha** › **Marcar como Falhada**; o contador **Tentativas** sobe. Pode voltar a **Agendada** ou ser **Cancelada**.
- **Cancelada** (de Pendente, Agendada ou Falhada) — **Motivo do Cancelamento** › **Confirmar Cancelamento**.

<!-- captura: 09-transporte/entregas-lista.png | /transporte/entregas -->
![Lista de entregas](img/09-transporte/entregas-lista.png)

<!-- captura: 09-transporte/entrega-nova.png | /transporte/entregas/nova -->
![Formulário Nova Entrega](img/09-transporte/entrega-nova.png)

> **Atenção:** o **Código do Cliente** é texto livre; o sistema não o liga à ficha do cliente em [Vendas](04-vendas-e-pos.md).

### Como registar e executar uma actividade de transporte

1. No Dashboard, **Nova Atividade** (ou **Atividades** › **Nova Atividade**).
2. **Atividade**: **Título**, **Tipo** (Deslocação, Missão de Serviço, Transporte de Mercadorias, Transporte de Pessoal, Manutenção em Campo, Outro), **Prioridade** (Baixa, Média, Alta, Urgente), **Local**.
3. **Agendamento e Recursos**: **Início Previsto** e, opcionalmente, **Conclusão Prevista** (posterior ao início), **Viatura**, **Motorista Responsável**; **Descrição** e **Observações** opcionais › **Criar Atividade**.
4. Na ficha, **Ações** › **Mudar Estado** › estado pretendido (ex.: **Em Curso**), **Descrição da transição** (obrigatória) › **Confirmar Transição**.

**Resultado:** «Atividade em estado …», registado no separador **Histórico** com utilizador e descrição. **Em Curso** verifica a [aptidão](#conceitos) de viatura e motorista. Só se edita em Planeada ou Suspensa.

### Como registar um abastecimento

1. **Combustível** › **Registar Abastecimento**.
2. **Viatura e Motorista**: ambos obrigatórios.
3. **Abastecimento**: **Data**, **Combustível** (Gasolina, Diesel, Etanol, Gás Natural (GNV)), **KM do Veículo**, **Litros**, **Valor/Litro (MZN)** — o **Valor Total (MZN)** calcula-se sozinho.
4. Opcionalmente **KM Percorridos (desde o último)**, **Posto**, **Nota Fiscal**, **Observações** › **Registar Abastecimento**.

**Resultado:** «Abastecimento registado.»; entra em **Litros Consumidos**, **Custo Total**, **Consumo Médio** (km/L) e no **Custo de Combustível** do Dashboard. Não se edita nem apaga depois de registado.

<!-- captura: 09-transporte/abastecimento-novo.png | /transporte/combustivel/novo -->
![Formulário Registar Abastecimento](img/09-transporte/abastecimento-novo.png)

## Estados

Todas as transições manuais: Administrador, Gestor ou Operador. Estados finais (sem saída) marcados com —.

### Viatura

| Estado | Significado | Pode passar a |
|---|---|---|
| Disponível | Pronta a usar; só esta inicia rotas ou actividades. | Em Actividade (também automático, ao iniciar), Em Manutenção, Inactiva, Abatida |
| Em Actividade | Em serviço; exige não haver documentos expirados. | Disponível (também automático, ao concluir ou cancelar) |
| Em Manutenção | Na oficina. | Disponível, Inactiva |
| Inactiva | Parada. | Disponível, Abatida |
| Abatida | Saiu da frota; já não se edita. | — |

### Rota e actividade

| Rota | Actividade | Significado | Pode passar a |
|---|---|---|---|
| Planeada | Planeada | Criada; a rota pode receber recursos. | Activa / Em Curso, Cancelada |
| Activa | Em Curso | Em execução; exige viatura e motorista aptos. | Pausada / Suspensa, Concluída, Cancelada |
| Pausada | Suspensa | Interrompida; a rota pode trocar recursos. | Activa / Em Curso, Cancelada |
| Concluída | Concluída | Terminada. | — |
| Cancelada | Cancelada | Anulada. | — |

### Entrega

| Estado | Significado | Pode passar a |
|---|---|---|
| Pendente | Criada. | Agendada, Cancelada |
| Agendada | Data e recursos confirmados. | Em Trânsito, Cancelada |
| Em Trânsito | A caminho do cliente. | Entregue (com prova), Falhada (com motivo) |
| Falhada | Não foi possível entregar. | Agendada, Cancelada |
| Entregue | Recebida pelo cliente. | — |
| Cancelada | Anulada. | — |

### Motorista

O **Estado Operacional** (Activo, Inactivo, Suspenso) aparece na lista e na ficha. Um motorista novo fica **Activo**; **Editar** › **Estado** alterna entre **Activo** e **Inactivo**. Não há opção no ecrã para o pôr **Suspenso**, e um motorista **Suspenso** não pode ser editado. A **Disponibilidade** (Disponível / Indisponível) gere-se no separador próprio.

## Erros frequentes

| Mensagem mostrada | Porquê | O que fazer |
|---|---|---|
| Sem permissão para esta operação | O seu perfil só permite consultar (Financeiro, Leitura). | Peça a um Administrador, Gestor ou Operador. |
| Preencha tipo, número, datas e entidade emissora antes de carregar. | Escolheu o ficheiro antes de preencher os dados. | Preencha os campos e carregue de novo. |
| Ficheiro demasiado grande (máx. 10 MB). | Excede o limite. | Reduza ou comprima o ficheiro. |
| Data de validade deve ser posterior à data de emissão | Datas trocadas. | Corrija as datas. |
| A viatura tem N documento(s) expirado(s). Renove antes de alocar. | Pôr Em Actividade com documentos expirados. | Carregue o documento renovado. |
| A viatura não está disponível (em manutenção, inactiva ou já em actividade). | Ao iniciar (ou trocar a viatura de uma rota ou actividade iniciada), a viatura não está **Disponível**. | Termine o que a ocupa, ponha-a **Disponível** ou escolha outra. |
| A rota requer viatura e motorista atribuídos antes de ser iniciada. / A atividade requer viatura e motorista alocados antes de ser iniciada. | Rota ou actividade sem viatura ou motorista. | Rota: **Guardar Recursos**; actividade: **Editar** e escolha-os. |
| Viatura …: documento (id: …) está expirado desde … | A viatura tem documentos expirados. | Renove o documento ou escolha outra viatura. |
| Viatura …: checklist — item "…" em estado "avaria". | A última inspecção tem itens em Avaria ou Falta. | Registe nova inspecção com os itens OK. |
| Carta de condução do motorista "…" expirou em … | Carta fora da validade. | Actualize a validade ou escolha outro motorista. |
| Motorista "…" está indisponível: … | Marcado como Indisponível. | Altere a disponibilidade ou escolha outro. |
| Conflito com a atividade "…" (…) | Viatura ou motorista já ocupados no mesmo período. | Outra data ou outros recursos. |
| A rota tem N ponto(s) de entrega por fechar. | Concluir com pontos de entrega abertos. | Feche os pontos antes de concluir. |
| Só é possível atribuir recursos a rotas PLANEADA ou PAUSADA. | Rota Activa, Concluída ou Cancelada. | Pause a rota antes de trocar recursos. |
| Só é possível atribuir recursos a entregas PENDENTE ou AGENDADA. | Entrega Em Trânsito ou terminada. | — |
| Recebedor e dados da prova são obrigatórios. | Falta quem recebeu ou o dado da prova. | Preencha os dois campos. |
| Indique o motivo da falha. | Falhada sem motivo. | Escreva o motivo. |
| Transição de … para … não é permitida. | Destino não permitido a partir do estado actual. | Ver [Estados](#estados). |
| Viatura e motorista são obrigatórios. | Abastecimento sem viatura ou motorista. | Escolha os dois. |
| Litros e valor/litro devem ser positivos. | Valores a zero ou negativos. | Corrija os valores. |
| Indique pelo menos uma categoria de carta. | **Categorias** vazio. | Escreva pelo menos uma categoria. |

## Perguntas frequentes

**Carreguei um seguro já vencido. Como aparece?**
Logo como **Expirado**, com alerta imediato em **Alertas Operacionais**. O aviso no sino chega com o processo automático diário.

**A viatura ficou Em Actividade sem eu mudar o estado. Porquê?**
Foi iniciada uma rota ou actividade com ela; volta a **Disponível** quando esta for concluída ou cancelada.

**Posso otimizar rotas ou atribuir viaturas automaticamente?**
Não. A atribuição de viatura e motorista é sempre manual.
