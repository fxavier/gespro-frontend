# Handoff — spec 26, nó 1.4 (serviço de módulos)

Entregue: `src/server/modulos/permissoes-efectivas.ts` (`eLeituraPermissao`, `permissoesEfectivas`),
`src/server/modulos/estado.ts` (`lerEntradasEstado(tenantId, db?)`, `estadoDoTenant` com `React.cache`),
`src/server/services/plataforma/modulos.service.ts` (`listarModulosDoTenant`, `ligarModulo`, `desligarModulo`,
`marcarModuloUsado`, `PRE_CONDICOES_DESLIGAR`), action `cancelarOrdemProducao` (`producao:anular`, só → CANCELADA),
`ModuloTenant` em `AUDIT_MODELS`.

Decisões do orquestrador e humanas fixadas no oráculo (cabeçalho de `test/integration/modulos-servico-26.test.ts`):
sufixos de leitura = ver, leitura, read, exportar, listar; tenant sem Assinatura = direito a todos (ADR §2, decisão
humana); dependentes avaliados antes das pré-condições e listados de forma transitiva; códigos fora do catálogo
(incluindo nomes do protótipo) → `MODULO_DESCONHECIDO`; ligar/desligar idempotentes, sem AuditLog em no-op;
o «motivo» opcional fica fora da Fase 1 (não há coluna).

Trancas: ligar e desligar correm numa só transacção cujo primeiro passo é
`pg_advisory_xact_lock(hashtext('modulos:' || tenantId))`. Não há ciclo com as trancas existentes (a tx só faz
SELECT simples nas tabelas das pré-condições).

## Dívida (por ordem de importância)

1. **1.5 — fechar a janela da pré-condição.** Uma sessão de caixa, reserva de stock ou período de reconciliação
   aberto ENTRE a verificação e o commit do desligar deixa o módulo desligado com trabalho em curso. Fecho: o
   pipeline (`createSafeAction`/`withApi`), para actions de módulos com `preCondicoesDesligar`, e o escritor de
   `primeiraActivacaoEm`, tomam `pg_advisory_xact_lock_shared(hashtext('modulos:' || tenantId))` dentro da tx do
   handler. `FOR SHARE` não trava phantoms e `SERIALIZABLE` só de um lado não serve.
2. `marcarModuloUsado` não está sob a advisory lock: um primeiro desligar concorrente com a primeira escrita do
   módulo pode dar P2002 (janela de microssegundos; fecha com o ponto 1).
3. `estadoDoTenant` é memoizado por pedido: uma action que desligue e leia o estado no MESMO pedido vê o anterior.
   Relevante para o 1.8.
4. `exigirModuloActivo`/`moduloActivo` (design §4) ainda não existem — 1.5/1.9.

## Prova

Oráculo 1.4-v (003d1ecb, 297d6622) sem alterações do autor: 30/30 unitários, 38/38 integração (Testcontainers),
incluindo corridas deterministas no molde `caixa-fecho-tranca-558` e marcação tudo-ou-nada com trigger. Revisão em dois
eixos: 1.ª volta REJEITADA (1 BLOCKER, 3 MAJOR), re-revisão APROVADA (0/0). `tsc` e `eslint` limpos.
