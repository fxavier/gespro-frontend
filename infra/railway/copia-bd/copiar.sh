#!/bin/sh
# Cópia lógica de `erp-db` e `keycloak-db` para o bucket S3 de cópias, fora do
# Railway (#716). Uma corrida por dia (cron do serviço `copia-bd`); termina.
#
#   pg_dump -Fc  →  age (chave pública)  →  s3://$COPIAS_S3_BUCKET/<base>/<instante>.dump.age
#
# O bucket tem Object Lock (Terraform storage-prod): a credencial deste serviço
# só escreve — nem ela nem ninguém com acesso ao Railway apaga uma cópia antes do
# fim da retenção. Cifrada com `age`: a chave privada nunca está no Railway.
# Só depois das DUAS cópias bate no monitor externo (COPIAS_HEARTBEAT_URL): falta
# de batimento = a cópia falhou ou não correu (runbook deploy-railway §Alertas).
#
# Variáveis: ERP_DATABASE_URL, KEYCLOAK_DATABASE_URL, COPIAS_S3_BUCKET,
# AGE_RECIPIENT, AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY;
# opcionais COPIAS_HEARTBEAT_URL e S3_ENDPOINT (só o ensaio local, MinIO).
set -eu
set -o pipefail

: "${ERP_DATABASE_URL:?}" "${KEYCLOAK_DATABASE_URL:?}" "${COPIAS_S3_BUCKET:?}" "${AGE_RECIPIENT:?}"
INSTANTE="$(date -u '+%Y%m%dT%H%M%SZ')"

copiar() { # <nome> <url>
  chave="$1/$INSTANTE.dump.age"
  inicio="$(date +%s)"
  pg_dump --format=custom --no-owner --no-acl --dbname="$2" \
    | age --recipient "$AGE_RECIPIENT" \
    | aws ${S3_ENDPOINT:+--endpoint-url=$S3_ENDPOINT} s3 cp - "s3://$COPIAS_S3_BUCKET/$chave" \
        --checksum-algorithm CRC32 --only-show-errors
  echo "[copia-bd] $INSTANTE $chave ok em $(( $(date +%s) - inicio )) s"
}

copiar erp-db "$ERP_DATABASE_URL"
copiar keycloak-db "$KEYCLOAK_DATABASE_URL"

if [ -n "${COPIAS_HEARTBEAT_URL:-}" ]; then
  curl --silent --show-error --fail --max-time 30 --retry 3 "$COPIAS_HEARTBEAT_URL" >/dev/null \
    || echo "[copia-bd] $INSTANTE batimento não entregue" >&2
fi
