/**
 * Oráculo — issue #750 (CMP-06), candidatos: o cliente consegue eliminar os dados de um candidato, e
 * depois disso eles não estão em lado nenhum da base.
 *
 * Contrato (issue #750, ADR-0015 trilho append-only, regras da casa):
 *   1. Depois de `anonimizarCandidatoAction`, nenhum valor pessoal do candidato sobra em NENHUMA tabela
 *      — provado por varrimento da base inteira com valores sentinela, `AuditLog` incluído, e contando
 *      com tudo o que as actions escreveram ANTES da eliminação.
 *   2. O CV é apagado se for do candidato; uma ligação externa, outra empresa, outro módulo, um
 *      documento da ficha, a foto de um colaborador e o CV de outro candidato ficam.
 *   3. Armazenamento em baixo, ou CV trocado a meio → erro, nada eliminado, repetir resolve.
 *   4. Contagens da vaga não mudam; as candidaturas em curso passam a DESISTIU; as outras ficam.
 *   5. Um candidato admitido: a ficha de Colaborador fica byte a byte igual.
 *   6. O mesmo email volta a candidatar-se, como pessoa nova.
 *   7. Nenhuma escrita volta a pôr dados num candidato eliminado, nem em corrida com a eliminação.
 *   8. Permissão `rh:recrutamento:candidatos:delete`: de origem só o ADMIN, e a migração dá-a aos ADMIN
 *      de sistema que já existem. Recusa em Leitura.
 *
 * Duplos: sessão, `next/cache` e o armazenamento (com estado). O resto é real.
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 * Escrito pelo verificador da #750; um agente de implementação que o altere é BLOCKER.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { nuitUnico } from './helpers/nuit';
import { armazem } from './helpers/armazem-com-estado';
import { criarColaborador } from './helpers/colaborador';
import { comLinhaSegura, comLinhaSeguraEmFila, criarArbitro } from './helpers/corrida';
import { SYSTEM_ROLES, seedRbac } from '../../prisma/seed/rbac';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;
const PERMISSAO = 'rh:recrutamento:candidatos:delete';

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
type Accao = (input: unknown) => Promise<Resultado>;

describe('Permissão de eliminar candidatos (#750) — papéis de origem', () => {
  it('só o ADMIN a tem', () => {
    expect(SYSTEM_ROLES.filter((r) => r.permissionCodes.includes(PERMISSAO)).map((r) => r.nome)).toEqual(['ADMIN']);
  });
});

describe.skipIf(skip)('Eliminar os dados de um candidato (#750) — DB efémera', () => {
  let db: any;
  let arbitro: any;
  let acc: Record<string, Accao>;
  let rec: typeof import('@/server/services/pessoas-projetos/recrutamento.service');
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];

  const sufixo = Date.now();
  const A = `tenant-cand750-a-${sufixo}`;
  const B = `tenant-cand750-b-${sufixo}`;
  const USER = `cusercand750${sufixo}`;
  const ctx = { tenantId: A, userId: USER };
  const PERMS = SYSTEM_ROLES.find((r) => r.nome === 'ADMIN')!.permissionCodes;

  function sessao(over: Partial<{ tenantId: string; permissions: string[]; acesso: string }> = {}) {
    h.sessao = { user: { id: USER, tenantId: A, permissions: PERMS, acesso: 'aberto', ...over } };
  }

  async function ok(nome: string, input: unknown): Promise<any> {
    const r = await acc[nome]!(input);
    expect(r.ok, `${nome}: ${JSON.stringify(r)}`).toBe(true);
    return r.data;
  }
  const anonimizar = (candidatoId: string) => acc.anonimizarCandidatoAction!({ candidatoId });

  async function novaVaga(tenantId = A, numeroPosicoes = 5): Promise<string> {
    const { id } = await db.vaga.create({
      data: {
        tenantId, codigo: `V-${randomInt(1e9)}`, titulo: 'Vaga 750', descricao: 'Oráculo', numeroPosicoes,
        regimeTrabalho: 'TEMPO_INTEGRAL', tipoContrato: 'EFECTIVO', requisitos: [], status: 'ABERTA',
      },
    });
    return id;
  }

  /**
   * Número em [inteiro, inteiro + 1) com seis casas e a última ≠ 0 (#905): o texto é sempre `i.dddddd`,
   * o mesmo que a coluna Decimal(9,6) guarda. `Number('7.707000')` dava `7.707` — e um sentinela de cinco
   * caracteres aparecia dentro de qualquer montante alheio (`17.707`).
   */
  const seisCasas = (inteiro: number) => Number(`${inteiro}.${String(randomInt(1e5)).padStart(5, '0')}${randomInt(1, 10)}`);

  /**
   * Valores pessoais irrepetíveis: cada um procura-se na base inteira. Os ficheiros da suite correm em série
   * sobre a mesma base, logo só conta o que já lá estiver: uma pessoa cujos valores já apareçam em algum lado
   * é refeita (#905). O varrimento depois da eliminação continua a ser o da base inteira.
   */
  async function pessoa() {
    for (;;) {
      const p = valoresPessoais();
      if (Object.keys(await ondeAparecem(sentinelas(p))).length === 0) return p;
    }
  }
  function valoresPessoais() {
    const n = String(randomInt(1e7, 1e8));
    return {
      nome: `Zulmira Nome${n}`,
      email: `zulmira${n}@sentinela.mz`,
      telefone: `+2588${n}`,
      bi: `1103${n}Z`,
      nuit: `3${n}`,
      linkedinUrl: `https://linkedin.test/in/z${n}`,
      observacoes: `observ${n} tem dois filhos`,
      fonte: `fonte${n} prima do director`,
      pretensaoSalarial: Number(`${n}.37`),
      notaTriagem: seisCasas(7),
      notas: `notas${n} estava nervosa`,
      motivo: `motivo${n} saúde`,
      parecer: `parecer${n} gagueja`,
      entrevistador: `entrevistador${n}`,
      avaliacao: seisCasas(6),
    };
  }
  type Pessoa = ReturnType<typeof valoresPessoais>;
  const sentinelas = (p: Pessoa) => Object.values(p).map(String);

  /** Candidato pelas actions, com tudo preenchido. `cvUrl` opcional. */
  async function candidato(p: Pessoa, cvUrl?: string): Promise<string> {
    const { nome, email, telefone, bi, nuit, linkedinUrl, observacoes } = p;
    return (await ok('criarCandidatoAction', { nome, email, telefone, bi, nuit, linkedinUrl, observacoes, cvUrl })).id;
  }
  async function candidatura(candidatoId: string, p: Pessoa, vagaId?: string): Promise<string> {
    const { fonte, pretensaoSalarial, notaTriagem } = p;
    return (
      await ok('candidatarAction', { candidatoId, vagaId: vagaId ?? (await novaVaga()), fonte, pretensaoSalarial, notaTriagem })
    ).id;
  }
  const mover = (candidaturaId: string, novaEtapa: string, p: Pessoa) => ({
    candidaturaId, novaEtapa, notas: p.notas, ...(novaEtapa === 'REJEITADO' ? { motivoRejeicao: p.motivo } : {}),
  });
  const entrevista = (candidaturaId: string, p: Pessoa) => ({
    candidaturaId, tipo: 'PAINEL', dataHora: '2026-12-01T10:00:00Z', entrevistadores: [p.entrevistador],
    avaliacao: p.avaliacao, parecer: p.parecer, recomendaAvancar: false,
  });

  /** `tabela(s)` de toda a base onde aparece algum dos valores → `{ Tabela: [valores] }`. */
  async function ondeAparecem(valores: string[]): Promise<Record<string, string[]>> {
    const tabelas = await db.$queryRawUnsafe(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`);
    const achados: Record<string, string[]> = {};
    for (const { tablename } of tabelas as { tablename: string }[]) {
      const linhas: { v: string }[] = await db.$queryRawUnsafe(
        `SELECT DISTINCT v FROM "${tablename}" t, unnest($1::text[]) v WHERE strpos(t::text, v) > 0`, valores,
      );
      if (linhas.length) achados[tablename] = linhas.map((l) => l.v).sort();
    }
    return achados;
  }

  const lerCandidato = (id: string) => db.candidato.findUnique({ where: { id } });
  const etapa = async (id: string) => (await db.candidatura.findUnique({ where: { id } })).etapa;
  const trilho = (id: string) => db.auditLog.findMany({ where: { entity: 'Candidato', entityId: id } });

  function admissao(candidaturaId: string, p: Pessoa) {
    return {
      candidaturaId, nome: p.nome, email: p.email, telefone: p.telefone, bi: p.bi, nuit: p.nuit,
      codigo: `ADM-${randomInt(1e9)}`, dataNascimento: '1992-04-10', genero: 'FEMININO', estadoCivil: 'SOLTEIRO',
      nacionalidade: 'Moçambicana', naturalidadeProvincia: 'Maputo', naturalidadeDistrito: 'KaMpfumo',
      enderecoRua: 'Av.', enderecoNumero: '1', enderecoBairro: 'Polana', enderecoCidade: 'Maputo', enderecoProvincia: 'Maputo',
      emergenciaNome: 'Contacto', emergenciaParentesco: 'Irmão', emergenciaTelefone: '+258840000002',
      dataAdmissao: '2026-11-01', tipoContrato: 'EFECTIVO', regimeTrabalho: 'TEMPO_INTEGRAL', salarioBase: 30000,
    };
  }
  async function levarAProposta(candidaturaId: string, p: Pessoa) {
    for (const e of ['TRIAGEM', 'ENTREVISTA', 'PROPOSTA']) await ok('moverEtapaAction', mover(candidaturaId, e, p));
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    acc = (await import('@/server/actions/recrutamento.actions')) as any;
    rec = await import('@/server/services/pessoas-projetos/recrutamento.service');
    arbitro = criarArbitro();
    for (const t of [A, B]) {
      await db.tenant.create({ data: { id: t, nome: t, slug: t, nuit: await nuitUnico(db) } });
    }
    await db.user.create({
      data: { id: USER, tenantId: A, email: `cand750-${sufixo}@test.mz`, nome: 'Admin', keycloakSub: `kc-${USER}` },
    });
  });
  afterAll(async () => {
    await arbitro?.$disconnect();
  });
  beforeEach(() => {
    armazem.repor();
    sessao();
  });

  describe('o que sai e o que fica', () => {
    it('nenhum valor pessoal sobra em nenhuma tabela, AuditLog incluído; contagens e vizinhos intactos', async () => {
      const p = await pessoa();
      const antigo = await pessoa(); // valores anteriores à edição: também não podem ficar num trilho
      const outro = await pessoa();
      const cv = armazem.guardar(`tenant/${A}/candidato/x${randomInt(1e9)}/cv.pdf`);
      const id = await candidato(antigo, `gestpro-storage:${cv}`);
      const { nome, email, telefone, bi, nuit, linkedinUrl, observacoes } = p;
      await ok('actualizarCandidatoAction', { id, data: { nome, email, telefone, bi, nuit, linkedinUrl, observacoes } });

      const vaga = await novaVaga();
      const emCurso = await candidatura(id, p, vaga);
      await ok('moverEtapaAction', mover(emCurso, 'TRIAGEM', p));
      await ok('registarEntrevistaAction', entrevista(emCurso, p));
      const rejeitada = await candidatura(id, p);
      await ok('moverEtapaAction', mover(rejeitada, 'REJEITADO', p));

      const outroId = await candidato(outro);
      const doOutro = await candidatura(outroId, outro, vaga);
      await ok('moverEtapaAction', mover(doOutro, 'TRIAGEM', outro));
      await ok('registarEntrevistaAction', entrevista(doOutro, outro));

      // Controlo: o varrimento vê cada valor antes da eliminação (senão «zero» não provava nada).
      const antes = await ondeAparecem(sentinelas(p));
      expect([...new Set(Object.values(antes).flat())].sort()).toEqual(sentinelas(p).sort());
      expect(antes.AuditLog, 'o trilho anterior à eliminação já tem dados do candidato').toBeUndefined();
      const outroAntes = await ondeAparecem(sentinelas(outro));
      const vagaAntes = await runCtx(ctx, () => rec.VagaService.listar({ take: 100, orderBy: 'createdAt', orderDir: 'desc' } as any, ctx));

      expect(await anonimizar(id)).toMatchObject({ ok: true, data: { cv: 'APAGADO' } });

      expect(await ondeAparecem([...sentinelas(p), ...sentinelas(antigo), cv])).toEqual({});
      expect(armazem.keys()).toEqual([]);

      expect(await etapa(emCurso)).toBe('DESISTIU');
      expect(await etapa(rejeitada)).toBe('REJEITADO');
      const historico = await db.historicoCandidatura.findMany({ where: { candidaturaId: emCurso }, orderBy: { createdAt: 'asc' } });
      expect(historico.map((x: any) => [x.etapaAnterior, x.etapaNova])).toEqual([
        [null, 'RECEBIDA'], ['RECEBIDA', 'TRIAGEM'], ['TRIAGEM', 'DESISTIU'],
      ]);
      expect(await db.historicoCandidatura.count({ where: { candidaturaId: rejeitada } })).toBe(2);

      expect(await ondeAparecem(sentinelas(outro))).toEqual(outroAntes);
      expect(await etapa(doOutro)).toBe('TRIAGEM');
      expect(await runCtx(ctx, () => rec.VagaService.listar({ take: 100, orderBy: 'createdAt', orderDir: 'desc' } as any, ctx))).toEqual(vagaAntes);

      const lista = await runCtx(ctx, () => rec.CandidatoService.listar({ take: 100 } as any, ctx));
      const ids = lista.items.map((i) => i.id);
      expect(ids).toContain(outroId);
      expect(ids).not.toContain(id);
    });

    it('o trilho tem um registo, com autor, e só contagens', async () => {
      const p = await pessoa();
      const id = await candidato(p);
      await ok('registarEntrevistaAction', entrevista(await candidatura(id, p), p));
      await candidatura(id, p);
      await ok('anonimizarCandidatoAction', { candidatoId: id });

      const registos = await trilho(id);
      expect(registos).toHaveLength(1);
      expect(registos[0]).toMatchObject({ tenantId: A, userId: USER, action: 'UPDATE' });
      const { anonimizadoEm } = await lerCandidato(id);
      expect(registos[0].data).toEqual({
        operacao: 'ANONIMIZAR',
        before: null,
        after: { anonimizadoEm: anonimizadoEm.toISOString(), candidaturas: 2, entrevistasApagadas: 1, cv: 'SEM_CV' },
      });
    });

    it('candidato admitido: a ficha do colaborador e a ligação ficam iguais', async () => {
      const p = await pessoa();
      const id = await candidato(p);
      const vagaId = await novaVaga();
      const c = await candidatura(id, p, vagaId);
      await levarAProposta(c, p);
      const { colaboradorId } = await ok('admitirAction', admissao(c, p));
      const ficha = await db.colaborador.findUnique({ where: { id: colaboradorId } });
      const vaga = await db.vaga.findUnique({ where: { id: vagaId } });
      expect(vaga.posicoesPreenchidas).toBe(1);

      await ok('anonimizarCandidatoAction', { candidatoId: id });

      expect(await db.colaborador.findUnique({ where: { id: colaboradorId } })).toEqual(ficha);
      expect(await db.vaga.findUnique({ where: { id: vagaId } })).toEqual(vaga);
      expect(await db.candidatura.findUnique({ where: { id: c } })).toMatchObject({ etapa: 'CONTRATADO', colaboradorId });
      // Os dados da pessoa só vivem agora na ficha que ela tem como colaboradora (e no trilho dessa ficha).
      const sobra = Object.keys(await ondeAparecem(sentinelas(p))).filter((t) => t !== 'AuditLog');
      expect(sobra).toEqual(['Colaborador']);
      const trilhoComDados = (await db.auditLog.findMany({ where: { tenantId: A } })).filter((l: any) =>
        sentinelas(p).some((v) => JSON.stringify(l).includes(v)),
      );
      expect(trilhoComDados.filter((l: any) => l.entity !== 'Colaborador')).toEqual([]);
    });

    it('o mesmo email volta a candidatar-se à mesma vaga, como pessoa nova', async () => {
      const p = await pessoa();
      const vaga = await novaVaga();
      const velho = await candidato(p);
      await candidatura(velho, p, vaga);
      await ok('anonimizarCandidatoAction', { candidatoId: velho });

      const novo = await candidato(p);
      expect(novo).not.toBe(velho);
      await candidatura(novo, p, vaga);
      expect((await lerCandidato(velho)).email).not.toContain(p.email);
      expect(await db.candidatura.count({ where: { vagaId: vaga } })).toBe(2);
      // E dois eliminados não colidem no @@unique([tenantId, email]).
      await ok('anonimizarCandidatoAction', { candidatoId: novo });
    });
  });

  describe('destino do CV', () => {
    const uuid = () => `00000000-0000-4000-8000-${String(randomInt(1e12 - 1e11)).padStart(12, '0')}`;

    /** Elimina um candidato cujo CV é `key` e devolve o destino declarado. */
    async function destino(cvUrl: string): Promise<string> {
      const id = await candidato(await pessoa(), cvUrl);
      const { cv } = await ok('anonimizarCandidatoAction', { candidatoId: id });
      expect((await lerCandidato(id)).cvUrl).toBeNull();
      expect((await trilho(id))[0].data.after.cv).toBe(cv);
      return cv;
    }

    it('carregado pela pasta de colaborador e sem registo em ficha → apagado', async () => {
      const key = armazem.guardar(`tenant/${A}/colaborador/cnovo/${uuid()}-cv.pdf`);
      expect(await destino(`gestpro-storage:${key}`)).toBe('APAGADO');
      expect(armazem.tem(key)).toBe(false);
    });

    it('ligação externa → a ligação sai, o ficheiro não é nosso; o armazenamento não é chamado', async () => {
      armazem.falha = new Error('não era para chamar');
      expect(await destino('https://drive.exemplo.mz/cv.pdf')).toBe('NAO_APAGADO');
    });

    it.each([
      ['outra empresa', () => `tenant/${B}/candidato/x/${uuid()}-cv.pdf`],
      ['PDF do encerramento', () => `tenant/${A}/encerramento/ex1/${uuid()}-balanco.pdf`],
      ['documento de fornecedor', () => `tenant/${A}/fornecedor/f1/${uuid()}-alvara.pdf`],
      ['`..` a sair da pasta', () => `tenant/${A}/candidato/x/../../encerramento/ex1/${uuid()}.pdf`],
      // O driver local resolve `.` tal como `..`: esta key é o PDF do encerramento.
      ['`.` a esconder o módulo', () => `tenant/${A}/./encerramento/ex1/${uuid()}.pdf`],
      ['fora de qualquer tenant', () => `logs/${uuid()}/a/b/c`],
    ])('%s → não apagado', async (_caso, montar) => {
      const key = armazem.guardar(montar());
      expect(await destino(`gestpro-storage:${key}`)).toBe('NAO_APAGADO');
      expect(armazem.tem(key)).toBe(true);
    });

    it('documento registado na ficha de um colaborador → não apagado', async () => {
      const colaboradorId = await criarColaborador(db, A);
      const key = armazem.guardar(`tenant/${A}/colaborador/${colaboradorId}/${uuid()}-cv.pdf`);
      await db.documentoColaborador.create({
        data: { tenantId: A, colaboradorId, tipo: 'CURRICULUM', nome: 'cv.pdf', url: `gestpro-storage:${key}`, storageKey: key },
      });
      expect(await destino(`gestpro-storage:${key}`)).toBe('NAO_APAGADO');
      expect(armazem.tem(key)).toBe(true);
    });

    it.each([
      ['activo', null, 'gestpro-storage:'],
      ['arquivado', new Date(), 'gestpro-storage:'],
      ['activo, chave crua', null, ''],
    ])('foto da ficha de um colaborador (%s) → não apagada', async (_caso, deletedAt, esquema) => {
      const key = armazem.guardar(`tenant/${A}/colaborador/cfoto/${uuid()}-foto.png`);
      await criarColaborador(db, A, { fotoUrl: `${esquema}${key}`, deletedAt });
      expect(await destino(`gestpro-storage:${key}`)).toBe('NAO_APAGADO');
      expect(armazem.tem(key)).toBe(true);
    });

    it('CV que outro candidato também referencia → fica; sai com o último candidato', async () => {
      const key = armazem.guardar(`tenant/${A}/candidato/outro/${uuid()}-cv.pdf`);
      const dono = await candidato(await pessoa(), `gestpro-storage:${key}`);
      expect(await destino(`gestpro-storage:${key}`)).toBe('NAO_APAGADO');
      expect(armazem.tem(key)).toBe(true);
      expect((await lerCandidato(dono)).cvUrl).toBe(`gestpro-storage:${key}`);

      expect((await ok('anonimizarCandidatoAction', { candidatoId: dono })).cv).toBe('APAGADO');
      expect(armazem.tem(key)).toBe(false);
    });

    it('a mesma referência noutra empresa, ou num documento já removido, não impede o apagamento', async () => {
      const key = armazem.guardar(`tenant/${A}/colaborador/cnovo/${uuid()}-cv.pdf`);
      const ref = `gestpro-storage:${key}`;
      const emB = await criarColaborador(db, B, { fotoUrl: ref });
      const emA = await criarColaborador(db, A);
      const doc = { tipo: 'CURRICULUM', nome: 'cv.pdf', url: ref, storageKey: key };
      await db.documentoColaborador.create({ data: { ...doc, tenantId: B, colaboradorId: emB } });
      await db.documentoColaborador.create({ data: { ...doc, tenantId: A, colaboradorId: emA, deletedAt: new Date() } });
      const { nome, email, telefone } = await pessoa();
      await db.candidato.create({ data: { tenantId: B, nome, email, telefone, cvUrl: ref } });
      expect(await destino(ref)).toBe('APAGADO');
      expect(armazem.tem(key)).toBe(false);
    });

    it('armazenamento em baixo: nada é eliminado, o log não leva a chave, e repetir resulta', async () => {
      const p = await pessoa();
      const key = armazem.guardar(`tenant/${A}/candidato/x/${uuid()}-cv-${p.nuit}.pdf`);
      const id = await candidato(p, `gestpro-storage:${key}`);
      const c = await candidatura(id, p);
      await ok('registarEntrevistaAction', entrevista(c, p));
      const antes = await ondeAparecem(sentinelas(p));
      armazem.falha = new Error(`timeout em ${key}`);

      const escrito: string[] = [];
      const espias = [process.stderr, process.stdout].map((s) =>
        vi.spyOn(s, 'write').mockImplementation((x: any) => (escrito.push(String(x)), true)),
      );
      const r = await anonimizar(id);
      espias.forEach((e) => e.mockRestore());

      expect(r.error?.code).toBe('ARMAZENAMENTO_INDISPONIVEL');
      expect(escrito.join('')).toContain('ARMAZENAMENTO_INDISPONIVEL');
      expect(escrito.join('')).not.toContain(p.nuit);
      expect(armazem.tem(key)).toBe(true);
      expect(await ondeAparecem(sentinelas(p))).toEqual(antes);
      expect(await etapa(c)).toBe('RECEBIDA');
      expect((await lerCandidato(id)).anonimizadoEm).toBeNull();
      expect(await trilho(id)).toHaveLength(0);

      armazem.falha = null;
      expect(await anonimizar(id)).toMatchObject({ ok: true, data: { cv: 'APAGADO' } });
      expect(armazem.tem(key)).toBe(false);
    });

    it('CV trocado entre o armazenamento e a base → CANDIDATO_ALTERADO, nada eliminado; repetir apaga o novo', async () => {
      const p = await pessoa();
      const velho = armazem.guardar(`tenant/${A}/candidato/x/${uuid()}-v1.pdf`);
      const novo = armazem.guardar(`tenant/${A}/candidato/x/${uuid()}-v2.pdf`);
      const id = await candidato(p, `gestpro-storage:${velho}`);
      armazem.depoisDeApagar = async () => {
        armazem.depoisDeApagar = null;
        await ok('actualizarCandidatoAction', { id, data: { cvUrl: `gestpro-storage:${novo}` } });
      };

      expect((await anonimizar(id)).error?.code).toBe('CANDIDATO_ALTERADO');
      expect(await lerCandidato(id)).toMatchObject({ nome: p.nome, cvUrl: `gestpro-storage:${novo}`, anonimizadoEm: null });
      expect(armazem.keys()).toEqual([novo]);

      await ok('anonimizarCandidatoAction', { candidatoId: id });
      expect(armazem.keys()).toEqual([]);
    });
  });

  describe('quem pode', () => {
    it.each([
      ['sem a permissão (a de editar não chega)', { permissions: ['rh:recrutamento:read', 'rh:recrutamento:candidatos:update'] }, 'SEM_PERMISSAO'],
      ['GESTOR de origem', { permissions: SYSTEM_ROLES.find((r) => r.nome === 'GESTOR')!.permissionCodes }, 'SEM_PERMISSAO'],
      ['conta em Leitura', { acesso: 'leitura' }, 'ACESSO_LEITURA'],
      ['conta fechada por pagar', { acesso: 'pagamento' }, 'ACESSO_LEITURA'],
      ['outro tenant', { tenantId: B }, 'NAO_ENCONTRADO'],
    ])('%s → recusa; dados e CV ficam', async (_caso, over, esperado) => {
      const p = await pessoa();
      const key = armazem.guardar(`tenant/${A}/candidato/x/${randomInt(1e9)}.pdf`);
      const id = await candidato(p, `gestpro-storage:${key}`);
      const antes = await lerCandidato(id);
      sessao(over);
      expect((await anonimizar(id)).error?.code).toBe(esperado);
      expect(await lerCandidato(id)).toEqual(antes);
      expect(armazem.tem(key)).toBe(true);
    });

    it('a migração dá a permissão ao ADMIN de sistema dos tenants existentes, e a mais ninguém; é idempotente', async () => {
      const sql = readFileSync(path.resolve('prisma/migrations/20261209160100_candidato_anonimizacao/migration.sql'), 'utf8')
        .replace(/--.*$/gm, '');
      const inserts = sql.split(';').map((s) => s.trim()).filter((s) => s.startsWith('INSERT'));
      expect(inserts).toHaveLength(2);

      class Desfazer extends Error {}
      await expect(
        db.$transaction(async (tx: any) => {
          await seedRbac(tx, A);
          // Em B, «ADMIN» é um papel do cliente; em A há um papel do cliente com permissões de recrutamento.
          await tx.role.create({ data: { tenantId: B, nome: 'ADMIN', descricao: 'do cliente', isSystem: false } });
          await tx.role.create({ data: { tenantId: A, nome: 'Recrutador', descricao: 'do cliente', isSystem: false } });
          // O estado anterior à migração: a permissão não existe.
          await tx.rolePermission.deleteMany({ where: { permission: { code: PERMISSAO } } });
          await tx.permission.deleteMany({ where: { code: PERMISSAO } });

          for (let i = 0; i < 2; i++) {
            for (const instrucao of inserts) await tx.$executeRawUnsafe(instrucao);
            const com = await tx.rolePermission.findMany({
              where: { permission: { code: PERMISSAO }, role: { tenantId: { in: [A, B] } } },
              select: { role: { select: { tenantId: true, nome: true } } },
            });
            expect(com.map((x: any) => x.role)).toEqual([{ tenantId: A, nome: 'ADMIN' }]);
          }
          throw new Desfazer();
        }, { timeout: 60_000 }),
      ).rejects.toBeInstanceOf(Desfazer);
    });
  });

  describe('depois de eliminado, nada volta a pôr lá dados', () => {
    it('editar, candidatar, entrevistar, mover no quadro, admitir e repetir → CANDIDATO_ANONIMIZADO', async () => {
      const p = await pessoa();
      const id = await candidato(p);
      const c = await candidatura(id, p);
      const contratada = await candidatura(id, p);
      await levarAProposta(contratada, p);
      await ok('moverEtapaAction', mover(contratada, 'CONTRATADO', p)); // sem colaborador: admissível (#157)
      await ok('anonimizarCandidatoAction', { candidatoId: id });
      const linha = await lerCandidato(id);

      const q = await pessoa();
      const recusas: [string, unknown][] = [
        ['actualizarCandidatoAction', { id, data: { nome: q.nome, observacoes: q.observacoes } }],
        ['candidatarAction', { candidatoId: id, vagaId: await novaVaga(), fonte: q.fonte }],
        ['registarEntrevistaAction', entrevista(c, q)],
        ['moverPosicaoKanbanAction', { candidaturaId: c, posicao: '0.7' }],
        ['admitirAction', admissao(contratada, q)],
        ['anonimizarCandidatoAction', { candidatoId: id }],
      ];
      for (const [nome, input] of recusas) {
        expect((await acc[nome]!(input)).error?.code, nome).toBe('CANDIDATO_ANONIMIZADO');
      }
      // Em DESISTIU já não há transição possível: a recusa vem da máquina de estados.
      expect((await acc.moverEtapaAction!(mover(c, 'TRIAGEM', q))).ok).toBe(false);

      expect(await ondeAparecem(sentinelas(q))).toEqual({});
      expect(await lerCandidato(id)).toEqual(linha);
      expect(await trilho(id)).toHaveLength(1);
    });
  });

  describe('corridas com a eliminação (deterministas)', () => {
    const valor = (r: PromiseSettledResult<Resultado>) => (r.status === 'fulfilled' ? r.value : { ok: false, error: r.reason });

    async function emCurso() {
      const p = await pessoa();
      const id = await candidato(p);
      return { p, id, c: await candidatura(id, p) };
    }

    it.each<[string, (c: string, p: Pessoa) => [string, unknown]]>([
      ['entrevista', (c, p) => ['registarEntrevistaAction', entrevista(c, p)]],
      ['mudança de etapa', (c, p) => ['moverEtapaAction', mover(c, 'REJEITADO', p)]],
      ['quadro', (c) => ['moverPosicaoKanbanAction', { candidaturaId: c, posicao: '0.9', novaEtapa: 'TRIAGEM' }]],
    ])('eliminação primeiro, %s a seguir → a segunda é recusada e nada sobra', async (_caso, montar) => {
      const { p, id, c } = await emCurso();
      const [nome, input] = montar(c, p);
      const { resultados, bloqueados } = await comLinhaSeguraEmFila(arbitro, 'Candidato', id, [
        () => anonimizar(id),
        () => acc[nome]!(input),
      ]);
      expect(bloqueados, 'a escrita não esperou pela tranca do candidato').toBe(2);
      expect(valor(resultados[0]!).ok).toBe(true);
      expect(valor(resultados[1]!).error?.code).toBe('CANDIDATO_ANONIMIZADO');
      expect(await ondeAparecem(sentinelas(p))).toEqual({});
      expect(await etapa(c)).toBe('DESISTIU');
    });

    it('mudança de etapa primeiro → conta, e as notas dela saem com o resto', async () => {
      const { p, id, c } = await emCurso();
      const { resultados, bloqueados } = await comLinhaSeguraEmFila(arbitro, 'Candidato', id, [
        () => acc.moverEtapaAction!(mover(c, 'TRIAGEM', p)),
        () => anonimizar(id),
      ]);
      expect(bloqueados).toBe(2);
      expect(resultados.map((r) => valor(r).ok)).toEqual([true, true]);
      expect(await ondeAparecem(sentinelas(p))).toEqual({});
      const ultimo = await db.historicoCandidatura.findFirst({ where: { candidaturaId: c, etapaNova: 'DESISTIU' } });
      expect(ultimo.etapaAnterior, 'a eliminação leu a etapa antes da tranca').toBe('TRIAGEM');
    });

    it('entrevista por confirmar quando a eliminação arranca → a eliminação espera e apaga-a', async () => {
      const { p, id, c } = await emCurso();
      // A linha da candidatura segura trava a entrevista já DEPOIS de ela ter o candidato (FK).
      const { resultados, bloqueados } = await comLinhaSeguraEmFila(arbitro, 'Candidatura', c, [
        () => acc.registarEntrevistaAction!(entrevista(c, p)),
        () => anonimizar(id),
      ]);
      expect(bloqueados).toBe(2);
      expect(resultados.map((r) => valor(r).ok)).toEqual([true, true]);
      expect(await db.entrevista.count({ where: { candidaturaId: c } })).toBe(0);
      expect((await trilho(id))[0].data.after.entrevistasApagadas).toBe(1);
      expect(await ondeAparecem(sentinelas(p))).toEqual({});
    });

    it('admitir a seguir à eliminação em corrida → nenhum colaborador nasce', async () => {
      const { p, id, c } = await emCurso();
      await levarAProposta(c, p);
      const { resultados } = await comLinhaSeguraEmFila(arbitro, 'Candidato', id, [
        () => anonimizar(id),
        () => acc.admitirAction!(admissao(c, p)),
      ]);
      expect(valor(resultados[1]!).error?.code).toBe('CANDIDATO_ANONIMIZADO');
      expect(await db.colaborador.count({ where: { tenantId: A, nuit: p.nuit } })).toBe(0);
    });

    it('duplo clique → uma eliminação, um registo no trilho, a outra CANDIDATO_ANONIMIZADO', async () => {
      const { id } = await emCurso();
      const { resultados, bloqueados } = await comLinhaSegura(arbitro, 'Candidato', id, 2, () => [anonimizar(id), anonimizar(id)]);
      expect(bloqueados).toBe(2);
      expect(resultados.map((r) => valor(r).error?.code ?? 'ok').sort()).toEqual(['CANDIDATO_ANONIMIZADO', 'ok']);
      expect(await trilho(id)).toHaveLength(1);
    });
  });
});
