# Registo de Decisões de Arquitectura (ADRs)

Índice dos ADRs do GestPro. Cada ADR documenta uma decisão significativa (contexto,
alternativas consideradas, decisão e consequências). ADRs são **imutáveis** depois de aceites —
uma decisão que muda é registada num **novo** ADR que *substitui* o anterior (nunca se reescreve
o histórico).

## Convenção

- **Ficheiro**: `ADR-<NNNN>-<slug>.md` (quatro dígitos, zero-padded). Os ADRs 0001–0004 usam o
  prefixo curto `<NNNN>-<slug>.md` por razões históricas; do 0006 em diante a convenção é
  `ADR-<NNNN>-<slug>.md`.
- **Numeração**: sequencial e **única**. O próximo número livre é **0059**.
- **Estado**: `Proposto` → `Aceite` → (`Substituído por ADR-XXXX` | `Descontinuado`).
- **Citação**: use sempre o identificador canónico da coluna «ADR» deste índice. Para os três
  documentos que colidem no número 0005, o identificador canónico é `ADR-0005-a`, `-b` ou `-c`
  (ver nota no fim).
- **Manutenção**: todo o ADR novo **actualiza este índice no mesmo pull request**. O teste
  `docs/decisions/__tests__/adr-index.test.ts` (ADR-0023) falha o merge se isso não acontecer.

## Índice

### Waves 0–7 — construção do sistema

| ADR | Título | Estado | Spec/Contexto |
|---|---|---|---|
| [0001](./0001-stack-e-scaffolding.md) | Stack e scaffolding | Aceite¹ | 01 — Backend foundation |
| [0002](./0002-wave0-enxuta-vs-spec01.md) | Wave 0 enxuta vs. spec 01 | Aceite¹ | 01 — Backend foundation |
| [0003](./0003-gate-wave1-arbitragens.md) | Gate Wave 1 — arbitragens | Aceite | Wave 1 |
| [0004](./0004-gate-wave2-e-plano-wave3.md) | Gate Wave 2 e plano Wave 3 | Aceite | Waves 2–3 |
| [0005-a](./0005-motor-pdf.md) | Motor de documentos PDF e formato de exportação | Aceite | 12 — Relatórios/Documentos |
| [0005-b](./ADR-0005-infraestrutura-deploy.md) | Infraestrutura & Deploy — Docker + Terraform AWS | Aceite | 16 — Infraestrutura/Deploy |
| [0005-c](./ADR-0005-observabilidade.md) | Observabilidade & Operações | Aceite | 14 — Observabilidade |
| [0006](./ADR-0006-monorepo-site.md) | Monorepo (pnpm + Turborepo) para ERP + site | Proposto | 18 — Website de Marketing |
| [0007](./ADR-0007-animacao-motion.md) | Biblioteca de animação do site (Motion) | Proposto | 18 — Website de Marketing |
| [0008](./ADR-0008-analytics-privacy-first.md) | Analytics privacy-first e Web Vitals | Proposto | 18 — Website de Marketing |
| [0009](./ADR-0009-moeda-faturacao-saas.md) | Moeda de faturação da subscrição SaaS (Stripe) | Proposto² | 19 — Onboarding/Provisionamento |

¹ Substituídos parcialmente pelo ADR-0010, na parte que fixou autenticação por `Credentials` com hash local.
² O risco fiscal em aberto é tratado pelo ADR-0021.

### Wave 8 — prontidão para produção

**Identidade — Keycloak**

| ADR | Título | Estado | Depende de |
|---|---|---|---|
| [0010](./ADR-0010-keycloak-fornecedor-identidade.md) | Keycloak como fornecedor de identidade | Proposto | — |
| [0011](./ADR-0011-fronteira-autorizacao.md) | Fronteira de autorização: Keycloak autentica, a BD autoriza | Aceite | 0010 |
| [0012](./ADR-0012-alojamento-keycloak.md) | Alojamento e operação do Keycloak | Proposto³ ⁴ | 0010 |
| [0013](./ADR-0013-migracao-identidade.md) | Migração da identidade e provisionamento de tenants | Proposto⁷ | 0010, 0011, 0012 |

**Bloqueadores comerciais e de segurança**

| ADR | Título | Estado | Depende de |
|---|---|---|---|
| [0014](./ADR-0014-cache-e-rate-limit-distribuido.md) | Limitação de tráfego distribuída e camada de cache | Proposto³ | 0010 (reduz âmbito) |
| [0015](./ADR-0015-auditoria-documentos-financeiros.md) | Trilho de auditoria dos documentos financeiros | Proposto | 0011 (correlação) |
| [0016](./ADR-0016-anti-abuso-registo.md) | Protecção anti-abuso do registo público | Proposto | 0014 |
| [0021](./ADR-0021-fiscalidade-subscricao-saas.md) | Fiscalidade moçambicana da subscrição SaaS | **Proposto — requer parecer externo** | 0009 |
| [0053](./ADR-0053-csp-nonce-sem-paginas-estaticas.md) | **CSP com nonce por pedido: nenhuma página HTML do ERP é estática** | Proposto | 0016, 0018, 0050 |
| [0056](./ADR-0056-retencao-dados-pessoais.md) | **Dados pessoais: ex-colaboradores, bucket próprio e purga em produção** | Proposto — prazo do §1 requer parecer | 0015, 0017, 0020, 0050 |
| [0027](./ADR-0027-modelo-comercial-planos-limites.md) | Modelo comercial: planos, limites e ciclo de vida do acesso | Proposto¹⁰ | 0009, 0011, 0017, 0021 |
| [0032](./ADR-0032-aplicacao-da-leitura.md) | **Como a Leitura é aplicada** | Proposto | 0027 (§6, §7), 0011 (§3), 0022 (§6), 0026 (§2) |
| [0028](./ADR-0028-ecra-de-entrada-templates-do-tema.md) | O ecrã de entrada: templates próprios no tema do Keycloak | Proposto⁵ | substitui 0012 §8 (tecto) |
| [0029](./ADR-0029-login-no-erp-direct-grant.md) | **O início de sessão volta ao ERP (Direct Access Grant)** | Proposto⁶ | substitui 0012 §8 e 0028 §2 |
| [0030](./ADR-0030-palavra-passe-inicial-atribuida.md) | **A palavra-passe inicial é atribuída pelo ERP** | Proposto | substitui 0029 §5; revê 0013 §5-bis |
| [0031](./ADR-0031-entrada-imediata-registo-publico.md) | **Entrada imediata: o registo público volta a ter palavra-passe** | Aceite | substitui 0013 §4 e §5; 0027, 0029, 0030 |
| [0049](./ADR-0049-catalogo-planos-administrador-plataforma.md) | **Catálogo de planos na base de dados e administrador de plataforma** | Aceite | emenda 0027 (fonte do catálogo); concretiza 0011 §5; 0009, 0029, 0032 |
| [0051](./ADR-0051-modulos-por-tenant.md) | **Módulos por tenant: direito, ligação e estado efectivo** | Aceite | emenda 0049 §2 e 0027 §1; concretiza 0011; 0009, 0014, 0024, 0032, 0033, 0034, 0041 |
| [0052](./ADR-0052-modelo-comercial-quatro-planos-precos-na-plataforma.md) | **Modelo comercial: quatro planos, plano Custom e preços na plataforma** | Aceite | reabre 0049 §4 e 0051 §7; mantém 0009 (USD); 0021, 0027 |
| [0058](./ADR-0058-fronteira-gestpro-tenant.md) | **A fronteira GestPro ↔ Tenant: o contrato, nunca o conteúdo; acesso de suporte autorizado pelo cliente** | Proposto — nível 2 do §4 requer parecer (#55) | concretiza 0011 §5 e 0049 §5; 0009, 0015, 0027, 0052 |
| [0055](./ADR-0055-obrigacoes-regulatorias-fornecedor.md) | **Obrigações regulatórias da GestPro como fornecedor: licenciamento (taxa de 1 %) e cibersegurança** | **Proposto — requer confirmação jurídica** | 0052, 0021; cruza 0019, 0050 |

**Operação e capacidade**

| ADR | Título | Estado | Depende de |
|---|---|---|---|
| [0018](./ADR-0018-desempenho-capacidade.md) | Estratégia de desempenho e capacidade | Proposto | — |
| [0019](./ADR-0019-telemetria-slo.md) | Destino da telemetria, alertas e SLOs | Proposto³ | 0005-c |
| [0020](./ADR-0020-continuidade-recuperacao.md) | Continuidade de serviço e recuperação de desastre | Proposto³ | 0005-b, 0012 |
| [0022](./ADR-0022-provisionamento-ambientes.md) | Provisionamento de infraestrutura e promoção entre ambientes | Proposto³ | 0005-b |

**Infraestrutura**

| ADR | Título | Estado | Depende de |
|---|---|---|---|
| [0026](./ADR-0026-adiamento-fornecedor-infraestrutura.md) | **Adiamento da escolha de fornecedor e ambiente local de referência** | Proposto | revê 0005-b, 0012, 0014, 0019, 0020, 0022 |
| [0050](./ADR-0050-producao-no-railway.md) | **Produção no Railway** | Aceite | substitui 0026 §4–§5; concretiza 0012, 0014, 0019, 0020, 0022; 0017 |

> O ADR-0026 é o que governa os quatro acima na parte de infraestrutura. Onde eles nomeiam serviços da
> AWS, lê-se **capacidade requerida**; a AWS passou a ser uma implementação candidata, e o ambiente de
> referência é local. O Terraform em `infra/live/` e `infra/modules/` fica **dormente**.
>
> O ADR-0050 (Aceite em 2026-11-30) escolhe o fornecedor que o 0026 §5 adiava: **Railway** (EU West, Amesterdão),
> com os documentos num bucket S3 com Object Lock. Com ele, o Terraform AWS passa de dormente a
> **arquivado** (`infra/_arquivo-aws/`), excepto o módulo de armazenamento.

**Qualidade estrutural**

| ADR | Título | Estado | Depende de |
|---|---|---|---|
| [0017](./ADR-0017-ciclo-vida-armazenamento.md) | Ciclo de vida dos objectos no armazenamento | Proposto | — |
| [0023](./ADR-0023-governacao-documentacao.md) | Governação da documentação e numeração de ADRs | Proposto | — |
| [0024](./ADR-0024-gates-arquitectura.md) | Reforço dos gates de arquitectura | Proposto | 0015, 0023 |
| [0025](./ADR-0025-separacao-dominio-pessoas-projetos.md) | Separação do domínio Pessoas & Projectos | Proposto | 0017, 0024 |

**Ciclo contabilístico e fiscal**

| ADR | Título | Estado | Depende de |
|---|---|---|---|
| [0033](./ADR-0033-exercicio-contabilistico.md) | **Exercício contabilístico: abertura, períodos e trancamento** | Proposto | 0015, 0011 (§3, D9), 0032 (§2) |
| [0034](./ADR-0034-apuramento-iva.md) | **Apuramento periódico do IVA** | Aceite⁸ | 0033, 0015; cruza 0021 |
| [0035](./ADR-0035-encerramento-exercicio.md) | **Encerramento do exercício contabilístico** | Proposto | 0033, 0034, 0017, 0005-a |

**Fluxo de caixa**

| ADR | Título | Estado | Depende de |
|---|---|---|---|
| [0036](./ADR-0036-projecao-tesouraria.md) | **Projecção de tesouraria** | Proposto | 0033, 0032; cruza 0018 |
| [0037](./ADR-0037-demonstracao-fluxos-caixa.md) | **Demonstração de fluxos de caixa (método indirecto)** | Aceite | 0033, 0036 |
| [0038](./ADR-0038-reconciliacao-bancaria-automatica.md) | **Reconciliação bancária automática** | Proposto | 0033, 0015, 0011; cruza 0018, 0036 |
| [0039](./ADR-0039-nota-debito-contabilidade.md) | **Nota de débito em contabilidade e finanças** | Proposto | 0033, 0034, 0015; cruza 0036 |
| [0040](./ADR-0040-balancete-verificacao-phc.md) | **Balancete de verificação no modelo PHC: período, acumulado e abertura implícita** | Proposto | 0033, 0018; cruza 0035, 0037 |
| [0041](./ADR-0041-pos-documento-fiscal-contabilidade.md) | **Venda POS emite documento fiscal e lança na contabilidade** | Aceite | 0033, 0034; cruza 0037, 0039 |
| [0042](./ADR-0042-custo-das-vendas-inventario.md) | **Custo das vendas: inventário periódico primeiro, permanente depois** | Proposto | 0033, 0041; cruza 0034, 0035, 0037 |
| [0054](./ADR-0054-integridade-documentos-fiscais.md) | **Integridade dos documentos fiscais: cadeia de hash em FT, FR, NC e ND, trigger e verificador** | Aceite (§5 espera parecer legal) | 0041, 0039, 0015; cruza 0050 |
| [0057](./ADR-0057-pos-integracao-contabilistica-diferida.md) | **Venda POS: integração contabilística diferida, por sessão POS** | Aceite | 0041, 0033, 0034; cruza 0054, 0035, 0037 |

> O 0036 olha para a frente (o que está prestes a mover-se) e o 0037 para trás (o que se moveu, e
> porquê). Partilham `prisma/schema/financas.prisma` e a FK `CompromissoTesouraria.rubricaId`, por
> isso os dois épicos da spec 22 não correm em paralelo.

**Contabilidade orçamental e financiamentos** (spec 24)

| ADR | Título | Estado | Depende de |
|---|---|---|---|
| [0043](./ADR-0043-dominio-orcamental-financiamentos.md) | **Domínio orçamental: financiamentos e orçamento versionado** | Proposto | 0033, 0025, 0015 |
| [0044](./ADR-0044-imputacao-analitica-multipla.md) | **Imputação analítica múltipla das partidas** | Proposto | 0043, 0033 |
| [0045](./ADR-0045-ciclo-despesa-controlo-disponibilidade.md) | **Ciclo da despesa e controlo de disponibilidade orçamental** | Proposto | 0043, 0044; cruza 0036, 0018 |
| [0046](./ADR-0046-fundos-cambio-fifo-tranche.md) | **Fundos recebidos, câmbio FIFO por tranche e tesouraria por financiamento** | Proposto | 0043, 0044, 0033; cruza 0036, 0038 |
| [0047](./ADR-0047-reconhecimento-financiamentos.md) | **Reconhecimento contabilístico dos financiamentos** | Proposto⁹ | 0045, 0046, 0033; cruza 0035, 0037 |
| [0048](./ADR-0048-prestacao-contas-evidencia.md) | **Prestação de contas ao financiador, elegibilidade e evidência documental** | Proposto | 0045, 0046, 0015, 0017, 0005-a |

> A execução orçamental não é um registo paralelo: o 0044 põe a imputação no lançamento e o 0045 faz
> o razão escrever a execução na mesma transacção (invariante `C1`). Cabimento e compromisso são as
> únicas fases fora do razão.

⁹ As contas de omissão e o normativo aplicável às entidades sem fins lucrativos esperam confirmação
contra o `plano-contas-pgc.json` e parecer externo.

> Os três formam uma cadeia e lêem-se por esta ordem: o 0033 cria o exercício e o período e tranca a
> escrita; o 0034 apura o IVA dentro de um período trancado e é pré-condição do fecho mensal; o 0035
> encerra o ano sobre os doze períodos fechados. O 0033 documenta ainda **três achados verificados**
> — estorno que inverte o balancete, rascunhos contados nos mapas, e prefixos com ponto na DRE contra
> códigos sem ponto — que são defeitos sem decisão a tomar, e pré-requisitos dos outros dois.

⁸ A parte legal do ADR-0034 (Lei n.º 10/2025, que altera o Código do IVA com efeitos a 1 de Janeiro
de 2026) apoia-se em análises de consultoras e **não no articulado do Boletim da República**, que
continua por ler — é a mesma lacuna que o [`docs/research/mocambique-quadro-legal.md`](../research/mocambique-quadro-legal.md)
já registava. A forma contabilística do apuramento decide-se ali; os prazos e os modelos
declarativos são parametrização e confirmam-se antes de `Aceite`.

³ Revisto na parte de infraestrutura pelo [ADR-0026](./ADR-0026-adiamento-fornecedor-infraestrutura.md).

⁴ O §8 foi substituído **duas vezes, em partes diferentes**: o tecto de personalização do tema pelo [ADR-0028](./ADR-0028-ecra-de-entrada-templates-do-tema.md), e a rejeição do *Direct Access Grant* pelo [ADR-0029](./ADR-0029-login-no-erp-direct-grant.md). Do §8 original já não vigora nada.

⁵ O §2 — que reconfirmava a rejeição do *Direct Access Grant* — foi substituído pelo [ADR-0029](./ADR-0029-login-no-erp-direct-grant.md). O resto do ADR-0028 mantém-se, mas encolhido pelo [ADR-0030](./ADR-0030-palavra-passe-inicial-atribuida.md): o tema já não serve o primeiro acesso, só a recuperação por auto-serviço.

⁶ O §5 — que deixava o primeiro acesso e a reposição no ecrã do Keycloak — foi substituído pelo [ADR-0030](./ADR-0030-palavra-passe-inicial-atribuida.md). O resto do ADR-0029 mantém-se.

⁷ O §4 (verificação de e-mail delegada ao Keycloak) e o §5 (registo público sem palavra-passe, entrada pelo e-mail de acções) foram substituídos pelo [ADR-0031](./ADR-0031-entrada-imediata-registo-publico.md). O §2 — Keycloak como fonte de verdade da identidade — mantém-se e é pressuposto do 0031.

¹⁰ Emenda o [ADR-0027](./ADR-0027-modelo-comercial-planos-limites.md) só na fonte do catálogo: a constante `src/lib/planos.ts` e o enum `PlanoAssinatura` dão lugar à tabela global `Plano`, gerida na área `/plataforma` (do §1 do 0027 cai só o número fixo de três planos — o preço continua a ser do escalão, nunca do assento; os §2–§7 mantêm-se, e o §5 é finalmente cumprido). Concretiza o [ADR-0011](./ADR-0011-fronteira-autorizacao.md) §5: o papel de realm `plataforma-admin` passa a ser lido para a sessão, sem dar acesso a dados de nenhum tenant.

## O que **não** tem ADR, e porquê

Um ADR regista uma **decisão com alternativas**. Não é um cartão de tarefa. Os itens seguintes,
identificados no documento de arquitectura, são trabalho de correcção sem decisão a tomar — vivem em
`.kiro/specs/20-prontidao-producao/tasks.md`, não aqui:

- Bug do interceptor de rota paralela que captura o segmento `novo`.
- Janelas de corrida na emissão de nota de crédito em devoluções e trocas.
- Os seis achados menores da revisão da spec 19 (campo `erro` do webhook nunca escrito, tarefa
  agendada fora do `withApi`, token de handoff em claro, login ambíguo cross-tenant — este último
  resolvido por construção pelo ADR-0010).
- Activação da CSP em modo estrito — executada no #739; o mecanismo para as páginas que não podiam
  levar nonce (todas dinâmicas) ficou no [ADR-0053](./ADR-0053-csp-nonce-sem-paginas-estaticas.md).
- Migração dos formulários do módulo transporte para o padrão da casa.
- Unificação dos schemas Zod locais da spec 11.
- Registo de documentos de colaborador (consequência do ADR-0017).
- Auditoria do volume de componentes de cliente.

## Revisão 3 — infraestrutura adiada (2026-08-21)

A escolha de fornecedor de infraestrutura foi **adiada** pelo [ADR-0026](./ADR-0026-adiamento-fornecedor-infraestrutura.md).
Os ADRs 0012, 0014, 0019, 0020 e 0022 tinham nomeado serviços concretos da AWS — o que era uma
suposição, não uma decisão: o Terraform nunca correu, e não há dados de carga nem de custo que
permitam escolher com fundamento.

Três coisas tornaram o adiamento barato:

1. **O produto já é portátil.** O acoplamento à AWS resume-se a duas dependências num único ficheiro,
   e o protocolo S3 é um padrão de facto.
2. **Quase tudo é verificável localmente** — incluindo o Keycloak, a política de POST no armazenamento
   e o limitador partilhado, este último graças a correr **duas instâncias da aplicação** na pilha.
3. **Nada estava provisionado**, pelo que não há nada a desfazer.

O que o adiamento **não** resolve está escrito sem rodeios no ADR-0026: IAM, rede real, TLS, arranque
a frio, custo e latência para Moçambique continuam por saber. O risco foi adiado, não retirado — e
chega-se-lhe com tudo o resto provado.

## Errata — revisão 2 dos ADRs da Wave 8 (2026-08-21)

Os ADRs 0010–0025 foram submetidos, antes de qualquer execução, a uma **verificação prévia por agente
contra o código real**. Foram encontradas doze incoerências. Todas se confirmaram e todas foram
corrigidas; os ADRs estavam em `Proposto`, pelo que a emenda é legítima e não reescreve história.

Fica registado porque a lição é a mesma que o ADR-0024 defende: **uma decisão escrita contra a
memória do sistema, e não contra o sistema, erra**.

| # | O que estava errado | Onde ficou corrigido |
|---|---|---|
| A | ADR-0025 dizia «depois da fase 2, antes da fase 4» e o racional dizia «fase 3»; o plano dizia fase 4 | ADR-0025 §5 — **fase 5**, sozinho |
| B | ADR-0022 mandava destruir `dev` e, nas consequências, mantê-lo permanente | ADR-0022 §1 — destruir e recriar **uma vez**, depois permanente |
| C | **Nenhuma fase criava `prod`** — e três tasks dependiam dele | ADR-0022 §1-bis + **fase 3** nova no plano |
| D | O cenário k6 de autenticação media um fluxo que só existe na fase 2 | ADR-0018 §4 — duas linhas de base |
| E | `TokenVerificacaoEmail` está em `plataforma.prisma`, não em `auth.prisma`; e o ficheiro não tinha dono declarado | ADR-0013 §4 + handoff §3 |
| F | `DocumentoColaborador` **já existe**, com a forma errada — a migração não é vazia | ADR-0017 §3 — migrar, não criar |
| G | A verificação de captcha **já existe** no ERP e suporta dois fornecedores; o `?? ""` está no site | ADR-0016 §Contexto |
| H | Os campos do `AuditLog` são `action`, `entity`, `entityId`, `createdAt` — não os nomes em português que o ADR usava | ADR-0015 §3 |
| I | O gate de auditoria só cobria `financas.prisma`; metade da lista vive noutros três schemas | ADR-0015 §2 |
| J | «`auth.prisma` encolhe de 9 para 5» e listava seis; são 6 | ADR-0013 §Consequências |
| K | Retenção de cópias no código (3 em `dev`, 7 em `prod`) contraria o ADR (7 e 35) | ADR-0020 §2 |
| L | `CLAUDE.md` ainda mandava renumerar os ADRs 0005 | ADR-0023 + task 12.5 |

Menor: a tecnologia decidida no ADR-0014 é **Valkey**; «Redis» aparece apenas como nome do protocolo.

## Nota — colisão de numeração no 0005 (conhecida, não corrigível)

O número **0005** foi atribuído três vezes, em waves paralelas, a decisões distintas:

- `0005-motor-pdf.md` (spec 12) — prefixo curto;
- `ADR-0005-infraestrutura-deploy.md` (spec 16);
- `ADR-0005-observabilidade.md` (spec 14).

Os três documentos são **válidos e aceites**; apenas o número colide. Para não quebrar ligações já
existentes, os ficheiros **não** são renumerados — a colisão fica registada aqui e são desambiguados
como `0005-a/-b/-c`, que é o identificador canónico de citação. A sequência retoma limpa em 0006 e daí
em diante é estritamente única.

O [ADR-0023](./ADR-0023-governacao-documentacao.md) formaliza esta decisão e acrescenta o teste
automático que impede a repetição — a colisão aconteceu porque a numeração dependia de as pessoas
consultarem este índice, e agora não depende.

Em 2026-12-18 três PRs em paralelo deram o 0054 a decisões distintas; o 0054 ficou com o primeiro
(#923, integridade fiscal). O **0055** foi, durante algumas horas, um segundo 0054 (PR #930, #56) e o
**0056** um terceiro (PR #931, #834); foram renumerados enquanto todos eram `Proposto` e recentes — não
é o caso do 0005. Desde então
`apps/erp/src/lib/__tests__/docs-adr-numeracao-unica.test.ts` recusa dois ficheiros com o mesmo número.
