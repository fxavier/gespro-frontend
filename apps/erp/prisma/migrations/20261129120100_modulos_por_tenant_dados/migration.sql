-- modulos_por_tenant_dados (ADR-0051 §3, §7 e «Consequências»; spec 26, nó 1.3).
-- Migração de DADOS, escrita à mão. Zero mudança de comportamento no deploy: depois dela, todo o
-- Tenant existente vê todos os módulos ACTIVO, como antes. Idempotente (ON CONFLICT DO NOTHING).
--
-- Os 14 códigos não-Núcleo vêm do catálogo em src/lib/modulos.ts; um teste garante que os códigos
-- na base são um subconjunto do catálogo. O NUCLEO nunca tem linha: é sempre activo.

-- (a) Direito pelo plano: todos os módulos não-Núcleo em todos os planos de origem (§7, Fase 1).
--     O comercial reparte-os depois em /plataforma, sem deploy.
INSERT INTO "PlanoModulo" ("planoCodigo", "modulo")
SELECT p."codigo", m.modulo
FROM "Plano" p
CROSS JOIN (VALUES
  ('FATURACAO'), ('INVENTARIO'), ('ATIVOS'), ('CAIXA'), ('VENDAS_POS'), ('COMPRAS'), ('SERVICOS'),
  ('TESOURARIA'), ('RH'), ('PROJETOS'), ('PRODUCAO'), ('TRANSPORTE'), ('TICKETS'), ('ANALYTICS')
) AS m(modulo)
ON CONFLICT DO NOTHING;

-- (b) «Já usado» para os Tenants existentes (§3): uma linha por módulo não-Núcleo, ligada, com
--     primeiraActivacaoEm preenchida. Intencional — o falso positivo custa um ecrã vazio em Leitura,
--     o falso negativo custaria arquivo fiscal invisível. Os Tenants criados depois desta migração
--     não recebem linha nenhuma (ausência de linha = ligado).
INSERT INTO "ModuloTenant" ("id", "tenantId", "modulo", "ligado", "primeiraActivacaoEm", "updatedAt")
SELECT gen_random_uuid()::text, t."id", m.modulo, true, now(), now()
FROM "Tenant" t
CROSS JOIN (VALUES
  ('FATURACAO'), ('INVENTARIO'), ('ATIVOS'), ('CAIXA'), ('VENDAS_POS'), ('COMPRAS'), ('SERVICOS'),
  ('TESOURARIA'), ('RH'), ('PROJETOS'), ('PRODUCAO'), ('TRANSPORTE'), ('TICKETS'), ('ANALYTICS')
) AS m(modulo)
ON CONFLICT ("tenantId", "modulo") DO NOTHING;

-- (c) Permissão nova core_tenancy:modulos:configurar (ADR-0051 §2), só ao papel de sistema ADMIN
--     dos Tenants existentes (os personalizados são do cliente). O seed faz o mesmo nos futuros.
INSERT INTO "Permission" ("id", "code", "descricao")
VALUES (gen_random_uuid()::text, 'core_tenancy:modulos:configurar', 'Ligar e desligar os módulos do tenant')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
CROSS JOIN "Permission" p
WHERE r."nome" = 'ADMIN'
  AND r."isSystem"
  AND p."code" = 'core_tenancy:modulos:configurar'
ON CONFLICT DO NOTHING;
