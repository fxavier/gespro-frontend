# Runbook — Identidade órfã do registo público (#581)

> **Âmbito**: pilha local de referência (ADR-0026) e produção, quando existir. Os comandos `psql`
> são os da pilha local (`CLAUDE.md` → «O `psql` não está instalado no host»).

## O que é uma órfã e porque bloqueia o e-mail

O registo público (`registarTenant`, ADR-0031) cria primeiro a identidade no Keycloak e só depois o
tenant em Postgres (ADR-0013 §2). Se o provisionamento falhar de forma **inesperada** (5xx: base
inacessível, processo morto a meio), a identidade **fica** de propósito (ADR-0013 §3): não se sabe
se a transacção se comprometeu, e apagar a identidade de um cliente real é pior do que deixar uma
órfã.

Desde a #549 o registo recusa com `EMAIL_JA_REGISTADO` qualquer identidade preexistente. A órfã
bloqueia, portanto, o e-mail de quem a deixou:

- um novo registo responde «Este endereço de e-mail já está associado a uma conta GestPro»;
- `/auth/recuperar` leva a um login que o `auth.ts` recusa (`nao-provisionado`).

## Primeiro: a retoma idempotente resolve sozinha (#581)

O `sub` criado fica gravado em `ChaveIdempotencia.keycloakSubCriado`, logo a seguir ao 201 do
Keycloak. Repetir o registo com **a mesma `Idempotency-Key` e o mesmo corpo** (o fingerprint inclui a
palavra-passe) reclama a órfã e conclui o registo, sem segunda identidade.

- **No ecrã `/registo`**: depois de «Não foi possível concluir o registo», carregar outra vez em
  «Criar conta e entrar» **sem mudar nenhum campo** é exactamente essa retoma (o ecrã reenvia o
  corpo e a chave originais; o captcha pode pedir-se de novo, não conta). Mudar um campo gera chave
  nova — e aí a recusa `EMAIL_JA_REGISTADO` volta.
- **Pela API** (`POST /api/publico/registo`): reenviar o mesmo corpo com o mesmo cabeçalho
  `Idempotency-Key`. O captcha não é re-verificado nessa retoma (o token é de uso único).

Só vale este runbook quando a retoma já não é possível: a pessoa fechou a página, perdeu a chave, ou
escreveu outra palavra-passe.

**Dois pedidos da mesma chave ao mesmo tempo (#914).** Se um pedido lento e a sua retoma correrem em
simultâneo e a retoma for recusada (NUIT já registado, por exemplo), a retoma só apaga a identidade
depois de trancar a linha da `ChaveIdempotencia` e confirmar que nenhum `User` a referencia; o pedido
lento só compromete se a chave ainda lhe guardar o `sub`. Um dos dois perde: ou a identidade fica
(há `User`), ou o lento sai `REGISTO_RETOMADO` (409, evento de log `registo.retomado_por_outro_pedido`)
sem tenant. Nunca fica um tenant com `User` a apontar para uma identidade apagada — se encontrar um,
é defeito, não um caso deste runbook. Depois de um `REGISTO_RETOMADO`, a pessoa regista-se de novo
normalmente (a identidade já foi apagada, o e-mail está livre).

## Identificar a órfã

1. **Chaves que criaram identidade e não concluíram** — candidatas directas:

   ```bash
   docker exec gespro-db psql -U "$(docker exec gespro-db printenv POSTGRES_USER)" \
     -d "$(docker exec gespro-db printenv POSTGRES_DB)" -c '
     SELECT c."keycloakSubCriado", c.estado, c."updatedAt"
       FROM "ChaveIdempotencia" c
      WHERE c."keycloakSubCriado" IS NOT NULL
        AND c.estado <> '"'"'CONCLUIDA'"'"'
        AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."keycloakSub" = c."keycloakSubCriado")
      ORDER BY c."updatedAt" DESC;'
   ```

2. **A partir do e-mail que a pessoa reporta**: na consola do Keycloak (local:
   <http://localhost:8081>, realm `gespro`) → *Users* → procurar o e-mail → copiar o *ID* (é o `sub`).

3. **Confirmar que é mesmo órfã** — as três condições, todas:
   - nenhum `User` em Postgres a referencia:
     `SELECT id, "tenantId" FROM "User" WHERE "keycloakSub" = '<sub>';` devolve **zero** linhas;
   - **não** tem o papel de realm `plataforma-admin` (*Users* → o utilizador → *Role mapping*).
     O administrador de plataforma **não tem** `User` local por desenho (ADR-0049 §5) — «sem `User`»
     não prova orfandade;
   - foi criada há mais de 10 minutos (*Created at* na consola), para não apanhar um registo ainda a
     decorrer.

   Falhando qualquer uma, **não se apaga**: é uma conta com dono.

A reconciliação (`/api/cron/reconciliar-identidades`, ADR-0013 §3) só **conta** órfãs com mais de
1 h — reporta, não repara, e não diz quais são. Use os passos acima para as encontrar.

## Libertar o e-mail

Na consola do Keycloak: *Users* → o utilizador → *Action* → **Delete**. Pela Admin API, o
equivalente é `DELETE /admin/realms/gespro/users/<sub>` (é o que faz `eliminarUtilizador`).

Depois disso a pessoa regista-se de novo pelo `/registo`, com qualquer chave: a identidade nasce
nova (`criado: true`). A linha da `ChaveIdempotencia` antiga pode ficar — o `sub` que guarda já não
existe no realm, e uma retoma com ela cria uma identidade nova em vez de reclamar.

## Não fazer

- **Não** definir palavra-passe na órfã nem criar à mão um `User` a apontar para ela: é a tomada de
  conta que a #549 fechou — ninguém prova que quem pede é quem a criou.
- **Não** apagar uma identidade com `User` local, nem a de um administrador de plataforma.
