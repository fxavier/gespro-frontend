# Cópia lógica diária das duas bases para fora do Railway (#716, ADR-0020 §2).
# Serviço cron `copia-bd` (infra/railway/servicos.ts); a mesma imagem restaura.
# Contexto de build: esta pasta (Root Directory `infra/railway/copia-bd`).
#
# pg_dump 18: lê servidores 18 e anteriores (o `postgres()` do Railway).
FROM postgres:18-alpine
RUN apk add --no-cache aws-cli age curl ca-certificates
COPY copiar.sh /usr/local/bin/copiar
COPY restaurar.sh /usr/local/bin/restaurar
RUN chmod 0755 /usr/local/bin/copiar /usr/local/bin/restaurar
USER postgres
WORKDIR /tmp
ENTRYPOINT []
CMD ["copiar"]
