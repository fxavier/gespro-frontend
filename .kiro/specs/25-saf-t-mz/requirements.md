# Requisitos: SAF-T (MOZ) e Comunicação de Facturas à AT

## Introdução

O GestPro emite documentos fiscais com numeração sequencial por série, IVA por linha, NUIT congelado na
emissão e lançamento contabilístico automático. **Não produz nenhum ficheiro para a Autoridade Tributária
de Moçambique (AT)**, e isso já é uma obrigação em vigor para quem é sujeito passivo de IVA. A obrigação
de SAF-T (MOZ) está anunciada mas ainda não está regulamentada.

Este spec cobre:

1. a obrigação **já em vigor** (o ficheiro mensal das facturas emitidas, desde Maio de 2025);
2. a **integridade criptográfica** dos documentos, que é pré-requisito de qualquer certificação de software;
3. um **modelo fiscal canónico** e serializadores versionados, de modo que o SAF-T (MOZ) se faça quando a
   AT publicar a estrutura, sem reescrever o domínio;
4. a preparação para a **certificação** do GestPro como programa de facturação/contabilidade.

A regra de desenho que atravessa o spec: **o formato da AT ainda não é público e vai mudar. O domínio não
pode depender dele.** Tudo o que é formato vive num serializador com versão e data de vigência, como as
tabelas fiscais da skill `fiscalidade-mz`.

---

## Enquadramento regulatório (pesquisa de 2026-11-26)

### Moçambique: o que está em vigor e o que falta

| Peça | Estado | Fonte |
|---|---|---|
| Comunicação mensal dos dados das facturas emitidas (CIVA art. 27.º, n.º 10) | **Em vigor desde Maio de 2025** (primeira entrega: facturas de Abril de 2025) | Aviso AT/DGI de 27-03-2025 (PwC, DLA Piper, Tree Consulting) |
| Prazo | Até ao último dia útil do mês seguinte | Tree Consulting |
| Canal | Só pelo Portal e-Declaração, como ficheiro comprimido. Não há API | Aviso AT; FAQ da OCAM |
| Formato | Excel/XLSX, XML ou CSV, **segundo um modelo que a AT só distribuiu aos produtores de software** | FAQ da OCAM; Cegid Vendus |
| Volume | Cerca de um ficheiro por mês, até ~2 MB. Acima disso pode partir-se em períodos mais curtos (15 dias, semana) | FAQ da OCAM |
| Software | Os dados têm de ser extraídos de um programa de facturação autorizado/certificado pela AT, nos termos do Despacho Ministerial de 29-02-2012 | Aviso AT |
| Incumprimento | Penalidades do RGIT. Não há prorrogação | FAQ da OCAM |
| SAF-T (MOZ) | **Não está em vigor.** Faltam três instrumentos: o decreto que o torna obrigatório, o diploma de certificação do software e o diploma com a estrutura do ficheiro. Os dois últimos circulam em consulta só entre produtores de software | FAQ da OCAM |
| Âmbito do SAF-T (MOZ) anunciado | Facturação, aquisições (compras) e autofacturação | Global Indirect Tax Management |
| Lei n.º 10/2025, de 29 de Dezembro | Reformulou o CIVA art. 27.º, n.º 10, «nos termos a regulamentar», e deu 180 dias ao Governo para regulamentar | owoode (fonte secundária: **confirmar no BR**) |
| Lista provisória de software submetido a certificação | Publicada pela DGI a 01-02-2026, sem nenhum certificado atribuído | owoode (fonte secundária: **confirmar na AT**) |
| Conservação | 10 anos (Regulamento do IVA, art. 54.º) | owoode |
| Contacto para produtores de software | `efacturação@at.gov.mz` | FAQ da OCAM |

**Consequência para o GestPro:** um cliente do GestPro que seja sujeito passivo de IVA já hoje precisa
do ficheiro mensal. E o GestPro só o pode gerar «legitimamente» se estiver autorizado ou certificado.
O primeiro passo é administrativo, não é código (R1).

### Angola: o caso de referência (mais avançado)

| Peça | Estado |
|---|---|
| Base legal | Decreto Presidencial n.º 71/25 (Regime Jurídico das Facturas) e Decreto Executivo n.º 683/25 (estrutura de dados, modelo de FE, especificações técnicas) |
| Facturação electrónica | Obrigatória desde 01-01-2026 para grandes contribuintes e fornecedores do Estado; para todos em 2027 |
| Modelo | Comunicação **em tempo real** por REST/JSON, com validação *a posteriori* pela AGT |
| Assinaturas | JWS RS256, RSA ≥ 2048 bits, em três níveis: `jwsSoftwareSignature` (chave do **produtor**, gerada por ele, pública registada no Portal do Parceiro), `jwsDocumentSignature` e `jwsSignature` (chaves do **contribuinte**, emitidas pela AGT) |
| Séries | Criadas pela AGT («Solicitar Criação de Série») |
| QR Code | Model 2, versão 4, nível M, UTF-8, URL de consulta da AGT com NIF do emissor e número do documento, PNG 350×350 |
| Serviços | Solicitar/Listar Séries, Registar Factura, Consultar Estado, Consultar Factura, Listar Facturas, Validar Documento. Processamento assíncrono. Homologação e produção separadas |
| SAF-T (AO) contabilidade | Estrutura do DE n.º 317/20 (cabeçalho, tabelas mestras, movimentos contabilísticos). Entrega anual. **Facultativo para o exercício de 2025** |
| SAF-T (AO) facturação/aquisições | Mensal, até dia 20 do mês seguinte. Alimenta o pré-preenchimento da declaração de IVA |
| Software sem comunicar | Bloqueio automático após 60 dias sem comunicar (fonte secundária) |

**Lições para Moçambique:**

1. Angola passou de «ficheiro mensal» para «tempo real com assinatura» em cerca de cinco anos.
   Moçambique está na fase do ficheiro mensal. O GestPro deve fazer o ficheiro agora **e deixar
   preparado o encaixe para tempo real** (outbox, estados de transmissão), sem o construir.
2. A AT moçambicana herda a linhagem PT/AO (a FAQ da OCAM fala de «SAF-T (moz)» e de certificação de
   software). É razoável assumir **assinatura RSA em cadeia por série** e estrutura SAF-T derivada do
   SAF-T (PT) 1.04 / (AO) 1.01. **É um pressuposto, não um facto.** O R5 isola-o.
3. Mesmo em Angola, a obrigação do SAF-T de contabilidade foi relaxada no primeiro ano. A sequência
   certa é facturação primeiro, contabilidade depois.

---

## Estado actual (verificado no código, `main` em `c00b3e28`, 2026-11-26)

| Peça | Onde | Estado |
|---|---|---|
| Numeração por série | `SerieDocumento` (`financas.prisma:773`) | Existe, com tranca até ao commit, reset anual, `formatoNumero` configurável |
| Tipos de série | `TipoSerieDocumento` | `FATURA`, `FATURA_RECIBO`, `NOTA_CREDITO`, `NOTA_DEBITO`, `RECIBO`, `PROFORMA`, `VENDA`, … |
| Hash de integridade | `calcularHashIntegridade` (`faturacao.service.ts:922`) | SHA-256 **sem chave** sobre a serialização + hash anterior da mesma série. Só na `Fatura` |
| Hash em NC/ND | `NotaCredito`, `NotaDebito` | **Não há** campo nem cálculo |
| QR Code | `Fatura.qrCode` | Escrito sempre `null` (`faturacao.service.ts:1047`) |
| NUIT congelado | `Fatura.nuitCliente`, `ContaPagar.nuitFornecedor` | Existe |
| Motivo de isenção | `LinhaFatura.motivoIsencao` | Existe (texto livre, sem código normalizado) |
| Auditoria de documentos | ADR-0015, `registarAuditoriaEmTx` (#708) | Síncrona e transaccional em `Fatura`, `NotaCredito` e `NotaDebito` (linhas no registo do pai); `Proforma`/`CotacaoComercial` só nas escritas singulares do cliente estendido (cancelar), pela `audit-extension`, fora da tx — a criação, pelo `prismaBase`, não fica no trilho |
| Plano de contas | `ContaPGC`, PGC-NIRF | Existe (base do GeneralLedger) |
| Apuramento de IVA | `ApuramentoIva` (ADR-0034) | Existe |
| Exportação para a AT | — | **Nenhuma** |
| Identificação do software | — | Não há nº de certificado, versão ou NUIT do produtor em lado nenhum |

Duas fragilidades do hash actual, que o WS-2 corrige:

- **Sem chave privada, não prova nada perante terceiros.** Quem tem acesso de escrita à base pode
  alterar um documento e recalcular a cadeia inteira. Serve para detectar corrupção, não adulteração.
  Os regimes PT e AO exigem assinatura assimétrica com a chave privada do produtor.
- `orderBy: { numero: 'desc' }` ordena **texto**. Funciona com `{numero:06}`, mas parte com outro
  `formatoNumero` ou acima de 999 999 documentos. O encadeamento tem de seguir o inteiro sequencial,
  não a string formatada. **Corrigido em #721** (2026-12-18) na emissão, no selo de NC/ND e no verificador do #571.

---

## Decisões de âmbito (trade-offs explícitos)

| # | Decisão | Alternativa rejeitada | Porquê |
|---|---|---|---|
| D1 | Fazer **já** o ficheiro mensal de facturas (WS-1) | Esperar pelo SAF-T (MOZ) | A obrigação está em vigor e os clientes precisam dela. Custo baixo |
| D2 | Modelo fiscal canónico + serializadores versionados por vigência | Gerar XML directamente a partir do Prisma | O formato MZ não está publicado. Acoplar o domínio a um rascunho obriga a reescrever |
| D3 | Assinatura RSA-SHA256 do produtor, em cadeia por série, com versão da chave | Manter o SHA-256 sem chave | Sem chave não há certificação possível, em PT nem em AO. O custo é gestão de chaves |
| D4 | Uma chave de produtor para toda a plataforma (o GestPro é um só programa), em cofre/KMS, nunca na base | Uma chave por tenant | Em PT e AO, a chave do *software* é do produtor. Chaves do *contribuinte*, se a AT as vier a emitir como em AO, são outra camada (R7.5) |
| D5 | Submissão **manual** no e-Declaração, com registo de evidência no GestPro | Automatizar o portal (RPA) | Não há API. Automatizar um portal com credenciais do contribuinte é frágil e cria um risco de segurança |
| D6 | Preparar o encaixe para tempo real (outbox, estados), **sem** cliente de API | Construir já um cliente ao estilo AGT | Não há especificação MZ. Seria código especulativo |
| D7 | SAF-T de contabilidade depois do de facturação (WS-4 após WS-3) | Os dois em paralelo | Mesma sequência de AO. A contabilidade depende das tabelas mestras de facturação |

---

## Divisão em épicos

| Épico | Âmbito | Depende de | ADR a criar |
|---|---|---|---|
| **WS-0** | Diligência junto da AT (não é código) | — | — |
| **WS-1** | Ficheiro mensal de comunicação de facturas | WS-0 (modelo da AT) | ADR-0051 Exportações fiscais versionadas |
| **WS-2** | Assinatura e imutabilidade dos documentos fiscais | — | ADR-0052 Assinatura de documentos fiscais |
| **WS-3** | Modelo canónico + SAF-T (MOZ) de facturação e aquisições | WS-2, ADR-0051 | (incluído em ADR-0051) |
| **WS-4** | SAF-T (MOZ) de contabilidade | WS-3 | — |
| **WS-5** | Requisitos de certificação (impressão, identificação, modo formação) | WS-2 | — |
| **WS-6** | Preparação para transmissão em tempo real | WS-2 | ADR-0053 (só quando houver especificação) |

O WS-1 e o WS-2 podem correr em paralelo. O WS-2 tem de entrar antes do primeiro tenant em produção
com IVA, porque **documentos emitidos sem assinatura não se podem assinar depois** (R4.6).

---

## WS-0 — Diligência junto da AT

### Requisito 1 — Obter as especificações oficiais

1. A equipa DEVE pedir à AT (`efacturação@at.gov.mz`) o modelo do ficheiro mensal de facturas, a proposta
   de estrutura do SAF-T (MOZ) e a proposta de diploma de certificação, e pedir a inclusão no grupo de
   informação para produtores de software.
2. A equipa DEVE verificar se o GestPro tem de constar da lista de software submetido a certificação
   (publicada a 01-02-2026) e o que isso exige.
3. A equipa DEVE confirmar se a certificação/autorização exige um produtor com **personalidade jurídica
   e NUIT moçambicanos**. Se exigir, é bloqueante e depende da criação da empresa moçambicana.
4. Os documentos recebidos DEVEM ser versionados em `docs/research/saf-t-mz/` com a data de recepção.
   Todo o requisito deste spec que dependa de um pressuposto (assinalado com **[P]**) DEVE ser revisto
   contra esses documentos antes de se implementar.

---

## WS-1 — Ficheiro mensal de comunicação de facturas

### Requisito 2 — Geração do ficheiro

1. O sistema DEVE gerar, por tenant e por período (mês civil em `Africa/Maputo`), um ficheiro com os
   dados de todos os documentos de facturação **emitidos** no período: `FATURA`, `FATURA_RECIBO`,
   `NOTA_CREDITO`, `NOTA_DEBITO`, incluindo os **cancelados** (com o estado assinalado, nunca omitidos).
2. `RASCUNHO`, `PROFORMA` e `COTACAO_COMERCIAL` NÃO DEVEM entrar. **[P]** Recibos: entram só se o modelo
   da AT o pedir.
3. A estrutura de colunas e o formato (CSV, XLSX, XML) DEVEM vir de um **serializador versionado**
   (`versao`, `vigenteDesde`, `vigenteAte`). O serializador escolhe-se pela data de fim do período, não
   pela data de geração.
4. O ficheiro DEVE ser entregue comprimido (ZIP) com nome determinístico
   (`{NUIT}_{AAAAMM}[_{parte}].zip`, **[P]** até a AT definir outro).
5. QUANDO o ficheiro exceder o limite configurado (por omissão 2 MB comprimido), ENTÃO o sistema DEVE
   propor a divisão em sub-períodos contíguos e sem sobreposição (quinzena, semana). A soma das partes
   DEVE reconciliar com o total do mês.
6. Cada linha DEVE usar os valores **congelados no documento** (NUIT do adquirente, taxas, totais), nunca
   os valores actuais do cliente ou do produto.
7. Os valores monetários DEVEM ser serializados a partir de `Decimal`, com o separador e as casas decimais
   do serializador. É proibido passar por `number`.

### Requisito 3 — Reconciliação, evidência e repetição

1. Antes de disponibilizar o ficheiro, o sistema DEVE validar:
   (a) que não há buracos na numeração de nenhuma série no período;
   (b) que Σ base e Σ IVA do ficheiro igualam o mapa de IVA do mesmo período (ADR-0034), por taxa;
   (c) que nenhum documento tem NUIT do emitente inválido.
   Uma falha bloqueia a geração e é apresentada com a lista dos documentos em causa.
2. O sistema DEVE registar cada geração (`ExportacaoFiscal`: tenant, tipo, período, versão do
   serializador, hash SHA-256 do ficheiro, número de documentos, totais, quem gerou, quando). O ficheiro
   gerado DEVE ser guardado em armazenamento de objectos com retenção de **10 anos**.
3. O utilizador DEVE poder marcar uma exportação como «submetida», com data de submissão e o comprovativo
   do e-Declaração em anexo.
4. QUANDO se gerar de novo um período já submetido, ENTÃO o sistema DEVE avisar, gerar uma **nova versão**
   (nunca sobrescrever a anterior) e mostrar a diferença em documentos e totais.
5. O sistema DEVE mostrar no painel os períodos em atraso (sem exportação submetida até ao último dia útil
   do mês seguinte), só para tenants com `regimeIva` sujeito a esta obrigação.
6. Gerar e submeter exportações fiscais DEVE exigir uma permissão própria (`fiscal.exportar`), auditada
   pelo mecanismo do ADR-0015.

---

## WS-2 — Assinatura e imutabilidade dos documentos fiscais

### Requisito 4 — Assinatura em cadeia

1. Todo o documento de facturação emitido (`Fatura` de qualquer tipo, `NotaCredito`, `NotaDebito`, e
   `Recibo` se for documento fiscal) DEVE ter `assinatura` e `versaoChave`, calculados **na mesma
   transacção** da numeração.
2. A assinatura DEVE ser RSA (≥ 2048 bits) com SHA-256 sobre uma mensagem canónica. **[P]** Seguindo a
   linhagem PT (Portaria 363/2010): `dataEmissao;dataHoraSistema;numero;totalComImpostos;assinaturaAnterior`,
   separada por `;`, com os formatos de data e decimais fixados no ADR-0052.
3. A assinatura anterior DEVE ser a do documento com o **número sequencial inteiro** imediatamente anterior
   na mesma série (não a ordem textual de `numero`). O primeiro documento de uma série assina com o campo
   anterior vazio.
4. A chave privada DEVE viver em KMS/cofre de segredos, assinar dentro dele ou num serviço dedicado,
   **nunca** em variáveis de ambiente da aplicação, na base de dados ou em logs. A rotação DEVE manter as
   chaves antigas disponíveis para verificação, identificadas por `versaoChave`.
5. O sistema DEVE disponibilizar uma verificação da cadeia (`verificarCadeia(serie, periodo)`), corrida
   num job diário e como gate antes de cada exportação fiscal. Uma quebra DEVE gerar um alerta de
   severidade alta (ADR-0019).
6. Os documentos emitidos antes da entrada da assinatura RSA NÃO DEVEM ser reassinados. A migração DEVE
   abrir **séries novas** e marcar as antigas como encerradas para efeitos de cadeia. Reassinar seria
   fabricar prova com data falsa.
7. O hash SHA-256 actual (`hashValidacao`) DEVE ser mantido como está para os documentos antigos e deixar
   de ser escrito nos novos. É proibido apagá-lo.

### Requisito 5 — Imutabilidade

1. Depois da emissão, nenhum campo que entre na mensagem assinada, nas linhas ou nos totais DEVE ser
   alterável por nenhum caminho de código. Isto DEVE ser garantido por um trigger em PostgreSQL, além da
   camada de serviço.
2. A correcção de um documento emitido faz-se só por nota de crédito/débito ou por anulação com motivo
   (estado `CANCELADA` + `motivoCancelamento`). O documento original fica intacto.
3. A data e hora de sistema da emissão DEVE vir do relógio do servidor da base de dados, e o sistema
   DEVE recusar emitir com data de documento anterior à do último documento da mesma série.

---

## WS-3 — Modelo canónico e SAF-T (MOZ) de facturação e aquisições

### Requisito 6 — Modelo fiscal canónico

1. O sistema DEVE ter uma camada de leitura `fiscal/canonico` que projecta o domínio num modelo
   independente do formato: Cabeçalho (empresa, NUIT, período, software, moeda), Tabelas mestras
   (Clientes, Fornecedores, Produtos/Serviços, Tabela de impostos, Plano de contas), Documentos (vendas,
   aquisições, autofacturação, movimentos de mercadorias, recibos) e Lançamentos.
2. Os serializadores (ficheiro mensal WS-1, SAF-T (MOZ) WS-3/4, e um SAF-T (AO) futuro se houver clientes
   em Angola) DEVEM ler **só** do modelo canónico. Um gate de arquitectura DEVE impedir serializadores de
   importar `@prisma/client`.
3. As tabelas mestras DEVEM incluir apenas as entidades referidas pelos documentos do período.
4. Taxas de IVA e motivos de isenção DEVEM ser normalizados num catálogo versionado (código, descrição,
   base legal, vigência). `LinhaFatura.motivoIsencao` em texto livre DEVE passar a referenciar esse catálogo
   nos documentos novos. **[P]** Os códigos serão os da AT, quando publicados.

### Requisito 7 — Ficheiro SAF-T (MOZ)

1. O sistema DEVE gerar o SAF-T (MOZ) em XML a partir do modelo canónico, validado contra o XSD oficial
   **antes** de ser disponibilizado. Um ficheiro que falhe o XSD não sai.
2. O XSD oficial DEVE ser guardado no repositório por versão. **[P]** Enquanto não existir, o
   serializador é desenvolvido contra a proposta recebida em WS-0, atrás de uma *feature flag* desligada
   em produção.
3. A codificação de caracteres e o formato de datas e decimais DEVEM ser parâmetros da versão do
   serializador (o SAF-T (PT) usa Windows-1252, o padrão OCDE usa UTF-8).
4. Os documentos de aquisição (`ContaPagar` com `numeroDocumento`, `dataDocumento`, `nuitFornecedor`)
   DEVEM entrar na secção de aquisições. Uma conta a pagar sem esses três campos é reportada como
   incompleta na validação prévia, e não omitida em silêncio.
5. **[P]** Autofacturação: se o tenant emitir documentos em nome de fornecedores, tem de haver um tipo de
   série e um indicador próprios. Hoje não existem. Fica bloqueado até a AT confirmar o âmbito.

---

## WS-4 — SAF-T (MOZ) de contabilidade

### Requisito 8

1. O sistema DEVE exportar, por exercício (ADR-0033) ou por período, o plano de contas PGC-NIRF usado e
   todos os lançamentos `LANCADO` com diário, número, data, partidas, conta, débito e crédito, e a
   referência ao documento de origem quando existir.
2. Os totais de débito e crédito do ficheiro DEVEM igualar o balancete de verificação do mesmo período
   (ADR-0040). Uma diferença bloqueia a exportação.
3. Saldos de abertura DEVEM vir do encerramento do exercício anterior (ADR-0035), nunca recalculados a partir
   do histórico.

---

## WS-5 — Requisitos de certificação

### Requisito 9

1. O sistema DEVE ter uma configuração de plataforma com os dados do software: nome, versão, NUIT do
   produtor e número de certificado/autorização da AT (vazio até ser atribuído). Estes dados entram no
   cabeçalho de todas as exportações.
2. **[P]** O PDF e a impressão de cada documento fiscal DEVEM mostrar um extracto da assinatura (em PT, os
   caracteres nas posições 1, 11, 21 e 31) e a menção «Processado por programa certificado n.º …», logo
   que haja número.
3. O QR Code (`Fatura.qrCode`, hoje sempre `null`) DEVE ser gerado só quando a AT publicar a especificação.
   Até lá o campo fica `null`, e o PDF não mostra nenhum QR que pareça oficial.
4. O sistema DEVE ter um modo de formação por tenant, com séries próprias e a menção «Documento emitido
   para fins de formação» em todos os documentos. Esses documentos NUNCA entram em exportações fiscais.
5. Documentos que não são factura (proforma, cotação, encomenda) DEVEM conter a menção «Este documento não
   serve de factura».

---

## WS-6 — Preparação para transmissão em tempo real

### Requisito 10

1. A emissão de um documento fiscal DEVE escrever, na mesma transacção, um registo em
   `OutboxDocumentoFiscal` (documento, tipo, estado `PENDENTE`). Hoje nenhum consumidor o processa.
2. O modelo DEVE prever os estados `PENDENTE → ENVIADO → ACEITE | REJEITADO`, o identificador devolvido
   pela autoridade e a mensagem de erro, de modo que um adaptador ao estilo AGT (assíncrono, com consulta
   de estado) se possa ligar sem migrar documentos.
3. O sistema NÃO DEVE incluir nenhum cliente HTTP para a AT enquanto não houver especificação publicada.

---

## Requisitos não funcionais

| # | Requisito |
|---|---|
| RNF1 | A geração de um mês com 50 000 documentos DEVE ser feita em streaming (sem carregar tudo em memória) e terminar em menos de 60 s. Corre como job em background, nunca dentro de uma Server Action síncrona |
| RNF2 | Exportações e verificações de cadeia DEVEM respeitar o isolamento por tenant (ADR-0011). Um teste de integração DEVE provar que o ficheiro do tenant A não contém nenhum documento do tenant B |
| RNF3 | A assinatura acrescenta no máximo 20 ms ao p95 da emissão POS (ADR-0018). Se o KMS remoto não o garantir, assina-se num serviço local de assinatura com a chave carregada do cofre no arranque |
| RNF4 | O KMS indisponível DEVE bloquear a emissão com um erro explícito. Emitir sem assinatura e assinar depois é proibido |
| RNF5 | Cada serializador DEVE ter um *golden file* por versão em teste, e cada regra de reconciliação um teste de propriedade (Σ ficheiro = Σ mapa IVA = Σ balancete) |
| RNF6 | Todo o campo novo lido por uma regra (estado da exportação, `versaoChave`, catálogo de isenções) DEVE ter escritor em produção e um teste da transição (skill `estado-com-escritor`) |

---

## Fora de âmbito

- Submissão automática ao e-Declaração (não há API; D5).
- Facturação electrónica angolana (FE/AGT). O modelo canónico permite-a, mas é outro spec, e só se houver
  clientes em Angola.
- Ficheiro de inventário (existe em AO; em MZ não está anunciado).
- Declarações periódicas de IVA (Modelo A): já cobertas pelo ADR-0034.

---

## Questões em aberto para a AT (a resolver em WS-0)

1. Qual é o modelo exacto (colunas, tipos, formato) do ficheiro mensal, e entram recibos e documentos
   cancelados?
2. A certificação exige que o produtor seja uma entidade moçambicana?
3. A assinatura segue o modelo PT (RSA do produtor, cadeia por série) ou o modelo AO (JWS com chaves do
   contribuinte emitidas pela AT)?
4. As séries são criadas pelo contribuinte ou pela AT (como em AO)?
5. Proformas e documentos de conferência entram no SAF-T (MOZ) (`WorkingDocuments` em PT)?
6. Qual é a codificação de caracteres e quais os códigos de isenção de IVA?
7. Está prevista transmissão em tempo real, e com que calendário?

---

## Fontes

- Aviso AT/DGI de 27-03-2025, resumido por: [PwC Portugal](https://www.pwc.pt/pt/pwcinforfisco/flash/mocambique/novo-procedimento-at-mocambicana-facturas-emitidas.html),
  [DLA Piper Africa / SAL & Caldeira](https://www.dlapiperafrica.com/pt/mozambique/insights/2025/Notice-from-the-Tax-Authority-Regarding-the-Obligation-to-Submit-Invoices-),
  [Tree Consulting](https://treeconsulting.co.mz/index.php/2025/11/10/tax-alert-procedimentos-de-comunicacao-de-facturas-a-autoridade-tributaria/)
- [OCAM — Perguntas frequentes sobre a facturação electrónica](https://ocam.org.mz/2025/06/27/perguntas-frequentes-sobre-a-facturacao-electronica/)
- [Cegid — SAF-T em Moçambique](https://www.cegid.com/mz/blog/saf-t-mocambique-regras-empresas/)
- [Global Indirect Tax Management — Mozambique SAF-T update](https://globalindirecttaxmanagement.com/country-updates/mozambique/mozambique-tax-authority-update-on-saf-t-and-monthly-reporting)
- [owoode — Como emitir uma factura em Moçambique](https://owoode.com/mz/guide/como-emitir-uma-fatura) (secundária; confirmar a Lei 10/2025 e a lista provisória)
- AGT — [Gestão de certificados e chaves](https://quiosqueagt.minfin.gov.ao/doc-agt/faturacao-electronica/1/gestao.html),
  [Especificação do QR Code](https://quiosqueagt.minfin.gov.ao/doc-agt/faturacao-electronica/1/qrcode.html),
  [Comunicado SAF-T contabilidade 2025](https://portaldocontribuinte.minfin.gov.ao/noticia?id=985578)
- [PwC Angola — Facturação electrónica](https://www.pwc.com/ao/pt/servicos/advisory/consulting/facturacao-electronica.html),
  [PwC Angola — Tax Technology](https://www.pwc.com/ao/pt/servicos/tax/tax-technology.html),
  [Thomson Reuters — Angola](https://europe.thomsonreuters.com/compliance/regulatory-updates/angola)
- Linhagem PT (referência para os pressupostos [P]): [Portaria 363/2010](https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/legislacao/diplomas_legislativos/Documents/Portaria_363_2010.pdf)

---

*Xavier Francisco Nhagumbe, Engenheiro de Software — 2026-11-26*
