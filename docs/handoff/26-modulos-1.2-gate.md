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
[CRON_SEM_MODULO] Cron 'abrir-exercicio' não declara export const MODULO com código válido
[CRON_SEM_MODULO] Cron 'expirar-registos-nao-verificados' não declara export const MODULO com código válido
[CRON_SEM_MODULO] Cron 'expirar-trials' não declara export const MODULO com código válido
[CRON_SEM_MODULO] Cron 'reconciliar-identidades' não declara export const MODULO com código válido
[CRON_SEM_MODULO] Cron 'transporte-alertas' não declara export const MODULO com código válido
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/caixa/[id]/_components/sessao-com-acoes.ts — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/caixa/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/compras/configuracoes/circuitos-aprovacao/[id]/editar/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/compras/configuracoes/circuitos-aprovacao/novo/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/compras/configuracoes/circuitos-aprovacao/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/compras/cotacoes/[id]/adjudicar/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/compras/cotacoes/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/compras/cotacoes/[id]/resposta/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/compras/pedidos/[id]/cancelar/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/compras/pedidos/[id]/fechar/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/compras/pedidos/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/compras/pedidos/[id]/receber/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/compras/requisicoes/[id]/converter/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/compras/requisicoes/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/compras/requisicoes/[id]/rejeitar/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/contabilidade/configuracoes/meios-pagamento-pos/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/contabilidade/configuracoes/naturezas-nota-debito/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/contabilidade/configuracoes/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/contabilidade/dfc/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/contabilidade/exercicios/_lib/acesso.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/contabilidade/fluxo-caixa/rubricas/_components/acesso.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/contabilidade/lancamentos/_lib/acesso.ts — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/contabilidade/reconciliacao/regras/_components/acesso.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/faturacao/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/faturacao/_components/acesso-documento.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/faturacao/cotacoes/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/faturacao/cotacoes/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/faturacao/nota-credito/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/faturacao/proforma/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/faturacao/proforma/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/faturacao/series/_components/acesso.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/fornecedores/contas-pagar/nova/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/fornecedores/contas-pagar/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/inventario/amortizacao/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/layout.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/producao/estrutura/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/producao/ordens/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/producao/ordens/[id]/registar-consumo/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/producao/ordens/[id]/reprovar-qualidade/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/producao/roteiros/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/produtos/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/projetos/lista/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/projetos/tarefas/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/projetos/timesheet/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/rh/ausencias/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/rh/colaboradores/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/rh/ferias/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/rh/payroll/folhas/[id]/pagar/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/tickets/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/vendas/comissoes/[id]/cancelar/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/vendas/comissoes/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/vendas/vendedores/[id]/editar/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/(dashboard)/vendas/vendedores/[id]/page.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/app/dashboard/layout.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/hooks/usePermissions.ts — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/lib/api/with-api.ts — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/lib/auth-context.tsx — usa permissoesEfectivas()
[LEITURA_DIRECTA_SESSAO] Leitura directa de .permissions em src/server/safe-action.ts — usa permissoesEfectivas()
[ACTION_SEM_PERMISSAO_NEM_MODULO] src/server/actions/notificacoes.actions.ts:24 marcarNotificacaoLida — sem 'permission', 'plataforma: true' ou 'modulo' válido
[ACTION_SEM_PERMISSAO_NEM_MODULO] src/server/actions/notificacoes.actions.ts:38 marcarTodasNotificacoesLidas — sem 'permission', 'plataforma: true' ou 'modulo' válido
[ACTION_SEM_PERMISSAO_NEM_MODULO] src/server/actions/notificacoes.actions.ts:48 actualizarPreferenciaNotificacao — sem 'permission', 'plataforma: true' ou 'modulo' válido
[ACTION_SEM_PERMISSAO_NEM_MODULO] src/server/actions/verificacao-email.actions.ts:28 reenviarVerificacaoEmail — sem 'permission', 'plataforma: true' ou 'modulo' válido
[ENCERRAMENTO_INEXISTENTE] Acção de encerramento 'cancelarOrdemProducao' do módulo 'PRODUCAO' não existe como export const createSafeAction
[PRECONDICAO_SEM_FUNCAO] Módulo 'CAIXA' tem pré-condições mas src/server/services/plataforma/modulos.service.ts não existe
[PRECONDICAO_SEM_FUNCAO] Módulo 'VENDAS_POS' tem pré-condições mas src/server/services/plataforma/modulos.service.ts não existe
[PRECONDICAO_SEM_FUNCAO] Módulo 'TESOURARIA' tem pré-condições mas src/server/services/plataforma/modulos.service.ts não existe
[PRECONDICAO_SEM_FUNCAO] Módulo 'PRODUCAO' tem pré-condições mas src/server/services/plataforma/modulos.service.ts não existe
```

## Limites conhecidos do gate

- Deteção por texto: um alias (`const u = session.user; u.permissions`) não é apanhado: só `user`, `session.user` e desestruturação a partir de `session`/`.user`. Nomes arbitrários escapam; a defesa em profundidade é a revisão.
- Exige Node ≥ 22.18 (import() de .ts sem flag).
