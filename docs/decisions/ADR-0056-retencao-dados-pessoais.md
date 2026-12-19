# ADR-0056 — Dados pessoais: ex-colaboradores, bucket próprio e purga em produção

- **Estado**: Proposto (as três escolhas foram tomadas pela recomendação da issue, por instrução do
  responsável; o prazo do §1 espera parecer jurídico)
- **Data**: 2026-12-18
- **Contexto**: issue #834 (decisões que a #750 deixou em aberto)
- **Cruza**: [ADR-0015](./ADR-0015-auditoria-documentos-financeiros.md) (trilho append-only, §3 redacção),
  [ADR-0017](./ADR-0017-ciclo-vida-armazenamento.md) (apagamento efectivo),
  [ADR-0020](./ADR-0020-continuidade-recuperacao.md) (Object Lock e réplica),
  [ADR-0050](./ADR-0050-producao-no-railway.md) (stack `infra/storage-prod`)

## Contexto

A #750 deu à aplicação a eliminação de candidatos e de documentos de colaborador, e o runbook
[purga-dados-pessoais](../runbooks/purga-dados-pessoais.md). Ficaram três perguntas por decidir:

1. O que acontece aos dados de um **ex-colaborador** depois do prazo legal de conservação. E, antes
   disso, o `AuditLog` de `Colaborador` guardava em claro nome, contactos, morada e data de
   nascimento — num trilho que não se pode apagar.
2. Os **documentos pessoais** partilhavam o bucket com Object Lock GOVERNANCE de 10 anos: «apagar»
   deixava a versão retida dez anos.
3. A **purga** em produção pressupunha uma role de emergência e um trilho CloudTrail com eventos de
   dados que a infra-estrutura não declarava.

## Decisão

### §1 — Ex-colaboradores: anonimização manual pelo ADMIN, depois de um parecer

| Opção | Porque não / porque sim |
|---|---|
| Não fazer nada | Conserva dados pessoais sem fim nem fundamento |
| Automática por prazo | Exige um prazo certo e uma regra sobre o que tem de ficar (recibos, INSS, IRPS) — nenhum dos dois existe sem parecer |
| **Manual pelo ADMIN** | O responsável pelos dados (o cliente) decide caso a caso, quando o prazo do parecer se cumprir |

- A funcionalidade de anonimização da ficha **não** se constrói antes do parecer: é o parecer que diz
  o que tem de sobreviver (payroll, declarações) e a partir de quando. **[HUMANO]** pedir o parecer.
- **Pré-requisito, feito já**: o trilho de `Colaborador` deixa de guardar dados pessoais em claro.
  `redigirParaAuditoria` (`apps/erp/src/server/db/auditoria-em-tx.ts`, ponto único da redacção)
  passa a redigir, só nesta entidade, nome, data de nascimento, naturalidade (distrito), e-mail,
  telefones, morada, contacto de emergência, fotografia e observações — além do que o #708 já
  redigia (BI, NUIT, NISS, NIB, titular, salário, subsídios). Ficam `id` e `codigo`, que bastam
  para saber de quem é o acto. Noutras entidades (cliente, fornecedor, tenant) `nome`, `email` e
  `telefone` são dados de negócio e continuam em claro — por isso a regra é por entidade e não
  entra na lista global do logger.
- Os registos **anteriores** a esta alteração continuam com os dados em claro. Tratá-los (redigir
  as linhas antigas, apesar do append-only) faz parte da anonimização do §1 e decide-se com ela.

### §2 — Bucket próprio para os documentos pessoais, com retenção curta

- Os recursos `colaborador` e `motorista` (`RECURSOS_PESSOAIS`, `documento-config.ts`) vão para
  `S3_PESSOAL_BUCKET`; o resto continua em `S3_BUCKET`. A escolha é pela key (`bucketDaKey`), por
  isso presign, download, gravação e remoção seguem-na sem mais código.
- Em `infra/storage-prod`: bucket `gespro-pessoal-prod`, **sem Object Lock**, versionado, versões
  não correntes a expirar em **30 dias** (`retencao_versoes_pessoais_dias`, 1–90), sem réplica,
  com `prevent_destroy`. A credencial da app tem a mesma política mínima e o mesmo Deny.
- Em produção com `STORAGE_DRIVER=s3` o arranque **exige** `S3_PESSOAL_BUCKET` (#735): sem ela os
  documentos pessoais cairiam em silêncio no bucket de dez anos. Fora de produção, a falta da
  variável faz cair no `S3_BUCKET`.
- A CSP (`connect-src`) passa a aceitar também a origem do bucket pessoal.
- **Migração de ficheiros**: nenhuma. O IaC nunca foi aplicado e não há documentos de produção. Em
  dev, os documentos de colaborador carregados antes desta alteração continuam no bucket geral e
  deixam de ser encontrados se `S3_PESSOAL_BUCKET` for definida.

### §3 — Purga: role de emergência e trilho de eventos de dados no IaC

- Role `gespro-purga-dados-pessoais-prod`: assumível só por identidades da conta **com MFA**,
  sessão máxima de 1 hora, e só `ListBucketVersions`, `GetObjectRetention`, `DeleteObjectVersion` e
  `BypassGovernanceRetention`, nos três buckets e só sob `tenant/`.
  **[HUMANO]** dar `sts:AssumeRole` sobre ela às pessoas nomeadas no runbook.
- Trilho CloudTrail `gespro-trilho-s3-prod`, multi-região, com validação de integridade, que regista
  só **escritas** de objectos (eventos de dados, `readOnly = false`) dos três buckets, num bucket
  próprio, privado, com os registos a expirar ao fim de 5 anos (`retencao_trilho_dias`).
- **[HUMANO]** o `terraform apply` da stack.

## Consequências

- Um documento pessoal removido na aplicação deixa de existir no S3 ao fim de 30 dias, sem purga;
  a §4 do runbook passa a ser necessária só para o bucket geral (ficheiro pessoal num recurso fiscal).
- O ADMIN que consulta o trilho de um colaborador vê `[REDACTED]` no nome e contactos; identifica-o
  pelo código.
- Uma perda regional do bucket pessoal não está coberta (não há réplica), como a ADR-0020 já aceita
  para o resto.
- O que fica por fazer, e porquê, está na issue #834: parecer jurídico (§1) e o `apply` (§2, §3).
