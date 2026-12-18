/**
 * Teste de integração — `ajustarLinhaManual` concorrente com `marcarProcessada` (#590)
 *
 * `marcarProcessada` tranca a `FolhaPagamento` (`FOR UPDATE`, #555) e só depois escreve os
 * `Payroll` (`updateMany`): ordem Folha → Payroll. O ajuste manual (via `recalcularPayrollNoTx`)
 * escrevia o `Payroll` e só depois a folha (`actualizarTotaisFolha`): ordem Payroll → Folha.
 * Entrelaçados, deadlock — o Postgres aborta um deles (P2034, «Erro interno» para o utilizador).
 *
 * Contrato: nenhum dos dois falha por deadlock. Ou o ajuste entra antes do processamento e o
 * lançamento da massa salarial reflecte-o, ou é recusado (`PAYROLL_IMUTAVEL`) com o estado lido
 * depois da tranca, e o processamento sai com os totais anteriores ao ajuste.
 *
 * Determinista (molde `caixa-fecho-tranca-558.test.ts` / `helpers/corrida.ts`): o árbitro segura a
 * folha e os pedidos entram na fila por ordem fixa.
 *   (a) «Processar» primeiro, «Ajustar» depois: sem a tranca do ajuste, ele escreve o `Payroll` e
 *       bloqueia na folha; libertado o árbitro, o processar tranca a folha e bloqueia no `Payroll`
 *       do ajuste → deadlock em todas as corridas.
 *   (b) «Ajustar» primeiro, «Processar» depois: o ajuste entra e o lançamento reflecte-o.
 *
 * Requer: Docker em execução + @testcontainers/postgresql
 * Degrada graciosamente: SKIP_INTEGRATION=true ou sem INTEGRATION_DB_URL → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { comLinhaSeguraEmFila, criarArbitro } from './helpers/corrida';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

vi.mock('@/lib/auth', () => ({
  auth: vi.fn(async () => ({ user: { emailVerificado: true } })),
}));

const RONDAS = 2;
const ANO_REF = 2025;
const BONUS = 1000;

describe.skipIf(skip)('Payroll — ajuste manual contra processamento da folha (#590)', () => {
  let db: any;
  let arbitro: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let svc: any;

  const sufixo = Date.now();
  const TENANT = `tenant-pay-aj-${sufixo}`;
  const USER = `user-pay-aj-${sufixo}`;
  const ctx = { tenantId: TENANT, userId: USER };
  const run = <T>(fn: () => Promise<T>) => runCtx(ctx, fn);

  let folhas = 0;

  /** Folha PENDENTE nova (um mês por chamada) e o id do único payroll dela. */
  async function folhaPendente(): Promise<{ folhaId: string; payrollId: string }> {
    const n = folhas++;
    const r: any = await run(() => svc.processarFolhaMes({ mes: (n % 12) + 1, ano: ANO_REF + Math.floor(n / 12) }, ctx));
    const p = await db.payroll.findFirst({ where: { folhaId: r.folhaId } });
    return { folhaId: r.folhaId, payrollId: p.id };
  }

  const processar = (folhaId: string) => run(() => svc.marcarProcessada(folhaId, ctx));
  const ajustar = (payrollId: string) =>
    run(() =>
      svc.ajustarLinhaManual(
        { payrollId, tipo: 'PROVENTO', natureza: 'BONUS', descricao: 'Bónus #590', valor: BONUS },
        ctx,
      ),
    );

  const motivo = (r: PromiseSettledResult<unknown>) =>
    r.status === 'rejected' ? `${(r.reason as any)?.code ?? ''} ${(r.reason as any)?.message ?? ''}` : 'ok';

  /** Débito de remunerações (totalBruto) do lançamento da massa salarial. */
  async function brutoLancado(lancamentoId: string): Promise<string> {
    const ps = await db.partidaLancamento.findMany({
      where: { lancamentoId, tipo: 'DEBITO' },
      orderBy: { valor: 'desc' },
    });
    return Number(ps[0].valor).toFixed(2);
  }

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ PayrollService: svc } = await import('@/server/services/pessoas-projetos/payroll.service'));
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
    arbitro = criarArbitro();

    await db.tenant.create({
      data: { id: TENANT, nome: 'Tenant Ajuste Concorrente', slug: `pay-aj-${sufixo}`, nuit: await nuitUnico(db) },
    });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `${USER}@test.mz`, nome: 'RH', keycloakSub: `kc-${USER}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    await db.tabelaINSS.create({
      data: { tenantId: TENANT, vigenciaInicio: new Date(Date.UTC(2018, 0, 1)), taxaTrabalhador: '0.03', taxaEntidade: '0.04', tetoIncidencia: null },
    });
    await db.escalaoIRPS.create({
      data: {
        tenantId: TENANT, vigenciaInicio: new Date(Date.UTC(2020, 0, 1)), ordem: 1,
        limiteInferior: '0', limiteSuperior: null, taxa: '0.10', parcelaAbater: '0', numeroDependentes: 0,
      },
    });
    await db.colaborador.create({
      data: {
        tenantId: TENANT, codigo: 'AJ1', nome: 'Colaborador AJ1',
        dataNascimento: new Date(Date.UTC(1990, 0, 1)), genero: 'MASCULINO', estadoCivil: 'SOLTEIRO',
        nacionalidade: 'Moçambicana', naturalidadeProvincia: 'Maputo', naturalidadeDistrito: 'KaMpfumo',
        bi: `BIAJ1${sufixo}`, nuit: `AJ1-${sufixo}`, email: `aj1-${sufixo}@test.mz`, telefone: '840000000',
        enderecoRua: 'Av. 24 de Julho', enderecoNumero: '1', enderecoBairro: 'Polana',
        enderecoCidade: 'Maputo', enderecoProvincia: 'Maputo',
        emergenciaNome: 'Contacto', emergenciaParentesco: 'Irmão', emergenciaTelefone: '840000001',
        dataAdmissao: new Date(Date.UTC(2020, 0, 1)), status: 'ACTIVO', tipoContrato: 'EFECTIVO',
        regimeTrabalho: 'TEMPO_INTEGRAL', salarioBase: '10000', nivelAcesso: 'USUARIO',
      },
    });
    // Aquecimento: o primeiro lançamento cria o exercício e o período (fora da corrida).
    const { folhaId } = await folhaPendente();
    await processar(folhaId);
  }, 180_000);

  afterAll(async () => {
    if (arbitro) await arbitro.$disconnect();
  });

  it('(a) processar entra primeiro → o ajuste é recusado com PAYROLL_IMUTAVEL, sem deadlock', async () => {
    for (let ronda = 1; ronda <= RONDAS; ronda++) {
      const { folhaId, payrollId } = await folhaPendente();
      const { resultados: [rProc, rAj], bloqueados } = await comLinhaSeguraEmFila<unknown>(
        arbitro, 'FolhaPagamento', folhaId, [() => processar(folhaId), () => ajustar(payrollId)],
      );

      expect(rProc.status, `ronda ${ronda}: processar — ${motivo(rProc)}`).toBe('fulfilled');
      expect(rAj.status, `ronda ${ronda}: ajustar`).toBe('rejected');
      expect((rAj as PromiseRejectedResult).reason?.code, `ronda ${ronda}: ${motivo(rAj)}`).toBe('PAYROLL_IMUTAVEL');

      const f = await db.folhaPagamento.findFirst({ where: { id: folhaId } });
      const p = await db.payroll.findFirst({ where: { id: payrollId } });
      expect(f.status).toBe('PROCESSADO');
      expect(Number(p.salarioBruto).toFixed(2), `ronda ${ronda}: o bónus recusado não entrou`).toBe('10000.00');
      expect(await db.linhaPayroll.count({ where: { payrollId, manual: true } })).toBe(0);
      expect(await brutoLancado(f.lancamentoId)).toBe('10000.00');
      expect(bloqueados, `ronda ${ronda}: pedidos bloqueados pelo árbitro`).toBeGreaterThanOrEqual(2);
    }
  }, 120_000);

  it('(b) ajustar entra primeiro → o lançamento da massa salarial reflecte o ajuste', async () => {
    for (let ronda = 1; ronda <= RONDAS; ronda++) {
      const { folhaId, payrollId } = await folhaPendente();
      const { resultados: [rAj, rProc], bloqueados } = await comLinhaSeguraEmFila<unknown>(
        arbitro, 'FolhaPagamento', folhaId, [() => ajustar(payrollId), () => processar(folhaId)],
      );

      expect(rAj.status, `ronda ${ronda}: ajustar — ${motivo(rAj)}`).toBe('fulfilled');
      expect(rProc.status, `ronda ${ronda}: processar — ${motivo(rProc)}`).toBe('fulfilled');

      const f = await db.folhaPagamento.findFirst({ where: { id: folhaId } });
      const p = await db.payroll.findFirst({ where: { id: payrollId } });
      expect(f.status).toBe('PROCESSADO');
      expect(p.status).toBe('PROCESSADO');
      expect(Number(p.salarioBruto).toFixed(2)).toBe('11000.00');
      expect(Number(f.totalBruto).toFixed(2)).toBe('11000.00');
      expect(await brutoLancado(f.lancamentoId), `ronda ${ronda}: lançamento com o bónus`).toBe('11000.00');
      expect(bloqueados, `ronda ${ronda}: pedidos bloqueados pelo árbitro`).toBeGreaterThanOrEqual(2);
    }
  }, 120_000);
});
