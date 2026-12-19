/**
 * Integração contabilística diferida das vendas POS, por sessão POS (ADR-0057).
 *
 * Com `SessaoPOS.integracao = POR_SESSAO`, a venda emite o documento fiscal no acto (ADR-0041) mas
 * não lança: as partidas que teria lançado ficam congeladas em `PartidaVendaPOSDiferida`
 * (`congelarPartidasVendaPOSEmTx`, chamado pela emissão). No fecho da sessão POS — qualquer que seja
 * o caminho — `integrarSessaoPOSEmTx` soma-as num lançamento por período no diário VENDAS, liga
 * `Fatura.lancamentoId` de cada documento a ele e grava `IntegracaoSessaoPOS`.
 *
 * Ordem de trancas (§5): SessaoPOS (FOR UPDATE) → Fatura (ORDER BY id FOR UPDATE) → período
 * (FOR SHARE, no `registarLancamentoContabilistico`) → e só depois, no fecho do caixa, a SessaoCaixa.
 */
import 'server-only';
import { Prisma, type IntegracaoVendasPOS } from '@prisma/client';
import { prisma, prismaBase } from '@/server/db/client';
import type { Ctx, TxClient } from '@/server/services/types';
import { ORIGEM_INTEGRACAO_SESSAO_POS, registarLancamentoContabilistico } from './contabilidade.service';

export { ORIGEM_INTEGRACAO_SESSAO_POS };

type Tipo = 'DEBITO' | 'CREDITO';

export interface PartidaAgregavel {
  contaId: string;
  tipo: Tipo;
  valor: Prisma.Decimal | string;
}

export interface PartidaAgregada {
  contaId: string;
  tipo: Tipo;
  valor: Prisma.Decimal;
}

/**
 * Soma por `(contaId, tipo)` (§3). Débito e crédito da mesma conta não se compensam — o razão vê o
 * mesmo movimento a débito e a crédito que no modo imediato. Ordem determinística: débitos antes de
 * créditos, depois `contaId` ascendente. Lista vazia → `[]`.
 */
export function agregarPartidasVendaPOS(partidas: ReadonlyArray<PartidaAgregavel>): PartidaAgregada[] {
  const soma = new Map<string, PartidaAgregada>();
  for (const p of partidas) {
    const chave = `${p.tipo}\u0000${p.contaId}`;
    const valor = new Prisma.Decimal(String(p.valor));
    const actual = soma.get(chave);
    if (actual) actual.valor = actual.valor.plus(valor);
    else soma.set(chave, { contaId: p.contaId, tipo: p.tipo, valor });
  }
  return [...soma.values()].sort((a, b) =>
    a.tipo !== b.tipo ? (a.tipo === 'DEBITO' ? -1 : 1) : a.contaId < b.contaId ? -1 : a.contaId > b.contaId ? 1 : 0,
  );
}

// ---------------------------------------------------------------------------
// Configuração (§6)
// ---------------------------------------------------------------------------

/** Modo das sessões POS que abrirem a seguir. Sem configuração fiscal, IMEDIATA. */
export async function obterIntegracaoVendasPOS(ctx: Ctx, db: TxClient = prismaBase): Promise<IntegracaoVendasPOS> {
  const cf = await db.configuracaoFiscal.findFirst({
    where: { tenantId: ctx.tenantId },
    select: { integracaoVendasPOS: true },
  });
  return cf?.integracaoVendasPOS ?? 'IMEDIATA';
}

/**
 * Muda o modo. Nunca recusa: cada sessão POS fixou o seu na abertura, e esta mudança só vale para as
 * seguintes. Escrita singular pelo cliente estendido, para ficar no `AuditLog`.
 */
export async function definirIntegracaoVendasPOS(
  input: { modo: IntegracaoVendasPOS },
  ctx: Ctx,
): Promise<{ modo: IntegracaoVendasPOS }> {
  const cf = await prisma.configuracaoFiscal.findFirst({ where: { tenantId: ctx.tenantId }, select: { id: true } });
  if (cf) {
    await prisma.configuracaoFiscal.update({ where: { id: cf.id }, data: { integracaoVendasPOS: input.modo } });
  } else {
    await prisma.configuracaoFiscal.create({ data: { tenantId: ctx.tenantId, integracaoVendasPOS: input.modo } });
  }
  return { modo: input.modo };
}

// ---------------------------------------------------------------------------
// Emissão: partidas congeladas (§2)
// ---------------------------------------------------------------------------

/**
 * Grava as partidas que o documento teria lançado, com as contas resolvidas no acto. Append-only.
 * Invariante: Σ D = Σ C (senão o fecho nunca lançaria).
 */
export async function congelarPartidasVendaPOSEmTx(
  tx: TxClient,
  input: { faturaId: string; sessaoPOSId: string; partidas: ReadonlyArray<PartidaAgregavel> },
  ctx: Ctx,
): Promise<void> {
  const partidas = input.partidas.map((p) => ({
    ...p,
    valor: new Prisma.Decimal(String(p.valor)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
  }));
  const somar = (tipo: Tipo) =>
    partidas.filter((p) => p.tipo === tipo).reduce((a, p) => a.plus(p.valor), new Prisma.Decimal(0));
  if (!somar('DEBITO').equals(somar('CREDITO'))) {
    throw new Error(`Partidas diferidas da factura ${input.faturaId} desequilibradas: D ${somar('DEBITO')} ≠ C ${somar('CREDITO')}`);
  }
  await tx.partidaVendaPOSDiferida.createMany({
    data: partidas.map((p) => ({
      tenantId: ctx.tenantId,
      faturaId: input.faturaId,
      sessaoPOSId: input.sessaoPOSId,
      contaId: p.contaId,
      tipo: p.tipo,
      valor: p.valor,
    })),
  });
}

/**
 * Débitos congelados do documento (os meios por onde foi recebido), com o código da conta — ou `null`
 * se o documento não é de uma sessão POR_SESSAO. Quem precisa das partidas DO DOCUMENTO lê isto
 * primeiro: o `Fatura.lancamentoId` de um documento diferido é o agregado da sessão (§3).
 */
export async function debitosCongeladosDaFaturaEmTx(
  tx: TxClient,
  faturaId: string,
  ctx: Ctx,
): Promise<Array<{ tipo: Tipo; valor: Prisma.Decimal; contaCodigo: string }> | null> {
  const partidas = await tx.partidaVendaPOSDiferida.findMany({
    where: { tenantId: ctx.tenantId, faturaId },
    select: { tipo: true, valor: true, contaId: true },
    orderBy: { id: 'asc' },
  });
  if (partidas.length === 0) return null;
  const codigos = await codigosDasContas(tx, partidas.map((p) => p.contaId), ctx);
  return partidas
    .filter((p) => p.tipo === 'DEBITO')
    .map((p) => ({ tipo: p.tipo, valor: p.valor, contaCodigo: codigos.get(p.contaId)! }));
}

async function codigosDasContas(tx: TxClient, ids: string[], ctx: Ctx): Promise<Map<string, string>> {
  const contas = await tx.contaPGC.findMany({
    where: { tenantId: ctx.tenantId, id: { in: [...new Set(ids)] } },
    select: { id: true, codigo: true },
  });
  const mapa = new Map(contas.map((c) => [c.id, c.codigo]));
  for (const id of ids) if (!mapa.has(id)) throw new Error(`Conta ${id} das partidas diferidas não encontrada`);
  return mapa;
}

// ---------------------------------------------------------------------------
// Fecho da sessão: o lançamento agregado (§3)
// ---------------------------------------------------------------------------

export interface IntegracaoFeita {
  periodoId: string;
  lancamentoId: string;
  numeroDocumentos: number;
  total: Prisma.Decimal;
}

/**
 * Integra a sessão POS: um lançamento por período em que tem documentos por integrar, datado do
 * último documento desse período. Corre na tx que fecha a sessão (fecho isolado, fecho e
 * cancelamento do caixa, órfãs na abertura) — sessão FECHADA ⇔ sessão integrada. Uma sessão sem
 * documentos diferidos (IMEDIATA, ou sem vendas) não lança nada.
 */
export async function integrarSessaoPOSEmTx(tx: TxClient, sessaoPOSId: string, ctx: Ctx): Promise<IntegracaoFeita[]> {
  return integrarSessoesPOSEmTx(tx, [sessaoPOSId], ctx);
}

/**
 * Integra várias sessões na mesma tx (fecho do caixa, órfãs na abertura). Tranca TODAS as sessões e
 * depois TODAS as facturas (por id) antes do primeiro lançamento: o lançamento tranca o diário VENDAS,
 * e a anulação e a devolução trancam Fatura → diário. Trancar as facturas da sessão B depois de lançar
 * a sessão A era um deadlock com a anulação de uma venda de B.
 */
export async function integrarSessoesPOSEmTx(tx: TxClient, sessaoPOSIds: string[], ctx: Ctx): Promise<IntegracaoFeita[]> {
  if (sessaoPOSIds.length === 0) return [];
  const ids = [...new Set(sessaoPOSIds)].sort();

  // 1. As sessões primeiro, por id (o chamador já as trancou; re-trancar na mesma tx não espera).
  await tx.$queryRaw`
    SELECT id FROM "SessaoPOS"
    WHERE "tenantId" = ${ctx.tenantId} AND id = ANY(${ids}::text[])
    ORDER BY id FOR UPDATE`;

  // 2. As facturas por integrar de todas as sessões, trancadas por ordem de id, com a sessão e o
  //    período de cada uma (`FOR UPDATE OF f`: o período não se tranca aqui — o lançamento toma-o FOR SHARE).
  const faturas = await tx.$queryRaw<
    {
      id: string;
      numero: string;
      dataEmissao: Date;
      total: Prisma.Decimal;
      sessaoPOSId: string;
      periodoId: string | null;
      dataInicio: Date | null;
    }[]
  >`
    SELECT f.id, f.numero, f."dataEmissao", f.total,
      (SELECT d."sessaoPOSId" FROM "PartidaVendaPOSDiferida" d
        WHERE d."tenantId" = f."tenantId" AND d."faturaId" = f.id LIMIT 1) AS "sessaoPOSId",
      p.id AS "periodoId", p."dataInicio"
    FROM "Fatura" f
    LEFT JOIN "PeriodoContabil" p ON p."tenantId" = f."tenantId" AND p.ordem <> 13
      AND f."dataEmissao" >= p."dataInicio" AND f."dataEmissao" <= p."dataFim"
    WHERE f."tenantId" = ${ctx.tenantId} AND f."lancamentoId" IS NULL
      AND f.id IN (
        SELECT d."faturaId" FROM "PartidaVendaPOSDiferida" d
        WHERE d."tenantId" = ${ctx.tenantId} AND d."sessaoPOSId" = ANY(${ids}::text[])
      )
    ORDER BY f.id
    FOR UPDATE OF f`;
  if (faturas.length === 0) return [];

  // 3. Por sessão (por id) e, dentro dela, por período (cronológico).
  const feitas: IntegracaoFeita[] = [];
  for (const sessaoPOSId of ids) {
    const grupos = new Map<string, { dataInicio: Date; faturas: typeof faturas }>();
    for (const f of faturas.filter((x) => x.sessaoPOSId === sessaoPOSId)) {
      if (!f.periodoId || !f.dataInicio) throw new Error(`Factura ${f.numero} sem período contabilístico`);
      const g = grupos.get(f.periodoId) ?? { dataInicio: f.dataInicio, faturas: [] };
      g.faturas.push(f);
      grupos.set(f.periodoId, g);
    }
    const ordenados = [...grupos.entries()].sort(([, a], [, b]) => a.dataInicio.getTime() - b.dataInicio.getTime());
    for (const [periodoId, grupo] of ordenados) {
      feitas.push(await integrarGrupo(tx, sessaoPOSId, periodoId, grupo.faturas, ctx));
    }
  }
  return feitas;
}

async function integrarGrupo(
  tx: TxClient,
  sessaoPOSId: string,
  periodoId: string,
  faturas: { id: string; numero: string; dataEmissao: Date; total: Prisma.Decimal }[],
  ctx: Ctx,
): Promise<IntegracaoFeita> {
  const ids = faturas.map((f) => f.id);
  const partidas = await tx.partidaVendaPOSDiferida.findMany({
    where: { tenantId: ctx.tenantId, faturaId: { in: ids } },
    select: { contaId: true, tipo: true, valor: true },
  });
  const agregadas = agregarPartidasVendaPOS(partidas);
  const codigos = await codigosDasContas(tx, agregadas.map((p) => p.contaId), ctx);

  // Invariante (§3): Σ D = Σ C = Σ totais dos documentos.
  const total = faturas.reduce((a, f) => a.plus(new Prisma.Decimal(String(f.total))), new Prisma.Decimal(0));
  const somar = (tipo: Tipo) =>
    agregadas.filter((p) => p.tipo === tipo).reduce((a, p) => a.plus(p.valor), new Prisma.Decimal(0));
  if (!somar('DEBITO').equals(total) || !somar('CREDITO').equals(total)) {
    throw new Error(
      `Integração da sessão POS ${sessaoPOSId}: D ${somar('DEBITO')} / C ${somar('CREDITO')} ≠ total dos documentos ${total}`,
    );
  }

  const porData = [...faturas].sort(
    (a, b) => a.dataEmissao.getTime() - b.dataEmissao.getTime() || a.numero.localeCompare(b.numero),
  );
  const primeiro = porData[0];
  const ultimo = porData[porData.length - 1];
  const historico =
    `Integração das vendas POS da sessão ${sessaoPOSId} (${faturas.length} ` +
    `${faturas.length === 1 ? 'documento' : 'documentos'}, ${primeiro.numero}` +
    `${faturas.length > 1 ? ` a ${ultimo.numero}` : ''})`;

  const lancamento = await registarLancamentoContabilistico(
    tx,
    {
      data: ultimo.dataEmissao,
      diarioTipo: 'VENDAS',
      origem: 'VENDA',
      documentoOrigemId: sessaoPOSId,
      documentoOrigemTipo: ORIGEM_INTEGRACAO_SESSAO_POS,
      historico,
      partidas: agregadas.map((p) => ({
        contaCodigo: codigos.get(p.contaId)!,
        tipo: p.tipo,
        valor: p.valor.toFixed(2),
        historico,
      })),
    },
    ctx,
  );
  if (lancamento.periodoId !== periodoId) {
    throw new Error(`Integração da sessão POS ${sessaoPOSId}: lançamento no período ${lancamento.periodoId}, esperado ${periodoId}`);
  }

  // N facturas → 1 lançamento. O trigger do #571 deixa escrever `lancamentoId` (fora do hash).
  const { count } = await tx.fatura.updateMany({
    where: { tenantId: ctx.tenantId, id: { in: ids }, lancamentoId: null },
    data: { lancamentoId: lancamento.id },
  });
  if (count !== ids.length) throw new Error(`Integração da sessão POS ${sessaoPOSId}: ligou ${count} de ${ids.length} facturas`);

  await tx.integracaoSessaoPOS.create({
    data: {
      tenantId: ctx.tenantId,
      sessaoPOSId,
      periodoId,
      lancamentoId: lancamento.id,
      numeroDocumentos: ids.length,
      total,
    },
  });
  return { periodoId, lancamentoId: lancamento.id, numeroDocumentos: ids.length, total };
}

// ---------------------------------------------------------------------------
// Leituras para os ecrãs (§3: «lançamento de integração da sessão POS …»)
// ---------------------------------------------------------------------------

export interface IntegracaoDoDocumento {
  sessaoPOSId: string;
  /** Nulo enquanto a sessão POS não fechar. */
  lancamento: { id: string; numero: string; data: Date } | null;
}

/** Documento de uma sessão POR_SESSAO: a sessão e o lançamento de integração (se já houve). Senão `null`. */
export async function integracaoDaFatura(faturaId: string, ctx: Ctx): Promise<IntegracaoDoDocumento | null> {
  const partida = await prismaBase.partidaVendaPOSDiferida.findFirst({
    where: { tenantId: ctx.tenantId, faturaId },
    select: { sessaoPOSId: true },
  });
  if (!partida) return null;
  const fatura = await prismaBase.fatura.findFirst({
    where: { tenantId: ctx.tenantId, id: faturaId },
    select: { lancamentoId: true },
  });
  const lancamento = fatura?.lancamentoId
    ? await prismaBase.lancamento.findFirst({
        where: { tenantId: ctx.tenantId, id: fatura.lancamentoId },
        select: { id: true, numero: true, data: true },
      })
    : null;
  return { sessaoPOSId: partida.sessaoPOSId, lancamento };
}

export interface IntegracaoDaSessaoVista {
  sessaoPOSId: string;
  vendedorNome: string | null;
  integracao: IntegracaoVendasPOS;
  status: string;
  lancamentos: Array<{ id: string; numero: string; data: Date; numeroDocumentos: number; total: string }>;
}

/** As sessões POS de um caixa, com o modo e os lançamentos de integração de cada uma. */
export async function integracoesDoCaixa(sessaoCaixaId: string, ctx: Ctx): Promise<IntegracaoDaSessaoVista[]> {
  const sessoes = await prismaBase.sessaoPOS.findMany({
    where: { tenantId: ctx.tenantId, sessaoCaixaId },
    select: { id: true, vendedorId: true, integracao: true, status: true },
    orderBy: { abertoEm: 'asc' },
  });
  if (!sessoes.length) return [];
  const [utilizadores, integracoes] = await Promise.all([
    prismaBase.user.findMany({
      where: { tenantId: ctx.tenantId, id: { in: sessoes.map((s) => s.vendedorId) } },
      select: { id: true, nome: true },
    }),
    prismaBase.integracaoSessaoPOS.findMany({
      where: { tenantId: ctx.tenantId, sessaoPOSId: { in: sessoes.map((s) => s.id) } },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  const lancamentos = integracoes.length
    ? await prismaBase.lancamento.findMany({
        where: { tenantId: ctx.tenantId, id: { in: integracoes.map((i) => i.lancamentoId) } },
        select: { id: true, numero: true, data: true },
      })
    : [];
  const nome = new Map(utilizadores.map((u) => [u.id, u.nome]));
  const lanc = new Map(lancamentos.map((l) => [l.id, l]));
  return sessoes.map((s) => ({
    sessaoPOSId: s.id,
    vendedorNome: nome.get(s.vendedorId) ?? null,
    integracao: s.integracao,
    status: s.status,
    lancamentos: integracoes
      .filter((i) => i.sessaoPOSId === s.id)
      .flatMap((i) => {
        const l = lanc.get(i.lancamentoId);
        return l ? [{ ...l, numeroDocumentos: i.numeroDocumentos, total: i.total.toString() }] : [];
      }),
  }));
}
