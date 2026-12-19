-- #954 — histórico do cliente para as notas de crédito anteriores ao #947 (PR #950).
--
-- Migração de DADOS, escrita à mão: append-only (só INSERT, nenhuma entrada existente se altera)
-- e idempotente (cada INSERT só escreve onde não há entrada equivalente — mesma referência, tipo
-- NOTA_CREDITO e estado; a compensação na factura também pela descrição, que leva o número da NC).
-- Copia o que os caminhos vivos de faturacao.service escrevem desde o #950:
--   1. emissão (emitirNotaCreditoEmTx)            → referência da NC, PENDENTE, total, data de emissão;
--   2. liquidação (liquidarNotaCreditoNucleoEmTx) → referência da NC, CONCLUIDO, total, dataLiquidacao;
--   3. abate à factura original (compensarNaFaturaOriginalEmTx) → referência da FACTURA, CONCLUIDO,
--      valor abatido = total − o que a liquidação devolveu (débitos do lançamento de liquidação),
--      dataLiquidacao. Não há abate na DEVOLUCAO nem na troca (o abate é ao documento da troca);
--   4. cancelamento (cancelarNotaCredito)         → referência da NC, CANCELADO, total. A NC não guarda
--      a data do cancelamento: usa-se a do trilho (AuditLog CANCELAR), senão a do lançamento de
--      estorno, senão o updatedAt (o cancelamento é a última escrita de uma NC cancelada).
-- O cliente é sempre o da factura original (a NC não tem cliente próprio). O autor é o do trilho do
-- acto (LIQUIDAR/CANCELAR) quando existe, senão quem emitiu a NC. HistoricoTransacao não tem
-- trigger nenhum: os INSERT passam.

-- 1. Emissão
INSERT INTO "HistoricoTransacao"
  ("id", "tenantId", "clienteId", "tipo", "referencia", "descricao", "valor", "currency", "dataTransacao", "status", "userId")
SELECT gen_random_uuid()::text, n."tenantId", f."clienteId", 'NOTA_CREDITO'::"TipoHistoricoTransacao", n."numero",
       'Nota de crédito ' || n."numero" || ' — ' || n."motivo" || ' (factura ' || f."numero" || ')',
       n."total", f."moeda", n."dataEmissao", 'PENDENTE'::"StatusHistoricoTransacao", n."emitidoPorId"
  FROM "NotaCredito" n
  JOIN "Fatura" f ON f."id" = n."faturaOriginalId" AND f."tenantId" = n."tenantId"
  JOIN "Cliente" c ON c."id" = f."clienteId"
 WHERE n."status" IN ('EMITIDA', 'LIQUIDADA', 'CANCELADA')
   AND NOT EXISTS (
         SELECT 1 FROM "HistoricoTransacao" h
          WHERE h."tenantId" = n."tenantId" AND h."tipo" = 'NOTA_CREDITO'
            AND h."referencia" = n."numero" AND h."status" = 'PENDENTE');

-- 2. Liquidação
INSERT INTO "HistoricoTransacao"
  ("id", "tenantId", "clienteId", "tipo", "referencia", "descricao", "valor", "currency", "dataTransacao", "status", "userId")
SELECT gen_random_uuid()::text, n."tenantId", f."clienteId", 'NOTA_CREDITO'::"TipoHistoricoTransacao", n."numero",
       'Liquidação da nota de crédito ' || n."numero" ||
         CASE
           WHEN n."formaLiquidacao" = 'DEVOLUCAO' THEN ' — devolvida'
           WHEN n."formaLiquidacao" = 'COMPENSACAO' AND troca."existe" THEN ' — compensada no documento da troca'
           WHEN n."formaLiquidacao" = 'COMPENSACAO' THEN ' — compensada na factura ' || f."numero"
           ELSE ''
         END,
       n."total", n."moeda", COALESCE(n."dataLiquidacao", a."createdAt", n."updatedAt"), 'CONCLUIDO'::"StatusHistoricoTransacao",
       COALESCE(a."userId", n."emitidoPorId")
  FROM "NotaCredito" n
  JOIN "Fatura" f ON f."id" = n."faturaOriginalId" AND f."tenantId" = n."tenantId"
  JOIN "Cliente" c ON c."id" = f."clienteId"
  CROSS JOIN LATERAL (
         SELECT EXISTS (
                  SELECT 1 FROM "Devolucao" d
                    JOIN "Troca" t ON t."devolucaoId" = d."id" AND t."tenantId" = d."tenantId"
                   WHERE d."notaCreditoId" = n."id" AND d."tenantId" = n."tenantId") AS "existe") troca
  LEFT JOIN LATERAL (
         SELECT al."userId", al."createdAt" FROM "AuditLog" al
          WHERE al."tenantId" = n."tenantId" AND al."entity" = 'NotaCredito' AND al."entityId" = n."id"
            AND al."data"->>'operacao' = 'LIQUIDAR'
          ORDER BY al."createdAt" DESC LIMIT 1) a ON TRUE
 WHERE n."status" = 'LIQUIDADA'
   AND NOT EXISTS (
         SELECT 1 FROM "HistoricoTransacao" h
          WHERE h."tenantId" = n."tenantId" AND h."tipo" = 'NOTA_CREDITO'
            AND h."referencia" = n."numero" AND h."status" = 'CONCLUIDO');

-- 3. Abate à factura original
INSERT INTO "HistoricoTransacao"
  ("id", "tenantId", "clienteId", "tipo", "referencia", "descricao", "valor", "currency", "dataTransacao", "status", "userId")
SELECT gen_random_uuid()::text, n."tenantId", f."clienteId", 'NOTA_CREDITO'::"TipoHistoricoTransacao", f."numero",
       'Compensação pela nota de crédito ' || n."numero",
       n."total" - devolvido."valor", f."moeda", COALESCE(n."dataLiquidacao", a."createdAt", n."updatedAt"), 'CONCLUIDO'::"StatusHistoricoTransacao",
       COALESCE(a."userId", n."emitidoPorId")
  FROM "NotaCredito" n
  JOIN "Fatura" f ON f."id" = n."faturaOriginalId" AND f."tenantId" = n."tenantId"
  JOIN "Cliente" c ON c."id" = f."clienteId"
  CROSS JOIN LATERAL (
         SELECT COALESCE(SUM(p."valor"), 0) AS "valor" FROM "PartidaLancamento" p
          WHERE p."lancamentoId" = n."lancamentoLiquidacaoId" AND p."tenantId" = n."tenantId"
            AND p."tipo" = 'DEBITO') devolvido
  LEFT JOIN LATERAL (
         SELECT al."userId", al."createdAt" FROM "AuditLog" al
          WHERE al."tenantId" = n."tenantId" AND al."entity" = 'NotaCredito' AND al."entityId" = n."id"
            AND al."data"->>'operacao' = 'LIQUIDAR'
          ORDER BY al."createdAt" DESC LIMIT 1) a ON TRUE
 WHERE n."status" = 'LIQUIDADA'
   AND n."formaLiquidacao" = 'COMPENSACAO'
   AND n."total" - devolvido."valor" > 0
   AND NOT EXISTS (
         SELECT 1 FROM "Devolucao" d
           JOIN "Troca" t ON t."devolucaoId" = d."id" AND t."tenantId" = d."tenantId"
          WHERE d."notaCreditoId" = n."id" AND d."tenantId" = n."tenantId")
   AND NOT EXISTS (
         SELECT 1 FROM "HistoricoTransacao" h
          WHERE h."tenantId" = n."tenantId" AND h."tipo" = 'NOTA_CREDITO'
            AND h."referencia" = f."numero" AND h."status" = 'CONCLUIDO'
            AND h."descricao" = 'Compensação pela nota de crédito ' || n."numero");

-- 4. Cancelamento
INSERT INTO "HistoricoTransacao"
  ("id", "tenantId", "clienteId", "tipo", "referencia", "descricao", "valor", "currency", "dataTransacao", "status", "userId")
SELECT gen_random_uuid()::text, n."tenantId", f."clienteId", 'NOTA_CREDITO'::"TipoHistoricoTransacao", n."numero",
       'Cancelamento da nota de crédito ' || n."numero" || COALESCE(' — ' || n."motivoCancelamento", ''),
       n."total", n."moeda", COALESCE(a."createdAt", e."data", n."updatedAt"), 'CANCELADO'::"StatusHistoricoTransacao",
       COALESCE(a."userId", n."emitidoPorId")
  FROM "NotaCredito" n
  JOIN "Fatura" f ON f."id" = n."faturaOriginalId" AND f."tenantId" = n."tenantId"
  JOIN "Cliente" c ON c."id" = f."clienteId"
  LEFT JOIN "Lancamento" e ON e."id" = n."lancamentoEstornoId" AND e."tenantId" = n."tenantId"
  LEFT JOIN LATERAL (
         SELECT al."userId", al."createdAt" FROM "AuditLog" al
          WHERE al."tenantId" = n."tenantId" AND al."entity" = 'NotaCredito' AND al."entityId" = n."id"
            AND al."data"->>'operacao' = 'CANCELAR'
          ORDER BY al."createdAt" DESC LIMIT 1) a ON TRUE
 WHERE n."status" = 'CANCELADA'
   AND NOT EXISTS (
         SELECT 1 FROM "HistoricoTransacao" h
          WHERE h."tenantId" = n."tenantId" AND h."tipo" = 'NOTA_CREDITO'
            AND h."referencia" = n."numero" AND h."status" = 'CANCELADO');
