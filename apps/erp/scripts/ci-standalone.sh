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
PIDFILE="${RUNNER_TEMP:-/tmp}/erp-standalone.pid"

case "${1:-}" in
  arrancar)
    log="${2:?uso: ci-standalone.sh arrancar <ficheiro-de-log>}"
    destino=.next/standalone/apps/erp
    if [ ! -d "$destino/.next/static" ]; then
      cp -r .next/static "$destino/.next/static"
      if [ -d public ]; then cp -r public "$destino/"; fi
    fi
    # Sem subshell: o `$!` tem de ser o PID do próprio node (num `( … & )` era o da subshell, e
    # matá-la deixava o node vivo). O `pkill -f` também não serve: o Next muda o `process.title`
    # para `next-server`, e a linha de comando deixa de dizer `server.js`.
    log="$(cd "$(dirname "$log")" && pwd)/$(basename "$log")"
    pushd .next/standalone > /dev/null
    NODE_ENV=production PORT=3000 HOSTNAME='::' nohup node apps/erp/server.js > "$log" 2>&1 &
    echo $! > "$PIDFILE"
    popd > /dev/null
    for _ in $(seq 1 60); do
      if curl -sf "$URL/api/ready" > /dev/null; then echo "ERP pronto ($URL)"; exit 0; fi
      sleep 2
    done
    cat "$log"
    echo "::error::o standalone não ficou pronto em /api/ready"
    exit 1
    ;;
  parar)
    # Pelo PID gravado no arranque (#763). O Next só sai ao SIGTERM
    # depois de fechar as ligações abertas: ao fim de 10 s, SIGKILL.
    pid="$(cat "$PIDFILE" 2>/dev/null || true)"
    if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; fi
    for i in $(seq 1 30); do
      if ! curl -s -o /dev/null "$URL/api/health"; then echo "ERP parado"; rm -f "$PIDFILE"; exit 0; fi
      if [ "$i" = 10 ]; then
        echo "::warning::o standalone não saiu ao SIGTERM em 10 s — SIGKILL"
        if [ -n "$pid" ]; then kill -9 "$pid" 2>/dev/null || true; fi
        # Rede de segurança: quem estiver a ouvir na porta 3000.
        fuser -k -9 3000/tcp 2>/dev/null || true
      fi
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
