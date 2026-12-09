#!/bin/sh
# Ensaio local da imagem de produção do Keycloak e da borda (sem Railway).
#
# Constrói as duas imagens, arranca-as numa rede Docker descartável com um
# Postgres efémero (a mesma major do `postgres()` do Railway) e prova:
#   1. o realm `gespro` responde no .well-known — pela borda e pelo serviço,
#      também com o Host da sonda do Railway (healthcheck.railway.app) — e o
#      tema gespro chega pela borda pelo único caminho de páginas que ela deixa
#      passar, `login-actions/` (os e-mails de acções), com o CSS por /resources;
#   2. o realm importado NÃO tem utilizadores (só a conta de serviço, que a
#      Admin API não lista) — nenhum *@demo.mz, nenhum plataforma@gespro.mz;
#   3. a borda recusa /admin e /realms/master (ADR-0012 §4) e, desde o #738,
#      a consola de conta, o formulário de login e o endpoint de token do realm
#      gespro; as travessias que o Caddy encaminha o Keycloak recusa;
#      (o oráculo fino da lista fechada é keycloak-borda/verificar-borda.sh);
#   3b. a consola abre pela porta do serviço (o túnel SSH) com KC_HOSTNAME_ADMIN;
#   4. o arranque recusa-se sem as variáveis obrigatórias.
# No fim apaga contentores, rede e imagens. Corre da raiz do repositório:
#   sh infra/railway/keycloak/ensaio-local.sh
#
# Credenciais aqui são descartáveis, geradas por corrida — nunca de produção.
set -eu

raiz="$(cd "$(dirname "$0")/../../.." && pwd)"
id="kc-ensaio-$$"
rede="$id-rede"
img_kc="gespro-keycloak-railway:ensaio"
img_borda="gespro-keycloak-borda:ensaio"
senha_db="$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
senha_admin="$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
porta_borda="${PORTA_BORDA:-18480}"
porta_kc="${PORTA_KC:-18481}"

limpar() {
  docker rm -f "$id-db" "$id-kc" "$id-borda" "$id-falta" >/dev/null 2>&1 || true
  docker network rm "$rede" >/dev/null 2>&1 || true
  [ -n "${MANTER_IMAGENS:-}" ] || docker rmi "$img_kc" "$img_borda" >/dev/null 2>&1 || true
}
trap limpar EXIT INT TERM

falhar() { echo "FALHOU: $*" >&2; exit 1; }

echo "== build"
docker build -q -t "$img_kc" -f "$raiz/infra/railway/keycloak/Dockerfile" "$raiz/infra" >/dev/null
docker build -q -t "$img_borda" "$raiz/infra/railway/keycloak-borda" >/dev/null

echo "== arranque sem variáveis obrigatórias tem de falhar"
if docker run --name "$id-falta" "$img_kc" >/dev/null 2>&1; then
  falhar "o arranque aceitou variáveis em falta"
fi
docker logs "$id-falta" 2>&1 | grep -q "variáveis em falta" || falhar "mensagem de variáveis em falta ausente"

echo "== postgres efémero + keycloak + borda"
docker network create "$rede" >/dev/null
docker run -d --name "$id-db" --network "$rede" --network-alias keycloak-db \
  -e POSTGRES_USER=keycloak -e POSTGRES_PASSWORD="$senha_db" -e POSTGRES_DB=keycloak \
  postgres:18-alpine >/dev/null

# Palavra-passe SMTP com os caracteres que partiam o sed/JSON ingénuo.
docker run -d --name "$id-kc" --network "$rede" --network-alias keycloak \
  -p "127.0.0.1:$porta_kc:8080" \
  -e PORT=8080 -e KC_HTTP_ENABLED=true \
  -e KC_HOSTNAME="http://localhost:$porta_borda" -e KC_HOSTNAME_BACKCHANNEL_DYNAMIC=false \
  -e KC_HOSTNAME_ADMIN="http://localhost:$porta_kc" \
  -e KC_PROXY_HEADERS=xforwarded \
  -e KC_DB_URL_HOST=keycloak-db -e KC_DB_URL_PORT=5432 -e KC_DB_URL_DATABASE=keycloak \
  -e KC_DB_USERNAME=keycloak -e KC_DB_PASSWORD="$senha_db" \
  -e KC_BOOTSTRAP_ADMIN_USERNAME=admin-ensaio -e KC_BOOTSTRAP_ADMIN_PASSWORD="$senha_admin" \
  -e GESPRO_SSO_IDLE_SECONDS=28800 -e GESPRO_SSO_MAX_SECONDS=43200 \
  -e GESPRO_ERP_URL=https://app.exemplo.invalid -e GESPRO_ERP_CLIENT_SECRET=segredo-ensaio \
  -e GESPRO_SMTP_HOST=smtp.exemplo.invalid -e GESPRO_SMTP_PORT=587 \
  -e GESPRO_SMTP_FROM=noreply@exemplo.invalid -e GESPRO_SMTP_USER=utilizador \
  -e 'GESPRO_SMTP_PASSWORD=a"b\c|d&e' \
  "$img_kc" >/dev/null

docker run -d --name "$id-borda" --network "$rede" -p "127.0.0.1:$porta_borda:8080" \
  -e PORT=8080 -e KEYCLOAK_INTERNO=keycloak:8080 "$img_borda" >/dev/null

echo "== à espera do realm (até 180 s)"
i=0
until curl -fsS -o /dev/null "http://127.0.0.1:$porta_kc/realms/gespro/.well-known/openid-configuration"; do
  i=$((i + 1)); [ "$i" -lt 90 ] || { docker logs "$id-kc" 2>&1 | tail -40; falhar "o realm não respondeu"; }
  sleep 2
done

echo "== 1. .well-known (serviço, sonda do Railway, borda)"
curl -fsS -H 'Host: healthcheck.railway.app' -o /dev/null \
  "http://127.0.0.1:$porta_kc/realms/gespro/.well-known/openid-configuration" \
  || falhar "o .well-known recusou o Host da sonda do Railway"
emissor="$(curl -fsS -H 'X-Forwarded-Proto: https' \
  "http://127.0.0.1:$porta_borda/realms/gespro/.well-known/openid-configuration" \
  | sed -E 's/.*"issuer":"([^"]+)".*/\1/')"
[ "$emissor" = "http://localhost:$porta_borda/realms/gespro" ] || falhar "issuer inesperado: $emissor"
echo "   issuer = $emissor"
# Desde o #738 o formulário de login do Keycloak não passa na borda: o tema
# prova-se pela página que um e-mail de acções abre (aqui com um token
# inválido — a página de erro é do mesmo tema) e pelo CSS servido em /resources.
pagina_accao="$(curl -sS -H 'X-Forwarded-Proto: https' \
  "http://127.0.0.1:$porta_borda/realms/gespro/login-actions/action-token?key=invalido&client_id=gespro-erp")"
echo "$pagina_accao" | grep -q 'gespro.css' || falhar "a página de login-actions pela borda não traz o tema gespro"
css="$(echo "$pagina_accao" | grep -o '/resources/[^"]*gespro\.css' | head -1)"
[ -n "$css" ] || falhar "o tema gespro não é servido por /resources"
codigo_css="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$porta_borda$css")"
[ "$codigo_css" = 200 ] || falhar "o CSS do tema pela borda deu $codigo_css ($css)"
echo "   login-actions → tema gespro; $css → 200"

echo "== 2. utilizadores do realm gespro (Admin API)"
token="$(curl -fsS -X POST "http://127.0.0.1:$porta_kc/realms/master/protocol/openid-connect/token" \
  -d grant_type=password -d client_id=admin-cli \
  --data-urlencode username=admin-ensaio --data-urlencode "password=$senha_admin" \
  | sed -E 's/.*"access_token":"([^"]+)".*/\1/')"
utilizadores="$(curl -fsS -H "Authorization: Bearer $token" \
  "http://127.0.0.1:$porta_kc/admin/realms/gespro/users?briefRepresentation=true&max=100")"
echo "   GET /admin/realms/gespro/users → $utilizadores"
[ "$utilizadores" = "[]" ] || falhar "o realm de produção tem utilizadores"
contagem="$(curl -fsS -H "Authorization: Bearer $token" "http://127.0.0.1:$porta_kc/admin/realms/gespro/users/count")"
echo "   GET /admin/realms/gespro/users/count → $contagem"
cliente="$(curl -fsS -H "Authorization: Bearer $token" \
  "http://127.0.0.1:$porta_kc/admin/realms/gespro/clients?clientId=gespro-erp")"
echo "$cliente" | grep -q '"https://app.exemplo.invalid/\*"' || falhar "redirectUris do gespro-erp sem o domínio do ERP"
echo "$cliente" | grep -q 'localhost' && falhar "o cliente gespro-erp ainda aponta a localhost"
id_cliente="$(echo "$cliente" | sed -E 's/^\[\{"id":"([^"]+)".*/\1/')"
conta_servico="$(curl -fsS -H "Authorization: Bearer $token" \
  "http://127.0.0.1:$porta_kc/admin/realms/gespro/clients/$id_cliente/service-account-user")"
echo "$conta_servico" | grep -q 'service-account-gespro-erp' || falhar "conta de serviço do gespro-erp em falta"
smtp="$(curl -fsS -H "Authorization: Bearer $token" "http://127.0.0.1:$porta_kc/admin/realms/gespro" \
  | sed -E 's/.*"smtpServer":\{([^}]*)\}.*/\1/')"
echo "$smtp" | grep -q '"host":"smtp.exemplo.invalid"' || falhar "smtpServer sem o host substituído"
forca_bruta="$(curl -fsS -H "Authorization: Bearer $token" "http://127.0.0.1:$porta_kc/admin/realms/gespro")"
echo "$forca_bruta" | grep -q '"permanentLockout":false' || falhar "o realm importado não tem permanentLockout false (#738)"
echo "$forca_bruta" | grep -q '"failureFactor":30' || falhar "o realm importado não tem failureFactor 30 (#738)"
echo "   conta de serviço presente; redirectUris e SMTP substituídos; força bruta temporária (failureFactor 30)"
# O passo [HUMANO] do XFF forjado (deploy-railway.md §Limitações) lê o
# EXECUTE_ACTION_TOKEN_ERROR que a ligação inválida do passo 1 deixou.
eventos="$(curl -fsS -H "Authorization: Bearer $token" \
  "http://127.0.0.1:$porta_kc/admin/realms/gespro/events?type=EXECUTE_ACTION_TOKEN_ERROR&max=5")"
echo "$eventos" | grep -q '"ipAddress"' || falhar "a ligação de acções inválida não deixou EXECUTE_ACTION_TOKEN_ERROR com ipAddress"
echo "   EXECUTE_ACTION_TOKEN_ERROR registado (ipAddress $(echo "$eventos" | sed -E 's/.*"ipAddress":"([^"]+)".*/\1/'))"

echo "== 3. borda recusa a consola e o realm master"
for caminho in /admin/ /admin/master/console/ /realms/master/.well-known/openid-configuration /metrics \
  /realms/gespro/account /realms/gespro/account/ \
  '/realms/gespro/protocol/openid-connect/auth?client_id=gespro-erp&response_type=code' \
  /realms/gespro/protocol/openid-connect/token /realms/gespro/protocol/openid-connect/logout; do
  codigo="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$porta_borda$caminho")"
  echo "   $caminho → $codigo"
  [ "$codigo" = "404" ] || falhar "a borda deixou passar $caminho"
done
codigo="$(curl -s -o /dev/null -w '%{http_code}' -X POST -d grant_type=password -d client_id=gespro-erp \
  "http://127.0.0.1:$porta_borda/realms/gespro/protocol/openid-connect/token")"
echo "   POST /realms/gespro/protocol/openid-connect/token → $codigo"
[ "$codigo" = "404" ] || falhar "a borda deixou passar o POST ao endpoint de token"
# Travessias que o matcher do Caddy deixa passar (`login-actions/*`): o
# Keycloak recusa-as — `;` e caminhos por normalizar dão 400, e só descodifica
# uma vez. Nenhuma pode abrir a consola de conta.
for caminho in '/realms/gespro/login-actions/..;/account' \
  /realms/gespro/login-actions/%252e%252e/account \
  '/realms/gespro/login-actions/%2e%2e;/account'; do
  codigo="$(curl -s --path-as-is -o /dev/null -w '%{http_code}' "http://127.0.0.1:$porta_borda$caminho")"
  echo "   $caminho → $codigo"
  case "$codigo" in 400|404) ;; *) falhar "a travessia $caminho deu $codigo" ;; esac
done

echo "== 4. consola pelo «túnel» (porta directa ao serviço, como o ssh -L)"
consola="$(curl -fsS "http://localhost:$porta_kc/admin/master/console/")" || falhar "a consola não abriu pela porta directa"
echo "$consola" | grep -q "localhost:$porta_kc" || falhar "a consola não usa o KC_HOSTNAME_ADMIN"
echo "$consola" | grep -q "localhost:$porta_borda/admin" && falhar "a consola aponta a /admin no domínio público"
echo "   /admin/master/console/ → 200, URLs em localhost:$porta_kc"

echo "OK: realm de produção sem utilizadores de demonstração; borda fechada à administração e ao login do Keycloak"
