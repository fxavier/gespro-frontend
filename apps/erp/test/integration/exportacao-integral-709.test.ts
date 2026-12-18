/**
 * Oráculo da issue #709 (CMP-04) — exportação integral do tenant.
 *
 * Os Termos (§5) prometem «exportar a totalidade dos seus dados, em formatos abertos, a qualquer
 * momento». Antes havia três datasets (`clientes`, `producao-ordens`, `cliente-historico`) e nada
 * que um tenant em `FECHADA` conseguisse descarregar. Contrato:
 *
 *   GET /api/conta/exportacao-integral (permissão `assinatura:gerir` — a única com que se entra em
 *   `FECHADA`, #99) → 200 `application/zip` com:
 *     - `manifesto.json` → `{ tenantId, geradoEm, modelos: [{ modelo, ficheiro, linhas, colunas }] }`;
 *     - `dados/<Modelo>.csv` por cada modelo com `tenantId` no schema (lido do `Prisma.dmmf` AQUI,
 *       não da lista do serviço), mais `Tenant`, `UserRole` e `RolePermission` (as ligações do
 *       tenant que não têm `tenantId` próprio). Só ficam de fora os livros de plataforma
 *       `EventoWebhookStripe` e `ChaveIdempotencia`;
 *     - linhas = contagem real do tenant na base (incluindo as apagadas por soft delete);
 *     - nada de outro tenant; `Decimal` sem perda.
 *   Responde em `leitura` e em `pagamento` (Assinatura FECHADA); sem a permissão → 403.
 *
 * Só se dobra `@/lib/auth`. Requer Docker + @testcontainers/postgresql.
 * SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { NextRequest } from 'next/server';
import { unzipSync, strFromU8 } from 'fflate';
import { nuitUnico } from './helpers/nuit';

const mocks = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock('@/lib/auth', () => ({ auth: mocks.auth }));

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

type AnyDb = any;
type Rota = (req: NextRequest, segmento: { params: Promise<Record<string, string>> }) => Promise<Response>;
interface EntradaManifesto { modelo: string; ficheiro: string; linhas: number; colunas: string[] }
interface Manifesto { tenantId: string; geradoEm: string; modelos: EntradaManifesto[] }

const FORA = ['EventoWebhookStripe', 'ChaveIdempotencia'];
const LIGACOES = ['Tenant', 'UserRole', 'RolePermission'];

const modelos = Prisma.dmmf.datamodel.models;
const COM_TENANT = modelos.filter((m) => m.fields.some((f) => f.name === 'tenantId')).map((m) => m.name);
const ESPERADOS = [...COM_TENANT.filter((m) => !FORA.includes(m)), ...LIGACOES].sort();

/** Parser RFC-4180 mínimo, com `;` — conta registos, não linhas de texto. */
function lerCsv(texto: string): string[][] {
  const t = texto.replace(/^﻿/, '');
  const regs: string[][] = [];
  let reg: string[] = [];
  let cel = '';
  let aspas = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (aspas) {
      if (c === '"' && t[i + 1] === '"') { cel += '"'; i++; }
      else if (c === '"') aspas = false;
      else cel += c;
    } else if (c === '"') aspas = true;
    else if (c === ';') { reg.push(cel); cel = ''; }
    else if (c === '\r' && t[i + 1] === '\n') { reg.push(cel); regs.push(reg); reg = []; cel = ''; i++; }
    else cel += c;
  }
  if (cel !== '' || reg.length > 0) { reg.push(cel); regs.push(reg); }
  return regs;
}

const delegado = (db: AnyDb, modelo: string) => db[modelo.charAt(0).toLowerCase() + modelo.slice(1)];

async function contar(db: AnyDb, modelo: string, tenantId: string): Promise<number> {
  if (modelo === 'Tenant') return db.tenant.count({ where: { id: tenantId } });
  if (modelo === 'UserRole') return db.userRole.count({ where: { user: { tenantId } } });
  if (modelo === 'RolePermission') return db.rolePermission.count({ where: { role: { tenantId } } });
  return delegado(db, modelo).count({ where: { tenantId } });
}

function sessao(tenantId: string, userId: string, acesso: string, permissions = ['assinatura:gerir', 'assinatura:ver']) {
  return {
    user: { id: userId, tenantId, permissions, acesso, emailVerificado: true, name: 'Admin', email: 'admin@test.mz' },
  };
}

describe.skipIf(skip)('#709 — exportação integral do tenant (DB efémera)', () => {
  let db: AnyDb;
  let GET: Rota;
  const TS = Date.now();
  let seq = 0;

  async function novoTenant(etiqueta: string) {
    seq += 1;
    const tenantId = `t-exp-${etiqueta}-${TS}-${seq}`;
    const slug = `exp-${etiqueta}-${TS}-${seq}`;
    await db.tenant.create({ data: { id: tenantId, nome: `Tenant ${slug}`, slug, nuit: await nuitUnico(db) } });
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
    await db.$transaction((tx: AnyDb) => bootstrapContabilidade(tx, tenantId), { timeout: 60_000 });
    const role = await db.role.create({ data: { tenantId, nome: 'ADMIN' } });
    const perm = await db.permission.upsert({
      where: { code: 'assinatura:gerir' },
      update: {},
      create: { code: 'assinatura:gerir', descricao: 'assinatura:gerir' },
    });
    await db.rolePermission.create({ data: { roleId: role.id, permissionId: perm.id } });
    const users: string[] = [];
    for (const n of [1, 2, 3, 4]) {
      const u = await db.user.create({
        data: { id: `u-${n}-${slug}`, tenantId, email: `u${n}-${slug}@test.mz`, nome: 'Admin', keycloakSub: `kc-${n}-${slug}` },
      });
      await db.userRole.create({ data: { userId: u.id, roleId: role.id } });
      users.push(u.id);
    }
    return { tenantId, users };
  }

  let a: Awaited<ReturnType<typeof novoTenant>>;
  let b: Awaited<ReturnType<typeof novoTenant>>;

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    const mod = (await import('@/app/api/conta/exportacao-integral/route')) as Record<string, unknown>;
    expect(typeof mod.GET, 'a rota exporta GET').toBe('function');
    GET = mod.GET as Rota;

    a = await novoTenant('a');
    b = await novoTenant('b');
    // Um Decimal que um Float não representa, texto com separador/aspas/quebra, e um apagado.
    await db.centroCusto.create({
      data: {
        tenantId: a.tenantId,
        codigo: 'CC-709',
        nome: 'Centro; "com" aspas\ne quebra',
        tipo: 'DEPARTAMENTO',
        orcamento: '9999999999999999.99',
      },
    });
    await db.centroCusto.create({
      data: { tenantId: b.tenantId, codigo: 'CC-709-B', nome: 'Do outro tenant', tipo: 'DEPARTAMENTO' },
    });
  }, 180_000);

  async function exportar(tenantId: string, userId: string, acesso: string, permissions?: string[]) {
    mocks.auth.mockResolvedValue(sessao(tenantId, userId, acesso, permissions));
    return GET(new NextRequest('http://localhost:3000/api/conta/exportacao-integral'), {
      params: Promise.resolve({}),
    });
  }

  it('em `pagamento` (FECHADA): ZIP com um CSV por modelo, contagens reais e só dados do tenant', async () => {
    const res = await exportar(a.tenantId, a.users[0], 'pagamento');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toMatch(/^application\/zip/);
    expect(res.headers.get('Content-Disposition')).toMatch(/attachment; filename=".+\.zip"/);

    const ficheiros = unzipSync(new Uint8Array(await res.arrayBuffer()));
    const manifesto = JSON.parse(strFromU8(ficheiros['manifesto.json'])) as Manifesto;
    expect(manifesto.tenantId).toBe(a.tenantId);
    expect(manifesto.modelos.map((m) => m.modelo).sort()).toEqual(ESPERADOS);

    for (const entrada of manifesto.modelos) {
      const bytes = ficheiros[entrada.ficheiro];
      expect(bytes, `${entrada.ficheiro} está no ZIP`).toBeDefined();
      const registos = lerCsv(strFromU8(bytes));
      const esperado = await contar(db, entrada.modelo, a.tenantId);
      expect(registos.length - 1, `${entrada.modelo}: linhas no CSV`).toBe(esperado);
      expect(entrada.linhas, `${entrada.modelo}: linhas no manifesto`).toBe(esperado);

      const escalares = modelos
        .find((m) => m.name === entrada.modelo)!
        .fields.filter((f) => f.kind === 'scalar' || f.kind === 'enum')
        .map((f) => f.name);
      expect(registos[0], `${entrada.modelo}: cabeçalho`).toEqual(escalares);
    }

    // O bootstrap deixa dados a sério: o teste não passa com tudo vazio.
    expect(manifesto.modelos.find((m) => m.modelo === 'ContaPGC')!.linhas).toBeGreaterThan(100);
    expect(manifesto.modelos.find((m) => m.modelo === 'UserRole')!.linhas).toBe(4);

    // Nada do outro tenant, em ficheiro nenhum.
    for (const [nome, bytes] of Object.entries(ficheiros)) {
      expect(strFromU8(bytes).includes(b.tenantId), `${nome} não traz o tenant B`).toBe(false);
    }

    // Decimal sem perda e texto com separador, aspas e quebra de linha íntegro.
    const cc = lerCsv(strFromU8(ficheiros['dados/CentroCusto.csv']));
    const col = (n: string) => cc[0].indexOf(n);
    expect(cc).toHaveLength(2);
    expect(cc[1][col('orcamento')]).toBe('9999999999999999.99');
    expect(cc[1][col('nome')]).toBe('Centro; "com" aspas\ne quebra');
  }, 180_000);

  it('em `leitura` também exporta', async () => {
    const res = await exportar(a.tenantId, a.users[1], 'leitura');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toMatch(/^application\/zip/);
  }, 180_000);

  it('sem `assinatura:gerir` → 403', async () => {
    const res = await exportar(a.tenantId, a.users[2], 'aberto', ['assinatura:ver']);
    expect(res.status).toBe(403);
  });
});
