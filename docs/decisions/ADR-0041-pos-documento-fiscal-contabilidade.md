# ADR-0041 — Venda POS emite documento fiscal e lança na contabilidade

- **Estado**: Aceite (2026-12-19) — a decisão 1 continua à espera de confirmação legal (#64)
- **Data**: 2026-10-02
- **Contexto**: Uma venda POS dá baixa ao stock e regista caixa, mas não emite documento fiscal nem lança na contabilidade — o IVA liquidado, o caixa (111) e a receita (711) das vendas de balcão não existem para o apuramento, o balancete, a DRE nem a DFC
- **Depende de**: [ADR-0033](./ADR-0033-exercicio-contabilistico.md) (períodos), [ADR-0034](./ADR-0034-apuramento-iva.md) (apuramento do IVA)
- **Relacionados**: [ADR-0037](./ADR-0037-demonstracao-fluxos-caixa.md) (DFC), [ADR-0039](./ADR-0039-nota-debito-contabilidade.md) (ND e anulação por estorno)

## Contexto

`VendaService.criar` (origem `POS`) cria a `Venda`, dá baixa ao stock e grava um `MovimentoCaixa` pelo
**total**, qualquer que seja o meio de pagamento. Não há `Fatura`, `Venda.faturaId` fica `null` e nada
chega ao razão. O ADR-0034 apura o IVA a partir do razão e exige que cada documento tenha lançamento
(`DOCUMENTO_SEM_LANCAMENTO`); a venda POS escapa aos dois. O PHC CS resolve isto emitindo um documento
de facturação no POS e integrando-o na contabilidade quando é gravado.

## Decisão

### 1. Tipo de documento — Factura-Recibo e Factura

- Venda paga no acto: **Factura-Recibo**, uma `Fatura` numerada na série nova
  `TipoSerieDocumento.FATURA_RECIBO` (prefixo `FR`), nascida `PAGA` (`totalPago = total`).
- Venda a crédito (pagamento `CREDITO`, sozinho ou com outros meios): **Factura** na série `FATURA`,
  nascida `EMITIDA` (ou `PARCIALMENTE_PAGA` quando parte foi recebida no acto), com o valor em dívida em 411. Exige cliente identificado (`CLIENTE_OBRIGATORIO_CREDITO`).
- A designação do documento vem do tipo da série (como já faz o PDF via `ROTULO_TIPO_SERIE`); não se
  acrescenta `Fatura.tipo`.
- Série por tenant, não por ponto de venda: o GestPro não tem a entidade «ponto de venda».
- **Por confirmar** (issue `[HUMANO]`): se o regime moçambicano aceita a Factura-Recibo a consumidor final
  sem NUIT e qual o limite. Até lá o desenho não muda; muda, quando muito, o rótulo.

### 2. Consumidor final — cliente técnico

`Fatura.clienteId` continua obrigatório. Cada tenant tem um cliente técnico **Consumidor Final**
(código `CF-000000`, NUIT `999999999`), criado no `tenant-bootstrap` e, para os tenants que já existem, na
migração. Uma venda POS sem cliente factura contra ele. Não se abre excepção no mapa de IVA nem na
integridade referencial.

O cliente técnico é **protegido**: `ClienteService.atualizar` e `desativar` recusam-no com
`CLIENTE_TECNICO_PROTEGIDO` e não mudam nada. O NUIT `999999999` é uma sentinela que o validador
`nuit()` recusa de propósito — nunca entra por formulário, só pelo bootstrap e pela migração. A confirmar
com a questão legal do §1.

### 3. Lançamento por documento, na mesma transacção

Cada documento lança o seu (`Fatura.lancamentoId`), no diário `VENDAS`, `origem: VENDA` — é o que a
pré-condição `DOCUMENTO_SEM_LANCAMENTO` já assume. Venda, documento, lançamento, stock e caixa ficam numa
**única** `$transaction`; uma falha em qualquer passo não deixa nada gravado.

| Conta | D/C | Valor |
|---|---|---|
| meio de pagamento (§4), por linha de pagamento | D | valor aplicado à venda |
| 711 Vendas — Mercadorias | C | base tributável |
| 44331 IVA liquidado — operações gerais | C | IVA |

Invariante: `Σ débitos = Σ créditos = total`. As linhas da factura e o IVA saem do mesmo cálculo de
totais da facturação (por linha, a 2 casas), não do cálculo antigo do POS.

O núcleo `emitirDocumentoEmTx(tx, …)` passa a ser partilhado por `emitirFatura`,
`converterProformaEmFatura` (que até aqui não lançava — corrigido) e o POS. O travão de e-mail
confirmado fica **fora** do núcleo, em quem tem sessão; no POS aplica-se na abertura da sessão (§6).
O núcleo grava também `Fatura.nuitCliente` (NUIT congelado).

### 4. Conta por meio de pagamento

`PagamentoVenda.valor` é o valor **aplicado à venda** (líquido de troco); `troco` é informativo.
`Σ pagamentos.valor = total`, senão `PAGAMENTOS_NAO_BATEM_TOTAL`.

| Meio | Conta a débito |
|---|---|
| `DINHEIRO` | 111 Caixa; gera `MovimentoCaixa` pelo valor (só esta parte) |
| `CARTAO`, `TRANSFERENCIA`, `MPESA`, `EMOLA` | a `ContaBancaria` configurada para o meio (`ContaMeioPagamentoPOS`); sem configuração, **121 Depósitos à ordem** |
| `CREDITO` | 411 Clientes c/c |

A conta de omissão segue o princípio do `PGC_FATURACAO`: os códigos fixos são o fallback, a configuração
por tenant manda. A configuração valida a compatibilidade com `TIPOS_CONTA_POR_FORMA` (M-Pesa e e-Mola
só em `CARTEIRA_MOVEL`).

Configura-se em `/contabilidade/configuracoes/meios-pagamento-pos` com a permissão existente
`financas:configurar` (não uma permissão própria: uma permissão nova não chega aos papéis dos tenants
existentes sem novo seed). Desactivar uma `ContaBancaria` configurada **não** muda o débito — a conta PGC
continua válida e o dinheiro entrou lá; recusar a venda ao balcão ou cair em silêncio na 121 seriam
piores. A página avisa por linha e a configuração corrige-se lá.

### 5. Idempotência

O terminal gera uma chave por tentativa de venda; `Venda.chaveIdempotencia` com
`@@unique([tenantId, chaveIdempotencia])`. Um retry com a mesma chave devolve a venda já gravada e não
emite segundo documento.

### 6. Período e e-mail falham na abertura da sessão POS

`abrirSessaoPOS` recusa se o período contabilístico de hoje não estiver aberto (`PERIODO_FECHADO`) ou se
o e-mail não estiver confirmado (`EMAIL_POR_CONFIRMAR_EMISSAO`), e confirma que a sessão de caixa existe,
está aberta e é do utilizador. A venda continua a ser recusada pelo lançamento se o período fechar entretanto.

### 7. Estados da venda POS

A venda POS nasce `CONCLUIDA` quando paga e `FATURADA` quando a crédito — deixa de ficar `PENDENTE`
para sempre, que impedia o fecho da sessão POS.

### 8. Ciclo de vida

Nunca se altera nem apaga o documento. Anular uma venda POS, devolver ou trocar emite **nota de crédito**
pelo núcleo em transacção (`emitirNotaCreditoEmTx`) com o estorno contabilístico do
`construirLancamentoNotaCredito`, reentrada de stock e, quando houve dinheiro devolvido, saída de caixa e
liquidação da NC por devolução. A troca emite nova Factura-Recibo pelo mesmo caminho da venda. O fecho de
sessão não gera lançamentos.

**Troca — como a NC paga a nova Factura-Recibo.** A NC da devolução (C 411) paga o documento de substituição
até ao seu valor: a Factura-Recibo leva uma partida D 411 pelo valor compensado (como um meio `CREDITO`) e a NC
liquida-se por `COMPENSACAO` por esse valor. Os `PagamentoVenda` da venda de substituição registam **só** o
dinheiro/banco que mudou de mãos (a diferença); a ligação ao crédito faz-se por `Troca → Devolucao → NotaCredito`,
por isso `Σ PagamentoVenda = total − compensado` nessa venda. Se o substituto for mais barato, o excedente
devolve-se em numerário (D 411 / C 111 + `MovimentoCaixa` DEVOLUCAO) no mesmo lançamento de liquidação. A venda
de troca não se anula pelo POS (`VENDA_DE_TROCA`): corrige-se em Facturação, por NC.

**Devolução — reembolso.** Com sessão de caixa, o reembolso sai da gaveta (D 411 / C 111) e a NC fica
liquidada. Sem sessão de caixa a NC fica `EMITIDA` e liquida-se depois em Facturação, por exemplo por banco.
A anulação POS (acima) devolve pelos meios originais; a devolução, pelo que fisicamente sai.

### 9. Fora de âmbito (issues próprias)

- **Custo das vendas** (D 611 / C inventário) e a conta folha de mercadorias em armazém (D4): sem custo de
  saída (não há custo médio; `MovimentoStock` não guarda custo), um lançamento a `precoCompra` seria um
  número inventado com aspecto de contabilidade. Fica para uma issue com custo médio ponderado; a conta
  folha entra com o primeiro escritor.
- **Conta de vendas por artigo/família**: hoje não há modelo; 711 é a omissão.
  *Adenda (#333, 2026-12)*: resolvida ao nível **família** — `ContaVendasCategoria` (família → conta do grupo 71,
  omissão 711 pela ausência de linha), um único resolvedor `resolverReceitasPorConta` usado pela factura, pela venda
  POS e pelo estorno da nota de crédito; ecrã `/contabilidade/configuracoes/contas-vendas-familia`. O nível artigo
  fica por pedir.
  *Adenda (#917, 2026-12)*: a nota de crédito estorna a receita na conta que a **factura original** creditou, não
  na que o mapeamento der no acto da NC (mudar a família de 712 para 713 entre os dois documentos deixava 712 com
  saldo e 713 negativo). Cada linha de factura grava, na emissão, a sua conta (`LinhaFatura.contaVendasCodigo`,
  protegida pelo trigger do #571); o resolvedor passa a `resolverContasVendas` (uma conta por linha) +
  `agruparReceitasPorConta`. A NC usa, por produto, a conta gravada na factura (`contasVendasDaFatura`) — vale
  para NC total e parcial; linhas sem produto ficam em 711 (a conta de qualquer linha sem produto) e um produto
  que a factura não tem segue a regra em vigor. Não se reparte proporcionalmente o lançamento da factura: uma NC
  parcial de uma só família estornaria contas que essa família nunca creditou. As linhas anteriores foram
  preenchidas na migração pelo lançamento de emissão (`Fatura.lancamentoId`) quando este credita uma só conta 71x
  e, havendo várias, pela regra em vigor; o resto, 711. Com o #949 a coluna passou a obrigatória: os seeds gravam a
  conta que o lançamento de emissão deles credita (711).
- **Modo de integração diferido**: só o modo imediato é implementado. *Especificado no [ADR-0057](./ADR-0057-pos-integracao-contabilistica-diferida.md) (#334, Proposto): um lançamento por sessão POS e período, no fecho da sessão.*
- **Vendas POS históricas sem documento**: lacuna aceite e documentada; a regularização por script é
  issue própria. O seed de demonstração não muda (as golden da DFC e da projecção dependem dele).
- **QR/hash** do documento fiscal: nenhuma `Fatura` os tem hoje; é transversal.

**Adenda (2026-10-21, decisão humana — #612).** As vendas convertidas de encomenda antes do #608 (#563) têm
lançamento D 411 / C 711 / C 44331 com origem na venda mas nenhum documento. Estas regularizam-se com emissão
retroactiva (`scripts/regularizar-vendas-encomenda.ts`), por venda numa só transacção (D1): estorno do
lançamento antigo e emissão pela via do POS (`emitirDocumentoEmTx`, FR ou Factura conforme os pagamentos),
ambos com a **data do lançamento antigo** (D2); período fechado ou IVA apurado → nada escrito para essa
venda, motivo no relatório (D3). O que as distingue das vendas POS históricas acima: a receita e o IVA **já
estão no período** pelo lançamento antigo — a regularização só troca um lançamento sem documento por um com
documento, no mesmo dia; nas vendas POS (#335) não há lançamento nenhum, e emitir-lhes documento retroactivo
acrescentaria receita e IVA a períodos passados, com numeração fora de ordem. A objecção da numeração
mantém-se aqui (os números saem da série do ano, depois dos já emitidos) e foi aceite pelo humano para este
caso; não decide o #335.

**Adenda (2026-12-18 — #335, #753, opção recomendada nas issues).** As vendas POS históricas regularizam-se por
script (`scripts/regularizar-vendas-pos.ts`, dry-run por omissão, `--aplicar` para escrever): vendas `origem POS`
`CONCLUIDA`/`FATURADA` sem `faturaId`, por venda numa só transacção, pela mesma emissão do POS de hoje
(`emitirDocumentoEmTx` + `construirLancamentoVendaPOS`): Factura-Recibo se paga, Factura se tem parte a crédito,
contra o Consumidor Final se não tem cliente. Data do documento e do lançamento = **`Venda.dataVenda`**, nunca
re-datada. A objecção acima resolve-se pelas recusas do núcleo, que bloqueiam a venda (nada escrito, motivo no
relatório, saída 2): período fechado (`PERIODO_FECHADO`), IVA já apurado (`PERIODO_IVA_APURADO` — o IVA declarado
não muda) e documento posterior na série (`DATA_ANTERIOR_AO_ULTIMO_DOCUMENTO_DA_SERIE`, #731 — a numeração nunca
fica fora de ordem). Caixa, stock, estado da venda e comissões não se tocam. Bloqueadas também, para decisão
manual: venda com documento vivo já apontado a ela, com devolução, ou com algum lançamento de origem nela. As
bloqueadas ficam registadas no relatório e são a excepção aceite pela #753. O seed de demonstração continua a
gerar vendas POS sem documento (golden da DFC/projecção); no `demo` local todas saem bloqueadas pelo #731.

## Consequências

- O apuramento do IVA passa a ver as vendas POS no razão **e** nos documentos (base 44331 coerente).
- O balancete, a DRE e a DFC reflectem 111/121/711/44331 das vendas de balcão; a DFC não precisa de
  alterações (classifica por variação de saldo de conta).
- O fecho de caixa bate certo com vendas mistas: só o dinheiro entra na gaveta.
- A transacção da venda ganha um punhado de inserções e nenhuma leitura pesada.
