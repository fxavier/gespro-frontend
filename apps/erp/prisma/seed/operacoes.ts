// Seed do módulo de Operações (WS F)
// Idempotente: usa upsert por chave natural.
// Dados baseados em:
//   - src/lib/storage/ticket-storage.ts (CategoriaTicketStorage.getCategoriasIniciais)
//   - mocks inline de transporte (dados representativos para demo)
//
// Exporta: seedOperacoes(prisma, tenantId)

import type { PrismaClient } from '@prisma/client';

// ============================================================
// Categorias de Ticket (baseado no legado ticket-storage.ts)
// ============================================================

const CATEGORIAS_TICKET_INICIAIS = [
  {
    nome: 'Hardware',
    descricao: 'Problemas com equipamentos físicos',
    icone: 'Monitor',
    cor: '#3b82f6',
    subcategorias: ['Computador', 'Impressora', 'Periféricos'],
    slaTempoResposta: 120,  // 2h
    slaTempoResolucao: 1440, // 24h
  },
  {
    nome: 'Software',
    descricao: 'Problemas com aplicações e sistemas',
    icone: 'Code',
    cor: '#10b981',
    subcategorias: ['Sistema Operativo', 'Aplicações', 'Licenças'],
    slaTempoResposta: 240,  // 4h
    slaTempoResolucao: 2880, // 48h
  },
  {
    nome: 'Rede',
    descricao: 'Problemas de conectividade e rede',
    icone: 'Wifi',
    cor: '#f59e0b',
    subcategorias: ['Internet', 'Wi-Fi', 'VPN'],
    slaTempoResposta: 60,   // 1h
    slaTempoResolucao: 480,  // 8h
  },
  {
    nome: 'Acesso',
    descricao: 'Solicitações de acesso e permissões',
    icone: 'Key',
    cor: '#8b5cf6',
    subcategorias: ['Novo Utilizador', 'Redefinição de Senha', 'Permissões'],
    slaTempoResposta: 120,  // 2h
    slaTempoResolucao: 1440, // 24h
  },
  {
    nome: 'Transporte',
    descricao: 'Incidentes e problemas do módulo de transporte',
    icone: 'Truck',
    cor: '#ef4444',
    subcategorias: ['Viatura', 'Motorista', 'Rota', 'Entrega'],
    slaTempoResposta: 60,   // 1h
    slaTempoResolucao: 480,  // 8h
  },
] as const;

// ============================================================
// Viatura demo
// ============================================================

const VIATURAS_DEMO = [
  {
    matricula: 'MA-10-AB',
    marca: 'Toyota',
    modelo: 'Hilux',
    tipoViatura: 'LIGEIRO_MERCADORIAS' as const,
    capacidade: 1000,
    unidadeCapacidade: 'KG' as const,
    localActividade: 'Maputo',
    dataInicioActividade: new Date('2023-01-01'),
  },
  {
    matricula: 'MA-20-CD',
    marca: 'Isuzu',
    modelo: 'D-Max',
    tipoViatura: 'LIGEIRO_MERCADORIAS' as const,
    capacidade: 800,
    unidadeCapacidade: 'KG' as const,
    localActividade: 'Matola',
    dataInicioActividade: new Date('2023-06-01'),
  },
] as const;

// ============================================================
// Motorista demo
// ============================================================

const MOTORISTAS_DEMO = [
  {
    nomeCompleto: 'Manuel António Cossa',
    contacto: '+258841234567',
    numeroCarta: 'CC-2020-001234',
    categoriaCarta: ['B', 'C'],
    dataEmissaoCarta: new Date('2020-03-15'),
    validadeCarta: new Date('2030-03-15'),
    localActividade: 'Maputo',
  },
  {
    nomeCompleto: 'José Filipe Macuacua',
    contacto: '+258841234568',
    numeroCarta: 'CC-2019-005678',
    categoriaCarta: ['B'],
    dataEmissaoCarta: new Date('2019-07-20'),
    validadeCarta: new Date('2029-07-20'),
    localActividade: 'Matola',
  },
] as const;

// ============================================================
// Equipe de Suporte demo
// ============================================================

const EQUIPES_SUPORTE_DEMO = [
  {
    nome: 'Suporte TI',
    descricao: 'Equipe de suporte técnico de informática',
    categorias: [] as string[],
    horarioInicio: '08:00',
    horarioFim: '17:00',
    diasSemana: [1, 2, 3, 4, 5], // Segunda a Sexta
  },
] as const;

// ============================================================
// Artigo de Base de Conhecimento demo
// ============================================================

const ARTIGOS_BC_DEMO = [
  {
    titulo: 'Como reportar um problema de viatura',
    conteudo: `# Como reportar um problema de viatura

Ao identificar um problema numa viatura, siga estes passos:

1. Abra um ticket do tipo "Incidente" na categoria "Transporte"
2. Seleccione a subcategoria "Viatura"
3. Descreva o problema detalhadamente
4. Inclua a matrícula da viatura
5. Se possível, anexe fotografias do problema

A equipe de transporte responderá em até 1 hora em dias úteis.`,
    resumo: 'Guia para reportar problemas com viaturas através do sistema de tickets.',
    categoria: 'Transporte',
    tags: ['viatura', 'transporte', 'incidente'],
    visibilidade: 'PUBLICA' as const,
    visualizacoes: 342,
    util: 51,
    naoUtil: 2,
  },
  {
    titulo: 'Repor a palavra-passe da sua conta',
    conteudo: `# Repor a palavra-passe da sua conta

1. No ecrã de entrada, clique em «Esqueci-me da palavra-passe».
2. Indique o e-mail com que foi registado.
3. Abra a mensagem recebida (veja também a pasta de spam) e siga a ligação — é válida durante 30 minutos.
4. Escolha uma palavra-passe com pelo menos 8 caracteres, uma maiúscula e um número.

Se não receber o e-mail em 10 minutos, abra um ticket na categoria «Acesso».`,
    resumo: 'Passo a passo para recuperar o acesso quando se esqueceu da palavra-passe.',
    categoria: 'Acesso',
    tags: ['palavra-passe', 'login', 'conta'],
    visibilidade: 'PUBLICA' as const,
    visualizacoes: 412,
    util: 58,
    naoUtil: 3,
  },
  {
    titulo: 'Configurar a impressora térmica do POS',
    conteudo: `# Configurar a impressora térmica do POS

1. Ligue a impressora por USB e confirme que a luz verde fica fixa.
2. No computador, instale o controlador do fabricante (modelo 80 mm).
3. Defina-a como impressora predefinida do navegador.
4. No POS, faça uma venda de teste e imprima o talão.

Talão em branco: o rolo está ao contrário — o lado térmico fica virado para a cabeça de impressão.`,
    resumo: 'Ligar e testar a impressora de talões no terminal de ponto de venda.',
    categoria: 'Hardware',
    tags: ['pos', 'impressora', 'talão'],
    visibilidade: 'PUBLICA' as const,
    visualizacoes: 287,
    util: 41,
    naoUtil: 5,
  },
  {
    titulo: 'Ligar à rede Wi-Fi do escritório',
    conteudo: `# Ligar à rede Wi-Fi do escritório

- Rede de trabalho: **Escritorio-Corp** (pede utilizador e palavra-passe da empresa).
- Rede de visitantes: **Escritorio-Visitas** (código na recepção, renovado todas as semanas).

Se o portátil não liga: esqueça a rede, reinicie o Wi-Fi e volte a ligar. Persistindo, abra um ticket «Rede».`,
    resumo: 'Credenciais e passos para ligar portáteis e telemóveis à rede interna.',
    categoria: 'Rede',
    tags: ['wi-fi', 'rede', 'internet'],
    visibilidade: 'PUBLICA' as const,
    visualizacoes: 356,
    util: 47,
    naoUtil: 2,
  },
  {
    titulo: 'VPN: aceder ao sistema fora do escritório',
    conteudo: `# VPN: aceder ao sistema fora do escritório

1. Peça o acesso VPN ao seu chefe directo (ticket «Acesso»).
2. Instale o cliente indicado no e-mail de boas-vindas.
3. Entre com as credenciais da empresa e o código do autenticador.

Erro «tempo esgotado»: confirme que a hora do telemóvel está certa — o código depende dela.`,
    resumo: 'Instalação do cliente VPN e resolução dos erros mais comuns.',
    categoria: 'Rede',
    tags: ['vpn', 'teletrabalho', 'rede'],
    visibilidade: 'INTERNA' as const,
    visualizacoes: 198,
    util: 29,
    naoUtil: 4,
  },
  {
    titulo: 'Pedir um novo equipamento informático',
    conteudo: `# Pedir um novo equipamento informático

Os pedidos de equipamento fazem-se por requisição de compra em **Compras → Requisições**, com a justificação e o centro de custo.

Prazos habituais: periféricos 3 dias úteis; portáteis 2 a 3 semanas (sujeito a aprovação da direcção financeira acima de 100 000 MT).`,
    resumo: 'Como pedir portátil, monitor ou periféricos e quanto tempo demora.',
    categoria: 'Hardware',
    tags: ['equipamento', 'portátil', 'pedido'],
    visibilidade: 'PUBLICA' as const,
    visualizacoes: 164,
    util: 22,
    naoUtil: 1,
  },
  {
    titulo: 'Instalar e actualizar software autorizado',
    conteudo: `# Instalar e actualizar software autorizado

Só a equipa de TI instala software nos equipamentos da empresa. Programas já autorizados: navegador, suíte de escritório, leitor de PDF, cliente VPN.

Para outro programa, abra um ticket «Software» com o nome, a versão e para que precisa dele. A licença é verificada antes da instalação.`,
    resumo: 'Lista de programas autorizados e como pedir instalação.',
    categoria: 'Software',
    tags: ['software', 'instalação', 'licenças'],
    visibilidade: 'PUBLICA' as const,
    visualizacoes: 141,
    util: 18,
    naoUtil: 6,
  },
  {
    titulo: 'O sistema está lento: o que verificar primeiro',
    conteudo: `# O sistema está lento: o que verificar primeiro

1. Teste outra página da internet — se tudo está lento, o problema é a rede.
2. Feche separadores que não está a usar e actualize o navegador.
3. Limpe a cache (Ctrl+Shift+Del, últimas 24 horas).
4. Experimente noutro navegador.

Ao abrir o ticket, indique a página, a hora e quantos utilizadores foram afectados.`,
    resumo: 'Verificações rápidas antes de abrir um ticket por lentidão.',
    categoria: 'Software',
    tags: ['desempenho', 'lentidão', 'navegador'],
    visibilidade: 'PUBLICA' as const,
    visualizacoes: 233,
    util: 36,
    naoUtil: 9,
  },
  {
    titulo: 'Emitir uma nota de crédito a partir de uma factura',
    conteudo: `# Emitir uma nota de crédito a partir de uma factura

Uma factura emitida não se edita nem se apaga — corrige-se com nota de crédito.

1. Abra a factura em **Facturação** e escolha «Emitir nota de crédito».
2. Indique as linhas e quantidades a creditar e o motivo.
3. Confirme: a nota recebe número da série e o lançamento é criado automaticamente.

Para devolução de mercadoria use **Vendas → Devoluções**, que também repõe o stock.`,
    resumo: 'Corrigir uma factura emitida sem a alterar: a nota de crédito.',
    categoria: 'Software',
    tags: ['faturação', 'nota de crédito', 'fiscal'],
    visibilidade: 'INTERNA' as const,
    visualizacoes: 176,
    util: 31,
    naoUtil: 2,
  },
  {
    titulo: 'Fechar a caixa no fim do turno',
    conteudo: `# Fechar a caixa no fim do turno

1. Feche primeiro as sessões de POS abertas na caixa.
2. Conte o numerário por denominação e registe o valor contado.
3. Se houver diferença, escreva a justificação — fica no histórico da sessão.
4. Confirme o fecho; o relatório da sessão fica disponível para impressão.

Uma caixa fechada não volta a abrir: abra uma sessão nova no turno seguinte.`,
    resumo: 'Contagem, diferenças e fecho da sessão de caixa.',
    categoria: 'Software',
    tags: ['caixa', 'pos', 'fecho'],
    visibilidade: 'INTERNA' as const,
    visualizacoes: 258,
    util: 44,
    naoUtil: 3,
  },
  {
    titulo: 'Registar o abastecimento de uma viatura',
    conteudo: `# Registar o abastecimento de uma viatura

Em **Transporte → Viaturas**, abra a viatura e escolha «Registar abastecimento». Indique litros, valor, posto e a quilometragem do conta-quilómetros.

A quilometragem tem de ser maior que a do último registo — é com ela que se calcula o consumo médio.`,
    resumo: 'Como lançar abastecimentos e porque o quilometragem importa.',
    categoria: 'Transporte',
    tags: ['viatura', 'combustível', 'frota'],
    visibilidade: 'PUBLICA' as const,
    visualizacoes: 119,
    util: 15,
    naoUtil: 1,
  },
  {
    titulo: 'Documentos da viatura a expirar',
    conteudo: `# Documentos da viatura a expirar

O sistema avisa 30 dias antes de um documento da viatura expirar. Depois de expirado, a viatura deixa de poder ser atribuída a actividades ou rotas.

Renove o documento e carregue a nova versão na ficha da viatura; o bloqueio levanta-se de imediato.`,
    resumo: 'Seguro, inspecção e taxa de rádio: avisos e bloqueios.',
    categoria: 'Transporte',
    tags: ['viatura', 'documentos', 'inspecção'],
    visibilidade: 'PUBLICA' as const,
    visualizacoes: 97,
    util: 12,
    naoUtil: 0,
  },
  {
    titulo: 'Pedir acesso a um módulo do sistema',
    conteudo: `# Pedir acesso a um módulo do sistema

Abra um ticket «Acesso» com o módulo pretendido (ex.: Contabilidade, Compras) e o tipo de acesso (consulta ou edição).

O pedido é aprovado pelo seu chefe directo e executado pela administração em 1 dia útil. Se vir «Sem permissão» numa página que usava, confirme primeiro com a administração se o seu papel mudou.`,
    resumo: 'Quem aprova o acesso e o que indicar no pedido.',
    categoria: 'Acesso',
    tags: ['permissões', 'acesso', 'módulos'],
    visibilidade: 'PUBLICA' as const,
    visualizacoes: 188,
    util: 24,
    naoUtil: 2,
  },
  {
    titulo: 'Políticas de SLA do suporte',
    conteudo: `# Políticas de SLA do suporte

- Crítica — resposta em 30 min, resolução em 4 h
- Alta — resposta em 1 h, resolução em 8 h
- Média — resposta em 4 h, resolução em 2 dias úteis
- Baixa — resposta em 1 dia útil, resolução em 5 dias úteis

O relógio do SLA pára enquanto o ticket está «Aguardando cliente».`,
    resumo: 'Tempos de resposta e resolução por prioridade.',
    categoria: 'Suporte',
    tags: ['sla', 'prioridade', 'prazos'],
    visibilidade: 'PUBLICA' as const,
    visualizacoes: 305,
    util: 52,
    naoUtil: 4,
  },
  {
    titulo: 'Boas práticas de segurança: e-mails suspeitos',
    conteudo: `# Boas práticas de segurança: e-mails suspeitos

Desconfie de mensagens que pedem palavras-passe, códigos ou pagamentos urgentes, mesmo que pareçam vir da direcção.

- Nunca clique em ligações de remetentes que não conhece.
- Confirme pedidos de pagamento por telefone.
- Reencaminhe o e-mail suspeito para a equipa de TI e apague-o.

A equipa de TI nunca pede a sua palavra-passe.`,
    resumo: 'Como reconhecer e reportar tentativas de phishing.',
    categoria: 'Acesso',
    tags: ['segurança', 'phishing', 'e-mail'],
    visibilidade: 'PUBLICA' as const,
    visualizacoes: 221,
    util: 39,
    naoUtil: 1,
  },
] as const;

// ============================================================
// Função principal
// ============================================================

export async function seedOperacoes(
  prisma: PrismaClient,
  tenantId: string,
): Promise<void> {
  console.log('  Seed operacoes: categorias de ticket...');

  // 1. Categorias de Ticket
  for (const cat of CATEGORIAS_TICKET_INICIAIS) {
    await prisma.categoriaTicket.upsert({
      where: { tenantId_nome: { tenantId, nome: cat.nome } },
      update: {
        descricao: cat.descricao,
        slaTempoResposta: cat.slaTempoResposta,
        slaTempoResolucao: cat.slaTempoResolucao,
      },
      create: {
        tenantId,
        nome: cat.nome,
        descricao: cat.descricao,
        icone: cat.icone,
        cor: cat.cor,
        subcategorias: [...cat.subcategorias],
        slaTempoResposta: cat.slaTempoResposta,
        slaTempoResolucao: cat.slaTempoResolucao,
        ativa: true,
      },
    });
  }

  console.log('  Seed operacoes: equipes de suporte...');

  // 2. Equipes de Suporte
  for (const equipe of EQUIPES_SUPORTE_DEMO) {
    await prisma.equipeSuporte.upsert({
      where: { tenantId_nome: { tenantId, nome: equipe.nome } },
      update: {},
      create: {
        tenantId,
        nome: equipe.nome,
        descricao: equipe.descricao,
        categorias: equipe.categorias,
        horarioInicio: equipe.horarioInicio,
        horarioFim: equipe.horarioFim,
        diasSemana: [...equipe.diasSemana],
        estado: 'ATIVA',
      },
    });
  }

  console.log('  Seed operacoes: viaturas demo...');

  // 3. Viaturas demo
  for (const viatura of VIATURAS_DEMO) {
    const existente = await prisma.viatura.findFirst({
      where: { tenantId, matricula: viatura.matricula },
    });

    if (!existente) {
      await prisma.viatura.create({
        data: {
          tenantId,
          ...viatura,
          observacoes: 'Viatura de demonstração',
        },
      });
    }
  }

  console.log('  Seed operacoes: motoristas demo...');

  // 4. Motoristas demo
  for (const motorista of MOTORISTAS_DEMO) {
    const existente = await prisma.motorista.findFirst({
      where: { tenantId, numeroCarta: motorista.numeroCarta },
    });

    if (!existente) {
      await prisma.motorista.create({
        data: {
          tenantId,
          ...motorista,
          categoriaCarta: [...motorista.categoriaCarta],
          observacoes: 'Motorista de demonstração',
          disponibilidade: {
            create: {
              tenantId,
              disponivel: true,
              fonte: 'SISTEMA',
            },
          },
        },
      });
    }
  }

  console.log('  Seed operacoes: base de conhecimento...');

  // 5. Artigos da Base de Conhecimento
  // Obter um utilizador do tenant para ser autor
  const autor = await prisma.user.findFirst({
    where: { tenantId },
    select: { id: true, nome: true },
  });

  if (autor) {
    for (const artigo of ARTIGOS_BC_DEMO) {
      const existente = await prisma.baseConhecimento.findFirst({
        where: { tenantId, titulo: artigo.titulo },
      });

      if (!existente) {
        await prisma.baseConhecimento.create({
          data: {
            tenantId,
            titulo: artigo.titulo,
            conteudo: artigo.conteudo,
            resumo: artigo.resumo,
            categoria: artigo.categoria,
            tags: [...artigo.tags],
            visibilidade: artigo.visibilidade,
            autorId: autor.id,
            autorNome: autor.nome,
            estado: 'PUBLICADO',
            visualizacoes: artigo.visualizacoes,
            util: artigo.util,
            naoUtil: artigo.naoUtil,
          },
        });
      }
    }
  }

  console.log('  Seed operacoes: concluído.');
}
