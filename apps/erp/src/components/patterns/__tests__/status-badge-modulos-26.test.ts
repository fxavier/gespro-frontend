/**
 * Oráculo do nó 1.7 (spec 26, ADR-0051) — estados de módulo no mapa único do `StatusBadge`. Escrito
 * pelo VERIFICADOR; alterá-lo do lado de quem implementa é BLOCKER.
 *
 * Contrato: ACTIVO, DESLIGADO, LEITURA e INDISPONIVEL (`EstadoModulo`, `src/lib/modulos.ts`) têm
 * etiqueta pt-PT própria (nunca o valor em bruto) e variante explícita no mapa único (nunca o
 * fallback `outline`), coerentes com o significado:
 *   - ACTIVO → `success` (a funcionar);
 *   - LEITURA → `warning` (aviso: vê-se, não se escreve — igual à Leitura da assinatura, ADR-0032);
 *   - DESLIGADO e INDISPONIVEL → nem `success` nem `warning`, e distintos entre si (desligado é
 *     escolha do tenant; indisponível é fora do plano/dependência).
 * As chaves são partilhadas com outros domínios (ACTIVO/DESLIGADO do RH, INDISPONIVEL do inventário):
 * a etiqueta tem de servir todos — quem precisar de outro texto passa `label`, nunca mapa local.
 *
 * Molde: `status-badge-102-103.test.ts` (render no servidor, sem browser).
 */
import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const CLASSE: Record<string, string> = {
  success: 'bg-success text-success-foreground',
  warning: 'border-warning/40 bg-warning/10 text-warning',
  secondary: 'bg-secondary text-secondary-foreground',
  destructive: 'bg-destructive text-destructive-foreground',
  info: 'border-info/40 bg-info/10 text-info',
  default: 'bg-primary text-primary-foreground',
  outline: 'border-border text-foreground',
};

function decode(s: string): string {
  return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'");
}

async function render(status: string): Promise<{ texto: string; variante: string }> {
  const mod: any = await import('../status-badge');
  const html = renderToStaticMarkup(createElement(mod.StatusBadge, { status }));
  const m = html.match(/^<span[^>]*class="([^"]*)"[^>]*>([\s\S]*)<\/span>$/);
  expect(m, `StatusBadge(${status}) renderiza um <span>`).not.toBeNull();
  const variante = Object.entries(CLASSE).find(([, c]) => m![1].includes(c))?.[0] ?? '?';
  return { texto: decode(m![2]).trim(), variante };
}

const ETIQUETAS: Record<string, RegExp> = {
  ACTIVO: /^Activo$/,
  DESLIGADO: /^Desligado$/,
  LEITURA: /Leitura/,
  INDISPONIVEL: /^Indisponível$/,
};

describe('StatusBadge — estados de módulo (spec 26)', () => {
  for (const [estado, esperado] of Object.entries(ETIQUETAS)) {
    it(`${estado} tem etiqueta pt-PT própria (não em bruto)`, async () => {
      const { texto } = await render(estado);
      expect(texto).not.toBe(estado);
      expect(texto).toMatch(esperado);
    });

    it(`${estado} tem variante explícita (não o fallback outline)`, async () => {
      const { variante } = await render(estado);
      expect(variante).not.toBe('outline');
      expect(variante).not.toBe('?');
    });
  }

  it('ACTIVO é success e LEITURA é warning', async () => {
    expect((await render('ACTIVO')).variante).toBe('success');
    expect((await render('LEITURA')).variante).toBe('warning');
  });

  it('DESLIGADO e INDISPONIVEL não são success nem warning, e distinguem-se entre si', async () => {
    const d = (await render('DESLIGADO')).variante;
    const i = (await render('INDISPONIVEL')).variante;
    for (const v of [d, i]) {
      expect(['success', 'warning']).not.toContain(v);
    }
    expect(d).not.toBe(i);
  });
});
