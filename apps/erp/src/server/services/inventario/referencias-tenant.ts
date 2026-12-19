// Chaves estrangeiras vindas do cliente têm de ser do tenant da sessão (#659).
import 'server-only';
import { prismaBase } from '@/server/db/client';
import { NotFoundError } from '@/lib/errors';
import type { Ctx, TxClient } from '@/server/services/types';

/**
 * Modelos que o inventário referencia. As FKs entre domínios (fornecedor, departamento, projecto,
 * utilizador) são escalares e as relações dentro do domínio só exigem que a linha exista: em
 * nenhum caso a base sabe de tenants, por isso quem grava confirma. Só a existência POR TENANT —
 * não se lê nada do outro domínio, e um id de outro tenant é indistinguível de um id inexistente
 * (404, nunca 403).
 */
export type ModeloReferenciado =
  | 'user'
  | 'fornecedor'
  | 'departamento'
  | 'projeto'
  | 'localizacao'
  | 'categoriaAtivo'
  | 'categoriaProduto'
  | 'produto'
  | 'varianteProduto';

export type Referencia = {
  modelo: ModeloReferenciado;
  /** Um id, uma lista, ou nada (campo não enviado ⇒ nada a verificar). */
  ids: string | readonly string[] | null | undefined;
  /** Mensagem do 404, ex.: «Fornecedor não encontrado». */
  mensagem: string;
};

function contar(db: TxClient, modelo: ModeloReferenciado, ids: string[], tenantId: string): Promise<number> {
  const where = { id: { in: ids }, tenantId };
  switch (modelo) {
    case 'user': return db.user.count({ where });
    case 'fornecedor': return db.fornecedor.count({ where });
    case 'departamento': return db.departamento.count({ where });
    case 'projeto': return db.projeto.count({ where });
    case 'localizacao': return db.localizacao.count({ where });
    case 'categoriaAtivo': return db.categoriaAtivo.count({ where });
    case 'categoriaProduto': return db.categoriaProduto.count({ where });
    case 'produto': return db.produto.count({ where });
    case 'varianteProduto': return db.varianteProduto.count({ where });
  }
}

/** Lança `NotFoundError` na primeira referência que não pertença (toda) ao tenant do `ctx`. */
export async function exigirReferenciasDoTenant(
  referencias: readonly Referencia[],
  ctx: Ctx,
  db: TxClient = prismaBase,
): Promise<void> {
  for (const ref of referencias) {
    const lista = ref.ids == null ? [] : typeof ref.ids === 'string' ? [ref.ids] : ref.ids;
    const ids = [...new Set(lista.filter((id) => id !== ''))];
    if (ids.length === 0) continue;
    if ((await contar(db, ref.modelo, ids, ctx.tenantId)) !== ids.length) throw new NotFoundError(ref.mensagem);
  }
}
