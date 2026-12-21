/**
 * Um formulário com palavra-passe declara `method="post"`.
 *
 * Sem `method`, um envio antes da hidratação (ou com o JS em falha) é o envio nativo do
 * browser — GET — e a palavra-passe vai parar ao URL: histórico, logs do servidor,
 * cabeçalho Referer. Foi assim no login (`/auth/login?identificador=…&palavraPasse=…`).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const raiz = join(__dirname, '../../../../../..');

function ficheirosComPalavraPasse(): string[] {
  const out = execSync(`git grep -lE "type=.*password" -- "src/**/*.tsx"`, {
    cwd: raiz,
    encoding: 'utf8',
  });
  return out.split('\n').filter((f) => f && !f.includes('__tests__'));
}

describe('formulários com palavra-passe', () => {
  const ficheiros = ficheirosComPalavraPasse();

  it('encontra os formulários de credenciais', () => {
    expect(ficheiros).toEqual(expect.arrayContaining(['src/app/(auth)/auth/login/login-form.tsx']));
  });

  it.each(ficheiros)('%s: cada <form> declara method="post"', (f) => {
    const forms = readFileSync(join(raiz, f), 'utf8').match(/<form\b[^>]*>/g) ?? [];
    for (const form of forms) expect(form).toMatch(/method="post"/);
  });
});
