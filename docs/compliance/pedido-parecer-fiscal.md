# Pedido de parecer fiscal — perguntas para o jurista

> **O que é isto.** A lista fechada de perguntas que o GestPro precisa de ver respondidas por quem
> assina um parecer de direito fiscal moçambicano. Junta três issues que esperam pela mesma pessoa:
> [#64](https://github.com/fxavier/gespro-frontend/issues/64) (IVA, ADR-0034),
> [#337](https://github.com/fxavier/gespro-frontend/issues/337) (Factura-Recibo a consumidor final,
> ADR-0041) e [#922](https://github.com/fxavier/gespro-frontend/issues/922) (certificação do software e
> assinatura, ADR-0054). **Não é parecer** e não responde a nada: descreve o que o produto faz hoje, para
> que a resposta possa dizer «está bem» ou «muda isto».
>
> Cada pergunta diz o que o produto faz hoje e o que muda conforme a resposta. Pede-se, para cada uma,
> a **norma** (diploma, artigo, n.º — e o Boletim da República onde foi publicada) e, se a resposta
> vier da prática da Autoridade Tributária e não da lei, que isso fique escrito.
>
> Contexto já levantado, **não conferido**: [`docs/research/mocambique-quadro-legal.md`](../research/mocambique-quadro-legal.md).

## A. IVA — Lei n.º 10/2025 (ADR-0034, #64)

O apuramento mensal já está implementado e disponível aos clientes, com um aviso de «base legal por
confirmar» nas páginas de IVA (#729). As regras abaixo vêm de análises de PwC, DLA Piper/SAL & Caldeira,
KPMG e RSM, não do texto publicado.

| # | Pergunta | O que o produto faz hoje | Muda se a resposta for «não» |
|---|---|---|---|
| A1 | A Lei n.º 10/2025 revogou o **regime de tributação simplificada** e o **regime de isenção** do IVA? Desde quando (1 de Janeiro de 2026)? Há regime transitório? | A partir de períodos de `2026-01` o apuramento ignora o regime do cliente (`SIMPLIFICADO`/`ISENTO`) e trata todos como regime normal (ADR-0034 §5). | Voltar a ler o regime do cliente no apuramento. |
| A2 | A **taxa reduzida de 5 %** existe e as operações a essa taxa **não conferem direito à dedução**? Que operações cabem nela (serviços médicos, educação, formação…)? Há outra limitação da dedução em operações com base tributável reduzida? | Um período com operações a 5 %, isentas ou fora do campo **recusa** o apuramento (`PRORATA_NAO_SUPORTADO`) em vez de dar um número aproximado (ADR-0034 §4). | Calcular a dedução de outra forma; se houver pro rata, falta a fórmula legal. |
| A3 | Se houver **pro rata**: qual a fórmula, provisória e definitiva, e quando se regulariza? | Não implementado (conta 44343 por usar). | — (sem a fórmula não se implementa). |
| A4 | **Prazos de entrega**: dia 10 (serviços digitais adquiridos a não residentes), dia 15 (declarações com crédito ou sem movimento), último dia do mês (declarações com imposto a pagar)? Mês seguinte ao período? | Os prazos vivem numa tabela de dados com vigência, não no código: a resposta é uma linha de dados. | Corrigir a linha. |
| A5 | **Modelos declarativos**: Declaração Periódica **Modelo A**; **Modelo E** para operações isoladas com autoliquidação? A regulamentação (180 dias após a lei) já saiu e mudou-os? | Idem — tabela de dados. | Corrigir a linha. |
| A6 | **Reembolsos**: acabou a exigência de 12 meses de crédito acumulado? Prazo de decisão passou de 30 para 150 dias? O direito à dedução caduca aos 10 anos a contar do nascimento? | O crédito reportável é guardado por período de origem (conta 4438) para se poder contar a antiguidade (ADR-0034 §3). | Rever o reporte do crédito. |
| A7 | **Autoliquidação** de serviços adquiridos a não residentes: quem liquida, em que declaração e com que direito à dedução? | ADR-0034 §6. | Rever o lançamento de autoliquidação. |
| A8 | Uma declaração já entregue corrige-se por **declaração de substituição** ou por **regularização no período seguinte** (contas 44341/44342)? Com que prazo? | Depois de «marcar como declarado» o período não reabre; a correcção é regularização no período seguinte (ADR-0034 §7). | Permitir substituição. |

## B. Documento da venda ao balcão (ADR-0041, #337)

Desde o ADR-0041, cada venda no ponto de venda emite um documento fiscal numerado na mesma transacção:
**Factura-Recibo** (série `FR`) quando paga no acto, **Factura** (série `FT`) quando há parte a crédito.

| # | Pergunta | O que o produto faz hoje | Muda se a resposta for «não» |
|---|---|---|---|
| B1 | É admissível emitir **Factura-Recibo** a um consumidor final que não se identifica? Com **limite de valor** a partir do qual o adquirente tem de ser identificado (nome, NUIT)? | Qualquer venda paga no acto sai como Factura-Recibo, sem limite. | Impor o limite: acima dele, exigir cliente identificado. |
| B2 | Há outro documento obrigatório ou alternativo para vendas a retalho a consumidor final (talão de venda, «factura simplificada», documento de máquina registadora)? | Não existe outro tipo de documento. | Novo tipo de série e rótulo (o desenho contabilístico não muda). |
| B3 | Sem adquirente identificado, o documento pode mostrar «Consumidor Final» com um **NUIT fictício `999999999`**, ou tem de sair **sem NUIT** do adquirente (campo vazio)? | O cliente técnico «Consumidor Final» (código `CF-000000`) tem o NUIT `999999999`, que aparece no documento e entra no hash de integridade. | Imprimir o campo em branco (e decidir o que entra no hash). |
| B4 | **Uma série por empresa** chega, ou cada estabelecimento / ponto de venda / caixa tem de ter série própria? A série tem de ser **comunicada** à AT antes de usada? | Uma série por tipo de documento e por ano, por empresa; não existe a entidade «ponto de venda». | Séries por estabelecimento (alteração de modelo). |
| B5 | Que **menções obrigatórias** tem de ter a Factura-Recibo (designação, NUIT do emitente, menção de isenção com o artigo, IVA discriminado por taxa, frase de processamento por programa)? | O PDF reflecte o documento emitido; a lista de menções nunca foi conferida contra a lei. | Acrescentar as menções em falta ao PDF. |

## C. Certificação do software e assinatura dos documentos (ADR-0054, #922)

Hoje cada Factura, Factura-Recibo, Nota de Crédito e Nota de Débito leva um **hash SHA-256 encadeado**
ao documento anterior da mesma série (#336, #571); a base de dados recusa a alteração dos campos fiscais
depois da emissão (trigger); um verificador diário recalcula a cadeia e alerta; o NUIT do emitente fica
congelado no documento (#937); a ordem da cadeia é a do número inteiro (#721). **Não há assinatura com
chave**: quem tem escrita na base e reescreve a cadeia inteira não é detectado.

| # | Pergunta | Muda conforme a resposta |
|---|---|---|
| C1 | A AT de Moçambique **exige certificação prévia** do software de facturação? Por que diploma? Desde quando, e para que contribuintes (todos, grandes contribuintes, sujeitos ao regime normal do IVA)? | Se sim, o resto da secção C passa a requisito de lançamento comercial. |
| C2 | Qual o **processo** de certificação (pedido, entidade, prazos, custos, testes, renovação a cada versão)? Quem é o requerente — o produtor do software ou cada empresa que o usa? | Plano e prazo. |
| C3 | Há requisitos técnicos publicados para a **assinatura** dos documentos: algoritmo (ex.: RSA-SHA1/SHA256), tamanho da chave, **que campos** se assinam e em que ordem, encadeamento com o documento anterior? | Implementação da assinatura (ADR-0054 §5). Sem resposta não se implementa — uma assinatura no formato errado não vale como prova. |
| C4 | A assinatura (ou parte dela) e/ou um **código QR** têm de ser **impressos** no documento? Com que conteúdo e formato? | PDF do documento. |
| C5 | Existe formato normalizado de **exportação para a AT** (do tipo SAF-T)? Qual a versão do esquema, a periodicidade e o meio de entrega? | ADR-0054 §4 (hoje só CSV/XLSX/PDF de inspecção). |
| C6 | Há **comunicação em tempo real** (ou periódica) dos documentos emitidos à AT (facturação electrónica)? | Integração com a AT. |
| C7 | Regras para documentos emitidos **antes** do software estar certificado, e para falhas do sistema (emissão manual, documentos de contingência)? | Hoje os documentos anteriores ao #336/#571 não têm hash e não são selados retroactivamente. |
| C8 | Prazo e forma de **conservação** dos documentos e dos dados (10 anos? em território moçambicano?) — confirmar a leitura de [`mocambique-quadro-legal.md`](../research/mocambique-quadro-legal.md). | Retenção e localização das cópias. |

## O que se pede de volta

1. Para cada pergunta, a resposta e a norma (ou «prática da AT, sem norma», escrito assim).
2. O parecer assinado, anexado às issues #64, #337 e #922.
3. Com isso, os actos que **só um humano** faz: passar os ADR-0034, 0041 e 0054 a `Aceite` (ou registar
   as alterações) e retirar o aviso das páginas de IVA (#729) quando o ADR-0034 for `Aceite`.
