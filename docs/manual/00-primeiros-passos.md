# 0. Primeiros passos

> **Para quem:** todos os perfis · **Onde:** ecrãs de entrada (`/registo`, `/auth/login`, `/auth/recuperar`) e a interface comum a todos os módulos

## Objectivo do módulo

O GestPro reúne num só sistema as compras, o stock, as vendas, a faturação, a caixa, a contabilidade, os salários, os projectos, a frota e o suporte. A vantagem está em que **uma operação registada uma vez actualiza todos os módulos que dela dependem**: uma venda no POS emite o documento fiscal, baixa o stock, entra na caixa e lança na contabilidade, sem que ninguém volte a escrever os mesmos números.

Este capítulo explica como criar a conta da empresa, entrar, usar a interface comum e escolher o perfil de cada pessoa.

| | |
|---|---|
| **Que problema resolve** | Pôr a empresa e as pessoas dentro do sistema, com o acesso certo, e ensinar a interface que se repete em todos os módulos. |
| **Quem usa** | Todos. O registo da empresa é feito uma vez, por quem vai ser o Administrador. |
| **O que entra** | Nome e NUIT da empresa, província, e-mail e palavra-passe de cada pessoa. |
| **O que sai** | A empresa criada com o plano de contas PGC-NIRF, os diários, as séries de numeração fiscal do ano e os cinco perfis de sistema — tudo pronto a usar. |

**Como os módulos se ligam** (o caminho do dinheiro e da mercadoria):

```
Compras ──► Inventário ──► Vendas & POS ──► Faturação ──► Caixa / Bancos
   │            ▲               │               │               │
   ▼            │               ▼               ▼               ▼
Fornecedores    Produção     Clientes        Tesouraria ◄── Contabilidade ◄── Recursos Humanos
(contas a pagar)                                                (salários)
```

Transporte, Projectos e Suporte apoiam a operação; Plataforma & Administração controla quem entra e o que pode fazer.

## Exemplo prático — o primeiro dia da Ferragens Boa Obra

> Todos os capítulos usam a mesma empresa fictícia, descrita no [README](README.md#a-empresa-dos-exemplos): **Ferragens Boa Obra, Lda**, loja de materiais de construção na Cidade de Maputo.

**Situação:** o Sérgio Cossa, sócio-gerente, decidiu passar a empresa do Excel para o GestPro.

1. **Regista a empresa** → [Como criar a conta da sua empresa](#como-criar-a-conta-da-sua-empresa): «Ferragens Boa Obra, Lda», NUIT `400500600`, «Maputo Cidade», o seu nome, `sergio@boaobra.co.mz`, palavra-passe com 10+ caracteres, plano **Profissional**.
2. **Entra logo no Dashboard**, já como **ADMIN** e em **Período de Teste** (14 dias, sem cartão), com o aviso **Endereço de e-mail por confirmar** e o cartão **Primeiros passos**.
3. **Confirma o e-mail** → [Como confirmar o endereço de e-mail](#como-confirmar-o-endereço-de-e-mail-e-reenviar-a-ligação). Até aqui podia configurar tudo, mas não emitir documentos fiscais nem criar colegas.
4. **Procura um ecrã sem saber onde está:** **⌘K**/**Ctrl+K**, escreve «requis» e abre **Requisições de Compra**; recolhe a barra lateral com **⌘B**/**Ctrl+B** → [Como usar a interface](#como-usar-a-interface).
5. **Decide os perfis da equipa** com a tabela de [Perfis de sistema](#perfis-de-sistema):

   | Pessoa | Função na loja | Perfil |
   |---|---|---|
   | Sérgio Cossa | Sócio-gerente | ADMIN |
   | Marta Sitoe | Gerente de loja (compras, aprovações) | GESTOR |
   | Carlos Nhantumbo | Contabilista / financeiro | FINANCEIRO |
   | Ana Mabunda | Balcão e armazém | OPERADOR |
   | Revisor de contas externo | Só consulta | LEITURA |

   Os utilizadores criam-se em [Plataforma e administração](11-plataforma-e-administracao.md#como-criar-um-utilizador-convite-ou-palavra-passe-atribuída).

**Resultado esperado:** o Sérgio entra e sai sem ajuda, encontra qualquer ecrã pela paleta de comandos e sabe que perfil dar a cada colega. Quem tentar algo fora do seu perfil vê «Sem permissão para esta operação» — é o sistema a funcionar, não um erro. O mês completo está em [Casos práticos](12-casos-praticos.md).

## Conceitos

| Termo | O que é |
|---|---|
| Empresa | A conta da sua organização no GestPro. Todos os dados pertencem a uma empresa e nunca são visíveis a outra. Cada empresa tem um NUIT único. |
| Utilizador | Uma pessoa com acesso à empresa: nome, e-mail, estado (Activo/Inactivo) e papéis. É o autor registado em cada acção. |
| E-mail | O identificador com que se entra. **Um endereço só pode pertencer a uma empresa GestPro** — quem trabalha com duas empresas precisa de dois endereços. |
| Papel | Conjunto de permissões com nome (por exemplo ADMIN, ou «Gestor de Vendas» criado pela empresa). Um utilizador pode ter vários. |
| Permissão | Autorização para uma acção concreta (por exemplo, emitir uma factura). O que cada pessoa pode fazer é a soma das permissões dos seus papéis. |
| Período de Teste | Os primeiros **14 dias**, gratuitos e sem cartão. Os documentos emitidos são fiscais como quaisquer outros. |
| Endereço de e-mail por confirmar | Quem criou a conta e ainda não abriu a ligação de confirmação: configura tudo, mas **não emite documentos fiscais nem cria utilizadores**. |
| Palavra-passe provisória | Gerada quando um administrador cria um utilizador com **Definir palavra-passe agora**. Mostrada uma única vez ao administrador; tem de ser trocada no primeiro acesso. (Repor a palavra-passe não gera provisória: envia uma ligação por e-mail.) |
| Modo de Leitura | Estado da empresa depois de o teste ou a subscrição terminar: durante 30 dias consulta e exporta, mas não grava. Ver [Plataforma e Administração](11-plataforma-e-administracao.md). |

### Perfis de sistema

Todas as empresas nascem com cinco papéis de sistema, que não podem ser removidos. O administrador pode criar outros à medida (ver [Plataforma e Administração](11-plataforma-e-administracao.md)).

| Perfil | Descrição no produto | O que pode, em resumo |
|---|---|---|
| **ADMIN** | Administrador — acesso total ao tenant | Tudo, incluindo configurações sensíveis (dados da empresa e configuração fiscal, séries de faturação, plano de contas, fecho e reabertura de períodos, declarar o IVA, estornar lançamentos). É quem cria a conta no registo. |
| **GESTOR** | Gestor — operações e aprovações, sem configuração de sistema | Operar e aprovar em todos os módulos, gerir utilizadores e papéis (só dá a outros as permissões que tem — dos papéis de sistema, só atribui GESTOR, OPERADOR e LEITURA), gerir a subscrição, administração total do inventário. **Não pode:** configurar a empresa, atribuir permissões a papéis, configurar integrações, alterar o plano de contas, configurar séries de faturação, fechar/reabrir períodos, abrir, encerrar ou reabrir exercícios, declarar o IVA, configurar a Demonstração de Fluxos de Caixa, estornar lançamentos, remover colaboradores, administração total dos activos fixos. |
| **FINANCEIRO** | Financeiro — contabilidade, caixa e faturação | Contabilidade (incluindo abrir o exercício e fechar períodos), faturação, caixa, tesouraria, IVA (apurar e declarar), payroll e analytics; nas contas a pagar, regista pagamentos e cria e cancela contas; consulta e exportação do resto. **Não pode** reabrir períodos, encerrar ou reabrir exercícios, criar clientes ou produtos, operar o POS; em Compras não cria pedidos, não aprova nem regista recepções. |
| **OPERADOR** | Operador — operações de armazém, produção e suporte | Inventário (sem a administração total nem a aprovação de discrepâncias de contagem), produção, transporte, tickets, serviços, POS e caixa (abertura, fecho, reforço, sangria), criar e submeter requisições, registar recepções, criar e editar vendas e produtos, registar e editar activos fixos, tarefas e timesheets, assiduidade e ausências, pedir férias; consulta e exportação do resto. **Não aprova** compras nem emite facturas. **Não vê** os utilizadores, o Registo de Auditoria nem a Demonstração de Fluxos de Caixa, e **não exporta** os mapas contabilísticos (balancete, balanço, DRE, DFC e documentos do encerramento). |
| **LEITURA** | Leitura — apenas consulta e exportação | Consultar, listar e exportar em todos os módulos. Não grava nada, nem abre o terminal POS. |

> **Nota:** a barra lateral só mostra os ecrãs que o seu perfil pode consultar (um grupo sem ecrãs visíveis desaparece). Abrir à mão o endereço de um ecrã proibido mostra **Sem permissão** — «Não tem permissão para consultar esta página. Contacte o administrador do sistema.» Ver um ecrã não garante poder agir nele: uma acção sem permissão é recusada com «Sem permissão para esta operação».

## Ecrãs

| Ecrã | Endereço | Para quê | Perfis |
|---|---|---|---|
| Registo (ligação «Começar teste gratuito de 14 dias») | `/registo` | Criar a conta da empresa e entrar de imediato | Sem sessão |
| Entrada («Bem-vindo de volta») | `/auth/login` | Iniciar sessão | Sem sessão |
| Recuperar palavra-passe (ligação «Esqueceu-se da palavra-passe?») | `/auth/recuperar` | Pedir por e-mail uma ligação para definir palavra-passe nova | Sem sessão |
| Defina a sua palavra-passe | `/auth/mudar-palavra-passe` | Trocar a palavra-passe provisória no primeiro acesso | Quem tem palavra-passe provisória |
| Erro de entrada | `/auth/erro` | Explica porque é que a entrada foi recusada | — |
| Contacto e Suporte (ligação «Contactar o suporte») | `/contactos` | Como obter ajuda com o acesso | Todos |
| Dashboard | `/dashboard` | Avisos, «Primeiros passos», indicadores e «Accões Rápidas» | Todos |
| Plataforma & Analytics › Core Tenancy | `/core-tenancy` | Dados da empresa, utilizadores, papéis e auditoria — capítulo 11 | Administrador, Gestor |
| Notificações (sino no cabeçalho) | `/notificacoes` | Centro de notificações — capítulo 11 | Todos |

## Tarefas

### Como criar a conta da sua empresa

**Antes de começar:** nome e NUIT da empresa, província e um e-mail ainda não associado a nenhuma conta GestPro.

1. Abra `/registo` (ou **Começar teste gratuito de 14 dias** no ecrã de entrada).
2. Preencha **Nome da empresa**, **NUIT** (9 dígitos), **Província**, **O seu nome** e **E-mail** (passa a ser o seu identificador de entrada).
3. Escolha a **Palavra-passe** (10+ caracteres) e repita-a em **Confirmar palavra-passe**.
4. Em **Plano**, escolha um plano do catálogo (hoje: Básico, Profissional e Empresarial; vem escolhido o Profissional, ou o indicado na ligação do site). O preço é mensal, em USD; nos 14 dias de teste não paga nada.
5. Complete a **Verificação anti-robô**, se aparecer, e clique em **Criar conta e entrar**.

<!-- captura: 00-primeiros-passos/registo.png | /registo -->
![Formulário de registo da empresa](img/00-primeiros-passos/registo.png)

**Resultado:** entra directamente no **Dashboard**, com sessão iniciada, perfil ADMIN e **Período de Teste**; vê o aviso **Endereço de e-mail por confirmar** e o cartão **Primeiros passos**, e recebe por e-mail a ligação de confirmação. A empresa nasce com o plano de contas, as séries de numeração fiscal e os cinco perfis de sistema.

Se a conta for criada mas a sessão não abrir, aparece «A sua conta foi criada, mas não foi possível iniciar a sessão automaticamente. Inicie sessão com o e-mail e a palavra-passe que acabou de escolher.» e o botão **Iniciar sessão**. Não volte a registar a empresa — ela já existe.

### Como confirmar o endereço de e-mail (e reenviar a ligação)

Enquanto o endereço estiver por confirmar estão travados: **emitir documentos fiscais** (facturas, notas de crédito, notas de débito, conversão de proforma em factura) e **criar** ou **reactivar utilizadores**.

1. Abra a mensagem de confirmação e clique na ligação (válida **24 horas**). Sem sessão iniciada (por exemplo, no telemóvel), o ecrã de entrada mostra «Endereço confirmado. Inicie sessão para continuar — já pode emitir documentos e convidar colegas.»
2. Se a mensagem não chegou ou expirou: no Dashboard, no aviso **Endereço de e-mail por confirmar**, clique em **Reenviar ligação** («Ligação enviada. Verifique a sua caixa de correio.»).

**Resultado:** o aviso mostra «Endereço confirmado — a sessão actualiza-se dentro de minutos». Os travões desaparecem em 15 minutos, no máximo; para ser imediato, termine a sessão e entre outra vez.

### Como entrar no GestPro

1. Abra `/auth/login` (formulário à esquerda; à direita, um resumo dos módulos).
2. Escreva o **E-mail profissional** e a **Palavra-passe** (o ícone do olho mostra ou oculta o que escreveu) e clique em **Entrar na plataforma**.

<!-- captura: 00-primeiros-passos/login.png | /auth/login -->
![Ecrã de entrada](img/00-primeiros-passos/login.png)

**Resultado:** entra no **Dashboard** — ou na página que tentou abrir antes de entrar, desde que seja uma página do próprio GestPro (endereços de outros sites são ignorados e leva-o ao Dashboard).

**Terminar a sessão:** clique no seu nome (ou iniciais), no canto superior direito, e em **Terminar sessão**. A sessão termina também sozinha após um período sem actividade (8 horas, por omissão) e, em qualquer caso, 12 horas depois de ter entrado; a página seguinte leva-o ao ecrã de entrada e, depois de entrar, volta onde estava. Alterações aos seus papéis, a desactivação do seu utilizador ou uma mudança no estado da subscrição chegam à sua sessão em **15 minutos, no máximo**.

### Como entrar pela primeira vez por convite

**Antes de começar:** o administrador criou o seu utilizador com **Convite por e-mail**.

1. Abra a mensagem de convite, siga a ligação, confirme o endereço e escolha a palavra-passe.
2. Entre em `/auth/login` com o e-mail e essa palavra-passe.

**Resultado:** entra com os papéis atribuídos e o e-mail já confirmado. Antes de concluir o convite, a entrada é recusada com «O seu convite ainda não foi concluído. Abra a ligação do convite que recebeu por e-mail ou peça ao administrador que o reenvie.» — mesmo com uma palavra-passe provisória dada pelo administrador, que não substitui o convite.

### Como entrar pela primeira vez com uma palavra-passe provisória

**Antes de começar:** o administrador criou o seu utilizador com **Definir palavra-passe agora** e entregou-lhe a provisória.

1. Em `/auth/login`, entre com o e-mail e a palavra-passe provisória. Abre automaticamente **Defina a sua palavra-passe**, com o e-mail preenchido.
2. Em **Palavra-passe provisória**, escreva de novo a que recebeu.
3. Em **Nova palavra-passe**, escolha uma com 10+ caracteres, diferente da provisória; repita-a em **Confirmar nova palavra-passe** e clique em **Guardar e entrar**.

<!-- captura: 00-primeiros-passos/mudar-palavra-passe.png | /auth/mudar-palavra-passe -->
![Troca obrigatória da palavra-passe provisória](img/00-primeiros-passos/mudar-palavra-passe.png)

**Resultado:** a provisória deixa de funcionar e entra no **Dashboard**. Se a troca correr bem mas a sessão não abrir, aparece «Palavra-passe alterada. Inicie sessão com a nova para continuar.»

### Como recuperar a palavra-passe

1. Em `/auth/login`, clique em **Esqueceu-se da palavra-passe?** (abre **Recuperar palavra-passe**, `/auth/recuperar`).
2. Escreva o **E-mail** com que entra e clique em **Enviar ligação de recuperação**.
3. Siga a ligação recebida, escolha a palavra-passe nova e entre com ela.

**Resultado:** o ecrã responde sempre «Se o endereço tiver uma conta activa na GestPro, vai receber dentro de minutos um e-mail com a ligação para definir uma palavra-passe nova. Verifique também a pasta de spam.» — exista ou não conta, para que ninguém descubra por aqui que e-mails estão registados. Até usar a ligação, a palavra-passe antiga continua válida. **Voltar a iniciar sessão** regressa ao ecrã de entrada sem pedir nada.

Há um limite de pedidos por hora para o mesmo endereço. Se o e-mail não chegar (veja o spam), peça ao **administrador da sua empresa** que abra a sua ficha em **Plataforma & Analytics › Core Tenancy › Gerir Utilizadores** e clique em **Repor palavra-passe** ([capítulo 11](11-plataforma-e-administracao.md#como-repor-a-palavra-passe-de-um-utilizador)): recebe outra mensagem com a ligação, no mesmo endereço — o administrador não vê nem escolhe a sua palavra-passe. Se nenhuma mensagem chega, o problema está na entrega do e-mail (filtros ou spam do seu endereço), e é aí que o administrador tem de procurar. O ecrã **Contacto e Suporte** (`/contactos`) indica o mesmo caminho para obter um convite ou alterar permissões.

<!-- captura: 00-primeiros-passos/contactos.png | /contactos -->
![Contacto e Suporte](img/00-primeiros-passos/contactos.png)

### Como usar a interface

**Barra lateral** — lista os módulos agrupados (Compras & Procurement, Fornecedores, Inventário & Activos, Vendas & POS, Finanças & Contabilidade, Recursos Humanos, Projectos, Transporte & Logística, Suporte & Tickets, Plataforma & Analytics). Clique num grupo para o abrir e num item para abrir o ecrã (o activo fica realçado). **Recolher barra lateral** (botão no topo) ou **⌘B**/**Ctrl+B** reduz a barra a ícones; com ela recolhida, o ícone de um grupo abre os itens num menu. A escolha fica guardada no navegador; em ecrãs estreitos a barra começa recolhida e abre por cima do conteúdo.

<!-- captura: 00-primeiros-passos/dashboard.png | /dashboard -->
![Dashboard com a barra lateral e o cabeçalho](img/00-primeiros-passos/dashboard.png)

**Paleta de comandos** — **⌘K**/**Ctrl+K**, ou a caixa **Procurar módulos, documentos…** no cabeçalho (oculta em ecrãs estreitos). Escreva parte do nome do ecrã («IVA», «Payroll»); os resultados estão agrupados por Início, Compras, Inventário, Vendas, Finanças, Recursos Humanos, Projectos, Operações e Analytics. Setas e **Enter**, ou clique. Procura ecrãs, não documentos nem registos; sem resultados, mostra «Nenhum resultado encontrado.»

**Cabeçalho**, da esquerda para a direita: o **caminho** da página (cada parte é uma ligação), a caixa de procura, o **sino de notificações** (número vermelho de não lidas, «99+» acima de 99; abre `/notificacoes`, onde **Marcar como lida** e **Marcar todas como lidas** — preferências no capítulo 11), **Alterar tema** (**Claro**, **Escuro** ou **Sistema**) e o **menu do utilizador** (nome, e-mail, **Terminar sessão**).

### Como trabalhar com listas, fichas e formulários

Estas regras valem em todos os módulos.

**Listas**

- Caixa **Pesquisar…** e filtros (por exemplo **Estado**) no topo; os filtros em uso aparecem em **Filtros activos:** e removem-se um a um ou com **Limpar tudo**.
- Clique numa linha para abrir a ficha; o **⋯** no fim da linha abre as acções (por exemplo **Ver detalhe**, **Editar**). Colunas com seta ordenam-se pelo título; **Seguinte**/**Anterior** no fundo paginam.
- Onde existe exportação, **CSV** e **XLSX** descarregam até 5 000 linhas — sempre permitido, mesmo em Modo de Leitura. No XLSX os montantes saem como números com formato `#,##0.00` (só um valor com mais de 15 algarismos sai como texto). No CSV, um texto começado por `=`, `+`, `-` ou `@` leva um apóstrofo (`'`) à frente, para não ser tratado como fórmula.
- Cada pessoa pode pedir até 10 exportações por minuto no mesmo ecrã (o mesmo para o PDF das facturas, recibos de salário e mapas de IVA, INSS e IRPS); acima disso, «Demasiados pedidos. Tente mais tarde.»

<!-- captura: 00-primeiros-passos/lista-exemplo.png | /clientes -->
![Exemplo de lista com pesquisa e filtros](img/00-primeiros-passos/lista-exemplo.png)

**Fichas** — no topo, o nome, o estado (etiqueta colorida) e os botões (**Voltar**, **Editar** e acções do módulo); por baixo, o resumo e **separadores** com o resto (por exemplo **Papéis**, **Permissões**, linhas, histórico).

<!-- captura: 00-primeiros-passos/detalhe-exemplo.png | /clientes >primeiro -->
![Exemplo de ficha com separadores](img/00-primeiros-passos/detalhe-exemplo.png)

**Formulários** — criar e editar abrem numa **página própria** (por exemplo `/clientes/novo`), com **Cancelar** e **Guardar**/**Criar** no topo. Os erros aparecem por baixo do campo. Ao sair com alterações por guardar, o GestPro pergunta «Tem alterações não guardadas. Pretende sair mesmo assim?» (ou o navegador avisa ao fechar o separador). Uma mensagem breve no canto confirma cada gravação.

<!-- captura: 00-primeiros-passos/formulario-exemplo.png | /clientes/novo -->
![Exemplo de formulário em página própria](img/00-primeiros-passos/formulario-exemplo.png)

**Acções destrutivas** — desactivar, remover, anular ou cancelar pedem sempre confirmação numa janela que diz o que vai acontecer (por exemplo **Desactivar utilizador?** com **Cancelar** e **Confirmar Desactivação**).

## Estados

**Utilizador**

| Estado | Significado | Pode passar a | Quem |
|---|---|---|---|
| Activo | Entra e trabalha conforme os seus papéis | Inactivo | ADMIN, GESTOR |
| Inactivo | Não consegue entrar («Este utilizador foi desactivado…») | Activo (capítulo 11) | ADMIN, GESTOR (exige e-mail confirmado) |

**E-mail de quem criou a conta:** **Por confirmar** (trabalha, mas não emite documentos fiscais nem cria/reactiva utilizadores) → **Confirmado** (sem travões), pelo próprio, ao abrir a ligação.

**Subscrição da empresa** (detalhe no [capítulo 11](11-plataforma-e-administracao.md))

| Estado | Significado para quem usa |
|---|---|
| Período de Teste | Acesso completo durante 14 dias. |
| Activa | Acesso completo. |
| Modo de Leitura | Entra, consulta e exporta; não grava. Uma faixa no topo de todas as páginas mostra quantos dias faltam. |
| Fechada (acesso fechado) | Só o administrador (ADMIN ou GESTOR) entra, e apenas no ecrã **Subscrição**, para pagar. Os dados continuam guardados. |

## Erros frequentes

**Na entrada (`/auth/login`)**

| Mensagem mostrada | Porquê | O que fazer |
|---|---|---|
| E-mail ou palavra-passe incorrectos. | Dados errados — ou demasiadas tentativas falhadas seguidas | Verifique; se persistir, espere uns minutos, use **Esqueceu-se da palavra-passe?** ou peça a reposição ao administrador |
| Não foi possível iniciar sessão. Tente de novo. | Recusa sem motivo específico | Tente de novo; se persistir, fale com o administrador |
| O seu convite ainda não foi concluído. Abra a ligação do convite que recebeu por e-mail ou peça ao administrador que o reenvie. | Criado por convite, ainda por concluir (no ecrã **Defina a sua palavra-passe** a mensagem termina em «…recebeu por e-mail.») | Conclua o convite; sem a mensagem, peça ao administrador que o reenvie |
| Esta conta está desactivada. Contacte o administrador da sua empresa. | A sua identidade foi desactivada | Fale com o administrador |
| Este utilizador foi desactivado. Contacte o administrador da sua empresa. | O seu utilizador está Inactivo | Fale com o administrador |
| A sua identidade foi reconhecida, mas ainda não existe um utilizador associado numa empresa GestPro. Contacte o administrador da sua empresa. | Palavra-passe certa, mas sem utilizador em nenhuma empresa | Peça ao administrador que o crie |
| A subscrição da sua empresa está fechada. Só um administrador pode entrar para regularizar o pagamento. | Acesso da empresa fechado e o seu perfil não gere a subscrição | O administrador entra e paga em **Subscrição** |
| O acesso da sua empresa está suspenso pela GestPro. Contacte o suporte GestPro. | Acesso fechado pela GestPro (não por falta de pagamento) | Contacte o suporte GestPro |
| O serviço de identidade não respondeu. Tente de novo dentro de momentos — não é problema das suas credenciais. | Falha temporária do serviço | Tente daí a pouco |

**No registo, na troca e na recuperação da palavra-passe**

| Mensagem mostrada | Porquê | O que fazer |
|---|---|---|
| Já existe uma conta registada com este NUIT. Inicie sessão ou recupere a palavra-passe. | O NUIT já tem conta | Entre com ela ou peça acesso ao administrador dela |
| Este endereço de e-mail já está associado a uma conta GestPro. Cada pessoa tem uma única identidade, numa única empresa — quem gere duas empresas precisa de dois endereços de e-mail distintos. | O e-mail já tem identidade no GestPro, mesmo sem empresa (também ao repetir, com dados diferentes ou noutra página, um registo cuja identidade uma falha já criou) | Use outro endereço, ou entre / recupere a palavra-passe se a conta é sua. Se foi um registo seu que falhou e já não tem a página aberta, contacte o suporte GestPro para libertar o endereço |
| Não foi possível concluir o registo. | Falha temporária do servidor a meio do registo | Carregue outra vez em **Criar conta e entrar** **sem alterar nenhum campo**: o registo retoma onde ficou e conclui |
| O plano escolhido não está disponível. Escolha outro plano. | O plano saiu do catálogo durante o registo | Actualize a página e escolha outro |
| NUIT inválido (9 dígitos não repetidos) · As palavras-passe não coincidem · A palavra-passe tem de ter pelo menos 10 caracteres | Validação do formulário | Corrija o campo assinalado |
| Verificação anti-robô falhou. Actualize a página e tente de novo. | Verificação não aceite | Actualize a página e repita |
| Demasiados pedidos. Tente mais tarde. / Demasiados pedidos para este email. | Muitas tentativas de registo seguidas — ou mais de 10 exportações (PDF, mapas) por minuto no mesmo ecrã | Espere e repita |
| A palavra-passe actual está incorrecta. · A nova palavra-passe tem de ser diferente da actual | No ecrã de troca, provisória errada ou repetida | Escreva a provisória exacta; escolha outra nova |
| Demasiadas tentativas. Tente novamente dentro de N minutos. | Muitas trocas falhadas | Espere o tempo indicado |
| Indique o e-mail / E-mail inválido | Em **Recuperar palavra-passe**, e-mail vazio ou mal escrito | Corrija o endereço |
| A ligação de confirmação expirou (é válida 24 horas). Inicie sessão e peça uma nova a partir do aviso no painel. | Ligação aberta passadas 24 horas | Entre e clique em **Reenviar ligação** |
| Já foram enviadas demasiadas mensagens. Tente novamente dentro de N minutos. | Reenvio pedido muitas vezes | Espere o tempo indicado |

**Durante o trabalho**

| Mensagem mostrada | Porquê | O que fazer |
|---|---|---|
| Para emitir documentos fiscais é preciso confirmar o endereço de e-mail da conta — … · Para criar utilizadores é preciso confirmar o endereço de e-mail da conta — … | E-mail ainda por confirmar | Confirme o e-mail; se já o fez, termine a sessão e entre de novo |
| Sem permissão para esta operação · Sem permissão — Não tem permissão para consultar esta página. Contacte o administrador do sistema. | O perfil não tem a permissão da acção ou do ecrã | Peça ao administrador um papel com essa permissão |
| A sua subscrição terminou e a conta está em modo de leitura. Pode consultar e exportar tudo o que é seu; para voltar a gravar, subscreva um plano. | Empresa em Modo de Leitura | O administrador (ou gestor) subscreve um plano em **Subscrição** — capítulo 11 |

## Perguntas frequentes

**Esqueci-me da palavra-passe. Tenho de falar com o administrador?** Não necessariamente: use **Esqueceu-se da palavra-passe?**. Se o e-mail não chegar, o administrador pode repor-lha.

**Posso usar o mesmo e-mail em duas empresas?** Não. Cada e-mail pertence a uma única empresa GestPro.

**O registo pede cartão?** Não. Os 14 dias de teste são sem cartão; só paga quando subscrever um plano.
