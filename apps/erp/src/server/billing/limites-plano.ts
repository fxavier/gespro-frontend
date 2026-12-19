import 'server-only';
import { BusinessRuleError } from '@/lib/errors';
import { prismaBase } from '@/server/db/client';

/**
 * Limites do plano (ADR-0027 §2–§4, issue #98).
 *
 * Só LÊ o limite: a contagem fica com cada ponto de verificação (criar/reactivar
 * `User`, criar/passar a `Localizacao` ARMAZEM activa), como o ADR-0027 §3 pede.
 * O plano vem da `Assinatura` (§5) — nunca da `ConfiguracaoFiscal` — e os números da tabela
 * `Plano` (ADR-0049 §2), lidos a cada verificação: mudar um limite na base vale de imediato,
 * sem deploy, para todos os Tenants nesse plano (arquivado ou não).
 */
export type RecursoLimitado = 'utilizadores' | 'armazens';

/** O mínimo de que o helper precisa — serve ao `prismaBase`, ao `prisma` estendido e a uma tx. */
interface LeitorAssinatura {
  assinatura: {
    findUnique(args: {
      where: { tenantId: string };
      select: { plano: { select: typeof CAMPOS_PLANO } };
    }): Promise<{ plano: PlanoLimites | null } | null>;
  };
}

const CAMPOS_PLANO = { nome: true, limiteUtilizadores: true, limiteArmazens: true } as const;

interface PlanoLimites {
  nome: string;
  limiteUtilizadores: number;
  limiteArmazens: number;
}

const COLUNA: Record<RecursoLimitado, 'limiteUtilizadores' | 'limiteArmazens'> = {
  utilizadores: 'limiteUtilizadores',
  armazens: 'limiteArmazens',
};

/**
 * Limite do recurso no plano do tenant, ou `null` quando não há limite:
 * tenant sem Assinatura, limite ausente ou `-1`.
 * Em TRIAL valem os limites do plano escolhido.
 */
export async function limiteDoPlano(
  db: LeitorAssinatura,
  tenantId: string,
  recurso: RecursoLimitado,
): Promise<{ limite: number; planoNome: string } | null> {
  const assinatura = await db.assinatura.findUnique({
    where: { tenantId },
    select: { plano: { select: CAMPOS_PLANO } },
  });
  const plano = assinatura?.plano;
  if (!plano) return null;
  const limite = plano[COLUNA[recurso]];
  if (typeof limite !== 'number' || limite < 0) return null;
  return { limite, planoNome: plano.nome };
}

const CODIGO: Record<RecursoLimitado, string> = {
  utilizadores: 'LIMITE_PLANO_UTILIZADORES',
  armazens: 'LIMITE_PLANO_ARMAZENS',
};

const DESCRICAO: Record<RecursoLimitado, (n: number) => string> = {
  utilizadores: (n) => `${n} ${n === 1 ? 'utilizador activo' : 'utilizadores activos'}`,
  armazens: (n) => `${n} ${n === 1 ? 'armazém activo' : 'armazéns activos'}`,
};

/**
 * Recusa quando acrescentar mais um excede o limite. `contarActivos` só corre
 * quando há limite. Desactivar nunca passa por aqui (ADR-0027 §4).
 *
 * Sozinha NÃO chega (#560): conta fora da tx da escrita, e N pedidos simultâneos lêem a
 * mesma contagem. Serve de pré-verificação barata (recusar antes do Keycloak); a decisão
 * que vale é a de `exigirLugarNoPlanoEmTx`, na tx que escreve.
 */
export async function exigirLugarNoPlano(
  db: LeitorAssinatura,
  tenantId: string,
  recurso: RecursoLimitado,
  contarActivos: () => Promise<number>,
): Promise<void> {
  const l = await limiteDoPlano(db, tenantId, recurso);
  if (!l) return;
  if ((await contarActivos()) < l.limite) return;
  throw new BusinessRuleError(
    CODIGO[recurso],
    `O plano ${l.planoNome} permite até ${DESCRICAO[recurso](l.limite)}, e esse limite já foi atingido. ` +
      'Para acrescentar mais, mude de plano em Definições › Subscrição (/definicoes/faturacao)' +
      (recurso === 'utilizadores' ? ' ou desactive um utilizador.' : ' ou desactive um armazém.'),
  );
}

/**
 * O mínimo de que a verificação trancada precisa: ler a Assinatura, tomar a tranca e contar
 * — tudo na tx de quem vai escrever.
 */
interface TxLimites extends LeitorAssinatura, ContadorActivos {
  $executeRaw(query: TemplateStringsArray, ...values: unknown[]): Promise<number>;
}

interface ContadorActivos {
  user: { count(args: { where: { tenantId: string; ativo: true } }): Promise<number> };
  localizacao: {
    count(args: {
      where: { tenantId: string; tipo: 'ARMAZEM'; ativa: true; deletedAt: null };
    }): Promise<number>;
  };
}

/**
 * Versão trancada de `exigirLugarNoPlano` (#560): corre DENTRO da tx que vai criar/reactivar,
 * toma `pg_advisory_xact_lock(hashtext('limite-plano:<recurso>:<tenantId>'))` e só então
 * conta — dois pedidos simultâneos deixam de ler a mesma contagem. A tranca dura até ao fim
 * da tx do chamador, que tem de escrever (create/update) ANTES do commit; quem chega a seguir
 * já vê o lugar ocupado.
 *
 * Sem limite (sem Assinatura, -1) não se tranca nada: não há contagem a proteger.
 * A tx que a toma só conta e escreve a linha do recurso — nunca espera por outras linhas de
 * negócio — logo não entra na ordem de trancas do CLAUDE.md.
 */
export async function exigirLugarNoPlanoEmTx(
  tx: TxLimites,
  tenantId: string,
  recurso: RecursoLimitado,
): Promise<void> {
  const chave = `limite-plano:${recurso}:${tenantId}`;
  await exigirLugarNoPlano(tx, tenantId, recurso, async () => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${chave}::text))`;
    return contarActivosEm(tx, tenantId, recurso);
  });
}

/**
 * As contagens do ADR-0027 §2 — uma por recurso, partilhadas pelos pontos de verificação
 * (`user-admin`, `stock`) e pelo aviso de Excedido (#39), para não divergirem.
 */
function contarActivosEm(db: ContadorActivos, tenantId: string, recurso: RecursoLimitado): Promise<number> {
  return recurso === 'utilizadores'
    ? db.user.count({ where: { tenantId, ativo: true } })
    : db.localizacao.count({ where: { tenantId, tipo: 'ARMAZEM', ativa: true, deletedAt: null } });
}

export const CONTAR_ACTIVOS: Record<RecursoLimitado, (tenantId: string) => Promise<number>> = {
  utilizadores: (tenantId) => contarActivosEm(prismaBase, tenantId, 'utilizadores'),
  armazens: (tenantId) => contarActivosEm(prismaBase, tenantId, 'armazens'),
};

export interface Excesso {
  recurso: RecursoLimitado;
  planoNome: string;
  limite: number;
  activos: number;
  /** Quantos acima do limite (sempre > 0). */
  acima: number;
}

/**
 * Excedido (ADR-0027 §4, #39): os recursos em que o tenant tem mais activos do que o plano
 * permite — por descida de plano ou por um limite baixado no catálogo. Só lê; nunca desactiva.
 */
export async function excessosDoPlano(tenantId: string): Promise<Excesso[]> {
  const excessos: Excesso[] = [];
  for (const recurso of ['utilizadores', 'armazens'] as const) {
    const l = await limiteDoPlano(prismaBase, tenantId, recurso);
    if (!l) continue;
    const activos = await CONTAR_ACTIVOS[recurso](tenantId);
    if (activos > l.limite) {
      excessos.push({ recurso, planoNome: l.planoNome, limite: l.limite, activos, acima: activos - l.limite });
    }
  }
  return excessos;
}
