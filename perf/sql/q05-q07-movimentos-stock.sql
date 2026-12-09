-- Q05–Q07 (#712, handoff w8-desempenho D4): as consultas da listagem de movimentos de stock,
-- tal como o Prisma as emite depois do desempate por id. Substituir :tenant e :cursor (um id a
-- ~200 000 de profundidade: ORDER BY "createdAt" DESC, id DESC OFFSET 200000 LIMIT 1) e
-- :tecto (o createdAt desse id). Saídas em perf/explain/q0{5,6,7}-*-depois.txt.

-- Q05 — 1.ª página.
EXPLAIN (ANALYZE, BUFFERS) SELECT m.* FROM "MovimentoStock" m
WHERE m."tenantId" = :'tenant'
ORDER BY m."createdAt" DESC, m.id DESC LIMIT 51;

-- Q06 — página funda pelo cursor do Prisma (forma OR) + tecto redundante do stock.service.
EXPLAIN (ANALYZE, BUFFERS) SELECT m.* FROM "MovimentoStock" m
WHERE m."tenantId" = :'tenant' AND m."createdAt" <= :'tecto'
  AND ((m."createdAt" = (SELECT i."createdAt" FROM "MovimentoStock" i WHERE i.id = :'cursor')
        AND m.id <= (SELECT i.id FROM "MovimentoStock" i WHERE i.id = :'cursor'))
       OR m."createdAt" < (SELECT i."createdAt" FROM "MovimentoStock" i WHERE i.id = :'cursor'))
ORDER BY m."createdAt" DESC, m.id DESC LIMIT 51 OFFSET 1;

-- Q07 — keyset explícito (referência).
EXPLAIN (ANALYZE, BUFFERS) SELECT m.* FROM "MovimentoStock" m
WHERE m."tenantId" = :'tenant'
  AND (m."createdAt", m.id) < (SELECT c."createdAt", c.id FROM "MovimentoStock" c WHERE c.id = :'cursor')
ORDER BY m."createdAt" DESC, m.id DESC LIMIT 51;
