import 'server-only';
import { Prisma, type PrismaClient } from '@prisma/client';
import { getTenantContext, type TenantContext } from './tenant-extension';
import { gravarTrilhoEmTx, type AutorAuditoria, type RegistoAuditoria } from './auditoria-em-tx';

// ---------------------------------------------------------------------------
// Modelos que são auditados. Domínios acrescentam os seus após merge.
// ---------------------------------------------------------------------------
export const AUDIT_MODELS = new Set<string>([
  'User', 'Role', 'Permission', 'UserRole', 'RolePermission',
  // ADR-0038 (RF §18). Só `create`/`update`/`delete` de UMA linha são interceptados:
  // as escritas em lote (`createMany`/`updateMany`) do motor e da importação não
  // passam aqui — o trilho delas é a própria CorrespondenciaBancaria, append-only.
  'CorrespondenciaBancaria', 'PeriodoReconciliacao', 'ImportacaoExtracto',
  'MovimentoBancario', 'MovimentoContabilistico', 'RegraSugestaoLancamento',
  // ADR-0039 §1 — mudar a conta de uma natureza muda onde as ND seguintes creditam.
  'ContaNaturezaNotaDebito',
  // ADR-0041 §4 — mudar a conta de um meio muda onde as vendas POS seguintes debitam.
  'ContaMeioPagamentoPOS',
  // #333 — mudar a conta de uma família muda onde a receita das vendas seguintes credita.
  'ContaVendasCategoria',
  // ADR-0037 E1 (nó `config` do grafo dfc) — a classificação da DFC e as suas
  // versões/validações. As escritas do serviço são singulares de propósito.
  'RubricaFluxoCaixa', 'MapeamentoContaFluxo', 'VersaoMapeamentoFluxo',
  // #149 — criar, editar, (des)activar e eliminar séries muda a numeração fiscal.
  'SerieDocumento',
  // #148 — cancelar/liquidar NC e cancelar proforma/cotação são escritas singulares.
  // Desde o #708 a NC passou para `AUDITORIA_EXPLICITA` (o trilho vai na tx do serviço).
  'NotaCredito', 'Proforma', 'CotacaoComercial',
  // #137 — editar e anular um rascunho escrevem pelo cliente estendido, uma linha
  // de cada vez. Criar e os automáticos continuam pelo `prismaBase` (dívida, D5).
  'Lancamento', 'PartidaLancamento',
  // ADR-0035 §8 — encerrar, reabrir e encerrar em definitivo o exercício ficam no
  // trilho, na mesma transacção. Hoje os três modelos são
  // escritos pelo `prismaBase`, que esta extensão não vê: o trilho deles é escrito
  // explicitamente por `encerramento-exercicio.service.ts` (#366). A presença aqui
  // fica para qualquer escrita futura pelo cliente estendido. A aplicação do resultado
  // (#364) idem, pelo `aplicacao-resultado.service.ts`.
  'ExercicioContabil', 'EncerramentoExercicio', 'ReaberturaExercicio', 'AplicacaoResultado',
  // #177 — nome, NUIT, morada e regime de IVA saem no emitente do PDF fiscal. Hoje só o
  // `actualizarDadosEmpresa` escreve estes dois pelo cliente estendido; o resto é `prismaBase`.
  'Tenant', 'ConfiguracaoFiscal',
  // #465 — (des)activar uma conta bancária tira-a dos pagamentos, do POS e da reconciliação.
  'ContaBancaria',
  // #142 — (des)activar uma conta do plano tira-a ou devolve-a aos lançamentos.
  'ContaPGC',
  // Spec 26 / ADR-0051 §5 — ligar/desligar um módulo muda o conjunto de permissões do tenant.
  'ModuloTenant',
  // ADR-0015 §1 (#708) — documentos fiscais, tesouraria, configuração fiscal e remuneração.
  // Os de `AUDITORIA_EXPLICITA` (abaixo) são auditados na tx do serviço, não por esta extensão.
  // (`NotaCredito` já consta acima, do #148.)
  'Fatura', 'LinhaFatura', 'LinhaNotaCredito', 'NotaDebito', 'LinhaNotaDebito',
  'LinhaProforma', 'LinhaCotacaoComercial', 'Diario', 'CentroCusto',
  'SessaoCaixa', 'MovimentoCaixa',
  'TabelaINSS', 'EscalaoIRPS', 'FolhaPagamento', 'LinhaPayroll', 'Payroll',
  // Stock: na tx como os outros desde o #749 (adenda ao ADR-0015 §1).
  'MovimentoStock', 'SaldoStock',
  // #708 — salário, subsídios e NIB do colaborador (escritas singulares pelo cliente estendido).
  'Colaborador',
  // #751 — a comissão é remuneração: entra na folha e muda com a venda.
  'Comissao',
  // #750 — `Candidato`, `Candidatura`, `Entrevista` e `DocumentoColaborador` ficam FORA de propósito:
  // a extensão copia o estado anterior, e o AuditLog é append-only. O que se elimina a pedido do
  // titular ficava lá para sempre. Os actos que interessam são escritos pelo serviço, só com ids.
]);

/**
 * Modelos de `AUDIT_MODELS` cujo trilho é escrito EXPLICITAMENTE pelos serviços, na mesma tx
 * da mutação, por `registarAuditoriaEmTx` (`auditoria-em-tx.ts`) — e que esta extensão ignora,
 * para não gravar duas vezes. As escritas deles vão por `prismaBase`, em lote, ou num `tx` que
 * pode vir de qualquer dos clientes; a extensão não vê nada disso (#708).
 * As linhas (`Linha*`) ficam no registo do documento-pai (`after.linhas`), uma linha por acto.
 * Quem acrescentar uma escrita a um destes modelos acrescenta a chamada ao helper.
 */
export const AUDITORIA_EXPLICITA = new Set<string>([
  'Fatura', 'LinhaFatura', 'NotaCredito', 'LinhaNotaCredito', 'NotaDebito', 'LinhaNotaDebito',
  'SessaoCaixa', 'MovimentoCaixa',
  'TabelaINSS', 'EscalaoIRPS', 'FolhaPagamento', 'LinhaPayroll', 'Payroll',
  // #737 — identidade e autorização: `user-admin.service` e o provisionamento escrevem pelo
  // `prismaBase`; o trilho da gestão de utilizadores e papéis vai na tx do serviço.
  'User', 'Role', 'UserRole', 'RolePermission',
  // #751 — escrita em lote e em tx dos dois clientes (venda, devolução, troca, NC, folha).
  'Comissao',
]);

/** A extensão audita o modelo? (`AUDIT_MODELS` menos os de auditoria explícita.) */
function auditadoPelaExtensao(model: string | undefined): model is string {
  return !!model && AUDIT_MODELS.has(model) && !AUDITORIA_EXPLICITA.has(model);
}

type Tx = Prisma.TransactionClient;
type Delegado = Record<'create' | 'update' | 'delete' | 'findUnique', (a: unknown) => Promise<unknown>>;

/** O delegado do modelo (`ContaPGC` → `tx.contaPGC`). */
function delegado(tx: Tx, model: string): Delegado {
  return (tx as unknown as Record<string, Delegado>)[model.charAt(0).toLowerCase() + model.slice(1)];
}

/**
 * O autor, uma consulta por CONTEXTO (pedido) e não por escrita: o `TenantContext` é um objecto por
 * `runWithTenantContext`. Só se guarda o que se encontrou. `findUnique` de propósito: o `findFirst`
 * do cliente estendido esconde utilizadores arquivados, e o acto de um deles também tem autor.
 * Um `userId` técnico (`'cron'`) não é `User`: fica `null`, e o registo existe na mesma.
 */
const autores = new WeakMap<TenantContext, NonNullable<AutorAuditoria>>();

async function autorDe(tx: Tx, ctx: TenantContext): Promise<AutorAuditoria> {
  if (!ctx.userId) return null;
  const conhecido = autores.get(ctx);
  if (conhecido) return conhecido;
  const autor = await tx.user.findUnique({
    where: { id: ctx.userId, tenantId: ctx.tenantId },
    select: { id: true, keycloakSub: true },
  });
  if (autor) autores.set(ctx, autor);
  return autor;
}

/**
 * Onde correm a escrita e o seu trilho — sempre a mesma transacção (#749):
 * - `tx`: o cliente da transacção interactiva em curso. Cada `prisma.$transaction` tem a SUA
 *   instância da extensão (`client.ts`), por isso não há dúvida sobre a tx a que a escrita pertence.
 * - `solta`: escrita fora de uma tx. A extensão abre uma, no cliente cru, com a escrita e o trilho.
 */
export type DestinoAuditoria = { tx: () => Tx } | { solta: PrismaClient };

/** Espera por ligação = `connectionTimeoutMillis`; duração = `statement_timeout` por omissão. */
const OPCOES_SOLTA = { maxWait: 5_000, timeout: 30_000 };

export function createAuditExtension(destino: DestinoAuditoria) {
  async function auditar(
    accao: RegistoAuditoria['accao'],
    model: string,
    args: unknown,
    escrever: () => Promise<unknown>,
  ): Promise<unknown> {
    const ctx = getTenantContext();
    if (!auditadoPelaExtensao(model) || !ctx) return escrever();

    const correr = async (tx: Tx, escreverEmTx: () => Promise<unknown>) => {
      const antes =
        accao === 'CREATE'
          ? null
          : await delegado(tx, model).findUnique({ where: (args as { where: unknown }).where });
      const resultado = await escreverEmTx();
      const entidadeId =
        (resultado as { id?: string } | null)?.id ?? (antes as { id?: string } | null)?.id ?? null;
      const depois = accao === 'DELETE' ? null : resultado;
      await gravarTrilhoEmTx(
        tx,
        [{ entidade: model, entidadeId, accao, antes, depois }],
        ctx.tenantId,
        await autorDe(tx, ctx),
      );
      return resultado;
    };

    if ('tx' in destino) return correr(destino.tx(), escrever);
    // Os `args` já trazem o `tenantId` da `tenantExtension`, que corre antes desta.
    const operacao = accao.toLowerCase() as 'create' | 'update' | 'delete';
    return destino.solta.$transaction(
      (tx) => correr(tx, () => delegado(tx, model)[operacao](args)),
      OPCOES_SOLTA,
    );
  }

  return Prisma.defineExtension({
    name: 'audit',
    query: {
      $allModels: {
        create: ({ model, args, query }) => auditar('CREATE', model, args, () => query(args)) as ReturnType<typeof query>,
        update: ({ model, args, query }) => auditar('UPDATE', model, args, () => query(args)) as ReturnType<typeof query>,
        delete: ({ model, args, query }) => auditar('DELETE', model, args, () => query(args)) as ReturnType<typeof query>,
      },
    },
  });
}
