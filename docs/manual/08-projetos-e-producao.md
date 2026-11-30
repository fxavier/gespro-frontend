# 8. Projectos e Produção

> **Para quem:** Administrador, Gestor, Operador (consulta: Financeiro, Leitura) · **Onde:** menu › Projectos

## Objectivo do módulo

O grupo **Projectos** reúne duas áreas. Em **Projectos** regista os projectos e o seu estado, as tarefas num quadro Kanban, os marcos, as horas trabalhadas (timesheet) e a sua aprovação, e os riscos, a qualidade e as comunicações de cada projecto. Em **Produção** define as estruturas de produto (listas de materiais), os centros de trabalho e os roteiros, e acompanha cada ordem de produção da libertação à conclusão — reserva e consumo de materiais, controlo de qualidade e entrada do produto acabado no stock —, com indicadores de planeamento, capacidade, custos e mão-de-obra.

O objectivo é dar **controlo a trabalho que não é uma simples venda**: um projecto com prazo, orçamento e horas, ou um produto fabricado a partir de matérias-primas, com custo conhecido antes de produzir.

| | |
|---|---|
| **Que problema resolve** | Projectos geridos de memória, horas que ninguém regista nem aprova, riscos descobertos tarde; produção sem receita de materiais, sem custo por unidade e sem rasto no stock. |
| **Quem usa** | Gestor (projectos, riscos, aprovação de horas, estruturas, ordens); Operador (tarefas, timesheets, produção). |
| **O que entra** | Projectos (prazos, orçamento, horas), tarefas, marcos, horas, riscos; estruturas de produto (BOM), centros de trabalho, roteiros, ordens de produção, consumos e avaliação de qualidade. |
| **O que sai** | Kanban, cronograma, relatórios de progresso, matriz de risco, horas aprovadas; custo planeado de cada produto, materiais reservados e consumidos, produto acabado em stock, indicadores de produção. |
| **Liga-se a** | [Recursos Humanos](07-recursos-humanos.md) (colaboradores nas timesheets), [Inventário](03-inventario.md) (reserva e consumo dos materiais, entrada do produto acabado). |

Algumas funções que existem no sistema ainda não têm botão no ecrã: estão assinaladas em caixas **Atenção**.

## Exemplo prático — abrir uma segunda loja e fabricar blocos

**Situação:** a Ferragens Boa Obra vai abrir uma loja na Matola e começar a fabricar blocos de cimento no quintal do armazém. A Marta (Gestor) gere os dois.

**Parte A — o projecto da loja**

| # | Passo | Dados | Resultado |
|---|---|---|---|
| 1 | [Criar o projecto](#como-criar-um-projecto) e [iniciá-lo](#como-mudar-o-estado-de-um-projecto) | PRJ-001 · Abertura da loja da Matola · **Interno** · **Alta** · 1 de Novembro a 31 de Janeiro · 850 000,00 MT · 400 h | Nasce em **Planeamento**; a 1 de Novembro, **Iniciar** → **Em Andamento** |
| 2 | [Tarefa](#como-criar-e-editar-uma-tarefa) e [marco](#como-criar-um-marco) | `TAR-001` «Levantamento de medidas», prazo 8 de Novembro, **Alta**; marco «Licença municipal aprovada», 30 de Novembro | Tarefa na coluna **A Fazer** do Kanban |
| 3 | [Registar](#como-registar-horas-timesheet) e [aprovar horas](#como-aprovar-ou-rejeitar-horas) | Jorge Mabote, PRJ-001, Tipo **Outro**, 4 de Novembro, 08:00–12:00 | **4 h** **Pendente** → **Aprovar** → **Aprovado** |
| 4 | [Registar um risco](#como-registar-um-risco) | «Atraso na licença municipal», Probabilidade **Alta** (3) × Impacto **Alto** (3), **Mitigar**, plano «Entregar o processo completo na primeira semana e acompanhar semanalmente» | Severidade **9 → Alto** (7–12) |
| 5 | [Acompanhar](#como-consultar-o-cronograma-e-os-relatórios) | `/projetos/cronograma`, `/projetos/relatorios` | Horas registadas, progresso e atrasos |

**Parte B — fabricar blocos de cimento**

1. **Produtos** em [Inventário](03-inventario.md#como-criar-um-produto): `AREIA` «Areia grossa» (Quilograma, compra 1,00 MT/kg) e `BLC-15` «Bloco de cimento 15 cm» (Unidade, venda 45,00).
2. **Armazéns da produção** em [Inventário](03-inventario.md#como-criar-uma-localização): `MP` «Matérias-primas» e `PA` «Produto acabado», do tipo **Armazém**. Os códigos têm de ser exactamente `MP` e `PA`. Com o `ARM-01` passam a ser três armazéns activos, o que exige o plano Profissional ou Empresarial.
3. **Estrutura** [`BOM-001`](#como-criar-uma-estrutura-de-produto-bom) «Bloco 15 cm», produto BLC-15, versão 1.0, Unidade de Produção «UN», quantidades **por bloco** (a ordem multiplica-as), e **Activar**:

   | Componente | Categoria | Qtd por bloco | Custo unit. | Custo |
   |---|---|---:|---:|---:|
   | Cimento Portland 50 kg (saco) | Matéria-Prima | 0,03 | 520,00 | 15,60 |
   | Areia grossa (kg) | Matéria-Prima | 7,5 | 1,00 | 7,50 |
   | **Custo de materiais por bloco** | | | | **23,10** |

   Num lote de 100 blocos: 3 sacos × 520,00 + 0,5 m³ de areia × 1 500,00 = 2 310,00 MT. Com venda a 45,00, a margem bruta sobre materiais é 21,90 por bloco, antes da mão-de-obra.
4. **[Centro](#como-gerir-os-centros-de-trabalho) e [roteiro](#como-criar-um-roteiro-de-produção)**: `BET-1` «Betoneira 1», **Máquina**, 250,00 MT/h, 8 h/dia; `ROT-001` com «Misturar» (20 min) e «Moldar e curar» (60 min) no BET-1, **Activado**.
5. **Materiais no MP** em [Inventário](03-inventario.md#como-transferir-stock-entre-localizações): transferir 15 sacos de CIM-50 de `ARM-01` para `MP` e receber 3 000 kg de areia em `MP` (na recepção da compra, **Localização de destino** MP).
6. **[Ordem de produção](#como-criar-uma-ordem-de-produção)**: 500 BLC-15 (5 lotes de 100), 10 a 12 de Novembro, **Alta**, ROT-001 → `OP/…` **Planeada**.
7. **[Liberar, produzir e concluir](#como-acompanhar-uma-ordem-de-produção)**:

   | Acção | Estado | Efeito no stock |
   |---|---|---|
   | **Liberar ordem** | Liberada | Reserva em MP 15 sacos (0,03 × 500) e 2 500 kg de areia (7,5 × 500) |
   | **Iniciar produção** | Em Produção | — |
   | **Aprovar qualidade** | Em Produção (qualidade **Aprovada**) | — |
   | **Concluir ordem** | Concluída | Saída de MP dos 15 sacos e dos 2 500 kg; entrada de 500 BLC-15 em PA |

   Custo de materiais da ordem: 500 × 23,10 = **11 550,00 MT**.

**Resultado esperado:** o projecto **Em Andamento** no Kanban, no cronograma e nos relatórios, com as horas aprovadas; a ordem **Concluída** e, em Inventário › Movimentações, as saídas de cimento e areia do MP e a entrada dos 500 blocos no PA. Para os vender ao balcão, transfira-os para o `ARM-01`: o POS dá saída do armazém activo principal (ver [Inventário](03-inventario.md)).

## Conceitos

| Termo | O que é |
|---|---|
| Projecto | Trabalho com início, prazo, orçamento planeado e horas estimadas, com um **Código** único na empresa (ex.: PRJ-001). |
| Tarefa | Unidade de trabalho de um projecto, com código, título e prazo; aparece no Kanban numa coluna por estado. |
| Marco | Data-chave de um projecto (entrega, aprovação). |
| Timesheet (registo de tempo) | Horas de um colaborador num projecto num dia, com hora de início e de fim; por aprovar até um Gestor decidir. |
| Risco | Ameaça com **Probabilidade** e **Impacto**; **Severidade** (1 a 16) = produto dos dois. |
| Registo de qualidade | Não-conformidade, inspecção, auditoria ou revisão de um projecto. |
| Comunicação | Reunião, ata, decisão, anúncio ou relatório de um projecto; não se altera depois de registada. |
| Estrutura de produto (BOM) | Componentes e quantidades para fabricar **uma unidade** de um produto. Só a **Activa** é usada pelas ordens. |
| Roteiro | Sequência de operações de fabrico, com tempos e custo por hora. |
| Centro de trabalho | Máquina, pessoa, célula ou linha onde se executa uma operação, com custo por hora e capacidade em horas por dia. |
| Ordem de produção (OP) | Pedido para fabricar uma quantidade até uma data; série **OP**. |
| Armazéns MP e PA | Localizações do tipo Armazém com os códigos `MP` (de onde saem os materiais) e `PA` (onde entra o produto acabado). |

## Ecrãs

| Ecrã | Endereço | Para quê | Perfis |
|---|---|---|---|
| Projectos › Dashboard | `/projetos` | Abre a lista de projectos | Todos com acesso |
| Projectos › Projectos | `/projetos/lista` | Pesquisa, filtros **Estado** e **Prioridade**; **Novo Projecto** (`/projetos/lista/novo`) | Criar: Admin, Gestor |
| Ficha do projecto | `/projetos/lista/<projecto>` | Dados, separadores **Marcos** e **Equipas**, botões de estado, **Kanban**, **Editar** | Estado e edição: Admin, Gestor |
| Kanban | `/projetos/lista/<projecto>/kanban` | Quadro das tarefas | Admin, Gestor, Operador |
| Projectos › Tarefas | `/projetos/tarefas` | Todas as tarefas; filtros **Estado**, **Prioridade**; **Nova Tarefa**; detalhe em `/projetos/tarefas/<tarefa>` | Admin, Gestor, Operador |
| Projectos › Timesheet | `/projetos/timesheet` | Registos de horas; pesquisa (projecto, colaborador, descrição), filtro **Tipo**, coluna **Estado**; **Registar Tempo**; detalhe **Registo de Tempo** em `/projetos/timesheet/<registo>` | Registar: Admin, Gestor, Operador · Aprovar: Admin, Gestor |
| Cronograma — | `/projetos/cronograma` | Gantt dos projectos activos | Todos |
| Marcos — | `/projetos/marcos` | Marcos de todos os projectos; **Novo Marco** | Criar: Admin, Gestor |
| Equipas — | `/projetos/equipa` | **Nova Equipa** | Admin, Gestor |
| Orçamentos — | `/projetos/orcamento` | **Novo Orçamento** | Admin, Gestor |
| Riscos — | `/projetos/riscos` | Indicadores, matriz de risco, lista; **Novo Risco** | Admin, Gestor |
| Qualidade — | `/projetos/qualidade` | Não-conformidades, inspecções, auditorias; **Novo Registo** | Admin, Gestor |
| Comunicações — | `/projetos/comunicacoes` | Reuniões, atas, decisões, anúncios; **Nova Comunicação** | Admin, Gestor |
| Relatórios — | `/projetos/relatorios` | Indicadores globais | Todos |
| Configurações — | `/projetos/configuracoes` | Política de aprovação de timesheet e tipos de tarefa por projecto | Admin, Gestor |
| Projectos › Produção | `/producao` | Atalhos para as dez áreas de produção | Todos com acesso |
| Estrutura de Produto (BOM) | `/producao/estrutura` | Pesquisa, filtro **Estado**; **Nova Estrutura**; ficha `/producao/estrutura/<estrutura>` com **Activar** / **Desactivar** | Admin, Gestor, Operador |
| Roteiros de Produção | `/producao/roteiros` | Pesquisa, filtro **Estado**; **Novo Roteiro**; ficha `/producao/roteiros/<roteiro>` com **Activar** / **Desactivar** | Admin, Gestor, Operador |
| Centros de Trabalho | `/producao/centros-trabalho` | Filtros **Tipo**, **Estado**; **Novo centro** | Admin, Gestor, Operador |
| Ordens de Produção | `/producao/ordens` | Pesquisa (número ou produto), filtros **Estado**, **Prioridade**; **Nova Ordem** | Admin, Gestor, Operador |
| Ficha da ordem | `/producao/ordens/<ordem>` | Dados, **Consumo de materiais**, **Controlo de qualidade**, acções; sub-ecrãs `…/registar-consumo` e `…/reprovar-qualidade` | Admin, Gestor, Operador |
| Planeamento (MRP) | `/producao/planeamento` | Ordens planeadas: **Em Planeamento**, **Urgentes**, **Atrasadas** | Todos |
| Capacidade (CRP) | `/producao/capacidade` | Centros, capacidade em h/dia, operações em curso | Todos |
| Mão de Obra | `/producao/mao-obra` | Assiduidade dos colaboradores (de [Recursos Humanos](07-recursos-humanos.md)) | Todos |
| Custos de Produção | `/producao/custos` | Custo estimado por ordem; **Ver detalhes** abre a ficha | Todos |
| Qualidade (produção) | `/producao/qualidade` | Estado de qualidade e taxa de conclusão das ordens | Todos |
| Relatórios (produção) | `/producao/relatorios` | Totais de ordens, custo realizado face ao estimado, taxa de qualidade, progresso médio | Todos |

> **Atenção:** os ecrãs marcados com «—» ainda não têm entrada no menu lateral. Abra-os escrevendo o endereço na barra do navegador (por exemplo, `/projetos/riscos`).

> **Nota:** o GestPro ainda não guarda documentos ao nível do projecto. O antigo ecrã `/projetos/documentos`, que os guardava só no navegador, foi retirado.

<!-- captura: 08-projetos-e-producao/projetos-lista.png | /projetos/lista -->
![Lista de projectos](img/08-projetos-e-producao/projetos-lista.png)

<!-- captura: 08-projetos-e-producao/producao-entrada.png | /producao -->
![Página de entrada da Produção](img/08-projetos-e-producao/producao-entrada.png)

## Tarefas

### Como criar um projecto

**Antes de começar:** perfil Administrador ou Gestor.

1. **Projectos › Projectos** › **Novo Projecto**.
2. **Código** (ex.: PRJ-001) e **Nome** — obrigatórios; o código é único na empresa.
3. **Tipo** (Interno, Externo, Pesquisa, Desenvolvimento) e **Prioridade** (Baixa, Média, Alta, Crítica).
4. **Data de Início** e **Data de Conclusão Prevista** (obrigatórias; a conclusão não pode ser anterior ao início).
5. Opcionalmente **Orçamento Planeado (MT)**, **Horas Estimadas**, **Tags** (separadas por vírgula), **Descrição**, **Observações** › **Criar Projecto**.

**Resultado:** «Projecto criado com sucesso.»; ficha no estado **Planeamento**. Com código repetido, o campo **Código** mostra «Já existe um projecto com o código «…».».

**Editar:** na ficha, **Editar** (não aparece em **Cancelado** nem **Arquivado**) › altere **Nome**, **Prioridade**, **Data de Conclusão Prevista**, **Orçamento Planeado (MT)**, **Horas Estimadas**, **Tags**, **Descrição** ou **Observações** (código, tipo e data de início não mudam) › **Guardar Alterações** — «Projecto actualizado com sucesso.»

<!-- captura: 08-projetos-e-producao/projeto-novo.png | /projetos/lista/novo -->
![Formulário Novo Projecto](img/08-projetos-e-producao/projeto-novo.png)

<!-- captura: 08-projetos-e-producao/projeto-ficha.png | /projetos/lista >primeiro -->
![Ficha do projecto](img/08-projetos-e-producao/projeto-ficha.png)

### Como mudar o estado de um projecto

**Antes de começar:** perfil Administrador ou Gestor.

No topo da ficha aparecem só os botões permitidos a partir do estado actual (ver [Estados](#projecto)): **Iniciar** (Planeamento → Em Andamento), **Retomar** (Pausado → Em Andamento), **Pausar**, **Concluir** (regista a data de conclusão real), **Arquivar** (de Concluído ou Cancelado) e **Cancelar projecto** › **Confirmar cancelamento** (um projecto cancelado já não se retoma; só se arquiva).

**Resultado:** «Estado do projecto actualizado.» Um projecto **Cancelado** ou **Arquivado** deixa de poder ser editado.

### Como criar e editar uma tarefa

**Antes de começar:** perfil Administrador, Gestor ou Operador; o projecto tem de existir.

1. **Projectos › Tarefas** › **Nova Tarefa**.
2. **Projecto \*** (pesquisa por código ou nome), **Código \*** (ex.: TAR-001), **Título \***, **Prazo \***, **Prioridade** (Baixa, Média, Alta, Crítica; por omissão Média) e **Descrição** opcional.
3. **Criar tarefa**.

**Resultado:** «Tarefa criada.»; fica **A Fazer**, no fim dessa coluna do Kanban.

**Editar:** na lista, abra a tarefa (detalhe com **Código**, **Projecto**, **Estado**, **Prioridade**, **Prazo**, **Progresso**, **Horas**) › **Editar** › **Título**, **Prazo**, **Prioridade**, **Descrição** (código e projecto não mudam) › **Guardar** — «Tarefa actualizada.»

O código da tarefa é único na empresa: um código repetido é recusado com «Erro interno». As tarefas criadas neste ecrã são do tipo **Tarefa**; se esse tipo estiver desmarcado nas [configurações do projecto](#como-configurar-um-projecto), a criação é recusada.

### Como mover tarefas no Kanban

**Antes de começar:** perfil Administrador, Gestor ou Operador.

1. Na ficha do projecto, **Kanban**: colunas **A Fazer**, **Em Progresso**, **Em Revisão**, **Bloqueada**, **Concluída**.
2. Arraste o cartão dentro da coluna (muda a ordem) ou para outra coluna (muda o estado).

**Resultado:** a tarefa fica na nova posição. Uma mudança de coluna não permitida (ver [Estados](#estados)) mostra um erro e a tarefa fica onde estava.

### Como criar um marco

**Antes de começar:** perfil Administrador ou Gestor.

1. `/projetos/marcos` › **Novo Marco**.
2. **Projecto \***, **Data prevista \***, **Nome \*** e **Descrição** opcional › **Criar marco**.

**Resultado:** «Marco criado.»; o marco fica **Pendente** e aparece no separador **Marcos** da ficha e no cronograma.

> **Atenção:** ainda não há botão para mudar o estado de um marco (Em Andamento, Atrasado, Concluído).

### Como registar horas (timesheet)

**Antes de começar:** perfil Administrador, Gestor ou Operador; o colaborador tem de existir em [Recursos Humanos](07-recursos-humanos.md).

1. **Projectos › Timesheet** › **Registar Tempo**.
2. **Projecto**, **Colaborador**, **Tipo** (Desenvolvimento, Reunião, Documentação, Teste, Suporte, Outro).
3. **Data**, **Hora Início** e **Hora Fim** (posterior ao início); opcionalmente **Descrição** e **Horas facturáveis** › **Guardar Registo**.

**Resultado:** «Registo de tempo guardado.», com a duração calculada. Com a **Política de Aprovação de Timesheet** do projecto **Manual** (por omissão) fica **Pendente**; com **Automática** fica logo **Aprovado** ([Como configurar um projecto](#como-configurar-um-projecto)).

<!-- captura: 08-projetos-e-producao/timesheet-novo.png | /projetos/timesheet/novo -->
![Formulário Registar Tempo](img/08-projetos-e-producao/timesheet-novo.png)

### Como aprovar ou rejeitar horas

**Antes de começar:** perfil Administrador ou Gestor; o registo tem de estar **Pendente**.

1. Em **Projectos › Timesheet**, clique no registo — o ecrã **Registo de Tempo** mostra colaborador, projecto, data, horário, duração, tipo e se é facturável.
2. **Aprovar** (secção **Aprovar**) — «Registo aprovado.»; ou **Motivo da rejeição \*** › **Rejeitar** (secção **Rejeitar**) — «Registo rejeitado.»

**Resultado:** **Aprovado** ou **Rejeitado** (com o motivo, sob «Registo rejeitado»). A decisão é definitiva: nem um aprovado se rejeita, nem um rejeitado se aprova.

### Como registar um risco

**Antes de começar:** perfil Administrador ou Gestor.

1. `/projetos/riscos` › **Novo Risco**.
2. **Projecto**, **Título**, **Descrição** opcional.
3. **Probabilidade** (Baixa, Média, Alta, Muito Alta), **Impacto** (Baixo, Médio, Alto, Muito Alto), **Estratégia de Resposta** (Evitar, Mitigar, Transferir, Aceitar) e **Plano de Mitigação** opcional › **Guardar**.

**Resultado:** «Risco criado com sucesso»; fica **Identificado**, com a severidade calculada. Cores da matriz: **Baixo (1-2)**, **Médio (3-6)**, **Alto (7-12)**, **Crítico (13-16)**. Em **Editar**, mudar probabilidade ou impacto recalcula a severidade; um risco **Fechado** já não se edita.

> **Atenção:** ainda não há botão para mudar o estado de um risco (Em Mitigação, Materializado, Fechado).

<!-- captura: 08-projetos-e-producao/riscos.png | /projetos/riscos -->
![Riscos e matriz de risco](img/08-projetos-e-producao/riscos.png)

### Como registar equipas, orçamentos, qualidade e comunicações

**Antes de começar:** perfil Administrador ou Gestor.

| Registo | Ecrã › botão | Campos | Resultado |
|---|---|---|---|
| Equipa | `/projetos/equipa` › **Nova Equipa** | **Nome** (obrigatório), **Descrição** › **Criar Equipa** | «Equipa criada com sucesso.» Ainda não se adicionam membros nem se associa a um projecto no ecrã. |
| Orçamento | `/projetos/orcamento` › **Novo Orçamento** | **Projecto \***; em **Categorias**, por rubrica **Nome**, **Tipo** (Mão de Obra, Material, Equipamento, Serviço, Outro) e **Valor Planeado** (**Adicionar categoria** para mais; **Total Planeado** soma-se sozinho); **Observações** › **Criar Orçamento** | «Orçamento criado com sucesso.» |
| Qualidade | `/projetos/qualidade` › **Novo Registo** | **Projecto**, **Tipo** (Não Conformidade, Inspeção, Auditoria, Revisão), **Descrição** (obrigatória), **Acção Correctiva** › **Guardar** | «Registo de qualidade criado com sucesso»; fica **Aberta**. Ainda não há botão para mudar o estado. |
| Comunicação | `/projetos/comunicacoes` › **Nova Comunicação** | **Projecto**, **Tipo** (Reunião, Ata, Decisão, Anúncio, Relatório), **Data**, **Participantes** (um por linha), **Resumo / Ata** › **Guardar** | «Comunicação registada com sucesso»; não se edita depois. |

### Como consultar o cronograma e os relatórios

- `/projetos/cronograma`: **Total de Projectos**, **Em Andamento**, **Com Atraso**, **Progresso Médio**; clique num projecto para o Gantt das tarefas e marcos. Só mostra projectos em Planeamento, Em Andamento ou Pausado.
- `/projetos/relatorios`: **Total de Projectos**, **Em Andamento**, **Concluídos**, **Horas Registadas** e o gráfico **Progresso por Projecto**.

> **Atenção:** o relatório de um só projecto (**Progresso**, **Tarefas Concluídas**, **Horas (est./real)**, **Desvio Orçamental** e marcos em atraso) existe, mas ainda não há no ecrã uma forma de escolher o projecto.

### Como configurar um projecto

**Antes de começar:** perfil Administrador ou Gestor.

1. `/projetos/configuracoes` e escolha o projecto.
2. **Política de Aprovação de Timesheet**: «Manual — o gestor aprova cada registo» ou «Automática — aprovação sem intervenção».
3. **Tipos de Tarefa Activos** (Tarefa, Bug, Melhoria, Documentação, Teste), pelo menos um; **Observações** opcional › **Guardar Configurações**.

**Resultado:** «Configurações guardadas com sucesso». Com **Automática** as horas desse projecto ficam logo **Aprovadas**; com **Manual**, **Pendentes**. Criar uma tarefa de tipo desmarcado é recusado — como as tarefas novas são do tipo **Tarefa**, mantenha-o marcado. Um projecto nunca configurado funciona com **Manual** e todos os tipos activos; a configuração não muda registos de horas já feitos.

### Como criar uma estrutura de produto (BOM)

**Antes de começar:** perfil Administrador, Gestor ou Operador; o produto e os componentes existem no [Inventário](03-inventario.md).

1. **Projectos › Produção** › **Estrutura de Produto (BOM)** › **Nova Estrutura**.
2. **Identificação**: **Produto \*** (pesquisa por nome ou SKU), **Código \*** (ex.: BOM-001), **Nome \***, **Versão \*** (ex.: 1.0), **Unidade de Produção \*** (ex.: UN); **Complexidade** (Baixo, Médio, Alto) e **Observações** opcionais.
3. **Componentes** › **Adicionar Componente**: **Componente \*** (o **Código** e o **Nome** preenchem-se sozinhos), **Categoria** (Matéria-Prima, Componente, Subconjunto, Produto Acabado), **Unidade**, **Quantidade \***, **Custo Unitário (MZN)** › **Adicionar**. Repita.
4. **Criar Estrutura**.

**Resultado:** «Estrutura de produto criada com sucesso.»; fica em **Rascunho** e só serve às ordens depois de [activada](#como-activar-ou-desactivar-uma-estrutura-ou-um-roteiro). Um componente que crie um ciclo (o produto, directa ou indirectamente, componente de si próprio) é recusado.

As quantidades são **por uma unidade** do produto — para lotes, divida pelo número de unidades do lote (ver o [exemplo](#exemplo-prático--abrir-uma-segunda-loja-e-fabricar-blocos)) — e guardam-se com duas casas decimais.

<!-- captura: 08-projetos-e-producao/estrutura-nova.png | /producao/estrutura/nova -->
![Formulário Nova Estrutura de Produto](img/08-projetos-e-producao/estrutura-nova.png)

### Como gerir os centros de trabalho

**Antes de começar:** perfil Administrador, Gestor ou Operador.

1. **Produção** › **Centros de Trabalho** › **Novo centro**.
2. **Código \*** (ex.: BET-1, único), **Nome \***, **Tipo \*** (Máquina, Pessoa, Célula, Linha), **Descrição** opcional, **Custo por hora (MT) \***, **Capacidade (h/dia)** (no máximo 24) e o interruptor **Activo** ligado › **Criar centro**.

**Resultado:** «Centro de trabalho criado.»; na lista com **Código**, **Nome**, **Tipo**, **Custo/hora**, **Capacidade (h/dia)**, **Estado**. Os activos escolhem-se nas operações dos roteiros e contam em **Capacidade (CRP)**. Para alterar: clique na linha › **Guardar** («Centro de trabalho actualizado.»); para deixar de usar, desligue **Activo**.

### Como criar um roteiro de produção

**Antes de começar:** perfil Administrador, Gestor ou Operador; para indicar o centro de cada operação, o centro tem de existir e estar activo.

1. **Produção** › **Roteiros de Produção** › **Novo Roteiro**.
2. **Código** (ex.: ROT-001), **Nome**, **Versão**; **Categoria**, **Estrutura do Produto**, **Observações** opcionais.
3. **Operações** › **Adicionar Operação**: **Nome**, **Tempo Operação (min)** e, opcionalmente, **Centro de Trabalho**, **Sequência**, **Tempo Preparação (min)**, **Custo/Hora (MZN)**, **Eficiência Esperada (%)** › **Adicionar**.
4. **Criar Roteiro**.

**Resultado:** «Roteiro criado com sucesso.»; fica em **Rascunho**. Só os **Activos** aparecem em **Roteiro (opcional)** nas ordens.

### Como activar ou desactivar uma estrutura ou um roteiro

**Antes de começar:** perfil Administrador, Gestor ou Operador.

Na lista, clique na linha (a ficha mostra os **Componentes** ou as **Operações**) e clique em **Activar** (em Rascunho e Inactivo; no roteiro, também em Em Revisão) ou **Desactivar** (em Activo). Mensagem «Activado.» ou «Desactivado.». Um **Substituído** já não tem botão.

Ao **liberar** uma ordem usa-se a estrutura **Activa** do produto. Mantenha só uma activa por produto — havendo várias, o sistema usa apenas uma; não havendo nenhuma, a ordem é liberada sem reservar materiais.

### Como criar uma ordem de produção

**Antes de começar:** perfil Administrador, Gestor ou Operador.

1. **Produção** › **Ordens de Produção** › **Nova Ordem**.
2. **Produto**: **Produto \*** (o **Código** e o **Nome do Produto** preenchem-se sozinhos), **Quantidade \***, **Unidade de Medida \***.
3. **Planificação**: **Data Início Prevista**, **Data Fim Prevista** (não anterior ao início), **Prioridade** (Baixa, Média, Alta, Urgente).
4. Opcionalmente **Roteiro (opcional)** (só activos) e **Observações** › **Criar Ordem**.

**Resultado:** «Ordem de produção criada com sucesso.»; número da série OP, estado **Planeada**; passa a contar em **Planeamento** e **Custos de Produção**.

<!-- captura: 08-projetos-e-producao/ordem-nova.png | /producao/ordens/nova -->
![Formulário Nova Ordem de Produção](img/08-projetos-e-producao/ordem-nova.png)

<!-- captura: 08-projetos-e-producao/ordens-lista.png | /producao/ordens -->
![Lista de ordens de produção](img/08-projetos-e-producao/ordens-lista.png)

### Como acompanhar uma ordem de produção

**Antes de começar:** perfil Administrador, Gestor ou Operador. Em [Inventário](03-inventario.md#como-criar-uma-localização) têm de existir duas localizações activas do tipo **Armazém** com os códigos **MP** e **PA**, e os materiais da estrutura têm de estar no MP em quantidade disponível suficiente.

Na ficha da ordem, cada botão pede confirmação (**Confirmar** ou **Voltar**):

| Botão | Quando | O que acontece |
|---|---|---|
| **Liberar ordem** | Planeada | Os materiais da estrutura activa × quantidade ficam **reservados** no MP — em **Consumo de materiais** com origem «Estrutura de produto» e stock «Reservado». → **Liberada** |
| **Iniciar produção** | Liberada | Regista a data de início real. → **Em Produção** |
| **Registar consumo** | Em Produção | Para material gasto **além** da estrutura: **Material** (pesquisa por nome ou SKU), **Quantidade** › **Registar consumo** — «Consumo de … registado.». Sai **de imediato** do MP, com origem «Registo manual» e stock «Baixado». Não registe aqui os materiais da estrutura: já estão reservados e saem ao concluir. |
| **Aprovar qualidade** › **Aprovar** | Em Produção | «Qualidade da ordem … aprovada.» |
| **Reprovar qualidade** | Em Produção | **Motivo** (ex.: fissura no encosto em 2 das 5 unidades) › **Reprovar qualidade** — «Qualidade reprovada. A ordem continua em produção.» Depois do retrabalho, avalie de novo. |
| **Concluir ordem** | Em Produção, com qualidade **Aprovada** | Os reservados saem do MP («Baixado») e o produto acabado entra no PA pela quantidade da ordem. → **Concluída**, com data de fim real e progresso a 100 % |
| **Cancelar ordem** | Planeada, Liberada, Em Produção, Pausada | Reservas libertadas («Libertado»); não se retoma. Os consumos manuais já saíram do stock e não voltam. |

O cartão **Controlo de qualidade** mostra a **Avaliação** (Pendente, Aprovada, Reprovada), **Avaliada por** e **Avaliada em**. Se duas pessoas carregarem no mesmo botão ao mesmo tempo, só a primeira acção conta: a segunda é recusada com o erro de transição, sem duplicar reservas, consumos nem entradas de produto acabado.

**Efeitos noutros módulos:** os movimentos aparecem em [Inventário › Movimentações](03-inventario.md#como-consultar-as-movimentações). Para vender ao balcão, transfira o produto acabado para o armazém de onde o POS vende. A produção não cria lançamentos contabilísticos.

> **Atenção:** ainda não há botão para pausar uma ordem nem para registar o andamento das operações do roteiro.

## Estados

Estados finais (sem saída) marcados com —.

### Projecto

Transições: Administrador, Gestor.

| Estado | Significado | Pode passar a |
|---|---|---|
| Planeamento | Criado, ainda não arrancou. | Em Andamento (**Iniciar**), Cancelado |
| Em Andamento | Em execução. | Pausado (**Pausar**), Concluído (**Concluir**), Cancelado |
| Pausado | Execução suspensa. | Em Andamento (**Retomar**), Cancelado |
| Concluído | Terminado. | Arquivado (**Arquivar**) |
| Cancelado | Abandonado; já não se edita. | Arquivado (**Arquivar**) |
| Arquivado | Fechado definitivamente; já não se edita. | — |

### Tarefa (colunas do Kanban)

Transições: Administrador, Gestor, Operador.

| Estado | Significado | Pode passar a |
|---|---|---|
| A Fazer | Por iniciar; estado de uma tarefa nova. | Em Progresso, Cancelada |
| Em Progresso | Em curso. | Em Revisão, Bloqueada, Concluída, Cancelada |
| Em Revisão | Aguarda validação. | Em Progresso, Concluída, Cancelada |
| Bloqueada | Impedida; não passa directamente a Concluída. | A Fazer, Em Progresso, Cancelada |
| Concluída | Terminada. | — |
| Cancelada | Abandonada (sem coluna no Kanban). | — |

### Registo de tempo

| Estado | Significado | Pode passar a |
|---|---|---|
| Pendente | Por aprovar (política **Manual**). | Aprovado (**Aprovar**), Rejeitado (**Rejeitar**, com motivo) — Administrador, Gestor |
| Aprovado | Aprovado; com a política **Automática** nasce já assim. | — |
| Rejeitado | Recusado; o motivo fica no registo. | — |

### Risco e registo de qualidade

Transições: Administrador, Gestor — ainda sem botão no ecrã.

| Risco | Pode passar a | | Qualidade | Pode passar a |
|---|---|---|---|---|
| Identificado | Em Mitigação, Fechado, Materializado | | Aberta | Em Análise, Fechada |
| Em Mitigação | Fechado, Materializado, Identificado | | Em Análise | Resolvida, Fechada |
| Materializado (aconteceu) | Em Mitigação, Fechado | | Resolvida (acção correctiva aplicada) | Fechada |
| Fechado (já não se edita) | — | | Fechada (já não se edita) | — |

### Ordem de produção

Transições: Administrador, Gestor, Operador.

| Estado | Significado | Pode passar a |
|---|---|---|
| Planeada | Criada, à espera de libertação. | Liberada (**Liberar ordem**), Cancelada |
| Liberada | Materiais da estrutura reservados no MP. | Em Produção (**Iniciar produção**), Cancelada |
| Em Produção | Em fabrico; aceita consumos e avaliação de qualidade. | Concluída (**Concluir ordem**, só com qualidade aprovada), Cancelada |
| Pausada | Fabrico interrompido (sem botão para pausar). | Cancelada |
| Concluída | Materiais baixados e produto acabado no PA. | — |
| Cancelada | Anulada; reservas libertadas. | — |

### Estrutura de produto (BOM) e roteiro

| Estado | Significado | Pode passar a |
|---|---|---|
| Rascunho | Em preparação. | Activo (**Activar**); roteiro: também Em Revisão |
| Em Revisão (só roteiro) | Em validação. | Rascunho, Activo (**Activar**) |
| Activo | Em uso: a estrutura activa é usada ao liberar; os roteiros activos escolhem-se nas ordens. | Inactivo (**Desactivar**), Substituído |
| Inactivo | Fora de uso. | Activo (**Activar**) |
| Substituído | Trocado por outra versão; já não se edita. | — |

As passagens a Em Revisão e a Substituído ainda não têm botão.

## Erros frequentes

| Mensagem mostrada | Porquê | O que fazer |
|---|---|---|
| Sem permissão para esta operação | O perfil não permite a acção (ex.: Operador a criar um projecto). | Peça a um Administrador ou Gestor. |
| Data de fim prevista não pode ser anterior à data de início | Datas trocadas no projecto. | Corrija as datas. |
| Hora de fim deve ser posterior à hora de início | Registo de tempo com fim igual ou anterior ao início. | Corrija as horas. |
| Não é possível editar um projecto arquivado | Projecto Arquivado. | Não é possível alterar. |
| Transição de 'BLOQUEADA' para 'CONCLUIDA' não é permitida | No Kanban, coluna não permitida a partir do estado actual. | Passe primeiro por um estado intermédio (ver [Estados](#estados)). |
| Transição de '…' para '…' não é permitida | Na ordem de produção, o estado mudou entretanto (outra pessoa já liberou, concluiu ou cancelou). | Actualize a página. |
| Motivo de rejeição é obrigatório | **Rejeitar** sem motivo. | Escreva o motivo. |
| Não é possível editar um risco fechado | Risco Fechado. | Não é possível alterar. |
| Adicionar este componente criaria um ciclo na BOM | O componente contém, directa ou indirectamente, o próprio produto. | Retire esse componente. |
| Já existe um centro de trabalho com o código "…". | Código repetido. | Use outro código. |
| Um dia não tem mais de 24 horas | **Capacidade (h/dia)** acima de 24. | Corrija a capacidade. |
| Data de fim não pode ser anterior ao início previsto | Datas trocadas na ordem. | Corrija as datas. |
| Série activa para tipo "ORDEM_PRODUCAO" no ano … não encontrada. Crie a série … primeiro. | Falta a série OP do ano. | As séries criam-se com a empresa e, em Dezembro, para o ano seguinte; se faltar, contacte o suporte do GestPro. |
| Localização "MP" (armazém de matérias-primas) não configurada para este tenant. Crie uma Localização com código "MP" e tipo ARMAZEM. | Sem armazém activo MP ao liberar ou registar consumo (o mesmo aviso, com "PA", ao concluir sem PA). | Crie a localização em [Inventário](03-inventario.md#como-criar-uma-localização), tipo **Armazém**, com o código pedido. |
| Stock disponível insuficiente. Disponível: X, solicitado: Y. | Ao liberar, o MP não tem material disponível para a reserva. | Transfira ou dê entrada do material no MP. |
| Stock insuficiente. Disponível: X, solicitado: Y. | Ao registar consumo, o MP não tem a quantidade disponível (o reservado não conta). | Reduza a quantidade ou reponha no MP. |
| Qualidade não foi aprovada para esta ordem | Concluir sem qualidade aprovada. | **Aprovar qualidade** e conclua. |
| Indique o motivo da reprovação | Reprovar sem motivo. | Escreva o motivo. |
| Já existe um projecto com o código «…». | **Código** já usado noutro projecto. | Use outro código. |
| Este tipo de tarefa está desactivado nas configurações do projecto | **Tarefa** desmarcado nas configurações. | Em `/projetos/configuracoes`, marque **Tarefa** em **Tipos de Tarefa Activos**. |
| Erro interno | Erro inesperado — por exemplo, **Código** de tarefa repetido. | Use outro código; se persistir, contacte o suporte. |

## Perguntas frequentes

**A pesquisa na lista de tarefas não filtra nada.**
Use os filtros **Estado** e **Prioridade**: a caixa de pesquisa de **Tarefas** ainda não tem efeito. Nas listas de projectos, marcos, equipas, orçamentos, timesheet, ordens, estruturas e roteiros, a pesquisa funciona.

**O Operador pode criar projectos?**
Não. O Operador consulta projectos, cria e edita tarefas, move-as no Kanban, regista horas e trabalha na produção. Criar, editar e mudar o estado de projectos, aprovar horas e criar marcos, riscos, qualidade, comunicações, equipas, orçamentos e configurações é para Administrador e Gestor.

**Porque é que a ordem foi liberada e não reservou nada?**
O produto não tem estrutura **Activa**. Active-a antes de liberar; se já liberou, cancele a ordem e crie outra.

**Os materiais estão no armazém, mas a ordem diz que não há stock.**
As ordens só usam o armazém **MP**. Transfira os materiais para lá em [Inventário](03-inventario.md#como-transferir-stock-entre-localizações).
