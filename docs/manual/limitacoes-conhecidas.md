# Limitações conhecidas — Manual de Utilizador

> **Uso interno.** Este ficheiro não entra no PDF do manual: o `build_pdf.py` só junta os capítulos `NN-*.md`.
> Reúne o que o manual dizia, até 20 de Dezembro de 2026, sobre funções incompletas, para que os capítulos descrevam só o
> que o produto faz. Revisto contra `origin/main` em `a45d3ab9`. Quando uma limitação for resolvida, retire-a daqui e
> descreva a função no capítulo.
>
> A lista técnica, com gravidade e origem, continua em [`docs/sistema/08-lacunas-conhecidas.md`](../sistema/08-lacunas-conhecidas.md).

## Em aberto

### 1. Compras

| Limitação | Efeito para o utilizador | Contorno |
|---|---|---|
| Os itens de requisição, cotação e pedido não se ligam a produtos do catálogo. | A recepção não dá entrada no stock; na regularização de inventário os produtos aparecem «sem custo conhecido». | Entrada em **Inventário › Movimentações** com **Recebimento de compra**; declarar o custo na regularização. |
| A recepção só regista quantidades aceites. | Não há quantidades rejeitadas nem motivo de rejeição. | — |
| O pedido convertido de uma cotação leva os preços da requisição, não da proposta; o endereço fica «A definir». O pedido não se edita depois de criado. | Preços errados se a proposta for diferente. | **Novo Pedido** em vez de converter. |
| Os circuitos de aprovação de pedidos de compra criam-se, mas enviar um pedido não inicia a aprovação. | Só os circuitos de requisições têm efeito. | — |
| Não há caminho para completar o IVA de uma recepção com a factura do fornecedor. | O IVA fica em 44311 (suportado) e não entra como dedutível no apuramento. | — |
| A cotação de compra não passa sozinha a **Vencida** quando a validade termina. | — | — |

### 2. Fornecedores e serviços

| Limitação | Efeito | Contorno |
|---|---|---|
| A pesquisa de **Contas a Pagar** (*Pesquisar por número ou fornecedor…*) não filtra. | — | Filtros **Estado** e **Fornecedor**; indicador **Vencidas**. |
| Não há ecrã para atribuir um técnico a um agendamento. | O detalhe mostra «Técnico: —». | — |
| Não há ecrã para pausar, renovar ou encerrar um contrato (o serviço já sabe renovar). | Os contratos ficam **Activos**. | — |
| A pesquisa de **Contratos** (*Pesquisar por código ou cliente…*) não filtra. | — | Filtro **Estado**. |

### 3. Inventário e activos

| Limitação | Efeito | Contorno |
|---|---|---|
| O separador **Variantes** do produto é só de consulta. | Não se criam variantes no ecrã. | — |
| **Transferências de Stock** mostram códigos internos em **Produto**, **Origem** e **Destino**. | Ilegível para o utilizador. | **Movimentações**, Tipo «Transferência (saída)» ou «(entrada)». |
| O detalhe de uma contagem mostra códigos internos em **Produto** e **Localização** (também na mensagem acima de 5 %). | — | — |
| A amortização só processa o mês corrente. | Um mês que ficou por processar já não se processa no ecrã. | — |
| Não se regista o **Custo Real** de uma manutenção. | O campo aparece no detalhe, sempre vazio. | — |
| O inventário físico de activos conta **todos** os activos, qualquer que seja a **Localização Principal**; não se edita depois de criado; **Equipa** não aceita membros. | — | — |

### 4. Vendas e POS

| Limitação | Efeito | Contorno |
|---|---|---|
| As vendas POS anteriores à emissão automática de documentos (ADR-0041) não têm documento fiscal nem lançamento. | Ficam fora do diário de vendas e do IVA. | Script técnico de regularização (#335, #753), corrido pela equipa GestPro. |
| O **Utilizado** do quadro **Crédito** do cliente não acompanha facturas e pagamentos. | Valor enganador na ficha do cliente. | **Dívida Total** em **Relatórios de Clientes** ou as facturas em aberto. |
| Sem botão para as passagens de venda a Em Preparação, Faturada, Concluída ou Devolvida. | Os estados existem; o POS e a conversão de encomendas criam a venda já no estado final. | — |
| Sem botão para suspender uma sessão POS. | — | — |
| Sem botão para registar entregas parciais de uma encomenda (**Parcialmente Entregue**). | — | — |

### 5. Contabilidade

| Limitação | Efeito | Contorno |
|---|---|---|
| A base legal do apuramento do IVA (Lei n.º 10/2025: taxa normal 16 %, reduzida 5 %, fim dos regimes especiais a partir de Janeiro de 2026) segue uma leitura de consultoras **não confirmada** contra o Boletim da República nem junto da AT (#64). | Risco fiscal na declaração. As páginas de IVA mostram o aviso «Base legal por confirmar» (#729). | Conferir com contabilista certificado antes de entregar. |
| Pro rata do IVA não implementado. | O apuramento é recusado em períodos com operações isentas, a 5 % ou fora do campo. | Apurar esse período fora do produto. |
| A separação 81/82 (resultados operacionais e financeiros) no encerramento segue a regra do produto e aguarda validação do contabilista. | — | Conferir o encerramento no **Razão Geral** antes do definitivo. |
| **Fecho automático de períodos** (interruptor e «Dias após o fim do mês») está visível mas desactivado: o processo agendado não existe. | Os períodos fecham-se à mão. | — |
| Sem câmbio: só contas bancárias em MZN recebem e pagam. | Uma conta noutra moeda ficaria com saldo diferente do banco. | — |

### 6. Faturação, caixa e tesouraria

| Limitação | Efeito | Contorno |
|---|---|---|
| O sistema não marca as faturas como vencidas sozinho. | Faturas fora de prazo continuam **Emitidas** até alguém as marcar. | Rotina semanal de cobranças: **Marcar como vencida**. |
| Sem botão para passar uma cotação ou uma proforma a **Expirada**. | — | — |

### 7. Recursos humanos

| Limitação | Efeito | Contorno |
|---|---|---|
| As horas extra contam só **Entrada** e **Saída**; as horas de almoço registadas não se descontam. | Horas extra a mais quando há pausa de almoço registada. | — |
| Os mapas de INSS e IRPS não estão no formato oficial de submissão do INSS nem da AT. | Servem para preparar as declarações, não para as submeter. | — |
| Sem botão para os estados **Férias** e **Afastado** do colaborador. | — | — |

### 8. Projectos e produção

| Limitação | Efeito | Contorno |
|---|---|---|
| Cronograma, Marcos, Equipas, Orçamentos, Riscos, Qualidade, Comunicações, Relatórios e Configurações não têm entrada no menu lateral. | — | Endereço na barra do navegador. |
| O GestPro não guarda documentos ao nível do projecto. | O antigo `/projetos/documentos`, que os guardava só no navegador, foi retirado. | — |
| Sem botão para mudar o estado de um marco, de um risco ou de um registo de qualidade. | — | — |
| O relatório de um só projecto existe (`/projetos/relatorios?projeto=<id>`), mas o ecrã não permite escolher o projecto. | — | Escrever o endereço com o id. |
| Equipas: não se acrescentam membros nem se associam a um projecto no ecrã. | — | — |
| Sem botão para pausar uma ordem de produção nem para registar o andamento das operações do roteiro. | — | — |
| Sem botão para as passagens de estrutura/roteiro a **Em Revisão** e **Substituído**. | — | — |
| A pesquisa da lista de **Tarefas** não filtra. | — | Filtros **Estado** e **Prioridade**. |

### 9. Transporte

| Limitação | Efeito | Contorno |
|---|---|---|
| O **Código do Cliente** da entrega é texto livre, sem ligação à ficha do cliente. | — | — |

### 10. Suporte

| Limitação | Efeito | Contorno |
|---|---|---|
| Um artigo da Base de Conhecimento não se edita nem se publica a partir do ecrã (já se lê por inteiro). | — | — |

### 11. Plataforma e administração

| Limitação | Efeito | Contorno |
|---|---|---|
| O cartão **Configuração Fiscal** do Core Tenancy mostra sempre «Activa» e não é uma ligação. | — | **Editar Dados da Empresa**. |
| A lista de papéis oferece **Editar** para os papéis de sistema (a ficha diz «Papel de sistema (não editável)»). | Risco de alterar a referência do manual. | — |
| Na área **Plataforma**, as empresas listam-se, desactivam-se e reactivam-se, mas não se criam nem se alteram. | — | Equipa técnica GestPro. |
| O preço de exibição do plano não muda o Price do Stripe (ADR-0052 ainda por implementar). | — | — |

## Resolvidas desde a edição anterior

Retiradas das caixas **Atenção** porque o código actual já as resolve; os capítulos descrevem agora a função.

| Era limitação | Agora | Capítulo |
|---|---|---|
| A venda não lança o custo das vendas: margem fora da contabilidade. | Regularização de inventário mensal (#764): D 223 / C 211 e D 6112 / C 223; o período só fecha regularizado. | 5, 4, 12 |
| **A expirar (30 dias)** contava todos os contratos. | **A expirar ou expirados (30 dias)** conta só os activos a terminar ou terminados. | 2 |
| Não se abria um artigo da Base de Conhecimento. | Página do artigo com o conteúdo completo. | 10 |
| Sem ecrã para gerir empresas na Plataforma. | **Plataforma › Empresas**: listar, desactivar, reactivar (#35, #41). | 11 |
| Os anexos não vinham na exportação integral. | Vêm em `documentos/` no ZIP (#925). | 11 |

Também entraram nos capítulos funções que o manual ainda não descrevia: integração das vendas POS por sessão
(ADR-0057), tabelas de IRPS por número de dependentes (#710), lista de documentos sem lançamento no fecho do período,
mensagem de falta de stock no POS com o nome do produto.

## Capturas de ecrã a refazer

Das 118 capturas marcadas nos capítulos, 109 são anteriores à última alteração do ecrã correspondente, e faltam 3
(`05-contabilidade/regularizacao-inventario.png`, `05-contabilidade/integracao-pos.png` — novas — e
`06-faturacao-caixa-tesouraria/series.png`). Refazem-se todas de uma vez, a partir de `apps/erp`:

```bash
docker compose up -d && pnpm db:seed && pnpm dev     # na raiz, se ainda não estiver a correr
npx playwright test --project=manual                  # em apps/erp
git checkout -- playwright/.auth/admin.json
```

Sem marcador (precisam de captura manual ou de uma acção nova no script): **Plataforma › Empresas** (exige a sessão do
administrador de plataforma) e a página de um artigo da Base de Conhecimento (a lista é de cartões, não de tabela).

Falta também, no [Caso 10](12-casos-praticos.md#caso-10--fecho-do-mês), pôr os valores da regularização de Outubro e
acrescentar 223 e 6112 à tabela de saldos do fim do mês — tirar os números do tenant demo depois de seguir o caso.
