/**
 * Oráculo da issue #584 — o ADR-0049 §5 descreve quem recusa `/plataforma/*` como está no código.
 *
 * Premissas (verificadas no código): o `src/proxy.ts` não olha para o papel `plataformaAdmin` — só
 * para o `tenantId`; a recusa (404) é do `exigirPlataformaAdmin()`, chamado pelo layout da área.
 * O ADR não pode atribuir a recusa a um `middleware.ts` (que nem existe — a convenção do Next 16 é
 * `proxy.ts`).
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const ler = (rel: string) => readFileSync(path.join(RAIZ, rel), 'utf8');

const ADR = 'docs/decisions/ADR-0049-catalogo-planos-administrador-plataforma.md';
const PROXY = 'apps/erp/src/proxy.ts';
const LAYOUT = 'apps/erp/src/app/(plataforma)/plataforma/layout.tsx';

describe('#584 — premissas do código', () => {
  it('não há `middleware.ts` no ERP; o proxy vive em `src/proxy.ts`', () => {
    expect(existsSync(path.join(RAIZ, 'apps/erp/middleware.ts'))).toBe(false);
    expect(existsSync(path.join(RAIZ, 'apps/erp/src/middleware.ts'))).toBe(false);
    expect(existsSync(path.join(RAIZ, PROXY))).toBe(true);
  });

  it('o proxy não decide pelo papel `plataformaAdmin`', () => {
    expect(ler(PROXY)).not.toMatch(/token\??\.plataformaAdmin/);
  });

  it('o layout da área chama `exigirPlataformaAdmin`', () => {
    expect(ler(LAYOUT)).toMatch(/await\s+exigirPlataformaAdmin\(\)/);
  });
});

describe('#584 — ADR-0049 §5 alinhado', () => {
  const adr = ler(ADR);

  it('não diz que o `middleware.ts` recusa `/plataforma`', () => {
    expect(adr).not.toMatch(/`middleware\.ts`\s+recusa/);
  });

  it('atribui a recusa ao `exigirPlataformaAdmin` do layout e descreve o proxy pelo `tenantId`', () => {
    expect(adr).toMatch(/recusa a área é a guarda de servidor `exigirPlataformaAdmin\(\)`/);
    expect(adr).toMatch(/plataforma\/layout\.tsx/);
    expect(adr).toMatch(/`src\/proxy\.ts`[\s\S]{0,200}decide só pelo `tenantId`/);
  });
});
