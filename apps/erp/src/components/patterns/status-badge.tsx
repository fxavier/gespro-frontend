'use client';

import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/**
 * Mapa único de status/prioridade de domínio para variante visual.
 * É o único mapa status→variante no sistema — proibido mapa local nos módulos.
 * Inclui todos os estados dos 7 domínios + prioridades (URGENTE/ALTA/MEDIA/BAIXA).
 */

type StatusVariant = 'default' | 'secondary' | 'success' | 'warning' | 'destructive' | 'info' | 'outline';

const STATUS_MAP: Record<string, StatusVariant> = {
  // Requisição de Compra
  RASCUNHO: 'secondary',
  PENDENTE: 'warning',
  EM_APROVACAO: 'info',
  APROVADA: 'success',
  REJEITADA: 'destructive',
  REPROVADA: 'destructive', // #166 — qualidade da ordem de produção
  CANCELADA: 'secondary',
  CONVERTIDA: 'default',

  // Cotação (RFQ)
  ENVIADA: 'info',
  RESPONDIDA: 'warning',
  ADJUDICADA: 'success',
  ACEITE: 'success',      // proforma/cotação aceites pelo cliente
  EXPIRADA: 'destructive', // validade ultrapassada = vencido
  VENCIDA: 'destructive',  // expirado/vencido = destructive em qualquer domínio

  // Pedido de Compra
  ENVIADO: 'info',
  CONFIRMADO: 'success',   // partilhado com Agendamento (mesmo valor)
  EM_TRANSITO: 'warning',
  RECEBIDO_PARCIAL: 'warning',
  RECEBIDO_TOTAL: 'success',
  FECHADO_EM_FALTA: 'secondary', // #567: terminal, recebido em parte
  CANCELADO: 'destructive',

  // Venda — WS C Comercial
  CONFIRMADA: 'success',
  EM_PREPARACAO: 'info',
  FATURADA: 'success',
  CONCLUIDA: 'success',
  DEVOLVIDA: 'warning',

  // Cliente — tipo (WS C)
  FISICA: 'secondary',
  JURIDICA: 'info',
  REVENDEDOR: 'default',

  // Cliente — categoria (WS C)
  VIP: 'success',
  REGULAR: 'secondary',
  NOVO: 'info',

  // Fornecedor
  ATIVO: 'success',
  INATIVO: 'secondary',
  SUSPENSO: 'destructive',

  // Tesouraria — CompromissoTesouraria (Spec 22): entrada a verde, saída a
  // vermelho, como o sinal do valor nos movimentos de caixa.
  ENTRADA: 'success',
  SAIDA: 'destructive',

  // Conta a Pagar / Pagamento
  ABERTA: 'warning',
  PARCIALMENTE_PAGA: 'info',
  PAGA: 'success',
  PROCESSANDO: 'info',
  CONCLUIDO: 'success',

  // Agendamento / Serviço
  EM_ANDAMENTO: 'info',
  CONCLUIDO_SERV: 'success',
  NAO_COMPARECEU: 'destructive',

  // Lançamento contabilístico (StatusLancamento) — faltavam os dois, e a
  // consequência era um «LANCADO» em bruto, com a variante por omissão, em
  // todas as listagens e detalhes da contabilidade.
  LANCADO: 'success',
  // Estornado não é erro: é a forma correcta de corrigir um documento
  // append-only. Fica neutro, como CANCELADA, e não a vermelho.
  ESTORNADO: 'secondary',
  // Rascunho anulado (#137): deitado fora, com motivo — terminal.
  ANULADO: 'destructive',

  // Apuramento de IVA (EstadoApuramentoIva — ADR-0034 §7)
  // ESTORNADO já definido acima com a mesma variante.
  APURADO: 'success',
  DECLARADO: 'info',   // diferente de APURADO: declarado à AT é informativo, não terminal

  // Regularização de inventário (EstadoRegularizacaoInventario — ADR-0042, #764)
  REGULARIZADA: 'success',
  ESTORNADA: 'secondary',

  // Exercício contabilístico (EstadoExercicio — ADR-0033 §1)
  // ABERTO e FECHADO já existem acima (Tickets) com variantes compatíveis.
  EM_ENCERRAMENTO: 'info',
  ENCERRADO_PROVISORIO: 'warning',
  ENCERRADO: 'secondary',

  // Faturação
  EMITIDA: 'info',
  LIQUIDADA: 'success',
  ANULADA: 'destructive',
  PROFORMA: 'secondary',

  // Inventário / Stock
  DISPONIVEL: 'success',
  INDISPONIVEL: 'destructive',
  BAIXO_STOCK: 'warning',

  // Contagem de Stock (Spec 05)
  EM_CONTAGEM: 'info',
  RECONCILIADA: 'warning',
  // CONCLUIDA já definida acima como 'success'
  // RASCUNHO já definido acima como 'secondary'
  // CANCELADA já definida acima como 'secondary'

  // Item de Contagem (Spec 05)
  CONTADO: 'info',
  AJUSTADO: 'success',
  // PENDENTE já definido acima como 'warning'
  // JUSTIFICADO fica sem entrada → 'outline' (fallback)

  // Produção
  PLANEJADO: 'secondary',
  EM_PRODUCAO: 'info',
  CONCLUIDO_PROD: 'success',
  SUSPENSO_PROD: 'warning',

  // RH / Payroll
  ACTIVO: 'success',
  INACTIVO: 'secondary',
  PERIODO_EXPERIMENTAL: 'warning',
  FERIAS: 'info',
  AFASTADO: 'warning',
  DESLIGADO: 'secondary',
  // ParticipanteFormacao — Spec 05 Wave 7 (CONFIRMADO/APROVADO já definidos acima)
  INSCRITO: 'info',
  PRESENTE: 'success',
  AUSENTE: 'secondary',
  REPROVADO: 'destructive',
  // Payroll — Spec 06 (PENDENTE/CANCELADO já definidos acima)
  PROCESSADO: 'info',
  PAGO: 'success',

  // Benefícios — spec 08
  TERMINADO: 'secondary',

  // Projecto
  NAO_INICIADO: 'secondary',
  EM_PROGRESSO: 'info',
  CONCLUIDO_PROJ: 'success',
  ATRASADO: 'destructive',
  PAUSADO: 'warning',

  // Transporte — Viatura
  EM_ACTIVIDADE: 'info',
  EM_MANUTENCAO: 'warning',
  INACTIVA: 'secondary',
  ABATIDA: 'outline',

  // Transporte — Atividade
  PLANEADA: 'secondary',
  EM_CURSO: 'info',
  SUSPENSA: 'warning',
  // CONCLUIDA already defined above (Venda WS-C) — same variant 'success'

  // Transporte — Rota
  ATIVA: 'success',
  PAUSADA: 'warning',

  // Transporte — Entrega
  AGENDADA: 'info',
  ENTREGUE: 'success',
  FALHADA: 'destructive',

  // Ticket — estados adicionais
  AGUARDANDO_CLIENTE: 'warning',
  AGUARDANDO_TERCEIRO: 'warning',

  // Ticket — prioridade NORMAL
  NORMAL: 'secondary',

  // Ticket
  ABERTO: 'warning',
  EM_ATENDIMENTO: 'info',
  RESOLVIDO: 'success',
  FECHADO: 'secondary',

  // Aprovação
  APROVADO: 'success',
  REJEITADO: 'destructive',

  // Prioridades (requisições, tarefas, tickets, projectos) — mapa único, proibido local
  URGENTE: 'destructive',
  CRITICA: 'destructive',
  ALTA: 'warning',
  MEDIA: 'secondary',
  BAIXA: 'outline',

  // Kanban (projectos/tarefas)
  A_FAZER: 'secondary',
  EM_REVISAO: 'info',
  BLOQUEADA: 'destructive',

  // Produção / Projectos
  LIBERADA: 'success',
  PLANEAMENTO: 'secondary',   // PT-PT
  PLANEJAMENTO: 'secondary',  // PT-BR (compatibilidade)
  ARQUIVADO: 'outline',
  ARQUIVADA: 'outline',       // forma feminina
  SUBSTITUIDO: 'outline',

  // Genérico
  ATIVO_GEN: 'success',
  INATIVO_GEN: 'secondary',

  // Spec 11 — Riscos de Projecto
  IDENTIFICADO: 'warning',
  EM_MITIGACAO: 'info',
  MATERIALIZADO: 'destructive',
  // FECHADO já definido acima como 'secondary'

  // Spec 11 — Qualidade de Projecto
  // ABERTA já definida acima como 'warning'
  EM_ANALISE: 'info',
  RESOLVIDA: 'success',
  // FECHADA já definida acima (FECHADO)

  // Spec 11 — Comunicação de Projecto
  REUNIAO: 'secondary',
  ATA: 'info',
  DECISAO: 'warning',
  ANUNCIO: 'default',
  RELATORIO: 'secondary',

  // Spec 11 — Risco (probabilidade / impacto)
  MUITO_ALTA: 'destructive',
  MUITO_ALTO: 'destructive',
  MEDIO: 'warning',

  // Recrutamento — Spec 07
  // StatusVaga
  EM_TRIAGEM: 'info',
  // RASCUNHO, ABERTA, FECHADA, CANCELADA já estão acima com variantes compatíveis

  // EtapaCandidatura
  RECEBIDA: 'secondary',
  TRIAGEM: 'info',
  ENTREVISTA: 'warning',
  PROPOSTA: 'info',
  CONTRATADO: 'success',
  DESISTIU: 'outline',
  // REJEITADO já definido acima como 'destructive'

  // TipoEntrevista
  TELEFONICA: 'secondary',
  PRESENCIAL: 'default',
  VIDEO: 'info',
  TECNICA: 'warning',
  PAINEL: 'default',

  // WS-10: Encomendas, Devoluções, Trocas, Vendedores (Spec 10)
  // StatusEncomenda
  PARCIALMENTE_ENTREGUE: 'warning',
  // RASCUNHO, CONFIRMADA, CONCLUIDA, CANCELADA já mapeados acima

  // StatusDevolucao
  // PENDENTE, APROVADA, REJEITADA já mapeados acima
  PROCESSADA: 'success',

  // MotivoDevolucao (labels no STATUS_LABELS abaixo)

  // StatusVendedor
  // ATIVO, INATIVO, SUSPENSO já mapeados acima (via ATIVO/INATIVO/SUSPENSO)
  // Notificações — Spec 13 (EstadoEnvio + leitura)
  // ENVIADO já definido acima como 'info' (compatível); ENVIADO_EMAIL sobrepõe
  FALHA: 'destructive',
  NAO_LIDA: 'warning',
  LIDA: 'secondary',
  IN_APP: 'secondary',

  // Assinatura SaaS — Spec 19 (EstadoAssinatura + CicloFaturacao)
  // ATIVA / SUSPENSA / CANCELADA já mapeados acima — mesmo significado visual.
  TRIAL: 'info',
  // Leitura é um aviso, não um erro: o cliente ainda tem tudo e ainda pode
  // voltar. Fechada é que é o fim da linha (ADR-0032 §1).
  LEITURA: 'warning',
  FECHADA: 'destructive',
  // Acesso efectivo do tenant (`estadoDeAcesso`, #35) — chaves em minúsculas, como o tipo.
  aberto: 'success',
  leitura: 'warning',
  pagamento: 'warning',
  fechado: 'destructive',
  EXPIRADO: 'destructive',
  MENSAL: 'secondary',
  ANUAL: 'secondary',
  // Reconciliação bancária — ADR-0038 (PENDENTE, EM_TRANSITO, ABERTO já acima)
  RECONCILIADO: 'success',
  RECONCILIADO_MANUALMENTE: 'success',
  BANCO_SEM_CONTABILIZACAO: 'destructive',
  CONTABILIDADE_SEM_BANCO: 'destructive',
  DIFERENCA_VALOR: 'warning',
  DIVERGENCIA: 'destructive',
  IGNORADO: 'secondary',
  EM_RECONCILIACAO: 'info',
  // DFC — ADR-0037 E1/E6: estado da versão do mapeamento, e a marca de um mapa
  // sobre períodos por fechar (§6). Avisos, não erros: a DFC sai na mesma.
  PENDING: 'warning',
  VALIDATED: 'success',
  PROVISORIO: 'warning',

  // #103 — valores de enums Prisma que apareciam em bruto
  PREFERENCIAL: 'success',          // ClassificacaoFornecedor
  RECUSADA: 'destructive',          // StatusCotacaoFornecedor
  COMPLETO: 'success',              // StatusRecebimento
  PARCIAL: 'warning',
  COM_DIVERGENCIA: 'destructive',
  AJUSTE: 'secondary',              // TipoMovimentoStock (ENTRADA/SAIDA já acima)
  TRANSFERENCIA_ENTRADA: 'info',
  TRANSFERENCIA_SAIDA: 'warning',
  CONSUMIDA: 'secondary',           // StatusReservaStock
  EM_USO: 'success',                // EstadoAtivo
  OBSOLETO: 'secondary',
  BAIXADO: 'outline',
  EM_TRANSFERENCIA: 'info',
  ORCAMENTO: 'secondary',           // StatusManutencaoAtivo
  AGENDADO: 'info',                 // StatusInventarioFisico (PLANEJADO já acima)
  VALIDO: 'success',                // EstadoDocumento
  PROXIMO_EXPIRAR: 'warning',
  OK: 'success',                    // EstadoItemChecklist
  AVARIA: 'destructive',
  FALTA: 'warning',
  PUBLICADO: 'success',             // EstadoBaseConhecimento
  INATIVA: 'secondary',             // EstadoEquipeSuporte / StatusEquipa
  OCUPADO: 'warning',               // EstadoMembroEquipeSuporte
  OFFLINE: 'secondary',
  LICENCA: 'warning',               // StatusMembroEquipa (FERIAS já acima)
  ALTO: 'warning',                  // ComplexidadeBOM / ImpactoRisco (MEDIO, MUITO_ALTO já acima)
  BAIXO: 'outline',                 // como BAIXA
};

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-primary text-primary-foreground',
        secondary: 'border-transparent bg-secondary text-secondary-foreground',
        success: 'border-transparent bg-success text-success-foreground',
        // warning/info usam `text-warning`/`text-info` directamente:
        // — light mode: cor própria é escura o suficiente para contrastar com fundo suave
        // — dark mode: cor própria é clara o suficiente para contrastar com fundo escuro
        // (ver tokens CSS em globals.css)
        warning: 'border-warning/40 bg-warning/10 text-warning',
        info: 'border-info/40 bg-info/10 text-info',
        destructive: 'border-transparent bg-destructive text-destructive-foreground',
        outline: 'border-border text-foreground',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
);

export const STATUS_LABELS: Record<string, string> = {
  RASCUNHO: 'Rascunho',
  LANCADO: 'Lançado',
  ESTORNADO: 'Estornado',
  ANULADO: 'Anulado',
  // Apuramento de IVA (ADR-0034)
  APURADO: 'Apurado',
  DECLARADO: 'Declarado à AT',
  // Regularização de inventário (ADR-0042)
  REGULARIZADA: 'Regularizada',
  ESTORNADA: 'Estornada',
  // Exercício contabilístico (ADR-0033)
  EM_ENCERRAMENTO: 'Em Encerramento',
  ENCERRADO_PROVISORIO: 'Encerrado (Provisório)',
  ENCERRADO: 'Encerrado',
  PENDENTE: 'Pendente',
  EM_APROVACAO: 'Em Aprovação',
  APROVADA: 'Aprovada',
  REJEITADA: 'Rejeitada',
  REPROVADA: 'Reprovada',
  CANCELADA: 'Cancelada',
  CONVERTIDA: 'Convertida',
  ENVIADA: 'Enviada',
  RESPONDIDA: 'Respondida',
  ADJUDICADA: 'Adjudicada',
  ACEITE: 'Aceite',
  EXPIRADA: 'Expirada',
  VENCIDA: 'Vencida',
  ENVIADO: 'Enviado',
  CONFIRMADO: 'Confirmado',
  EM_TRANSITO: 'Em Trânsito',
  RECEBIDO_PARCIAL: 'Parcialmente Recebido',
  RECEBIDO_TOTAL: 'Recebido',
  FECHADO_EM_FALTA: 'Fechado em falta',
  CANCELADO: 'Cancelado',
  ATIVO: 'Activo',
  INATIVO: 'Inactivo',
  SUSPENSO: 'Suspenso',
  TERMINADO: 'Terminado',
  ABERTA: 'Aberta',
  PARCIALMENTE_PAGA: 'Parcialmente Paga',
  PAGA: 'Paga',
  PROCESSANDO: 'A Processar',
  CONCLUIDO: 'Concluído',
  // Payroll — Spec 06
  PROCESSADO: 'Processado',
  PAGO: 'Pago',
  // Transporte
  EM_ACTIVIDADE: 'Em Actividade',
  EM_MANUTENCAO: 'Em Manutenção',
  INACTIVA: 'Inactiva',
  ABATIDA: 'Abatida',
  PLANEADA: 'Planeada',
  EM_CURSO: 'Em Curso',
  SUSPENSA: 'Suspensa',
  CONCLUIDA: 'Concluída',
  ATIVA: 'Activa',
  PAUSADA: 'Pausada',
  AGENDADA: 'Agendada',
  ENTREGUE: 'Entregue',
  FALHADA: 'Falhada',
  // Tickets
  AGUARDANDO_CLIENTE: 'A Aguardar Cliente',
  AGUARDANDO_TERCEIRO: 'A Aguardar Terceiro',
  NORMAL: 'Normal',
  ABERTO: 'Aberto',
  EM_ATENDIMENTO: 'Em Atendimento',
  RESOLVIDO: 'Resolvido',
  FECHADO: 'Fechado',
  APROVADO: 'Aprovado',
  REJEITADO: 'Rejeitado',
  // Venda — WS C
  CONFIRMADA: 'Confirmada',
  EM_PREPARACAO: 'Em Preparação',
  FATURADA: 'Faturada',
  // CONCLUIDA already defined above (Transporte) — same label 'Concluída'
  DEVOLVIDA: 'Devolvida',
  // Cliente
  FISICA: 'Pessoa Física',
  JURIDICA: 'Pessoa Jurídica',
  REVENDEDOR: 'Revendedor',
  VIP: 'VIP',
  REGULAR: 'Regular',
  NOVO: 'Novo',
  EMITIDA: 'Emitida',
  LIQUIDADA: 'Liquidada',
  ANULADA: 'Anulada',
  DISPONIVEL: 'Disponível',
  INDISPONIVEL: 'Indisponível',
  BAIXO_STOCK: 'Stock Baixo',
  // Contagem de Stock (Spec 05)
  EM_CONTAGEM: 'Em Contagem',
  RECONCILIADA: 'Reconciliada',
  CONTADO: 'Contado',
  AJUSTADO: 'Ajustado',
  JUSTIFICADO: 'Justificado',
  NAO_INICIADO: 'Não Iniciado',
  EM_PROGRESSO: 'Em Progresso',
  ATRASADO: 'Atrasado',
  PAUSADO: 'Pausado',
  EM_ANDAMENTO: 'Em Andamento',
  NAO_COMPARECEU: 'Não Compareceu',
  // Kanban / Produção / Projectos
  A_FAZER: 'A Fazer',
  EM_REVISAO: 'Em Revisão',
  BLOQUEADA: 'Bloqueada',
  LIBERADA: 'Liberada',
  PLANEAMENTO: 'Planeamento',
  PLANEJAMENTO: 'Planeamento',
  ARQUIVADO: 'Arquivado',
  ARQUIVADA: 'Arquivada',
  SUBSTITUIDO: 'Substituído',

  // Módulos (spec 26, ADR-0051) — partilhado com outros domínios (RH, inventário, etc.)
  // ACTIVO já definido acima como 'Activo'; LEITURA já definido como 'Modo de Leitura';
  // INDISPONIVEL já definido acima como 'Indisponível'
  DESLIGADO: 'Desligado',

  // RH adicional
  INACTIVO: 'Inactivo',
  PERIODO_EXPERIMENTAL: 'Período Experimental',
  // ParticipanteFormacao — Spec 05 Wave 7 (CONFIRMADO/APROVADO já definidos acima)
  INSCRITO: 'Inscrito',
  PRESENTE: 'Presente',
  AUSENTE: 'Ausente',
  REPROVADO: 'Reprovado',

  // Prioridades
  URGENTE: 'Urgente',
  CRITICA: 'Crítica',
  ALTA: 'Alta',
  MEDIA: 'Média',
  BAIXA: 'Baixa',

  // Spec 11 — Riscos e Qualidade
  IDENTIFICADO: 'Identificado',
  EM_MITIGACAO: 'Em Mitigação',
  MATERIALIZADO: 'Materializado',
  EM_ANALISE: 'Em Análise',
  RESOLVIDA: 'Resolvida',
  REUNIAO: 'Reunião',
  ATA: 'Ata',
  DECISAO: 'Decisão',
  ANUNCIO: 'Anúncio',
  RELATORIO: 'Relatório',
  MUITO_ALTA: 'Muito Alta',
  MUITO_ALTO: 'Muito Alto',
  MEDIO: 'Médio',
  // Estratégias de risco
  EVITAR: 'Evitar',
  MITIGAR: 'Mitigar',
  TRANSFERIR: 'Transferir',
  ACEITAR: 'Aceitar',
  // Tipos de qualidade
  NAO_CONFORMIDADE: 'Não Conformidade',
  INSPECAO: 'Inspeção',
  AUDITORIA: 'Auditoria',
  REVISAO: 'Revisão',

  // Recrutamento — Spec 07
  EM_TRIAGEM: 'Em Triagem',
  RECEBIDA: 'Recebida',
  TRIAGEM: 'Triagem',
  ENTREVISTA: 'Entrevista',
  PROPOSTA: 'Proposta',
  CONTRATADO: 'Contratado',
  DESISTIU: 'Desistiu',
  TELEFONICA: 'Telefónica',
  PRESENCIAL: 'Presencial',
  VIDEO: 'Vídeo',
  TECNICA: 'Técnica',
  PAINEL: 'Painel',

  // WS-10: Encomendas, Devoluções, Trocas, Vendedores (Spec 10)
  PARCIALMENTE_ENTREGUE: 'Parcialmente Entregue',
  PROCESSADA: 'Processada',
  // MotivoDevolucao
  DEFEITO: 'Defeito',
  PRODUTO_ERRADO: 'Produto Errado',
  INSATISFACAO: 'Insatisfação',
  EXCESSO_PEDIDO: 'Excesso de Pedido',
  AVARIA_TRANSPORTE: 'Avaria no Transporte',
  OUTRO: 'Outro',
  // Notificações — Spec 13
  // ENVIADO já definido acima (Pedido de Compra)
  FALHA: 'Falha de Envio',
  NAO_LIDA: 'Não Lida',
  LIDA: 'Lida',
  IN_APP: 'In-App',
  // Assinatura SaaS — Spec 19
  TRIAL: 'Período de Teste',
  LEITURA: 'Modo de Leitura',
  // #102 — FECHADA é também o estado final da sessão de caixa, da sessão POS,
  // da vaga e da qualidade: etiqueta neutra. A subscrição tem o seu próprio
  // aviso; quem precisar de outro texto passa `label`, nunca um mapa local.
  FECHADA: 'Fechada',
  EXPIRADO: 'Expirado',
  MENSAL: 'Mensal',
  ANUAL: 'Anual',
  // Tesouraria — Spec 22
  ENTRADA: 'Entrada',
  SAIDA: 'Saída',
  // Reconciliação bancária — ADR-0038 (PENDENTE, EM_TRANSITO, ABERTO já acima)
  RECONCILIADO: 'Reconciliado',
  RECONCILIADO_MANUALMENTE: 'Reconciliado manualmente',
  BANCO_SEM_CONTABILIZACAO: 'Banco sem contabilização',
  CONTABILIDADE_SEM_BANCO: 'Contabilidade sem banco',
  DIFERENCA_VALOR: 'Diferença de valor',
  DIVERGENCIA: 'Divergência',
  IGNORADO: 'Ignorado',
  EM_RECONCILIACAO: 'Em reconciliação',
  // DFC — na UI «Por validar» / «Validado» (ADR-0037 E6)
  PENDING: 'Por validar',
  VALIDATED: 'Validado',
  PROVISORIO: 'Provisório',

  // #103 — valores de enums Prisma que apareciam em bruto
  PREFERENCIAL: 'Preferencial',
  RECUSADA: 'Recusada',
  COMPLETO: 'Completo',
  PARCIAL: 'Parcial',
  COM_DIVERGENCIA: 'Com Divergência',
  AJUSTE: 'Ajuste',
  TRANSFERENCIA_ENTRADA: 'Transferência de Entrada',
  TRANSFERENCIA_SAIDA: 'Transferência de Saída',
  CONSUMIDA: 'Consumida',
  EM_USO: 'Em Uso',
  OBSOLETO: 'Obsoleto',
  BAIXADO: 'Abatido',
  EM_TRANSFERENCIA: 'Em Transferência',
  ORCAMENTO: 'Orçamento',
  PLANEJADO: 'Planeado',
  AGENDADO: 'Agendado',
  VALIDO: 'Válido',
  PROXIMO_EXPIRAR: 'A Expirar',
  OK: 'Conforme',
  AVARIA: 'Avaria',
  FALTA: 'Em Falta',
  ACTIVO: 'Activo',
  FERIAS: 'Férias',
  AFASTADO: 'Afastado',
  LICENCA: 'Licença',
  EM_PRODUCAO: 'Em Produção',
  PUBLICADO: 'Publicado',
  INATIVA: 'Inactiva',
  aberto: 'Acesso total',
  leitura: 'Só leitura',
  pagamento: 'Só para pagar',
  fechado: 'Sem acesso',
  OCUPADO: 'Ocupado',
  OFFLINE: 'Offline',
  ALTO: 'Alto',
  BAIXO: 'Baixo',
};

interface StatusBadgeProps extends VariantProps<typeof badgeVariants> {
  status: string;
  label?: string;
  className?: string;
}

/**
 * Badge de estado ou prioridade com mapa único status→variante.
 * Uso: <StatusBadge status="APROVADA" /> ou <StatusBadge status="URGENTE" />
 */
export function StatusBadge({ status, label, className, variant }: StatusBadgeProps) {
  const safeStatus = status ?? '';
  const resolvedVariant = variant ?? STATUS_MAP[safeStatus] ?? 'outline';
  const resolvedLabel = label ?? STATUS_LABELS[safeStatus] ?? safeStatus.replace(/_/g, ' ') ?? '—';

  return (
    <span className={cn(badgeVariants({ variant: resolvedVariant }), className)}>
      {resolvedLabel}
    </span>
  );
}

export { badgeVariants };
export type { StatusVariant };
