'use server';

/**
 * Server Actions — Módulos por tenant (spec 26, nó 1.8)
 * Configurar (ligar/desligar) os módulos do tenant.
 */

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { createSafeAction } from '@/server/safe-action';
import { ligarModulo, desligarModulo } from '@/server/services/plataforma/modulos.service';
import type { CodigoModulo } from '@/lib/modulos';

const ConfigurarModuloSchema = z.object({
  codigo: z.string().min(1, 'Código do módulo obrigatório'),
  ligado: z.boolean(),
});

/**
 * Liga ou desliga um módulo do tenant.
 * Erros conhecidos:
 *   MODULO_DESCONHECIDO · MODULO_NUCLEO · MODULO_COM_DEPENDENTES (desligar)
 *   MODULO_SEM_DIREITO · MODULO_DEPENDENCIA_INACTIVA (ligar)
 *   Pré-condições específicas: SESSAO_CAIXA_ABERTA · RECONCILIACAO_EM_ANDAMENTO ·
 *   RESERVAS_STOCK_ACTIVAS.
 *
 * A mensagem de MODULO_COM_DEPENDENTES contém os códigos dos dependentes activos;
 * a UI cliente traduz os códigos para nomes via MODULOS[c].nome.
 */
export const configurarModulo = createSafeAction({
  permission: 'core_tenancy:modulos:configurar',
  schema: ConfigurarModuloSchema,
  revalidate: { paths: ['/definicoes/modulos'] },
  handler: async ({ codigo, ligado }, ctx) => {
    if (ligado) {
      await ligarModulo(ctx, codigo as CodigoModulo);
    } else {
      await desligarModulo(ctx, codigo as CodigoModulo);
    }
    // Invalidar o layout inteiro para que o re-render após router.refresh()
    // recalcule as permissões efectivas e actualize a barra lateral.
    revalidatePath('/', 'layout');
  },
});
