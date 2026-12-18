SET lock_timeout = '5s';
-- #581: o `sub` da identidade Keycloak criada pelo pedido, para a retoma idempotente o reclamar.
ALTER TABLE "ChaveIdempotencia" ADD COLUMN "keycloakSubCriado" TEXT;
