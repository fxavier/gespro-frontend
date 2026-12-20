# 11. Plataforma e Administração

> **Para quem:** ADMIN e GESTOR (gestão; os dados da empresa só o ADMIN); consulta conforme o perfil; o catálogo de planos e a gestão de empresas são só da equipa GestPro (administrador de plataforma) · **Onde:** Plataforma & Analytics › Analytics, Core Tenancy, Subscrição; sino de notificações no cabeçalho; área `/plataforma` (equipa GestPro)

## Objectivo do módulo

Este capítulo reúne o que é da empresa como um todo: os indicadores de todos os módulos (**Analytics**), os dados da empresa e quem entra e o que pode fazer (**Core Tenancy** — dados da empresa, utilizadores, papéis e auditoria), a **Subscrição** (plano, período de teste, pagamento, Modo de Leitura) e as **Notificações**. A entrada no produto, a interface e os perfis de sistema estão em [Primeiros passos](00-primeiros-passos.md).

O objectivo é **governar a conta**: cada pessoa com o acesso de que precisa e nada mais, tudo o que se faz fica registado, a gerência vê os números de todos os módulos num só ecrã, e a subscrição nunca apanha a empresa de surpresa.

| | |
|---|---|
| **Que problema resolve** | Palavras-passe partilhadas, ex-colaboradores com acesso, «quem anulou esta venda?» sem resposta, indicadores espalhados por folhas de cálculo. |
| **Quem usa** | Administrador (e Gestor, para utilizadores, papéis e subscrição); todos usam as notificações; a gerência usa o Analytics. |
| **O que entra** | Dados da empresa (nome, NUIT, morada, regime de IVA), utilizadores, papéis e permissões, escolha de plano e cartão, preferências de notificação. |
| **O que sai** | O emitente dos documentos fiscais, acessos controlados, trilho de auditoria, indicadores de vendas, stock, compras, finanças, RH e operações, avisos de subscrição. |
| **Liga-se a** | Todos os módulos (as permissões decidem o que cada pessoa vê e grava). |

**Dois administradores diferentes.** O **ADMIN da empresa** é um utilizador da empresa cliente: gere os dados, utilizadores, papéis e subscrição *dessa* empresa. O **administrador de plataforma** é da equipa GestPro: não pertence a nenhuma empresa nem vê os dados de nenhuma, gere o catálogo de planos e é o único que pode criar, alterar, desactivar e reactivar empresas. As tarefas dele estão no fim de [Tarefas](#administração-da-plataforma-só-equipa-gestpro).

## Exemplo prático — uma nova caixeira e a revisão do mês

**Situação:** a Ferragens Boa Obra contrata a Luísa para o segundo turno do balcão. O Sérgio (Administrador) quer que ela só venda e opere a caixa — sem mexer no stock nem nos produtos, como o perfil OPERADOR permitiria. No fim do mês, quer ver os números e saber quem anulou uma venda.

| # | Passo | Dados | Resultado |
|---|---|---|---|
| 1 | [Criar um papel à medida](#como-criar-um-papel) | «Caixa de balcão» com, por exemplo, `pos:operar`, `caixa:operar`, `caixa:abrir`, `caixa:abertura`, `caixa:fechar`, `caixa:fecho`, `vendas:ver`, `vendas:criar` | «Papel criado com sucesso!». Teste-o com uma venda e um fecho de caixa: se faltar uma permissão, o ecrã diz «Sem permissão» e acrescenta-se. |
| 2 | [Criar a utilizadora](#como-criar-um-utilizador-convite-ou-palavra-passe-atribuída) | Luísa Chongo, `luisa@boaobra.co.mz`, **Convite por e-mail**, papel **Caixa de balcão** | Convite enviado. Se mais tarde receber mercadoria, marca-se mais um papel ([Como mudar os papéis](#como-mudar-os-papéis-de-um-utilizador)). |
| 3 | [Ver os números do mês](#como-consultar-os-indicadores-analytics) | **Vendas do Mês**, **Ticket Médio**, **Produtos Abaixo Mínimo** (o cimento aparece aqui), **Contas a Pagar Vencidas**, **Resultado Líquido** | — |
| 4 | [Saber quem anulou uma venda](#como-consultar-o-registo-de-auditoria) | Filtrar **Entidade** pela venda | Acção, data/hora e utilizador |
| 5 | [Passar do teste a cliente](#como-subscrever-um-plano-ou-mudar-de-ciclo) | Ao 12.º dia, aviso a vermelho; **Anual (2 meses grátis)** no **Profissional** (790 USD/ano, até 15 utilizadores, 5 armazéns), cartão no Stripe | Subscrição **Activa** |
| 6 | [Não perder um seguro a caducar](#como-escolher-como-recebe-cada-tipo-de-notificação) | **Preferências** › **Email** ligado em **Documento Próximo a Expirar** | — |

**Resultado esperado:** a Luísa entra pelo convite e só consegue fazer o que o seu papel permite (o resto devolve «Sem permissão»); o Sérgio tem os indicadores do mês e sabe quem fez o quê; a subscrição fica **Activa**.

> **Se a subscrição terminar:** a empresa passa 30 dias em **Modo de Leitura** — entra, consulta e exporta tudo, mas não grava — e só depois o acesso fecha. Os dados nunca são apagados; pagar reabre tudo como estava. Ver [O que pode e não pode fazer em cada estado](#o-que-pode-e-não-pode-fazer-em-cada-estado-da-subscrição).

## Conceitos

| Termo | O que é |
|---|---|
| Utilizador | Pessoa com acesso à empresa: nome, e-mail (não editável), estado Activo/Inactivo e um ou mais papéis. |
| Papel | Conjunto de permissões com nome. Os cinco papéis de **Sistema** (ADMIN, GESTOR, FINANCEIRO, OPERADOR, LEITURA) existem em todas as empresas e não podem ser removidos; a empresa pode criar outros. |
| Permissão | Autorização para uma acção, escrita `modulo:accao` (ex.: `faturacao:fatura:emitir`), com descrição em português. |
| Convite por e-mail | Primeiro acesso em que a pessoa confirma o endereço e escolhe a palavra-passe pela mensagem recebida. |
| Palavra-passe provisória | Primeiro acesso sem e-mail: o sistema gera-a, mostra-a uma única vez a quem cria o utilizador, e a pessoa tem de a trocar ao entrar. Não fica guardada em lado nenhum. |
| Registo de Auditoria | Histórico das alterações e acções, com data/hora, acção, entidade e utilizador. |
| Plano | Oferta do catálogo (hoje: Básico, Profissional, Empresarial): preço em USD (mensal ou anual), limites de utilizadores e armazéns, suporte e funcionalidades. Gerido pela equipa GestPro; pode mudar sem nova versão do produto. |
| Plano arquivado | Retirado do catálogo: deixa de aparecer no site, no registo e na escolha de planos, mas quem já o tem mantém-no, com os mesmos limites. |
| Administrador de plataforma | Pessoa da equipa GestPro que gere a plataforma. Não pertence a nenhuma empresa nem vê os dados de nenhuma; entra directamente na área **Plataforma**. |
| Subscrição | Vínculo entre a empresa e o GestPro: plano, periodicidade e estado. Pagamento por cartão através do Stripe. |
| Período de Teste | Os primeiros 14 dias, sem cartão, com o plano escolhido no registo. |
| Modo de Leitura | 30 dias em que a empresa entra, consulta e exporta tudo, mas não grava. Qualquer fim de subscrição passa por aqui: fim do teste, cancelamento ou falta de pagamento. |
| Acesso Fechado | Fim dos 30 dias de Modo de Leitura: só ADMIN e GESTOR entram, e apenas no ecrã **Subscrição**, para pagar ou para **Exportar todos os dados**. **Os dados não são apagados.** O selo do estado mostra «Fechada». |

## Ecrãs

| Ecrã | Endereço | Para quê | Perfis / permissão |
|---|---|---|---|
| Plataforma & Analytics › Analytics | `/analytics` | Indicadores de todos os módulos | `analytics:ver` |
| Plataforma & Analytics › Core Tenancy | `/core-tenancy` | «Administração da Plataforma»: resumo e entrada para dados da empresa, utilizadores, papéis, auditoria | `core_tenancy:ver` |
| Dados da empresa | `/definicoes/empresa` | Nome, NUIT, regime de IVA, morada e contactos do emitente. Sem entrada no menu: abre-se pelo cartão **Dados da Empresa** › **Editar Dados da Empresa** | `core_tenancy:configurar` (só ADMIN) |
| Gerir Utilizadores | `/core-tenancy/utilizadores` | Lista; **Novo Utilizador** (`…/novo`); ficha `…/[id]` com **Repor palavra-passe** e, com o convite por aceitar, **Reenviar convite**; `…/[id]/editar` para nome, estado e papéis | `admin:ver_utilizadores` (não OPERADOR); gerir: `admin:gerir_utilizadores` (ADMIN, GESTOR) |
| Gerir Papéis | `/core-tenancy/roles` | «Papéis e Permissões»; **Novo Papel** (`…/novo`); ficha `…/[id]`; `…/[id]/editar` | Gerir: `admin:gerir_roles` (ADMIN, GESTOR) |
| Ver Auditoria | `/core-tenancy/auditoria` | Registo de Auditoria | `admin:ver_auditoria` (não OPERADOR) |
| Plataforma & Analytics › Subscrição | `/definicoes/faturacao` | Estado, planos, pagamento, cancelamento | `assinatura:ver` (todos); gerir: `assinatura:gerir` (ADMIN, GESTOR) |
| Notificações (sino) | `/notificacoes` | Centro de notificações; **Preferências** em `/notificacoes/preferencias` | Todos |
| Plataforma › Início *(equipa GestPro)* | `/plataforma` | «Administração da plataforma» | Administrador de plataforma |
| Plataforma › Planos *(equipa GestPro)* | `/plataforma/planos` | Catálogo, arquivados incluídos, com o número de assinaturas; **Novo plano** (`…/novo`); detalhe `…/[id]` com **Editar**, **Arquivar** / **Desarquivar**, **Apagar**; `…/[id]/editar` (o código não muda) | Administrador de plataforma |
| Plataforma › Empresas *(equipa GestPro)* | `/plataforma/tenants` | Empresas com plano, **Situação comercial**, **Decisão da GestPro** e **Acesso**; **Desactivar** / **Reactivar** | Administrador de plataforma |

A barra lateral só mostra o que o seu perfil pode consultar; todos os perfis de sistema têm `analytics:ver`, `core_tenancy:ver` e `assinatura:ver`. Quem abrir um ecrã sem a permissão vê **Sem permissão**. A área **Plataforma** tem cabeçalho e menu próprios (**Início** e **Planos**), sem a barra lateral das empresas; para quem não é administrador de plataforma, o endereço responde como se não existisse («página não encontrada»).

## Tarefas

### Como consultar os indicadores (Analytics)

Abra **Plataforma & Analytics › Analytics**. Os valores calculam-se na hora a partir de cada módulo, em MT:

| Secção | Indicadores |
|---|---|
| Vendas & Comercial | Vendas do Mês, Nº de Vendas, Ticket Médio, Clientes Activos (90d); gráfico **Vendas — Comparativo** |
| Inventário & Stock | Valor Total em Stock, Produtos Abaixo Mínimo, Rotatividade (30d), Sem Movimento (90d) |
| Compras & Fornecedores | Compras do Mês, Pedidos Pendentes, Contas a Pagar Vencidas, Aging Médio |
| Finanças & Caixa | Saldo de Caixa, Receita do Mês, Despesa do Mês, Resultado Líquido; gráfico **Finanças — Mês Actual** |
| Recursos Humanos | Colaboradores Activos, Férias Pendentes, Projectos em Curso |
| Operações & Transporte | Tickets Abertos, Dentro de SLA, Fora de SLA, Actividades Hoje; gráfico de tickets e viaturas |

<!-- captura: 11-plataforma-e-administracao/analytics.png | /analytics -->
![Analytics](img/11-plataforma-e-administracao/analytics.png)

### Como ver o resumo da administração

**Plataforma & Analytics › Core Tenancy** mostra os cartões Utilizadores (todos, activos e inactivos), Papéis (Roles) (com quantos são de sistema), Configuração Fiscal e Auditoria, e as entradas **Editar Dados da Empresa**, **Gerir Utilizadores**, **Gerir Papéis** e **Ver Auditoria**.

<!-- captura: 11-plataforma-e-administracao/core-tenancy.png | /core-tenancy -->
![Administração da Plataforma](img/11-plataforma-e-administracao/core-tenancy.png)

### Como alterar os dados da empresa e a configuração fiscal

São os dados do emitente no cabeçalho dos documentos fiscais.

**Antes de começar:** permissão `core_tenancy:configurar` (só ADMIN).

1. **Core Tenancy** › cartão **Dados da Empresa** › **Editar Dados da Empresa**.
2. **Identificação**: **Nome da empresa**, **NUIT** (9 dígitos), **Regime de IVA** (**Normal**, **Simplificado**, **Isento**).
3. **Morada**: **Endereço**, **Cidade**, **Província** (ou **Sem província**), **Código postal**.
4. **Contactos**: **E-mail**, **Telefone** (podem ficar em branco).
5. **Guardar** (só activo quando há alterações).

**Resultado:** «Dados da empresa guardados.»; um campo deixado em branco fica apagado; a alteração fica no Registo de Auditoria.

### Como procurar utilizadores

Em **Core Tenancy › Gerir Utilizadores**, use **Pesquisar por nome ou email…** e o filtro **Estado** (Activo / Inactivo). A lista mostra Nome, Email, Papéis, Permissões (número), Estado e Criado em; a linha abre a ficha e **⋯** oferece **Ver detalhe**, **Editar** e **Desactivar** (ou **Reactivar**).

<!-- captura: 11-plataforma-e-administracao/utilizadores.png | /core-tenancy/utilizadores -->
![Lista de utilizadores](img/11-plataforma-e-administracao/utilizadores.png)

### Como criar um utilizador (convite ou palavra-passe atribuída)

**Antes de começar:** permissão `admin:gerir_utilizadores` (ADMIN, GESTOR) e o seu próprio e-mail **confirmado** (ver [Primeiros passos](00-primeiros-passos.md)). O e-mail da pessoa não pode estar associado a nenhuma conta GestPro, e o plano tem de ter lugar para mais um utilizador activo (ver [limites](#como-consultar-a-subscrição)).

1. **Gerir Utilizadores** › **Novo Utilizador**.
2. **Dados de Acesso**: **Nome Completo** e **Email Corporativo** (o identificador de entrada).
3. **Como é que esta pessoa entra pela primeira vez?** — **Convite por e-mail**, ou **Definir palavra-passe agora** (provisória, mostrada uma vez; use-a quando o e-mail da empresa não é fiável).
4. **Utilizador activo** (desmarque para criar já inactivo).
5. **Papéis e Permissões**: pelo menos um papel; cada um mostra a descrição e o número de permissões. Só pode atribuir papéis cujas permissões também tem (ver [regras](#como-mudar-os-papéis-de-um-utilizador)).
6. **Criar Utilizador**.

<!-- captura: 11-plataforma-e-administracao/utilizador-novo.png | /core-tenancy/utilizadores/novo -->
![Novo Utilizador](img/11-plataforma-e-administracao/utilizador-novo.png)

**Resultado:** com convite, «Utilizador criado. O convite seguiu por e-mail.» e volta à lista. Com palavra-passe, abre **Utilizador criado** com **E-mail** e **Palavra-passe provisória**: **Copiar** ou anote e entregue ao próprio — **esta palavra-passe não volta a ser mostrada** (se sair sem a guardar, terá de lhe [repor a palavra-passe](#como-repor-a-palavra-passe-de-um-utilizador) na ficha — e aí a pessoa recebe uma ligação por e-mail, não uma nova provisória) — e clique **Já anotei — concluir**. A pessoa entra como em [Primeiros passos](00-primeiros-passos.md).

### Como reenviar o convite a um utilizador

Se a pessoa convidada não recebeu o e-mail do convite (veja também o spam), reenvie-o da ficha.

**Antes de começar:** `admin:gerir_utilizadores` (ADMIN, GESTOR) e o seu próprio e-mail **confirmado**. O botão só aparece enquanto o convite estiver por aceitar e o utilizador estiver activo.

1. Na ficha do utilizador, **Reenviar convite** › na janela **Reenviar o convite a …?**, **Reenviar convite**.

**Resultado:** «Reenviámos o convite para …». O reenvio conta para o limite de convites da empresa (20 por hora); acima dele aparece «Demasiados convites enviados…». Se a pessoa já aceitou o convite, a mensagem diz para repor a palavra-passe.

### Como repor a palavra-passe de um utilizador

A reposição envia **ao próprio utilizador**, por e-mail, uma ligação para definir uma palavra-passe nova — a mesma mensagem que ele receberia com **Esqueceu-se da palavra-passe?** no ecrã de entrada ([Primeiros passos](00-primeiros-passos.md#como-recuperar-a-palavra-passe)). Quem repõe **não vê nem escolhe palavra-passe nenhuma**: assim ninguém fica a saber a palavra-passe de um colega nem pode entrar em nome dele.

**Antes de começar:** `admin:gerir_utilizadores` (ADMIN, GESTOR) e ter, pelo menos, todas as permissões do utilizador (um GESTOR não repõe a palavra-passe de um ADMIN nem de um FINANCEIRO). O utilizador tem de estar **activo** e o endereço dele tem de receber e-mail. Não funciona em Modo de Leitura.

1. Na ficha do utilizador, **Repor palavra-passe** › na janela **Repor a palavra-passe de …?**, **Enviar ligação**.

<!-- captura: 11-plataforma-e-administracao/utilizador-detalhe.png | /core-tenancy/utilizadores >primeiro -->
![Ficha do utilizador](img/11-plataforma-e-administracao/utilizador-detalhe.png)

**Resultado:** «Enviámos a … a ligação para definir uma nova palavra-passe.» O utilizador segue a ligação (válida durante 12 horas, como a mensagem indica), escolhe a palavra-passe nova e entra com ela em `/auth/login`. **Até lá, a palavra-passe actual continua a funcionar** — repor não bloqueia a conta; para cortar o acesso de imediato, [desactive o utilizador](#como-alterar-desactivar-ou-reactivar-um-utilizador). A reposição fica no Registo de Auditoria e conta para um limite de 20 reposições por hora na empresa, separado do dos convites.

Repor não conclui um convite: quem foi criado por convite e não o concluiu vê ao entrar «O seu convite ainda não foi concluído…» e tem de usar a mensagem do convite — se ela não chegou, [reenvie o convite](#como-reenviar-o-convite-a-um-utilizador).

### Como alterar, desactivar ou reactivar um utilizador

**Antes de começar:** `admin:gerir_utilizadores` (ADMIN, GESTOR).

| Operação | Como | Resultado |
|---|---|---|
| Alterar nome ou estado | Ficha › **Editar** › **Nome Completo** e/ou **Utilizador activo** (o **Email** não é editável) › **Guardar Alterações** — no mesmo ecrã mudam-se os papéis | «Utilizador actualizado com sucesso!» |
| Desactivar | **⋯** › **Desactivar** › **Desactivar utilizador?** › **Confirmar Desactivação**. Não pode desactivar-se a si próprio nem o último administrador | «Utilizador "…" desactivado com sucesso.» Fica **Inactivo**; as acções que praticou continuam atribuídas a ele na auditoria. Nunca é travado pelo plano nem pelo e-mail por confirmar |
| Reactivar | Filtre **Estado** › **Inactivo** › **⋯** › **Reactivar** (ou **Editar** e marque **Utilizador activo**). Exige o seu e-mail confirmado e lugar no plano | «Utilizador "…" reactivado com sucesso.»; volta com os papéis que tinha |

Um utilizador inactivo deixa de conseguir entrar; a sessão que tiver aberta termina em 15 minutos, no máximo.

### Como mudar os papéis de um utilizador

1. Na ficha (ou **⋯** da linha), **Editar**.
2. Em **Papéis**, marque ou desmarque — pelo menos um («Escolha pelo menos um papel.»).
3. **Guardar Alterações** — «Utilizador actualizado com sucesso!» e volta à lista.

**Resultado:** o utilizador passa a ter exactamente os papéis marcados; nas sessões abertas, em 15 minutos, no máximo.

**Regras:**

- Só pode atribuir papéis cujas permissões também tem; senão: «Não pode conceder permissões que não tem: …» com a lista em falta. O ADMIN pode atribuir qualquer papel.
- Com os papéis de sistema de origem, um GESTOR só atribui **GESTOR**, **OPERADOR** e **LEITURA**: o FINANCEIRO inclui permissões que o GESTOR não tem (fechar períodos, abrir o exercício, declarar o IVA, estornar lançamentos, configurar séries de faturação). Como a verificação abrange todos os papéis que ficam marcados, um GESTOR também não muda os papéis de quem já tem ADMIN ou FINANCEIRO.
- Não pode retirar o ADMIN ao último administrador activo (nem a si próprio, se for o último).
- Se a recusa vier dos papéis, nada fica gravado — nem o nome nem o estado.

### Como consultar os papéis e as suas permissões

**Core Tenancy › Gerir Papéis** lista Nome (etiqueta **Sistema** nos de sistema), Descrição, Permissões e Criado em. A ficha mostra o resumo (e, nos de sistema, «Papel de sistema (não editável)») e o separador **Permissões**, agrupado por módulo.

<!-- captura: 11-plataforma-e-administracao/papeis.png | /core-tenancy/roles -->
![Papéis e Permissões](img/11-plataforma-e-administracao/papeis.png)

<!-- captura: 11-plataforma-e-administracao/papel-editar.png | /core-tenancy/roles >editar-primeiro -->
![Editar um papel](img/11-plataforma-e-administracao/papel-editar.png)

### Como criar um papel

**Antes de começar:** `admin:gerir_roles` (ADMIN, GESTOR).

1. **Papéis e Permissões** › **Novo Papel**.
2. **Identificação do Papel**: **Nome do Papel** (ex.: «Gestor de Vendas») e **Descrição** opcional.
3. **Permissões**: marque as pretendidas (agrupadas por módulo, com código e descrição).
4. **Criar Papel** — «Papel criado com sucesso!»

<!-- captura: 11-plataforma-e-administracao/papel-novo.png | /core-tenancy/roles/novo -->
![Novo Papel](img/11-plataforma-e-administracao/papel-novo.png)

**Resultado:** o papel fica disponível para utilizadores novos e existentes. Só pode incluir permissões que o seu perfil tem («Não pode conceder permissões que não tem: …»); o ADMIN não tem esta restrição. A regra vale também ao editar.

### Como editar ou remover um papel

- **Editar:** **⋯** › **Editar** (ou **Editar** na ficha) › **Nome do Papel**, **Descrição**, **Permissões** › **Guardar Alterações**. Aplica-se a todos os utilizadores com o papel (sessões abertas: em 15 minutos, no máximo).
- **Remover** (só papéis criados pela empresa): **⋯** › **Remover** › **Remover papel?** › **Confirmar Remoção**. Permanente: quem tinha o papel perde as permissões associadas.

> **Importante:** os papéis de sistema não podem ser removidos; a ficha indica «Papel de sistema (não editável)». Não os altere: são a referência descrita neste manual.

### Como consultar o Registo de Auditoria

Em **Core Tenancy › Ver Auditoria**, filtre por **Entidade** e **Acção** ou use **Pesquisar por ID de entidade ou utilizador…**. A lista mostra Data/Hora, Acção, Entidade, Utilizador (ou «Sistema») e um excerto dos Dados.

<!-- captura: 11-plataforma-e-administracao/auditoria.png | /core-tenancy/auditoria -->
![Registo de Auditoria](img/11-plataforma-e-administracao/auditoria.png)

### Como consultar a subscrição

Em **Plataforma & Analytics › Subscrição** vê:

- **Estado**, **Plano** e, em Período de Teste, os **Dias de teste restantes** (nos outros estados, **Fim do teste**);
- um aviso conforme o estado (ex.: «Está a usar o teste gratuito de 14 dias», a vermelho nos últimos 3 dias);
- um cartão por plano, pela ordem definida pela GestPro, com o preço (conforme a **Periodicidade**), **Utilizadores**, **Armazéns**, **Suporte** e funcionalidades (**Ilimitado** onde não há limite); o actual tem **Plano actual**. Um plano actual retirado do catálogo aparece como **Plano actual (já não disponível para novas subscrições)**, sem botão: mantém-no, mas para renovar ou mudar de ciclo escolhe um dos disponíveis.

Empresas criadas antes de existir a subscrição aparecem como **Activa**, no plano **Empresarial**, sem pagamento registado no Stripe.

<!-- captura: 11-plataforma-e-administracao/subscricao.png | /definicoes/faturacao -->
![Subscrição](img/11-plataforma-e-administracao/subscricao.png)

Catálogo em vigor a 30 de Novembro de 2026 (pode mudar — o ecrã **Subscrição** mostra sempre os valores actuais):

| Plano | Mensal | Anual | Utilizadores | Armazéns | Suporte | Funcionalidades |
|---|---|---|---|---|---|---|
| Básico | 29 USD | 290 USD | 3 | 1 | Email (48h) | Facturação; Gestão de stock |
| Profissional | 79 USD | 790 USD | 15 | 5 | Email + telefone (24h) | Compras e serviços; Tesouraria (reconciliação bancária); Recursos humanos |
| Empresarial | 199 USD | 1990 USD | Ilimitado | Ilimitado | Gestor de conta dedicado (4h) | Multi-armazém; Produção; Projectos; Apoio dedicado |

Módulos incluídos em cada plano (o **Núcleo** — contabilidade geral, IVA, contas a pagar, clientes, fornecedores, produtos e administração — vem em todos e não se desliga):

| Plano | Módulos |
|---|---|
| Básico | Faturação, Inventário, Caixa, Vendas e POS |
| Profissional | os do Básico + Compras, Serviços, Tesouraria, Recursos Humanos, Activos, Analytics |
| Empresarial | todos: os do Profissional + Produção, Projectos, Transporte, Tickets |

Ao mudar para um plano com menos módulos, os módulos que já usou passam a **Leitura** (vê e exporta, não grava) e nada se apaga; o ecrã **Subscrição** mostra-o em cada plano antes de mudar.

Os limites de **utilizadores** e **armazéns** (localizações do tipo Armazém) são verificados: com o limite atingido, o GestPro recusa criar ou reactivar um utilizador e criar ou activar um armazém («O plano … permite até … e esse limite já foi atingido. …»). Contam só os activos; no Período de Teste valem os limites do plano escolhido; valem os limites que o plano tem **hoje**, também para subscrições existentes. Desactivar e mudar para um plano mais pequeno nunca são travados. Pedidos feitos ao mesmo tempo (por exemplo, dois administradores a convidar em simultâneo com um só lugar livre) não ultrapassam o limite: passa um e os outros recebem a mesma recusa. A subscrição é cobrada em USD pelo Stripe e **não** é registada na contabilidade da sua empresa.

### Como subscrever um plano (ou mudar de ciclo)

**Antes de começar:** `assinatura:gerir` (ADMIN, GESTOR). Funciona também em Modo de Leitura e em Acesso Fechado.

1. **Periodicidade**: **Mensal** ou **Anual (2 meses grátis)**.
2. No plano, **Subscrever** (no actual, **Renovar / mudar ciclo**).
3. Na página do Stripe, introduza o cartão e confirme; volta ao ecrã **Subscrição**.

**Resultado:** quando o Stripe confirma, a subscrição passa a **Activa** (se não mudar logo, actualize daí a instantes). Vindo do Modo de Leitura, a escrita volta — nas sessões abertas, em 15 minutos, no máximo. Se o plano deixou de estar disponível: «O plano escolhido não está disponível. Escolha outro plano.», sem ir ao Stripe.

**Cartão e facturas do GestPro:** **Gerir pagamento e facturas** (só depois de existir registo no Stripe) abre o portal do Stripe para mudar o cartão, ver e descarregar facturas e mudar de plano.

### Como cancelar a subscrição

**Antes de começar:** `assinatura:gerir` (ADMIN, GESTOR). **Cancelar subscrição** só aparece em **Período de Teste** e **Activa**.

1. **Cancelar subscrição**. A janela **Cancelar a subscrição do GestPro?** explica: acesso completo até ao fim do período pago (num teste sem pagamento, termina já), depois 30 dias de Modo de Leitura, nada se apaga.
2. **Cancelar subscrição** (ou **Manter subscrição**).

**Resultado:** com subscrição paga, «A subscrição será cancelada no fim do período já pago.» e Modo de Leitura depois desse fim; sem pagamento no Stripe (ex.: em teste), «Subscrição cancelada.» e Modo de Leitura imediato.

### Como exportar todos os dados da empresa

**Antes de começar:** `assinatura:gerir` (ADMIN, GESTOR). Funciona em qualquer estado: Período de Teste, Activa, Modo de Leitura e Acesso Fechado.

1. No ecrã **Subscrição**, cartão **Os dados da empresa**, clique em **Exportar todos os dados**.
2. Guarde o ficheiro `gestpro-exportacao-integral-<data>.zip`.

**Resultado:** um ZIP com um ficheiro CSV por tipo de registo (`dados/Cliente.csv`, `dados/Fatura.csv`, `dados/Lancamento.csv`…) com **todos** os registos da empresa, incluindo os desactivados e apagados; um `manifesto.json` com o número de registos de cada ficheiro e um `LEIAME.txt` que explica o formato (separador `;`, UTF-8, ponto decimal, datas ISO). Os ficheiros carregados (documentos digitalizados e outros anexos) vêm na pasta `documentos/` do ZIP, e o `manifesto.json` lista-os. Pode exportar no máximo 10 vezes por minuto.

### O que pode e não pode fazer em cada estado da subscrição

| | Período de Teste / Activa | Modo de Leitura (30 dias) | Acesso Fechado |
|---|---|---|---|
| Entrar no GestPro | Sim | Sim | **Só ADMIN e GESTOR**, e apenas no ecrã **Subscrição**; os restantes vêem «A subscrição da sua empresa está fechada. Só um administrador pode entrar para regularizar o pagamento.» |
| Consultar listas, fichas, relatórios, Analytics | Sim | Sim | Não |
| Exportar (CSV/XLSX) | Sim | **Sim** | Não |
| Exportar todos os dados (ZIP, ecrã **Subscrição**) | Sim (ADMIN, GESTOR) | **Sim** (ADMIN, GESTOR) | **Sim** (ADMIN, GESTOR) |
| Gravar (criar, editar, emitir, anular, aprovar, gerir utilizadores…) | Sim | **Não** — «A sua subscrição terminou e a conta está em modo de leitura…» | Não |
| Marcar notificações como lidas e mudar preferências | Sim | **Sim** | Não |
| Subscrever / pagar / gerir o cartão / cancelar | Sim | **Sim** | **Sim** (ADMIN, GESTOR, no ecrã **Subscrição**) |
| Reenviar a ligação de confirmação de e-mail | Sim | Sim | Não |
| Os dados | Guardados | Guardados | **Guardados** — pagar reabre tudo como estava |

Em Modo de Leitura, uma faixa no topo de **todas** as páginas diz «Modo de leitura. Pode consultar e exportar tudo o que é seu; não pode gravar.», quantos dias faltam («Faltam N dias para o acesso fechar.» ou «O acesso fecha hoje.») e tem **Subscrever um plano**.

Em **Acesso Fechado**, o administrador entra normalmente em `/auth/login` e é levado ao ecrã **Subscrição**, com «O acesso foi fechado» — «Os seus dados continuam guardados e não foram apagados. Subscreva um plano e volta a encontrar tudo como estava.» A excepção é um acesso fechado pela própria GestPro (não por falta de pagamento): ninguém entra e o ecrã de entrada diz «O acesso da sua empresa está suspenso pela GestPro. Contacte o suporte GestPro.»

### Como consultar as notificações

1. Clique no sino (o número vermelho são as não lidas).
2. Filtre por **Estado** (**Apenas não lidas**) ou **Tipo** (Documento Expirado, Documento a Expirar, Manutenção Pendente, Alerta do Sistema), ou use **Pesquisar notificações…** (título e texto).
3. 20 por página, das mais recentes; **Mais antigas** avança, **Voltar às mais recentes** regressa.
4. O visto de uma notificação **Marcar como lida**; ou **Marcar todas como lidas** (também em Modo de Leitura).

<!-- captura: 11-plataforma-e-administracao/notificacoes.png | /notificacoes -->
![Notificações](img/11-plataforma-e-administracao/notificacoes.png)

Quem gere a subscrição (ADMIN, GESTOR) recebe aqui os avisos «O período de teste termina em breve», «Pagamento da subscrição falhou» e «Subscrição em modo de leitura por falta de pagamento».

### Como escolher como recebe cada tipo de notificação

Em **Notificações** › **Preferências** (ou **Gerir preferências de notificação**, no fundo da lista), ligue ou desligue **In-App** (no sino) e **Email** para cada tipo — Documento Expirado, Documento Próximo a Expirar, Manutenção Pendente, Recuperação de Palavra-passe, Convite de Utilizador, Alertas do Sistema. Cada mudança grava logo («Preferência actualizada»), também em Modo de Leitura.

<!-- captura: 11-plataforma-e-administracao/notificacoes-preferencias.png | /notificacoes/preferencias -->
![Preferências de Notificação](img/11-plataforma-e-administracao/notificacoes-preferencias.png)

### Administração da plataforma (só equipa GestPro)

As tarefas seguintes são do **administrador de plataforma**. Um ADMIN de empresa não as vê nem as pode fazer.

#### Como entrar como administrador de plataforma

**Antes de começar:** a conta tem de ter o papel de administrador de plataforma, atribuído pela equipa técnica no serviço de identidade — não se pede nem se atribui dentro do GestPro.

Entre pelo ecrã de entrada normal. É levado para **Administração da plataforma** (`/plataforma`), com **Início**, **Planos**, **Empresas** e **Sair**. Fora de **Empresas**, a área não mostra dados de nenhuma empresa; um endereço de empresa (ex.: `/dashboard`) reenvia para `/plataforma`.

#### Como consultar o catálogo de planos

Em **Planos**, a tabela mostra todos, arquivados incluídos, por ordem de apresentação: **Código**, **Nome**, **Mensal**, **Anual**, **Utilizadores / armazéns**, **Assinaturas** (quantas empresas o têm) e **Estado** (Activo ou Arquivado). O detalhe mostra preços, limites, suporte, ordem e destaque, os **Price ID** do Stripe de cada ciclo, a data em que saiu do catálogo e as **Funcionalidades**.

Um Price ID vindo da configuração do servidor aparece como «Price da variável de ambiente». Um plano activo sem Price para um ciclo mostra «Sem Price do Stripe para o ciclo mensal: o checkout deste ciclo vai falhar.» (ou anual) — corrija-o antes de o divulgar.

#### Como criar ou editar um plano

1. **Planos** › **Novo plano** (ou, no detalhe, **Editar**).
2. **Identificação**: **Código** (maiúsculas, algarismos e `_`, a começar por letra, 2 a 31 caracteres — ex.: `PROFISSIONAL`; **não pode ser alterado depois**, fica bloqueado na edição), **Nome**, **Descrição**.
3. **Preços**: **Preço mensal (USD)**, **Preço anual (USD)** e, se já existirem no Stripe, **Price ID mensal** e **Price ID anual** (`price_…`). Cada Price pertence a um só plano e a um só ciclo.
4. **Limites e suporte**: **Limite de utilizadores**, **Limite de armazéns** (`-1` = ilimitado), **Suporte** (ex.: «Email (48h)»).
5. **Funcionalidades**: **Acrescentar funcionalidade** por linha (até 30); as setas reordenam, o caixote remove.
6. **Apresentação**: **Ordem** (da menor para a maior) e **Destaque** (recomendado no site).
7. **Criar plano** / **Guardar alterações**.

**Resultado:** «Plano criado.» (fica logo disponível no site, no registo e no ecrã **Subscrição**) ou «Plano guardado.».

> **Importante:** os novos limites valem logo para todas as empresas com esse plano, incluindo as que já o têm. O preço cobrado depende do Price do Stripe: mudar o preço de exibição não muda o que o Stripe cobra.

#### Como arquivar, desarquivar ou apagar um plano

- **Arquivar** (activo): **Arquivar o plano …?** › **Arquivar**. Sai do site e de checkouts novos; quem o tem mantém plano e limites. «Plano … arquivado.»
- **Desarquivar**: volta ao catálogo de imediato. «Plano … desarquivado.»
- **Apagar**: só sem empresas com o plano. **Apagar o plano …?** › **Apagar** — não se desfaz. Com assinaturas, a janela recusa e oferece **Arquivar em vez disso**.

O catálogo nunca fica sem planos activos: não se arquiva nem apaga o último.

#### Gestão de empresas

Criar, alterar, desactivar e reactivar uma empresa (tenant) é exclusivo do administrador de plataforma: o GestPro recusa estas operações a qualquer utilizador de uma empresa, incluindo o ADMIN. As empresas novas nascem pelo registo (ver [Primeiros passos](00-primeiros-passos.md)).

Em **Plataforma › Empresas** (`/plataforma/tenants`), cada empresa mostra o nome, o identificador e o NUIT, o **Plano**, a
**Situação comercial** (estado da subscrição, ou «Sem assinatura»), a **Decisão da GestPro** e o **Acesso** que daí
resulta. As duas causas de falta de acesso — a comercial e a decisão da GestPro — aparecem em separado.

- **Desactivar** › **Desactivar ‹empresa›?** › **Desactivar** → «‹empresa› desactivada»; a coluna **Decisão da GestPro**
  mostra «Desactivada em ‹data›». É uma decisão independente do pagamento: a empresa fica sem acesso mesmo que pague, na
  próxima renovação da sessão (até 15 minutos). Nada é apagado.
- **Reactivar** › **Reactivar ‹empresa›?** › **Reactivar** → «‹empresa› reactivada»; o acesso volta a depender só da
  situação comercial.

Cada criação, alteração, arquivo e remoção de planos, e cada criação, alteração, desactivação e reactivação de empresas, fica num trilho de auditoria próprio da plataforma, com quem o fez — separado do Registo de Auditoria das empresas.

## Estados

**Subscrição** (etiquetas como no ecrã)

| Estado | Significado | Pode passar a | Quem |
|---|---|---|---|
| Período de Teste | 14 dias grátis desde o registo. | Activa (pagamento); Modo de Leitura (fim do teste ou cancelamento) | Automático / ADMIN, GESTOR |
| Activa | Paga; acesso completo. | Modo de Leitura (cancelamento no fim do período pago, ou falha de cobrança depois das novas tentativas) | Automático / ADMIN, GESTOR |
| Modo de Leitura | 30 dias só de consulta e exportação. | Activa (pagamento); Fechada (fim dos 30 dias) | ADMIN, GESTOR / automático |
| Fechada | Só ADMIN e GESTOR entram, para pagar no ecrã **Subscrição** («O acesso foi fechado»); dados guardados. | Activa (pagamento) | ADMIN, GESTOR |

Contas antigas podem ainda mostrar **Suspensa**, **Expirado** ou **Cancelada**; o ecrã explica a situação e a saída é sempre subscrever um plano.

**Plano** (administrador de plataforma)

| Estado | Significado | Pode passar a |
|---|---|---|
| Activo | No catálogo: site, registo e ecrã **Subscrição**. | Arquivado (excepto o último activo); apagado (só sem assinaturas) |
| Arquivado | Fora do catálogo; quem já o tem mantém-no. | Activo (**Desarquivar**); apagado (só sem assinaturas) |

**Utilizador** (ADMIN, GESTOR)

| Estado | Significado | Pode passar a |
|---|---|---|
| Activo | Entra e trabalha conforme os papéis. | Inactivo (**Editar**, ou **⋯** › **Desactivar**) |
| Inactivo | Não entra; continua na lista. | Activo (**⋯** › **Reactivar**, ou **Editar**; exige e-mail confirmado e lugar no plano) |

## Erros frequentes

| Mensagem mostrada | Porquê | O que fazer |
|---|---|---|
| Sem permissão para esta operação | O perfil não tem a permissão exigida (ex.: `admin:gerir_utilizadores`, `assinatura:gerir`). | Peça a um ADMIN. |
| Sem permissão — Não tem permissão para consultar esta página. Contacte o administrador do sistema. | Ecrã que o perfil não pode consultar (ex.: **Dados da empresa** sem ser ADMIN). | Peça a um ADMIN. |
| Para criar utilizadores é preciso confirmar o endereço de e-mail da conta — … | O seu e-mail não está confirmado (o mesmo com «Para reactivar utilizadores…»). | Confirme-o pelo aviso do Dashboard; se já confirmou, termine a sessão e entre de novo. |
| Este endereço de e-mail já está associado a uma conta GestPro. Cada pessoa tem uma única identidade, numa única empresa — … | O e-mail já é usado noutra conta, desta ou de outra empresa; a identidade existente não é alterada. | Use outro endereço. |
| Atribua pelo menos um papel ao utilizador | Nenhum papel marcado. | Marque pelo menos um. |
| Não pode conceder permissões que não tem: … | O papel (ou as permissões do papel) inclui permissões que o seu perfil não tem. | Escolha outro papel, retire essas permissões ou peça a um ADMIN. |
| Não é possível retirar o papel ADMIN ao último administrador da empresa | Desmarcou ADMIN no único administrador activo. | Dê primeiro o ADMIN a outra pessoa. |
| O plano … permite até … utilizadores activos, e esse limite já foi atingido. Para acrescentar mais, mude de plano em Definições › Subscrição (/definicoes/faturacao) ou desactive um utilizador. | Criar ou reactivar ultrapassaria o limite. | Mude de plano ou desactive um utilizador. |
| O plano … permite até … armazéns activos, e esse limite já foi atingido. … | Criar ou activar um armazém ultrapassaria o limite. | Mude de plano ou desactive um armazém. |
| Este NUIT já está registado noutra empresa | O NUIT pertence a outra empresa GestPro. | Confirme o NUIT. |
| NUIT inválido (9 dígitos não repetidos) / Província inválida para Moçambique / Email inválido | Campos de **Dados da empresa** mal preenchidos. | Corrija o campo assinalado. |
| Nome obrigatório / Email inválido | Campos por preencher ou mal escritos. | Corrija o campo assinalado. |
| Demasiados convites enviados. Tente novamente dentro de N minutos. | Muitos utilizadores criados em pouco tempo. | Espere o tempo indicado. |
| Demasiadas reposições seguidas. Tente novamente dentro de N minutos. | Mais de 20 reposições de palavra-passe na última hora, na empresa. | Espere o tempo indicado. |
| Não foi possível enviar o e-mail de reposição. Tente novamente dentro de alguns minutos. | O e-mail com a ligação não saiu (serviço de e-mail indisponível, ou utilizador inactivo). | Confirme que o utilizador está activo e tente daí a pouco; se persistir, contacte o suporte GestPro. |
| Não pode gerir um utilizador com permissões que não tem: … | O utilizador tem permissões que o seu perfil não tem (ao repor a palavra-passe, editar, desactivar ou reactivar). | Peça a um ADMIN. |
| O navegador não deixou copiar. Anote a palavra-passe antes de sair. | O navegador bloqueou a cópia. | Anote à mão. |
| Não pode desactivar o próprio utilizador | Tentou desactivar-se. | Peça a outro administrador. |
| Não é possível desactivar o último administrador da empresa | É o único ADMIN activo. | Crie ou mantenha outro ADMIN primeiro. |
| A subscrição da sua empresa está fechada. Só um administrador pode entrar para regularizar o pagamento. | Acesso Fechado e o perfil não gere a subscrição. | Peça ao ADMIN ou GESTOR que pague em **Subscrição**. |
| O acesso da sua empresa está suspenso pela GestPro. Contacte o suporte GestPro. | Acesso fechado pela GestPro. | Contacte o suporte GestPro. |
| Papel com este nome já existe | Nome repetido. | Escolha outro nome. |
| Papéis de sistema não podem ser removidos | Tentou remover ADMIN, GESTOR, FINANCEIRO, OPERADOR ou LEITURA. | — |
| Não é possível remover o papel que confere acesso de administrador ao último administrador | A empresa ficaria sem administrador. | Dê acesso de administrador a outra pessoa primeiro. |
| Ainda não existe uma subscrição paga. Subscreva um plano primeiro. | Portal de pagamento sem subscrição no Stripe. | Use **Subscrever**. |
| Não foi possível iniciar o pagamento. | O Stripe não devolveu a página de pagamento. | Tente de novo; se persistir, contacte o suporte. |
| A sua subscrição terminou e a conta está em modo de leitura. Pode consultar e exportar tudo o que é seu; para voltar a gravar, subscreva um plano. | Gravar em Modo de Leitura. | Subscreva um plano. |
| O plano escolhido não está disponível. Escolha outro plano. | Plano arquivado ou inexistente. | Actualize a página e escolha outro. |

**Área Plataforma (equipa GestPro)**

| Mensagem mostrada | Porquê | O que fazer |
|---|---|---|
| Código de plano inválido: use maiúsculas, algarismos e _, começando por uma letra (2 a 31 caracteres). | **Código** com formato errado. | Corrija (ex.: `PREMIUM_2026`). |
| Já existe um plano com o código «…». | Código usado por outro plano, activo ou arquivado. | Escolha outro. |
| Este Price ID do Stripe já está noutro plano ou ciclo: cada Price pertence a um só plano e a um só ciclo. | O Price ID (assinalado no campo mensal ou anual) já está noutro plano ou ciclo. | Crie um Price próprio no Stripe. |
| Não é possível arquivar o último plano activo: o catálogo ficaria vazio. Crie ou desarquive outro plano primeiro. | Único plano activo («apagar» se tentou apagar). | Crie ou desarquive outro plano. |
| O plano … tem N assinaturas e não pode ser apagado. Arquive-o: … | Há empresas com o plano. | Arquive-o. |
| Este plano já está arquivado. / Este plano não está arquivado. | Outra pessoa mudou o plano entretanto. | Actualize a página. |
| Funcionalidade vazia: preencha ou remova a linha / Funcionalidade repetida: «…» | Linha em branco ou duplicada. | Preencha ou remova a linha. |

## Perguntas frequentes

**Desactivei um utilizador por engano. Perdi-o?** Não: filtre **Estado** › Inactivo e use **⋯** › **Reactivar**.

**Se a subscrição acabar, perco os dados?** Não. 30 dias de Modo de Leitura (pode exportar tudo), depois o acesso fecha mas os dados ficam; o administrador continua a poder entrar para subscrever — e tudo reabre como estava — ou para **Exportar todos os dados**.

**O plano que tenho deixou de aparecer na lista. Perdi-o?** Não: foi arquivado, mas quem o tem mantém-no, com os mesmos limites. Para renovar ou mudar de ciclo, escolha um dos disponíveis.

**Os preços e as funcionalidades dos planos deste manual estão sempre certos?** São os de 15 de Outubro de 2026; os em vigor são os do ecrã **Subscrição**.

**O ADMIN da minha empresa pode criar outra empresa ou desactivar a nossa?** Não. Gerir empresas é só do administrador de plataforma (equipa GestPro). Para uma nova empresa, faça o registo; para encerrar a sua, contacte o suporte GestPro.

**Posso dar à mesma pessoa acesso a duas empresas?** Não com o mesmo e-mail: cada endereço pertence a uma só empresa GestPro.
