import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma, prismaBase } from '@/server/db/client';
import { registarAuditoriaEmTx } from '@/server/db/auditoria-em-tx';
import { trancarModulosPartilhado } from '@/server/modulos/trancar-partilhado';
import { totaisSessaoCaixa, type TotaisSessaoCaixa } from '@/lib/caixa-movimentos';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import { paginate } from '@/server/db/paginate';
import type {
  AbrirSessaoCaixaInput,
  FecharSessaoCaixaInput,
  SangriaInput,
  ReforcoInput,
  FiltroSessaoCaixaInput,
  FiltroMovimentoCaixaInput,
} from '@/lib/validations/caixa';
import {
  TRANSICOES_SESSAO_CAIXA,
  type StatusSessaoCaixa,
  type SessaoCaixa,
  type MovimentoCaixa,
  type SessaoCaixaComMovimentos,
  type ResumoSessaoCaixa,
  type PaginacaoCaixa,
  type RegistarMovimentoCaixaInput,
  type Ctx,
} from './caixa.interface';
import { proximoNumeroSerie } from './faturacao.service';
import { fecharSessoesPOSDoCaixaEmTx } from '@/server/services/comercial/sessao-pos-caixa';

// ---------------------------------------------------------------------------
// Helpers internos
// ---------------------------------------------------------------------------

function assertSessaoAberta(sessao: { status: string }, operacao: string): void {
  if (sessao.status !== 'ABERTA') {
    throw new BusinessRuleError(
      'SESSAO_CAIXA_FECHADA',
      `Operação "${operacao}" requer sessão de caixa ABERTA (actual: ${sessao.status})`,
    );
  }
}

function transitarEstado(atual: StatusSessaoCaixa, alvo: StatusSessaoCaixa): void {
  const permitidas = TRANSICOES_SESSAO_CAIXA[atual];
  if (!permitidas.includes(alvo)) {
    throw new BusinessRuleError(
      'TRANSICAO_INVALIDA',
      `Transição inválida: ${atual} → ${alvo}. Permitidas: ${permitidas.join(', ') || 'nenhuma'}`,
    );
  }
}

/**
 * #558: tranca a linha da sessão de caixa e devolve o estado lido sob a tranca.
 * `UPDATE` para quem muda o estado (fecho, cancelamento); `SHARE` para quem só precisa que continue
 * ABERTA (movimentos) — partilhadas entre si, exclusivas com o fecho.
 * Ordem de trancas: SessaoPOS antes de SessaoCaixa. A venda POS insere a Venda (FK → SessaoPOS, KEY
 * SHARE) antes de registar o movimento; o fecho tranca as SessaoPOS antes da SessaoCaixa — a mesma
 * ordem, logo sem ciclo.
 */
async function trancarSessaoCaixa(
  tx: Prisma.TransactionClient,
  id: string,
  ctx: Ctx,
  modo: 'UPDATE' | 'SHARE',
): Promise<void> {
  // Só tranca: quem chama relê pelo Prisma a seguir (READ COMMITTED — a leitura seguinte já vê o
  // que o detentor anterior da tranca confirmou).
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM "SessaoCaixa" WHERE id = ${id} AND "tenantId" = ${ctx.tenantId} FOR ${Prisma.raw(modo)}`,
  );
}

/** Estado actual da sessão, lido depois da tranca. */
async function estadoSessaoCaixa(tx: Prisma.TransactionClient, id: string, ctx: Ctx): Promise<StatusSessaoCaixa> {
  const s = await tx.sessaoCaixa.findFirst({ where: { id, tenantId: ctx.tenantId }, select: { status: true } });
  return s!.status as StatusSessaoCaixa;
}

/** #267: só quem abriu o caixa o fecha ou cancela (fecho forçado por supervisor fica fora). */
function assertResponsavel(sessao: { responsavelId: string }, ctx: Ctx): void {
  if (sessao.responsavelId !== ctx.userId) {
    throw new BusinessRuleError(
      'SESSAO_CAIXA_DE_OUTRO_UTILIZADOR',
      'Esta sessão de caixa pertence a outro utilizador',
    );
  }
}

// proximoNumeroSerieLocal removida (ADR-0033 §4): usa agora proximoNumeroSerie de faturacao.service.

// ---------------------------------------------------------------------------
// Abertura de sessão
// ---------------------------------------------------------------------------

export async function abrirSessao(
  input: AbrirSessaoCaixaInput,
  ctx: Ctx,
): Promise<SessaoCaixa> {
  return prismaBase.$transaction(async (tx) => {
    // ADR-0051 §5: tranca partilhada — compatível com outras escritas, incompatível com
    // o lock exclusivo de desligarModulo; fecha a janela da pré-condição (nó 1.4).
    await trancarModulosPartilhado(tx, ctx.tenantId);

    const terminalId = input.terminalId;
    if (terminalId) {
      // #267: um caixa ABERTO por terminal. A tranca na linha do terminal serializa aberturas
      // concorrentes: a segunda espera e, ao reler, vê o caixa da primeira.
      const [terminal] = await tx.$queryRaw<{ id: string; ativo: boolean }[]>`
        SELECT id, ativo FROM "TerminalPOS"
        WHERE id = ${terminalId} AND "tenantId" = ${ctx.tenantId}
        FOR UPDATE`;
      if (!terminal) throw new NotFoundError('Terminal POS não encontrado');
      if (!terminal.ativo) {
        throw new BusinessRuleError('TERMINAL_INATIVO', 'O terminal POS está inactivo');
      }
      const doTerminal = await tx.sessaoCaixa.findFirst({
        where: { tenantId: ctx.tenantId, terminalId, status: 'ABERTA' },
      });
      if (doTerminal) {
        throw new BusinessRuleError(
          'TERMINAL_COM_SESSAO_ABERTA',
          `O terminal já tem uma sessão de caixa aberta (${doTerminal.numero})`,
        );
      }
    } else {
      // Sem terminal: comportamento antigo — recusa se o responsável já tem um caixa ABERTO.
      const existente = await tx.sessaoCaixa.findFirst({
        where: { tenantId: ctx.tenantId, responsavelId: ctx.userId, status: 'ABERTA' },
      });
      if (existente) {
        throw new BusinessRuleError(
          'SESSAO_JA_ABERTA',
          `Já existe uma sessão de caixa aberta (${existente.numero})`,
        );
      }
    }

    // W7 + ADR-0033 §4: numeração atómica via SerieDocumento SESSAO_CAIXA, filtrada pelo ano de abertura
    const numero = await proximoNumeroSerie(tx, 'SESSAO_CAIXA', ctx, new Date());

    const sessao = await tx.sessaoCaixa.create({
      data: {
        tenantId: ctx.tenantId,
        responsavelId: ctx.userId,
        terminalId: terminalId ?? null,
        numero,
        fundoInicial: new Prisma.Decimal(String(input.fundoInicial)),
        status: 'ABERTA',
        observacoes: input.observacoes,
      },
    });

    // Registar movimento de abertura
    const movAbertura = await tx.movimentoCaixa.create({
      data: {
        tenantId: ctx.tenantId,
        sessaoCaixaId: sessao.id,
        tipo: 'ABERTURA',
        valor: new Prisma.Decimal(String(input.fundoInicial)),
        descricao: `Abertura de caixa — fundo inicial ${Number(input.fundoInicial).toFixed(2)} MZN`,
        responsavelId: ctx.userId,
      },
    });

    // ADR-0015 §1 (#708): a abertura fica no trilho, na mesma tx.
    await registarAuditoriaEmTx(
      tx,
      [
        { entidade: 'SessaoCaixa', entidadeId: sessao.id, accao: 'CREATE', operacao: 'ABRIR', depois: sessao },
        { entidade: 'MovimentoCaixa', entidadeId: movAbertura.id, accao: 'CREATE', operacao: 'ABRIR', depois: movAbertura },
      ],
      ctx,
    );

    return sessao as SessaoCaixa;
  });
}

// ---------------------------------------------------------------------------
// Fecho de sessão
// ---------------------------------------------------------------------------

export async function fecharSessao(
  input: FecharSessaoCaixaInput,
  ctx: Ctx,
): Promise<SessaoCaixa> {
  return prismaBase.$transaction(async (tx) => {
    const sessao = await tx.sessaoCaixa.findFirst({
      where: { id: input.sessaoCaixaId, tenantId: ctx.tenantId },
    });
    if (!sessao) throw new NotFoundError('Sessão de caixa não encontrada');
    assertResponsavel(sessao, ctx);

    transitarEstado(sessao.status as StatusSessaoCaixa, 'FECHADA');

    // #270: as sessões POS deste caixa fecham com ele (ou o fecho é recusado se houver vendas pendentes).
    await fecharSessoesPOSDoCaixaEmTx(tx, sessao.id, ctx);

    // #558: o estado que decide é o lido sob a tranca (duplo fecho → o segundo recusa); os movimentos
    // lidos a seguir são todos — quem regista espera pela tranca e depois vê a sessão FECHADA.
    await trancarSessaoCaixa(tx, sessao.id, ctx, 'UPDATE');
    transitarEstado(await estadoSessaoCaixa(tx, sessao.id, ctx), 'FECHADA');

    // Calcular totais por tipo de movimento
    const movimentos = await tx.movimentoCaixa.findMany({
      where: { sessaoCaixaId: sessao.id, tenantId: ctx.tenantId },
    });

    // #91: ABERTURA e FECHAMENTO fora — o fundo entra uma vez, por fundoInicial.
    const { totalEntradas, totalSaidas, saldoEsperado } = totaisSessaoCaixa(movimentos, sessao.fundoInicial);

    const fundoFinal = new Prisma.Decimal(String(input.fundoFinal));
    const diferenca = fundoFinal.minus(saldoEsperado);

    const sessaoFechada = await tx.sessaoCaixa.update({
      where: { id: sessao.id },
      data: {
        status: 'FECHADA',
        dataFechamento: new Date(),
        fundoFinal,
        totalEntradas,
        totalSaidas,
        diferenca,
        observacoes: input.observacoes ?? sessao.observacoes,
      },
    });

    // Registar movimento de fechamento
    const movFecho = await tx.movimentoCaixa.create({
      data: {
        tenantId: ctx.tenantId,
        sessaoCaixaId: sessao.id,
        tipo: 'FECHAMENTO',
        valor: fundoFinal,
        descricao: `Fecho de caixa — fundo final ${fundoFinal.toFixed(2)} MZN`,
        responsavelId: ctx.userId,
      },
    });

    await registarAuditoriaEmTx(
      tx,
      [
        { entidade: 'SessaoCaixa', entidadeId: sessao.id, accao: 'UPDATE', operacao: 'FECHAR', antes: sessao, depois: sessaoFechada },
        { entidade: 'MovimentoCaixa', entidadeId: movFecho.id, accao: 'CREATE', operacao: 'FECHAR', depois: movFecho },
      ],
      ctx,
    );

    return sessaoFechada as SessaoCaixa;
  });
}

// ---------------------------------------------------------------------------
// Cancelar sessão
// ---------------------------------------------------------------------------

export async function cancelarSessao(
  sessaoCaixaId: string,
  motivo: string,
  ctx: Ctx,
): Promise<SessaoCaixa> {
  return prismaBase.$transaction(async (tx) => {
    const sessao = await tx.sessaoCaixa.findFirst({
      where: { id: sessaoCaixaId, tenantId: ctx.tenantId },
    });
    if (!sessao) throw new NotFoundError('Sessão de caixa não encontrada');
    assertResponsavel(sessao, ctx);

    transitarEstado(sessao.status as StatusSessaoCaixa, 'CANCELADA');

    // #270: as sessões POS deste caixa fecham com ele (ou o cancelamento é recusado se houver vendas pendentes).
    await fecharSessoesPOSDoCaixaEmTx(tx, sessao.id, ctx);

    // #558: estado e movimentos lidos sob a tranca (mesma ordem do fecho: SessaoPOS → SessaoCaixa).
    await trancarSessaoCaixa(tx, sessao.id, ctx, 'UPDATE');
    transitarEstado(await estadoSessaoCaixa(tx, sessao.id, ctx), 'CANCELADA');

    // Verificar se há movimentos (além da abertura)
    const movimentos = await tx.movimentoCaixa.count({
      where: {
        sessaoCaixaId,
        tenantId: ctx.tenantId,
        tipo: { not: 'ABERTURA' },
      },
    });
    if (movimentos > 0) {
      throw new BusinessRuleError(
        'CAIXA_COM_PENDENCIAS',
        'Sessão não pode ser cancelada com movimentos registados. Use o fecho.',
      );
    }

    const cancelada = await tx.sessaoCaixa.update({
      where: { id: sessaoCaixaId },
      data: {
        status: 'CANCELADA',
        dataFechamento: new Date(),
        observacoes: motivo,
      },
    });
    await registarAuditoriaEmTx(
      tx,
      { entidade: 'SessaoCaixa', entidadeId: sessaoCaixaId, accao: 'UPDATE', operacao: 'CANCELAR', antes: sessao, depois: cancelada },
      ctx,
    );
    return cancelada as unknown as SessaoCaixa;
  });
}

// ---------------------------------------------------------------------------
// Consultas de sessão
// ---------------------------------------------------------------------------

export async function obterSessaoAtual(
  ctx: Ctx,
  opcoes?: { terminalId?: string },
): Promise<SessaoCaixa | null> {
  // #267: com terminal, o caixa ABERTO do utilizador nesse terminal; sem ele, o comportamento antigo.
  return prisma.sessaoCaixa.findFirst({
    where: {
      tenantId: ctx.tenantId,
      responsavelId: ctx.userId,
      status: 'ABERTA',
      ...(opcoes?.terminalId ? { terminalId: opcoes.terminalId } : {}),
    },
  }) as unknown as SessaoCaixa | null;
}

/**
 * #150: a sessão que o fecho de caixa mostra. `sessaoId` (do URL) vale só se for uma sessão
 * ABERTA do tenant; senão — ausente, inexistente, de outro tenant, FECHADA/CANCELADA — cai na
 * sessão ABERTA do utilizador. Fechar a de outro continua recusado em `fecharSessao` (#267).
 */
export async function obterSessaoParaFecho(
  sessaoId: string | undefined,
  ctx: Ctx,
): Promise<SessaoCaixa | null> {
  if (sessaoId) {
    const pedida = await prisma.sessaoCaixa.findFirst({
      where: { id: sessaoId, tenantId: ctx.tenantId, status: 'ABERTA' },
    });
    if (pedida) return pedida as unknown as SessaoCaixa;
  }
  return obterSessaoAtual(ctx);
}

export async function obterSessao(id: string, ctx: Ctx): Promise<SessaoCaixaComMovimentos | null> {
  const sessao = await prisma.sessaoCaixa.findFirst({
    where: { id, tenantId: ctx.tenantId },
    include: { movimentos: { orderBy: { dataMovimento: 'asc' } } },
  });
  return sessao as unknown as SessaoCaixaComMovimentos | null;
}

/**
 * Confirma que a sessão de caixa existe no tenant, está ABERTA e é do utilizador
 * (ADR-0041 §6 — abertura da sessão POS). Outro tenant ou inexistente → NotFoundError.
 */
export async function exigirSessaoCaixaAbertaDoUtilizador(sessaoCaixaId: string, ctx: Ctx): Promise<void> {
  const sessao = await prisma.sessaoCaixa.findFirst({
    where: { id: sessaoCaixaId, tenantId: ctx.tenantId },
    select: { status: true, responsavelId: true, numero: true },
  });
  if (!sessao) throw new NotFoundError(`Sessão de caixa ${sessaoCaixaId} não encontrada`);
  if (sessao.status !== 'ABERTA') {
    throw new BusinessRuleError(
      'SESSAO_CAIXA_FECHADA',
      `A sessão de caixa ${sessao.numero} já não está aberta. Abra o caixa para começar a vender.`,
    );
  }
  if (sessao.responsavelId !== ctx.userId) {
    throw new BusinessRuleError(
      'SESSAO_CAIXA_DE_OUTRO_UTILIZADOR',
      `A sessão de caixa ${sessao.numero} pertence a outro utilizador — quem vende presta contas do seu próprio caixa.`,
    );
  }
}

/**
 * #92: totais de sessões ABERTAS derivados dos movimentos (as colunas
 * `SessaoCaixa.totalEntradas/totalSaidas` são a fotografia do fecho e, numa
 * sessão aberta, ainda não foram escritas). Um único `groupBy` por sessão e tipo.
 */
export async function totaisDerivadosDeSessoes(
  sessoes: ReadonlyArray<{ id: string; fundoInicial: Prisma.Decimal }>,
  ctx: Ctx,
): Promise<Map<string, TotaisSessaoCaixa>> {
  const resultado = new Map<string, TotaisSessaoCaixa>();
  if (sessoes.length === 0) return resultado;
  const agregados = await prisma.movimentoCaixa.groupBy({
    by: ['sessaoCaixaId', 'tipo'],
    where: { tenantId: ctx.tenantId, sessaoCaixaId: { in: sessoes.map((s) => s.id) } },
    _sum: { valor: true },
  });
  for (const s of sessoes) {
    const movimentos = agregados
      .filter((a) => a.sessaoCaixaId === s.id)
      .map((a) => ({ tipo: a.tipo, valor: a._sum.valor ?? new Prisma.Decimal(0) }));
    resultado.set(s.id, totaisSessaoCaixa(movimentos, s.fundoInicial));
  }
  return resultado;
}

export async function listarSessoes(
  filtro: FiltroSessaoCaixaInput,
  ctx: Ctx,
): Promise<PaginacaoCaixa<SessaoCaixa>> {
  const pagina = (await paginate(
    (a) =>
      prisma.sessaoCaixa.findMany({
        ...a,
        where: {
          tenantId: ctx.tenantId,
          ...(filtro.status ? { status: filtro.status } : {}),
          ...(filtro.responsavelId ? { responsavelId: filtro.responsavelId } : {}),
          ...(filtro.dataInicio || filtro.dataFim
            ? {
                dataAbertura: {
                  ...(filtro.dataInicio ? { gte: filtro.dataInicio } : {}),
                  ...(filtro.dataFim ? { lte: filtro.dataFim } : {}),
                },
              }
            : {}),
        },
        orderBy: { dataAbertura: 'desc' },
      }),
    { cursor: filtro.cursor, take: filtro.take },
  )) as unknown as PaginacaoCaixa<SessaoCaixa>;

  // #92: sessões ABERTAS mostram entradas/saídas derivadas dos movimentos.
  const derivados = await totaisDerivadosDeSessoes(
    pagina.items.filter((s) => s.status === 'ABERTA'),
    ctx,
  );
  return {
    ...pagina,
    items: pagina.items.map((s) => {
      const t = derivados.get(s.id);
      return t ? { ...s, totalEntradas: t.totalEntradas, totalSaidas: t.totalSaidas } : s;
    }),
  };
}

// ---------------------------------------------------------------------------
// Sangria e reforço
// ---------------------------------------------------------------------------

export async function registarSangria(input: SangriaInput, ctx: Ctx): Promise<MovimentoCaixa> {
  // #558: na mesma tx que a tranca partilhada — o fecho espera pelo movimento ou o movimento vê-o.
  return prisma.$transaction(async (tx) => {
    await trancarSessaoCaixa(tx as Prisma.TransactionClient, input.sessaoCaixaId, ctx, 'SHARE');
    const sessao = await tx.sessaoCaixa.findFirst({
      where: { id: input.sessaoCaixaId, tenantId: ctx.tenantId },
    });
    if (!sessao) throw new NotFoundError('Sessão de caixa não encontrada');
    assertSessaoAberta(sessao, 'sangria');

    const valor = new Prisma.Decimal(String(input.valor));
    const mov = await tx.movimentoCaixa.create({
      data: {
        tenantId: ctx.tenantId,
        sessaoCaixaId: input.sessaoCaixaId,
        tipo: 'SANGRIA',
        valor,
        descricao: `Sangria: ${input.motivo}`,
        responsavelId: ctx.userId,
      },
    });

    await registarAuditoriaEmTx(
      tx as unknown as Prisma.TransactionClient,
      { entidade: 'MovimentoCaixa', entidadeId: mov.id, accao: 'CREATE', operacao: 'SANGRIA', depois: mov },
      ctx,
    );

    return mov as unknown as MovimentoCaixa;
  });
}

export async function registarReforco(input: ReforcoInput, ctx: Ctx): Promise<MovimentoCaixa> {
  // #558: na mesma tx que a tranca partilhada — o fecho espera pelo movimento ou o movimento vê-o.
  return prisma.$transaction(async (tx) => {
    await trancarSessaoCaixa(tx as Prisma.TransactionClient, input.sessaoCaixaId, ctx, 'SHARE');
    const sessao = await tx.sessaoCaixa.findFirst({
      where: { id: input.sessaoCaixaId, tenantId: ctx.tenantId },
    });
    if (!sessao) throw new NotFoundError('Sessão de caixa não encontrada');
    assertSessaoAberta(sessao, 'reforço');

    const valor = new Prisma.Decimal(String(input.valor));
    const mov = await tx.movimentoCaixa.create({
      data: {
        tenantId: ctx.tenantId,
        sessaoCaixaId: input.sessaoCaixaId,
        tipo: 'REFORCO',
        valor,
        descricao: `Reforço: ${input.motivo}`,
        responsavelId: ctx.userId,
      },
    });

    await registarAuditoriaEmTx(
      tx as unknown as Prisma.TransactionClient,
      { entidade: 'MovimentoCaixa', entidadeId: mov.id, accao: 'CREATE', operacao: 'REFORCO', depois: mov },
      ctx,
    );

    return mov as unknown as MovimentoCaixa;
  });
}

export async function listarMovimentos(
  filtro: FiltroMovimentoCaixaInput,
  ctx: Ctx,
): Promise<PaginacaoCaixa<MovimentoCaixa>> {
  return paginate(
    (a) =>
      prisma.movimentoCaixa.findMany({
        ...a,
        where: {
          tenantId: ctx.tenantId,
          ...(filtro.sessaoCaixaId ? { sessaoCaixaId: filtro.sessaoCaixaId } : {}),
          ...(filtro.tipo ? { tipo: filtro.tipo } : {}),
          ...(filtro.dataInicio || filtro.dataFim
            ? {
                dataMovimento: {
                  ...(filtro.dataInicio ? { gte: filtro.dataInicio } : {}),
                  ...(filtro.dataFim ? { lte: filtro.dataFim } : {}),
                },
              }
            : {}),
        },
        orderBy: { dataMovimento: 'asc' },
      }),
    { cursor: filtro.cursor, take: filtro.take },
  ) as unknown as Promise<PaginacaoCaixa<MovimentoCaixa>>;
}

export async function resumoSessao(sessaoCaixaId: string, ctx: Ctx): Promise<ResumoSessaoCaixa> {
  const sessao = await prisma.sessaoCaixa.findFirst({
    where: { id: sessaoCaixaId, tenantId: ctx.tenantId },
    include: { movimentos: true },
  });
  if (!sessao) throw new NotFoundError('Sessão não encontrada');

  const { totalEntradas, totalSaidas, saldoEsperado } = totaisSessaoCaixa(
    sessao.movimentos,
    sessao.fundoInicial,
  );

  return {
    sessaoCaixaId,
    fundoInicial: sessao.fundoInicial,
    totalEntradas,
    totalSaidas,
    saldoEsperado,
    fundoFinal: sessao.fundoFinal,
    diferenca: sessao.diferenca,
  };
}

// ---------------------------------------------------------------------------
// Contrato cross-domínio: registarMovimentoCaixa
// Chamado por WS C (vendas POS) dentro de $transaction.
// tx é o cliente da transacção; tenantId vem de ctx.
// ---------------------------------------------------------------------------

export async function registarMovimentoCaixa(
  tx: Prisma.TransactionClient,
  input: RegistarMovimentoCaixaInput,
  ctx: Ctx,
): Promise<MovimentoCaixa> {
  // Verificar sessão aberta — #558: sob FOR SHARE, para o fecho não apurar sem este movimento.
  await trancarSessaoCaixa(tx, input.sessaoCaixaId, ctx, 'SHARE');
  const sessao = await tx.sessaoCaixa.findFirst({
    where: { id: input.sessaoCaixaId, tenantId: ctx.tenantId, status: 'ABERTA' },
  });
  if (!sessao) {
    throw new BusinessRuleError(
      'SESSAO_CAIXA_FECHADA',
      `Sessão de caixa ${input.sessaoCaixaId} não está aberta`,
    );
  }

  const valor = new Prisma.Decimal(String(input.valor));

  const mov = await tx.movimentoCaixa.create({
    data: {
      tenantId: ctx.tenantId,
      sessaoCaixaId: input.sessaoCaixaId,
      tipo: input.tipo,
      valor,
      descricao: input.descricao,
      documentoOrigemId: input.documentoOrigemId ?? null,
      documentoOrigemTipo: input.documentoOrigemTipo ?? null,
      responsavelId: ctx.userId,
      observacoes: input.observacoes ?? null,
    },
  });
  await registarAuditoriaEmTx(
    tx,
    { entidade: 'MovimentoCaixa', entidadeId: mov.id, accao: 'CREATE', operacao: input.tipo, depois: mov },
    ctx,
  );

  return mov as unknown as MovimentoCaixa;
}

// ---------------------------------------------------------------------------
// Verificação de conformidade com ICaixaService (NIT)
// ---------------------------------------------------------------------------

import type { ICaixaService } from './caixa.interface';

export const caixaService = {
  abrirSessao,
  fecharSessao,
  cancelarSessao,
  obterSessaoAtual,
  obterSessao,
  listarSessoes,
  registarSangria,
  registarReforco,
  listarMovimentos,
  resumoSessao,
  registarMovimentoCaixa,
} satisfies ICaixaService;
