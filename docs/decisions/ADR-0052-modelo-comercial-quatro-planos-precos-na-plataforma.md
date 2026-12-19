# ADR-0052 — Modelo comercial: quatro planos, plano Custom e preços definidos na plataforma

- **Estado**: Aceite (2026-12-01, por Xavier Francisco) — Q1–Q8 resolvidas no grill de 2026-12-01
- **Data**: 2026-12-01
- **Contexto**: Fase 2 da spec 26 (`.kiro/specs/26-modulos-por-tenant/`), suspensa pela decisão comercial de
  2026-11-30 (ADR-0051, grill, Q7)
- **Reabre**: [ADR-0049](./ADR-0049-catalogo-planos-administrador-plataforma.md) §4 (Price IDs colados; o ERP não escreve no
  Stripe) e a alternativa «à la carte» recusada no [ADR-0051](./ADR-0051-modulos-por-tenant.md) §7
- **Mantém**: [ADR-0009](./ADR-0009-moeda-faturacao-saas.md) (cobrança em USD, confirmada na Q2); ADR-0051 §1–§6 (direito, ligação, estado efectivo); ADR-0027 §1 (sem preço por assento)
- **Depende de**: [ADR-0021](./ADR-0021-fiscalidade-subscricao-saas.md) (Proposto, à espera de parecer externo)

## Contexto

O ADR-0051 §7 desenhou a Fase 2 como «plano com módulos incluídos + módulos adicionais», com preços de
exibição em USD e `Price` criados à mão no Dashboard do Stripe e colados no `/plataforma` (ADR-0049 §4).
A Fase 1 está entregue: `PlanoModulo` reparte os módulos pelos três planos de origem (Básico 4, Profissional 10,
Empresarial 14) e o cliente já desliga o que não usa.

A 2026-11-30 a Direcção não confirmou os preços dos adicionais e mudou o modelo:

> Passam a existir quatro planos (Básico, Profissional, Empresarial e Custom), em que o Custom é um plano base
> sem módulos incluídos e o cliente compra os módulos como adicionais. Os preços passam a ser definidos por mim
> em /plataforma, na moeda que eu escolher.

Isto bate em três decisões aceites ou propostas:

| Decisão anterior | O que dizia | Porque cai |
|---|---|---|
| ADR-0009 | A subscrição cobra-se em **USD** | Não cai: a Q2 confirmou o USD como moeda única do catálogo |
| ADR-0049 §4 | O preço na tabela é **de exibição**; o valor cobrado vem do `Price` colado; o ERP não escreve no Stripe | Se o preço é definido no `/plataforma`, um `Price` colado à mão pode divergir dele sem ninguém saber |
| ADR-0051 §7, Alternativas | À la carte puro recusado: «preço imprevisível para a PME; limites ficam sem casa» | O Custom é à la carte — mas **ao lado** de três planos fechados, não em vez deles |

## Decisão

### 1. Fixado pela Direcção (não se discute neste grill)

1. **Quatro planos**: Básico, Profissional, Empresarial e **Custom**. Os três primeiros mantêm a repartição da
   Fase 1 (ADR-0051, runbook `deploy-railway.md` passo 11).
2. **Custom** é um `Plano` com **zero** `PlanoModulo`: só o Núcleo. Todo o módulo não-Núcleo que o cliente quiser
   é **adicional**, com preço próprio (`AssinaturaModulo`, ADR-0051 §1). O direito continua a ser
   `PlanoModulo ∪ AssinaturaModulo`; o Custom não precisa de regra nova no `estadoModulos`.
3. **Preços (e, no pedido original, a moeda — ver Q2) definidos pelo administrador de plataforma no `/plataforma`** — planos e adicionais.

### 2. O que não muda

- O fecho por dependências do ADR-0051 §1: num Custom, comprar Vendas e POS sem Faturação, Inventário e Caixa
  deixa-o `INDISPONIVEL`. O checkout tem de o dizer antes de cobrar (ver Q6).
- Preço por módulo, nunca por utilizador (ADR-0027 §1).
- Uma Assinatura, uma subscrição Stripe; adicionais são `subscription_item` da mesma subscrição (ADR-0051 §7).
- A `Assinatura` continua sem colunas de dinheiro (ADR-0009 §3, ADR-0021 §1.1): o valor cobrado de **uma**
  subscrição lê-se no Stripe; o que passa a viver na nossa base é o **catálogo** de preços.
- Regra de bloqueio do ADR-0021 §3: não se cobra o primeiro cliente sem as cinco respostas fiscais.

### 3. Questões em aberto (grill, uma de cada vez)

Cada questão leva a recomendação de quem redigiu; a decisão é humana.

**Q1 — Quem cria o `Price` no Stripe?**
Recomendação: **o ERP**, ao gravar o preço no `/plataforma` (cria `Product` uma vez por plano/adicional e um
`Price` por (valor, moeda, ciclo); como o Stripe não deixa editar um `Price`, mudar o valor cria um novo e
arquiva o anterior). Trade-off: passa a haver escrita na API do Stripe, com chave de escrita e falhas parciais a
tratar (gravou na base, falhou no Stripe); em troca, o valor que se mostra e o que se cobra deixam de poder
divergir. Alternativa: manter o ADR-0049 §4 (colar Price IDs) — zero código novo no Stripe, mas «preço definido
por mim» passa a ser preço **mostrado** por mim, e a coerência fica à mão.

> **Resolvida (2026-12-01, Xavier Francisco): o ERP cria o `Price`.** Substitui o ADR-0049 §4 nos pontos «sem
> chamadas de escrita à API do Stripe» e «o preço na tabela é de exibição»: o preço gravado no `/plataforma` passa a
> ser o preço cobrado. Ordem da escrita: primeiro o Stripe (`Product` se ainda não existir, `Price` novo), depois a
> base, numa só acção; se a base falhar, o `Price` criado fica órfão e inofensivo (nada o referencia) e o erro é
> mostrado. O `Price` anterior só se arquiva no Stripe depois de a base gravar. Os campos de Price ID colado saem do
> formulário; a variável `STRIPE_PRICE_<CODIGO>_<CICLO>` fica só como recurso dos planos de origem até terem preço
> gravado pelo ecrã. A chave do Stripe passa a precisar de escrita em `Product`/`Price` (restricted key).

**Q2 — Uma moeda para o catálogo inteiro, ou uma por preço?**
Recomendação: **uma moeda global do catálogo**, escolhida no `/plataforma`. O Stripe exige que todos os itens de
uma subscrição tenham a mesma moeda, e um Custom é plano + N adicionais: moedas por preço tornam possível montar
um carrinho que o Stripe recusa. Mudar a moeda vale só para checkouts novos (Q3). A pergunta que fica para a
Direcção: que moedas a conta Stripe consegue cobrar e liquidar — o ADR-0009 registou que o MZN não é liquidado.

> **Resolvida (2026-12-01, Xavier Francisco): uma moeda para o catálogo inteiro, e essa moeda é o USD.** O
> ADR-0009 continua a valer na moeda; este ADR só o reabre no que toca ao valor (definido no `/plataforma`, Q1).
> Não se constrói selector de moeda: com uma só moeda em uso, um campo editável seria uma escolha que ninguém faz
> e que, mudada por engano, partiria os checkouts. Se um dia houver segunda moeda, entra por ADR próprio, com a
> migração dos clientes existentes.

**Q3 — Mudar um preço afecta quem já paga?**
Recomendação: **não** — só checkouts novos, como hoje (ADR-0049 §4). Migrar clientes de preço é um acto
deliberado, fora do ecrã de edição. Trade-off: convivem clientes com preços antigos; o ecrã mostra quantos estão
em cada `Price` (contagem agregada, como o ADR-0051 §6).

> **Resolvida (2026-12-01, Xavier Francisco): só checkouts novos.** Gravar um preço novo cria um `Price` novo e
> arquiva o anterior no Stripe; arquivar impede checkouts novos nesse `Price` mas não toca nas subscrições que o
> usam. Migrar clientes de preço é um acto deliberado, no Stripe, fora deste ADR (um botão no `/plataforma` só se o
> volume o pedir). O ecrã de edição mostra quantas assinaturas continuam em cada `Price` antigo — contagem, nunca
> lista de clientes.

**Q4 — O Custom tem preço base?**
Recomendação: **sim, um preço base** (pode ser 0) e limites de utilizadores/armazéns como os outros planos — é um
`Plano` como os outros, e o `exigirLugarNoPlano` continua a ter onde ler. Trade-off: com base 0 o Custom fica mais
barato que o Básico para quem só quer Faturação; é decisão de preço, não de engenharia.

> **Resolvida (2026-12-01, Xavier Francisco): sem preço base e sem limites.** O Custom custa a soma dos adicionais.
> Concretização:
> - **Limites**: `limiteUtilizadores = -1` e `limiteArmazens = -1`, a convenção «ilimitado» que o `Plano` já tem —
>   zero código novo no `exigirLugarNoPlano`.
> - **Base**: o plano entra na subscrição como um `Price` de 0 USD criado pelo ERP (Q1), para que o checkout trate os
>   quatro planos da mesma forma (plano + adicionais). Comercialmente é «sem base»; tecnicamente evita um ramo
>   «plano sem item» no checkout e no webhook.
> - **Pelo menos um adicional**: o checkout de um Custom recusa um carrinho sem adicionais
>   (`CUSTOM_SEM_MODULOS`). Sem isto, Custom + zero módulos seria o Núcleo grátis e sem limites para sempre.
> - **Confirmado pela Direcção: um Custom sem módulos não opera o Núcleo de graça**, em momento nenhum. A regra vale
>   também depois do checkout: retirar o **último** adicional de um Custom é recusado com `CUSTOM_SEM_MODULOS` — quem
>   quer parar cancela a subscrição, e a Assinatura segue o ciclo normal (`LEITURA`, depois `FECHADA`). O portal do
>   cliente do Stripe é configurado sem remoção de itens, para que a regra não se contorne por lá; se mesmo assim o
>   webhook receber uma subscrição de Custom sem adicionais, trata-a como cancelada.

**Q5 — Os adicionais vendem-se só no Custom, ou também a Básico e Profissional?**
Recomendação: **a todos**, como o ADR-0051 §7 já previa (um módulo incluído no plano não se oferece). Trade-off:
mais combinações a testar; em troca, um cliente Básico que só precisa de Compras não é forçado a subir de escalão
nem a migrar para Custom.

> **Resolvida (2026-12-01, Xavier Francisco): adicionais para todos os planos**, como no ADR-0051 §7. Um módulo
> incluído no plano do Tenant nunca se oferece como adicional (o Empresarial, que inclui todos, não vê nenhum).
> Os preços dos adicionais têm de ter em conta que um Básico + adicionais não deve sair mais barato do que o
> Profissional que os inclui — é decisão de preço, fora da engenharia.

**Q6 — O checkout de um Custom fecha as dependências sozinho?**
Recomendação: **sim** — escolher Vendas e POS acrescenta Faturação, Inventário e Caixa ao carrinho, com o preço
de cada um à vista; não se vende um módulo que ficaria `INDISPONIVEL`. Trade-off: o preço sobe ao clicar, o que
tem de ser visível; a alternativa (avisar e deixar comprar) vende algo que não funciona.

> **Resolvida (2026-12-01, Xavier Francisco): o checkout fecha as dependências.** Escolher um módulo acrescenta ao
> carrinho as suas dependências (ADR-0051 §1) que o plano não inclua, cada uma com o preço à vista; retirar uma
> dependência retira os módulos que dela dependem. Nunca se cobra um módulo que ficaria `INDISPONIVEL`.

**Q7 — Trial de um Custom.**
O ADR-0051 §7 dá direito a todos os módulos durante os 14 dias, ligados os do plano. Um Custom ligaria só o
Núcleo — o cliente experimenta um ERP vazio. Recomendação: no Custom o registo **pergunta os módulos**
pretendidos e liga esses (com o fecho da Q6); no fim do Trial o checkout pré-selecciona-os.

> **Resolvida (2026-12-01, Xavier Francisco): o registo de um Custom pede os módulos.** Pelo menos um (a regra da Q4
> vale já no registo), com o fecho de dependências da Q6; o Trial dá direito a todos e liga os escolhidos. No fim
> do Trial o checkout pré-selecciona os que estiverem ligados; sem pagamento, a Assinatura segue para `LEITURA`
> como qualquer outra (ADR-0027 §6) — o Custom não tem saída grátis.

**Q8 — Preço com ou sem IVA.**
É a última linha da tabela do ADR-0021 §2 e continua da Direcção. Recomendação de engenharia: o `/plataforma`
grava o valor **como o Stripe o cobra** e diz junto do campo se inclui IVA, conforme o desfecho do ADR-0021.

> **Resolvida (2026-12-01, Xavier Francisco, na parte de engenharia): o `/plataforma` grava o valor tal como o Stripe o
> cobra e o formulário diz, junto do campo, se inclui IVA.** A resposta fiscal (incluído ou acrescido) continua
> da Direcção e do contabilista, pelo ADR-0021 §2; até lá vale a regra de bloqueio do ADR-0021 §3.

### 4. Consequências

- `Plano.precoMensalUsd`/`precoAnualUsd` mantêm-se (Q2: USD), mas deixam de ser «de exibição»: são o valor do
  `Price` que o ERP criou (Q1). O endpoint público `GET /api/publico/planos` continua com `moeda: "USD"`.
- Nasce o catálogo `ModuloAdicional` (já previsto no ADR-0051 §7), com preço em USD e `Price` criados pelo ERP.
- Nasce o plano `CUSTOM` (zero `PlanoModulo`, limites `-1`, `Price` de 0 USD) e o código `CUSTOM_SEM_MODULOS`
  (checkout, registo, retirada do último adicional).
- O ERP passa a escrever no Stripe (`Product`, `Price`, arquivo): chave restrita com essas permissões, e testes
  contra um duplo do cliente Stripe para a falha parcial (Stripe gravou, base falhou).
- O ADR-0049 §4 passa a `Substituído por ADR-0052 (Q1)`; o ADR-0009 não muda. O índice reflecte-o quando este ADR for aceite.
- A task 2.0 da spec 26 e qualquer `Product`/`Price` no Stripe ficam parados até este ADR ser **Aceite**.

## Alternativas consideradas

| Opção | Prós | Contras |
|---|---|---|
| **Três planos fechados + Custom à la carte + adicionais para todos** ✅ (Direcção) | Preço previsível para quem o quer; liberdade para quem a quer | Mais combinações; o catálogo de preços passa a ser nosso |
| Manter o ADR-0051 §7 (três planos + adicionais, USD, Price colado) | Desenho já aceite, menos código | A Direcção recusou-o a 2026-11-30 |
| À la carte puro, sem planos fechados | Um só caminho | O que o ADR-0051 recusou: preço imprevisível, limites sem casa |

## Adenda — 2026-12-18 (#56): taxa regulatória de 1 % da receita bruta

Não muda nenhuma decisão deste ADR. O [ADR-0055](./ADR-0055-obrigacoes-regulatorias-fornecedor.md) §4
acrescenta ao modelo uma linha de custo: o Decreto n.º 59/2023 (alterado pelo 44/2025) cobra aos
provedores intermediários uma **taxa anual de 1 % da receita operacional bruta**, com isenção para
startups (capital social ≤ 50.000 MT e facturação anual ≤ 2.500.000 MT). É custo da GestPro, **não**
se repercute como linha na factura nem no checkout; quem fixa os preços no `/plataforma` conta com ele
na margem, mesmo enquanto a isenção se aplicar. Articulado por confirmar no Boletim da República.
