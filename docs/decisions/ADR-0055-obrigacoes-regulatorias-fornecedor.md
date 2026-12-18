# ADR-0055 — Obrigações regulatórias da GestPro como fornecedor: licenciamento e cibersegurança

- **Estado**: Proposto — **requer confirmação jurídica antes de aceite** (articulado no Boletim da
  República, ver §1)
- **Data**: 2026-12-18
- **Contexto**: issue #56; investigação do #49 em
  [`docs/research/mocambique-quadro-legal.md`](../research/mocambique-quadro-legal.md)
- **Cruza**: [ADR-0052](./ADR-0052-modelo-comercial-quatro-planos-precos-na-plataforma.md) (modelo
  comercial — onde a taxa entra), [ADR-0021](./ADR-0021-fiscalidade-subscricao-saas.md) (fiscalidade da
  subscrição, também à espera de parecer), [ADR-0019](./ADR-0019-telemetria-slo.md) e
  [ADR-0050](./ADR-0050-producao-no-railway.md) (detecção e alertas), [ADR-0011](./ADR-0011-fronteira-autorizacao.md)
  (eventos do Keycloak), [ADR-0015](./ADR-0015-auditoria-documentos-financeiros.md) (trilho de auditoria)
- **Relacionados**: #55 (parecer jurídico), #47 (fronteira com o Tenant — **fora** do âmbito deste ADR)

## Contexto

O #49 destapou duas obrigações que recaem sobre a **GestPro como fornecedor**, não sobre a fronteira
com os Tenants:

1. **Registo e licenciamento** — Decreto n.º 59/2023, de 27 de Outubro, alterado pelo
   Decreto n.º 44/2025: provedores intermediários de serviços electrónicos e operadores de plataformas digitais que
   sirvam destinatários em Moçambique, **independentemente do lugar de estabelecimento**. Licença de 5
   anos, registo como pré-requisito, **taxa anual de 1 % da receita operacional bruta**, isenção para
   startups com capital social até 50.000 MT **e** facturação anual até 2.500.000 MT. Sanções:
   advertência, multa, suspensão, cancelamento do registo.
2. **Cibersegurança** — Lei n.º 13/2026 (Segurança Cibernética), em vigor desde **29 de Setembro de
   2026**, com a Lei n.º 14/2026 (Crimes Cibernéticos) na mesma data. Âmbito inclui provedores de
   serviços digitais e operadores de plataformas digitais: CSIRT institucional registado junto da
   Autoridade Reguladora, política de segurança da informação, auditoria interna e **notificação de
   incidentes** (coima de 80 a 100 salários mínimos pela falta de notificação). Regulamentação devida em
   180 dias.

**Fonte e grau de certeza.** Do Decreto 59/2023 leu-se o **anteprojecto**; o âmbito, a licença, a taxa e
a isenção vêm de uma FAQ oficial do INTIC de Janeiro de 2026. **Nada está conferido contra o Boletim da
República.** A Lei n.º 8/2020, que aparece citada em análises de terceiros, ratifica uma prorrogação do
estado de emergência da COVID-19 e não tem relação com este tema — não se cita.

À data deste ADR a Lei 13/2026 **já está em vigor** há quase três meses. O que aqui se decide é o que se
pode fazer sem o parecer; o resto fica marcado [HUMANO].

## Decisão

### 1. Fonte — confirmar no Boletim da República [HUMANO]

Nenhuma das decisões abaixo passa a `Aceite` sem alguém ter lido, no Boletim da República, o articulado
**promulgado** do Decreto 59/2023, do Decreto 44/2025 e da Lei 13/2026 (e, se já publicada, a sua
regulamentação). Quem o fizer regista neste ADR a série/número do BR e qualquer divergência com o que
está no §Contexto. Pertence ao mesmo pedido de parecer do #55.

### 2. Abrangência — a GestPro presume-se abrangida pelos dois regimes

A definição de «provedor intermediário» da Lei n.º 3/2017 abrange expressamente **provedores de
aplicativos e de hospedagem**; um ERP SaaS que aloja dados de empresas moçambicanas cabe nas duas
palavras, e o regime aplica-se esteja a GestPro estabelecida onde estiver. A Lei 13/2026 nomeia
«provedores de serviços digitais». **Decisão:** trata-se a GestPro como **abrangida** pelos dois
regimes até um parecer dizer o contrário. É a opção recomendada porque o erro inverso — achar-se fora e
não estar — custa sanções que vão até ao cancelamento, e o erro directo custa só um registo.

### 3. Registo e isenção de startup

- O **registo** faz-se em qualquer caso: a isenção, tal como a FAQ a descreve, é da **taxa**, não do
  registo. [HUMANO] — submeter o pedido ao INTIC (ou à entidade que o articulado designar).
- **Isenção:** aplica-se enquanto se verificarem **as duas** condições — capital social ≤ 50.000 MT e
  facturação anual ≤ 2.500.000 MT. A facturação está hoje abaixo do limiar (a cobrança está bloqueada
  pelo ADR-0021); o **capital social** é um facto da sociedade que o repositório não conhece. [HUMANO]
  — confirmar o capital social e escrevê-lo aqui. Se for superior a 50.000 MT, a isenção não se aplica
  desde o primeiro metical facturado.
- **Vigiar o limiar.** A subscrição é cobrada em USD (ADR-0009); 2.500.000 MT são da ordem de
  USD 39.000/ano ao câmbio de 2026 (~64 MT/USD). O limiar avalia-se sobre a receita dos 12 meses
  anteriores, convertida ao câmbio do Banco de Moçambique — o critério exacto de conversão é do
  articulado [HUMANO]. Hoje não há relatório de receita da plataforma no ERP (a fonte é o Stripe);
  quem fizer o fecho anual verifica-o à mão até haver um.

### 4. A taxa no modelo comercial

- **1 % da receita operacional bruta** é um **custo da GestPro**, não um imposto sobre a transacção:
  **não** se repercute como linha à parte na factura do cliente nem como sobretaxa no checkout. Entra
  na margem — quem fixa os preços no `/plataforma` (ADR-0052) conta com ele.
- Enquanto a isenção do §3 se aplicar, o custo é zero; a margem deve ser calculada como se não fosse,
  para o salto no limiar não obrigar a mexer em preços de clientes já activos (o ADR-0052 só aplica preço
  novo a checkouts novos).
- A base é a receita **bruta** — antes de comissões do Stripe e de qualquer retenção na fonte do
  ADR-0021.

### 5. Lei 13/2026 — o que exige e o que o GestPro já tem

| Exigência | O que existe hoje | O que falta | Quem |
|---|---|---|---|
| **CSIRT institucional** registado junto da Autoridade Reguladora | Nada formal. Há canal de serviço para alertas (`deploy-railway.md` §Alertas, ADR-0019 §4) | Designar a equipa/pessoa que é o CSIRT e registá-la | [HUMANO] |
| **Política de segurança da informação** | Controlos dispersos em ADRs e código: isolamento multi-tenant (`tenant-extension`), RBAC e módulos (ADR-0011, ADR-0051), CSP/HSTS/headers e CORS por allowlist (spec 17, ADR-0053), rate-limit (ADR-0014), anti-abuso (ADR-0016), trilho de auditoria imutável (ADR-0015), Object Lock e cópias (ADR-0017, ADR-0020, ADR-0050), registo de tratamentos (`docs/compliance/registo-de-tratamentos.md`) | Um documento único de política, aprovado pela gerência, que remeta para estes controlos | [HUMANO] aprova; redacção pode ser de agente (follow-up) |
| **Auditoria interna** | Gates de CI (`pnpm gates`), revisões técnicas (`docs/review/`) | Auditoria interna de segurança com periodicidade e responsável — o regulamento dirá o formato | [HUMANO] |
| **Notificação de incidentes** | Detecção: alertas e monitor externo (`deploy-railway.md` §Alertas), logs estruturados com `requestId`, `AuditLog`, `AuditoriaPlataforma`, eventos do Keycloak (ADR-0011) | Procedimento — **criado com este ADR**: [`docs/runbooks/notificacao-incidente-seguranca.md`](../runbooks/notificacao-incidente-seguranca.md). Falta nomear quem o executa e confirmar destinatário e prazo legais | [HUMANO] nomeia |

### 6. Notificação de incidentes — o procedimento até haver regulamentação

O runbook [`notificacao-incidente-seguranca.md`](../runbooks/notificacao-incidente-seguranca.md) fixa
classificação, prazos internos, destinatários e registo. Os prazos são **prudenciais** e escolhidos por
nós — a Lei remete os detalhes para regulamentação que não se leu: notificação inicial à Autoridade
Reguladora **até 24 h** depois de um incidente significativo ser confirmado, e aos Tenants afectados
**até 72 h**. Quando a regulamentação fixar outro prazo, vale o dela e o runbook muda no mesmo PR que
actualizar este §.

## Alternativas consideradas

| Alternativa | Porque não |
|---|---|
| Esperar pelo parecer (#55) antes de escrever o que quer que seja | A Lei 13/2026 já está em vigor; um incidente amanhã não espera pelo parecer, e a coima é pela **falta de notificação** |
| Presumir que a GestPro está fora (estabelecida fora, ou «não é intermediário») | O regime declara-se aplicável independentemente do estabelecimento e a definição nomeia aplicativos e hospedagem; o custo do erro é assimétrico (§2) |
| Repercutir a taxa ao cliente como linha da factura | A base é a receita da GestPro, não a transacção; uma linha à parte é uma promessa de cálculo que a factura da subscrição (ADR-0021, ainda por decidir) teria de honrar |

## Consequências

- O modelo comercial ganha uma linha de custo explícita (adenda no ADR-0052).
- Existe procedimento de notificação; até alguém ser nomeado, o responsável por omissão é a gerência.
- Este ADR **não** passa a `Aceite` por acto de engenharia: os quatro [HUMANO] (BR, capital social,
  registo, nomeação/CSIRT) são pré-condição.
- Fica de fora o Tenant: o que a GestPro faz **pelo** cliente (#47) não é tratado aqui.
