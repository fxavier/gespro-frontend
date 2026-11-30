# Handoff — spec 26, nó 1.5 (pipelines por módulo)

Contrato aprovado no checkpoint 3 e implementado: `createSafeAction`, `withApi` e `exigirPermissaoPagina` decidem pela
permissão efectiva (papel ∩ módulo). Ordem: sessão → sem tenant → papel → módulo (MODULO_DESLIGADO /
MODULO_INDISPONIVEL / MODULO_EM_LEITURA, 403) → Leitura do tenant (inalterada) → handler com `ctx.permissions`
efectivo → marcação de «já usado» depois do sucesso (escrita com `revalidate`, módulo ACTIVO, ainda não usado).

- Opções novas: `modulo` (actions sem `permission`) e `encerramento: true` (as 7 acções do catálogo).
- `withApi`: em LEITURA do módulo, GET passa sempre.
- Páginas: o módulo da página deriva-se da permissão da rota (`moduloDaPermissao(permissaoDaRota(rota))`), não do
  prefixo. `<ModuloNaoActivo>` mostra o caminho para `/definicoes/modulos` só a quem tem
  `core_tenancy:modulos:configurar` (a página chega no 1.8).
- Rotas novas no `PERMISSAO_POR_ROTA` com layout próprio: `/contabilidade/reconciliacao` e as quatro de ATIVOS.
- Tranca partilhada `pg_advisory_xact_lock_shared(hashtext('modulos:'||tenantId))` em `caixaService.abrirSessao`,
  `reservarStock` e `abrirPeriodo` — fecha a dívida 1 do handoff 1.4.

## Invariante de trancas (escrito no código)

A tx que segura a advisory EXCLUSIVA (ligar/desligar) só faz SELECT simples e escreve em `ModuloTenant`; nunca espera
por linhas de negócio. É isso que torna seguro tomar a partilhada a meio de uma tx que já trancou
`Encomenda`/`OrdemProducao` (`reservarStock`). Ordem: `Encomenda/OrdemProducao → advisory modulos (partilhada) →
SaldoStock`. **Para o 1.14:** acrescentar esta ordem ao CLAUDE.md («Trancas nas transições»).

## Dívida

1. A marcação de «já usado» corre como `void` depois da resposta (o `after()` do Next não corre fora de um pedido real,
   e os testes de integração chamam a action directamente); erro logado com `requestId`, nunca falha a action.
2. `contextoModulos`: 3 queries em 2 idas por Server Action/Route Handler; `React.cache` só memoiza dentro de um render
   RSC. Medir no k6 (1.14) antes de pensar em cache (ADR-0014).
3. Suite unitária: `test/setup-unit-modulos.ts` dobra o estado (tudo ACTIVO). Um teste unitário que precise do estado
   real faz `vi.unmock`; o comportamento por módulo prova-se no oráculo de integração `modulos-pipeline-26`.
4. Violações do gate que ainda restam (1.6/1.7/1.9): leituras directas da sessão em páginas, hooks e layouts; 4 actions
   sem `permission` nem `modulo`; 5 crons sem `MODULO`; lacuna `conta-pagar` sem `caixa:operar`.

## Prova

Oráculo 1.5-v (83be17fc, 59e23784) sem alterações do autor: 50/50; serviço 38/38; **suite de integração inteira 161/161
ficheiros (1660 testes)**; unitária só com as 4 golden pré-existentes (resíduos da base local). Revisão em dois eixos:
0 BLOCKER, 2 MAJOR corrigidos. `tsc`, `eslint` e `pnpm gates` limpos.
