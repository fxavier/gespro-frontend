# 3. Domínios e dados

> **Estado a 2026-10-24** — `origin/main` em `c00b3e28`. Contagens de `prisma/schema/*.prisma`.

Vocabulário: [`CONTEXT.md`](../../CONTEXT.md) é o glossário canónico. Convenções de modelação
normativas: [`prisma-conventions`](../../.claude/skills/prisma-conventions/SKILL.md); fixar vocabulário
antes de modelar: [`domain-modeling`](../../.claude/skills/domain-modeling/SKILL.md). Mapa histórico de
propriedade de entidades e conflitos arbitrados:
[`handoff/00-mapa-entidades-conflitos.md`](../handoff/00-mapa-entidades-conflitos.md).

## Mapa de domínios

192 modelos em 10 ficheiros de schema (`schema.prisma` só tem o gerador e o datasource).

| WS | Schema (modelos) | Serviços | Modelos principais | Contratos que expõe |
|---|---|---|---|---|
| — Fundação | `tenant.prisma` (1), `auth.prisma` (6) | `plataforma/` | Tenant · User, Role, Permission, UserRole, RolePermission, AuditLog | — |
| A — Inventário | `inventario.prisma` (19) | `inventario/` | Produto, CategoriaProduto, VarianteProduto, Localizacao, MovimentoStock, SaldoStock, ReservaStock, ContagemStock · Ativo, MovimentacaoAtivo, ManutencaoAtivo, PecaManutencao, AmortizacaoCalculo, InventarioFisico | `entradaStock`, `baixarStock`, `reservarStock`, `confirmarConsumoStock`, `libertarStock` |
| B — Compras | `compras.prisma` (27) | `compras/` | Fornecedor, RequisicaoCompra, ConfiguracaoWorkflow/NivelAprovacao/AprovadorNivel, Cotacao, PedidoCompra, RecebimentoCompra, ContaPagar, Pagamento · Servico, AgendamentoServico, ContratoServico | — |
| C — Comercial | `comercial.prisma` (18) | `comercial/` | Cliente, SessaoPOS, Venda, ItemVenda, PagamentoVenda, HistoricoEstadoVenda, Encomenda, Devolucao, Troca, Vendedor, RegraComissao, Comissao | — |
| D — Finanças | `financas.prisma` (34) | `financas/` | **Contabilidade:** ContaPGC, Diario, CentroCusto, ExercicioContabil, PeriodoContabil, ReaberturaPeriodo, Lancamento, PartidaLancamento, ApuramentoIva, LinhaApuramentoIva · **Encerramento:** EncerramentoExercicio, ReaberturaExercicio, AplicacaoResultado · **Faturação:** SerieDocumento, Fatura, NotaCredito, NotaDebito, ContaNaturezaNotaDebito, Proforma, CotacaoComercial (+ linhas) · **Caixa/POS:** TerminalPOS, SessaoCaixa, MovimentoCaixa, ContaMeioPagamentoPOS · **Tesouraria/DFC:** ContaBancaria, CompromissoTesouraria, RubricaFluxoCaixa, MapeamentoContaFluxo, VersaoMapeamentoFluxo | `registarLancamentoContabilistico`, `proximoNumeroSerie`, `emitirDocumentoEmTx`, `emitirNotaCreditoEmTx`, `registarMovimentoCaixa` |
| D′ — Reconciliação | `reconciliacao.prisma` (8) | `reconciliacao/` | ImportacaoExtracto, MovimentoBancario, MovimentoContabilistico, CorrespondenciaBancaria (+ linhas), PeriodoReconciliacao, RegraSugestaoLancamento | — |
| E — Pessoas & Projectos | `pessoas-projetos.prisma` (50) | `pessoas-projetos/` | Colaborador, Departamento, Cargo, Ausencia, Ferias, RegistoAssiduidade, Avaliacao, Formacao · FolhaPagamento, LinhaPayroll, Payroll, TabelaINSS, EscalaoIRPS · Vaga, Candidatura · Beneficio · Projeto, TarefaProjeto, Timesheet, Marco, OrcamentoProjeto, RiscoProjeto, RegistoQualidade · CentroTrabalho, EstruturaProduto, Roteiro, OrdemProducao, ConsumoProducao | `linhasPayrollDeBeneficios` |
| F — Operações | `operacoes.prisma` (21) | `operacoes/` | Viatura, Motorista, Rota, PontoEntrega, Entrega, Atividade, Abastecimento · Ticket, CategoriaTicket, EquipeSuporte, BaseConhecimento | — |
| G — Plataforma | `plataforma.prisma` (8) | `plataforma/` | ConfiguracaoFiscal, Notificacao, PreferenciaNotificacao, Assinatura, **Plano**, **AuditoriaPlataforma**, EventoWebhookStripe, ChaveIdempotencia | `estadoDeAcesso()` (em `lib/state-machines.ts`) |

Separação Pessoas/Projectos: [ADR-0025](../decisions/ADR-0025-separacao-dominio-pessoas-projetos.md).
O payroll segue a skill [`fiscalidade-mz`](../../.claude/skills/fiscalidade-mz/SKILL.md) (tabelas por
vigência, cálculo em `Decimal`); tesouraria e DFC seguem
[`fluxo-de-caixa-conventions`](../../.claude/skills/fluxo-de-caixa-conventions/SKILL.md).

> **Domínio orçamental e de financiamentos (ADR-0043 a 0048): não existe no código.** Os seis ADRs
> estão `Proposto` e não há modelo nem serviço correspondente — `OrcamentoProjeto` (Projectos) e o valor
> `FINANCIAMENTO` de um enum de finanças são anteriores e não o implementam.

Núcleo das classes e das relações (FK com `@relation` vs FK escalar entre domínios):

![Classes do núcleo do domínio](../diagramas/05-classes-dominio.png)

## Invariantes de dados

### Multi-tenancy
- Todo o modelo de negócio tem `tenantId`; excepções globais: `Tenant`, `Plano` e
  `AuditoriaPlataforma` (e `EventoWebhookStripe.tenantId` é opcional). A `tenant-extension` injecta o `tenantId` em
  `create`/`findMany`/`count` etc. **`findUnique`/`update`/`delete`/`upsert` não são scoped** — os
  serviços filtram explicitamente (o #550 fechou o último caso conhecido, nas escritas da manutenção de
  activos).
- `tenantId` **nunca** vem do cliente; vem da sessão via contexto. Uma acção de plataforma recusa
  `tenantId` no input.
- Acesso a recurso de outro tenant devolve `NotFoundError` (404), nunca 403.
- Dentro de `prismaBase.$transaction` (cliente cru) e em `$queryRaw` (trancas) o `tenantId` vai à mão
  em todas as escritas e no `WHERE`.
- Chaves de armazenamento de objectos têm prefixo do tenant, verificado na escrita e antes de assinar
  GET/DELETE.

### Dinheiro e documentos
- Dinheiro é sempre `Prisma.Decimal` (`@db.Decimal(18,2)` em valores de negócio). IVA guardado como
  fracção (`0.16`). Desconto de linha nunca excede `quantidade × preço` (validação em
  `lib/validations/faturacao.ts`, #617).
- Documentos transaccionais (facturas emitidas, notas, lançamentos) são **append-only**. Correcções por
  estorno ou nota de crédito/débito, nunca `UPDATE` de valores
  ([ADR-0015](../decisions/ADR-0015-auditoria-documentos-financeiros.md)).
- Quem emite um documento guarda o lançamento que criou (`Fatura.lancamentoId`, notas idem). Sem isso o
  período fica inapurável (`DOCUMENTO_SEM_LANCAMENTO`).
- Documento a **0 %** de IVA é recusado em período com IVA já apurado (#622), como os restantes.
- Soft delete (`deletedAt`) nos modelos que o declaram; a extensão filtra-os nas leituras. O catálogo
  de planos usa `Plano.arquivadoEm` em vez de apagar (FK `Restrict` a partir de `Assinatura`).

### Numeração de documentos
`SerieDocumento` por tenant, **tipo e ano**, com uma só série activa por tipo+ano e `numeroInicial`
configurável (`/faturacao/series`, incluindo criar as séries do ano seguinte).
`proximoNumeroSerie(tx, tipo, ctx, data)` faz `UPDATE … RETURNING` com tranca e devolve
`PREFIXO/ANO/NNNNNN` sem lacunas, dentro da transacção do documento; a data é a **do documento**.
Estender `enum TipoSerieDocumento` exige acrescentar a série a `SERIES_INICIAIS`
(`src/server/provisioning/tenant-bootstrap.ts`) e um `INSERT … SELECT … ON CONFLICT DO NOTHING` na
migração para os tenants existentes.

### Ciclo contabilístico
```mermaid
flowchart LR
  EX[ExercicioContabil<br/>ABERTO → ENCERRADO_PROVISORIO → ENCERRADO] --> P1[PeriodoContabil 1..12<br/>ABERTO / FECHADO]
  EX --> P13[Período 13<br/>apuramento e encerramento]
  P1 --> L[Lancamento + PartidaLancamento<br/>RASCUNHO → LANCADO → ESTORNADO · RASCUNHO → ANULADO]
  P1 -.-> AI[ApuramentoIva]
  P13 -.-> AR[AplicacaoResultado 88 → 59<br/>no exercício seguinte]
  EX -.abertura automática.-> AB[Diário AB do ano seguinte<br/>classes 1–5 e 8]
```
- Cada `Lancamento` tem `periodoId` obrigatório, resolvido por `periodoFiscalDe(data)` em
  `Africa/Maputo`. Só `criarLancamento`/`registarLancamentoContabilistico` escrevem lançamentos
  (`gate-periodo`); recusam períodos fechados. Rascunhos editam-se e anulam-se (`ANULADO`, com
  `motivoAnulacao`, #137) — ficam com número e sem efeito.
- `fecharPeriodo` verifica as pré-condições sob tranca (`FOR SHARE` na escrita, `FOR UPDATE` no fecho)
  e devolve **todos** os impedimentos de uma vez. Reabertura regista `ReaberturaPeriodo`.
- **Encerramento do exercício** (`financas/encerramento-exercicio.service.ts`,
  [ADR-0035](../decisions/ADR-0035-encerramento-exercicio.md)): `encerrarExercicio` (provisório: três
  lançamentos no período 13 e fotografia dos mapas), `reabrirExercicio` (regista `ReaberturaExercicio`),
  `encerrarExercicioDefinitivo` (terminal) e arquivo dos mapas em PDF no armazenamento. Só o ADMIN.
  `EM_ENCERRAMENTO` existe no enum mas não se usa. Diários `EN`/`AB` são reservados. A aplicação do
  resultado (`aplicacao-resultado.service.ts`) move 88 → 59 na data da deliberação.
- Leitores **por datas** (DRE, razão, DFC, projecção) excluem período 13 e abertura automática
  (`fora-de-fecho-e-abertura.ts`); as vistas **por período** usam o AB.
- Mapas filtram por `FILTRO_LANCAMENTO_MAPA` (`LANCADO` + `ESTORNADO`). O ecrã do balancete usa
  `gerarBalanceteVerificacao` (modelo PHC, [ADR-0040](../decisions/ADR-0040-balancete-verificacao-phc.md));
  `gerarBalancete` é contrato da DFC e não se mexe.
- Plano PGC-NIRF em `prisma/seed/data/plano-contas-pgc.json` (505 contas); natureza DEVEDORA/CREDORA
  por conta.
- IVA: [ADR-0034](../decisions/ADR-0034-apuramento-iva.md) — parte legal **por confirmar** contra o
  Boletim da República (#64). POS e custo das vendas: [ADR-0041](../decisions/ADR-0041-pos-documento-fiscal-contabilidade.md),
  [ADR-0042](../decisions/ADR-0042-custo-das-vendas-inventario.md) (ambos com decisão legal pendente).

### Máquinas de estado
Mapas `TRANSICOES_*` nos serviços; os que o cliente precisa estão em `src/lib/state-machines.ts`
(client-safe, 29 mapas). `transitar*` lança `BusinessRuleError('TRANSICAO_INVALIDA')` (409) — trancado por
`services/__tests__/mensagens-jargao-107.test.ts`. A decisão corre **depois** da tranca da linha
(ver [Arquitectura § Padrões transversais](02-arquitectura.md#padrões-transversais)). Exemplos de regras
que vivem nas transições: venda com documento fiscal não transita para `DEVOLVIDA`/`CANCELADA`
(`VENDA_COM_DOCUMENTO` — usa-se «Anular venda» ou devolução, #559); folha de payroll de mês futuro é
recusada (`MES_REFERENCIA_FUTURO`, #613).

Regra de processo: toda a coluna lida por um predicado de decisão tem de ter **escritor em produção** e
teste da transição ([ADR-0011](../decisions/ADR-0011-fronteira-autorizacao.md) D9; skill
`estado-com-escritor`).

### Acesso, subscrição e planos
- `Assinatura.estado` (`TRIAL`, `ATIVA`, `LEITURA`, `FECHADA`; `SUSPENSA`/`CANCELADA`/`EXPIRADO` só em
  linhas antigas, `@deprecated`) e `Tenant.deletedAt` decidem o acesso; o árbitro é `estadoDeAcesso()`.
  Em `LEITURA` (30 dias, `leituraFim`) a sessão abre e as escritas são recusadas com `ACESSO_LEITURA`.
  Nada se apaga. ([ADR-0027 §6](../decisions/ADR-0027-modelo-comercial-planos-limites.md),
  [ADR-0032](../decisions/ADR-0032-aplicacao-da-leitura.md)).
- `Plano` é a tabela global do catálogo (preços em USD, Price IDs Stripe opcionais com fallback
  `STRIPE_PRICE_<CODIGO>_<CICLO>`, limites de utilizadores e armazéns, funcionalidades, ordem, destaque,
  `arquivadoEm`). `Assinatura.planoAssinatura` referencia `Plano.codigo`.
  ([ADR-0049](../decisions/ADR-0049-catalogo-planos-administrador-plataforma.md)).
- O webhook Stripe aplica eventos pela ordem de `created`, não de chegada (#561).
- `ConfiguracaoFiscal.statusAtivo` está morto.

## Datas e fuso
O servidor corre em UTC; o dia fiscal é `Africa/Maputo` (UTC+2, sem hora de Verão). Usar
`diaCivilEmMaputo`/`periodoFiscalDe`/`intervaloDoDiaMaputo` ou `AT TIME ZONE` em SQL. Os limites de
`PeriodoContabil` são **instantes** de Maputo (o início de Março é `2026-02-28T22:00Z`). As páginas de
mapas por datas passam o intervalo por `intervaloDoDiaMaputo` antes do schema Zod — o defeito antigo
(fim de intervalo à meia-noite UTC a excluir o último dia) está corrigido nesse caminho.

## Migrações
Fora de desenvolvimento só `prisma migrate deploy`. Em produção corre **uma vez por deploy** como
`preDeployCommand` do serviço `erp` (#574, ADR-0050 §5), já não no `docker-entrypoint.sh` de cada réplica;
na pilha local só o `erp-1` migra. Geração não-interactiva, renomeações à mão e proibição de
`prisma format`: [Desenvolvimento](07-desenvolvimento.md#migrações).

## Seeds
`pnpm db:seed` (aditivo e idempotente): tenant `demo`, utilizadores de demonstração, RBAC, PGC, catálogo
de planos, dados dos domínios e um exercício comercial completo. É também o mecanismo que leva uma
permissão nova aos tenants existentes. `pnpm db:seed:volume`: tenants `perf-*` com volume de dois anos de
PME ([ADR-0018](../decisions/ADR-0018-desempenho-capacidade.md)).
