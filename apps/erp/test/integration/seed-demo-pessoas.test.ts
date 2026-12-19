// ---------------------------------------------------------------------------
// Seed de demonstração de Pessoas e Projectos (`prisma/seed/demo-pessoas-projetos.ts`).
//
// Corre sobre o tenant `demo` semeado pelo `prisma/seed/index.ts` REAL na base própria das
// goldens (`gespro_golden`, relógio ancorado em 2026-09-23 — `garantirSeedDemoAncorado`) e prova:
//   1. as tabelas de RH e projectos deixam de estar vazias e a equipa tem 14 pessoas, com
//      dependentes de 0 a 4 (coluna da tabela IRPS 2026);
//   2. a folha demo do mês anterior continua PENDENTE, sem payroll processado, e cobre todos os
//      ACTIVO — e nada do que o seed semeia no mês da folha a mudaria num «Recalcular»;
//   3. a inspecção mais recente de cada viatura está toda OK (a alocação recusa as outras);
//   4. correr o seed outra vez não acrescenta nada (com o mesmo relógio).
// ---------------------------------------------------------------------------
import { semBaseEfemera } from './financas-golden/helpers/base-efemera';
import { ANCORA_SEED, garantirSeedDemoAncorado } from './financas-golden/helpers/seed-demo-ancorado';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prismaBase } from '@/server/db/client';
import { seedDemoChecklistsViaturas, seedDemoPessoasProjetos } from '../../prisma/seed/demo-pessoas-projetos';

/** Tabelas que o seed tem de preencher (o `AnexoTarefa` fica vazio de propósito — ver o seed). */
async function contagens(tenantId: string): Promise<Record<string, number>> {
  const w = { where: { tenantId } };
  const [
    colaborador, ausencia, solicitacaoFerias, formacao, participanteFormacao, avaliacao, criterioAvaliacao,
    registoAssiduidade, experienciaProfissional, documentoColaborador, timesheet, comentarioTarefa,
    comunicacaoProjeto, configuracaoProjeto, orcamentoProjeto, itemOrcamento, categoriaOrcamento, riscoProjeto,
    checklist, itemChecklist, projeto, tarefaProjeto, ferias, departamento, cargo,
  ] = await Promise.all([
    prismaBase.colaborador.count(w), prismaBase.ausencia.count(w), prismaBase.solicitacaoFerias.count(w),
    prismaBase.formacao.count(w), prismaBase.participanteFormacao.count(w), prismaBase.avaliacao.count(w),
    prismaBase.criterioAvaliacao.count(w), prismaBase.registoAssiduidade.count(w),
    prismaBase.experienciaProfissional.count(w), prismaBase.documentoColaborador.count(w), prismaBase.timesheet.count(w),
    prismaBase.comentarioTarefa.count(w), prismaBase.comunicacaoProjeto.count(w), prismaBase.configuracaoProjeto.count(w),
    prismaBase.orcamentoProjeto.count(w), prismaBase.itemOrcamento.count(w), prismaBase.categoriaOrcamento.count(w),
    prismaBase.riscoProjeto.count(w), prismaBase.checklist.count(w), prismaBase.itemChecklist.count(w),
    prismaBase.projeto.count(w), prismaBase.tarefaProjeto.count(w), prismaBase.ferias.count(w),
    prismaBase.departamento.count(w), prismaBase.cargo.count(w),
  ]);
  return {
    colaborador, ausencia, solicitacaoFerias, formacao, participanteFormacao, avaliacao, criterioAvaliacao,
    registoAssiduidade, experienciaProfissional, documentoColaborador, timesheet, comentarioTarefa,
    comunicacaoProjeto, configuracaoProjeto, orcamentoProjeto, itemOrcamento, categoriaOrcamento, riscoProjeto,
    checklist, itemChecklist, projeto, tarefaProjeto, ferias, departamento, cargo,
  };
}

describe.skipIf(semBaseEfemera)('seed demo — Pessoas (RH) e Projectos', () => {
  let tenantId: string;
  let antes: Record<string, number>;

  beforeAll(async () => {
    await garantirSeedDemoAncorado();
    const tenant = await prismaBase.tenant.findFirst({ where: { slug: 'demo' }, select: { id: true } });
    if (!tenant) throw new Error('tenant demo em falta depois do seed');
    tenantId = tenant.id;
    antes = await contagens(tenantId);
  }, 900_000);

  afterAll(async () => {
    vi.useRealTimers();
    await prismaBase.$disconnect();
  });

  it('nenhuma das tabelas de RH e projectos fica vazia', () => {
    const vazias = Object.entries(antes).filter(([, n]) => n === 0).map(([t]) => t);
    expect(vazias).toEqual([]);
  });

  it('equipa de 14, com dependentes de 0 a 4 e um director que é o avaliador (gestor@demo.mz)', async () => {
    const cols = await prismaBase.colaborador.findMany({
      where: { tenantId, deletedAt: null },
      select: { codigo: true, numeroDependentes: true, email: true, departamentoId: true },
    });
    expect(cols.length).toBe(14);
    expect(new Set(cols.map((c) => c.numeroDependentes))).toEqual(new Set([0, 1, 2, 3, 4]));
    expect(new Set(cols.map((c) => c.departamentoId)).size).toBeGreaterThanOrEqual(5);
    const avaliadores = await prismaBase.avaliacao.findMany({ where: { tenantId }, select: { avaliador: { select: { email: true } } } });
    expect(new Set(avaliadores.map((a) => a.avaliador.email))).toEqual(new Set(['gestor@demo.mz']));
  });

  it('a folha demo do mês anterior fica PENDENTE e cobre todos os ACTIVO; nada no mês dela muda o «Recalcular»', async () => {
    expect(await prismaBase.payroll.count({ where: { tenantId, status: { not: 'PENDENTE' } } })).toBe(0);
    const folhas = await prismaBase.folhaPagamento.findMany({ where: { tenantId }, select: { id: true, mesReferencia: true, anoReferencia: true, status: true } });
    expect(folhas).toHaveLength(1);
    const folha = folhas[0];
    expect(folha.status).toBe('PENDENTE');
    const activos = await prismaBase.colaborador.count({ where: { tenantId, status: 'ACTIVO', deletedAt: null } });
    expect(activos).toBe(13);
    expect(await prismaBase.payroll.count({ where: { tenantId, folhaId: folha.id } })).toBe(activos);

    // Janela larga (±1 dia) à volta do mês da folha: o que o snapshot do payroll lê.
    const inicio = new Date(Date.UTC(folha.anoReferencia, folha.mesReferencia - 1, 1) - 86_400_000);
    const fim = new Date(Date.UTC(folha.anoReferencia, folha.mesReferencia, 1) + 86_400_000);
    const faltasQueDescontam = await prismaBase.ausencia.count({
      where: {
        tenantId, status: 'APROVADA', dataInicio: { gte: inicio, lt: fim },
        OR: [{ tipo: 'FALTA', justificada: false }, { tipo: 'LICENCA_SEM_VENCIMENTO' }],
      },
    });
    expect(faltasQueDescontam).toBe(0);
    const extras = await prismaBase.registoAssiduidade.count({ where: { tenantId, data: { gte: inicio, lt: fim }, horasExtras: { gt: 0 } } });
    expect(extras).toBe(0);
  });

  it('a inspecção mais recente de cada viatura está toda OK', async () => {
    const viaturas = await prismaBase.viatura.findMany({ where: { tenantId }, select: { id: true } });
    expect(viaturas.length).toBeGreaterThan(0);
    for (const v of viaturas) {
      const ultima = await prismaBase.checklist.findFirst({
        where: { tenantId, viaturaId: v.id },
        orderBy: { dataInspeccao: 'desc' },
        select: { itens: { select: { estado: true } } },
      });
      expect(ultima?.itens.every((i) => i.estado === 'OK')).toBe(true);
    }
  });

  it('correr o seed outra vez (mesmo relógio) não acrescenta nada', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(ANCORA_SEED) });
    await seedDemoPessoasProjetos(prismaBase, tenantId);
    await seedDemoChecklistsViaturas(prismaBase, tenantId);
    vi.useRealTimers();
    expect(await contagens(tenantId)).toEqual(antes);
  }, 120_000);
});
