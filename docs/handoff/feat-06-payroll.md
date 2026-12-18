# Handoff — Spec 06: Processamento Salarial (Payroll)

Branch: `ws-06` (worktree `wt/feat-payroll`). `pnpm check` + `pnpm gates` verdes.
Cobertura do motor de cálculo: **100% stmts/lines/funcs, 95.5% branches** (≥90% exigido).

## O que foi implementado

### Schema (`prisma/schema/pessoas-projetos.prisma`) — SEM migration (orquestrador gera)
- **Bloco aditivo no fim do ficheiro** (coordenação com specs 07/08): enums
  `TipoLinhaPayroll`/`NaturezaLinhaPayroll`; modelos `FolhaPagamento` (lote mensal,
  `@@unique([tenantId, anoReferencia, mesReferencia])`), `LinhaPayroll` (detalhe,
  `manual Boolean` para ajustes), `TabelaINSS` e `EscalaoIRPS` (paramétricas,
  **versionadas por vigência** `vigenciaInicio`/`vigenciaFim`).
- Modelo `Payroll` existente (alteração aditiva): `folhaId`, `encargoInssEntidade`,
  `custoTotalEntidade`, relações `folha`/`linhas`, índice `[tenantId, folhaId]`.
  Comentário "extensão futura" removido.
- FKs cross-WS escalares (sem `@relation`): `lancamentoId`/`lancamentoPagamentoId`
  → Lancamento (WS D), `processadoPorId` → User.

### Motor puro (`src/server/services/pessoas-projetos/payroll-calculo.ts`)
- `calcularPayroll`, `calcularIRPS`, `valorizarHorasExtras`, `calcularDescontoFalta`,
  `arredondar2`. **Sem I/O e sem `server-only`** (importado pelo seed; imports
  relativos de propósito). Tudo em `Prisma.Decimal`.
- **Arredondamento único documentado**: 2 casas, ROUND_HALF_UP por componente;
  o líquido é derivado dos componentes já arredondados → identidade exacta
  `liquido = bruto − inssTrab − irps − outros`.
- Testes: `__tests__/payroll-calculo.test.ts` — golden tests de **5 escalões IRPS**
  + continuidade nas fronteiras + INSS 3%/4% + teto de incidência; property tests
  (fast-check): identidade do líquido, IRPS monótono, INSS = 3% da base, ≤2 casas
  decimais, líquido nunca negativo sem descontos diversos, somas de linhas.

### Serviço (`payroll.service.ts`) + interface (`payroll.interface.ts`)
- `processarFolhaMes` em `$transaction`: colaboradores ACTIVO → snapshots
  (horas extras de `RegistoAssiduidade` com majoração 50%/208h mensais; faltas
  APROVADAS não justificadas + licenças sem vencimento a `salarioBase/30 × dias`;
  comissões APROVADAS do WS C) → motor → `Payroll`+`LinhaPayroll`. **Idempotente**:
  PENDENTE/CANCELADO recalculados, PROCESSADO/PAGO nunca tocados; folha
  PROCESSADO/PAGO → `FOLHA_JA_PROCESSADA`.
- `marcarProcessada`: lançamento **diário SALARIOS** via
  `registarLancamentoContabilistico` (WS D) dentro da mesma tx; congela valores.
- `marcarPaga`: lançamento de pagamento (4622 → 121) + `registarMovimentoCaixa`
  (SANGRIA) quando `sessaoCaixaId` é fornecido.
- `cancelar`: PROCESSADO → **estorno** do lançamento (append-only) + estados
  CANCELADO; reprocessamento posterior permitido.
- `recalcularPayroll`/`ajustarLinhaManual` (só PENDENTE — `PAYROLL_IMUTAVEL`),
  `obterRecibo`, `listarFolhas`/`listarPayrolls`, `mapaMensal`,
  `criarTabelaINSS`/`criarEscaloesIRPS` (nova vigência fecha a anterior).
- `TRANSICOES_PAYROLL` (PENDENTE→PROCESSADO→PAGO; CANCELADO de PENDENTE/PROCESSADO)
  também em `src/lib/state-machines.ts` (client-safe).
- Testes (`__tests__/payroll.service.test.ts`, Prisma mockado): **property test
  débito==crédito** em `montarLancamentoFolha` e `montarLancamentoPagamentoFolha`
  (equilíbrio POR CONSTRUÇÃO: o líquido é derivado dos restantes totais), máquina
  de estados, erros de negócio, imutabilidade, versionamento de vigências.

### Contabilização (contas PGC-NIRF do seed, constantes `PGC_PAYROLL`)
| Conta | Movimento |
|---|---|
| 622 Remunerações dos trabalhadores | Débito: bruto |
| 623 Encargos sobre remunerações | Débito: INSS entidade (4%) |
| 449 Contribuições para o INSS | Crédito: INSS trab. + entidade (7%) |
| 442 Impostos retidos na fonte | Crédito: IRPS |
| 451 Pessoal | Crédito: outras retenções (adiantamentos/penhoras/faltas) |
| 4622 Remunerações a pagar aos trabalhadores | Crédito: líquido |
| Pagamento: débito 4622, crédito 121 Depósitos à ordem (alinhado com conta-pagar) | |

### Validações, actions, RBAC
- `src/lib/validations/payroll.ts` (novo, sem tocar em `rh.ts`): Processar/
  MarcarProcessada/MarcarPaga/CancelarFolha/RecalcularPayroll/AjusteLinha/
  Filter*/TabelaINSS/CriarEscaloesIRPS.
- `src/server/actions/payroll.actions.ts`: processar/processada/paga/cancelar/
  recalcular/ajustar/listar + tabelas admin.
- `prisma/seed/rbac.ts` (aditivo): `rh:payroll:{read,processar,pagar,cancelar,tabelas}`;
  FINANCEIRO recebe todas as `rh:payroll:*`; ADMIN/GESTOR automáticos; LEITURA
  apanha `rh:payroll:read` pelo sufixo.
- `status-badge.tsx` (aditivo): `PROCESSADO` (info) e `PAGO` (success) + labels.

### UI (sem modais; excepção única: AlertDialog no cancelamento)
- `/rh/payroll/novo` — **stub removido**: form em lote (mês/ano) ligado a
  `processarFolhaMesAction`; inputs manuais de INSS/IRPS eliminados.
- `/rh/payroll` — lê via `PayrollService` (sem prisma cru): secção "Folhas
  mensais" com acções processar/pagar/cancelar + links dos mapas; tabela de
  payrolls individuais com `rowHref` para o detalhe.
- `/rh/payroll/[id]` — detalhe/recibo (colaborador, proventos, descontos,
  encargos patronais, custo total) + download PDF.

### Documentos (Route Handlers `withApi`, permissão `rh:payroll:read`)
- `GET /api/rh/payroll/[id]/recibo` — recibo de vencimento **PDF** gerado por
  `src/lib/pdf/simple-pdf.ts` (gerador mínimo próprio, A4, Helvetica/WinAnsi,
  sem dependências — validado a abrir correctamente).
- `GET /api/rh/payroll/mapas/{inss,irps}?mes=&ano=` — CSV (`;`, BOM UTF-8) com
  payrolls PROCESSADO/PAGO do mês.

### Seed (`prisma/seed/payroll.ts`, registado em `index.ts`)
- `TabelaINSS`: 3%/4%, sem teto, vigência 2018-01-01 — **Lei 4/2007 + Decreto
  51/2017** (https://www.inss.gov.mz/taxa-contributiva-tco/).
- `EscalaoIRPS` (vigência 2024-01-01): tabela do **art. 54 do CIRPS (Lei 20/2013)
  mensalizada** (limites/parcelas anuais ÷12): até 3.500→10%(0); 14.000→15%(175);
  42.000→20%(875); 126.000→25%(2.975); >126.000→32%(11.795).
- Folha demo do mês anterior (PENDENTE) calculada pelo motor. Idempotente.

## Decisões (e porquês)
1. **IRPS mensalizado do art. 54** em vez das tabelas de retenção na fonte por
   dependentes: encaixa na fórmula `base × taxa − parcela` do design. **Tabelas
   por dependentes (#710):** cada `EscalaoIRPS` pertence a uma coluna
   (`numeroDependentes`: 0 = tabela geral, n = n dependentes) e cada
   `Colaborador` tem `numeroDependentes` (omissão 0, editável nos formulários de
   criar/editar, CHECK ≥ 0 na base). A folha lê numa só consulta os escalões de
   **todas** as colunas da vigência mais recente aplicável ao mês (uma vigência
   nova fecha todas as colunas — `criarEscaloesIRPS`) e, por colaborador, usa a
   maior coluna carregada ≤ `numeroDependentes` (`escolherEscaloesPorDependentes`,
   em `payroll-calculo.ts`): com as colunas 0..m sem lacunas é a coluna
   `min(n, m)`; com lacunas cai para a coluna abaixo, nunca acima. Sem coluna
   aplicável (nenhuma carregada, ou falta a 0 para quem tem 0 dependentes) a
   folha falha com `TABELA_IRPS_EM_FALTA`. Carregar as outras colunas é dado,
   não código: o ecrã `/rh/payroll/tabelas/irps/nova` edita a vigência **por
   colunas** («Adicionar tabela para n dependentes», que começa como cópia da
   geral) e pré-preenche **todas** as colunas vigentes — pré-preencher só a 0
   fazia uma actualização da tabela geral apagar em silêncio as dos dependentes.
   O `CriarEscaloesIRPSSchema` valida cada coluna em separado (escalões 1..n
   contíguos), exige a coluna 0 e, havendo colunas > 0, exige a fonte legal na
   `descricao` (que a listagem mostra como «Fonte:»). **[HUMANO] (#710): a tabela
   legal de retenção por dependentes está por validar no Boletim da República** —
   o seed continua a carregar só a coluna 0, logo a retenção de quem tem
   dependentes é ainda a da tabela geral (a mais), até alguém carregar as colunas
   validadas por esse ecrã.
2. **⚠ Reforma fiscal 2026**: os valores 2026 não foram fixados por não ser
   possível validar o Boletim da República a partir daqui. A tabela seedada é a
   do CIRPS em vigor pré-reforma, com aviso no seed. **Acção para o orquestrador:
   quando o diploma final estiver validado, carregar nova vigência via
   `criarEscaloesIRPSAction` (ou seed) — nunca editar registos existentes.**
3. **Base INSS = bruto (com teto opcional da tabela)** — regra de incidência
   vive na `TabelaINSS`, não no código.
4. **Horas extras**: valor hora = salarioBase/208 (26 dias × 8h), majoração 50%
   por omissão (Lei 23/2007, art. 90) — parâmetros do motor, configuráveis.
5. **Comissões (WS C)**: `Comissao.vendedorId` referencia `User`; não existe
   ligação Colaborador↔User no schema → correspondência por **email** (único por
   tenant em ambos). Comissões APROVADAS criadas no mês, e acertos (ver #751, no fim). Dívida: ligação formal
   Colaborador.userId (mudança de schema partilhada — coordenar).
6. **Cancelamento de folha PROCESSADA** estorna o lançamento (`estornarLancamento`,
   fora da tx principal porque o contrato gere as suas escritas) — append-only.
7. **Débito==crédito por construção**: `montarLancamentoFolha` deriva o líquido
   dos restantes totais em vez de o receber — impossível desequilibrar.
8. **Ponto de extensão para o spec 08 (benefícios)**: `LinhaPayroll.manual=true`
   + `PayrollService.ajustarLinhaManual`/`AjusteLinhaSchema`. O spec 08 pode
   injectar proventos/descontos por colaborador criando linhas manuais antes de
   `marcarProcessada` (ou expor um contrato que o `montarEntrada` consuma —
   ver TODO no serviço). NÃO há dependência actual do spec 08.

## Ficheiros tocados (partilhados → aditivo apenas)
- `prisma/schema/pessoas-projetos.prisma` (bloco no fim + campos aditivos em `Payroll`)
- `prisma/seed/rbac.ts`, `prisma/seed/index.ts`, `src/components/patterns/status-badge.tsx`,
  `src/lib/state-machines.ts` — só acrescentos.
- `package.json`: `@vitest/coverage-v8` (devDependency, para medir a cobertura exigida).

## Correcções pós-review (MAJORs fechados)
1. **`cancelar` recuperável/idempotente**: antes de estornar verifica o estado do
   lançamento via `obterLancamento` (contrato WS D) e salta o estorno se já
   estiver ESTORNADO — um retry após falha parcial completa só os estados
   (teste: "retry após falha parcial é idempotente").
2. **`processarFolhaMes` sem N+1**: pré-agregação fora do loop (comissões,
   `groupBy` de assiduidade e ausências, payrolls existentes e linhas manuais em
   lote — n.º de queries constante) + `{ timeout: 60_000 }` na `$transaction`.
   `montarEntrada` passou a função pura (sem I/O).
3. **`LIQUIDO_NEGATIVO`**: `recalcularPayroll`/`ajustarLinhaManual` rejeitam
   líquido negativo (na MESMA tx — a linha manual não persiste em caso de erro)
   e `marcarProcessada` valida antes de montar o lançamento (testes novos).
- NITs: Zod (`ProcessarFolhaSchema`) nos query params dos mapas CSV; P2002 na
  criação da folha → `FOLHA_JA_EM_PROCESSAMENTO`; `UnsavedChangesGuard` no form;
  taxas removidas dos textos de UI (só as tabelas paramétricas falam de taxas).

## Gaps / dívidas
- **Migration não gerada** (regra): orquestrador corre `prisma migrate dev` — as
  tabelas novas não existem na DB partilhada; testes de payroll usam Prisma
  mockado e motor puro (nenhum teste toca as tabelas novas).
- **Smoke autenticado** (processar → processada → paga → recibo) fica para o
  orquestrador pós-merge (DB só terá as tabelas depois da migration + seed).
- UI de administração das tabelas INSS/IRPS: serviço + actions + validações
  prontos; página admin não construída (fora do caminho crítico).
- Faltas: considera ausências com `dataInicio` dentro do mês (não reparte
  ausências que atravessam meses).
- Recibo PDF minimalista (gerador próprio); layout rico → biblioteca dedicada.
- Mapas INSS/IRPS em CSV genérico — formatos oficiais específicos (ficheiro
  INSS/e-declaração AT) quando houver especificação.
- Pagamento credita sempre `121 Depósitos à ordem` (o PGC seedado não tem conta
  de caixa lançável); movimento físico de caixa opcional via `sessaoCaixaId`.

## Comissões e folha (#751)

Contrato: `src/server/services/comercial/comissao-folha.interface.ts`. Calcular a folha só lê; `marcarProcessada`
tranca as comissões, recusa com `COMISSOES_ALTERADAS` se o valor calculado já não é o devido e grava `Comissao.payrollId`;
`marcarPaga` põe-nas `PAGA` com a data do pagamento; `cancelar` limpa o `payrollId`.

- **Originais**: criadas no mês (limites em UTC, como antes) ou com `transitaFolha`. A janela não se alargou a «todas as
  aprovadas por pagar»: as folhas antigas não gravaram que comissões pagaram, e alargar pagava-as outra vez.
- **Acertos**: seguem a original enquanto está por liquidar; depois entram na primeira folha por processar.
- **Saldo negativo**: a folha leva 0 e as linhas do vendedor transitam inteiras. Descontar no salário exige parecer
  laboral (limites aos descontos) e não está implementado.

- **Venda desfeita sem acerto**: uma comissão que ficou viva numa venda anulada antes do #751 não entra na folha, mesmo
  aprovada. Com acerto entra: foi liquidada, a folha foi cancelada depois, e os dois compensam-se.
- **`COMISSOES_ALTERADAS`** indica os recibos pelo código do colaborador e manda usar **Recalcular** em cada um.
  Processar de novo o mês não chega: salta os colaboradores que ficaram inactivos depois do cálculo.

### Dados anteriores à migração `20261210100000_comissao_acertos`

A migração não escreve dados. Ficam três casos, a decidir por empresa:

1. **Comissões `APROVADA` já pagas por uma folha antiga.** Nada as liga ao recibo: para o sistema estão por pagar.
   Enquanto estiverem assim:
   - anular a venda cancela a comissão, sem acerto a descontar;
   - devolver parte, ou emitir nota de crédito, cria um acerto que **não entra em nenhuma folha**: segue a original, e a
     folha do mês dela já está fechada;
   - «Marcar como paga» continua disponível, e quem o usar a pensar em pagar mesmo paga duas vezes.

   **Contorno**: confirmar no recibo que a folha a pagou e usar «Marcar como paga» na original **antes** de devolver ou
   anular. O acerto seguinte já entra na próxima folha. Depois da devolução é tarde: marcar a original como paga leva o
   acerto com ela, e o valor só se recupera com um ajuste manual no recibo.

   Candidatas (mês da comissão com recibo processado ou pago desse colaborador):

   ```sql
   SELECT c.id, c."tenantId", c."vendaId", c."valorComissao", p.id AS payroll, p.status, p."proventoComissoes",
          SUM(c."valorComissao") OVER (PARTITION BY p.id) AS soma_no_recibo
   FROM "Comissao" c
   JOIN "User" u ON u.id = c."vendedorId"
   JOIN "Colaborador" k ON k."tenantId" = c."tenantId" AND k.email = u.email
   JOIN "Payroll" p ON p."tenantId" = c."tenantId" AND p."colaboradorId" = k.id
     AND p."anoReferencia" = EXTRACT(YEAR FROM c."createdAt") AND p."mesReferencia" = EXTRACT(MONTH FROM c."createdAt")
   WHERE c.status = 'APROVADA' AND c."payrollId" IS NULL AND c."acertoDeId" IS NULL
     AND p.status IN ('PROCESSADO', 'PAGO');
   ```

   Corre-se **uma vez, antes de marcar qualquer comissão como paga**: cada marcação muda a soma, e uma comissão aprovada
   tarde pode fazê-la bater por acaso. `soma_no_recibo` igual a `proventoComissoes` é um indício de que o recibo as pagou;
   confirma-se no recibo. Se for diferente, alguma foi aprovada depois da folha, ou cancelada: decide uma pessoa. A consulta também devolve comissões aprovadas tarde, já depois da migração.
2. **Folha `PROCESSADO` no momento do deploy.** Paga depois, deixa as comissões `APROVADA`, no caso 1. De preferência,
   pagar as folhas processadas e tratar as comissões pelo contorno acima; ou cancelar a folha e processá-la de novo
   **antes** de a pagar, o que liga as comissões ao recibo (exige o período do mês aberto).
3. **Comissões vivas de vendas já anuladas, e vendas antigas sem comissão.** As primeiras
   (`Venda.status IN ('CANCELADA','DEVOLVIDA')` com `Comissao.status IN ('PENDENTE','APROVADA')`) não entram na folha, mas
   continuam a somar nos indicadores e a poder ser marcadas como pagas: cancelam-se no ecrã, salvo se uma folha antiga já
   as pagou (caso 1). As segundas não se recalculam: as regras de então podem já não existir.
