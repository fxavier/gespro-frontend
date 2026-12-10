/**
 * Oráculo — issue #761: a coluna de um P2002 lê-se igual em TODAS as formas que o Prisma e o
 * `@prisma/adapter-pg` já usaram para a dizer.
 *
 * Contrato de `camposDaUnicidade(e)` / `violaUnicidade(e, campo?)`:
 *   - só um `Prisma.PrismaClientKnownRequestError` com `code === 'P2002'` conta: tudo o resto
 *     (P2003, `Error` genérico, `null`, objecto com `code: 'P2002'` mas de outra classe) → `null` /
 *     `false`;
 *   - P2002 sem `campo` → `true`;
 *   - a coluna casa por PALAVRA INTEIRA (partida por tudo o que não é letra/dígito): `codigo` não casa
 *     com `codigoBarras`, nem `nuit` com `codigo`, nem `email` com `emailSecundario`;
 *   - fontes: `meta.target` (lista ou nome), `driverAdapterError.cause.constraint.fields` (≤ 7.8),
 *     `.constraint.index` (≥ 7.10), `unique constraint "X"` na `originalMessage` do Postgres, e os
 *     identificadores entre crases DEPOIS de «Unique constraint failed on the» na mensagem;
 *   - o texto da chamada que abre a mensagem do Prisma (`prisma.fornecedor.create()`) nunca dá
 *     palavras.
 *
 * A prova contra o adapter real está em `test/integration/unicidade-adapter-761.test.ts`.
 * Escrito pelo verificador do #761; um agente de implementação que o altere é BLOCKER.
 */
import { describe, it, expect } from 'vitest';
import { Prisma } from '@prisma/client';
import { camposDaUnicidade, violaUnicidade } from '../unicidade';

const VERSAO = '7.10.1';

function erro(code: string, meta?: Record<string, unknown>, message = 'Falhou'): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(message, { code, clientVersion: VERSAO, meta });
}

/** Forma do adapter-pg ≤ 7.8: campos tirados de `Key (…)=` do detalhe. */
const comFields = (fields: string[]) =>
  erro('P2002', {
    modelName: 'Fornecedor',
    driverAdapterError: { name: 'DriverAdapterError', cause: { kind: 'UniqueConstraintViolation', constraint: { fields } } },
  });

/** Forma do adapter-pg ≥ 7.10: nome da constraint. */
const comIndex = (index: string, originalMessage?: string) =>
  erro('P2002', {
    modelName: 'Fornecedor',
    driverAdapterError: {
      name: 'DriverAdapterError',
      cause: { kind: 'UniqueConstraintViolation', constraint: { index }, table: 'Fornecedor', originalMessage },
    },
  });

describe('violaUnicidade — formas do P2002 (#761)', () => {
  it('adapter ≤ 7.8: constraint.fields com aspas', () => {
    const e = comFields(['"tenantId"', 'codigo']);
    expect(violaUnicidade(e, 'codigo')).toBe(true);
    expect(violaUnicidade(e, 'tenantId')).toBe(true);
    expect(violaUnicidade(e, 'nuit')).toBe(false);
  });

  it('adapter ≥ 7.10: constraint.index com o nome da constraint', () => {
    const e = comIndex('Fornecedor_tenantId_codigo_key');
    expect(violaUnicidade(e, 'codigo')).toBe(true);
    expect(violaUnicidade(e, 'nuit')).toBe(false);
    const n = comIndex('Fornecedor_tenantId_nuit_key');
    expect(violaUnicidade(n, 'nuit')).toBe(true);
    expect(violaUnicidade(n, 'codigo')).toBe(false);
  });

  it('constraint.index citado e qualificado pelo schema', () => {
    expect(violaUnicidade(comIndex('"public"."Fornecedor_tenantId_codigo_key"'), 'codigo')).toBe(true);
    expect(violaUnicidade(comIndex('public.Plano_stripePriceIdAnual_key'), 'stripePriceIdAnual')).toBe(true);
    expect(violaUnicidade(comIndex('public.Plano_stripePriceIdAnual_key'), 'stripePriceIdMensal')).toBe(false);
  });

  it('meta.target em lista e em texto (sem driver-adapter)', () => {
    expect(violaUnicidade(erro('P2002', { target: ['tenantId', 'codigo'] }), 'codigo')).toBe(true);
    expect(violaUnicidade(erro('P2002', { target: ['tenantId', 'nuit'] }), 'codigo')).toBe(false);
    expect(violaUnicidade(erro('P2002', { target: 'Tenant_slug_key' }), 'slug')).toBe(true);
    expect(violaUnicidade(erro('P2002', { target: 'Tenant_slug_key' }), 'nuit')).toBe(false);
  });

  it('só na originalMessage do Postgres', () => {
    const e = erro('P2002', {
      driverAdapterError: {
        cause: {
          originalMessage: 'duplicate key value violates unique constraint "Colaborador_tenantId_email_key"',
        },
      },
    });
    expect(violaUnicidade(e, 'email')).toBe(true);
    expect(violaUnicidade(e, 'nuit')).toBe(false);
    // `violates` não é uma coluna: só o nome entre aspas conta.
    expect(violaUnicidade(e, 'violates')).toBe(false);
    expect(violaUnicidade(e, 'duplicate')).toBe(false);
  });

  it('só na mensagem do Prisma — crases depois de «Unique constraint failed on the»', () => {
    const msg =
      '\nInvalid `prisma.fornecedor.create()` invocation in\n/app/src/x.ts:10:3\n\n  7 const codigo = db.codigo.x\n→ 10 await prisma.fornecedor.create(\nUnique constraint failed on the constraint: `Fornecedor_tenantId_nuit_key`';
    const e = erro('P2002', {}, msg);
    expect(violaUnicidade(e, 'nuit')).toBe(true);
    // As palavras da chamada (prisma, fornecedor, create, codigo, db) nunca contam.
    for (const palavra of ['codigo', 'prisma', 'fornecedor', 'create', 'db', 'Invalid']) {
      expect(violaUnicidade(e, palavra), palavra).toBe(false);
    }
    const campos = erro('P2002', {}, 'Invalid `prisma.x.create()`\nUnique constraint failed on the fields: (`tenantId`,`codigo`)');
    expect(violaUnicidade(campos, 'codigo')).toBe(true);
    expect(violaUnicidade(campos, 'x')).toBe(false);
  });

  it('call-site sem a cauda «Unique constraint failed» não dá palavras', () => {
    const e = erro('P2002', {}, 'Invalid `prisma.fornecedor.create()` invocation: `codigo`');
    expect(camposDaUnicidade(e)).toEqual(new Set());
    expect(violaUnicidade(e, 'codigo')).toBe(false);
    expect(violaUnicidade(e)).toBe(true);
  });

  it('palavra inteira: prefixos e sufixos não casam', () => {
    expect(violaUnicidade(comIndex('Produto_tenantId_codigoBarras_key'), 'codigo')).toBe(false);
    expect(violaUnicidade(comFields(['"tenantId"', 'codigoBarras']), 'codigo')).toBe(false);
    expect(violaUnicidade(erro('P2002', { target: ['subcodigo'] }), 'codigo')).toBe(false);
    expect(violaUnicidade(comIndex('User_tenantId_email_key'), 'email')).toBe(true);
    expect(violaUnicidade(comIndex('User_tenantId_emailSecundario_key'), 'email')).toBe(false);
    expect(violaUnicidade(comIndex('Tenant_nuit_key'), 'nuit')).toBe(true);
    expect(violaUnicidade(comIndex('Tenant_nuitAntigo_key'), 'nuit')).toBe(false);
  });

  it('P2002 sem campo → true; noutra coluna → false', () => {
    expect(violaUnicidade(comIndex('Fornecedor_tenantId_nuit_key'))).toBe(true);
    expect(violaUnicidade(erro('P2002'))).toBe(true);
    expect(violaUnicidade(erro('P2002'), 'codigo')).toBe(false);
  });

  it('não-P2002 → null / false', () => {
    const p2003 = erro('P2003', { target: ['codigo'], driverAdapterError: { cause: { constraint: { index: 'X_codigo_fkey' } } } });
    const generico = Object.assign(new Error('Unique constraint failed on the fields: (`codigo`)'), {
      code: 'P2002',
      meta: { target: ['codigo'] },
    });
    for (const e of [p2003, generico, null, undefined, 'P2002', { code: 'P2002', meta: { target: ['codigo'] } }]) {
      expect(camposDaUnicidade(e)).toBeNull();
      expect(violaUnicidade(e)).toBe(false);
      expect(violaUnicidade(e, 'codigo')).toBe(false);
    }
  });

  it('camposDaUnicidade junta todas as fontes', () => {
    const e = erro('P2002', {
      target: ['a'],
      driverAdapterError: { cause: { constraint: { fields: ['b'], index: 'T_c_key' }, originalMessage: 'unique constraint "T_d_key"' } },
    });
    const campos = camposDaUnicidade(e)!;
    for (const p of ['a', 'b', 'T', 'c', 'd', 'key']) expect(campos.has(p), p).toBe(true);
  });
});
