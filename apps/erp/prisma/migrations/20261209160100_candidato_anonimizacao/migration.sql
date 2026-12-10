SET lock_timeout = '5s';

-- #750: eliminação dos dados pessoais de um candidato (a linha fica, sem a pessoa).
ALTER TABLE "Candidato" ADD COLUMN "anonimizadoEm" TIMESTAMP(3);

-- Permissão nova, só para o papel de sistema ADMIN dos tenants existentes: a eliminação é
-- irreversível. Os papéis personalizados são do cliente. O seed faz o mesmo nos futuros. Idempotente.
INSERT INTO "Permission" ("id", "code", "descricao")
VALUES (gen_random_uuid()::text, 'rh:recrutamento:candidatos:delete', 'Eliminar os dados pessoais de um candidato')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
CROSS JOIN "Permission" p
WHERE r."nome" = 'ADMIN'
  AND r."isSystem"
  AND p."code" = 'rh:recrutamento:candidatos:delete'
ON CONFLICT DO NOTHING;
