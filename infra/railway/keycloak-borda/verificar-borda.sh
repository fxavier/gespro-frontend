#!/bin/sh
# Verificador da borda pública do Keycloak (#738) — oráculo do Caddyfile.
#
# Constrói a imagem da borda (o Dockerfile já corre `caddy validate`) e põe-na
# à frente de um upstream FALSO: um Caddy que responde 200 com
# «UPSTREAM <uri recebida>». Assim cada pedido diz duas coisas — se a borda o
# deixou passar, e o caminho EXACTO que o Keycloak teria recebido.
#
# Prova:
#   1. a lista fechada passa (.well-known, certs, login-actions/*, /resources/*)
#      e chega ao upstream com o caminho intacto;
#   2. tudo o resto responde 404 SEM tocar no upstream — em particular
#      /realms/gespro/account, o formulário de login e o endpoint de token;
#   3. travessias (`..`, `%2e%2e`, `%2f`, `//`, `./`, maiúsculas, dupla
#      codificação) não abrem nada: ou 404 da borda, ou o upstream recebe um
#      caminho que, descodificado e normalizado, ainda está na lista fechada.
#
# Sem Keycloak nem base: corre em segundos. Da raiz do repositório:
#   sh infra/railway/keycloak-borda/verificar-borda.sh
# O `infra/railway/keycloak/ensaio-local.sh` prova o mesmo contra o Keycloak real.
set -eu

raiz="$(cd "$(dirname "$0")/../../.." && pwd)"
id="borda-verif-$$"
rede="$id-rede"
img_borda="gespro-keycloak-borda:verif-$$"
img_caddy="$(sed -n 's/^FROM //p' "$raiz/infra/railway/keycloak-borda/Dockerfile")"
porta="${PORTA_BORDA:-18490}"
tmp="$(mktemp -d)"

limpar() {
  docker rm -f "$id-up" "$id-borda" >/dev/null 2>&1 || true
  docker network rm "$rede" >/dev/null 2>&1 || true
  docker rmi "$img_borda" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap limpar EXIT INT TERM

falhas=0
falhar() { echo "   FALHOU: $*" >&2; falhas=$((falhas + 1)); }

# Normaliza o caminho que o upstream recebeu como o Keycloak o leria: UMA
# descodificação, barras fundidas, `.`/`..` resolvidos; minúsculas só para
# comparar com a lista fechada (o matcher `path` do Caddy ignora a caixa).
# Medido no Keycloak 26.7 (2026-12-09), por isso não se descodifica duas vezes
# nem se trata `;` como separador: `%252e%252e` dá 404 (uma só descodificação),
# `..;` dá 400 «invalidCharacter» e `%2e%2e` dá 400 «missingNormalization».
# O `ensaio-local.sh` (passo 3) prova-o pela borda contra o Keycloak real.
normalizar() {
  python3 -I -c '
import posixpath, sys, urllib.parse
p = urllib.parse.unquote(sys.argv[1].split("?", 1)[0])
n = posixpath.normpath("/" + p.lstrip("/"))
print(n.lower())
' "$1"
}

na_lista() {
  case "$1" in
    /realms/gespro/.well-known/openid-configuration) return 0 ;;
    /realms/gespro/protocol/openid-connect/certs) return 0 ;;
    /realms/gespro/login-actions/*) return 0 ;;
    /resources/*) return 0 ;;
  esac
  return 1
}

pedir() { # $1 caminho → escreve código em $tmp/c e corpo em $tmp/b
  curl -s --path-as-is -o "$tmp/b" -w '%{http_code}' "http://127.0.0.1:$porta$1" >"$tmp/c" || echo 000 >"$tmp/c"
}

echo "== build da borda e upstream falso ($img_caddy)"
docker build -q -t "$img_borda" "$raiz/infra/railway/keycloak-borda" >/dev/null
docker network create "$rede" >/dev/null
docker run -d --name "$id-up" --network "$rede" --network-alias kc-falso "$img_caddy" \
  sh -c 'printf ":8080 {\n\trespond \"UPSTREAM {http.request.uri}\" 200\n}\n" > /etc/caddy/Caddyfile && caddy run --config /etc/caddy/Caddyfile --adapter caddyfile' >/dev/null
docker run -d --name "$id-borda" --network "$rede" -p "127.0.0.1:$porta:8080" \
  -e PORT=8080 -e KEYCLOAK_INTERNO=kc-falso:8080 "$img_borda" >/dev/null

i=0
until curl -fs -o /dev/null "http://127.0.0.1:$porta/realms/gespro/.well-known/openid-configuration"; do
  i=$((i + 1)); [ "$i" -lt 30 ] || { docker logs "$id-borda" 2>&1 | tail -20; echo "FALHOU: a borda não arrancou" >&2; exit 1; }
  sleep 1
done

echo "== 1. lista fechada passa, com o caminho intacto"
for caminho in \
  /realms/gespro/.well-known/openid-configuration \
  /realms/gespro/protocol/openid-connect/certs \
  '/realms/gespro/login-actions/action-token?key=abc&client_id=gespro-erp' \
  '/realms/gespro/login-actions/required-action?execution=UPDATE_PASSWORD&client_id=gespro-erp' \
  /realms/gespro/login-actions/restart \
  /resources/x1y2z/login/gespro/css/gespro.css; do
  pedir "$caminho"
  echo "   $caminho → $(cat "$tmp/c")"
  [ "$(cat "$tmp/c")" = 200 ] || falhar "$caminho devia passar"
  [ "$(cat "$tmp/b")" = "UPSTREAM $caminho" ] || falhar "$caminho chegou ao upstream como «$(cat "$tmp/b")»"
done

echo "== 2. o resto é 404 e não toca no upstream"
for caminho in \
  /realms/gespro/account /realms/gespro/account/ '/realms/gespro/account/#/security/signingin' \
  /realms/gespro /realms/gespro/ \
  '/realms/gespro/protocol/openid-connect/auth?client_id=gespro-erp&response_type=code' \
  /realms/gespro/protocol/openid-connect/token /realms/gespro/protocol/openid-connect/logout \
  /realms/gespro/protocol/openid-connect/userinfo /realms/gespro/protocol/openid-connect/certs/ \
  /realms/gespro/protocol/openid-connect/login-status-iframe.html \
  /realms/gespro/login-actions /realms/gespro/broker/x/endpoint \
  /realms/gespro/.well-known/uma2-configuration \
  /realms/master/.well-known/openid-configuration /realms/master/protocol/openid-connect/token \
  /admin/ /admin/master/console/ /admin/realms/gespro/users /metrics /health /health/ready /; do
  pedir "$caminho"
  echo "   $caminho → $(cat "$tmp/c")"
  [ "$(cat "$tmp/c")" = 404 ] || falhar "$caminho devia ser 404"
  grep -q UPSTREAM "$tmp/b" && falhar "$caminho chegou ao upstream"
done

echo "== 3. travessias e codificações não abrem caminho fora da lista"
for caminho in \
  /realms/gespro/login-actions/../account \
  /realms/gespro/login-actions/%2e%2e/account \
  /realms/gespro/login-actions/%2E%2E/%2E%2E/master/protocol/openid-connect/token \
  /realms/gespro/login-actions/%252e%252e/account \
  /realms/gespro/login-actions/..%2faccount \
  /realms/gespro/login-actions%2f..%2faccount \
  '/realms/gespro/login-actions/..;/account' \
  /realms/gespro/login-actions/./../../master/ \
  /resources/../realms/gespro/account \
  /resources/..%2frealms/gespro/account \
  /resources/%2e%2e/admin/ \
  /resources/%2e%2e/realms/gespro/protocol/openid-connect/token \
  /realms/gespro/.well-known/openid-configuration/../../account \
  /realms/gespro/protocol/openid-connect/certs/../token \
  /realms/gespro/protocol/openid-connect/certs/..%2ftoken \
  //realms/gespro/account \
  /realms//gespro/account \
  /realms/gespro/./account \
  /REALMS/gespro/account \
  /Realms/Gespro/Login-Actions/../account \
  /realms/gespro/account%00 \
  /realms/gespro/account%20; do
  pedir "$caminho"
  codigo="$(cat "$tmp/c")"
  if grep -q '^UPSTREAM ' "$tmp/b"; then
    recebido="$(sed -n 's/^UPSTREAM //p' "$tmp/b")"
    efectivo="$(normalizar "$recebido")"
    echo "   $caminho → $codigo, upstream recebeu $recebido (≡ $efectivo)"
    na_lista "$efectivo" || falhar "$caminho chegou ao upstream como $efectivo, fora da lista"
  else
    echo "   $caminho → $codigo"
    case "$codigo" in 400|404) ;; *) falhar "$caminho → $codigo (esperado 404 ou 400)" ;; esac
  fi
done

if [ "$falhas" -gt 0 ]; then
  echo "FALHOU: $falhas verificação(ões) da borda" >&2
  exit 1
fi
echo "OK: a borda só deixa passar a lista fechada do #738"
