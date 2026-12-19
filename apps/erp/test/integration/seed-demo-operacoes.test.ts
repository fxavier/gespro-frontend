/**
 * Seed de demonstração — operações, serviços e notificações (`prisma/seed/demo-operacoes.ts`).
 *
 * Corre o `prisma/seed/index.ts` REAL duas vezes numa base própria (`gespro_seed_operacoes`)
 * do container efémero e prova:
 *   1. depois da primeira corrida, todas as tabelas da área têm linhas no tenant `demo`;
 *   2. a segunda corrida não acrescenta nenhuma (idempotência);
 *   3. nenhuma notificação semeada fica à espera de e-mail (o seed não envia e-mails).
 *
 * Base própria, como as goldens (#718): nada do que os outros testes escrevem entra aqui, e
 * o tenant `demo` daqui não toca na `gespro_test` partilhada.
 *
 * Requer: Docker + @testcontainers/postgresql. Degrada: SKIP_INTEGRATION=true → saltado.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';

const BASE = 'gespro_seed_operacoes';
const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

const TABELAS = [
  'Ticket', 'AtividadeTicket', 'MembroEquipeSuporte',
  'Atividade', 'EventoAtividade',
  'Rota', 'PontoEntrega', 'Entrega', 'ItemEntrega',
  'Abastecimento', 'ManutencaoViatura', 'PecaManutencao',
  'DocumentoViatura', 'DocumentoMotorista',
  'CategoriaServico', 'Servico', 'TecnicoServico', 'AgendamentoServico', 'AvaliacaoServico', 'ContratoServico',
  'Notificacao', 'PreferenciaNotificacao',
] as const;

function urlDaBase(base: string): string {
  const u = new URL(process.env.INTEGRATION_DB_URL!);
  u.pathname = `/${base}`;
  return u.toString();
}

async function comCliente<T>(url: string, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

function semear(url: string): void {
  execFileSync('npx', ['tsx', '-C', 'react-server', 'prisma/seed/index.ts'], {
    cwd: process.cwd(),
    // EMAIL_PROVIDER=noop explícito: mesmo que o seed tentasse, não sairia nada da máquina.
    env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url, EMAIL_PROVIDER: 'noop' },
    stdio: 'pipe',
    maxBuffer: 64 * 1024 * 1024,
  });
}

async function contar(url: string): Promise<Record<string, number>> {
  return comCliente(url, async (c) => {
    const t = await c.query<{ id: string }>(`SELECT id FROM "Tenant" WHERE slug = 'demo'`);
    const tenantId = t.rows[0]?.id;
    if (!tenantId) throw new Error('O seed correu e o tenant demo não existe.');
    const out: Record<string, number> = {};
    for (const tabela of TABELAS) {
      const r = await c.query<{ n: string }>(`SELECT count(*)::text AS n FROM "${tabela}" WHERE "tenantId" = $1`, [tenantId]);
      out[tabela] = Number(r.rows[0].n);
    }
    return out;
  });
}

describe.skipIf(skip)('seed demo — operações, serviços e notificações', () => {
  let url: string;
  let primeira: Record<string, number>;
  let segunda: Record<string, number>;

  beforeAll(async () => {
    url = urlDaBase(BASE);
    await comCliente(process.env.INTEGRATION_DB_URL!, async (c) => {
      await c.query(`DROP DATABASE IF EXISTS "${BASE}"`);
      await c.query(`CREATE DATABASE "${BASE}"`);
    });
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url },
      stdio: 'pipe',
    });
    semear(url);
    primeira = await contar(url);
    semear(url);
    segunda = await contar(url);
  }, 1_200_000);

  afterAll(async () => {
    if (!url) return;
    await comCliente(process.env.INTEGRATION_DB_URL!, (c) => c.query(`DROP DATABASE IF EXISTS "${BASE}" WITH (FORCE)`));
  });

  it.each(TABELAS)('%s tem linhas no tenant demo', (tabela) => {
    expect(primeira[tabela], `${tabela} vazia depois do seed`).toBeGreaterThan(0);
  });

  it('a segunda corrida não acrescenta nada', () => {
    expect(segunda).toEqual(primeira);
  });

  it('nenhuma notificação semeada fica por enviar por e-mail', async () => {
    const pendentes = await comCliente(url, async (c) => {
      const r = await c.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM "Notificacao" n JOIN "Tenant" t ON t.id = n."tenantId" AND t.slug = 'demo'
          WHERE n."estadoEnvio" <> 'ENVIADO' OR n.canal <> 'IN_APP'`,
      );
      return Number(r.rows[0].n);
    });
    expect(pendentes).toBe(0);
  });

  it('as transições deixaram estados variados (não só o estado inicial)', async () => {
    const estados = await comCliente(url, async (c) => {
      const q = async (sql: string) => (await c.query<{ e: string }>(sql)).rows.map((r) => r.e).sort();
      const demo = `(SELECT id FROM "Tenant" WHERE slug = 'demo')`;
      return {
        ticket: await q(`SELECT DISTINCT estado::text AS e FROM "Ticket" WHERE "tenantId" = ${demo}`),
        atividade: await q(`SELECT DISTINCT estado::text AS e FROM "Atividade" WHERE "tenantId" = ${demo}`),
        rota: await q(`SELECT DISTINCT estado::text AS e FROM "Rota" WHERE "tenantId" = ${demo}`),
        entrega: await q(`SELECT DISTINCT estado::text AS e FROM "Entrega" WHERE "tenantId" = ${demo}`),
        agendamento: await q(`SELECT DISTINCT status::text AS e FROM "AgendamentoServico" WHERE "tenantId" = ${demo}`),
      };
    });
    expect(estados.ticket).toEqual(expect.arrayContaining(['ABERTO', 'EM_PROGRESSO', 'RESOLVIDO', 'FECHADO', 'CANCELADO']));
    expect(estados.atividade).toEqual(['CANCELADA', 'CONCLUIDA', 'EM_CURSO', 'PLANEADA']);
    expect(estados.rota).toEqual(['ATIVA', 'CANCELADA', 'CONCLUIDA', 'PLANEADA']);
    expect(estados.entrega).toEqual(expect.arrayContaining(['ENTREGUE', 'EM_TRANSITO', 'AGENDADA', 'PENDENTE', 'FALHADA']));
    expect(estados.agendamento).toEqual(expect.arrayContaining(['CONCLUIDO', 'EM_ANDAMENTO', 'CONFIRMADO', 'PENDENTE', 'CANCELADO']));
  });
});
