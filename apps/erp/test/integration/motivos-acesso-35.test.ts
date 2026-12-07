/**
 * Oráculo da issue #35 — os dois motivos de falta de acesso, separados, e uma só função a
 * combiná-los (`estadoDeAcesso`, lib/state-machines.ts).
 *
 *   motivo comercial   → `Assinatura.estado` (de mais nada);
 *   decisão da GestPro → `Tenant.deletedAt` (só a administração o escreve).
 *
 * Contrato:
 *   L — `listarTenantsComAcesso` (crons) devolve o mesmo que antes da #35 (#198/#429):
 *       TRIAL/ATIVA/LEITURA entram; FECHADA (pagamento) e os legados SUSPENSA/CANCELADA/EXPIRADO
 *       não; desactivado pela GestPro não, mesmo ATIVA; sem Assinatura não (vivo ou desactivado).
 *   P — `listarTenantsPlataforma` (administração) lista TODOS, os desactivados incluídos, com os
 *       dois motivos em colunas separadas e o acesso combinado:
 *       ATIVA + desactivado → estadoAssinatura 'ATIVA', desactivadoPelaGestProEm preenchido,
 *         acesso 'fechado' (o comercial diz que pagou; a GestPro diz que não);
 *       FECHADA vivo → acesso 'pagamento', desactivadoPelaGestProEm null;
 *       sem Assinatura vivo → estadoAssinatura null, plano null, acesso 'aberto';
 *       sem Assinatura desactivado → estadoAssinatura null, acesso 'fechado'.
 *
 * Os tenants de outros ficheiros que partilhem o contentor não entram nas asserções
 * (filtra-se pelos ids deste ficheiro).
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo verificador; um agente de implementação que o altere é BLOCKER.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

type Estado = 'TRIAL' | 'ATIVA' | 'LEITURA' | 'FECHADA' | 'SUSPENSA' | 'CANCELADA' | 'EXPIRADO';

describe.skipIf(skip)('#35 — motivo comercial e decisão da GestPro, separados', () => {
  let db: any;
  let listarTenantsComAcesso: () => Promise<Array<{ id: string; slug: string }>>;
  let listarTenantsPlataforma: () => Promise<Array<Record<string, any>>>;

  const sufixo = `${Date.now()}`;
  const s8 = sufixo.slice(-8);
  const DESACTIVADO_EM = new Date('2026-11-15T10:00:00Z');

  const CASOS: Array<{ nome: string; estado: Estado | null; desactivado: boolean }> = [
    { nome: 'trial', estado: 'TRIAL', desactivado: false },
    { nome: 'ativa', estado: 'ATIVA', desactivado: false },
    { nome: 'leitura', estado: 'LEITURA', desactivado: false },
    { nome: 'fechada', estado: 'FECHADA', desactivado: false },
    { nome: 'suspensa', estado: 'SUSPENSA', desactivado: false },
    { nome: 'cancelada', estado: 'CANCELADA', desactivado: false },
    { nome: 'expirado', estado: 'EXPIRADO', desactivado: false },
    { nome: 'ativa-desact', estado: 'ATIVA', desactivado: true },
    { nome: 'trial-desact', estado: 'TRIAL', desactivado: true },
    { nome: 'sem-ass', estado: null, desactivado: false },
    { nome: 'sem-ass-desact', estado: null, desactivado: true },
  ];
  const idDe = (nome: string) => `t35-${nome}-${sufixo}`;
  const IDS = CASOS.map((c) => idDe(c.nome));

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ listarTenantsComAcesso } = await import('@/server/provisioning/tenants-com-acesso'));
    ({ listarTenantsPlataforma } = (await import(
      '@/server/services/plataforma/tenant-admin.service'
    )) as any);

    let n = 0;
    for (const c of CASOS) {
      n += 1;
      await db.tenant.create({
        data: {
          id: idDe(c.nome),
          nome: `Tenant 35 ${c.nome}`,
          slug: `t35-${c.nome}-${s8}`,
          nuit: `${String(n).padStart(2, '0')}${s8}`.slice(0, 9).padEnd(9, '0'),
          deletedAt: c.desactivado ? DESACTIVADO_EM : null,
        },
      });
      if (c.estado) {
        await db.assinatura.create({
          data: {
            tenantId: idDe(c.nome),
            planoAssinatura: 'PROFISSIONAL',
            estado: c.estado,
            trialInicio: new Date('2026-01-01'),
            trialFim: new Date('2026-01-31'),
          },
        });
      }
    }
  });

  afterAll(async () => {
    if (!db) return;
    await db.assinatura.deleteMany({ where: { tenantId: { in: IDS } } });
    await db.tenant.deleteMany({ where: { id: { in: IDS } } });
  });

  describe('L — listarTenantsComAcesso (crons): comportamento anterior à #35', () => {
    it('entram TRIAL, ATIVA e LEITURA vivos — e só esses', async () => {
      const ids = (await listarTenantsComAcesso()).map((t) => t.id).filter((id) => IDS.includes(id));
      expect(ids.sort()).toEqual([idDe('ativa'), idDe('leitura'), idDe('trial')].sort());
    });

    it('FECHADA (pagamento) e legados ficam de fora', async () => {
      const ids = (await listarTenantsComAcesso()).map((t) => t.id);
      for (const n of ['fechada', 'suspensa', 'cancelada', 'expirado']) {
        expect(ids, n).not.toContain(idDe(n));
      }
    });

    it('desactivado pela GestPro fica de fora, mesmo ATIVA/TRIAL', async () => {
      const ids = (await listarTenantsComAcesso()).map((t) => t.id);
      expect(ids).not.toContain(idDe('ativa-desact'));
      expect(ids).not.toContain(idDe('trial-desact'));
    });

    it('sem Assinatura fica de fora (#198), vivo ou desactivado', async () => {
      const ids = (await listarTenantsComAcesso()).map((t) => t.id);
      expect(ids).not.toContain(idDe('sem-ass'));
      expect(ids).not.toContain(idDe('sem-ass-desact'));
    });

    it('devolve só { id, slug }', async () => {
      const t = (await listarTenantsComAcesso()).find((x) => x.id === idDe('ativa'));
      expect(t).toEqual({ id: idDe('ativa'), slug: `t35-ativa-${s8}` });
    });
  });

  describe('P — listarTenantsPlataforma (administração): os dois motivos em colunas', () => {
    const linha = async (nome: string) => {
      const l = (await listarTenantsPlataforma()).find((x) => x.id === idDe(nome));
      expect(l, `linha de ${nome}`).toBeDefined();
      return l!;
    };

    it('lista todos os tenants deste ficheiro, os desactivados incluídos', async () => {
      const ids = (await listarTenantsPlataforma()).map((t) => t.id).filter((id) => IDS.includes(id));
      expect(ids.sort()).toEqual([...IDS].sort());
    });

    it('ATIVA desactivado pela GestPro: comercial ATIVA, GestPro preenchido, acesso fechado', async () => {
      const l = await linha('ativa-desact');
      expect(l.estadoAssinatura).toBe('ATIVA');
      expect(l.plano).toBe('PROFISSIONAL');
      expect(l.desactivadoPelaGestProEm).toEqual(DESACTIVADO_EM);
      expect(l.acesso).toBe('fechado');
    });

    it('FECHADA não desactivado: acesso pagamento, sem data de desactivação', async () => {
      const l = await linha('fechada');
      expect(l.estadoAssinatura).toBe('FECHADA');
      expect(l.desactivadoPelaGestProEm).toBeNull();
      expect(l.acesso).toBe('pagamento');
    });

    it('sem Assinatura vivo: estadoAssinatura null, plano null, acesso aberto', async () => {
      const l = await linha('sem-ass');
      expect(l.estadoAssinatura).toBeNull();
      expect(l.plano).toBeNull();
      expect(l.desactivadoPelaGestProEm).toBeNull();
      expect(l.acesso).toBe('aberto');
    });

    it('sem Assinatura desactivado: estadoAssinatura null, acesso fechado', async () => {
      const l = await linha('sem-ass-desact');
      expect(l.estadoAssinatura).toBeNull();
      expect(l.desactivadoPelaGestProEm).toEqual(DESACTIVADO_EM);
      expect(l.acesso).toBe('fechado');
    });

    it('a tabela inteira: comercial pela Assinatura, GestPro pelo deletedAt, acesso combinado', async () => {
      const esperadoVivo: Record<Estado, string> = {
        TRIAL: 'aberto',
        ATIVA: 'aberto',
        LEITURA: 'leitura',
        FECHADA: 'pagamento',
        SUSPENSA: 'fechado',
        CANCELADA: 'fechado',
        EXPIRADO: 'fechado',
      };
      const linhas = await listarTenantsPlataforma();
      for (const c of CASOS) {
        const l = linhas.find((x) => x.id === idDe(c.nome))!;
        expect(l.estadoAssinatura, c.nome).toBe(c.estado);
        expect(l.desactivadoPelaGestProEm === null, c.nome).toBe(!c.desactivado);
        const acesso = c.desactivado ? 'fechado' : c.estado ? esperadoVivo[c.estado] : 'aberto';
        expect(l.acesso, c.nome).toBe(acesso);
      }
    });
  });
});
