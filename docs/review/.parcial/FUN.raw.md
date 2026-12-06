## Dimensão A, Conformidade funcional: relatório do auditor

Âmbito: commit `d7a2b3a7`, só leitura. Todos os `caminho:linha` abaixo foram relidos. Os caminhos são relativos a `apps/erp/`, excepto `docs/`, `.kiro/` e `.claude/`, que estão na raiz do repositório.

### (a) Matriz de rastreabilidade

**Critério de amostragem.**
- Requisitos que movem dinheiro, documentos fiscais, stock ou acesso: emissão, numeração, lançamento, fecho, IVA, payroll, assinatura e módulos.
- De cada spec ou ADR pedido, os 3 a 9 requisitos com mais consequências.
- Os requisitos que a dívida do `docs/status.md` declara.

**O que ficou de fora.**
- Specs 03 (UI), 04/05/23 (reconciliações), 07/08/09/11 (RH e projectos), 12 a 18, 20, 24 e 25 (SAF-T).
- Spec 21, requisitos 1 a 3 e 6 a 9.
- Spec 22, requisitos 3, 4, 7 a 9 e 14/15.
- Spec 26, requisitos 7 a 10.
- Na spec 19, os requisitos 2, 3 e 6 foram substituídos pelos ADR-0027, 0032 e 0049. Medi contra os ADRs.

| # | Requisito | Implementação | Teste | Estado |
|---|---|---|---|---|
| 1 | S10 R1.1 Encomenda numerada por série | `src/server/services/comercial/encomenda.service.ts:336` | `test/integration/encomenda-editar-rascunho.test.ts` | Implementado |
| 2 | S10 R1.2 `TRANSICOES_ENCOMENDA` | `src/lib/state-machines.ts:114` | `comercial/__tests__/maquinas-estado.test.ts`, `ws10-property.test.ts` | Implementado |
| 3 | S10 R1.3/1.4 confirmar reserva → converter consome e emite documento | `encomenda.service.ts:518`, `:568-575`, `:238` | `encomenda-converter-factura-563.test.ts`, `encomenda-transicoes-129.test.ts` | Implementado |
| 4 | S10 R2.2/2.3 Devolução → entrada de stock + NC + reembolso | `devolucao.service.ts:607-623`, `:662` | `devolucao-factura-562.test.ts`, `devolucao-troca-documento.test.ts` | Implementado |
| 5 | S10 R2.4 `TRANSICOES_DEVOLUCAO` | `state-machines.ts:143` | `maquinas-estado.test.ts` | Implementado |
| 6 | S10 R3 Troca atómica, série TRC | `troca.service.ts:97`, `:326-329`; `tenant-bootstrap.ts:183` | `troca-serie-nc-tranca-331.test.ts`, `devolucao-troca-documento-2.test.ts` | Implementado |
| 7 | S10 R4.2 Comissão por vendedor | `venda.service.ts:393-410` | `comissoes-vendedores-131.test.ts`, `comissao-calculo.test.ts` | **Parcial** (FUN-03) |
| 8 | S19 R1 Registo público idempotente e provisionamento | `src/app/api/publico/registo/route.ts:89`; `tenant-provisioning.service.ts:128` | `registo-publico.test.ts` | Implementado |
| 9 | S19 R3 / ADR-0032 Máquina da Assinatura | `state-machines.ts:264-282` | `src/lib/__tests__/assinatura-state-machine.test.ts` | Implementado; diverge do texto do spec por ADR |
| 10 | S19 R3.3 Cron de fim de Trial e de fim de Leitura | `assinatura.service.ts:1063`, `:1140-1148` | `crons-withapi-186-201.test.ts`, `assinatura.service.test.ts` | Implementado |
| 11 | S19 R4 Checkout e Portal | `assinatura.service.ts:367`, `:398` | `assinatura.service.test.ts` | Implementado |
| 12 | S19 R5.2 Webhook no máximo uma vez, ordenado | `assinatura.service.ts:666-760`, `:787-828` | `api/webhooks/__tests__/stripe-handler.test.ts`, `stripe-ordem-eventos-561.test.ts` | Implementado |
| 13 | S19 R6 / ADR-0032 `estadoDeAcesso` | `state-machines.ts:316-325` | `safe-action-leitura.test.ts`, `fechado-saida-99.test.ts`, `tenants-sem-assinatura-429.test.ts` | Implementado |
| 14 | S19 R8.2 Captcha que falha fechado em produção | `src/server/security/captcha.ts:34` | `registo-publico.test.ts` | Implementado |
| 15 | ADR-0027 §3 Limites do plano | `src/server/billing/limites-plano.ts:73-88`; `user-admin.service.ts:122-126`, `:335`, `:506`; `stock.service.ts:105-114` | `limites-plano-98.test.ts` | **Parcial** (FUN-08) |
| 16 | S21 R4 Travão de emissão por e-mail | `faturacao.service.ts:779-797` + chamadores (`:804`, `:1364`, `:1967`, `:2288`; `venda.service.ts:816`, `:1083`) | `travao-emissao-verificacao.test.ts`, `venda-pos-anulacao-email.test.ts` | Implementado |
| 17 | S22 R1 Saldo de abertura | `projecao.service.ts:835` | `projecao.golden.test.ts`, `projecao.integracao.test.ts` | Implementado |
| 18 | S22 R2 Compromissos derivados | `projecao.service.ts:662-685`, `:748-780` | `projecao.integracao.test.ts` | Implementado |
| 19 | S22 R5 Cenários e amostra insuficiente | `projecao.service.ts:461-482` | `projecao.property.test.ts` | Implementado |
| 20 | S22 R10.3 `RUBRICA_DE_SISTEMA` | `dfc.interface.ts:70` | `dfc-config.test.ts` | Implementado |
| 21 | S22 R12 Impedimentos todos e `DFC_NAO_ARTICULA` | `dfc.service.ts:62-65`, `:398-403` | `dfc.impedimentos-isolamento.test.ts`, `dfc.property.test.ts`, `dfc.golden.test.ts` | Implementado |
| 22 | S22 R13.3 Exportação CSV + PDF | `src/app/api/contabilidade/dfc/export/route.ts:86-92` (só PDF) | — | Diverge, aceite pela errata E4 do ADR-0037 (`:240`) |
| 23 | S22 R13 «Validar mapeamento» | — | — | Parcial: bloqueio declarado no `status.md` (~1 em 10 submissões não sai do ecrã) |
| 24 | S26 R2.1/2.3 `estadoModulos` puro | `src/lib/modulos.ts:481-518` | `src/lib/__tests__/modulos.property.test.ts` | Implementado |
| 25 | S26 R2.5 «Já usado» | `src/server/safe-action.ts:215-221`; `modulos.service.ts:252-270` | `modulos-pipeline-26.test.ts` | **Parcial** (FUN-07) |
| 26 | S26 R3.1/3.3 Pipeline `MODULO_*` | `safe-action.ts:158-173` | `modulos-pipeline-26.test.ts` | Implementado |
| 27 | S26 R3.6 Crons por módulo | `docs/runbooks/agendador.md:20-24` | `modulos-crons-26.test.ts`, `cron-transporte-tenants-198.test.ts` | Implementado |
| 28 | S26 R4.2 Pré-condições de desligar | `modulos.service.ts:56-95`, `:148-162` | `modulos-servico-26.test.ts` | Implementado |
| 29 | S26 R4.5 AuditLog com motivo | `audit-extension.ts:47`; `modulos.service.ts:119`, `:195` (`_motivo` ignorado); `modulos.actions.ts:14-17` | `modulos-servico-26.test.ts` | **Parcial** (FUN-09) |
| 30 | S26 R5/R6 Direito pelo plano e perda de direito | `estado.ts:34-70`; `modulos.ts:509-513` | `plano-modulos-26.test.ts`, `modulos-mudanca-plano.test.ts` | Implementado |
| 31 | ADR-0033 §5 Fecho com todos os impedimentos | `contabilidade.service.ts:2149-2283` | `periodo-trancamento.test.ts`, `periodo-contabil.test.ts` | Implementado |
| 32 | ADR-0033 §6 Sétima pré-condição (IVA apurado) | `contabilidade.service.ts:2259-2272` | `iva-apurado-guarda-564.test.ts` | Implementado (a dívida do `status.md` está desactualizada) |
| 33 | ADR-0033 §7 Reabertura com motivo; DECLARADO tranca | `contabilidade.service.ts:2298-2340` | `periodo-contabil.test.ts` | Implementado |
| 34 | ADR-0033 §8.2/§8.4 Fotografia do balancete e correlação no fecho | `prisma/schema/financas.prisma:384-406` (não há coluna) | — | **Em falta** (FUN-04) |
| 35 | ADR-0033 §9 `gate-periodo` | `scripts/gate-periodo.mjs` | `pnpm gates` | Implementado |
| 36 | ADR-0034 Apurar, estornar e declarar IVA | `apuramento-iva.service.ts:261`, `:744`, `:801-830` | `apuramento-iva.test.ts`, `apuramento-iva-estorno-concorrente.test.ts`, `apuramento-iva-reproducibilidade.test.ts` | Implementado; confirmação legal pendente (FUN-13) |
| 37 | ADR-0034 §5 Regimes especiais revogados desde 2026-01 | `apuramento-iva.service.ts:50-51` | `apuramento-iva-prorata-isentas.test.ts` | Implementado |
| 38 | ADR-0035 Encerramento provisório e definitivo, com fotografia | `encerramento-exercicio.service.ts:161`, `:512`, `:668`; `financas.prisma:433-458` | `encerramento-exercicio.test.ts`, `encerramento-exercicio-reabertura.test.ts`, `balanco-e-arquivo.test.ts` | Implementado |
| 39 | ADR-0041 §1-4 FR/F + lançamento na mesma tx | `venda.service.ts:551-597`, `:644-690`; `faturacao.service.ts:294` | `venda-pos-documento.test.ts`, `pos-contabilidade-ponta-a-ponta.test.ts`, `lancamento-venda-pos.test.ts` | Implementado |
| 40 | ADR-0041 §4 Σ pagamentos = total | `venda.service.ts:331-339` | `pos-multi-pagamento-128.test.ts` | Implementado |
| 41 | ADR-0041 §5 Idempotência | `venda.service.ts:344-349`, `:421-461` | `venda-pos-idempotencia.test.ts`, `venda-pos-idempotencia-conteudo.test.ts` | Implementado |
| 42 | ADR-0041 §6 Sessão de caixa aberta e do utilizador | `caixa.service.ts:335-350` (só na abertura) | `sessao-pos-abertura.test.ts` | **Parcial** (FUN-01) |
| 43 | ADR-0041 §8 Anulação por NC | `venda.service.ts:816-975` | `venda-pos-anulacao*.test.ts`, `venda-pos-anulacao-credito-322.test.ts` | Implementado |
| 44 | ADR-0041 §9 Custo das vendas | — (fora de âmbito, `ADR-0041:121-125`) | — | **Em falta**, declarado (FUN-05) |
| 45 | S02 Numeração atómica por série e ano | `faturacao.service.ts:465` | `series-documento.test.ts`, `serie-por-ano.test.ts`, `faturacao-concorrencia.test.ts` | Implementado |
| 46 | S02 / ADR-0039 NC e ND com lançamento; cancelar ND estorna | `faturacao.service.ts:1369`, `:1966`, `:2166-2203` | `nd-natureza-lancamento.test.ts`, `nota-debito-cancelar-liquidar-565.test.ts`, `nc-accoes.test.ts` | Implementado |
| 47 | S02 Recebimento D meio / C 411 | `faturacao.service.ts:1173` | `fatura-pagamento-lancamento.test.ts` | Implementado |
| 48 | S02 Marcar factura vencida (com tranca) | `faturacao.service.ts:1292-1311` | `fatura-marcar-vencida.test.ts` | Implementado |
| 49 | S02 Data do documento coerente com a ordem da série | `faturacao.service.ts` `numerarDocumento` (~`:425-431`, sem verificação de data) | — | Não especificado (FUN-06) |
| 50 | S06 R1 Tabelas por vigência | `payroll.service.ts:261-275` | `payroll-tabelas-vigencia-158.test.ts` | Implementado |
| 51 | S06 R3.2 IRPS com dependentes | `payroll.service.ts:264` (`numeroDependentes: 0` fixo) | `payroll-calculo.test.ts` | **Divergente** (FUN-02) |
| 52 | S06 R5 Lote idempotente e ciclo de vida | `payroll.service.ts:781-877` | `payroll.service.test.ts`, `folha-pagamento-concorrente-555.test.ts` | Implementado |
| 53 | S06 R6 Lançamento ao processar e ao pagar; cancelar estorna | `payroll.service.ts:944`, `:1006-1033`, `:1056-1085` | `payroll-pagar-folha.test.ts`, `folha-data-referencia-569.test.ts` | Implementado |
| 54 | S06 R2.3 Comissões importadas | `payroll.service.ts:501-506` | `payroll.service.test.ts` | Implementado (ver FUN-03) |
| 55 | S06 R7.2 Mapas INSS e IRPS em CSV | `src/app/api/rh/payroll/mapas/{inss,irps}/route.ts` | `mapas/inss/__tests__/route.test.ts`, `route-csv-injeccao.test.ts` | Implementado |

### (b) Achados

### [FUN-01] Venda POS não volta a verificar a sessão POS nem a sessão de caixa no momento da venda
- **Categoria:** Funcional
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `src/lib/validations/vendas.ts:126-136`: só exige que `sessaoPOSId` e `sessaoCaixaId` existam no pedido.
  - `src/server/services/comercial/venda.service.ts:485-597` (`_criarEmTx`): nunca lê `SessaoPOS` nem `SessaoCaixa`.
  - `venda.service.ts:587`: a única verificação indirecta é `registarMovimentoCaixa`, e só corre `if (input.sessaoCaixaId && dinheiro.greaterThan(0))`.
  - `caixa.service.ts:335` (`exigirSessaoCaixaAbertaDoUtilizador`) só é chamado na abertura.
  - O ADR-0041 §6 (`docs/decisions/ADR-0041…:90-94`) põe o travão do e-mail e o da sessão na abertura e assume que a sessão continua válida.
  - Nenhum teste em `test/integration/venda-pos*.ts` ou `pos-*.ts` cobre uma venda numa sessão FECHADA ou SUSPENSA.
- **Problema:** uma venda paga só por cartão, M-Pesa ou crédito é aceite sobre uma `SessaoPOS` já FECHADA ou SUSPENSA. Isto inclui as sessões que o fecho de caixa fecha (`sessao-pos-caixa.ts:39-42`). Também é aceite sobre a sessão de outro utilizador, ou com um `sessaoCaixaId` que não é o da `SessaoPOS`.
- **Impacto:**
  - Um terminal deixado aberto noutro separador emite Factura-Recibo depois do fecho do caixa. A venda fica pendurada numa sessão fechada e foge ao resumo do fecho.
  - Um utilizador com o e-mail por confirmar pode emitir com o id da sessão de um colega, contornando o travão da spec 21 R4.
- **Recomendação:** dentro da tx de `_criarEmTx`, antes do número de série:
  - `SELECT … FROM "SessaoPOS" WHERE id=… AND "tenantId"=… FOR SHARE`;
  - exigir `status='ABERTA'`, `sessaoCaixaId` igual ao do pedido e caixa ABERTA do `ctx.userId`;
  - respeitar a ordem de trancas `SessaoPOS → SessaoCaixa`.
- **Critérios de aceitação:**
  - [ ] Teste de integração: venda só a cartão numa SessaoPOS FECHADA → `SESSAO_POS_FECHADA` e nenhum documento, stock ou número consumido.
  - [ ] O mesmo com uma SessaoPOS de outro utilizador e com um `sessaoCaixaId` diferente.
  - [ ] Corrida determinista entre o fecho de caixa e uma venda a cartão (molde `caixa-fecho-tranca-558.test.ts`).
- **Referências:** ADR-0041 §6; spec 21 R4; `sessao-pos-caixa.ts:20`.
- **Labels:** `area:vendas-pos`, `fiscal`, `ready-for-agent`

### [FUN-02] IRPS retido sem considerar dependentes; o handoff promete suporte que o código não tem
- **Categoria:** Funcional
- **Severidade:** Alta
- **Confiança:** Média (o código está confirmado; a forma legal da tabela de retenção não foi conferida)
- **Esforço estimado:** M
- **Evidência:**
  - `src/server/services/pessoas-projetos/payroll.service.ts:261-266`: `escalaoIRPS.findMany({ where: { …, numeroDependentes: 0 } })` está fixo.
  - O `Colaborador` não tem campo de dependentes (só `estadoCivil`, `prisma/schema/pessoas-projetos.prisma:395`).
  - `payroll-calculo.ts:128-142`: `calcularIRPS` não recebe dependentes.
  - O seed usa o art. 54 anual a dividir por 12 (`prisma/seed/payroll.ts:12-19`, `:43-49`).
  - `docs/handoff/feat-06-payroll.md:102-105` afirma que `EscalaoIRPS.numeroDependentes` já suporta tabelas por dependentes «zero código». É falso: o serviço ignora qualquer linha com `numeroDependentes > 0`.
- **Problema:**
  - A spec 06 R3.2 e a skill `fiscalidade-mz` (`SKILL.md:30-31`) pedem que a situação familiar e os dependentes sejam considerados.
  - A retenção na fonte de trabalho dependente em Moçambique usa tabelas por número de dependentes.
  - O sistema não as consegue aplicar, nem carregando-as como dados.
- **Impacto:** retenção errada (a mais) para trabalhadores com dependentes. Mapa de IRPS entregue à AT e recibos errados, ou seja, incumprimento fiscal. Hoje está escondido porque o seed só carrega a coluna 0.
- **Recomendação:**
  - Acrescentar `Colaborador.numeroDependentes`.
  - Escolher a tabela pelo `min(n, máximo carregado)`.
  - Validar a tabela de retenção vigente no Boletim da República (acto `[HUMANO]`, como a #64).
  - Corrigir o handoff.
- **Critérios de aceitação:**
  - [ ] Teste de propriedade em `payroll-calculo.test.ts`: para a mesma base, a retenção não cresce com o número de dependentes.
  - [ ] Teste de integração: folha com colaborador de 2 dependentes usa a tabela `numeroDependentes=2`.
  - [ ] Recibo e mapa IRPS reflectem o valor.
  - [ ] Fonte legal registada na `descricao` do escalão.
- **Referências:** spec 06 R3.2; skill `fiscalidade-mz`; `docs/handoff/feat-06-payroll.md`.
- **Labels:** `area:payroll`, `fiscal`, `needs-info`

### [FUN-03] O ciclo de vida da comissão não acompanha a venda: perde-se em silêncio, sobrevive à anulação e ignora devoluções
- **Categoria:** Funcional
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `venda.service.ts:393-410`: a comissão é registada depois do commit, «best-effort». Uma falha fica só no log e não há reprocessamento.
  - `venda.service.ts:746-749` e `:972-975`: a anulação e a transição só cancelam comissões `PENDENTE`.
  - `comissao.interface.ts:52-54`: `APROVADA → PAGA`.
  - `payroll.service.ts:501-506`: a folha soma todas as comissões `APROVADA` do mês, sem olhar ao estado da venda.
  - `devolucao.service.ts` e `troca.service.ts` não têm nenhuma referência a comissão.
- **Problema:**
  - Uma venda anulada depois de a comissão ser aprovada continua a pagar comissão na folha.
  - Uma devolução parcial não reduz a comissão.
  - Uma venda pode ficar sem comissão sem ninguém saber.
- **Impacto:** salários pagos a mais ou a menos, com lançamento contabilístico de gasto com pessoal errado.
- **Recomendação:**
  - Registar a comissão na tx da venda, ou numa tabela de pendentes com reprocessamento.
  - Na anulação, cancelar também as `APROVADA` ainda não pagas e gerar um acerto negativo nas `PAGA`.
  - A devolução gera um acerto proporcional.
- **Critérios de aceitação:**
  - [ ] Integração: venda → aprovar comissão → anular venda → a folha do mês não inclui a comissão.
  - [ ] Devolução de 50% → comissão efectiva reduzida a metade.
  - [ ] Falha injectada no `registarComissao` → a venda falha ou a comissão fica pendente e visível.
- **Referências:** spec 10 R4.2; spec 06 R2.3; `docs/handoff/feat-06-payroll.md:114-117`.
- **Labels:** `area:vendas`, `area:payroll`, `ready-for-agent`

### [FUN-04] O fecho de período não grava a fotografia do balancete nem a correlação (ADR-0033 §8.2/§8.4)
- **Categoria:** Funcional
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `prisma/schema/financas.prisma:384-406`: `PeriodoContabil` não tem fotografia, `requestId` nem `keycloakSub`.
  - `contabilidade.service.ts:2276-2283`: o fecho grava só `estado`, `fechadoEm` e `fechadoPorId`.
  - `ADR-0033…:211-217` diz que o fecho grava o balancete tal como estava.
  - O `EncerramentoExercicio` já tem fotografia (`financas.prisma:444-448`).
- **Problema:** com `ContaPGC` mutável, um balancete recalculado mais tarde mostra outras etiquetas. O fecho não é reproduzível como evidência.
- **Impacto:** auditabilidade fiscal. O próprio `status.md` diz «impeditivo do primeiro fecho real».
- **Recomendação:** coluna `fotografia Json` + `keycloakSub` + `requestId` em `PeriodoContabil`, preenchidas no `fecharPeriodo`. Reutilizar o formato do encerramento.
- **Critérios de aceitação:**
  - [ ] Fechar um período grava a fotografia com código e nome à data.
  - [ ] Renomear a conta depois mantém a fotografia.
  - [ ] Teste em `periodo-trancamento.test.ts`.
- **Referências:** ADR-0033 §8. **Já documentado** em `docs/status.md` («Ciclo contabilístico», dívida 1).
- **Labels:** `area:contabilidade`, `auditoria`

### [FUN-05] O custo das vendas não é lançado (D 61 / C 32)
- **Categoria:** Funcional
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** L
- **Evidência:**
  - `docs/decisions/ADR-0041…:121-125` põe-no fora de âmbito.
  - `venda.service.ts:551-563`: `baixarStock` sem lançamento.
  - O `CLAUDE.md` confirma o mesmo.
- **Problema e impacto:** a DRE mostra a margem igual à receita, e o inventário contabilístico não desce com as vendas. Isto distorce o balanço, a DFC (variação de inventários) e a estimativa de imposto no encerramento (ADR-0035).
- **Recomendação:** custo médio ponderado em `MovimentoStock` e lançamento na mesma tx, com período resolvido.
- **Critérios de aceitação:**
  - [ ] Golden de uma venda: D 61x / C 32x ao custo médio.
  - [ ] A DRE passa a mostrar a margem.
  - [ ] Teste da DFC continua a articular.
- **Referências:** ADR-0041 §9. **Já documentado** (`docs/status.md`, «Dívida declarada» do ADR-0041).
- **Labels:** `area:contabilidade`, `area:inventario`, `needs-triage`

### [FUN-06] Documentos fiscais podem ter data anterior à do documento anterior da mesma série, e o POS aceita `dataVenda` do cliente
- **Categoria:** Funcional
- **Severidade:** Média
- **Confiança:** Baixa (não encontrei requisito escrito; falta confirmação legal)
- **Esforço estimado:** S
- **Evidência:**
  - `src/lib/validations/common.ts:205-214`: `dataDocumento` só limita o ano.
  - `faturacao.service.ts` `numerarDocumento` (~`:425-431`): usa a data só para o ano da série.
  - `src/lib/validations/vendas.ts:118`: `dataVenda: z.coerce.date().optional()` no `criarVenda`, chamado pelo terminal.
  - `venda.service.ts:327`.
- **Problema:** o número n+1 pode ter data anterior ao número n, porque o hash encadeado (#336) não verifica a ordem.
- **Impacto:** risco de não conformidade com as regras de faturação e com o SAF-T (spec 25).
- **O que falta verificar:** se o regulamento moçambicano exige ordem cronológica dentro da série.
- **Recomendação:** recusar `DATA_ANTERIOR_AO_ULTIMO_DOCUMENTO_DA_SERIE` com a série trancada, e não aceitar `dataVenda` em origem POS.
- **Critérios de aceitação:**
  - [ ] Integração: emitir com data anterior à do último documento da série → recusa, sem número consumido.
  - [ ] POS ignora `dataVenda`.
- **Referências:** spec 25; #336.
- **Labels:** `fiscal`, `needs-info`

### [FUN-07] «Já usado» do módulo é marcado em fire-and-forget e pode perder-se
- **Categoria:** Funcional
- **Severidade:** Média
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - `src/server/safe-action.ts:215-221`: `void marcarModuloUsado(...).catch(log.warn)`.
  - `src/server/modulos/estado.ts:63-67`: o estado lê `primeiraActivacaoEm`.
  - `src/lib/modulos.ts:509-513`: sem esse campo, a perda de direito dá `INDISPONIVEL` em vez de `LEITURA`.
- **Problema:** se a escrita falhar, ou o processo terminar antes dela, um módulo com dados passa a INDISPONIVEL na descida de plano. O cliente deixa de ver os seus dados.
- **Impacto:** viola a spec 26 R6.1 e R2.5 («a primeira escrita bem-sucedida… SHALL preenchê-la»).
- **Recomendação:** marcar dentro da tx do handler, ou com `after()` mais reconciliação periódica: módulo com linhas de dados e sem `primeiraActivacaoEm` passa a usado.
- **Critérios de aceitação:**
  - [ ] Teste com `marcarModuloUsado` a falhar → reconciliação marca o módulo.
  - [ ] Descida de plano dá LEITURA.
- **Referências:** ADR-0051 §3. **Já documentado** (`docs/status.md:16`).
- **Labels:** `area:modulos`

### [FUN-08] Os limites do plano verificam-se fora da transacção: pedidos concorrentes ultrapassam-nos
- **Categoria:** Funcional
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `src/server/billing/limites-plano.ts:73-81`: conta e depois decide.
  - `user-admin.service.ts:122-126` (com `prismaBase`, fora de tx; chamado em `:335`, antes da tx de `:426`).
  - `stock.service.ts:105-114`.
- **Problema e impacto:** dois convites em paralelo no limite criam N+1 utilizadores ou armazéns. É fuga de receita de baixa gravidade.
- **Recomendação:** `pg_advisory_xact_lock(hashtext('limite:'||tenantId||recurso))` na tx de criação, com a contagem lá dentro.
- **Critérios de aceitação:**
  - [ ] Teste determinista de corrida (molde `caixa-fecho-tranca-558`) em `limites-plano-98.test.ts`: só um passa.
- **Referências:** ADR-0027 §3; #98.
- **Labels:** `area:billing`, `ready-for-agent`

### [FUN-09] O motivo de ligar ou desligar um módulo não é recolhido nem gravado
- **Categoria:** Funcional
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `src/server/actions/modulos.actions.ts:14-17`: o schema não tem `motivo`.
  - `modulos.service.ts:119` e `:195`: `_motivo` não é usado.
  - O AuditLog vem só da extensão (`audit-extension.ts:47`), sem motivo.
- **Problema:** a spec 26 R4.5 pede autor, módulo, antes e depois, e **motivo opcional**.
- **Recomendação:** campo opcional na rota de confirmação, persistido num `AuditLog` explícito.
- **Critérios de aceitação:**
  - [ ] Desligar com motivo → o `AuditLog` contém o motivo.
  - [ ] Teste em `modulos-servico-26.test.ts`.
- **Referências:** spec 26 R4.5.
- **Labels:** `area:modulos`

### [FUN-10] Filtro «Vencida» das contas a pagar lê um estado sem escritor; `actualizarVencidas` e `expirarCotacoesVencidas` são código morto
- **Categoria:** Funcional
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `src/app/(dashboard)/fornecedores/contas-pagar/page.tsx:135`: opção `{ value: 'VENCIDA' }`.
  - `conta-pagar.service.ts:338`: filtra `status` literal.
  - `conta-pagar.service.ts:405-415` (`actualizarVencidas`) e `compras.service.ts:937-947` não são chamados em produção. Por decisão da #79 não há cron (`test/integration/conta-pagar-vencidas-79.test.ts:11`).
- **Problema:** o filtro devolve sempre uma lista vazia. Uma conta vencida aparece em «Aberta». O KPI está certo porque usa `vencidas: true`.
- **Recomendação:** o filtro «Vencida» deve usar `vencidas: true`. Apagar os dois escritores mortos ou ligá-los a um cron.
- **Critérios de aceitação:**
  - [ ] Integração: conta vencida aparece no filtro «Vencida».
- **Referências:** #79; regra «estado com escritor» do `CLAUDE.md`.
- **Labels:** `area:compras`, `ready-for-agent`

### [FUN-11] Vendas sem documento fiscal herdadas continuam por regularizar
- **Categoria:** Funcional
- **Severidade:** Média
- **Confiança:** Média (o estado da base não foi verificado)
- **Esforço estimado:** M
- **Evidência:**
  - `docs/status.md:24-29`: o `scripts/regularizar-vendas-encomenda.ts --aplicar` está «por fazer»; o dry-run no `demo` lista 12 vendas.
  - `docs/status.md:63`: #335, as vendas POS anteriores ao ADR-0041 não têm documento.
- **Impacto:** receitas sem factura nem lançamento. A DRE e o IVA ficam incompletos nos períodos afectados.
- **Recomendação:** correr o dry-run por tenant, aplicar e decidir a #335.
- **Critérios de aceitação:**
  - [ ] Consulta «vendas CONCLUIDA/FATURADA sem `faturaId`» devolve 0 por tenant, ou as excepções ficam registadas.
- **Referências:** ADR-0041 §9 (adenda); #612; #335. **Já documentado.**
- **Labels:** `fiscal`, `ready-for-human`

### [FUN-12] «Marcar como declarado à AT» recolhe dados num AlertDialog
- **Categoria:** Funcional
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `src/app/(dashboard)/contabilidade/iva/[periodoId]/_components/marcar-declarado-alert-dialog.tsx:116-160`: `FormField` de data e de referência dentro do `AlertDialog`.
  - A rota dedicada `declarar/page.tsx:20-21` só faz `redirect`.
- **Problema:** viola a regra «um campo de texto é formulário, logo é rota» do `CLAUDE.md`. A acção é irreversível e tranca a reabertura do período.
- **Recomendação:** formulário em `/contabilidade/iva/[periodoId]/declarar`. O AlertDialog fica só para confirmar.
- **Critérios de aceitação:**
  - [ ] Rota com formulário e E2E a declarar.
  - [ ] Nenhum `Input` dentro de `AlertDialog` (gate opcional).
- **Referências:** `CLAUDE.md`, UI; skill `ui-conventions`.
- **Labels:** `area:ui`, `area:iva`

### [FUN-13] Os ADRs 0033, 0034, 0035 e 0041 estão em «Proposto», com o código já implementado e a parte legal do IVA por confirmar
- **Categoria:** Funcional
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S (acto humano)
- **Evidência:**
  - `docs/decisions/ADR-0033…:3`, ADR-0034 «Proposto — a parte legal requer confirmação contra o Boletim da República», ADR-0035 e ADR-0041 «Proposto (a decisão 1 espera confirmação legal)».
  - `apuramento-iva.service.ts:50-51` já aplica a Lei 10/2025.
- **Impacto:** o apuramento do IVA, que é declarado à AT e tranca períodos, assenta numa leitura legal não confirmada (#64).
- **Recomendação:** confirmar o diploma, aceitar os ADRs ou registar as erratas.
- **Critérios de aceitação:**
  - [ ] #64 fechada com a referência do BR.
  - [ ] ADRs com estado `Aceite` ou errata.
- **Referências:** #64; ADR-0023. **Já documentado.**
- **Labels:** `fiscal`, `ready-for-human`

### [FUN-14] `docs/status.md` declara dívida que já foi paga
- **Categoria:** Funcional
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `docs/status.md:63`: «`processarDevolucao` e `criarTroca` sem ecrã, número de troca inventado». Desmentido por `src/app/(dashboard)/vendas/trocas/nova/page.tsx` e `troca.service.ts:326-329` mais `tenant-bootstrap.ts:183` (série TRC).
  - `docs/status.md`, ciclo contabilístico: «sétima pré-condição ausente». Desmentido por `contabilidade.service.ts:2259-2272`.
  - `docs/status.md`, DFC: «`CommandPalette` sem filtro por permissão». Desmentido por `src/components/layout/CommandPalette.tsx:148-151`.
- **Impacto:** a triagem trabalha sobre dívida fantasma e a dívida real perde peso.
- **Recomendação:** rever as secções «Dívida declarada».
- **Critérios de aceitação:**
  - [ ] Cada item tem uma issue aberta ou um commit que o fecha.
- **Labels:** `docs`

### (c) Descartados como falsos positivos
- **Limite de crédito só avisa** (`faturacao.service.ts:864-883`): decisão da #318, fechada a 2026-10-07; aviso deliberado.
- **DFC sem CSV**: errata E4 do ADR-0037 (`:240`).
- **`fecharPeriodo` exige IVA apurado também a tenants ISENTO ou SIMPLIFICADO**: os regimes foram revogados desde 2026-01 (ADR-0034 §5; `apuramento-iva.service.ts:50`).
- **`TRANSICOES_FATURA` permite `EMITIDA→CANCELADA`** sem escritor: não há escritor, o que é coerente com o append-only. Inócuo.
- **ModuloTenant sem AuditLog**: está em `AUDIT_MODELS` (`audit-extension.ts:47`) e as escritas são singulares.
- **`withApi` não marca «já usado»**: não há Route Handlers de escrita de negócio, só registo, Stripe e documentos.
- **Webhook Stripe**: idempotência por `@unique` dentro da tx, ordem por `ultimoEventoStripeEm`, eventos não resolvidos não são registados. Correcto.
- **Fecho e pagamento de payroll, ND e NC**: todos estornam e lançam com tranca.
- **Termos pt-BR** (`src/components/configuracoes/*Tab.tsx`, `Dashboard.tsx`, stub do tenant em `auth-context.tsx:72-91`): componentes sem importador em `src/app`, código morto. Fica para a dimensão de higiene.
- **Captcha** `TOKEN_SEM_CAPTCHA`: recusado com `NODE_ENV=production` (`captcha.ts:34`).

### (d) Limitações
- Não corri testes, base nem E2E. «Teste que cobre» quer dizer que existe e o título bate certo, não que esteja verde.
- O estado dos dados (FUN-11) e o enquadramento legal moçambicano (FUN-02, FUN-06, FUN-13) não puderam ser verificados no repositório.
- Não li `design.md`/`tasks.md` das specs, só os `requirements.md`. Os requisitos substituídos por ADR foram medidos contra os ADRs.
- A matriz é uma amostra. A conformidade das specs de RH, projectos, reconciliações e SAF-T não foi avaliada.
