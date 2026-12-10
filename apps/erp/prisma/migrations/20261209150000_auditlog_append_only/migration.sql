SET lock_timeout = '5s';

-- #749 (ADR-0015, adenda) — o trilho de auditoria é append-only também na base.
--
-- UPDATE e TRUNCATE: recusados sempre. Inclui o UPDATE que a FK `AuditLog.userId → User`
-- (ON DELETE SET NULL) faria: um `User` com trilho não se apaga, arquiva-se (`deletedAt`).
-- DELETE: só com a passagem aberta, na mesma transacção e para o tenant da linha:
--   SELECT set_config('gespro.apagar_trilho_do_tenant', '<tenantId>', true);
-- O único escritor em produção é `apagarTenantEmTx` (expurgo de registos nunca verificados, #42).
--
-- Protege contra erros e contra a aplicação. NÃO protege contra quem é dono da base: pode abrir a
-- passagem, desligar o trigger ou apagar a tabela.
CREATE FUNCTION "auditlog_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD."tenantId" = current_setting('gespro.apagar_trilho_do_tenant', true) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'AuditLog é append-only: % recusado', TG_OP
    USING HINT = 'O trilho de auditoria não se altera nem se apaga (ADR-0015).';
END;
$$;

CREATE TRIGGER "AuditLog_append_only"
  BEFORE UPDATE OR DELETE ON "AuditLog"
  FOR EACH ROW EXECUTE FUNCTION "auditlog_append_only"();

CREATE TRIGGER "AuditLog_sem_truncate"
  BEFORE TRUNCATE ON "AuditLog"
  FOR EACH STATEMENT EXECUTE FUNCTION "auditlog_append_only"();
