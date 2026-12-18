-- #713 (PERF-06), critério (b): dá ao tenant de carga um balancete com 3000 linhas (com `zeradas=1`),
-- o tecto do PDF (MAX_LINHAS_PDF_BALANCETE), para o cenário k6 `pos-venda-com-pdf.js`.
--
-- O plano PGC semeado tem ~530 contas; com `zeradas=1` o balancete mostra todas, com ou sem movimento.
-- Acrescentam-se 2458 contas analíticas de nível 3 debaixo da «11 Caixa», sem
-- movimento: o custo do layout do PDF é por linha, não pelo valor.
--
-- Só para tenants `perf-*`. Uso (o psql não está no host):
--   docker exec -i gespro-db psql -U "$U" -d "$D" -v slug=perf-001 < perf/sql/balancete-3000-linhas.sql
-- Para retirar no fim: -v slug=perf-001 -v retirar=1 (apaga só as contas que este ficheiro criou).

\if :{?retirar}
DELETE FROM "ContaPGC" c
 USING "Tenant" t
 WHERE c."tenantId" = t.id AND t.slug = :'slug' AND t.slug LIKE 'perf-%'
   AND c.nome LIKE 'Carga #713 %';
\else
INSERT INTO "ContaPGC" (id, "tenantId", codigo, nome, classe, tipo, natureza, nivel, "contaMaeId",
                        "aceitaLancamento", ativo, "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, mae."tenantId", '11' || lpad(n::text, 5, '0'), 'Carga #713 ' || n,
       mae.classe, mae.tipo, mae.natureza, mae.nivel + 1, mae.id, true, true, now(), now()
  FROM "ContaPGC" mae
  JOIN "Tenant" t ON t.id = mae."tenantId" AND t.slug = :'slug' AND t.slug LIKE 'perf-%'
 CROSS JOIN generate_series(1, 2458) AS n
 WHERE mae.codigo = '11'
ON CONFLICT ("tenantId", codigo) DO NOTHING;
\endif
