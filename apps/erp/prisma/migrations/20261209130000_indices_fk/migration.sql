SET lock_timeout = '5s';

-- #711 (PERF-01): índices nas FK que as cargas de relação do Prisma usam.
--
-- O `include` do Prisma carrega os filhos com `WHERE "fk" IN (...)`, sem tenantId; os índices
-- (tenantId, fk) já existentes não servem esse filtro (o PG17 não tem skip scan). Medição em
-- perf/explain/q08..q10-*.txt.
--
-- CONCURRENTLY: o `prisma migrate deploy` (Prisma 7.8) NÃO envolve a migração numa transacção —
-- corre cada instrução em autocommit, na mesma sessão. Provado numa base descartável: um
-- `CREATE INDEX CONCURRENTLY` aplicado por `migrate deploy` passa (dentro de uma transacção
-- falharia), as instruções antes e depois dele têm txid diferentes e o mesmo backend, e o
-- `lock_timeout` do topo continua em vigor. Por isso: sem tranca de escrita durante a construção.
--
-- Consequência de não haver transacção: se a migração falhar a meio, ficam os índices já
-- construídos e, se a falha foi num CONCURRENTLY, um índice INVALID com o nome definitivo — que o
-- `IF NOT EXISTS` saltaria na repetição. Recuperação: `DROP INDEX CONCURRENTLY` dos índices
-- com `pg_index.indisvalid = false`, `prisma migrate resolve --rolled-back 20261209130000_indices_fk`
-- e novo `migrate deploy`.
--
-- Nomes no padrão do Prisma (`<Modelo>_<campos>_idx`): o `migrate diff` contra o schema fica vazio.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Comissao_vendaId_idx" ON "Comissao"("vendaId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ComponenteBOM_estruturaProdutoId_idx" ON "ComponenteBOM"("estruturaProdutoId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ConsumoProducao_ordemProducaoId_idx" ON "ConsumoProducao"("ordemProducaoId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "HistoricoEstadoVenda_vendaId_idx" ON "HistoricoEstadoVenda"("vendaId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ItemContagemStock_contagemId_idx" ON "ItemContagemStock"("contagemId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ItemCotacao_cotacaoId_idx" ON "ItemCotacao"("cotacaoId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ItemDevolucao_devolucaoId_idx" ON "ItemDevolucao"("devolucaoId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ItemEncomenda_encomendaId_idx" ON "ItemEncomenda"("encomendaId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ItemPedidoCompra_pedidoCompraId_idx" ON "ItemPedidoCompra"("pedidoCompraId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ItemRecebimento_recebimentoCompraId_idx" ON "ItemRecebimento"("recebimentoCompraId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ItemRequisicao_requisicaoCompraId_idx" ON "ItemRequisicao"("requisicaoCompraId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ItemVenda_vendaId_idx" ON "ItemVenda"("vendaId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "LinhaApuramentoIva_apuramentoId_idx" ON "LinhaApuramentoIva"("apuramentoId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "LinhaCorrespondenciaBanco_correspondenciaId_idx" ON "LinhaCorrespondenciaBanco"("correspondenciaId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "LinhaCorrespondenciaContabilidade_correspondenciaId_idx" ON "LinhaCorrespondenciaContabilidade"("correspondenciaId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "LinhaCotacaoComercial_cotacaoComercialId_ordemLinha_idx" ON "LinhaCotacaoComercial"("cotacaoComercialId", "ordemLinha");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "LinhaFatura_faturaId_ordemLinha_idx" ON "LinhaFatura"("faturaId", "ordemLinha");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "LinhaNotaCredito_notaCreditoId_ordemLinha_idx" ON "LinhaNotaCredito"("notaCreditoId", "ordemLinha");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "LinhaNotaDebito_notaDebitoId_ordemLinha_idx" ON "LinhaNotaDebito"("notaDebitoId", "ordemLinha");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "LinhaPayroll_payrollId_idx" ON "LinhaPayroll"("payrollId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "LinhaProforma_proformaId_ordemLinha_idx" ON "LinhaProforma"("proformaId", "ordemLinha");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "LinhaRegularizacaoInventario_regularizacaoId_idx" ON "LinhaRegularizacaoInventario"("regularizacaoId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MovimentoBancario_importacaoId_idx" ON "MovimentoBancario"("importacaoId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MovimentoCaixa_sessaoCaixaId_idx" ON "MovimentoCaixa"("sessaoCaixaId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "NotaCredito_faturaOriginalId_idx" ON "NotaCredito"("faturaOriginalId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "NotaDebito_faturaReferenciaId_idx" ON "NotaDebito"("faturaReferenciaId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PagamentoVenda_vendaId_idx" ON "PagamentoVenda"("vendaId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "PartidaLancamento_lancamentoId_idx" ON "PartidaLancamento"("lancamentoId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Payroll_folhaId_idx" ON "Payroll"("folhaId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "RecebimentoCompra_pedidoCompraId_idx" ON "RecebimentoCompra"("pedidoCompraId");
