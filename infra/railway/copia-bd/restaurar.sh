#!/bin/sh
# Restaura uma cópia lógica do bucket de cópias numa base VAZIA (#716).
#
# Uso: restaurar <erp-db|keycloak-db> <instante|ultima> <url-da-base-destino>
#   ex.: restaurar erp-db ultima postgres://…/restauro
#
# Nunca contra a base em produção: o destino é uma base nova (um `postgres()`
# novo no Railway, ou local), e trocar é o mesmo passo do PITR (runbook
# restauro-bd §Produção). Precisa de:
#   AGE_IDENTITY     — a chave PRIVADA do age (fora do Railway; [HUMANO]);
#   COPIAS_S3_BUCKET, AWS_REGION e uma credencial com s3:GetObject/ListBucket
#                      (não a do serviço `copia-bd`, que só escreve);
#   S3_ENDPOINT      — opcional, só no ensaio local.
set -eu
set -o pipefail

BASE="${1:?uso: restaurar <erp-db|keycloak-db> <instante|ultima> <url-destino>}"
QUAL="${2:?}"
DESTINO="${3:?}"
: "${AGE_IDENTITY:?chave privada do age em falta}" "${COPIAS_S3_BUCKET:?}"
s3() { aws ${S3_ENDPOINT:+--endpoint-url=$S3_ENDPOINT} "$@"; }

if [ "$QUAL" = ultima ]; then
  QUAL="$(s3 s3 ls "s3://$COPIAS_S3_BUCKET/$BASE/" | awk '{print $4}' | sort | tail -1)"
  QUAL="${QUAL%.dump.age}"
  [ -n "$QUAL" ] || { echo "[restaurar] nenhuma cópia em $BASE/" >&2; exit 1; }
fi
chave="$BASE/$QUAL.dump.age"

umask 077
identidade="$(mktemp)"
trap 'rm -f "$identidade"' EXIT INT TERM
printf '%s\n' "$AGE_IDENTITY" >"$identidade"

inicio="$(date +%s)"
s3 s3 cp "s3://$COPIAS_S3_BUCKET/$chave" - --only-show-errors \
  | age --decrypt --identity "$identidade" \
  | pg_restore --no-owner --no-acl --exit-on-error --dbname="$DESTINO"
echo "[restaurar] $chave restaurada em $(( $(date +%s) - inicio )) s"
