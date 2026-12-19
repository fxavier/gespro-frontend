/**
 * Oráculo da issue #720 — a permissão declarada em cada Server Action, aprovada.
 *
 * O pipeline genérico (`createSafeAction`) está testado; o que faltava era o PAR
 * action → permissão. Uma `permission: 'faturacao:ver'` copiada para uma action de emissão
 * compila, passa nos gates e em toda a suite — e abre a emissão de documentos fiscais a quem
 * só consulta. Aqui fica a tabela APROVADA, escrita à mão (não `toMatchSnapshot`, não `-u`):
 * cada action exportada de `src/server/actions/*.ts` → o que declara à porta:
 *
 *   - `'<codigo>'`        — a `permission` (literal, ou constante `const X = '…'` do ficheiro);
 *   - `'modulo:<CODIGO>'` — sem permissão, só o módulo (ADR-0051 §4);
 *   - `'plataforma'`      — `plataforma: true` (ADR-0049 §5, sessão sem tenant);
 *   - `'SEM_DECLARACAO'`  — nenhuma das três (ausência declarada; hoje não há nenhuma).
 *
 * O teste falha se aparecer uma action que não está na tabela, se uma listada desaparecer, ou
 * se a declaração mudar. **Um diff a esta tabela revê-se como uma alteração de RBAC**: quem a
 * altera explica no PR porque é que aquele papel passa (ou deixa de passar) a poder aquilo.
 *
 * A leitura é pelo código-fonte, com o mesmo recorte do `scripts/gate-leitura.mjs` (um bloco
 * `export const X = createSafeAction({…\n});` por action). Para não passar por cego, o recorte
 * é verificado por fora: cada `export` do ficheiro tem de ser um desses blocos, cada chamada a
 * `createSafeAction(` tem de estar num, e as opções não podem esconder a permissão (spread,
 * valor computado, `permission:` aninhada). Qualquer forma nova falha aqui — e decide-se.
 *
 * Escrito pelo verificador (doutrina `docs/agentic/00-doutrina-loop-e-grafo.md`); um agente
 * autor que o altere para passar é BLOCKER.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { PERMISSIONS } from '../../../../prisma/seed/rbac';
import { MODULOS } from '@/lib/modulos';

/** Tabela aprovada: `<ficheiro sem .actions.ts>:<action>` → declaração. */
const APROVADO: Record<string, string> = {
  // ── beneficios.actions.ts ──
  'beneficios:criarBeneficioAction': 'rh:beneficios:create',
  'beneficios:actualizarBeneficioAction': 'rh:beneficios:update',
  'beneficios:arquivarBeneficioAction': 'rh:beneficios:delete',
  'beneficios:listarBeneficiosAction': 'rh:beneficios:read',
  'beneficios:atribuirBeneficioAction': 'rh:beneficios:atribuir',
  'beneficios:terminarBeneficioAction': 'rh:beneficios:atribuir',
  'beneficios:suspenderBeneficioAction': 'rh:beneficios:atribuir',
  'beneficios:reactivarBeneficioAction': 'rh:beneficios:atribuir',
  'beneficios:listarAtribuicoesAction': 'rh:beneficios:read',
  // ── caixa.actions.ts ──
  'caixa:abrirSessaoCaixa': 'caixa:abertura',
  'caixa:fecharSessaoCaixa': 'caixa:fecho',
  'caixa:cancelarSessaoCaixa': 'caixa:cancelar',
  'caixa:registarSangria': 'caixa:sangria',
  'caixa:registarReforco': 'caixa:reforco',
  'caixa:obterSessaoAtual': 'caixa:leitura',
  'caixa:obterSessaoCaixa': 'caixa:leitura',
  'caixa:listarSessoesCaixa': 'caixa:leitura',
  'caixa:listarMovimentosCaixa': 'caixa:leitura',
  'caixa:obterResumoCaixa': 'caixa:leitura',
  // ── clientes.actions.ts ──
  'clientes:procurarClientes': 'clientes:ver',
  'clientes:criarCliente': 'clientes:criar',
  'clientes:atualizarCliente': 'clientes:editar',
  'clientes:desativarCliente': 'clientes:desativar',
  'clientes:adicionarEnderecoCliente': 'clientes:editar',
  'clientes:atualizarEnderecoCliente': 'clientes:editar',
  'clientes:removerEnderecoCliente': 'clientes:editar',
  'clientes:definirEnderecoPrincipal': 'clientes:editar',
  'clientes:adicionarContactoCliente': 'clientes:editar',
  'clientes:atualizarContactoCliente': 'clientes:editar',
  'clientes:removerContactoCliente': 'clientes:editar',
  'clientes:atualizarSegmentacaoCliente': 'clientes:editar',
  // ── comissoes.actions.ts ──
  'comissoes:criarRegraComissao': 'comissoes:gerir',
  'comissoes:atualizarRegraComissao': 'comissoes:gerir',
  'comissoes:ativarDesativarRegraComissao': 'comissoes:gerir',
  'comissoes:aprovarComissao': 'comissoes:gerir',
  'comissoes:marcarComissaoPaga': 'comissoes:pagar',
  'comissoes:cancelarComissao': 'comissoes:gerir',
  // ── compras.actions.ts ──
  'compras:criarConfiguracaoWorkflowAction': 'compras:configurar',
  'compras:actualizarConfiguracaoWorkflowAction': 'compras:configurar',
  'compras:desactivarConfiguracaoWorkflowAction': 'compras:configurar',
  'compras:procurarAprovadoresAction': 'compras:configurar',
  'compras:procurarRequisicoesCompraAction': 'compras:ver',
  'compras:procurarCotacoesCompraAction': 'compras:ver',
  'compras:criarRequisicaoAction': 'compras:requisicao:criar',
  'compras:actualizarRequisicaoAction': 'compras:requisicao:editar',
  'compras:submeterRequisicaoAction': 'compras:requisicao:submeter',
  'compras:cancelarRequisicaoAction': 'compras:requisicao:cancelar',
  'compras:decidirAprovacaoAction': 'compras:aprovacao:decidir',
  'compras:criarCotacaoAction': 'compras:cotacao:criar',
  'compras:enviarCotacaoAction': 'compras:cotacao:enviar',
  'compras:registarRespostaCotacaoAction': 'compras:cotacao:resposta',
  'compras:adjudicarCotacaoAction': 'compras:cotacao:adjudicar',
  'compras:cancelarCotacaoAction': 'compras:cotacao:cancelar',
  'compras:criarPedidoCompraAction': 'compras:pedido:criar',
  'compras:converterRequisicaoEmPedidoAction': 'compras:pedido:criar',
  'compras:actualizarPedidoCompraAction': 'compras:pedido:editar',
  'compras:enviarPedidoCompraAction': 'compras:pedido:enviar',
  'compras:confirmarPedidoCompraAction': 'compras:pedido:enviar',
  'compras:marcarPedidoCompraEmTransitoAction': 'compras:pedido:enviar',
  'compras:cancelarPedidoCompraAction': 'compras:pedido:cancelar',
  'compras:fecharPedidoCompraEmFaltaAction': 'compras:pedido:cancelar',
  'compras:registarRecebimentoAction': 'compras:recebimento:registar',
  // ── contabilidade.actions.ts ──
  'contabilidade:criarContaPGC': 'financas:plano-contas:escrita',
  'contabilidade:atualizarContaPGC': 'financas:plano-contas:escrita',
  'contabilidade:desativarContaPGC': 'financas:plano-contas:escrita',
  'contabilidade:reativarContaPGC': 'financas:plano-contas:escrita',
  'contabilidade:listarContasPGC': 'financas:leitura',
  'contabilidade:arvoreContasPGC': 'financas:leitura',
  'contabilidade:criarDiario': 'financas:diarios:escrita',
  'contabilidade:atualizarDiario': 'financas:diarios:escrita',
  'contabilidade:listarDiarios': 'financas:leitura',
  'contabilidade:criarCentroCusto': 'financas:centros-custo:escrita',
  'contabilidade:atualizarCentroCusto': 'financas:centros-custo:escrita',
  'contabilidade:listarCentrosCusto': 'financas:leitura',
  'contabilidade:criarLancamento': 'financas:lancamentos:escrita',
  'contabilidade:confirmarLancamento': 'financas:lancamentos:confirmar',
  'contabilidade:estornarLancamento': 'financas:lancamentos:estornar',
  'contabilidade:editarLancamento': 'financas:lancamentos:escrita',
  'contabilidade:anularLancamento': 'financas:lancamentos:escrita',
  'contabilidade:listarLancamentos': 'financas:leitura',
  'contabilidade:gerarBalancete': 'financas:relatorios:leitura',
  'contabilidade:razaoConta': 'financas:relatorios:leitura',
  'contabilidade:gerarDRE': 'financas:relatorios:leitura',
  'contabilidade:definirContaMeioPagamentoPOS': 'financas:configurar',
  'contabilidade:definirContaNaturezaNotaDebitoAction': 'financas:configurar',
  'contabilidade:procurarContasNaturezaNotaDebitoAction': 'financas:configurar',
  'contabilidade:definirContaVendasCategoriaAction': 'financas:configurar',
  'contabilidade:procurarContasVendasAction': 'financas:configurar',
  'contabilidade:definirIntegracaoVendasPOSAction': 'financas:configurar', // ADR-0057 §6 (#334)
  'contabilidade:criarContaBancaria': 'financas:banca:contas:escrita',
  'contabilidade:atualizarContaBancaria': 'financas:banca:contas:escrita',
  'contabilidade:definirContaBancariaActiva': 'financas:banca:contas:escrita',
  'contabilidade:listarContasBancarias': 'financas:leitura',
  'contabilidade:listarPeriodos': 'financas:ver',
  'contabilidade:listarExercicios': 'financas:ver',
  'contabilidade:fecharPeriodo': 'financas:fechar_periodo',
  'contabilidade:reabrirPeriodo': 'financas:periodo:reabrir',
  'contabilidade:abrirExercicio': 'financas:exercicio:abrir',
  'contabilidade:encerrarExercicio': 'financas:exercicio:encerrar',
  'contabilidade:arquivarEncerramento': 'financas:exercicio:encerrar',
  'contabilidade:reabrirExercicio': 'financas:exercicio:reabrir',
  'contabilidade:encerrarExercicioDefinitivo': 'financas:exercicio:encerrar-definitivo',
  'contabilidade:aplicarResultado': 'financas:exercicio:aplicar-resultado',
  'contabilidade:anularAplicacaoResultado': 'financas:exercicio:aplicar-resultado',
  'contabilidade:obterCalendarioContabilistico': 'financas:leitura',
  'contabilidade:atualizarCalendarioContabilistico': 'financas:configurar',
  'contabilidade:procurarContasLancamentoAction': 'financas:leitura',
  'contabilidade:procurarContasMaeAction': 'financas:leitura',
  // ── faturacao.actions.ts ──
  'faturacao:criarSerieDocumento': 'faturacao:series:escrita',
  'faturacao:editarSerieDocumento': 'faturacao:series:escrita',
  'faturacao:activarSerieDocumento': 'faturacao:series:escrita',
  'faturacao:desactivarSerieDocumento': 'faturacao:series:escrita',
  'faturacao:eliminarSerieDocumento': 'faturacao:series:escrita',
  'faturacao:criarSeriesAnoSeguinte': 'faturacao:series:escrita',
  'faturacao:listarSeriesDocumento': 'faturacao:leitura',
  'faturacao:emitirFatura': 'faturacao:fatura:emitir',
  'faturacao:listarFaturas': 'faturacao:leitura',
  'faturacao:obterFatura': 'faturacao:leitura',
  'faturacao:registarPagamentoFatura': 'faturacao:fatura:pagar',
  'faturacao:marcarFaturaVencida': 'faturacao:fatura:gerir',
  'faturacao:emitirNotaCredito': 'faturacao:nc:emitir',
  'faturacao:procurarFaturasParaNotaCredito': 'faturacao:nc:emitir',
  'faturacao:listarNotasCredito': 'faturacao:leitura',
  'faturacao:obterNotaCredito': 'faturacao:leitura',
  'faturacao:liquidarNotaCredito': 'faturacao:nc:liquidar',
  'faturacao:cancelarNotaCredito': 'faturacao:nc:cancelar',
  'faturacao:emitirNotaDebito': 'faturacao:nd:emitir',
  'faturacao:procurarFaturasParaNotaDebito': 'faturacao:nd:emitir',
  'faturacao:procurarContasCreditoNotaDebito': 'faturacao:nd:emitir',
  'faturacao:listarNotasDebito': 'faturacao:leitura',
  'faturacao:obterNotaDebito': 'faturacao:leitura',
  'faturacao:liquidarNotaDebito': 'faturacao:nd:liquidar',
  'faturacao:cancelarNotaDebito': 'faturacao:nd:cancelar',
  'faturacao:criarProforma': 'faturacao:proforma:criar',
  'faturacao:enviarProforma': 'faturacao:proforma:gerir',
  'faturacao:aceitarProforma': 'faturacao:proforma:gerir',
  'faturacao:converterProformaEmFatura': 'faturacao:proforma:converter',
  'faturacao:cancelarProforma': 'faturacao:proforma:cancelar',
  'faturacao:listarProformas': 'faturacao:leitura',
  'faturacao:criarCotacaoComercial': 'faturacao:cotacao:criar',
  'faturacao:enviarCotacaoComercial': 'faturacao:cotacao:gerir',
  'faturacao:aceitarCotacaoComercial': 'faturacao:cotacao:gerir',
  'faturacao:rejeitarCotacaoComercial': 'faturacao:cotacao:gerir',
  'faturacao:cancelarCotacaoComercial': 'faturacao:cotacao:gerir',
  'faturacao:converterCotacaoEmProforma': 'faturacao:cotacao:converter',
  'faturacao:listarCotacoesComerciais': 'faturacao:leitura',
  // ── financas-inventario.actions.ts ──
  'financas-inventario:preverRegularizacaoAction': 'financas:ver',
  'financas-inventario:regularizarInventarioAction': 'financas:fechar_periodo',
  'financas-inventario:estornarRegularizacaoAction': 'financas:fechar_periodo',
  'financas-inventario:definirSistemaInventarioAction': 'financas:fechar_periodo',
  // ── financas-iva.actions.ts ──
  'financas-iva:apurarIvaAction': 'financas:iva:apurar',
  'financas-iva:estornarApuramentoAction': 'financas:iva:apurar',
  'financas-iva:marcarDeclaradoAction': 'financas:iva:declarar',
  'financas-iva:obterApuramentoAction': 'financas:iva:mapas',
  // ── fluxo-caixa.actions.ts ──
  'fluxo-caixa:gerarDFCAction': 'financas:fluxo-caixa:leitura',
  'fluxo-caixa:mapearContaAction': 'financas:fluxo-caixa:configurar',
  'fluxo-caixa:desmapearContaAction': 'financas:fluxo-caixa:configurar',
  'fluxo-caixa:criarRubricaAction': 'financas:fluxo-caixa:configurar',
  'fluxo-caixa:editarRubricaAction': 'financas:fluxo-caixa:configurar',
  'fluxo-caixa:eliminarRubricaAction': 'financas:fluxo-caixa:configurar',
  'fluxo-caixa:definirContasCaixaAction': 'financas:fluxo-caixa:configurar',
  'fluxo-caixa:validarVersaoAction': 'financas:fluxo-caixa:validar',
  'fluxo-caixa:procurarContasDFCAction': 'financas:fluxo-caixa:configurar',
  // ── fornecedores.actions.ts ──
  'fornecedores:criarFornecedorAction': 'fornecedores:criar',
  'fornecedores:actualizarFornecedorAction': 'fornecedores:editar',
  'fornecedores:arquivarFornecedorAction': 'fornecedores:arquivar',
  'fornecedores:reactivarFornecedorAction': 'fornecedores:arquivar',
  'fornecedores:adicionarContactoFornecedorAction': 'fornecedores:editar',
  'fornecedores:actualizarContactoFornecedorAction': 'fornecedores:editar',
  'fornecedores:removerContactoFornecedorAction': 'fornecedores:editar',
  'fornecedores:adicionarDocumentoFornecedorAction': 'fornecedores:editar',
  'fornecedores:removerDocumentoFornecedorAction': 'fornecedores:editar',
  'fornecedores:registarAvaliacaoFornecedorAction': 'fornecedores:avaliar',
  'fornecedores:procurarFornecedoresAction': 'fornecedores:ver',
  'fornecedores:criarContaPagarAction': 'compras:conta-pagar:criar',
  'fornecedores:cancelarContaPagarAction': 'compras:conta-pagar:cancelar',
  'fornecedores:registarPagamentoAction': 'compras:pagamento:registar',
  // ── inventario.actions.ts ──
  'inventario:criarCategoriaProdutoAction': 'produtos:write',
  'inventario:actualizarCategoriaProdutoAction': 'produtos:write',
  'inventario:arquivarCategoriaProdutoAction': 'produtos:write',
  'inventario:criarProdutoAction': 'produtos:write',
  'inventario:actualizarProdutoAction': 'produtos:write',
  'inventario:arquivarProdutoAction': 'produtos:write',
  'inventario:criarVarianteProdutoAction': 'produtos:write',
  'inventario:actualizarVarianteProdutoAction': 'produtos:write',
  'inventario:removerVarianteProdutoAction': 'produtos:write',
  'inventario:criarLocalizacaoAction': 'inventario:write',
  'inventario:actualizarLocalizacaoAction': 'inventario:write',
  'inventario:desactivarLocalizacaoAction': 'inventario:write',
  'inventario:registarEntradaStockAction': 'inventario:write',
  'inventario:registarBaixaStockAction': 'inventario:write',
  'inventario:registarTransferenciaStockAction': 'inventario:write',
  'inventario:criarCategoriaAtivoAction': 'ativos:write',
  'inventario:actualizarCategoriaAtivoAction': 'ativos:write',
  'inventario:criarAtivoAction': 'ativos:write',
  'inventario:actualizarAtivoAction': 'ativos:write',
  'inventario:transitarEstadoAtivoAction': 'ativos:write',
  'inventario:arquivarAtivoAction': 'ativos:write',
  'inventario:adicionarDocumentoAtivoAction': 'ativos:write',
  'inventario:removerDocumentoAtivoAction': 'ativos:write',
  'inventario:registarMovimentacaoAtivoAction': 'ativos:write',
  'inventario:procurarLocalizacoesDestinoAction': 'ativos:read',
  'inventario:procurarResponsaveisAtivoAction': 'ativos:read',
  'inventario:confirmarMovimentacaoAtivoAction': 'ativos:write',
  'inventario:criarManutencaoAction': 'ativos:write',
  'inventario:actualizarManutencaoAction': 'ativos:write',
  'inventario:transitarStatusManutencaoAction': 'ativos:write',
  'inventario:calcularPlanoAmortizacaoAction': 'ativos:read',
  'inventario:processarAmortizacaoMensalAction': 'ativos:admin',
  'inventario:processarAmortizacaoTenantAction': 'ativos:admin',
  'inventario:registarAbateAtivoAction': 'ativos:admin',
  'inventario:criarInventarioFisicoAction': 'inventario:write',
  'inventario:actualizarInventarioFisicoAction': 'inventario:write',
  'inventario:transitarStatusInventarioFisicoAction': 'inventario:write',
  'inventario:adicionarMembroInventarioAction': 'inventario:write',
  'inventario:registarContagemAction': 'inventario:write',
  'inventario:justificarDiscrepanciaAction': 'inventario:write',
  'inventario:reconciliarInventarioAction': 'inventario:admin',
  'inventario:abrirContagemAction': 'inventario:contagens:abrir',
  'inventario:registarContagemItemAction': 'inventario:contagens:registar',
  'inventario:justificarItemContagemAction': 'inventario:contagens:justificar',
  'inventario:reconciliarContagemAction': 'inventario:contagens:reconciliar',
  'inventario:concluirContagemAction': 'inventario:contagens:concluir',
  'inventario:cancelarContagemAction': 'inventario:contagens:cancelar',
  // ── modulos.actions.ts ──
  'modulos:configurarModulo': 'core_tenancy:modulos:configurar',
  // ── notificacoes.actions.ts ──
  'notificacoes:marcarNotificacaoLida': 'modulo:NUCLEO',
  'notificacoes:marcarTodasNotificacoesLidas': 'modulo:NUCLEO',
  'notificacoes:actualizarPreferenciaNotificacao': 'modulo:NUCLEO',
  // ── onboarding.actions.ts ──
  'onboarding:iniciarCheckout': 'assinatura:gerir',
  'onboarding:abrirPortalCliente': 'assinatura:gerir',
  'onboarding:cancelarSubscricao': 'assinatura:gerir',
  // ── payroll.actions.ts ──
  'payroll:processarFolhaMesAction': 'rh:payroll:processar',
  'payroll:marcarProcessadaAction': 'rh:payroll:processar',
  'payroll:marcarPagaAction': 'rh:payroll:pagar',
  'payroll:cancelarFolhaAction': 'rh:payroll:cancelar',
  'payroll:recalcularPayrollAction': 'rh:payroll:processar',
  'payroll:ajustarLinhaManualAction': 'rh:payroll:processar',
  'payroll:listarPayrollsAction': 'rh:payroll:read',
  'payroll:criarTabelaINSSAction': 'rh:payroll:tabelas',
  'payroll:criarEscaloesIRPSAction': 'rh:payroll:tabelas',
  'payroll:listarTabelasINSSAction': 'rh:payroll:tabelas',
  'payroll:listarEscaloesIRPSAction': 'rh:payroll:tabelas',
  // ── plataforma-planos.actions.ts ──
  'plataforma-planos:listarPlanosAdmin': 'plataforma',
  'plataforma-planos:criarPlano': 'plataforma',
  'plataforma-planos:actualizarPlano': 'plataforma',
  'plataforma-planos:arquivarPlano': 'plataforma',
  'plataforma-planos:desarquivarPlano': 'plataforma',
  'plataforma-planos:apagarPlano': 'plataforma',
  'plataforma-planos:definirModulosDoPlano': 'plataforma',
  // ── plataforma.actions.ts ──
  'plataforma:criarTenant': 'plataforma',
  'plataforma:actualizarTenant': 'plataforma',
  'plataforma:desactivarTenant': 'plataforma',
  'plataforma:reactivarTenant': 'plataforma',
  'plataforma:actualizarConfiguracaoFiscal': 'core_tenancy:configurar',
  'plataforma:actualizarDadosEmpresa': 'core_tenancy:configurar',
  'plataforma:criarUtilizador': 'admin:gerir_utilizadores',
  'plataforma:reporPalavraPasse': 'admin:gerir_utilizadores',
  'plataforma:reenviarConvite': 'admin:gerir_utilizadores',
  'plataforma:actualizarUtilizador': 'admin:gerir_utilizadores',
  'plataforma:desactivarUtilizador': 'admin:gerir_utilizadores',
  'plataforma:reactivarUtilizador': 'admin:gerir_utilizadores',
  'plataforma:atribuirRoles': 'admin:gerir_utilizadores',
  'plataforma:criarRole': 'admin:gerir_roles',
  'plataforma:actualizarRole': 'admin:gerir_roles',
  'plataforma:removerRole': 'admin:gerir_roles',
  // ── producao.actions.ts ──
  'producao:criarCentroTrabalhoAction': 'producao:centros:create',
  'producao:actualizarCentroTrabalhoAction': 'producao:centros:update',
  'producao:criarEstruturaProdutoAction': 'producao:bom:create',
  'producao:actualizarEstruturaProdutoAction': 'producao:bom:update',
  'producao:adicionarComponenteBOMAction': 'producao:bom:update',
  'producao:removerComponenteBOMAction': 'producao:bom:update',
  'producao:transitarStatusBOMAction': 'producao:bom:update',
  'producao:listarEstruturasProdutoAction': 'producao:bom:read',
  'producao:explodirBOMAction': 'producao:bom:read',
  'producao:criarRoteiroAction': 'producao:roteiros:create',
  'producao:actualizarRoteiroAction': 'producao:roteiros:update',
  'producao:transitarStatusRoteiroAction': 'producao:roteiros:update',
  'producao:listarRoteirosAction': 'producao:roteiros:read',
  'producao:criarOrdemProducaoAction': 'producao:ordens:create',
  'producao:actualizarOrdemProducaoAction': 'producao:ordens:update',
  'producao:transitarStatusOrdemProducaoAction': 'producao:ordens:update',
  'producao:aprovarQualidadeOrdemAction': 'producao:ordens:update',
  'producao:reprovarQualidadeOrdemAction': 'producao:ordens:update',
  'producao:registarConsumoOrdemAction': 'producao:ordens:update',
  'producao:procurarMateriaisConsumoAction': 'producao:ordens:update',
  'producao:transitarOperacaoOrdemAction': 'producao:ordens:update',
  'producao:listarOrdensProducaoAction': 'producao:ordens:read',
  'producao:cancelarOrdemProducao': 'producao:anular',
  // ── projetos.actions.ts ──
  'projetos:criarEquipaAction': 'projetos:equipas:create',
  'projetos:actualizarEquipaAction': 'projetos:equipas:update',
  'projetos:adicionarMembroEquipaAction': 'projetos:equipas:update',
  'projetos:criarProjetoAction': 'projetos:create',
  'projetos:actualizarProjetoAction': 'projetos:update',
  'projetos:transitarStatusProjetoAction': 'projetos:update',
  'projetos:listarProjetosAction': 'projetos:read',
  'projetos:procurarProjetosAction': 'projetos:read',
  'projetos:criarTarefaAction': 'projetos:tarefas:create',
  'projetos:actualizarTarefaAction': 'projetos:tarefas:update',
  'projetos:transitarStatusTarefaAction': 'projetos:tarefas:update',
  'projetos:reordenarTarefaAction': 'projetos:tarefas:update',
  'projetos:listarTarefasAction': 'projetos:tarefas:read',
  'projetos:registarTimesheetAction': 'projetos:timesheets:create',
  'projetos:aprovarTimesheetAction': 'projetos:timesheets:aprovar',
  'projetos:rejeitarTimesheetAction': 'projetos:timesheets:aprovar',
  'projetos:listarTimesheetsAction': 'projetos:timesheets:read',
  'projetos:criarMarcoAction': 'projetos:marcos:create',
  'projetos:transitarStatusMarcoAction': 'projetos:marcos:update',
  'projetos:criarOrcamentoProjetoAction': 'projetos:orcamentos:create',
  'projetos:transitarStatusOrcamentoAction': 'projetos:orcamentos:update',
  'projetos:criarRiscoAction': 'projetos:riscos:create',
  'projetos:actualizarRiscoAction': 'projetos:riscos:update',
  'projetos:transitarStatusRiscoAction': 'projetos:riscos:update',
  'projetos:listarRiscosAction': 'projetos:riscos:read',
  'projetos:criarRegistoQualidadeAction': 'projetos:qualidade:create',
  'projetos:actualizarRegistoQualidadeAction': 'projetos:qualidade:update',
  'projetos:transitarStatusQualidadeAction': 'projetos:qualidade:update',
  'projetos:listarQualidadeAction': 'projetos:qualidade:read',
  'projetos:registarComunicacaoAction': 'projetos:comunicacoes:create',
  'projetos:listarComunicacoesAction': 'projetos:comunicacoes:read',
  'projetos:actualizarConfiguracaoProjetoAction': 'projetos:config:update',
  // ── reconciliacao.actions.ts ──
  'reconciliacao:importarExtractoAction': 'financas:banca:reconciliacao',
  'reconciliacao:executarReconciliacaoAction': 'financas:banca:reconciliacao',
  'reconciliacao:abrirPeriodoAction': 'financas:banca:reconciliacao',
  'reconciliacao:fecharPeriodoAction': 'financas:banca:reconciliacao',
  'reconciliacao:cancelarPeriodoAction': 'financas:banca:reconciliacao',
  'reconciliacao:confirmarCorrespondenciasAction': 'financas:banca:reconciliacao',
  'reconciliacao:reconciliarManualmenteAction': 'financas:banca:reconciliacao',
  'reconciliacao:reverterCorrespondenciaAction': 'financas:banca:reconciliacao',
  'reconciliacao:definirIgnoradoAction': 'financas:banca:reconciliacao',
  'reconciliacao:obterMapaFechoAction': 'financas:banca:reconciliacao',
  'reconciliacao:sugerirLancamentoAction': 'financas:banca:reconciliacao',
  'reconciliacao:criarRegraSugestaoAction': 'financas:banca:reconciliacao',
  'reconciliacao:editarRegraSugestaoAction': 'financas:banca:reconciliacao',
  'reconciliacao:activarRegraSugestaoAction': 'financas:banca:reconciliacao',
  'reconciliacao:desactivarRegraSugestaoAction': 'financas:banca:reconciliacao',
  'reconciliacao:procurarContrapartidaRegraAction': 'financas:banca:reconciliacao',
  // ── recrutamento.actions.ts ──
  'recrutamento:criarVagaAction': 'rh:recrutamento:vagas:create',
  'recrutamento:actualizarVagaAction': 'rh:recrutamento:vagas:update',
  'recrutamento:transitarStatusVagaAction': 'rh:recrutamento:vagas:update',
  'recrutamento:listarVagasAction': 'rh:recrutamento:read',
  'recrutamento:criarCandidatoAction': 'rh:recrutamento:candidatos:create',
  'recrutamento:actualizarCandidatoAction': 'rh:recrutamento:candidatos:update',
  // #750 — irreversível: permissão própria, que de origem só o ADMIN tem (não a de editar).
  'recrutamento:anonimizarCandidatoAction': 'rh:recrutamento:candidatos:delete',
  'recrutamento:listarCandidatosAction': 'rh:recrutamento:read',
  'recrutamento:candidatarAction': 'rh:recrutamento:candidaturas:create',
  'recrutamento:moverEtapaAction': 'rh:recrutamento:candidaturas:update',
  'recrutamento:moverPosicaoKanbanAction': 'rh:recrutamento:candidaturas:update',
  'recrutamento:registarEntrevistaAction': 'rh:recrutamento:entrevistas:create',
  'recrutamento:admitirAction': 'rh:recrutamento:admitir',
  // ── rh.actions.ts ──
  'rh:criarColaboradorAction': 'rh:colaboradores:create',
  'rh:actualizarColaboradorAction': 'rh:colaboradores:update',
  'rh:transitarStatusColaboradorAction': 'rh:colaboradores:update',
  'rh:arquivarColaboradorAction': 'rh:colaboradores:delete',
  'rh:adicionarDocumentoColaboradorAction': 'rh:colaboradores:update',
  // #750 — apaga o ficheiro: a permissão de arquivar (só ADMIN), não a de carregar.
  'rh:removerDocumentoColaboradorAction': 'rh:colaboradores:delete',
  'rh:listarColaboradoresAction': 'rh:colaboradores:read',
  'rh:procurarColaboradoresAction': 'rh:colaboradores:read',
  'rh:iniciarPeriodoFeriasAction': 'rh:ferias:create',
  'rh:solicitarFeriasAction': 'rh:ferias:solicitar',
  'rh:aprovarFeriasAction': 'rh:ferias:aprovar',
  'rh:cancelarSolicitacaoFeriasAction': 'rh:ferias:solicitar',
  'rh:registarAusenciaAction': 'rh:ausencias:create',
  'rh:aprovarAusenciaAction': 'rh:ausencias:aprovar',
  'rh:rejeitarAusenciaAction': 'rh:ausencias:aprovar',
  'rh:registarAssiduidadeAction': 'rh:assiduidade:create',
  'rh:listarAssiduidadeAction': 'rh:assiduidade:read',
  'rh:criarAvaliacaoAction': 'rh:avaliacoes:create',
  'rh:actualizarAvaliacaoAction': 'rh:avaliacoes:update',
  'rh:transitarStatusAvaliacaoAction': 'rh:avaliacoes:update',
  'rh:criarFormacaoAction': 'rh:formacoes:create',
  'rh:actualizarFormacaoAction': 'rh:formacoes:update',
  'rh:transitarStatusFormacaoAction': 'rh:formacoes:update',
  'rh:inscreverColaboradorFormacaoAction': 'rh:formacoes:update',
  // ── servicos.actions.ts ──
  'servicos:criarCategoriaServicoAction': 'servicos:configurar',
  'servicos:actualizarCategoriaServicoAction': 'servicos:configurar',
  'servicos:criarServicoAction': 'servicos:criar',
  'servicos:actualizarServicoAction': 'servicos:editar',
  'servicos:arquivarServicoAction': 'servicos:arquivar',
  'servicos:criarTecnicoServicoAction': 'servicos:tecnicos:criar',
  'servicos:actualizarTecnicoServicoAction': 'servicos:tecnicos:editar',
  'servicos:criarAgendamentoAction': 'servicos:agendamento:criar',
  'servicos:actualizarAgendamentoAction': 'servicos:agendamento:editar',
  'servicos:transitarAgendamentoAction': 'servicos:agendamento:transitar',
  'servicos:registarAvaliacaoServicoAction': 'servicos:avaliar',
  'servicos:criarContratoServicoAction': 'servicos:contrato:criar',
  'servicos:actualizarContratoServicoAction': 'servicos:contrato:editar',
  'servicos:renovarContratoServicoAction': 'servicos:contrato:renovar',
  // ── tesouraria.actions.ts ──
  'tesouraria:projetarTesourariaAction': 'financas:tesouraria:leitura',
  'tesouraria:listarCompromissosAction': 'financas:tesouraria:leitura',
  'tesouraria:obterCompromissoAction': 'financas:tesouraria:leitura',
  'tesouraria:criarCompromissoAction': 'financas:tesouraria:escrita',
  'tesouraria:atualizarCompromissoAction': 'financas:tesouraria:escrita',
  'tesouraria:eliminarCompromissoAction': 'financas:tesouraria:escrita',
  // ── tickets.actions.ts ──
  'tickets:criarTicketAction': 'tickets:criar',
  'tickets:atualizarTicketAction': 'tickets:editar',
  'tickets:transitarTicketAction': 'tickets:transitar',
  'tickets:atribuirTicketAction': 'tickets:atribuir',
  'tickets:procurarAgentesTicketAction': 'tickets:atribuir',
  'tickets:adicionarComentarioTicketAction': 'tickets:comentar',
  'tickets:avaliarTicketAction': 'tickets:avaliar',
  'tickets:listarTicketsAction': 'tickets:listar',
  'tickets:criarCategoriaTicketAction': 'tickets:categoria:criar',
  'tickets:atualizarCategoriaTicketAction': 'tickets:categoria:editar',
  'tickets:criarEquipeSuporteAction': 'tickets:equipe:criar',
  'tickets:atualizarEquipeSuporteAction': 'tickets:equipe:editar',
  'tickets:criarArtigoBaseConhecimentoAction': 'tickets:base-conhecimento:criar',
  'tickets:atualizarArtigoBaseConhecimentoAction': 'tickets:base-conhecimento:editar',
  'tickets:listarArtigosBaseConhecimentoAction': 'tickets:base-conhecimento:listar',
  // ── transporte.actions.ts ──
  'transporte:criarViaturaAction': 'transporte:viatura:criar',
  'transporte:atualizarViaturaAction': 'transporte:viatura:editar',
  'transporte:transitarViaturaAction': 'transporte:viatura:transitar',
  'transporte:adicionarDocumentoViaturaAction': 'transporte:viatura:documentos',
  'transporte:registarManutencaoViaturaAction': 'transporte:viatura:manutencao',
  'transporte:registarChecklistAction': 'transporte:viatura:checklist',
  'transporte:listarViaturasAction': 'transporte:viatura:listar',
  'transporte:criarMotoristaAction': 'transporte:motorista:criar',
  'transporte:atualizarMotoristaAction': 'transporte:motorista:editar',
  'transporte:atualizarDisponibilidadeAction': 'transporte:motorista:disponibilidade',
  'transporte:adicionarDocumentoMotoristaAction': 'transporte:motorista:documentos',
  'transporte:listarMotoristasAction': 'transporte:motorista:listar',
  'transporte:criarAtividadeAction': 'transporte:atividade:criar',
  'transporte:atualizarAtividadeAction': 'transporte:atividade:editar',
  'transporte:transitarAtividadeAction': 'transporte:atividade:transitar',
  'transporte:listarAtividadesAction': 'transporte:atividade:listar',
  'transporte:criarRotaAction': 'transporte:rota:criar',
  'transporte:atualizarRotaAction': 'transporte:rota:editar',
  'transporte:transitarRotaAction': 'transporte:rota:transitar',
  'transporte:atribuirRecursosRotaAction': 'transporte:rota:editar',
  'transporte:listarRotasAction': 'transporte:rota:listar',
  'transporte:criarEntregaAction': 'transporte:entrega:criar',
  'transporte:atualizarEntregaAction': 'transporte:entrega:editar',
  'transporte:transitarEntregaAction': 'transporte:entrega:transitar',
  'transporte:registarProvaEntregaAction': 'transporte:entrega:comprovante',
  'transporte:atribuirRecursosEntregaAction': 'transporte:entrega:editar',
  'transporte:listarEntregasAction': 'transporte:entrega:listar',
  'transporte:registarAbastecimentoAction': 'transporte:abastecimento:criar',
  'transporte:listarAbastecimentosAction': 'transporte:abastecimento:listar',
  // ── vendas.actions.ts ──
  'vendas:criarVenda': 'pos:operar', // #720: decisão humana — a venda POS exige a permissão do ecrã /pos
  'vendas:atualizarVenda': 'vendas:editar',
  'vendas:transitarVendaAction': 'vendas:editar',
  'vendas:cancelarVenda': 'vendas:cancelar',
  'vendas:anularVenda': 'vendas:cancelar',
  'vendas:abrirSessaoPOS': 'pos:operar',
  'vendas:fecharSessaoPOS': 'pos:operar',
  'vendas:suspenderSessaoPOS': 'pos:operar',
  'vendas:retomarSessaoPOS': 'pos:operar',
  'vendas:procurarVendedores': 'vendas:vendedores:ver',
  'vendas:procurarCategoriasProduto': 'produtos:ver', // #861: categoria da regra POR_CATEGORIA
  'vendas:procurarProdutos': 'produtos:ver',
  'vendas:procurarProdutosPOS': 'pos:operar',
  'vendas:procurarVendas': 'vendas:ver',
  'vendas:obterLinhasDevolviveis': 'vendas:ver',
  'vendas:criarEncomenda': 'vendas:encomendas:criar',
  'vendas:atualizarEncomenda': 'vendas:encomendas:editar',
  'vendas:transitarEncomenda': 'vendas:encomendas:confirmar',
  'vendas:confirmarEncomenda': 'vendas:encomendas:confirmar',
  'vendas:converterEncomendaEmVendaACredito': 'vendas:encomendas:converter',
  'vendas:converterEncomendaEmVenda': 'vendas:encomendas:converter',
  'vendas:cancelarEncomenda': 'vendas:encomendas:cancelar',
  'vendas:criarDevolucao': 'vendas:devolucoes:criar',
  'vendas:aprovarDevolucao': 'vendas:devolucoes:aprovar',
  'vendas:processarDevolucao': 'vendas:devolucoes:processar',
  'vendas:rejeitarDevolucao': 'vendas:devolucoes:rejeitar',
  'vendas:criarTroca': 'vendas:trocas:criar',
  'vendas:criarVendedor': 'vendas:vendedores:criar',
  'vendas:atualizarVendedor': 'vendas:vendedores:editar',
  'vendas:desativarVendedor': 'vendas:vendedores:excluir',
  'vendas:excluirVendedor': 'vendas:vendedores:excluir',
  // ── verificacao-email.actions.ts ──
  'verificacao-email:reenviarVerificacaoEmail': 'modulo:NUCLEO',
};

/**
 * Server Actions fora de `src/server/actions/` (`'use server'` noutro sítio) — não passam pelo
 * `createSafeAction` DE PROPÓSITO: correm sem sessão (registo público, entrar, recuperar e mudar
 * a palavra-passe), e cada ficheiro diz porquê no cabeçalho. Lista fechada: uma nova fora do
 * pipeline é uma decisão de segurança, não um efeito lateral.
 */
const PUBLICAS_FORA_DO_PIPELINE: string[] = [
  'src/app/(auth)/auth/login/actions.ts:entrarComPalavraPasse',
  'src/app/(auth)/auth/mudar-palavra-passe/actions.ts:mudarPalavraPasse',
  'src/app/(auth)/auth/recuperar/actions.ts:pedirRecuperacaoPalavraPasse',
  'src/app/registo/actions.ts:registarTenantPublico',
];

// O mesmo recorte do `scripts/gate-leitura.mjs` e do `leitura-excepcoes-33.test.ts`.
const BLOCO = /export const (\w+)\s*=\s*createSafeAction\(\{([\s\S]*?)\n\}\);/g;
const RAIZ = process.cwd();
const DIR_ACTIONS = join(RAIZ, 'src', 'server', 'actions');

const semComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

interface Leitura {
  tabela: Record<string, string>;
  /** Formas que o recorte não sabe ler com confiança — cada uma tem de ser decidida. */
  problemas: string[];
}

function lerDeclaracoes(): Leitura {
  const tabela: Record<string, string> = {};
  const problemas: string[] = [];

  for (const f of readdirSync(DIR_ACTIONS).filter((n) => n.endsWith('.ts')).sort()) {
    const fonte = readFileSync(join(DIR_ACTIONS, f), 'utf8');
    const codigo = semComentarios(fonte);
    const prefixo = f.replace(/\.actions\.ts$|\.ts$/, '');
    const constantes = Object.fromEntries(
      [...fonte.matchAll(/^const (\w+)\s*=\s*'([^']+)';$/gm)].map((m) => [m[1], m[2]]),
    );

    const blocos = [...fonte.matchAll(BLOCO)];
    const nomesBloco = new Set(blocos.map((b) => b[1]));

    // 1. Cada `export` (que não seja só de tipo) é um bloco `createSafeAction`.
    for (const linha of codigo.match(/^export\b.*$/gm) ?? []) {
      if (/^export\s+(type|interface)\b/.test(linha)) continue;
      const nome = linha.match(/^export\s+(?:async\s+)?(?:const|let|var|function|class)\s+(\w+)/)?.[1];
      if (!nome || !nomesBloco.has(nome)) {
        problemas.push(`${f}: exportação fora do molde \`export const X = createSafeAction({…\\n});\` → ${linha.trim()}`);
      }
    }

    // 2. Nenhuma chamada a `createSafeAction(` fora de um bloco reconhecido.
    const chamadas = (codigo.match(/\bcreateSafeAction\s*(?:<[^>]*>)?\s*\(/g) ?? []).length;
    if (chamadas !== blocos.length) {
      problemas.push(`${f}: ${chamadas} chamadas a createSafeAction, ${blocos.length} blocos reconhecidos`);
    }

    // 3. Opções legíveis: sem spread, `permission:` só no nível de topo e com valor literal.
    for (const [, nome, corpo] of blocos) {
      const chave = `${prefixo}:${nome}`;
      if (/^\s{2}\.\.\./m.test(corpo)) problemas.push(`${chave}: spread nas opções pode esconder a permissão`);
      const todas = (corpo.match(/\bpermission\s*:/g) ?? []).length;
      const topo = [...corpo.matchAll(/^ {2}permission:\s*(.+?),?\s*$/gm)].map((m) => m[1]);
      if (todas !== topo.length || topo.length > 1) {
        problemas.push(`${chave}: \`permission:\` fora do nível de topo ou repetida`);
      }

      const partes: string[] = [];
      if (topo.length === 1) {
        const v = topo[0];
        const literal = v.match(/^'([^']+)'$/)?.[1];
        const resolvida = literal ?? (/^\w+$/.test(v) ? constantes[v] : undefined);
        if (resolvida === undefined) problemas.push(`${chave}: permissão não resolvível pelo código-fonte → ${v}`);
        else partes.push(resolvida);
      }
      for (const v of [...corpo.matchAll(/^ {2}modulo:\s*(.+?),?\s*$/gm)].map((m) => m[1])) {
        const literal = v.match(/^'([^']+)'$/)?.[1];
        if (literal === undefined) problemas.push(`${chave}: módulo não literal → ${v}`);
        else partes.push(`modulo:${literal}`);
      }
      if (/^ {2}plataforma:\s*true\b/m.test(corpo)) partes.push('plataforma');
      else if (/\bplataforma\s*:/.test(corpo) && !/^ {2}plataforma:\s*false\b/m.test(corpo)) {
        problemas.push(`${chave}: \`plataforma:\` com valor não literal`);
      }

      if (chave in tabela) problemas.push(`${chave}: action repetida`);
      tabela[chave] = partes.length ? partes.join(' + ') : 'SEM_DECLARACAO';
    }
  }
  return { tabela, problemas };
}

/** Actions exportadas de módulos `'use server'` FORA de `src/server/actions/`. */
function actionsForaDoPipeline(): string[] {
  const achadas: string[] = [];
  const src = join(RAIZ, 'src');
  for (const rel of readdirSync(src, { recursive: true }) as string[]) {
    if (!/\.tsx?$/.test(rel) || rel.includes('__tests__')) continue;
    const caminho = join(src, rel);
    if (caminho.startsWith(DIR_ACTIONS)) continue;
    const fonte = readFileSync(caminho, 'utf8');
    if (!/^\s*['"]use server['"];?\s*$/m.test(fonte.split('\n').slice(0, 5).join('\n'))) continue;
    for (const m of semComentarios(fonte).matchAll(/^export\s+(?:async\s+)?(?:const|let|var|function)\s+(\w+)/gm)) {
      achadas.push(`${relative(RAIZ, caminho)}:${m[1]}`);
    }
  }
  return achadas.sort();
}

describe('#720 — cada Server Action declara a permissão aprovada', () => {
  const { tabela, problemas } = lerDeclaracoes();

  it('o recorte lê todas as actions com confiança (nenhuma forma por decidir)', () => {
    expect(problemas).toEqual([]);
  });

  it('o recorte não passa por estar vazio', () => {
    expect(Object.keys(tabela).length).toBeGreaterThan(400);
  });

  it('nenhuma action nova fora da tabela aprovada', () => {
    // A MAIS: decide a permissão e acrescenta-a à APROVADO — é revisão de RBAC.
    const novas = Object.keys(tabela).filter((k) => !(k in APROVADO)).map((k) => `${k} → ${tabela[k]}`);
    expect(novas).toEqual([]);
  });

  it('nenhuma action aprovada desapareceu', () => {
    // A MENOS: se foi removida ou renomeada de propósito, tira-a (ou renomeia-a) na APROVADO.
    const desaparecidas = Object.keys(APROVADO).filter((k) => !(k in tabela));
    expect(desaparecidas).toEqual([]);
  });

  it('a declaração de cada action é a aprovada', () => {
    const mudadas = Object.keys(APROVADO)
      .filter((k) => k in tabela && tabela[k] !== APROVADO[k])
      .map((k) => `${k}: aprovado ${APROVADO[k]} → código ${tabela[k]}`);
    expect(mudadas).toEqual([]);
  });
});

describe('#720 — cada permissão aprovada existe no catálogo', () => {
  const catalogo = new Set(PERMISSIONS.map((p) => p.code));
  const partes = Object.entries(APROVADO).flatMap(([k, v]) => v.split(' + ').map((p) => [k, p] as const));

  it('cada `permission` está em `prisma/seed/rbac.ts` (PERMISSIONS)', () => {
    const fora = partes
      .filter(([, p]) => !p.startsWith('modulo:') && p !== 'plataforma' && p !== 'SEM_DECLARACAO')
      .filter(([, p]) => !catalogo.has(p))
      .map(([k, p]) => `${k} → ${p}`);
    expect(fora).toEqual([]);
  });

  it('cada `modulo` declarado existe no catálogo de módulos', () => {
    const fora = partes
      .filter(([, p]) => p.startsWith('modulo:') && !(p.slice('modulo:'.length) in MODULOS))
      .map(([k, p]) => `${k} → ${p}`);
    expect(fora).toEqual([]);
  });
});

describe('#720 — Server Actions fora do pipeline são uma lista fechada', () => {
  it('as únicas `use server` fora de src/server/actions são as públicas de autenticação/registo', () => {
    expect(actionsForaDoPipeline()).toEqual([...PUBLICAS_FORA_DO_PIPELINE].sort());
  });
});
