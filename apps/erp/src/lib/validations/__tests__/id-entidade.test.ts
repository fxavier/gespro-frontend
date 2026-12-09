import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { idEntidade } from '../common';
import { AtualizarContaPGCSchema, FiltroRazaoSchema } from '../contabilidade';

describe('idEntidade', () => {
  const schema = idEntidade();

  it('aceita os uuid com que nascem as contas PGC', () => {
    // Exactamente a forma que o `tenant-bootstrap` gera com crypto.randomUUID.
    expect(schema.safeParse('99860c43-83f7-4b41-ae1d-9e895920452a').success).toBe(true);
  });

  it('aceita os cuid que o Prisma gera por omissão', () => {
    expect(schema.safeParse('cmryxs0ig009dwg9kurri602u').success).toBe(true);
  });

  it('continua a recusar lixo', () => {
    for (const mau of ['', 'abc', '123', '../etc/passwd', 'not-a-uuid-at-all']) {
      expect(schema.safeParse(mau).success).toBe(false);
    }
  });

  // #747: o codemod trocou o `cuid` do Zod por este; o que ele aceitava tem de continuar a passar.
  it('aceita os ids curtos que o cuid do Zod aceitava (7 a 20 caracteres)', () => {
    for (let n = 7; n <= 20; n++) {
      const id = `c${'a1b2c3d4e5f6g7h8i9j0'.slice(0, n - 1)}`;
      expect(z.string().cuid().safeParse(id).success, `oráculo: ${id}`).toBe(true);
      expect(schema.safeParse(id).success, id).toBe(true);
    }
  });

  it('recusa vazio, espaços, caracteres estranhos e o que é curto demais', () => {
    const cuid = 'cmryxs0ig009dwg9kurri602u';
    const uuid = '99860c43-83f7-4b41-ae1d-9e895920452a';
    for (const mau of [
      '', ' ', '       ', 'c12345', 'x123456', '1234567',
      ` ${cuid}`, `${cuid} `, `${cuid}\n`, 'cmryxs0 ig009dwg9', 'cmryxs0ig009_dwg9', 'cmryxs0-ig009dwg9',
      'cmryxs0ig009ç', "c123456'--", 'c123456%', 'c123456/..', 'c123456\u0000',
      ` ${uuid}`, `${uuid}\n`, uuid.replaceAll('-', ''), `${uuid}0`, uuid.replace('9', 'g'),
    ]) {
      expect(schema.safeParse(mau).success, JSON.stringify(mau)).toBe(false);
    }
  });

  it('a mensagem própria chega ao erro', () => {
    expect(idEntidade('Cliente inválido').safeParse('').error?.issues[0].message).toBe('Cliente inválido');
  });
});

describe('os schemas da contabilidade aceitam contas reais', () => {
  const contaUuid = '99860c43-83f7-4b41-ae1d-9e895920452a';

  it('actualizar uma conta com uuid', () => {
    expect(AtualizarContaPGCSchema.safeParse({ id: contaUuid, nome: 'Outro nome' }).success).toBe(
      true,
    );
  });

  it('consultar o razão de uma conta com uuid', () => {
    const r = FiltroRazaoSchema.safeParse({
      contaId: contaUuid,
      dataInicio: '2026-01-01',
      dataFim: '2026-12-31',
    });
    expect(r.success).toBe(true);
  });
});
