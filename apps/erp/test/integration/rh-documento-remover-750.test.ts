/**
 * Oráculo — issue #750 (CMP-06), documentos de colaborador: o cliente consegue apagar um documento
 * de identificação, e «removido» quer dizer que o ficheiro já não está lá.
 *
 * Contrato (issue #750, ADR-0017 §2-§3, regras da casa):
 *   1. `removerDocumentoColaboradorAction` apaga o OBJECTO e marca a linha (`deletedAt`); o documento
 *      deixa de se listar (ficha e /rh/documentos) e de se descarregar.
 *   2. Se o armazenamento falhar, nada muda e o utilizador é avisado; repetir resolve. O mesmo se
 *      for a base a falhar depois do armazenamento.
 *   3. Duplo clique: um só registo no trilho, nenhum erro interno.
 *   4. Outro tenant → NAO_ENCONTRADO. Sem `rh:colaboradores:delete`, ou em Leitura → recusa. Em todos
 *      os casos o ficheiro fica.
 *   5. Só se apaga o que está na pasta do próprio colaborador.
 *   6. O trilho (append-only) e o log não levam o nome do ficheiro nem a chave.
 *   7. O backfill dá a `storageKey` aos documentos anteriores, e a remoção deles apaga o objecto.
 *
 * Duplos: sessão, `next/cache` e o armazenamento (com estado). O resto é real.
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo verificador da #750; um agente de implementação que o altere é BLOCKER.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { nuitUnico } from './helpers/nuit';
import { criarColaborador } from './helpers/colaborador';
import { armazem } from './helpers/armazem-com-estado';
import { comLinhaSegura, criarArbitro } from './helpers/corrida';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

const h = vi.hoisted(() => ({
  sessao: null as null | { user: { id: string; tenantId: string; permissions: string[]; acesso: string } },
}));
vi.mock('@/lib/auth', () => ({ auth: vi.fn(async () => h.sessao) }));
vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
  unstable_cache: (fn: unknown) => fn,
}));
vi.mock('@/lib/storage/objeto', async (original) => ({
  ...(await original<typeof import('@/lib/storage/objeto')>()),
  getObjectStorage: () => armazem,
}));

type Resultado = { ok: boolean; data?: any; error?: { code: string; message: string } };

const SENTINELA = 'zulmira-sentinela750';

describe.skipIf(skip)('Remover documento de colaborador (#750) — DB efémera', () => {
  let db: any;
  let arbitro: any;
  let remover: (input: unknown) => Promise<Resultado>;
  let adicionar: (input: unknown) => Promise<Resultado>;
  let rh: typeof import('@/server/services/pessoas-projetos/rh.service');
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let GET: (req: NextRequest, seg: any) => Promise<Response>;

  const sufixo = Date.now();
  const A = `tenant-doc750-a-${sufixo}`;
  const B = `tenant-doc750-b-${sufixo}`;
  const USER = `cuserdoc750a${sufixo}`;
  const ctxA = { tenantId: A, userId: USER };
  const PERMS = ['rh:colaboradores:read', 'rh:colaboradores:update', 'rh:colaboradores:delete'];

  let seq = 0;
  const novoColaborador = (tenantId = A) => criarColaborador(db, tenantId);

  const keyDe = (tenantId: string, colaboradorId: string, recurso = 'colaborador') =>
    `tenant/${tenantId}/${recurso}/${colaboradorId}/00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}-${SENTINELA}.pdf`;

  /** Documento carregado a sério: objecto no armazém + registo pela action. */
  async function carregado(colaboradorId: string): Promise<{ id: string; key: string }> {
    const key = armazem.guardar(keyDe(A, colaboradorId));
    const r = await adicionar({
      colaboradorId, tipo: 'BI_FRENTE', nome: `${SENTINELA}.pdf`, url: `gestpro-storage:${key}`, tamanho: 10,
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const { id } = await db.documentoColaborador.findFirst({ where: { tenantId: A, storageKey: key } });
    return { id, key };
  }

  /** Linha escrita directamente: o que a validação de hoje já não deixa registar, mas pode existir. */
  async function linha(dados: { colaboradorId: string; url: string; storageKey?: string | null; tenantId?: string }) {
    const d = await db.documentoColaborador.create({
      data: { tenantId: A, tipo: 'OUTRO', nome: `${SENTINELA}.pdf`, ...dados },
    });
    return d.id as string;
  }

  const deletedAt = async (id: string) =>
    (await db.documentoColaborador.findUnique({ where: { id }, select: { deletedAt: true } })).deletedAt;
  const trilho = (id: string) => db.auditLog.findMany({ where: { entity: 'DocumentoColaborador', entityId: id } });
  const descarregar = (id: string, recurso = '?recurso=colaborador') =>
    GET(new NextRequest(`http://localhost:3000/api/documentos/${id}/download${recurso}`), {
      params: Promise.resolve({ id }),
    });
  async function idsListados(colaboradorId?: string): Promise<string[]> {
    const lista = await runCtx(ctxA, async () =>
      colaboradorId
        ? rh.ColaboradorService.listarDocumentos(colaboradorId, ctxA)
        : rh.listarDocumentosColaboradoresPagina({ take: 500 } as any, ctxA),
    );
    return (lista as { id: string }[]).map((d) => d.id);
  }

  function sessao(over: Partial<{ tenantId: string; permissions: string[]; acesso: string }> = {}) {
    h.sessao = { user: { id: USER, tenantId: A, permissions: PERMS, acesso: 'aberto', ...over } };
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    const actions = (await import('@/server/actions/rh.actions')) as any;
    remover = actions.removerDocumentoColaboradorAction;
    adicionar = actions.adicionarDocumentoColaboradorAction;
    rh = await import('@/server/services/pessoas-projetos/rh.service');
    GET = (await import('@/app/api/documentos/[id]/download/route')).GET as any;
    arbitro = criarArbitro();

    for (const t of [A, B]) {
      await db.tenant.create({ data: { id: t, nome: t, slug: t, nuit: await nuitUnico(db) } });
    }
    await db.user.create({
      data: { id: USER, tenantId: A, email: `doc750-${sufixo}@test.mz`, nome: 'Admin', keycloakSub: `kc-${USER}` },
    });
  });

  afterAll(async () => {
    await arbitro?.$disconnect();
  });

  beforeEach(() => {
    armazem.repor();
    sessao();
  });

  it('apaga o ficheiro, tira o documento das duas listas e do download, e só esse', async () => {
    const c = await novoColaborador();
    const alvo = await carregado(c);
    const outro = await carregado(c);
    expect((await descarregar(alvo.id)).status).toBe(302);

    const r = await remover({ documentoId: alvo.id });
    expect(r).toMatchObject({ ok: true, data: { ficheiroApagado: true } });

    expect(armazem.keys()).toEqual([outro.key]);
    expect(await deletedAt(alvo.id)).toBeInstanceOf(Date);
    expect(await idsListados(c)).toEqual([outro.id]);
    const global = await idsListados();
    expect(global).toContain(outro.id);
    expect(global).not.toContain(alvo.id);
    expect((await descarregar(alvo.id)).status).toBe(404);
    expect((await descarregar(alvo.id, '')).status).toBe(404);
    expect((await descarregar(outro.id)).status).toBe(302);
  });

  it('o trilho diz quem, o quê e quando, sem nome de ficheiro, chave nem url', async () => {
    const c = await novoColaborador();
    const { id, key } = await carregado(c);
    await remover({ documentoId: id });

    const registos = await trilho(id);
    expect(registos).toHaveLength(1);
    expect(registos[0]).toMatchObject({ tenantId: A, userId: USER, action: 'DELETE' });
    expect(registos[0].data).toMatchObject({
      operacao: 'REMOVER_DOCUMENTO',
      before: { colaboradorId: c, tipo: 'BI_FRENTE' },
      after: { ficheiroApagado: true },
    });
    // Em TODO o trilho do tenant, incluindo o do registo do documento.
    const texto = JSON.stringify(await db.auditLog.findMany({ where: { tenantId: A } }));
    expect(texto).not.toContain(SENTINELA);
    expect(texto).not.toContain(key);
  });

  it('armazenamento em baixo: nada muda, o log não leva o nome do ficheiro, e repetir resulta', async () => {
    const c = await novoColaborador();
    const { id, key } = await carregado(c);
    // O erro do S3 costuma trazer a chave na mensagem.
    armazem.falha = new Error(`connect ECONNREFUSED ao apagar ${key}`);

    const escrito: string[] = [];
    const espias = [process.stderr, process.stdout].map((s) =>
      vi.spyOn(s, 'write').mockImplementation((x: any) => (escrito.push(String(x)), true)),
    );
    const r = await remover({ documentoId: id });
    espias.forEach((e) => e.mockRestore());

    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('ARMAZENAMENTO_INDISPONIVEL');
    expect(r.error?.message).not.toContain(SENTINELA);
    expect(escrito.join('')).toContain('ARMAZENAMENTO_INDISPONIVEL');
    expect(escrito.join('')).not.toContain(SENTINELA);

    expect(armazem.tem(key)).toBe(true);
    expect(await deletedAt(id)).toBeNull();
    expect(await idsListados(c)).toEqual([id]);
    expect(await trilho(id)).toHaveLength(0);
    expect((await descarregar(id)).status).toBe(302);

    armazem.falha = null;
    expect((await remover({ documentoId: id })).ok).toBe(true);
    expect(armazem.tem(key)).toBe(false);
    expect(await deletedAt(id)).not.toBeNull();
    expect(await trilho(id)).toHaveLength(1);
  });

  it('a base falha depois do armazenamento: o documento continua visível e repetir resulta', async () => {
    const c = await novoColaborador();
    const { id, key } = await carregado(c);
    // O trilho recusa a escrita: remoção e trilho são a mesma transacção.
    await db.$executeRawUnsafe(`ALTER TABLE "AuditLog" ADD CONSTRAINT avaria_750 CHECK ("entityId" <> '${id}') NOT VALID`);
    try {
      expect((await remover({ documentoId: id })).ok).toBe(false);
    } finally {
      await db.$executeRawUnsafe('ALTER TABLE "AuditLog" DROP CONSTRAINT avaria_750');
    }
    expect(await deletedAt(id)).toBeNull();
    expect(await idsListados(c)).toEqual([id]);

    expect((await remover({ documentoId: id })).ok).toBe(true);
    expect(armazem.tem(key)).toBe(false);
    expect(await trilho(id)).toHaveLength(1);
  });

  it('duplo clique: os dois pedidos em corrida deixam um só registo no trilho', async () => {
    const c = await novoColaborador();
    const { id, key } = await carregado(c);
    const { resultados, bloqueados } = await comLinhaSegura(arbitro, 'DocumentoColaborador', id, 2, () => [
      remover({ documentoId: id }),
      remover({ documentoId: id }),
    ]);
    expect(bloqueados, 'a corrida não aconteceu').toBe(2);
    for (const r of resultados) {
      expect(r).toMatchObject({ status: 'fulfilled', value: { ok: true, data: { ficheiroApagado: true } } });
    }
    expect(armazem.tem(key)).toBe(false);
    expect(await trilho(id)).toHaveLength(1);
    // Depois de confirmado, repetir é «não encontrado» e não mexe na data da remoção.
    const antes = await deletedAt(id);
    expect((await remover({ documentoId: id })).error?.code).toBe('NAO_ENCONTRADO');
    expect(await deletedAt(id)).toEqual(antes);
  });

  it('documento de outro tenant → NAO_ENCONTRADO; linha e ficheiro ficam', async () => {
    const cB = await novoColaborador(B);
    const key = armazem.guardar(keyDe(B, cB));
    const id = await linha({ tenantId: B, colaboradorId: cB, url: `gestpro-storage:${key}`, storageKey: key });
    expect((await remover({ documentoId: id })).error?.code).toBe('NAO_ENCONTRADO');
    expect(armazem.tem(key)).toBe(true);
    expect(await deletedAt(id)).toBeNull();
    expect(await trilho(id)).toHaveLength(0);
  });

  it.each([
    ['sem rh:colaboradores:delete', { permissions: ['rh:colaboradores:read', 'rh:colaboradores:update'] }, 'SEM_PERMISSAO'],
    ['conta em Leitura', { acesso: 'leitura' }, 'ACESSO_LEITURA'],
    ['conta fechada por pagar', { acesso: 'pagamento' }, 'ACESSO_LEITURA'],
  ])('%s → recusa; linha e ficheiro ficam', async (_caso, over, esperado) => {
    const { id, key } = await carregado(await novoColaborador());
    sessao(over);
    expect((await remover({ documentoId: id })).error?.code).toBe(esperado);
    expect(armazem.tem(key)).toBe(true);
    expect(await deletedAt(id)).toBeNull();
  });

  it('colaborador arquivado: o documento aparece em /rh/documentos e remove-se', async () => {
    const c = await novoColaborador();
    const { id, key } = await carregado(c);
    await db.colaborador.update({ where: { id: c }, data: { deletedAt: new Date() } });
    expect(await idsListados()).toContain(id);
    expect(await remover({ documentoId: id })).toMatchObject({ ok: true, data: { ficheiroApagado: true } });
    expect(armazem.tem(key)).toBe(false);
    expect(await idsListados()).not.toContain(id);
  });

  describe('só se apaga o que é do registo', () => {
    it.each<[string, (c: string, vizinho: string) => string]>([
      ['outro colaborador da mesma empresa', (_c, v) => keyDe(A, v)],
      ['colaborador cujo id começa pelo mesmo texto', (c) => keyDe(A, `${c}9`)],
      ['outro módulo (encerramento)', (c) => keyDe(A, c, 'encerramento')],
      ['outra empresa', (c) => keyDe(B, c)],
      ['`..` a sair da pasta', (c, v) => `tenant/${A}/colaborador/${c}/../${v}/bi.pdf`],
    ])('%s: o documento sai da lista e o ficheiro fica', async (_caso, montar) => {
      const c = await novoColaborador();
      const key = armazem.guardar(montar(c, await novoColaborador()));
      for (const storageKey of [key, null]) {
        const id = await linha({ colaboradorId: c, url: `gestpro-storage:${key}`, storageKey });
        expect(await remover({ documentoId: id })).toMatchObject({ ok: true, data: { ficheiroApagado: false } });
        expect(await idsListados(c)).toEqual([]);
        expect(armazem.keys()).toEqual([key]);
        expect((await trilho(id))[0].data.after.ficheiroApagado).toBe(false);
      }
    });

    it('ligação externa: sai da lista, diz que não apagou, e não chama o armazenamento', async () => {
      const c = await novoColaborador();
      armazem.falha = new Error('não era para chamar');
      const id = await linha({ colaboradorId: c, url: 'https://drive.exemplo.mz/bi.pdf' });
      expect(await remover({ documentoId: id })).toMatchObject({ ok: true, data: { ficheiroApagado: false } });
      expect(await idsListados(c)).toEqual([]);
    });

    it('dois documentos com o mesmo ficheiro: o primeiro a sair conserva-o, o segundo apaga-o', async () => {
      const c = await novoColaborador();
      const { id: primeiro, key } = await carregado(c);
      const r = await adicionar({ colaboradorId: c, tipo: 'OUTRO', nome: 'copia.pdf', url: `gestpro-storage:${key}`, tamanho: 1 });
      expect(r.ok, JSON.stringify(r)).toBe(true);
      const [segundo] = (await idsListados(c)).filter((id) => id !== primeiro);

      expect((await remover({ documentoId: primeiro })).data).toEqual({ ficheiroApagado: false });
      expect(armazem.tem(key)).toBe(true);
      expect(await idsListados(c)).toEqual([segundo]);
      expect((await descarregar(segundo!)).status).toBe(302);

      // O primeiro já está removido: não conta como uso.
      expect((await remover({ documentoId: segundo })).data).toEqual({ ficheiroApagado: true });
      expect(armazem.tem(key)).toBe(false);
    });

    const candidatoCom = (tenantId: string, cvUrl: string) =>
      db.candidato.create({ data: { tenantId, nome: 'Candidata', email: `d750-${++seq}-${sufixo}@test.mz`, telefone: '840000000', cvUrl } });

    it.each<[string, (key: string, c: string) => Promise<unknown>]>([
      ['documento antigo, referência no url', (k, c) => linha({ colaboradorId: c, url: `gestpro-storage:${k}`, storageKey: null })],
      ['documento antigo, chave crua no url', (k, c) => linha({ colaboradorId: c, url: k, storageKey: null })],
      ['documento com a chave só em storageKey', (k, c) => linha({ colaboradorId: c, url: 'https://x.mz/a', storageKey: k })],
      ['CV de candidato', (k) => candidatoCom(A, `gestpro-storage:${k}`)],
      ['CV de candidato, chave crua', (k) => candidatoCom(A, k)],
      ['foto de colaborador', (k) => criarColaborador(db, A, { fotoUrl: `gestpro-storage:${k}` })],
      ['foto de colaborador arquivado, chave crua', (k) => criarColaborador(db, A, { fotoUrl: k, deletedAt: new Date() })],
    ])('ficheiro ainda usado por outro registo (%s): fica', async (_caso, usar) => {
      const c = await novoColaborador();
      const { id, key } = await carregado(c);
      await usar(key, c);
      expect((await remover({ documentoId: id })).data).toEqual({ ficheiroApagado: false });
      expect(armazem.tem(key)).toBe(true);
      expect(await idsListados(c)).not.toContain(id);
    });

    it('a mesma referência noutra empresa não impede o apagamento', async () => {
      const { id, key } = await carregado(await novoColaborador());
      const ref = `gestpro-storage:${key}`;
      await linha({ tenantId: B, colaboradorId: await criarColaborador(db, B, { fotoUrl: ref }), url: ref, storageKey: key });
      await candidatoCom(B, ref);
      expect((await remover({ documentoId: id })).data).toEqual({ ficheiroApagado: true });
      expect(armazem.tem(key)).toBe(false);
    });

    it('registar a referência do ficheiro de outro colaborador é recusado à entrada', async () => {
      const c = await novoColaborador();
      const key = armazem.guardar(keyDe(A, await novoColaborador()));
      const r = await adicionar({ colaboradorId: c, tipo: 'OUTRO', nome: 'x.pdf', url: `gestpro-storage:${key}`, tamanho: 1 });
      expect(r.error?.code).toBe('STORAGE_KEY_OUTRO_REGISTO');
      expect(await db.documentoColaborador.count({ where: { colaboradorId: c } })).toBe(0);
    });
  });

  it('backfill: a referência do armazenamento dá a chave; o resto fica nulo; a remoção apaga o objecto', async () => {
    const sql = readFileSync(
      path.resolve('prisma/migrations/20261209160000_documento_colaborador_storage/migration.sql'), 'utf8',
    );
    const update = sql.slice(sql.indexOf('UPDATE "DocumentoColaborador"'));
    expect(update).toMatch(/^UPDATE/);

    const c = await novoColaborador();
    const k1 = armazem.guardar(keyDe(A, c));
    const k2 = armazem.guardar(keyDe(A, c));
    const casos: [url: string, esperada: string | null][] = [
      [`gestpro-storage:${k1}`, k1],
      [k2, k2],
      ['https://drive.exemplo.mz/tenant/x/bi.pdf', null],
      ['HTTP://drive.exemplo.mz/bi.pdf', null],
      ['', null],
      ['bi-digitalizado.pdf', null],
    ];
    const ids: string[] = [];
    for (const [url] of casos) ids.push(await linha({ colaboradorId: c, url }));
    await db.$executeRawUnsafe(update);

    for (const [i, [url, esperada]] of casos.entries()) {
      const d = await db.documentoColaborador.findUnique({ where: { id: ids[i] } });
      expect([d.url, d.storageKey, d.deletedAt]).toEqual([url, esperada, null]);
    }
    expect((await remover({ documentoId: ids[0] })).data).toEqual({ ficheiroApagado: true });
    expect(armazem.keys()).toEqual([k2]);
  });
});
