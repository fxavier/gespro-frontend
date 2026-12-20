# 7. Recursos Humanos

> **Para quem:** administrador, gestor, financeiro (salários); operador para registar assiduidade, ausências e pedidos de férias · **Onde:** menu › Recursos Humanos

## Objectivo do módulo

O módulo de Recursos Humanos guarda a ficha de cada colaborador e o dia-a-dia da equipa: assiduidade, ausências, férias, avaliações de desempenho e formações. É também aqui que se processa a folha de salários do mês: o GestPro calcula o INSS e o IRPS de cada colaborador com as tabelas em vigor, gera o lançamento contabilístico, emite os recibos de vencimento em PDF e os mapas mensais de INSS e IRPS.

O objectivo é **pagar certo, a tempo e com rasto**: o salário de cada pessoa resulta da ficha, da assiduidade e das tabelas legais do mês — não de uma folha de cálculo refeita todos os meses.

| | |
|---|---|
| **Que problema resolve** | Salários calculados à mão, horas extra esquecidas, INSS/IRPS com tabelas desactualizadas, recibos feitos em Word, lançamento de salários feito semanas depois. |
| **Quem usa** | RH e Gestor (fichas, férias, recrutamento); Financeiro (folha de salários e mapas); Operador (assiduidade, pedidos de férias). |
| **O que entra** | Ficha do colaborador (contrato, salário base, subsídios), assiduidade, ausências e férias aprovadas, benefícios atribuídos, comissões aprovadas, ajustes, tabelas INSS/IRPS. |
| **O que sai** | Folha mensal, recibos de vencimento em PDF, lançamento de salários (diário SL), lançamento do pagamento pelo meio escolhido (banco ou caixa), mapas de INSS e IRPS, saída prevista na tesouraria. |
| **Liga-se a** | [Contabilidade](05-contabilidade.md) (diário de Salários), [Tesouraria](06-faturacao-caixa-tesouraria.md#tesouraria) (custo da folha), [Caixa](06-faturacao-caixa-tesouraria.md) (pagamento em numerário), [Vendas](04-vendas-e-pos.md) (comissões), [Projectos](08-projetos-e-producao.md) (timesheets). |

O recrutamento (vagas e candidatos), os benefícios e a lista geral de documentos existem, mas não aparecem no menu lateral: escreva o endereço no navegador (ver [Ecrãs](#ecrãs)). Sem permissão para consultar os Recursos Humanos, o grupo não aparece no menu e um endereço do módulo mostra **Sem permissão**.

## Exemplo prático — o salário de Outubro da Ana

**Situação:** a Ferragens Boa Obra tem três colaboradores. O Carlos (Financeiro) vai processar Outubro e quer perceber o recibo da Ana Mabunda.

**1. A ficha** → [Como registar um novo colaborador](#como-registar-um-novo-colaborador)

| Colaborador | Contrato | Salário base | Subsídios |
|---|---|---:|---|
| Ana Mabunda (COL-001) — Balcão | Efectivo, Tempo Integral | 18 000,00 | Alimentação 1 500,00 · Transporte 1 000,00 |
| Jorge Mabote (COL-002) — Motorista | Termo Certo | 15 000,00 | Alimentação 1 500,00 |
| Carlos Nhantumbo (COL-003) — Financeiro | Efectivo | 35 000,00 | — |

**2. O mês** → [Assiduidade](#como-registar-a-assiduidade-de-um-dia) · [Pedir férias](#como-pedir-férias) · [Aprovar férias](#como-aprovar-rejeitar-ou-cancelar-um-pedido-de-férias)

- No dia do inventário a Ana entra às 08:00 e sai às 20:00: 12 horas entre a entrada e a saída, **4 horas extra** (tudo o que passa das 8).
- A Ana pede 5 dias de férias em Dezembro, no período aquisitivo dela: o pedido fica **Pendente** e os dias ficam reservados. O gestor aprova-o: passa a **Aprovada** e os 5 dias são descontados do saldo.

**3. Processar a folha** → [Como processar a folha de salários](#como-processar-a-folha-de-salários-do-mês)

**Processar Folha do Mês** → Outubro 2026 → 3 colaboradores. Proventos da Ana:

| Provento | Cálculo | Valor |
|---|---|---:|
| Salário base | | 18 000,00 |
| Subsídio de alimentação | da ficha | 1 500,00 |
| Subsídio de transporte | da ficha | 1 000,00 |
| Horas extra | 18 000 ÷ 208 h × 1,5 × 4 h | ≈ 519,23 |
| **Total bruto** | | **≈ 21 019,23** |

A Ana não tem benefícios atribuídos; um benefício mensal tributável entraria aqui como mais um provento (ver [Como criar e atribuir um benefício](#como-criar-e-atribuir-um-benefício)). Os **descontos** (INSS do trabalhador e IRPS) e o **INSS da entidade** saem das tabelas em vigor em Outubro, em **Payroll › Tabelas INSS/IRPS** — confirme-as antes de processar. O recibo mostra o **Salário líquido** e o **Custo total da entidade**.

**4. Corrigir antes de confirmar** → [Como corrigir um recibo](#como-corrigir-um-recibo-antes-de-confirmar-recalcular-e-ajustes)

A gerência decide um prémio de 1 000,00 para a Ana: **Adicionar ajuste** → Tipo **Provento**, Natureza **Bónus**, «Prémio inventário de Outubro», 1 000,00 → o recibo é recalculado.

**5. Confirmar, pagar e declarar** → [Processar na contabilidade](#como-confirmar-a-folha-na-contabilidade) · [Marcar como paga](#como-marcar-a-folha-como-paga) · [Mapas](#como-obter-os-mapas-mensais-de-inss-e-irps)

| Passo | Efeito |
|---|---|
| **Processar na contabilidade** (ainda em Outubro) | Folha **Processada**, valores fixos; lançamento SL, datado de 31 de Outubro: D 622 (bruto) e 623 (INSS entidade) / C 449, 442, 4622 (líquido) |
| Transferência feita no banco → **Marcar como paga**: Forma **Transferência bancária**, a conta do BCI e a data da transferência → **Registar pagamento** | Folha **Paga**; lançamento SL na data indicada: D 4622 / C conta do BCI pelo líquido |
| **Mapa INSS** e **Mapa IRPS** | CSV para preparar as declarações do mês |
| Recibo › **Descarregar PDF** | `recibo-COL-001-2026-10.pdf` para entregar à Ana |

**Resultado esperado:** a folha de Outubro **Paga**, três recibos em PDF, os dois lançamentos no diário de Salários e os mapas prontos. Precisa de um fiel de armazém? Abra a vaga em `/rh/recrutamento` e, quando escolher o candidato, use **Admitir como Colaborador** → [Como admitir um candidato](#como-admitir-um-candidato-como-colaborador).

## Conceitos

| Termo | O que é |
|---|---|
| Colaborador | Pessoa com contrato na empresa. Tem código, documentos de identificação (BI/DIRE, NUIT, NISS), contrato e salário base. |
| Período aquisitivo | O período que dá direito a um saldo de dias de férias. Um pedido de férias pertence sempre a um período aquisitivo. |
| Ausência | Falta, atestado médico ou licença de um colaborador, num intervalo de datas. |
| Registo de assiduidade | A entrada e a saída de um colaborador num dia. Só pode haver um registo por colaborador e por dia. |
| Folha mensal | O conjunto dos salários de um mês, com um processamento para cada colaborador activo. Ciclo de vida próprio (Pendente → Processado → Pago). |
| Payroll individual | O cálculo do salário de um colaborador num mês: proventos, descontos, salário líquido e custo para a empresa. Abre como **Recibo de Vencimento**. |
| Tabelas INSS / IRPS | As taxas de INSS (trabalhador e entidade) e os escalões de IRPS configurados, cada um com a sua **vigência** (início e fim). O cálculo de um mês usa sempre a tabela em vigor nesse mês. |
| Encargo patronal | O INSS pago pela empresa. Não sai do salário do colaborador: soma-se ao custo total da entidade. |
| Vaga / Candidatura | Uma posição em aberto e o processo de cada candidato nessa vaga, organizado por etapas. |
| Benefício | Regalia do catálogo (seguro, subsídio, plano de pensões…) que pode ser atribuída a colaboradores. |

## Ecrãs
<!-- captura: 07-recursos-humanos/dashboard.png | /rh -->
![Dashboard de Recursos Humanos](img/07-recursos-humanos/dashboard.png)

| Ecrã | Endereço | Para quê | Perfis (acção) |
|---|---|---|---|
| Dashboard | `/rh` | Indicadores (colaboradores, **Férias Pendentes**, avaliações pendentes, ausências de hoje), colaboradores recentes, acesso rápido | Consulta |
| Colaboradores | `/rh/colaboradores` · `/rh/colaboradores/novo` | Lista, pesquisa, filtro por estado; **Novo Colaborador** | Consulta; criar Adm., Gestor |
| Ficha do colaborador | `/rh/colaboradores/[id]` | **Editar**, **Activar**, **Desactivar**, **Arquivar Colaborador**; separadores **Formação** e **Documentos** | Editar Adm., Gestor; arquivar Adm. |
| Assiduidade | `/rh/assiduidade` · `/rh/assiduidade/novo` | Presenças do mês, filtro por tipo; **Registar** | Registar Adm., Gestor, Operador |
| Ausências | `/rh/ausencias` · `/rh/ausencias/nova` · `/rh/ausencias/[id]/rejeitar` | Lista com filtro por estado; **Registar Ausência**; nas Pendentes, **Aprovar** e **Rejeitar** (**Rejeitar Ausência**, com motivo) | Registar Adm., Gestor, Operador; decidir Adm., Gestor |
| Férias | `/rh/ferias` · `/rh/ferias/nova` · `/rh/ferias/periodos/novo` · `/rh/ferias/[id]/rejeitar` | Pedidos com filtro por estado; **Nova Solicitação**, **Iniciar período aquisitivo**; nas Pendentes, **Aprovar**, **Rejeitar** (**Rejeitar Pedido de Férias**) e **Cancelar** | Pedir Adm., Gestor, Operador; decidir e iniciar períodos Adm., Gestor |
| Avaliações | `/rh/avaliacoes` · `/rh/avaliacoes/nova` | Avaliações de desempenho; **Nova Avaliação** | Adm., Gestor |
| Formações | `/rh/formacoes` · `/rh/formacoes/nova` | Acções de formação; **Nova Formação** | Adm., Gestor |
| Payroll (Processamento de Salários) | `/rh/payroll` | **Folhas mensais** e **Payrolls individuais** | Adm., Gestor, Fin. |
| Processar Folha Mensal | `/rh/payroll/novo` | Mês e ano a processar | Adm., Gestor, Fin. |
| Recibo de Vencimento | `/rh/payroll/[id]` | Recibo de um colaborador; **Descarregar PDF**, **Recalcular**, **Adicionar ajuste** | Ver todos; corrigir Adm., Gestor, Fin. |
| Ajuste manual | `/rh/payroll/[id]/ajuste` | Provento ou desconto num payroll Pendente | Adm., Gestor, Fin. |
| Pagar folha de salários | `/rh/payroll/folhas/[id]/pagar` | Data, forma de pagamento e conta de uma folha Processada | Adm., Gestor, Fin. |
| Tabelas INSS/IRPS | `/rh/payroll/tabelas` | Vigências; **Nova vigência INSS** e **Nova vigência IRPS** | Adm., Gestor, Fin. |
| Recrutamento (sem menu) | `/rh/recrutamento` · `/rh/recrutamento/vagas/nova` | Vagas e processos de selecção; **Nova Vaga** | Consulta; gerir Adm., Gestor |
| Benefícios (sem menu) | `/rh/beneficios` · `/rh/beneficios/novo` · `/rh/beneficios/atribuir` · `/rh/beneficios/[id]/editar` | Catálogo; **Novo Benefício**, **Atribuir**, **Editar**; em cada atribuição, **Suspender**, **Reactivar**, **Terminar** | Consulta; gerir Adm., Gestor |
| Documentos (sem menu) | `/rh/documentos` | Documentos de todos os colaboradores, filtro por tipo, incluindo os de colaboradores arquivados; **Remover** (carregar e descarregar na ficha) | Consulta; remover Adm. |

## Tarefas

### Como registar um novo colaborador
<!-- captura: 07-recursos-humanos/colaboradores.png | /rh/colaboradores -->
![Lista de colaboradores](img/07-recursos-humanos/colaboradores.png)

**Antes de começar:** permissão para admitir colaboradores (Administrador e Gestor). Tenha à mão o BI/DIRE, o NUIT e, se existir, o NISS.

1. **Recursos Humanos › Colaboradores** › **Novo Colaborador**.
2. Preencha:
   - **Dados Básicos:** Código (ex.: COL-001), Nome Completo, Data de Nascimento, Género, Estado Civil, **Número de dependentes** (escolhe a tabela de retenção do IRPS; 0 por omissão), Nacionalidade.
   - **Documentos de Identificação:** BI/DIRE, NUIT (9 dígitos), NISS (11 dígitos, opcional).
   - **Contactos:** Email, Telefone, Rua, Número, Bairro, Cidade, Província, Província de Naturalidade, Distrito de Naturalidade.
   - **Contacto de Emergência:** Nome, Parentesco, Telefone.
   - **Dados Profissionais:** Data de Admissão, Tipo de Contrato (Efectivo, Termo Certo, Estágio, Temporário, Prestação de Serviços), Regime de Trabalho (Tempo Integral, Tempo Parcial), Salário Base (MZN), **Departamento** e **Cargo** (de uma lista) e os subsídios **Alimentação**, **Transporte**, **Habitação** e **Outros Subsídios** (MZN, opcionais).
3. **Guardar Colaborador**.

<!-- captura: 07-recursos-humanos/colaborador-novo.png | /rh/colaboradores/novo -->
![Formulário Novo Colaborador](img/07-recursos-humanos/colaborador-novo.png)

**Resultado:** «Colaborador criado com sucesso!» e volta à lista. Os subsídios entram nos **Proventos** de cada folha processada a partir daí. O Código, o NUIT, o BI e o Email não se repetem entre colaboradores da empresa, incluindo os arquivados: o formulário não grava e mostra junto ao campo «Já existe um colaborador com este NUIT.» (ou «… com este BI.», «… com este email.», «… com este código.»).

### Como editar, activar ou desactivar um colaborador
<!-- captura: 07-recursos-humanos/colaborador-detalhe.png | /rh/colaboradores >primeiro -->
![Ficha do colaborador](img/07-recursos-humanos/colaborador-detalhe.png)

Na lista, clique na linha (ou **⋯ › Ver detalhe**). Na ficha:
- **Editar** altera Nome Completo, Email (não pode ser o de outro colaborador), Telefone, Tipo de Contrato, Regime de Trabalho, Salário Base (MZN), Departamento, Cargo e subsídios → **Guardar Alterações** («Colaborador actualizado com sucesso!»). O Código, os documentos de identificação (BI/DIRE, NUIT, NISS) e a Data de Admissão não se alteram.
- **Activar** aparece em Período Experimental, Férias ou Afastado; **Desactivar** em Activo ou Período Experimental.
- Um colaborador Inactivo já não se edita; só se arquiva com **Arquivar Colaborador** › **Confirmar Arquivamento** — só o Administrador, e não se desfaz neste ecrã.

Só os colaboradores **Activos** entram na folha. Um colaborador admitido pelo recrutamento fica em Período Experimental e só entra na folha depois de activado.

### Como anexar e descarregar documentos de um colaborador

**Antes de começar:** para carregar, permissão para editar colaboradores (Administrador e Gestor); sem ela, o separador só mostra a lista e o botão de descarregar.

1. Na ficha, separador **Documentos** › **Tipo de documento** (por exemplo, Bilhete de Identidade (frente), Declaração NUIT, Contrato de Trabalho, Carta de Condução ou Outro).
2. **Carregar documento do colaborador** e escolha o ficheiro: PDF, imagem ou Office, até 10 MB.

**Resultado:** «Documento carregado com sucesso.» Aparece em **Documentos anexados** (nome, tipo e data); **Carregar outro** junta mais um. **Descarregar**, na linha, abre-o — qualquer perfil que consulte os colaboradores o pode fazer.

**Remover um documento** (só o Administrador): o ícone do caixote, na linha do documento, na ficha ou em `/rh/documentos` › **Remover**. Aparece «Documento removido.»; deixa de se ver e de se descarregar, e não se recupera na aplicação. Se aparecer um erro do armazenamento, nada foi removido: repita. O arquivo protegido e as cópias de segurança podem conservar uma cópia até ao fim do prazo de retenção.

### Como registar a assiduidade de um dia
<!-- captura: 07-recursos-humanos/assiduidade-registar.png | /rh/assiduidade/novo -->
![Registar assiduidade](img/07-recursos-humanos/assiduidade-registar.png)

1. **Recursos Humanos › Assiduidade** › **Registar**.
2. **Colaborador** (só os Activos), **Tipo** (Normal, Feriado, Fim de Semana, Férias ou Ausência), **Data**, **Entrada** e **Saída**. **Saída Almoço**, **Retorno Almoço** e **Observações** são opcionais.
3. **Registar**.

**Resultado:** «Assiduidade registada com sucesso.» As horas trabalhadas contam entre a Entrada e a Saída; tudo o que passar das 8 horas é **Horas Extra**, pago na folha do mês ao valor/hora = salário base ÷ 208 horas mensais, com majoração de 50%.

### Como registar uma ausência

1. **Recursos Humanos › Ausências** › **Registar Ausência**.
2. **Colaborador** (escreva parte do código ou do nome, por exemplo «COL-001» ou «Mabunda»), **Tipo** (Falta, Atestado Médico, Licença de Maternidade, Licença de Paternidade, Licença sem Vencimento, Licença por Nojo, Licença por Casamento ou Outro), **Data de Início**, **Data de Fim** e **Justificada**, se for o caso. **Justificativa** e **Observações** são opcionais.
3. **Registar Ausência**.

**Resultado:** «Ausência registada com sucesso.» Fica **Pendente** até ser decidida; só as **aprovadas** contam para os salários.

### Como aprovar ou rejeitar uma ausência

**Antes de começar:** permissão para aprovar ausências (Administrador e Gestor); sem ela, a lista não mostra a coluna **Acções**.

- **Aprovar** na linha (filtre por **Estado** › **Pendente**, se quiser) → confirme **Aprovar** na janela «Aprovar a ausência de …?» (ou **Voltar**). «Ausência aprovada.»
- **Rejeitar** → na página **Rejeitar Ausência**, **Motivo da rejeição** (obrigatório) → **Rejeitar ausência**. «Ausência rejeitada.»

A decisão não se desfaz. Uma **Falta** não justificada ou uma **Licença sem Vencimento** aprovada é descontada no salário do mês em que começa, a 1/30 do salário base por dia, quando a folha desse mês for processada.

> **Importante:** a aprovação **não** recalcula uma folha já criada; se a do mês já existir, a janela avisa «A folha salarial deste mês já existe: tem de ser recalculada para descontar esta ausência.» Com a folha Pendente, processe o mês de novo (ou **Recalcular** no recibo); se já estiver Processada, cancele-a e processe-a de novo.

### Como pedir férias
<!-- captura: 07-recursos-humanos/ferias-nova.png | /rh/ferias/nova -->
![Solicitar férias](img/07-recursos-humanos/ferias-nova.png)

**Antes de começar:** o colaborador tem de ter um período aquisitivo; sem nenhum, o ecrã mostra «Sem períodos aquisitivos» (ver a tarefa seguinte).

1. **Recursos Humanos › Férias** › **Nova Solicitação**.
2. **Período aquisitivo** (colaborador e período, com o saldo de dias), **Início**, **Fim**, **Dias a gozar** e **Tipo** (Integral, Fracionada, Abono Pecuniário). **Observações** opcionais.
3. **Submeter**.

**Resultado:** «Solicitação de férias submetida com sucesso.» O pedido fica **Pendente**, com registo de quem o submeteu. Os dias ficam reservados — deixam de contar para o saldo disponível de novos pedidos, mas só são descontados ao saldo quando o pedido for aprovado — e o pedido conta no indicador **Férias Pendentes**.

### Como iniciar um período aquisitivo de férias

**Antes de começar:** permissão para iniciar períodos aquisitivos (Administrador e Gestor); sem ela, o botão não aparece.

**Férias** › **Iniciar período aquisitivo** → **Colaborador** (parte do código ou do nome), **Início**, **Fim** e **Dias de férias** → **Iniciar período**. «Período aquisitivo iniciado.» O período começa com zero dias usados e passa a aparecer em **Nova Solicitação**, com o saldo.

### Como aprovar, rejeitar ou cancelar um pedido de férias

Os botões estão na coluna **Acções** de **Recursos Humanos › Férias**, só nos pedidos **Pendentes**.

| Acção | Quem | Como | Resultado |
|---|---|---|---|
| **Aprovar** | Administrador, Gestor | Confirme **Aprovar** na janela «Aprovar as férias de …?» (ou **Voltar**) | «Férias aprovadas.» — **Aprovada**; dias descontados do saldo; não se desfaz |
| **Rejeitar** | Administrador, Gestor | Na página **Rejeitar Pedido de Férias**, **Motivo da rejeição** (obrigatório) › **Rejeitar pedido** | «Pedido de férias rejeitado.» — **Rejeitada**, com motivo; dias libertados |
| **Cancelar** | Só quem submeteu o pedido (o botão só lhe aparece a ele) | Confirme **Cancelar pedido** na janela «Cancelar o seu pedido de férias?» | «Pedido de férias cancelado.» — **Cancelada**; dias libertados. Para voltar a pedir, submeta um pedido novo |

Um pedido já aprovado não se cancela neste ecrã.

### Como fazer uma avaliação de desempenho

1. **Recursos Humanos › Avaliações** › **Nova Avaliação**.
2. **Identificação**: **Colaborador Avaliado**, **Tipo** (Desempenho, Competências, 360°, Probatório), **Período** (ex.: 2026-S1) e **Data de Início**.
3. **Adicionar Critério**: **Nome**, **Descrição** (opcional), **Nota (0–10)** e **Peso (%)** › **Adicionar**. Repita; é obrigatório pelo menos um.
4. **Síntese** (opcional): **Pontos Fortes**, **Pontos a Desenvolver**, **Plano de Acção** (um por linha) e **Comentários Gerais**.
5. **Criar Avaliação**. Na ficha, **Iniciar** (Em Andamento) e depois **Concluir**; para anular, **Cancelar** › **Cancelar Avaliação**. Enquanto Pendente ou Em Andamento, **Editar** › **Guardar Alterações** altera critérios e síntese.

**Resultado:** ao **Concluir**, a **Nota Final** é a média das notas pesada pelos pesos dos critérios.

O **avaliador** é sempre quem cria a avaliação: o colaborador cujo **Email** é igual ao do seu utilizador. Se não existir, a avaliação é recusada — peça aos Recursos Humanos que o registem com o mesmo email. Ninguém se pode avaliar a si próprio.

### Como organizar uma formação e inscrever colaboradores
<!-- captura: 07-recursos-humanos/formacao-nova.png | /rh/formacoes/nova -->
![Nova formação](img/07-recursos-humanos/formacao-nova.png)

1. **Recursos Humanos › Formações** › **Nova Formação**.
2. **Informações Gerais** (Título, Descrição, Categoria, Modalidade — Presencial, Online, Híbrido —, Instrutor / Entidade, Local) e **Planeamento** (Data de Início, Data de Fim, Carga Horária (horas), Vagas Disponíveis, Custo Total (MZN), Observações) › **Guardar Formação** («Formação criada com sucesso!»). Abre-se a ficha, **Planeada**.
3. Separador **Participantes**: **Inscrever colaborador** › **Inscrever** («Colaborador inscrito com sucesso.»). Só enquanto Planeada ou Em Andamento e com vagas livres.
4. **Iniciar** e **Concluir** fazem avançar a formação; **Cancelar** › **Cancelar Formação** anula-a.

A coluna **Participantes** da lista mostra quantos inscritos há.

### Como processar a folha de salários do mês
<!-- captura: 07-recursos-humanos/payroll-processar.png | /rh/payroll/novo -->
![Processar folha mensal](img/07-recursos-humanos/payroll-processar.png)

**Antes de começar:**
- Permissão de processar salários (Administrador, Gestor e Financeiro).
- Os colaboradores a pagar **Activos** e com o salário base certo; a assiduidade do mês registada, para pagar as horas extra.
- Uma tabela de INSS e escalões de IRPS em vigor no mês — ver [Como carregar uma nova vigência das tabelas INSS e IRPS](#como-carregar-uma-nova-vigência-das-tabelas-inss-e-irps).
- O mês de referência já começou: a folha de um mês futuro é recusada («A folha MM/AAAA é de um mês futuro: só se processa a partir do próprio mês de referência»).

1. **Recursos Humanos › Payroll** › **Processar Folha do Mês**.
2. **Mês** e **Ano**; o ecrã mostra quantos colaboradores activos vão ser processados.
3. **Processar Folha do Mês**.

**Resultado:** «Folha MM/AAAA processada para N colaborador(es).» Em **Folhas mensais** surge o mês (total de colaboradores, Bruto, Líquido, Custo total), **Pendente**; em **Payrolls individuais**, uma linha por colaborador. Para cada um, o sistema calcula:
- **Proventos:** salário base, os subsídios da ficha (alimentação, transporte, habitação, outros), as horas extra do mês, as comissões do mês já **aprovadas**, menos os acertos (ver a caixa abaixo) e a parte da empresa nos benefícios **tributáveis** atribuídos (uma linha «Benefício: ‹nome›» por benefício). As comissões ligam-se ao colaborador pelo email: o do colaborador tem de ser igual ao do utilizador vendedor.
- **Descontos:** INSS do trabalhador, IRPS (retenção na fonte, sobre o bruto e sem deduzir o INSS, pela tabela do **Número de dependentes** do colaborador), faltas não remuneradas aprovadas (faltas não justificadas e licenças sem vencimento) a 1/30 do salário base por dia, e a parte do colaborador nos benefícios atribuídos.
- **Encargo patronal:** o INSS da entidade, que se soma ao custo total da empresa.

> **Comissões na folha:** entram as comissões criadas no mês e já aprovadas, com os [acertos](04-vendas-e-pos.md#o-que-acontece-à-comissão-quando-a-venda-muda) delas, e os acertos de comissões pagas em meses anteriores. Se os acertos de um vendedor forem maiores do que as suas comissões, a folha leva **zero** de comissões, o salário não é descontado e o saldo passa para a folha seguinte. Uma comissão aprovada depois de a folha do seu mês estar processada já não entra em nenhuma: pague-a à parte, ou cancele a folha e processe-a de novo. Uma comissão de uma venda anulada não é paga.
>
> **Folhas processadas antes de Dezembro de 2026:** não ficou registado que comissões pagaram, e essas comissões continuam **Aprovadas**. O mesmo acontece a uma folha que já estava **Processada** quando o sistema foi actualizado e só depois foi paga. Veja no recibo se a comissão foi paga e, se foi, use **Marcar como paga** na comissão **antes** de devolver, creditar ou anular a venda: só assim o acerto é descontado na folha seguinte. Não volte a pagar o valor ao vendedor.

As taxas de INSS e os escalões de IRPS **não estão escritos no ecrã nem no manual**: vêm das tabelas configuradas, e cada mês usa a tabela em vigor nesse mês. Quando a lei muda, carrega-se uma nova vigência e os meses anteriores continuam com a antiga.

**Reprocessar:** enquanto a folha está **Pendente**, pode processar de novo o mesmo mês — os valores são recalculados (por exemplo, depois de corrigir um salário ou registar mais assiduidade).

### Como corrigir um recibo antes de confirmar (recalcular e ajustes)

Enquanto o payroll de um colaborador está **Pendente**, o detalhe (clique na linha em **Payrolls individuais**) mostra:

- **Recalcular** — recalcula com os dados actuais (ficha, assiduidade, ausências aprovadas, benefícios, tabelas INSS e IRPS), **sem** apagar os ajustes manuais. Confirme **Recalcular** na janela «Recalcular payroll?» (ou **Cancelar**): «Payroll recalculado».
- **Adicionar ajuste** — formulário **Ajuste manual** para um valor que o cálculo não conhece: **Tipo** (**Provento**, soma ao bruto; **Desconto**, abate ao líquido), **Natureza** (**Bónus**, **Adiantamento**, **Penhora** ou **Outro**), **Descrição** (ex.: «Prémio de desempenho de Setembro») e **Valor** › **Guardar ajuste**. «Ajuste adicionado com sucesso.» e o recibo é recalculado. Um desconto que deixasse o líquido negativo é recusado e nada fica gravado.

Depois de **Processar na contabilidade**, os valores ficam fixos e os botões desaparecem; para corrigir, cancele a folha e processe-a de novo.

### Como carregar uma nova vigência das tabelas INSS e IRPS

**Antes de começar:** permissão «Gerir tabelas INSS/IRPS» (Administrador, Gestor, Financeiro). Confirme as taxas e os escalões com o diploma publicado — o GestPro não os sabe por si.

1. **Recursos Humanos › Payroll** › **Tabelas INSS/IRPS**: vigências de INSS (Início, Trabalhador, Entidade, Descrição) e escalões de IRPS (Escalão, De, Até, Taxa %, Parcela a abater).
2. **Nova vigência INSS**: **Mês** e **Ano** de início, **Taxa do trabalhador (%)**, **Taxa da entidade (%)**, **Teto de incidência** (vazio = sem teto) e **Descrição** (decreto ou diploma de origem).
3. **Nova vigência IRPS**: início e escalões da tabela geral (sem dependentes) — **De (MZN)**, **Até (MZN)**, **Taxa (%)** e **Parcela a abater**; **Adicionar escalão** / **Remover escalão**; o **último escalão** fica com **Até** vazio. Se a lei fixar tabelas por número de dependentes, **Adicionar tabela para 1 dependente** (e seguintes) cria uma tabela nova, que começa como cópia da geral; **Remover tabela de ‹n› dependentes** retira a última. Com tabelas por dependentes, a **Descrição** (diploma do Boletim da República) é obrigatória. A nova vigência já vem preenchida com as tabelas em vigor.
4. **Guardar vigência**.

**Resultado:** cada colaborador é tributado pela tabela do seu **Número de dependentes** (com mais dependentes do que a maior tabela, usa a maior). A nova vigência aparece na lista e **fecha automaticamente a anterior** no dia anterior ao início. As tabelas são *append-only* (não se editam nem se apagam). Duas regras protegem as folhas fechadas: a vigência começa **no mês corrente ou num mês futuro**; e não pode começar num mês que tenha (ou seguido de meses que tenham) uma folha **Processada** ou **Paga** — para corrigir uma tabela usada por uma folha Processada, cancele primeiro a folha.

### Como confirmar a folha na contabilidade

Não há um passo de «aprovação» à parte: a folha Pendente é a fase de revisão. Reveja os recibos e, na linha do mês em **Folhas mensais**, clique **Processar na contabilidade**.

**Resultado:** «Folha <mês> <ano> processada — lançamento contabilístico gerado.» A folha e os payrolls passam a **Processado** e os valores ficam fixos. As comissões incluídas ficam presas à folha: já não se cancelam nem se pagam à parte.

**Efeitos noutros módulos:** lançamento no diário de Salários, já lançado, **datado do último dia do mês de referência** (e não do dia em que clica) — a folha de Outubro fica em 31 de Outubro, mesmo processada em Novembro. É o período desse mês que tem de estar aberto: se estiver **fechado**, o sistema recusa e não grava nada — reabra-o primeiro (ver [Contabilidade](05-contabilidade.md)).

| Conta | Débito | Crédito |
|---|---|---|
| 622 Remunerações dos trabalhadores | total bruto | |
| 623 Encargos sobre remunerações | INSS da entidade | |
| 449 Contribuições para o INSS | | INSS do trabalhador + INSS da entidade |
| 442 Impostos retidos na fonte | | IRPS |
| 451 Pessoal | | outros descontos (ex.: faltas) |
| 4622 Remunerações a pagar aos trabalhadores | | total líquido |

### Como marcar a folha como paga
<!-- captura: 07-recursos-humanos/payroll.png | /rh/payroll -->
![Processamento de salários](img/07-recursos-humanos/payroll.png)

**Antes de começar:** permissão de pagar a folha (Administrador, Gestor, Financeiro). Em **Numerário**, também a de operar o caixa e **o seu caixa aberto** (o dinheiro sai da sua sessão). Nas outras formas, a de movimentar contas bancárias e uma conta bancária activa do tipo certo (Corrente, Poupança ou Depósito a prazo para transferência e cheque; Carteira móvel para M-Pesa e e-Mola). Nos perfis de sistema, quem pode pagar a folha tem as duas permissões; o que pode faltar é o caixa aberto ou a conta.

1. Na linha do mês (**Processado**), **Marcar como paga**. Abre **Pagar folha de salários — ‹mês› ‹ano›**, com o número de colaboradores e o **Líquido a pagar**.
2. **Data do pagamento** (entre o dia do processamento e hoje) e **Forma de pagamento** (Transferência bancária, Cheque, M-Pesa, e-Mola ou Numerário — só as que as suas permissões cobrem); fora do numerário, a **Conta bancária**.
3. **Registar pagamento** (ou **Voltar**).

**Resultado:** «Folha <mês> <ano> paga.» A folha e os payrolls passam a **Pago** e a data fica no recibo; as comissões incluídas passam a **Paga**, com a mesma data. No diário de Salários, com a data do pagamento: débito 4622 e crédito da conta do meio — **111 Caixa** em numerário, ou a conta contabilística da conta bancária — pelo total líquido. Em numerário, fica também uma saída na sua sessão de caixa (ver [Faturação, Caixa e Tesouraria](06-faturacao-caixa-tesouraria.md)).

### Como cancelar uma folha

Na linha do mês (Pendente ou Processado), **Cancelar** › **Motivo do cancelamento** (obrigatório) › **Confirmar cancelamento**.

**Resultado:** «Folha <mês> <ano> cancelada.» Todos os payrolls passam a **Cancelado**, as comissões incluídas ficam outra vez por pagar e o mês pode ser processado de novo. Se a folha estava Processada, o lançamento é **estornado** (anulado por um lançamento inverso, não apagado) **com a mesma data do lançamento da folha** (o último dia do mês de referência), para que cancelar e reprocessar o mesmo mês não o deixe duplicado nem o mês seguinte negativo. Se o período desse mês estiver fechado, é recusado e nada muda. Uma folha **Paga** já não se cancela.

### Como ver e descarregar o recibo de vencimento
<!-- captura: 07-recursos-humanos/recibo.png | /rh/payroll >primeiro -->
![Recibo de vencimento](img/07-recursos-humanos/recibo.png)

Em **Payrolls individuais**, clique na linha do colaborador. O **Recibo de Vencimento** mostra os dados do colaborador (NUIT, NISS, cargo, departamento, NIB), **Proventos**, **Descontos**, **Salário líquido**, **INSS entidade (encargo patronal)** e **Custo total da entidade**. **Descarregar PDF** gera `recibo-<código>-<ano>-<mês>.pdf`; num recibo pago, o PDF indica «Pago em» com a data, na hora de Moçambique. Por ter dados pessoais (salário, NUIT, NIB), o recibo não fica na cache do navegador: cada descarga é gerada de novo.

### Como obter os mapas mensais de INSS e IRPS

Na linha de uma folha **Processada** ou **Paga**, **Mapa INSS** ou **Mapa IRPS** descarrega um CSV (separado por `;`, abre no Excel): `mapa-inss-AAAA-MM.csv` (código, nome, NUIT, NISS, salário bruto, INSS do trabalhador, INSS da entidade e total) ou `mapa-irps-AAAA-MM.csv` (código, nome, NUIT, salário bruto e IRPS retido).

Os mapas são um resumo para preparar as declarações. Mapas e recibos em PDF contam para o limite de exportações por utilizador: se descarregar muitos seguidos, aguarde um minuto.

### Como abrir uma vaga e gerir candidatos
<!-- captura: 07-recursos-humanos/vaga-detalhe.png | /rh/recrutamento >primeiro -->
![Detalhe da vaga com pipeline](img/07-recursos-humanos/vaga-detalhe.png)

1. Em **/rh/recrutamento**, **Nova Vaga**: **Informações Básicas** (Título, Descrição, Localização), **Condições de Trabalho** (Regime, Tipo de Contrato, Número de Posições) e **Faixa Salarial** opcional (Salário Mínimo e Salário Máximo, MZN) › **Criar Vaga**. Fica em **Rascunho**.
2. **Alterar Estado** › **Abrir Vaga**; mais tarde **Iniciar Triagem**, **Fechar Vaga** ou **Cancelar Vaga**.
3. Com a vaga Aberta ou Em Triagem, separador **Adicionar Candidato**: **Dados do Candidato** (Nome Completo, Email, Telefone, BI e NUIT opcionais, Observações) e **Candidatura** (Fonte / Origem, Pretensão Salarial) › **Registar Candidatura**.
4. O separador **Pipeline** mostra os candidatos por etapa; clique num para abrir a candidatura e use **Mover Etapa** (**Mover para Triagem**, **Mover para Entrevista**, **Mover para Proposta**, ou **Rejeitar Candidato** / **Registar Desistência**).
5. Separador **Entrevistas** › **Registar Nova Entrevista**: Tipo, Data e Hora, Entrevistadores, Avaliação (0-10), Recomendação e Parecer / Notas › **Registar Entrevista**.

### Como admitir um candidato como colaborador

1. Mova a candidatura até **Proposta**. Aparece a caixa «Esta candidatura está em estado … Pode convertê-la numa admissão de Colaborador.» (também em **Contratado**, enquanto a candidatura não tiver colaborador) › **Admitir como Colaborador**.
2. Complete **Identificação** (Nome Completo, Código de Colaborador, BI, NUIT, Data de Nascimento, Género, Estado Civil), **Naturalidade e Nacionalidade**, **Contactos**, **Contacto de Emergência** e **Contrato e Remuneração** (Data de Admissão, Tipo de Contrato, Regime, Salário Base, Subsídio Alimentação e Subsídio Transporte).
3. **Confirmar Admissão**.

**Resultado:** «Colaborador criado com sucesso!» e abre-se a ficha, em **Período Experimental**. A candidatura passa a **Contratado** e a vaga conta mais uma posição preenchida; com todas preenchidas, a vaga fecha sozinha.

> **Importante:** **Mover Etapa › Marcar como Contratado** muda a etapa mas **não** cria o colaborador. A candidatura continua a mostrar **Admitir como Colaborador**: use-o para criar a ficha.

### Como eliminar os dados de um candidato

**Antes de começar:** só o Administrador. Não se desfaz.

1. Abra a candidatura › **Eliminar dados do candidato** › **Eliminar dados**.

**Resultado:** «Dados do candidato eliminados.» O nome, os contactos, o BI, o NUIT, o CV, as observações, as entrevistas e as notas desaparecem em todas as vagas a que a pessoa se candidatou. As candidaturas em curso passam a **Desistiu** e continuam a contar na vaga, sem identificação. Se a pessoa foi admitida, a ficha de colaborador não muda. O mesmo email pode voltar a candidatar-se, como pessoa nova. Se o aviso disser que o ficheiro do CV não foi apagado, ele está fora da aplicação ou pertence a outro registo: trate dele à parte.

### Como criar e atribuir um benefício
<!-- captura: 07-recursos-humanos/beneficios.png | /rh/beneficios -->
![Catálogo de benefícios](img/07-recursos-humanos/beneficios.png)

1. Em **/rh/beneficios**, **Novo Benefício**: Nome, Tipo, Periodicidade (Mensal, Trimestral, Anual, Pontual), Fornecedor / Seguradora, Custo Total (MZN), parte da Empresa (MZN), Desconto Colaborador (MZN), **Tributável (IRPS)** e Descrição › **Guardar**.
2. Na ficha do benefício, **Atribuir** (o **Benefício** vem escolhido; em /rh/beneficios/atribuir, escolha-o). **Colaborador** (parte do código ou do nome), **Data de Início**, **Data de Fim (opcional)** e, se quiser, **Comparticipação Empresa (MZN)** e **Desconto Colaborador (MZN)** próprios (em branco, os do benefício) › **Atribuir Benefício**.

**Resultado:** «Benefício atribuído com sucesso»; a atribuição aparece em **Colaboradores Atribuídos**. **Editar** na ficha › **Guardar** altera o benefício («Benefício actualizado com sucesso»); as atribuições já feitas mantêm os seus valores.

**Efeitos na folha:** as atribuições activas de benefícios **Mensais** entram em cada folha dos meses entre a Data de Início e a Data de Fim:
- a **Comparticipação Empresa** de um benefício **Tributável (IRPS)** soma-se aos proventos («Benefício: ‹nome›») e conta para o INSS e o IRPS;
- a de um benefício **não tributável** não entra no recibo (é um custo pago a terceiros, como a seguradora);
- o **Desconto Colaborador** entra sempre nos descontos.

Benefícios Trimestrais, Anuais ou Pontuais não entram na folha. Uma folha já processada não muda: atribuições posteriores só contam se for processada (ou recalculada) de novo.

### Como suspender, reactivar ou terminar a atribuição de um benefício

**Antes de começar:** permissão para atribuir benefícios (Administrador e Gestor).

Na ficha do benefício, **Colaboradores Atribuídos** mostra as atribuições **Activas** e **Suspensas**. Na linha, confirme na janela (ou **Cancelar** para desistir):
- **Suspender** (Activa; «Suspender esta atribuição?») → «Atribuição suspensa.»
- **Reactivar** (Suspensa; «Reactivar esta atribuição?») → «Atribuição reactivada.» Volta a entrar no próximo processamento.
- **Terminar** (Activa ou Suspensa; «Terminar esta atribuição?») → «Atribuição terminada.» Fica com Data de Fim de hoje (ou a Data de Início, se ainda não começou) e sai da lista. É definitivo: para voltar a dar o benefício, faça uma atribuição nova.

Suspensa ou terminada, deixa de entrar nas folhas processadas (ou recalculadas) a partir daí.

## Estados

| Documento | Estado | Significado | Pode passar a | Quem |
|---|---|---|---|---|
| Colaborador | Período Experimental | Admitido pelo recrutamento, em experiência | Activo, Inactivo | Administrador, Gestor |
| | Activo | A trabalhar; entra na folha | Inactivo, Férias, Afastado | Administrador, Gestor |
| | Férias | De férias | Activo | Administrador, Gestor |
| | Afastado | Afastado temporariamente | Activo, Inactivo | Administrador, Gestor |
| | Inactivo | Saiu da empresa; já não se edita | — (só arquivar) | Administrador |
| Pedido de férias | Pendente | Submetido; dias reservados | Aprovada, Rejeitada (com motivo) · Cancelada | Administrador, Gestor · quem submeteu (Cancelada) |
| | Aprovada | Dias descontados ao saldo; não se desfaz no ecrã | — | — |
| | Rejeitada / Cancelada | Recusado com motivo / anulado por quem pediu; dias libertados | — | — |
| Ausência | Pendente | Registada | Aprovada, Rejeitada (com motivo) | Administrador, Gestor |
| | Aprovada | Confirmada; falta não justificada ou licença sem vencimento desconta no salário | — | — |
| | Rejeitada | Recusada, com motivo | — | — |
| Avaliação / Formação | Pendente (avaliação) / Planeada (formação) | Criada | Em Andamento, Cancelada | Administrador, Gestor |
| | Em Andamento | A decorrer | Concluída, Cancelada | Administrador, Gestor |
| | Concluída | Terminada; na avaliação, a Nota Final fica calculada | — | — |
| | Cancelada | Anulada | — | — |
| Folha mensal e payroll | Pendente | Calculada, em revisão; pode ser reprocessada | Processado, Cancelado | Administrador, Gestor, Financeiro |
| | Processado | Lançada na contabilidade; valores fixos | Pago, Cancelado (com estorno) | Administrador, Gestor, Financeiro |
| | Pago | Pagamento lançado | — | — |
| | Cancelado | Anulada; o mês pode ser processado de novo | — | — |
| Atribuição de benefício | Activo | Em vigor; entra na folha entre a Data de Início e a Data de Fim (benefícios mensais) | Suspenso, Terminado | Administrador, Gestor |
| | Suspenso | Interrompida; não entra na folha | Activo, Terminado | Administrador, Gestor |
| | Terminado | Encerrada, com Data de Fim; sai da ficha do benefício | — | — |
| Vaga | Rascunho | Criada, sem candidaturas | Aberta, Cancelada | Administrador, Gestor |
| | Aberta | Aceita candidaturas | Em Triagem, Fechada, Cancelada | Administrador, Gestor |
| | Em Triagem | Aceita candidaturas, em selecção | Aberta, Fechada, Cancelada | Administrador, Gestor |
| | Fechada | Terminada (também fecha sozinha com todas as posições preenchidas) | — | — |
| | Cancelada | Anulada | — | — |
| Candidatura | Recebida | Registada | Triagem, Rejeitado, Desistiu | Administrador, Gestor |
| | Triagem | Em análise | Entrevista, Rejeitado, Desistiu | Administrador, Gestor |
| | Entrevista | Em entrevistas | Proposta, Rejeitado, Desistiu | Administrador, Gestor |
| | Proposta | Proposta feita; pode ser admitido | Contratado, Rejeitado, Desistiu | Administrador, Gestor |
| | Contratado | Fim do processo; se marcado sem admissão, ainda pode ser admitido | — | — |
| | Rejeitado / Desistiu | Fim do processo | — | — |

### Quem pode fazer o quê

| Acção | Administrador | Gestor | Financeiro | Operador | Leitura |
|---|---|---|---|---|---|
| Consultar colaboradores (e descarregar os documentos deles), assiduidade, recrutamento, benefícios | ✔ | ✔ | ✔ | ✔ | ✔ |
| Criar e editar colaboradores, carregar documentos | ✔ | ✔ | | | |
| Arquivar colaborador | ✔ | | | | |
| Registar assiduidade e ausências, pedir férias | ✔ | ✔ | | ✔ | |
| Aprovar ou rejeitar ausências e pedidos de férias | ✔ | ✔ | | | |
| Iniciar períodos aquisitivos de férias | ✔ | ✔ | | | |
| Avaliações e formações | ✔ | ✔ | | | |
| Processar, pagar e cancelar folhas de salários | ✔ | ✔ | ✔ | | |
| Gerir tabelas INSS/IRPS | ✔ | ✔ | ✔ | | |
| Ver recibos e mapas INSS/IRPS | ✔ | ✔ | ✔ | ✔ | ✔ |
| Vagas, candidaturas, entrevistas, admissões | ✔ | ✔ | | | |
| Criar, editar e atribuir benefícios; suspender, reactivar e terminar atribuições | ✔ | ✔ | | | |

Para pagar uma folha é preciso também a permissão do meio: operar o caixa (numerário) ou movimentar contas bancárias (as outras formas). Administrador, Gestor e Financeiro têm as duas.

## Erros frequentes

| Mensagem mostrada | Porquê | O que fazer |
|---|---|---|
| Não existe tabela INSS vigente para o período / Não existem escalões IRPS vigentes para o período | Não há taxas de INSS ou escalões de IRPS para o mês escolhido | Carregue a vigência em **Payroll › Tabelas INSS/IRPS** (ver [Como carregar uma nova vigência](#como-carregar-uma-nova-vigência-das-tabelas-inss-e-irps)) |
| A nova vigência tem de começar no mês corrente ou num mês futuro | Vigência com início num mês passado | Escolha o mês corrente ou um futuro |
| Já há folhas processadas a partir desse mês: a vigência que usaram não pode ser alterada | Há folhas Processadas ou Pagas no mês de início ou depois | Escolha um mês posterior, ou cancele primeiro a folha Processada |
| A nova vigência tem de começar depois da vigência actual | Início igual ou anterior ao da vigência em vigor | Escolha um mês posterior |
| A folha MM/AAAA é de um mês futuro: só se processa a partir do próprio mês de referência | Escolheu um mês que ainda não começou | Processe a folha a partir do próprio mês |
| A folha MM/AAAA já foi processada; cancele-a para reprocessar | A folha está Processada ou Paga | Se Processada, cancele-a primeiro; uma folha Paga já não se altera |
| A folha MM/AAAA está a ser processada noutra sessão | Outra pessoa está a processar o mesmo mês | Aguarde e actualize a página |
| Não existem colaboradores activos para processar | Nenhum colaborador Activo | Active os colaboradores (os em Período Experimental não entram) |
| A folha não tem payrolls pendentes para processar | A folha não tem salários por confirmar | Processe de novo o mês em **Processar Folha do Mês** |
| As comissões mudaram desde que a folha foi calculada (aprovação, pagamento, anulação ou devolução). … | Entre calcular a folha e **Processar na contabilidade**, uma comissão foi aprovada, paga, cancelada ou acertada | A mensagem indica os códigos dos colaboradores. Em **Payrolls individuais**, abra o recibo de cada um, clique **Recalcular**, confirme os valores e processe na contabilidade. Voltar a processar a folha do mês não recalcula quem entretanto ficou inactivo |
| N payroll(s) com salário líquido negativo — corrija os descontos antes de processar | Descontos maiores do que os proventos | Reveja as faltas e os salários base e processe de novo |
| Os descontos excedem os proventos (líquido …) — ajuste os descontos | Ao recalcular ou ajustar, o líquido ficaria negativo | Reveja os ajustes e as faltas |
| O período AAAA-MM está fechado e não aceita lançamentos. Para lançar nele, reabra-o em Contabilidade › Exercícios (período AAAA-MM → Reabrir), indicando o motivo. | Está fechado o período do lançamento: o último dia do mês da folha (ao processar ou cancelar) ou a data do pagamento (ao pagar) | Peça à contabilidade que o reabra (ver [Contabilidade](05-contabilidade.md)) ou, no pagamento, escolha outra data |
| A data do pagamento não pode ser anterior à data de processamento da folha. / A data do pagamento não pode ser futura. | Data do pagamento fora do intervalo entre o processamento e hoje | Corrija a data; registe o pagamento no dia em que é feito |
| Para pagar em numerário é necessário ter uma sessão de caixa aberta. Abra o caixa em Caixa › Abertura antes de pagar em numerário. | Numerário sem o seu caixa aberto | Abra o caixa ou escolha outra forma |
| Não tem permissão para operar o caixa: o pagamento da folha em numerário não é possível. | O seu perfil não opera o caixa | Escolha outra forma ou peça a quem opera o caixa |
| Não tem permissão para movimentar contas bancárias: o pagamento da folha por esta forma não é possível. | O seu perfil não movimenta contas bancárias | Peça a quem tem a permissão (Administrador, Gestor ou Financeiro) |
| A conta bancária é obrigatória para esta forma de pagamento. | Fora do numerário, sem conta | Escolha a **Conta bancária** |
| A conta bancária indicada está inactiva e não pode ser utilizada. | Conta desactivada | Escolha outra conta |
| A conta bancária não tem conta contabilística associada. | Conta bancária fora do plano de contas | Peça à contabilidade que a associe |
| Transição de 'X' para 'Y' não é permitida | Acção inválida para o estado actual (ex.: pagar uma folha Pendente) | Siga a ordem de [Estados](#estados) |
| Saldo disponível (N dias) insuficiente para M dias solicitados | O pedido excede o saldo do período, já descontados os pendentes | Reduza os dias ou escolha outro período aquisitivo |
| O fim do período não pode ser anterior ao início | Datas trocadas no período aquisitivo | Corrija as datas |
| Motivo de rejeição é obrigatório | Rejeição de ausência ou férias sem motivo | Escreva o motivo |
| O pedido de férias já não está pendente | Outra pessoa já decidiu ou cancelou | Actualize a página |
| Só quem submeteu o pedido de férias o pode cancelar | Pedido de outra pessoa | Peça a quem o submeteu, ou ao gestor que o rejeite |
| O seu utilizador não tem um colaborador associado nesta empresa (o email tem de coincidir). Peça aos Recursos Humanos que o registe como colaborador para poder avaliar. | Não existe colaborador com o email do seu utilizador | Peça o registo ao RH, com o mesmo email |
| O colaborador não pode avaliar-se a si próprio | Escolheu-se como Colaborador Avaliado | Escolha outro colaborador |
| Adicione pelo menos um critério de avaliação. | Avaliação sem critérios | **Adicionar Critério** |
| Já existe um registo de assiduidade para este colaborador nesta data | Um registo por colaborador e por dia | Consulte o registo existente |
| Hora de saída deve ser posterior à entrada | Saída anterior ou igual à Entrada | Corrija as horas |
| Formação não aceita inscrições / Não há vagas disponíveis nesta formação | Formação Concluída ou Cancelada / vagas esgotadas | Aumente as vagas ou crie outra formação |
| A vaga '…' não está a aceitar candidaturas (status: …) | A vaga não está Aberta nem Em Triagem | **Alterar Estado** › **Abrir Vaga** |
| Este candidato já se candidatou a esta vaga / Já existe um candidato com o email '…' | Candidatura repetida / email de outro candidato | Abra a candidatura existente no Pipeline / use outro email |
| Esta candidatura já foi convertida em colaborador | A candidatura já tem colaborador | Consulte-o em Colaboradores |
| Já existe um colaborador com este NUIT. (ou BI, email, código) / Já existe um colaborador com o NUIT / BI / email / código '…' | Ao criar, editar ou admitir, o valor pertence a outro colaborador, mesmo arquivado | Verifique se já existe; corrija o campo |
| O colaborador já possui este benefício activo ou suspenso no período indicado | Atribuição repetida | Mude as datas ou mantenha a existente |
| Só é possível suspender atribuições activas / Só é possível reactivar atribuições suspensas / Esta atribuição já está terminada | Outra pessoa já mudou a atribuição | Actualize a página |
| O colaborador não pertence a um departamento elegível para este benefício | Benefício limitado a certos departamentos ou cargos | Escolha outro benefício |
| Ficheiro demasiado grande (máx. 10 MB). / Tipo de ficheiro não permitido. | Ficheiro acima de 10 MB ou não PDF, imagem ou Office | Reduza-o ou converta para PDF |
| NUIT deve ter exactamente 9 dígitos numéricos / NISS deve ter exactamente 11 dígitos | NUIT ou NISS mal escrito | Corrija (o NISS pode ficar vazio) |
| Sem permissão para esta operação | O perfil não tem a permissão | Peça a um administrador |
| A sua subscrição terminou e a conta está em modo de leitura… | A conta da empresa está em modo de leitura | Subscreva um plano para voltar a gravar |

## Perguntas frequentes

**Onde altero as taxas de INSS ou os escalões de IRPS?** Não se alteram: regista-se uma nova vigência — ver [Como carregar uma nova vigência](#como-carregar-uma-nova-vigência-das-tabelas-inss-e-irps).

**Enganei-me num salário e a folha já está Processada. E agora?** Cancele a folha (o lançamento é estornado), corrija o salário na ficha e processe o mês de novo — ver [Como cancelar uma folha](#como-cancelar-uma-folha).

**Porque é que as comissões de um vendedor não entram no salário?** Só entram as criadas no mês e aprovadas antes de a folha ser processada, e se o email do colaborador for igual ao do utilizador vendedor.
