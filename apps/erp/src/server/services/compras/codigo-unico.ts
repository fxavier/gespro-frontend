/**
 * Códigos manuais (#116) — fornecedor, serviço e contrato gravam o `codigo` que o formulário
 * envia; a unicidade é a do `@@unique([tenantId, codigo])` do schema. Um código repetido no
 * mesmo tenant chega ao utilizador como regra de negócio (409), nunca como o P2002 cru que o
 * pipeline traduz em «Erro interno».
 */
import 'server-only';

import { BusinessRuleError } from '@/lib/errors';
import { violaUnicidade } from '@/server/db/unicidade';

export async function comCodigoUnico<T>(entidade: string, codigo: string, criar: () => Promise<T>): Promise<T> {
  try {
    return await criar();
  } catch (e) {
    // P2002 na unicidade do `codigo` (e não noutra, ex.: o NUIT do fornecedor).
    if (violaUnicidade(e, 'codigo')) {
      throw new BusinessRuleError('CODIGO_DUPLICADO', `Já existe ${entidade} com o código «${codigo}».`);
    }
    throw e;
  }
}
