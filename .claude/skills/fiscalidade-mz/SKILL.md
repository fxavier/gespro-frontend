---
name: fiscalidade-mz
description: Convencoes de payroll e fiscalidade mocambicana do GestPro - INSS, IRPS, tabelas versionadas por vigencia, calculo em Decimal e integracao contabilistica. Usar ao implementar processamento salarial, retencoes ou qualquer calculo fiscal MZ.
---

# Fiscalidade e Payroll — Moçambique (GestPro)

Regras normativas para qualquer cálculo salarial/fiscal. Complementa
`prisma-conventions` e `api-conventions` — não as substitui.

## Princípio inegociável: table-driven, nunca hardcoded

As taxas mudam por legislação. Toda a taxa/escalão vive em tabela paramétrica
versionada por vigência (`vigenciaInicio`/`vigenciaFim`), seedada de fonte oficial
com o decreto documentado. O cálculo de um mês usa a tabela vigente nesse mês.
Alterar uma lei = novo registo de tabela, **nunca** alterar código.

## INSS (Segurança Social)

- Trabalhador: **3%**; Entidade empregadora: **4%** (total 7%).
- O desconto do trabalhador (3%) sai do salário; a comparticipação patronal (4%)
  é **encargo da entidade**, não desconto — entra no custo total do colaborador e
  na contabilização, não no líquido.
- Fonte: INSS — https://www.inss.gov.mz/taxa-contributiva-tco/ (validar vigência).

## IRPS (rendimento de trabalho dependente)

- Imposto progressivo por escalões: `imposto = base × taxaEscalao − parcelaAbater`,
  onde o escalão é o da base tributável.
- A tabela de retenção mensal (art. 65-A CIRPS, Lei 11/2025, desde 2026-01-01)
  aplica-se ao **bruto**: o INSS do trabalhador **não** se deduz antes (#710).
  Os dependentes escolhem a coluna da tabela (0..4+, `Colaborador.numeroDependentes`).
- Tabela de 2026 em `docs/tabela_irps_mocambique_2026.csv` e
  `prisma/seed/data/irps-2026.ts`; uma tabela nova é sempre uma vigência nova.
- Fontes: Autoridade Tributária —
  https://www.at.gov.mz/por/Processos-Fiscais/Imposto-sobre-o-Rendimento-de-Pessoas-Singulares-IRPS
  e https://www.at.gov.mz/por/Comercio-Internacional/Procedimento-Fiscais/Taxas-IRPS

## Cálculo (rigor)

- Tudo em `Prisma.Decimal` (`@db.Decimal(18,2)` para valores; `@db.Decimal(9,6)`
  para taxas). NUNCA `number`/`Float`. Arredondamento único, explícito e testado
  (2 casas no valor final).
- O motor de cálculo é uma **função pura sem I/O** (`payroll-calculo.ts`), testável
  isoladamente; o serviço só orquestra leituras/escritas.
- Invariantes obrigatórios (property tests, fast-check):
  - `liquido = bruto − inssTrabalhador − irps − outrosDescontos`.
  - `inssTrabalhador = baseInss × taxaTrabalhador` (3%).
  - IRPS monótono não-decrescente na base tributável.
  - Nenhum líquido negativo sem desconto explícito que o justifique.
- Golden tests: validar ≥3 escalões contra exemplos das fontes oficiais.

## Integração contabilística (partidas dobradas, contrato WS D)

Ao processar a folha, gerar o lançamento (diário `SALARIOS`) via
`registarLancamentoContabilistico`, com débito == crédito:

| Conta (classe PGC) | Débito | Crédito |
|---|---|---|
| Gastos com pessoal (6) | bruto + INSS entidade | |
| INSS a pagar (2) | | INSS trab. + INSS entidade |
| IRPS retido a pagar (2) | | IRPS |
| Remunerações a pagar (2) | | líquido |

Pagamento (`PAGO`) gera movimento de caixa/banco via `registarMovimentoCaixa`.

**Data do lançamento da massa salarial (#569)**: o lançamento é datado no **último
dia civil de Maputo do mês de referência** (meio-dia, `dataLancamentoFolha`), nunca
no dia em que se processa — a folha de Dezembro processada em Janeiro pertence a
Dezembro (período 12, nunca o 13 do encerramento) e à DRE desse ano. Se esse
período estiver fechado, o processamento é recusado com `PERIODO_FECHADO` (a recusa
do `registarLancamentoContabilistico`) e nada muda: reabre-se o período ou não se
processa. O cancelamento estorna no **mesmo dia** do lançamento (mesmo período),
senão cancelar e reprocessar deixava o mês de referência em duplicado e o mês do
cancelamento negativo; com o período fechado, recusa com `PERIODO_FECHADO`.
`dataProcessamento` continua a ser o instante real; o pagamento mantém a sua data.

**Mês de referência futuro (#613)**: `processarFolhaMes` recusa um `ano/mes` posterior
ao mês civil corrente de **Maputo** (`diaIsoMaputo()`, nunca `getMonth()` em UTC) com
`MES_REFERENCIA_FUTURO`, antes de qualquer escrita — senão a folha de 2030 abria o
exercício de 2030 e lançava gastos no futuro. O próprio mês continua permitido:
processar Dezembro a 20/12 é legítimo.

**Data do pagamento e a 4622 (#613, decisão: documentar, sem regra nova)**: `marcarPaga`
exige `dataPagamento` entre o dia do processamento e hoje (Maputo), **não** `>=`
`dataLancamentoFolha`. Como a folha do mês corrente se processa antes do fim do mês e
lança no último dia, pagá-la antes desse dia põe o D 4622 (pagamento) antes do C 4622
(massa salarial): entre as duas datas, a 4622 fica **temporariamente devedora** e um
balancete a meio do mês mostra-a assim. Fecha no último dia do mês, e o período desse
mês fica certo. Não se impõe `dataPagamento >= dataLancamentoFolha` porque, com a regra
«não pode ser futura», isso impediria pagar salários antes do último dia do mês.

## Imutabilidade

Após `PROCESSADO`, os valores da folha são append-only; correcção por cancelar +
reprocessar. `@@unique([tenantId, colaboradorId, anoReferencia, mesReferencia])`
garante idempotência do lote mensal.
