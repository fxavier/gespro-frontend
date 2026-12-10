/**
 * Duplo COM ESTADO do `emailProvider` e fixtures das notificações (#755).
 *
 * Mede quantos envios estão abertos ao mesmo tempo (`activos`, `maximo`) e, com `reter`, segura cada
 * um até `libertar()`: o tecto prova-se por «há mais por enviar e o número de abertos não sobe», e não
 * por tempos. `falhar` decide, por destinatário e assunto, o erro com que um envio acaba.
 *
 * Uso: `vi.mock('@/server/email', async () => ({ emailProvider: (await import('./helpers/correio-755')).correio }))`.
 */
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { nuitUnico } from './nuit';

type Mensagem = { para: string; assunto: string };

interface Correio {
  aceites: Mensagem[];
  tentativas: number;
  activos: number;
  maximo: number;
  reter: boolean;
  retidos: Array<() => void>;
  falhar: (m: Mensagem) => string | null;
  enviar(m: Mensagem): Promise<void>;
  /** Deixa acabar `n` dos envios retidos (todos, por omissão). */
  libertar(n?: number): void;
  /** Deixa de reter e solta os que estavam presos. */
  abrir(): void;
  repor(): void;
}

export const correio: Correio = {
  aceites: [],
  tentativas: 0,
  activos: 0,
  maximo: 0,
  reter: false,
  retidos: [],
  falhar: () => null,

  async enviar({ para, assunto }) {
    correio.tentativas++;
    correio.activos++;
    correio.maximo = Math.max(correio.maximo, correio.activos);
    try {
      if (correio.reter) await new Promise<void>((seguir) => correio.retidos.push(seguir));
      else await new Promise((r) => setTimeout(r, 1));
      const erro = correio.falhar({ para, assunto });
      if (erro) throw new Error(erro);
      correio.aceites.push({ para, assunto });
    } finally {
      correio.activos--;
    }
  },

  libertar(n = correio.retidos.length) {
    for (const seguir of correio.retidos.splice(0, n)) seguir();
  },

  abrir() {
    correio.reter = false;
    correio.libertar();
  },

  repor() {
    correio.abrir();
    correio.aceites = [];
    correio.tentativas = 0;
    correio.maximo = correio.activos;
    correio.falhar = () => null;
  },
};

export const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Espera por uma condição; falha com `o que` se ela não chegar em 20 s. */
export async function esperarPor(oQue: string, condicao: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 1000; i++) {
    if (await condicao()) return;
    await dormir(20);
  }
  throw new Error(`esgotou a espera: ${oQue}`);
}

/** Espera até `n` ligações desta base estarem bloqueadas numa tranca. Falha se não chegarem lá. */
export const esperarPorTranca = (db: PrismaClient, n: number) =>
  esperarPor(`${n} ligações à espera de tranca`, async () => {
    const [{ c }] = await db.$queryRaw<{ c: number }[]>`
      SELECT count(*)::int AS c FROM pg_stat_activity
      WHERE wait_event_type = 'Lock' AND datname = current_database()`;
    return c >= n;
  });

/**
 * Faz falhar, na BASE, as escritas numa tabela enquanto `corpo` corre: a falha é a real do Postgres,
 * sem tocar no código. `quando` é a condição SQL sobre `NEW`.
 * `OR REPLACE`: uma corrida morta a meio não pode deixar a seguinte vermelha por outra razão.
 */
export async function comEscritaAvariada<T>(
  db: PrismaClient,
  { tabela, operacao, quando, mensagem }: { tabela: string; operacao: 'INSERT' | 'UPDATE'; quando: string; mensagem: string },
  corpo: () => Promise<T>,
): Promise<T> {
  await db.$executeRawUnsafe(
    `CREATE OR REPLACE FUNCTION avaria_755() RETURNS trigger AS $f$ BEGIN RAISE EXCEPTION '${mensagem}'; END $f$ LANGUAGE plpgsql`,
  );
  await db.$executeRawUnsafe(
    `CREATE OR REPLACE TRIGGER avaria_755 BEFORE ${operacao} ON "${tabela}" FOR EACH ROW WHEN (${quando}) EXECUTE FUNCTION avaria_755()`,
  );
  try {
    return await corpo();
  } finally {
    await db.$executeRawUnsafe(`DROP TRIGGER avaria_755 ON "${tabela}"`);
  }
}

const MODULOS = [
  'FATURACAO', 'INVENTARIO', 'ATIVOS', 'CAIXA', 'VENDAS_POS', 'COMPRAS', 'SERVICOS',
  'TESOURARIA', 'RH', 'PROJETOS', 'PRODUCAO', 'TRANSPORTE', 'TICKETS', 'ANALYTICS',
];

/** Plano com todos os módulos, ou com todos menos os indicados. */
export async function novoPlano(db: PrismaClient, sem: string[] = []): Promise<string> {
  const codigo = `P755_${randomUUID().slice(0, 8).toUpperCase()}`;
  await db.plano.create({
    data: {
      codigo,
      nome: codigo,
      descricao: 'Plano de teste #755',
      precoMensalUsd: '10.00',
      precoAnualUsd: '100.00',
      limiteUtilizadores: -1,
      limiteArmazens: -1,
      suporte: 'Email',
      funcionalidades: [],
      ordem: 95,
    },
  });
  await db.planoModulo.createMany({
    data: MODULOS.filter((m) => !sem.includes(m)).map((modulo) => ({ planoCodigo: codigo, modulo })),
  });
  return codigo;
}

export async function novoTenant(db: PrismaClient, plano: string): Promise<string> {
  const id = `t755-${randomUUID()}`;
  await db.tenant.create({ data: { id, nome: id, slug: id, nuit: await nuitUnico(db) } });
  await db.assinatura.create({
    data: { tenantId: id, estado: 'ATIVA', planoAssinatura: plano, trialFim: new Date(0) },
  });
  return id;
}

export async function novosUtilizadores(
  db: PrismaClient,
  tenantId: string,
  n: number,
  { ativo = true }: { ativo?: boolean } = {},
): Promise<Array<{ id: string; email: string }>> {
  return db.user.createManyAndReturn({
    data: Array.from({ length: n }, (_, i) => {
      const u = randomUUID();
      return { tenantId, ativo, nome: `U${i}`, email: `${u}@755.test.mz`, keycloakSub: u };
    }),
    select: { id: true, email: true },
  });
}
