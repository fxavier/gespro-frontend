/**
 * #738 (g) — a detecção de força bruta do realm é explícita e nunca permanente.
 *
 * Todas as tentativas chegam ao Keycloak a partir do ERP (Direct Access Grant,
 * ADR-0029): o bloqueio dele é por conta e trava também a palavra-passe certa.
 * Um `permanentLockout: true` (ou a omissão a depender da versão) transformava
 * o travão de último recurso num botão para desligar contas alheias. O
 * `failureFactor` por omissão do Keycloak (30) tem de estar ESCRITO, e acima do
 * limite do ERP (10/15 min) — senão quem trava primeiro é o Keycloak, por conta
 * e para toda a gente, e a regra anti-DoS do ERP deixa de servir.
 *
 * O realm de produção deriva deste pelo `realm-producao.jq`; o caso final prova
 * que a derivação não os apaga.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const raiz = path.resolve(__dirname, '../../../../../..');
const realmPath = path.join(raiz, 'infra/keycloak/realm-gespro.json');
const jqPath = path.join(raiz, 'infra/railway/keycloak/realm-producao.jq');
const realm = JSON.parse(fs.readFileSync(realmPath, 'utf8')) as Record<string, unknown>;

/** Limite do ERP por conta (`loginLimiter`, ADR-0029 §4). */
const LIMITE_ERP_POR_CONTA = 10;

function verificarForcaBruta(r: Record<string, unknown>) {
  expect(r.bruteForceProtected).toBe(true);
  expect(r.permanentLockout).toBe(false);
  expect(r).toHaveProperty('failureFactor');
  expect(Number.isInteger(r.failureFactor)).toBe(true);
  expect(r.failureFactor as number).toBeGreaterThan(LIMITE_ERP_POR_CONTA);
  // Bloqueio temporário com tecto: a espera não cresce sem fim.
  expect(r.maxFailureWaitSeconds as number).toBeGreaterThan(0);
  expect(r.maxFailureWaitSeconds as number).toBeLessThanOrEqual(15 * 60);
}

describe('#738 — força bruta do realm gespro', () => {
  it('realm de desenvolvimento: bloqueio temporário, failureFactor explícito acima do limite do ERP', () => {
    verificarForcaBruta(realm);
  });

  it('os eventos do bloqueio temporário ficam registados', () => {
    expect(realm.enabledEventTypes).toEqual(
      expect.arrayContaining(['LOGIN_ERROR', 'USER_DISABLED_BY_TEMPORARY_LOCKOUT']),
    );
  });

  const temJq = (() => {
    try {
      execFileSync('jq', ['--version'], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();

  it.skipIf(!temJq)('realm de produção (derivado pelo realm-producao.jq) mantém as mesmas regras', () => {
    const producao = JSON.parse(
      execFileSync('jq', ['-f', jqPath, realmPath], { encoding: 'utf8' }),
    ) as Record<string, unknown>;
    verificarForcaBruta(producao);
  });
});
