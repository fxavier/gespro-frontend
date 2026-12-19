#!/bin/sh
# Cria o bucket de uploads no arranque da pilha (task 1.4) e activa o
# versionamento de objectos (ADR-0020: um apagamento indevido não é irreversível).
#
# Idempotente: `mc mb --ignore-existing` e `mc version enable` podem correr
# em cada arranque. Corre como serviço one-shot `minio-init`.
set -eu

: "${MINIO_ROOT_USER:?MINIO_ROOT_USER em falta}"
: "${MINIO_ROOT_PASSWORD:?MINIO_ROOT_PASSWORD em falta}"
: "${S3_BUCKET:=gespro-uploads}"
# Documentos pessoais (colaborador, motorista) num bucket próprio (#834, ADR-0056 §2).
: "${S3_PESSOAL_BUCKET:=gespro-pessoal}"

echo "[minio-init] A aguardar o MinIO..."
i=0
until mc alias set local http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -ge 30 ] && echo "[minio-init] MinIO não respondeu" && exit 1
  sleep 2
done

for b in "${S3_BUCKET}" "${S3_PESSOAL_BUCKET}"; do
  mc mb --ignore-existing "local/${b}"
  mc version enable "local/${b}"
done

echo "[minio-init] OK — buckets '${S3_BUCKET}' e '${S3_PESSOAL_BUCKET}' criados, versionamento activo."
mc ls local
