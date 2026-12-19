/**
 * Oráculo da issue #56 — as obrigações da GestPro como fornecedor regulado (Decreto 59/2023
 * alterado pelo 44/2025; Lei 13/2026) ficam escritas no repositório: a decisão (ADR-0055), o
 * reflexo no modelo comercial (ADR-0052), o procedimento de notificação de incidentes (runbook)
 * e o inventário do que a Lei 13/2026 exige e ainda não existe.
 *
 * O que é jurídico (confirmar no Boletim da República, a isenção, nomear quem executa) é
 * [HUMANO]: o oráculo exige que fique marcado como tal, não que esteja resolvido.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const ler = (rel: string) => readFileSync(path.join(RAIZ, rel), 'utf8');

const ADR = 'docs/decisions/ADR-0055-obrigacoes-regulatorias-fornecedor.md';
const RUNBOOK = 'docs/runbooks/notificacao-incidente-seguranca.md';

describe('#56 — ADR-0055', () => {
  it('existe, está Proposto e cita os diplomas certos', () => {
    expect(existsSync(path.join(RAIZ, ADR))).toBe(true);
    const t = ler(ADR);
    expect(t).toMatch(/\*\*Estado\*\*: Proposto/);
    expect(t).toMatch(/Decreto n\.º 59\/2023/);
    expect(t).toMatch(/Decreto n\.º 44\/2025/);
    expect(t).toMatch(/Lei n\.º 13\/2026/);
    expect(t).toMatch(/Boletim da República/);
  });

  it('decide a abrangência, a isenção e a taxa de 1 % — com o que falta marcado [HUMANO]', () => {
    const t = ler(ADR);
    expect(t).toMatch(/abrangida/i);
    expect(t).toMatch(/2\.500\.000/);
    expect(t).toMatch(/50\.000/);
    expect(t).toMatch(/1 ?%/);
    expect(t).toMatch(/\[HUMANO\]/);
  });

  it('inventaria o que a Lei 13/2026 exige: CSIRT, política, auditoria interna e notificação', () => {
    const t = ler(ADR);
    for (const r of [/CSIRT/, /política de segurança da informação/i, /auditoria interna/i, /notificação de incidentes/i]) {
      expect(t).toMatch(r);
    }
    expect(t).toContain('notificacao-incidente-seguranca.md');
  });

  it('não cita a Lei 8/2020 como lei de cibersegurança', () => {
    expect(ler(ADR)).not.toMatch(/Lei n\.º 8\/2020[^.\n]*ciber/i);
  });
});

describe('#56 — índice e modelo comercial', () => {
  it('o índice lista o 0055 e avança o próximo número livre', () => {
    const t = ler('docs/decisions/README.md');
    expect(t).toContain('./ADR-0055-obrigacoes-regulatorias-fornecedor.md');
    // O número exacto é do `docs-adr-numeracao-unica.test.ts` (maior + 1); aqui só se prova que avançou.
    expect(Number(/próximo número livre é \*\*(\d{4})\*\*/.exec(t)?.[1])).toBeGreaterThan(56);
  });

  it('o modelo comercial (ADR-0052) remete para a taxa do ADR-0055', () => {
    const t = ler('docs/decisions/ADR-0052-modelo-comercial-quatro-planos-precos-na-plataforma.md');
    expect(t).toContain('ADR-0055');
    expect(t).toMatch(/1 ?%/);
  });
});

describe('#56 — runbook de notificação de incidentes', () => {
  it('existe, tem responsável a nomear, a quem se comunica e prazos', () => {
    expect(existsSync(path.join(RAIZ, RUNBOOK))).toBe(true);
    const t = ler(RUNBOOK);
    expect(t).toMatch(/Responsável/);
    expect(t).toMatch(/\[HUMANO\]/);
    expect(t).toMatch(/Autoridade Reguladora/);
    expect(t).toMatch(/Tenant/);
    expect(t).toMatch(/prazo/i);
    expect(t).toContain('ADR-0055');
  });

  it('a entrada da documentação aponta para o runbook', () => {
    expect(ler('docs/README.md')).toContain('runbooks/notificacao-incidente-seguranca.md');
  });
});
