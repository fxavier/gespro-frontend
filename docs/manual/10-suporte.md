# 10. Suporte e Tickets

> **Para quem:** Administrador, Gestor, Operador (consulta: Financeiro, Leitura) · **Onde:** menu › Suporte & Tickets

## Objectivo do módulo

O módulo de Suporte regista os pedidos de ajuda (tickets) — incidentes, requisições, problemas, mudanças ou consultas — e acompanha-os até à resolução, com prazos de resposta e de resolução (SLA). Inclui categorias com prazos próprios e uma **Base de Conhecimento** com artigos de solução.

O objectivo é que **nenhum pedido se perca e cada um tenha um prazo**: quem pediu sabe em que ponto está, e quem resolve sabe o que está mais perto de estourar o prazo.

| | |
|---|---|
| **Que problema resolve** | Avarias e pedidos feitos de boca ou por mensagem, esquecidos; o mesmo problema resolvido de raiz cada vez que aparece. |
| **Quem usa** | Administrador, Gestor e Operador abrem e tratam tickets; Financeiro e Leitura só consultam. |
| **O que entra** | O pedido (tipo, prioridade, categoria, descrição), o agente atribuído, os comentários e as mudanças de estado. |
| **O que sai** | Fila ordenada por prazo de SLA, histórico de actividades, avaliação do solicitante (1 a 5), taxa de resolução, artigos de solução. |
| **Liga-se a** | É autónomo; os indicadores aparecem em [Analytics](11-plataforma-e-administracao.md#como-consultar-os-indicadores-analytics). |

## Exemplo prático — a impressora do POS deixou de imprimir

**Situação:** às 09:00 a Ana não consegue imprimir o talão no POS. A Marta faz o suporte interno da loja.

1. **Categoria com SLA próprio** (uma vez) → [Como criar uma categoria](#como-criar-uma-categoria-de-tickets): «Equipamento da loja», Tempo de Resposta **30** min, Tempo de Resolução **240** min.
2. **A Ana abre o ticket** → [Como abrir um ticket](#como-abrir-um-ticket): «Impressora do POS não imprime o talão», **Incidente**, **Alta**, categoria «Equipamento da loja». O ticket `TKT/…` fica **Aberto** com **Limite SLA** às 13:00 — as 4 h da categoria sobrepõem-se às 24 h da prioridade Alta.
3. **A Marta pega no ticket** a partir da **Caixa de Entrada**, atribui-o a si própria e passa-o a **Em Progresso** → [Como atribuir](#como-atribuir-um-ticket-a-um-agente), [Como mudar o estado](#como-acompanhar-e-mudar-o-estado-de-um-ticket).
4. **Regista a solução** → [Como comentar](#como-comentar-um-ticket): «Cabo USB da impressora estava solto — religado e talão impresso.» Depois **Resolvido** e **Fechado**.
5. **A Ana avalia** → [Como avaliar](#como-avaliar-um-ticket-fechado): nota **5**, «Resolvido em 20 minutos».
6. **A Marta escreve o artigo** → [Como escrever um artigo](#como-escrever-um-artigo-na-base-de-conhecimento): «POS não imprime o talão — verificações rápidas», categoria «Loja».

**Resultado esperado:** ticket fechado dentro do SLA, avaliação no separador **Avaliação**, ticket em **Os Meus Tickets** da Marta, **Taxa de Resolução** a subir em **Relatórios** e artigo disponível. O talão **não é** documento fiscal: mesmo sem impressora, a venda e a Factura-Recibo ficam registadas e o PDF fiscal está em **Faturas**.

## Conceitos

| Termo | O que é |
|---|---|
| Ticket | Pedido de suporte, numerado na série **TKT**. Quem o cria é o **Solicitante**. |
| Tipo | Incidente, Requisição, Problema, Mudança ou Consulta. |
| Prioridade | Baixa, Normal, Alta ou Urgente. Define o SLA quando o ticket não tem categoria. |
| SLA | Prazos máximos de resposta e de resolução, contados desde a abertura. |
| Categoria | Área do pedido (ex.: Suporte Técnico), com SLA próprio que se sobrepõe ao da prioridade. |
| Agente | Utilizador activo da empresa a quem o ticket está **Atribuído a**. |
| Comentário | Resposta ou nota no histórico; pode ser **interna**. |
| Avaliação | Nota de 1 a 5 do solicitante a um ticket fechado, com observação opcional. |
| Artigo | Texto da Base de Conhecimento com a solução de um problema. |

**SLA por omissão (sem categoria):**

| Prioridade | Resposta | Resolução |
|---|---|---|
| Urgente | 1 hora | 8 horas |
| Alta | 2 horas | 24 horas |
| Normal | 4 horas | 48 horas |
| Baixa | 8 horas | 72 horas |

## Ecrãs

| Ecrã | Endereço | Para quê | Perfis |
|---|---|---|---|
| Suporte & Tickets › Dashboard | `/tickets` | Indicadores **Tickets Abertos**, **SLA em Atraso**, **Em Progresso**, **Urgentes** (ainda Abertos) e atalhos para as vistas abaixo | Todos com acesso ao módulo |
| Suporte & Tickets › Tickets | `/tickets/lista` | Todos os tickets: **Total de Tickets**, **Em Progresso**, **SLA em Atraso**, **Resolvidos**; pesquisa por número ou título; filtros **Estado**, **Prioridade**, **Tipo**; **Novo Ticket** | Todos |
| Novo Ticket | `/tickets/novo` | Formulário de abertura | Admin, Gestor, Operador |
| Ficha do ticket | `/tickets/<ticket>` | Dados e SLA; separadores **Descrição** (com o pedido de avaliação), **Actividades** (com **Comentário**) e **Avaliação**; **Atribuído a** › **Atribuir**; **Editar**, **Mudar Estado**, **Cancelar Ticket** | Todos (acções: Admin, Gestor, Operador) |
| Caixa de Entrada | `/tickets/caixa-entrada` | Tickets Abertos, pelo SLA mais próximo | Todos |
| Os Meus Tickets | `/tickets/meus` | Tickets atribuídos a si; pesquisa e filtro **Estado** | Todos |
| Urgentes | `/tickets/urgentes` | Prioridade Urgente, por SLA | Todos |
| Resolvidos | `/tickets/resolvidos` | Resolvidos ou Fechados; pesquisa e **Ordenar por** | Todos |
| Categorias | `/tickets/categorias` | **Categorias de Tickets** e SLA; **Nova Categoria** | Admin, Gestor, Operador criam |
| Suporte & Tickets › Base de Conhecimento | `/tickets/base-conhecimento` | Artigos; ordenação **Mais visualizados**, **Mais úteis**, **Mais recentes**; **Novo Artigo** | Admin, Gestor, Operador criam |
| Relatórios | `/tickets/relatorios` | **Total de Tickets**, **Taxa de Resolução**, **SLA em Atraso**, **Urgentes** | Todos |

Os indicadores contam todos os tickets da empresa, não só os da página. **SLA em Atraso** conta os tickets por resolver (fora de Resolvido, Fechado e Cancelado) cujo **Limite SLA** já passou no momento em que abre o ecrã. Sem permissão de consulta, o grupo **Suporte & Tickets** não aparece no menu e os endereços mostram **Sem permissão**.

<!-- captura: 10-suporte/dashboard.png | /tickets -->
![Dashboard de Tickets](img/10-suporte/dashboard.png)

<!-- captura: 10-suporte/tickets-lista.png | /tickets/lista -->
![Lista de tickets](img/10-suporte/tickets-lista.png)

## Tarefas

As acções desta secção exigem o perfil Administrador, Gestor ou Operador.

### Como abrir um ticket

1. **Suporte & Tickets › Tickets** › **Novo Ticket**.
2. Em **Ticket**: **Título** (mínimo 3 caracteres), **Tipo**, **Prioridade** e, opcionalmente, **Categoria**.
3. Em **Descrição**: o problema (mínimo 10 caracteres); **Observações** é opcional.
4. **Criar Ticket**.

**Resultado:** «Ticket criado com sucesso.»; abre a ficha no estado **Aberto**, com as datas-limite de SLA calculadas pela categoria (se houver) ou pela prioridade. A abertura fica em **Actividades**.

<!-- captura: 10-suporte/ticket-novo.png | /tickets/novo -->
![Formulário Novo Ticket](img/10-suporte/ticket-novo.png)

### Como acompanhar e mudar o estado de um ticket

1. Abra o ticket (lista, **Caixa de Entrada**, **Urgentes**…). Vê **Estado**, **Prioridade**, **SLA**, **Tipo**, **Solicitante**, **Atribuído a**, **Abertura** e **Limite SLA**. O **SLA** mostra o tempo restante («5h restantes», «2d restantes») ou **SLA em Atraso** assim que o limite passa. Resolvido, Fechado e Cancelado nunca aparecem em atraso.
2. **Mudar Estado** e escolha um dos estados permitidos a partir do actual (ver [Estados](#estados)).

**Resultado:** «Ticket movido para "…".», registado em **Actividades**. **Resolvido** grava a data de resolução; **Fechado**, a data de fecho.

Para passar de **Aberto** a **Em Progresso** o ticket tem de ter agente. Atribuir não muda o estado: atribua e depois **Mudar Estado** › **Em Progresso**.

### Como atribuir um ticket a um agente

O ticket não pode estar **Fechado** nem **Cancelado**.

1. Na ficha, em **Atribuído a** (mostra o agente actual ou «Não atribuído»), abra **Escolher agente…** e escreva parte do nome ou do email — só aparecem utilizadores activos da empresa.
2. **Atribuir**.

**Resultado:** «Ticket atribuído a ‹nome›.»; registado em **Actividades**; o ticket aparece em **Os Meus Tickets** do agente. Para trocar, repita.

### Como comentar um ticket

Não se comenta um ticket **Cancelado**.

1. Separador **Actividades**, campo **Comentário**.
2. Para uma nota só da equipa, marque **Nota interna (marcada como interna no histórico)**.
3. **Comentar**.

**Resultado:** «Comentário adicionado.», com autor e hora; as notas internas levam a marca **Interno**. O primeiro comentário regista a data da primeira resposta.

### Como avaliar um ticket fechado

Só o **Solicitante**, só com o ticket **Fechado**, e só uma vez.

1. No separador **Descrição** aparece «Como avalia a resolução deste ticket?».
2. Nota de **1** a **5** e, se quiser, **Observação (opcional)**.
3. **Avaliar**.

**Resultado:** «Avaliação registada. Obrigado!»; aparece o separador **Avaliação** com nota, observação e data.

### Operações comuns

| Operação | Como | Resultado |
|---|---|---|
| Editar | **Editar** (não aparece em Fechado nem Cancelado) › altere **Título**, **Prioridade**, **Descrição** ou **Observações** › **Guardar Alterações** | «Ticket actualizado com sucesso.» |
| Cancelar | **Cancelar Ticket** (só em Aberto, Em Progresso, A Aguardar Cliente, A Aguardar Terceiro) › em **Cancelar ticket?**, **Motivo do cancelamento** (obrigatório, até 500 caracteres) › **Confirmar Cancelamento** (ou **Voltar**) | «Ticket cancelado.»; fica **Cancelado** e não muda mais de estado |
| Anular um ticket Resolvido ou Fechado | Reabra com **Mudar Estado** › **Em Progresso** e cancele a seguir | — |
| Encontrar pelo número | Escreva parte do número (ex.: `TKT`) ou do título na pesquisa da lista, de **Os Meus Tickets** ou de **Resolvidos**; ignora maiúsculas e combina-se com os filtros | — |

### Como criar uma categoria de tickets

1. No Dashboard, **Categorias** › **Nova Categoria**.
2. Em **Categoria**: **Nome** (obrigatório) e, opcionalmente, **Descrição**, **Ícone**, **Cor** (formato #3b82f6) e **Subcategorias** (separadas por vírgula).
3. Em **SLA**: **Tempo de Resposta** e **Tempo de Resolução**, **em minutos** (ex.: 60 e 480).
4. **Criar Categoria**.

**Resultado:** «Categoria criada com sucesso.» A lista mostra os prazos em horas (**Resp.:** e **Res.:**); os novos tickets desta categoria usam-nos.

<!-- captura: 10-suporte/categorias.png | /tickets/categorias -->
![Categorias de Tickets](img/10-suporte/categorias.png)

### Como escrever um artigo na Base de Conhecimento

1. **Suporte & Tickets › Base de Conhecimento** › **Novo Artigo**.
2. Em **Artigo**: **Título** (mínimo 3 caracteres), **Categoria** (texto livre, ex.: Conta e Acesso) e **Conteúdo**; **Tags** (separadas por vírgula) e **Resumo** opcionais.
3. **Criar Artigo**.

**Resultado:** «Artigo criado com sucesso.»; aparece na lista com título, resumo, categoria, visualizações e quantas vezes foi marcado como útil.

<!-- captura: 10-suporte/base-conhecimento.png | /tickets/base-conhecimento -->
![Base de Conhecimento](img/10-suporte/base-conhecimento.png)

### Como ler um artigo da Base de Conhecimento

Em **Base de Conhecimento**, clique no artigo. A página do artigo mostra o título e o resumo, a categoria, «Interno» se
o artigo for só para a equipa, as visualizações, quantas vezes foi marcado útil e não útil, o autor e a data da última
actualização, o conteúdo completo e as tags.

## Estados

### Ticket

Todas as transições: Administrador, Gestor ou Operador.

| Estado | Significado | Pode passar a |
|---|---|---|
| Aberto | Criado, por tratar. | Em Progresso (exige agente), A Aguardar Cliente, A Aguardar Terceiro, Cancelado |
| Em Progresso | Em tratamento. | A Aguardar Cliente, A Aguardar Terceiro, Resolvido, Cancelado |
| A Aguardar Cliente | À espera do solicitante. | Em Progresso, Resolvido, Cancelado |
| A Aguardar Terceiro | À espera de um fornecedor ou outra entidade. | Em Progresso, Cancelado |
| Resolvido | Solução aplicada. | Fechado, Em Progresso (reabrir) |
| Fechado | Encerrado; já não se edita. | Em Progresso (reabrir) |
| Cancelado | Anulado, com motivo. | — |

## Erros frequentes

| Mensagem mostrada | Porquê | O que fazer |
|---|---|---|
| Sem permissão para esta operação | O seu perfil só permite consultar (Financeiro, Leitura). | Peça a um Administrador, Gestor ou Operador. |
| Título deve ter pelo menos 3 caracteres | Título demasiado curto. | Escreva um título mais descritivo. |
| Descrição deve ter pelo menos 10 caracteres | Descrição demasiado curta. | Descreva o problema com mais detalhe. |
| O ticket precisa de ter um agente atribuído antes de entrar em progresso. | Aberto → Em Progresso sem agente. | Atribua primeiro em **Atribuído a** › **Atribuir**. |
| O utilizador escolhido está inactivo e não pode receber tickets. | O agente foi desactivado entretanto. | Escolha outro agente. |
| Só é possível avaliar tickets FECHADOS. | O ticket ainda não está Fechado. | Aguarde o fecho. |
| Só o solicitante pode avaliar o ticket. | Quem avalia não abriu o ticket. | Peça ao solicitante. |
| Este ticket já foi avaliado. | Só se avalia uma vez. | — |
| Transição de … para … não é permitida. | O estado mudou noutra sessão (ex.: outra pessoa resolveu o ticket antes de o cancelar). | Actualize a página e escolha um estado permitido. |
| Indique o motivo do cancelamento. | Motivo vazio. | Escreva o motivo. |
| Cor deve ser hex válido (ex: #3b82f6) | Cor da categoria em formato errado. | Use # seguido de 6 caracteres. |
| Série activa para tipo "TICKET" no ano … não encontrada. Crie a série … primeiro. | Falta a série TKT do ano. | As séries criam-se automaticamente; se faltar, contacte o suporte do GestPro. |

## Perguntas frequentes

**Porque é que «Os Meus Tickets» está vazio?**
Mostra só os tickets atribuídos a si; enquanto ninguém lhe atribuir um ticket, fica vazio.
