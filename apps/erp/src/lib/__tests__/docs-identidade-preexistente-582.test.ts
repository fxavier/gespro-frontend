/**
 * Oráculo da issue #582 — os ADR-0031 e ADR-0013 registam a regra da #549: uma identidade
 * Keycloak preexistente (que o pedido não criou) é recusada com `EMAIL_JA_REGISTADO` sem lhe
 * tocar, no registo público e no `criarUtilizador`; o `provisionarTenant` recebe o `keycloakSub`
 * de quem o chama; as identidades órfãs NÃO são inofensivas e bloqueiam o e-mail (#581).
 *
 * As premissas (o código faz mesmo isto) são verificadas primeiro, para o oráculo cair se o
 * código mudar e o texto ficar para trás.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const ler = (rel: string) => readFileSync(path.join(RAIZ, rel), 'utf8');

const ADR_0031 = 'docs/decisions/ADR-0031-entrada-imediata-registo-publico.md';
const ADR_0013 = 'docs/decisions/ADR-0013-migracao-identidade.md';

/** Texto de uma secção numerada `N-sufixo. **…` até à próxima secção numerada ou cabeçalho. */
function seccao(texto: string, marca: string): string {
  const inicio = texto.indexOf(`\n${marca}. `);
  if (inicio < 0) return '';
  const resto = texto.slice(inicio + 1);
  const fim = resto.slice(marca.length + 2).search(/\n(\d+(-[a-z]+)?\. |#)/);
  return fim < 0 ? resto : resto.slice(0, fim + marca.length + 2);
}

describe('#582 — premissas no código', () => {
  it('o registo público recusa identidade preexistente e passa o sub ao provisionarTenant', () => {
    const src = ler('apps/erp/src/server/provisioning/registo-publico.ts');
    expect(src).toMatch(/if \(!identidadeCriadaAqui\)/);
    expect(src).toMatch(/EMAIL_JA_REGISTADO/);
    expect(src).toMatch(/provisionarTenant\(\{[\s\S]*?keycloakSub: sub/);
  });

  it('o criarUtilizador recusa identidade preexistente', () => {
    const src = ler('apps/erp/src/server/services/plataforma/user-admin.service.ts');
    expect(src).toMatch(/if \(!criado\) \{\s*throw new BusinessRuleError\(\s*'EMAIL_JA_REGISTADO'/);
  });
});

describe('#582 — ADR-0031 §2-quater', () => {
  const s = seccao(ler(ADR_0031), '2-quater');

  it('existe a secção 2-quater', () => {
    expect(s).not.toBe('');
  });

  it('regista a recusa da identidade preexistente com EMAIL_JA_REGISTADO, no registo e no criarUtilizador', () => {
    expect(s).toMatch(/preexistente/i);
    expect(s).toMatch(/EMAIL_JA_REGISTADO/);
    expect(s).toMatch(/criarUtilizador/);
    expect(s).toMatch(/#549/);
  });

  it('regista que o provisionarTenant recebe o keycloakSub de quem o chama', () => {
    expect(s).toMatch(/provisionarTenant/);
    expect(s).toMatch(/keycloakSub/);
  });
});

describe('#582 — ADR-0013 §2/§3: órfãs não são inofensivas', () => {
  const adr = ler(ADR_0013);

  it('não chama «inofensiva(s)» a uma identidade/organização no Keycloak sem tenant', () => {
    expect(adr).not.toMatch(/Keycloak sem tenant[^.]*\*\*inofensiv/);
  });

  it('regista que a órfã bloqueia o e-mail (#581) e o vector da #549', () => {
    expect(adr).toMatch(/#549/);
    expect(adr).toMatch(/#581/);
    expect(adr).toMatch(/bloqueia/);
  });
});
