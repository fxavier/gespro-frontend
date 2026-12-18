# Runbook — Eliminar uma empresa (tenant) a pedido do cliente

> **Quando**: o cliente pede por escrito que a sua conta e todos os dados que introduziu no ERP sejam
> eliminados. Não é o caso de uma pessoa a pedir os seus dados: isso é [purga-dados-pessoais](./purga-dados-pessoais.md).
>
> **Porque é um procedimento e não um temporizador**: ADR-0027 §7. Nada se apaga por prazo. O acesso fecha
> ao fim dos 30 dias de Leitura e os dados ficam até o cliente pedir a eliminação.
>
> **O que está provado**: o serviço e o script foram corridos contra um Postgres efémero, com o Keycloak dobrado
> (`test/integration/eliminacao-tenant-726.test.ts`, #726). Nada foi corrido contra o Railway nem a AWS.
>
> Os passos marcados **[HUMANO]** dependem de uma pessoa ou de um parecer legal. Este documento não fixa prazos legais.

**É irreversível.** Na plataforma não há forma de recuperar o tenant depois do §4. Só um restauro da base inteira
o traz de volta, e esse restauro traz de volta tudo o resto também.

## Quem decide e quem faz

| Papel | Quem | O que faz |
|---|---|---|
| Quem pede | Um representante do cliente com poderes para o vincular **[HUMANO]** | Pede por escrito, depois de exportar o que precisa de conservar |
| Operação GestPro | Quem tem acesso à base e ao Keycloak de produção **[HUMANO]** | Executa os §3 a §6 |
| Quem autoriza | Uma segunda pessoa, diferente de quem executa **[HUMANO: nomear]** | Confirma a identidade de quem pede e lê a simulação antes da eliminação |

## 1. Receber o pedido

1. **[HUMANO]** Confirmar que quem pede representa o cliente (ex.: responde do e-mail do administrador do tenant e
   o pedido vem assinado). Anotar o **slug** do tenant (`/plataforma/tenants`).
2. **[HUMANO]** Lembrar ao cliente, por escrito, que os registos com relevância fiscal (facturas, lançamentos,
   recibos de salário) têm prazo legal de conservação **do lado dele**. Antes da eliminação, ele exporta o que
   precisa. Depois do §4 não há exportação possível.
3. Abrir uma ficha no **registo de pedidos**, o mesmo da [purga-dados-pessoais](./purga-dados-pessoais.md) §1,
   guardado **fora da base do ERP [HUMANO: escolher onde]**: data, slug, id do tenant, referência do pedido, quem
   autorizou e quem executou. A referência do pedido (`--pedido`) é a chave desta ficha. Sem ficha não se consegue
   repetir a eliminação depois de um restauro (§7).

## 2. Fechar o acesso

O serviço recusa eliminar um tenant que ainda trabalha. Antes:

- **Subscrição viva** (`TRIAL`/`ATIVA`) → o cliente cancela em `/definicoes/faturacao`, ou a operação cancela no
  Stripe. A Assinatura passa a `LEITURA`. Sem isto o script recusa com `ASSINATURA_VIVA`: o Stripe continuaria a
  cobrar uma empresa que já não existe.
- **Tenant sem Assinatura** (anterior ao modelo comercial) → desactivar em `/plataforma/tenants`. Sem isto o script
  recusa com `TENANT_COM_ACESSO_ABERTO`.

Não é preciso esperar pelos 30 dias de Leitura: o pedido escrito do cliente basta.

## 3. Simular

Num shell com as variáveis do serviço `erp` de produção (`DATABASE_URL` e as do cliente de administração do
Keycloak) **[HUMANO: acesso ao Railway]**, a partir de `apps/erp/`:

```bash
npx tsx -C react-server scripts/eliminar-tenant.ts \
  --tenant <slug> --confirmar <slug> --autor <quem executa> --pedido <referência>
```

Sem `--aplicar` o script corre a transacção inteira e reverte-a. Mostra o id do tenant e as linhas que sairiam,
tabela a tabela. **[HUMANO]** A segunda pessoa confirma que o slug e o id são os da ficha e que os números fazem
sentido (um tenant com anos de uso tem milhares de lançamentos; um com zero é suspeito de ser o errado).

| Saída | Significa |
|---|---|
| `RECUSADO NAO_ENCONTRADO` | Slug errado, ou já foi eliminado |
| `RECUSADO CONFIRMACAO_NAO_CONFERE` | `--confirmar` não repete o `--tenant` |
| `RECUSADO ASSINATURA_VIVA` / `TENANT_COM_ACESSO_ABERTO` | Falta o §2 |

## 4. Eliminar

O mesmo comando com `--aplicar`. Numa só transacção:

- tranca o tenant e volta a verificar o §2;
- apaga **todas** as linhas dele, em todas as tabelas com `tenantId`, o trilho `AuditLog` do tenant incluído, e por
  fim o `Tenant` (`apagarTenantEmTx`, o mesmo do expurgo #42);
- escreve uma linha em `AuditoriaPlataforma`: `APAGAR`, entidade `Tenant`, código = slug, autor = `--autor`, e em
  `antes` o id, a data de criação, `motivo: PEDIDO_DO_CLIENTE`, a referência do pedido e as linhas por tabela.
  Sem nomes nem e-mails.

Falha a meio ⇒ nada foi apagado. Só depois do commit o script elimina as identidades dos utilizadores no Keycloak.
Se alguma falhar, sai com código 3 e lista os `sub`: **[HUMANO]** apagá-los na consola do Keycloak
(realm `gespro` › Users). Uma identidade sem `User` é inofensiva (ADR-0011), mas guarda o e-mail.

## 5. Apagar os ficheiros

A base não guarda os ficheiros, só as chaves. Os do tenant vivem no bucket de documentos sob o prefixo
`tenant/<id do tenant>/`, com Object Lock GOVERNANCE (ADR-0017). Seguir a [purga-dados-pessoais](./purga-dados-pessoais.md)
§4 com esse prefixo inteiro — role de emergência, CloudTrail, versões primeiro e marcadores no fim, nos **dois**
buckets. Não há linha na base a indicar as chaves: lista-se o prefixo.

## 6. O que continua a existir, e porquê

| Onde | O quê | Até quando |
|---|---|---|
| `AuditoriaPlataforma` | A linha do §4: slug, id, data, referência do pedido, contagens | Sem expurgo. É a prova de que a eliminação foi feita |
| Cópias de segurança e WAL | A base inteira, com o tenant, tal como estava antes | Até saírem da janela de recuperação: a do plano do Railway **[HUMANO: confirmar, ADR-0050 D3]** |
| Stripe | Cliente, subscrição e facturas da GestPro ao cliente | São registos fiscais **da GestPro**, não do tenant. **[HUMANO]** decidir se o cliente Stripe se apaga |
| Logs da aplicação | Ids do tenant e dos utilizadores; o slug | Retenção do destino dos logs **[HUMANO]** |
| Fora do sistema | E-mails trocados com o cliente, a ficha do pedido | **[HUMANO]** |

Na resposta ao cliente, não escrever «apagado em todo o lado» enquanto houver cópias de segurança dentro da janela.

## 7. Depois de um restauro da base

Um restauro para um instante anterior à eliminação **traz o tenant de volta**, com a Assinatura no estado em que
estava. Antes de reabrir o acesso, percorrer o registo de pedidos (§1) e repetir os §3 e §4 para cada eliminação
posterior ao instante restaurado. A linha de `AuditoriaPlataforma` também se perdeu: o §4 volta a escrevê-la. Ver
[restauro-bd](./restauro-bd.md).

## 8. Provar que foi feito

| Prova | Como |
|---|---|
| A eliminação | `SELECT "keycloakSub", codigo, antes, "createdAt" FROM "AuditoriaPlataforma" WHERE entidade = 'Tenant' AND codigo = '<slug>'` |
| Não ficou nada | `SELECT count(*) FROM "Tenant" WHERE id = '<id>'` e `SELECT count(*) FROM "User" WHERE "tenantId" = '<id>'` dão 0 |
| Identidades | Procurar os e-mails dos utilizadores na consola do Keycloak: nenhum resultado |
| Ficheiros | `list-object-versions --prefix tenant/<id>/` vem vazio nos dois buckets |

Juntar as saídas à ficha. **[HUMANO]** Responder ao cliente com o que foi apagado, o que fica retido (§6) e até quando.
