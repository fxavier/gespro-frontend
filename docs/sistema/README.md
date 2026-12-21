# Manual técnico — GestPro ERP

Para engenheiros que vão manter, operar ou integrar com o GestPro. Descreve o sistema **tal como está**
em `origin/main` (estado de cada capítulo no seu cabeçalho); o racional de cada decisão vive nos
[ADRs](../decisions/README.md) e as regras normativas de código em [`CLAUDE.md`](../../CLAUDE.md) e
`.claude/skills/*`.

| # | Capítulo | Responde a |
|---|---|---|
| 1 | [Visão geral](01-visao-geral.md) | O que é, números, estado de produção (Railway, ADR-0050), diagrama de contexto, stack e versões, casos de uso |
| 2 | [Arquitectura](02-arquitectura.md) | Monólito modular, camadas, fluxo de dados, contratos entre domínios, padrões transversais (tenant, Decimal, séries, trancas), UI, gates |
| 3 | [Domínios e dados](03-dominios-e-dados.md) | Mapa de domínios e modelos, invariantes (tenant, dinheiro, séries, ciclo contabilístico e encerramento, estados, planos) |
| 4 | [Segurança e identidade](04-seguranca-e-identidade.md) | Keycloak e login, sessão, RBAC, administrador de plataforma, isolamento, Leitura, defesas HTTP, auditoria, riscos |
| 5 | [API HTTP](05-api.md) | Route handlers, envelopes, erros, autenticação, rate-limit, Server Actions |
| 6 | [Operação](06-operacao.md) | Ambiente de referência, produção no Railway e deploy, configuração, cron, observabilidade/SLO, continuidade, runbooks, IaC, CI |
| 7 | [Desenvolvimento](07-desenvolvimento.md) | Arranque, estrutura, verificação, convenções, receita de funcionalidade, migrações |
| 8 | [Lacunas conhecidas](08-lacunas-conhecidas.md) | O que está partido ou incompleto hoje, por gravidade |

Diagramas (fonte `.drawio`, exportações `.png`/`.svg`): [`../diagramas/`](../diagramas/). A pasta antiga
`../diagrams/` fica como histórico.

Manual para utilizadores finais: [`../manual/`](../manual/README.md).

## Versão em PDF

`GestPro-Manual-Tecnico.pdf` (nesta pasta) junta os oito capítulos e os diagramas num único ficheiro para
handover e revisão. Gera-se a partir destes Markdown — nunca se edita à mão:

```bash
python3 docs/manual/tools/build_pdf.py --manual tecnico   # mesmas dependências do manual de utilizador
```

## Versão HTML

`site/` (nesta pasta) é o mesmo manual como site navegável: uma página por capítulo, índice lateral, «Nesta página»,
pesquisa e tema escuro. Abre-se directamente no browser (`site/index.html`, funciona em `file://`) ou serve-se como
estático. Gera-se a partir destes Markdown — nunca se edita à mão:

```bash
python3 docs/sistema/tools/build_site.py   # requer: pip install markdown-it-py
```

## Manutenção

[ADR-0023 §4](../decisions/ADR-0023-governacao-documentacao.md): regenerado a cada fecho de *wave*. Uma
alteração de arquitectura que contradiga estes capítulos entre *waves* obriga a nota datada em
[`status.md`](../status.md). Se um capítulo contradisser o código, o código ganha.
