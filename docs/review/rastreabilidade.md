# Rastreabilidade requisitos ↔ código ↔ testes

> Amostra, não inventário. Commit `d7a2b3a7`. Caminhos relativos a `apps/erp/`, excepto `docs/`, `.kiro/` e `.claude/`.
> «Teste» quer dizer que o ficheiro existe e o título corresponde ao requisito, não que tenha sido corrido nesta revisão.
> Parte da correspondência é **inferida** pela leitura do código. Cada linha «Divergente» ou «Parcial» remete para o achado em [ISSUES.md](ISSUES.md).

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
| 36 | ADR-0034 Apurar, estornar e declarar IVA | `apuramento-iva.service.ts:261`, `:744`, `:801-830` | `apuramento-iva.test.ts`, `apuramento-iva-estorno-concorrente.test.ts`, `apuramento-iva-reproducibilidade.test.ts` | Implementado; confirmação legal pendente (CMP-11 (ex-FUN-13)) |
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

## Limitações da matriz

- Não corri testes, base nem E2E. «Teste que cobre» quer dizer que existe e o título bate certo, não que esteja verde.
- O estado dos dados (FUN-11) e o enquadramento legal moçambicano (FUN-02, FUN-06, CMP-11 (ex-FUN-13)) não puderam ser verificados no repositório.
- Não li `design.md`/`tasks.md` das specs, só os `requirements.md`. Os requisitos substituídos por ADR foram medidos contra os ADRs.
- A matriz é uma amostra. A conformidade das specs de RH, projectos, reconciliações e SAF-T não foi avaliada.
