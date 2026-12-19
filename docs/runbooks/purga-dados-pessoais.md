# Runbook — Eliminar dados pessoais a pedido do titular

> **Quando**: uma pessoa (candidato, colaborador, ex-colaborador) pede que os seus dados sejam apagados, ou
> alguém carregou um ficheiro pessoal que não devia estar na aplicação.
>
> **O que está provado**: os passos na aplicação e os comandos de purga foram corridos contra uma base e um MinIO
> descartáveis com Object Lock GOVERNANCE de 10 anos (#750, 2026-12-09). Nada foi corrido contra a AWS nem contra o Railway.
>
> Os passos marcados **[HUMANO]** dependem de uma pessoa ou de um parecer legal. Este documento não fixa prazos legais.

## Quem decide e quem faz

| Papel | Quem | O que faz |
|---|---|---|
| Responsável pelos dados | O cliente (a empresa do tenant) **[HUMANO]** | Recebe o pedido, confirma a identidade de quem pede e decide |
| Administrador do tenant | Papel ADMIN, ou um papel do cliente com as permissões abaixo | Elimina na aplicação |
| Operação GestPro | Quem tem acesso à AWS e ao Railway **[HUMANO]** | Purga o que ficou retido, só com pedido escrito do cliente |
| Quem autoriza a purga | Uma segunda pessoa, diferente de quem a executa **[HUMANO: nomear]** | Confirma que nenhum dever de conservação a impede |

## 1. Receber o pedido

1. **[HUMANO]** Confirmar a identidade do titular e o que é pedido.
2. **[HUMANO]** Confirmar que a lei não obriga a conservar o que se vai apagar. Contratos, recibos de salário e
   documentos de INSS/IRPS de um colaborador podem ter prazo próprio: pedir parecer se houver dúvida.
3. Abrir uma ficha no **registo de pedidos**, guardado **fora da base do ERP [HUMANO: escolher onde]**: data, tenant,
   ids dos registos, quem decidiu. Usar ids e não nomes, para a ficha não ser outra cópia dos dados. Este registo é
   necessário depois de um restauro (§5).

## 2. Eliminar na aplicação

### Candidato

Recrutamento › vaga › candidatura › **Eliminar dados do candidato** (`rh:recrutamento:candidatos:delete`).

| Sai | Fica |
|---|---|
| Nome, e-mail, telefone, BI, NUIT, LinkedIn, observações | A linha «Candidato anonimizado», com o id |
| O ficheiro do CV, se estiver no armazenamento da aplicação | — |
| Fonte, pretensão salarial, nota de triagem, motivo de rejeição | A candidatura e a etapa, para as contagens da vaga |
| As entrevistas, inteiras, e as notas do histórico | As mudanças de etapa, com data e utilizador |

- Vale para todas as vagas da pessoa. As candidaturas em curso passam a «Desistiu».
- O e-mail fica livre: a pessoa pode voltar a candidatar-se, como candidato novo.
- **Candidato admitido**: a ficha de colaborador não muda e a candidatura continua ligada a ela. Esses dados tratam-se
  como os de um colaborador.
- Se a mensagem disser que o CV **não foi apagado**, era uma ligação externa ou um ficheiro de outro registo.
  **[HUMANO]** apagá-lo onde estiver.

### Documento de colaborador

Ficha do colaborador › Documentos, ou RH › Documentos para quem já foi arquivado › **Remover**
(`rh:colaboradores:delete`). O documento deixa de se listar e de se descarregar, e o ficheiro é apagado no armazenamento.
Na base fica a linha removida, com o nome do ficheiro e a chave. É por ela que se encontra a versão retida (§4).

### Se a aplicação der erro

Com o armazenamento em baixo, nada é eliminado: a mensagem diz isso e o registo continua visível. Repetir mais
tarde. Só está feito quando a aplicação o confirma. O erro fica no log como `ARMAZENAMENTO_INDISPONIVEL`.

### O que a aplicação não faz

- **Dados da ficha de um ex-colaborador**: arquivar esconde, não apaga. Decidido (ADR-0056 §1): anonimização
  **manual pelo ADMIN**, que só se constrói depois de um parecer fixar o prazo e o que tem de ficar
  **[HUMANO: parecer, #834]**. Até lá, um pedido do titular responde-se com o que a lei obriga a conservar.
- **Tenant em Leitura ou fechado, ou módulo RH sem escrita**: a eliminação é recusada, como qualquer escrita.
  **[HUMANO]** repor o acesso para a fazer.

## 3. O que continua retido, e porquê

| Onde | O quê | Até quando |
|---|---|---|
| Bucket dos documentos pessoais (produção, `gespro-pessoal-prod`) | Documentos de colaborador e de motorista, desde o #834. Apagar cria um marcador e a versão fica | **30 dias** como versão não corrente (sem Object Lock, sem réplica — ADR-0056 §2). Depois sai sozinha; a §4 só é precisa para a destruir antes |
| Bucket de documentos (produção) | Os outros documentos, e documentos pessoais carregados por engano num recurso fiscal. A versão do ficheiro. Num bucket com versões, apagar cria um marcador: o ficheiro deixa de ser servido e o conteúdo fica | Object Lock GOVERNANCE, 10 anos desde o carregamento, e a regra de ciclo de vida (11 anos como versão não corrente). Antes disso, só pela §4 |
| Bucket réplica | A mesma versão. O marcador replica; a purga de uma versão **não** | Igual |
| Cópias de segurança e WAL | A base inteira, tal como estava antes da eliminação | Até saírem da janela de recuperação. Em produção, a do plano do Railway **[HUMANO: confirmar, ADR-0050 D3]**. O arquivo de WAL local não tem retenção: cresce até alguém o podar |
| `AuditLog` | Da eliminação: quem, quando, o id e contagens. Nada do candidato | Append-only (ADR-0015, adenda). Sem expurgo por prazo |
| `AuditLog` de `Colaborador` | Criar ou editar uma ficha copia o estado da ficha. Desde o #834 (ADR-0056 §1) são redigidos também nome, data de nascimento, naturalidade, e-mail, telefones, morada, contacto de emergência, fotografia e observações; ficam o id e o código. **Os registos anteriores ao #834 têm esses dados em claro** | Idem |
| Logs da aplicação | Ids. Os erros de remoção não escrevem a chave, que traz o nome do ficheiro | Retenção do destino dos logs **[HUMANO]** |
| Fora do sistema | E-mails, exportações e ficheiros descarregados | **[HUMANO]** O cliente trata |

Um link de download já emitido deixa de funcionar assim que o ficheiro é apagado.

Na resposta ao titular, não escrever «apagado em todo o lado» enquanto houver versões retidas ou cópias de segurança.

## 4. Purgar a versão retida no bucket

Só quando a decisão exigir destruir o conteúdo antes do fim da retenção. **É irreversível.**

1. **[HUMANO]** Autorização escrita da segunda pessoa, com o id do pedido.
2. **[HUMANO]** Assumir a **role de emergência** `gespro-purga-dados-pessoais-prod`
   (`terraform -chdir=infra/storage-prod output purga_role_arn`), com MFA; a sessão dura no máximo 1 hora. Só tem
   `s3:ListBucketVersions`, `s3:GetObjectRetention`, `s3:DeleteObjectVersion` e `s3:BypassGovernanceRetention`, nos
   três buckets e só sob `tenant/` (ADR-0056 §3). A credencial da app tem um Deny explícito. Quem a pode assumir
   recebe `sts:AssumeRole` sobre o ARN fora do IaC **[HUMANO: nomear]**.
3. Antes de apagar, confirmar que o trilho `gespro-trilho-s3-prod` está a registar
   (`aws cloudtrail get-trail-status --name gespro-trilho-s3-prod` → `IsLogging: true`). Regista só escritas de
   objectos nos três buckets; o CloudTrail não as regista por omissão.
4. Obter a chave. Documento de colaborador, numa sessão só de leitura da base:

   ```sql
   SELECT id, "storageKey", "deletedAt" FROM "DocumentoColaborador"
   WHERE "tenantId" = '<tenant>' AND "colaboradorId" = '<colaborador>' AND "deletedAt" IS NOT NULL;
   ```

   Para o CV de um candidato a base já não tem a chave: lista-se por prefixo. Hoje a aplicação não tem carregamento de
   CV, por isso só existe se a referência foi gravada por outra via. Se não se souber a pasta, listar os marcadores de
   `tenant/<tenant>/` e procurar o da hora do registo `ANONIMIZAR` no trilho.

5. Listar as versões. O prefixo do colaborador mostra também carregamentos que nunca chegaram a ser registados:

   ```bash
   B=gespro-uploads-prod          # depois gespro-uploads-prod-replica (região dela) e gespro-pessoal-prod
   R=<região do bucket>
   aws s3api list-object-versions --region "$R" --bucket "$B" --prefix "tenant/<tenant>/colaborador/<colaborador>/" \
     --query '{Versoes:Versions[].[Key,VersionId,IsLatest],Marcadores:DeleteMarkers[].[Key,VersionId]}'
   ```

   **Uma versão com `IsLatest = true` é um documento em uso.** Não a apagar sem o pedido a abranger.

6. Apagar **primeiro todas as versões da chave, e só no fim o marcador**. Pela ordem inversa, o ficheiro volta a ser servido.

   ```bash
   aws s3api delete-object --region "$R" --bucket "$B" --key "<chave>" --version-id "<versão>" --bypass-governance-retention
   aws s3api delete-object --region "$R" --bucket "$B" --key "<chave>" --version-id "<marcador>"
   ```

   Sem `--bypass-governance-retention` o S3 recusa. Se recusar com ele, a role não tem a permissão ou a versão está em
   modo COMPLIANCE, que ninguém consegue encurtar.

7. Repetir os passos 5 e 6 no bucket **réplica** e no **`gespro-pessoal-prod`** (documentos de colaborador e motorista).
8. **[HUMANO]** Largar a role.

## 5. Depois de um restauro da base

Um restauro para um instante anterior à eliminação **traz os dados de volta** e leva o registo do trilho. Antes de
reabrir o acesso, percorrer o registo de pedidos (§1) e repetir a §2 para cada eliminação posterior ao instante
restaurado. O ficheiro já apagado não volta, e repetir não dá erro. Ver [restauro-bd](./restauro-bd.md).

## 6. Provar que foi feito

| Prova | Como |
|---|---|
| A eliminação na aplicação | `/core-tenancy/auditoria`: entidade `Candidato`, operação `ANONIMIZAR`, ou `DocumentoColaborador`, operação `REMOVER_DOCUMENTO`, com autor e data |
| O candidato já não tem dados | `SELECT nome, email, bi, nuit, "cvUrl", "anonimizadoEm" FROM "Candidato" WHERE id = '<id>'` |
| O ficheiro deixou de ser servido | `aws s3api head-object` sobre a chave devolve 404 |
| A versão foi destruída | `list-object-versions` com a chave como prefixo vem vazio, **nos três buckets**, e há os eventos `DeleteObject` no CloudTrail |

Juntar as saídas ao registo do pedido. **[HUMANO]** Responder ao titular com o que foi apagado, o que ficou retido e a razão.
