# Handoff — spec 26, nó 1.2 (gate-modulos)

Saída do `node scripts/gate-modulos.mjs` sobre a árvore real (branch `feat/26-gate-modulos`, 2026-11-30). **Não corrigidas neste nó** — são o âmbito do nó 1.6 (ou desaparecem com o 1.4/1.9, quando indicado).

| Código | N.º | Fecha em |
|---|---|---|
| `LEITURA_DIRECTA_SESSAO` | 58 | 1.5 (pipelines: `safe-action.ts`, `with-api.ts`) e 1.6/1.7 (páginas, `usePermissions`, `auth-context`, layouts) |
| `CRON_SEM_MODULO` | 5 | 1.9 |
| `ACTION_SEM_PERMISSAO_NEM_MODULO` | 4 | 1.6 (`notificacoes.actions.ts` ×3, `verificacao-email.actions.ts` ×1 → `modulo: 'NUCLEO'`) |
| `PRECONDICAO_SEM_FUNCAO` | 4 | 1.4 (`modulos.service.ts`) |
| `ENCERRAMENTO_INEXISTENTE` | 1 | 1.4 (`cancelarOrdemProducao`) |

Fora do gate e também do 1.6: a lacuna `conta-pagar.service` sem `caixa:operar` no numerário (ADR §1).

## Linha a linha

```
```

## Limites conhecidos do gate

- Deteção por texto: um alias (`const u = session.user; u.permissions`) não é apanhado: só `user`, `session.user` e desestruturação a partir de `session`/`.user`. Nomes arbitrários escapam; a defesa em profundidade é a revisão.
- Exige Node ≥ 22.18 (import() de .ts sem flag).
