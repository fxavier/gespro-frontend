#!/bin/sh
# Ensaio local da cópia lógica (#716), sem Railway nem AWS: prova a volta
# completa copiar → bucket com Object Lock → restaurar numa base vazia.
#
#   1. Postgres 17 de origem (a do compose) com duas bases e dados conhecidos;
#   2. MinIO com um bucket com Object Lock (GOVERNANCE, 1 dia);
#   3. `copiar` (a imagem do serviço) → duas cópias cifradas no bucket, cada
#      uma com retenção (a política IAM «só escreve» prova-se no
#      `terraform test` do storage-prod, não aqui);
#   4. uma chave privada errada não decifra a cópia;
#   5. `restaurar erp-db ultima` numa base vazia → os mesmos dados da origem.
# No fim apaga contentores, rede e imagem. Da raiz:
#   sh infra/railway/copia-bd/ensaio-local.sh
set -eu

raiz="$(cd "$(dirname "$0")/../../.." && pwd)"
id="copia-bd-ensaio-$$"
rede="$id-rede"
img="gespro-copia-bd:ensaio"
minio="cgr.dev/chainguard/minio@sha256:2ef0154c31a4a98c80a338a39776e8797c13068bcfd9313fa77b8de95584fae5"
senha="$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
bucket="gespro-copias-bd-ensaio"

limpar() {
  docker rm -f "$id-origem" "$id-destino" "$id-s3" >/dev/null 2>&1 || true
  docker network rm "$rede" >/dev/null 2>&1 || true
  [ -n "${MANTER_IMAGENS:-}" ] || docker rmi "$img" >/dev/null 2>&1 || true
}
trap limpar EXIT INT TERM
falhar() { echo "FALHOU: $*" >&2; exit 1; }

echo "== build"
docker build -q -t "$img" "$raiz/infra/railway/copia-bd" >/dev/null

echo "== origem, destino e S3"
docker network create "$rede" >/dev/null
for n in origem destino; do
  docker run -d --name "$id-$n" --network "$rede" --network-alias "$n" \
    -e POSTGRES_USER=gespro -e POSTGRES_PASSWORD="$senha" -e POSTGRES_DB=gespro \
    postgres:17-alpine >/dev/null
done
docker run -d --name "$id-s3" --network "$rede" --network-alias s3 --user 0:0 \
  -e MINIO_ROOT_USER=ensaio -e MINIO_ROOT_PASSWORD="$senha" "$minio" server /data >/dev/null

psql() { # <contentor> <base> <sql>
  docker exec "$1" psql -v ON_ERROR_STOP=1 -qtAX -U gespro -d "$2" -c "$3"
}
for n in origem destino; do
  i=0; until docker exec "$id-$n" pg_isready -q -U gespro -d gespro 2>/dev/null; do
    i=$((i + 1)); [ $i -lt 60 ] || falhar "postgres $n não arrancou"; sleep 1
  done
done
psql "$id-origem" gespro "CREATE DATABASE keycloak"
psql "$id-origem" gespro "CREATE TABLE fatura (id int PRIMARY KEY, total numeric(14,2) NOT NULL);
  INSERT INTO fatura SELECT g, g * 1.25 FROM generate_series(1, 5000) g;"
psql "$id-origem" keycloak "CREATE TABLE user_entity (id text PRIMARY KEY); INSERT INTO user_entity VALUES ('u1'), ('u2');"
esperado="$(psql "$id-origem" gespro "SELECT count(*) || ':' || sum(total) FROM fatura")"

# Correr a imagem com o ambiente do serviço (credenciais do MinIO).
correr() {
  docker run --rm --network "$rede" \
    -e AWS_ACCESS_KEY_ID=ensaio -e AWS_SECRET_ACCESS_KEY="$senha" -e AWS_REGION=eu-west-1 \
    -e S3_ENDPOINT=http://s3:9000 -e COPIAS_S3_BUCKET="$bucket" "$@"
}
i=0; until correr "$img" aws --endpoint-url=http://s3:9000 s3api list-buckets >/dev/null 2>&1; do
  i=$((i + 1)); [ $i -lt 60 ] || falhar "MinIO não arrancou"; sleep 1
done
correr "$img" sh -c "aws --endpoint-url=http://s3:9000 s3api create-bucket --bucket $bucket --object-lock-enabled-for-bucket >/dev/null &&
  aws --endpoint-url=http://s3:9000 s3api put-object-lock-configuration --bucket $bucket \
    --object-lock-configuration '{\"ObjectLockEnabled\":\"Enabled\",\"Rule\":{\"DefaultRetention\":{\"Mode\":\"GOVERNANCE\",\"Days\":1}}}'"

echo "== chaves age (descartáveis)"
chaves="$(correr "$img" age-keygen 2>/dev/null)"
privada="$(printf '%s\n' "$chaves" | grep '^AGE-SECRET-KEY-')"
publica="$(printf '%s\n' "$chaves" | sed -n 's/^# public key: //p')"
[ -n "$privada" ] && [ -n "$publica" ] || falhar "age-keygen"

echo "== copiar"
correr -e AGE_RECIPIENT="$publica" \
  -e ERP_DATABASE_URL="postgres://gespro:$senha@origem:5432/gespro" \
  -e KEYCLOAK_DATABASE_URL="postgres://gespro:$senha@origem:5432/keycloak" \
  "$img" copiar
for b in erp-db keycloak-db; do
  chave="$(correr "$img" aws --endpoint-url=http://s3:9000 s3 ls "s3://$bucket/$b/" | awk '{print $4}' | tail -1)"
  [ -n "$chave" ] || falhar "sem cópia de $b"
  modo="$(correr "$img" aws --endpoint-url=http://s3:9000 s3api get-object-retention \
    --bucket "$bucket" --key "$b/$chave" --query Retention.Mode --output text)"
  [ "$modo" = GOVERNANCE ] || falhar "$b/$chave sem retenção (Object Lock: $modo)"
done

echo "== sem a chave privada, a cópia não se lê"
outra="$(correr "$img" age-keygen 2>/dev/null | grep '^AGE-SECRET-KEY-')"
if correr -e AGE_IDENTITY="$outra" "$img" restaurar erp-db ultima \
    "postgres://gespro:$senha@destino:5432/gespro" >/dev/null 2>&1; then
  falhar "uma chave errada decifrou a cópia"
fi

echo "== restaurar erp-db numa base vazia"
inicio="$(date +%s)"
correr -e AGE_IDENTITY="$privada" "$img" restaurar erp-db ultima "postgres://gespro:$senha@destino:5432/gespro"
obtido="$(psql "$id-destino" gespro "SELECT count(*) || ':' || sum(total) FROM fatura")"
[ "$obtido" = "$esperado" ] || falhar "restauro diverge: origem $esperado, restaurado $obtido"

echo "ok: cópia cifrada e retida das duas bases; restauro igual à origem ($obtido) em $(( $(date +%s) - inicio )) s"
