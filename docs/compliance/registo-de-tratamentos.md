# Registo de actividades de tratamento

> Versionado no repositório: cada alteração passa por PR e fica no histórico do git, que é o que
> um registo destes precisa (mesmo raciocínio das páginas legais do site, `apps/site/content/legal/`).
> Criado pela issue #728 (CMP-10 da revisão técnica de 2026-12-06).

Modelo: art. 30 do RGPD, que a Política de Privacidade declara aplicar; a Lei n.º 3/2017 não
exige um registo com esta forma, mas o art. 65 n.º 3 responsabiliza o processador pelo que
transfere a terceiros, e este registo é onde essa cadeia fica escrita.

**Fontes que têm de concordar com este ficheiro** (alterar em conjunto):

| Fonte | O que diz |
|---|---|
| [`apps/site/content/legal/privacidade.mdx`](../../apps/site/content/legal/privacidade.mdx) | Política pública — papéis, finalidades, conservação, transferências |
| [`apps/site/content/legal/subprocessadores.mdx`](../../apps/site/content/legal/subprocessadores.mdx) | Lista pública de subprocessadores (`/subprocessadores`), ligada da Política §5 |
| [ADR-0050](../decisions/ADR-0050-producao-no-railway.md) §1, §2, §7 e D1/D4 | Onde corre produção e o que está por decidir |
| [ADR-0008](../decisions/ADR-0008-analytics-privacy-first.md) | Medição de audiência sem cookies |
| [ADR-0016](../decisions/ADR-0016-anti-abuso-registo.md) | Turnstile no registo |

Um teste do site (`apps/site/src/lib/__tests__/content.test.ts`) recusa a lista pública sem
finalidade, localização ou salvaguarda numa entrada, e a Política sem a ligação para ela. Este
ficheiro não tem teste: quem acrescentar um fornecedor no código (variável de ambiente, SDK novo)
acrescenta-o aqui e na página pública no mesmo PR.

## Identificação

- **Entidade:** GestPro, Lda. — Av. 24 de Julho, Maputo, Moçambique.
- **Contacto para protecção de dados:** ola@gestpro.co.mz.
- **Encarregado de protecção de dados:** não designado.

## A. Tratamentos em que a GestPro é responsável

| # | Tratamento | Finalidade | Base legal | Titulares | Dados | Destinatários (subprocessadores) | Conservação |
|---|---|---|---|---|---|---|---|
| A1 | Formulário de contacto do site | Responder a pedidos de informação | Diligências pré-contratuais; interesse legítimo | Visitantes, potenciais clientes | Nome, e-mail, empresa, telefone (opcional), mensagem | E-mail transaccional (a designar) | 24 meses após a última interacção |
| A2 | Criação de conta (`/registo`) | Abrir o tenant e a conta do administrador | Execução do contrato | Administrador do cliente | Nome e NUIT da empresa, província, nome, e-mail, senha (só resumo, no Keycloak) | Railway (alojamento); Cloudflare Turnstile (anti-abuso) | Vigência do contrato + prazo da Política §7 |
| A3 | Facturação da subscrição | Cobrar a subscrição | Execução do contrato; obrigação legal (fiscal) | Cliente (pessoa de contacto) | Nome, e-mail, dados de facturação; o cartão fica na Stripe | Stripe; Railway | Prazo fiscal legal |
| A4 | Medição de audiência do site | Melhorar o site com métricas agregadas | Interesse legítimo (consentimento se `NEXT_PUBLIC_ANALYTICS_CONSENTIMENTO=obrigatorio`) | Visitantes | Nenhum dado pessoal guardado (contagens agregadas) | Plausible | Sem prazo (não pessoal) |
| A5 | Operação e segurança da plataforma | Diagnóstico, auditoria, prevenção de abuso | Interesse legítimo; obrigação legal (auditoria fiscal, ADR-0015) | Utilizadores dos clientes | Registos técnicos redigidos de segredos e PII; trilho de auditoria | Railway; observabilidade (a designar, ADR-0050 D4) | Auditoria fiscal 10 anos (ADR-0015 §4); registos técnicos: por fixar com D4 |

## B. Tratamentos em que a GestPro é subcontratante (dados do ERP)

O responsável é a empresa cliente; a GestPro trata segundo as instruções documentadas do cliente
(Termos de Serviço).

| # | Categoria | Titulares | Dados | Subprocessadores | Localização |
|---|---|---|---|---|---|
| B1 | Gestão comercial (clientes, vendas, POS, facturação) | Clientes do cliente | Identificação, NUIT, contactos, histórico de compras | Railway; AWS S3 (documentos fiscais) | UE |
| B2 | Compras e fornecedores | Fornecedores do cliente | Identificação, NUIT, contactos, condições comerciais | Railway; AWS S3 (anexos) | UE |
| B3 | Recursos humanos e processamento salarial | Colaboradores do cliente | Identificação, BI, NUIT, INSS, remunerações, documentos | Railway; AWS S3 (documentos) | UE |
| B4 | Recrutamento | Candidatos | Identificação, CV, avaliação | Railway; AWS S3 (anexos) | UE |
| B5 | Utilizadores do ERP | Utilizadores do cliente | Nome, e-mail, papel, registo de acessos | Railway (Keycloak e ERP); e-mail transaccional (a designar) | UE (e-mail: a designar) |

Segurança (todas as linhas): isolamento por tenant na base de dados, cifra em trânsito, senhas só no
Keycloak, trilho de auditoria, cópias de segurança com PITR (ADR-0020), Object Lock nos documentos
(ADR-0050 §2).

## C. Subprocessadores e transferências internacionais

Espelha a página pública `/subprocessadores`.

| Subprocessador | Função | Localização dos dados | Transferência para fora da UE/Moçambique | Salvaguarda declarada | Estado |
|---|---|---|---|---|---|
| Railway Corporation | Alojamento (ERP, Postgres, Keycloak, Valkey) | UE — `europe-west4-drams3a`, Amesterdão | Empresa nos EUA (acesso do prestador) | DPA do prestador com cláusulas contratuais-tipo | Escolhido (ADR-0050 §1); DPA por aceitar [HUMANO] |
| Amazon Web Services | S3 de documentos com Object Lock e réplica | UE (região principal e réplica) | Não, salvo acesso do prestador | DPA da AWS com cláusulas contratuais-tipo | Escolhido (ADR-0050 §2); região concreta [HUMANO] |
| Stripe | Pagamentos das subscrições | EUA e UE | Sim (EUA) | DPA da Stripe com cláusulas contratuais-tipo | Escolhido (ADR-0049/0052) |
| Cloudflare | Turnstile no registo | EUA (rede global) | Sim (EUA) | DPA da Cloudflare com cláusulas contratuais-tipo | Escolhido (ADR-0016) |
| Plausible Insights | Analytics do site | UE | Não | — | Escolhido (ADR-0008); por omissão desligado |
| E-mail transaccional (SMTP) | E-mails da plataforma e do formulário de contacto | A designar | A designar | A designar | Aberto — o código só conhece SMTP genérico |
| Observabilidade (OTLP) | Registos, métricas, traces | A designar | A designar | A designar | Aberto — ADR-0050 D4 |

Antes de um fornecedor «a designar» receber dados de produção: preencher esta linha, a entrada da
página pública, e (se for fora da UE) a salvaguarda.

## D. Decisões em aberto

- **D1 do ADR-0050 — residência dos dados.** A escolha da UE é um **risco declarado, não uma
  conformidade verificada**. A Lei n.º 3/2017 não tem regime de transferência internacional nem
  obrigação de localização (`docs/research/acesso-suporte-b2b.md` §2.3), mas a Convenção de Malabo
  (art. 14 n.º 6) exige nível adequado no destino (`docs/research/mocambique-quadro-legal.md`). A
  pergunta — e a dos subprocessadores nos EUA (Stripe, Cloudflare, sede do Railway) — vai ao
  parecer do #55. Fecha com o parecer, não com este registo.
- **Conservação dos dados de conta depois da cessação.** A Política §7 promete «60 dias após a
  cessação», mas o ADR-0032 decide que nada se apaga (`LEITURA` 30 dias, depois `FECHADA`) e o
  expurgo por prazo do ADR-0015 §4 ainda não existe. As duas fontes discordam; a Política não foi
  alterada aqui (fora do âmbito do #728).
- **Encarregado de protecção de dados**: não designado; decisão humana.
