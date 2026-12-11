#!/usr/bin/env bash
# Arranca / pára o standalone do `next build` para os E2E do CI (#763). Corre a partir de apps/erp.
#
#   scripts/ci-standalone.sh arrancar <log>   # porta 3000, espera /api/ready (120 s)
#   scripts/ci-standalone.sh parar            # termina-o e espera que a porta fique livre
#
# O ambiente do servidor é o do passo que chama (NODE_ENV=production é posto aqui). O standalone
# é o que a imagem corre (Dockerfile): server.js + .next/static + public. HOSTNAME "::" como na
# imagem (dual-stack).
set -euo pipefail

URL=http://localhost:3000

case "${1:-}" in
  arrancar)
    log="${2:?uso: ci-standalone.sh arrancar <ficheiro-de-log>}"
    destino=.next/standalone/apps/erp
    if [ ! -d "$destino/.next/static" ]; then
      cp -r .next/static "$destino/.next/static"
      if [ -d public ]; then cp -r public "$destino/"; fi
    fi
    (cd .next/standalone && NODE_ENV=production PORT=3000 HOSTNAME='::' \
      nohup node apps/erp/server.js > "$log" 2>&1 &)
    for _ in $(seq 1 60); do
      if curl -sf "$URL/api/ready" > /dev/null; then echo "ERP pronto ($URL)"; exit 0; fi
      sleep 2
    done
    cat "$log"
    echo "::error::o standalone não ficou pronto em /api/ready"
    exit 1
    ;;
  parar)
    pkill -f 'node apps/erp/server.js' || true
    for _ in $(seq 1 30); do
      if ! curl -s -o /dev/null "$URL/api/health"; then echo "ERP parado"; exit 0; fi
      sleep 1
    done
    echo "::error::o standalone não parou em 30 s"
    exit 1
    ;;
  *)
    echo "uso: ci-standalone.sh arrancar <log> | parar" >&2
    exit 2
    ;;
esac
