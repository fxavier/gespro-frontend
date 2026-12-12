-- #861 — regras ESCALONADA sem `valorMinimo` (anteriores ao #815) nunca se aplicaram: o motor só as usa
-- a partir do valor mínimo. Desactivam-se, com o motivo na descrição; nenhuma comissão muda, porque
-- nenhuma venda alguma vez casou com elas. Reactivar exige indicar o mínimo (`atualizarRegra`).
UPDATE "RegraComissao"
   SET "ativa" = false,
       "updatedAt" = now(),
       "descricao" = left(
         '[Desactivada: escalonada sem valor mínimo, nunca se aplicava — #861] ' || coalesce("descricao", ''),
         500)
 WHERE "tipo" = 'ESCALONADA'
   AND "valorMinimo" IS NULL
   AND "ativa" = true;
