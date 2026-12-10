import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  derivarKey,
  sanitizarSegmento,
  prefixoTenant,
  keyDoRecurso,
  recursoDaKey,
  keyParaUrlRef,
  urlRefParaKey,
} from '../key';

describe('sanitizarSegmento', () => {
  it('é idempotente', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const uma = sanitizarSegmento(s);
        const duas = sanitizarSegmento(uma);
        expect(duas).toBe(uma);
      }),
    );
  });

  it('nunca produz separadores, `..`, espaços ou vazio', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const out = sanitizarSegmento(s);
        expect(out).not.toMatch(/[/\\]/);
        expect(out).not.toContain('..');
        expect(out).not.toMatch(/\s/);
        expect(out.length).toBeGreaterThan(0);
        expect(out).toMatch(/^[a-z0-9._-]+$/);
      }),
    );
  });

  it('remove diacríticos e normaliza para slug', () => {
    expect(sanitizarSegmento('Café Ação.pdf')).toBe('cafe-acao.pdf');
    expect(sanitizarSegmento('  Relatório 2026  ')).toBe('relatorio-2026');
  });
});

describe('derivarKey — invariante de tenant', () => {
  const recursos = ['fornecedor', 'ativo', 'viatura', 'motorista', 'colaborador'] as const;

  it('a key começa sempre pelo prefixo do tenant, mesmo com nomes adversariais', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1 }),
        fc.constantFrom(...recursos),
        fc.string({ minLength: 1 }),
        fc.string(),
        (tenantId, recurso, recursoId, nome) => {
          const key = derivarKey({ tenantId, recurso, recursoId, nome });
          expect(key.startsWith(prefixoTenant(tenantId))).toBe(true);
          // nunca escapa: sem traversal nem barras duplas
          expect(key).not.toContain('..');
          expect(key).not.toContain('//');
          expect(key).not.toContain('\\');
          // exatamente 5 segmentos: tenant / {tid} / {recurso} / {rid} / {uuid-nome}
          expect(key.split('/')).toHaveLength(5);
        },
      ),
    );
  });

  it('rejeita tentativas explícitas de path traversal no nome', () => {
    const key = derivarKey({
      tenantId: 't1',
      recurso: 'fornecedor',
      recursoId: 'r1',
      nome: '../../../etc/passwd',
    });
    expect(key.startsWith('tenant/t1/fornecedor/r1/')).toBe(true);
    expect(key).not.toContain('..');
    expect(key).not.toContain('etc/passwd');
  });

  it('preserva a extensão do ficheiro no slug', () => {
    const key = derivarKey({
      tenantId: 't1',
      recurso: 'ativo',
      recursoId: 'a1',
      nome: 'Fatura Final.PDF',
    });
    expect(key).toMatch(/\/[0-9a-f-]{36}-fatura-final\.pdf$/);
  });

  it('gera keys únicas para o mesmo input (uuid)', () => {
    const input = { tenantId: 't', recurso: 'ativo' as const, recursoId: 'a', nome: 'x.pdf' };
    expect(derivarKey(input)).not.toBe(derivarKey(input));
  });
});

describe('keyParaUrlRef / urlRefParaKey', () => {
  it('faz round-trip da key', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), (nome) => {
        const key = derivarKey({ tenantId: 't', recurso: 'fornecedor', recursoId: 'r', nome });
        expect(urlRefParaKey(keyParaUrlRef(key))).toBe(key);
      }),
    );
  });

  it('devolve null para URLs http externas (legado)', () => {
    expect(urlRefParaKey('https://exemplo.mz/doc.pdf')).toBeNull();
  });

  it('aceita key crua (sem esquema) como fallback', () => {
    expect(urlRefParaKey('tenant/t/fornecedor/r/uuid-x.pdf')).toBe('tenant/t/fornecedor/r/uuid-x.pdf');
  });
});

/** #750 — a pergunta que se faz antes de APAGAR: a key é da pasta deste registo? */
describe('keyDoRecurso', () => {
  const dono = { tenantId: 't1', recurso: 'colaborador', recursoId: 'c1' } as const;

  it('reconhece toda a key que o presign deriva para o registo', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), fc.string(), (tenantId, recursoId, nome) => {
        const d = { tenantId, recurso: 'colaborador', recursoId } as const;
        expect(keyDoRecurso(derivarKey({ ...d, nome }), d)).toBe(true);
      }),
    );
  });

  it.each([
    ['outro tenant', 'tenant/t2/colaborador/c1/x.pdf'],
    ['outro recurso', 'tenant/t1/fornecedor/c1/x.pdf'],
    ['outro registo', 'tenant/t1/colaborador/c2/x.pdf'],
    ['registo com o mesmo começo', 'tenant/t1/colaborador/c10/x.pdf'],
    ['a própria pasta', 'tenant/t1/colaborador/c1/'],
    ['a pasta sem barra', 'tenant/t1/colaborador/c1'],
    ['`..` para outro registo', 'tenant/t1/colaborador/c1/../c2/x.pdf'],
    ['`..` para outro tenant', 'tenant/t1/colaborador/c1/../../../t2/colaborador/c1/x.pdf'],
    ['`..` no fim', 'tenant/t1/colaborador/c1/..'],
    ['`.` no meio', 'tenant/t1/colaborador/c1/./x.pdf'],
    ['`.` no fim', 'tenant/t1/colaborador/c1/.'],
    ['segmento vazio no meio', 'tenant/t1/colaborador/c1//x.pdf'],
    ['barra no fim', 'tenant/t1/colaborador/c1/x/'],
    ['prefixo à frente', '/tenant/t1/colaborador/c1/x.pdf'],
    ['vazia', ''],
  ])('recusa %s', (_caso, key) => {
    expect(keyDoRecurso(key, dono)).toBe(false);
  });

  it('um nome com dois pontos seguidos não é um segmento `..`', () => {
    expect(keyDoRecurso('tenant/t1/colaborador/c1/contrato..final.pdf', dono)).toBe(true);
  });
});

describe('recursoDaKey', () => {
  it('devolve o recurso de toda a key derivada', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), fc.string(), (tenantId, recursoId, nome) => {
        const key = derivarKey({ tenantId, recurso: 'viatura', recursoId, nome });
        expect(recursoDaKey(key, tenantId)).toBe('viatura');
      }),
    );
  });

  // #750: com `.`, o recurso lido era «.» e o driver local ia ao ficheiro do encerramento.
  it.each([
    ['`.` antes do recurso', 'tenant/t1/./encerramento/e1/x.pdf'],
    ['`.` no meio', 'tenant/t1/colaborador/./c1/x.pdf'],
    ['`..`', 'tenant/t1/colaborador/../encerramento/e1/x.pdf'],
    ['segmento vazio', 'tenant/t1//encerramento/e1/x.pdf'],
    ['barra no fim', 'tenant/t1/colaborador/c1/'],
    ['sem objecto', 'tenant/t1/colaborador/c1'],
    ['outro tenant', 'tenant/t2/colaborador/c1/x.pdf'],
  ])('recusa %s', (_caso, key) => {
    expect(recursoDaKey(key, 't1')).toBeNull();
  });

  it('um ficheiro que começa por ponto não é um segmento `.`', () => {
    expect(recursoDaKey('tenant/t1/colaborador/c1/.perfil', 't1')).toBe('colaborador');
  });
});
