SET lock_timeout = '5s';

-- #838 (ADR-0033 §8) — as tabelas de evidência do ciclo contabilístico são append-only também na base,
-- como o AuditLog (#749, mesma passagem para o expurgo do tenant).
--
-- FechoPeriodo, ReaberturaPeriodo: UPDATE e TRUNCATE recusados sempre.
-- EncerramentoExercicio: só mudam, e só de NULL para um valor, as colunas que o serviço escreve depois de
--   criado — `anuladoEm` (reabertura do exercício) e as três keys + `arquivadoEm` (arquivo dos PDF, #365).
--   Qualquer outra coluna, incluindo as que vierem a ser criadas, é imutável.
-- DELETE (nas três): só com a passagem do expurgo aberta, na mesma transacção e para o tenant da linha:
--   SELECT set_config('gespro.apagar_trilho_do_tenant', '<tenantId>', true);
-- O único escritor em produção é `apagarTenantEmTx` (#42).
--
-- Protege contra erros e contra a aplicação, não contra o dono da base.
CREATE FUNCTION "evidencia_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  -- Colunas de EncerramentoExercicio que nascem NULL e se preenchem uma vez.
  preenchiveis text[] := ARRAY['anuladoEm', 'balancoStorageKey', 'dreStorageKey', 'balanceteStorageKey', 'arquivadoEm'];
  coluna text;
BEGIN
  IF TG_OP = 'DELETE' AND OLD."tenantId" = current_setting('gespro.apagar_trilho_do_tenant', true) THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'EncerramentoExercicio'
     AND (to_jsonb(NEW) - preenchiveis) = (to_jsonb(OLD) - preenchiveis) THEN
    FOREACH coluna IN ARRAY preenchiveis LOOP
      IF to_jsonb(OLD) -> coluna <> 'null'::jsonb
         AND (to_jsonb(NEW) -> coluna) IS DISTINCT FROM (to_jsonb(OLD) -> coluna) THEN
        RAISE EXCEPTION '%: a coluna % já está preenchida e não se altera', TG_TABLE_NAME, coluna
          USING HINT = 'Evidência do encerramento (ADR-0035 §8).';
      END IF;
    END LOOP;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% é append-only: % recusado', TG_TABLE_NAME, TG_OP
    USING HINT = 'Evidência do ciclo contabilístico (ADR-0033 §8, #838).';
END;
$$;

CREATE TRIGGER "FechoPeriodo_append_only"
  BEFORE UPDATE OR DELETE ON "FechoPeriodo"
  FOR EACH ROW EXECUTE FUNCTION "evidencia_append_only"();
CREATE TRIGGER "FechoPeriodo_sem_truncate"
  BEFORE TRUNCATE ON "FechoPeriodo"
  FOR EACH STATEMENT EXECUTE FUNCTION "evidencia_append_only"();

CREATE TRIGGER "ReaberturaPeriodo_append_only"
  BEFORE UPDATE OR DELETE ON "ReaberturaPeriodo"
  FOR EACH ROW EXECUTE FUNCTION "evidencia_append_only"();
CREATE TRIGGER "ReaberturaPeriodo_sem_truncate"
  BEFORE TRUNCATE ON "ReaberturaPeriodo"
  FOR EACH STATEMENT EXECUTE FUNCTION "evidencia_append_only"();

CREATE TRIGGER "EncerramentoExercicio_append_only"
  BEFORE UPDATE OR DELETE ON "EncerramentoExercicio"
  FOR EACH ROW EXECUTE FUNCTION "evidencia_append_only"();
CREATE TRIGGER "EncerramentoExercicio_sem_truncate"
  BEFORE TRUNCATE ON "EncerramentoExercicio"
  FOR EACH STATEMENT EXECUTE FUNCTION "evidencia_append_only"();
