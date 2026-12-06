# Revisão técnica do GestPro: backlog de issues

> Commit revisto: `d7a2b3a7` (main, 2026-12-06). Revisão só de leitura. Contexto e sinais objectivos em
> [00-contexto.md](00-contexto.md); requisitos ↔ código em [rastreabilidade.md](rastreabilidade.md).

## Sumário executivo

1. **88 issues: 0 Críticas, 19 Altas, 42 Médias, 27 Baixas.** Foram descartados 66 falsos positivos e fundidos 6 duplicados (ver o fim deste documento).
2. **O núcleo transaccional aguenta**: trancas, numeração sem lacunas, partida dobrada, isolamento por tenant nos serviços e webhook Stripe. Varridos a fundo, sem achados. Os problemas estão à volta dele.
3. **A corrigir já: SEC-01.** Um GESTOR pode repor a palavra-passe de um ADMIN e ficar com a conta. Está verificado e a correcção é pequena (S). Logo a seguir, SEC-02: a autorização das páginas só existe nos `layout.tsx`.
4. **Produção não está pronta para o primeiro cliente:**
   - a imagem standalone perde a instrumentação e a guarda do #552 (RES-01);
   - não há alertas (RES-02);
   - o PITR nunca foi ensaiado e não há cópia fora do Railway (RES-03).
5. **Compliance:**
   - o trilho de auditoria não cobre facturas, caixa nem payroll (CMP-01);
   - os Termos prometem exportação total e 60 dias, e o produto dá 3 datasets e 30 dias (CMP-04);
   - a cobrança não tem guarda fiscal (CMP-08).
6. **Performance a 10×:**
   - os índices de FK nunca foram aplicados (PERF-01);
   - a paginação por cursor devolve a tabela inteira (PERF-02);
   - os KPIs com `take: 1000` dão valores errados acima de 1000 registos (PERF-03).
7. **Testes:** as golden fixtures não correm no CI (TST-01), e o teste de isolamento multi-tenant não exercita a extensão (TST-02).
8. **Funcional:** o IRPS ignora os dependentes (FUN-02, confiança Média, a validar com a skill `fiscalidade-mz`).
9. **24 quick wins** (Média ou acima, esforço S). Há 9 perguntas regulamentares que precisam de jurista antes de fechar CMP-07 e CMP-10.

## Contagem por severidade

| Crítica | Alta | Média | Baixa | Total |
|---|---|---|---|---|
| 0 | 19 | 42 | 27 | 88 |

| Categoria | Alta | Média | Baixa | Total |
|---|---|---|---|---|
| Funcional | 1 | 7 | 5 | 13 |
| Segurança | 2 | 5 | 9 | 16 |
| Performance | 4 | 4 | 2 | 10 |
| Arquitetura | 1 | 8 | 4 | 13 |
| Resiliência | 3 | 7 | 3 | 13 |
| Testes | 4 | 5 | 3 | 12 |
| Compliance | 4 | 6 | 1 | 11 |

## Tabela (severidade, depois esforço)

| ID | Título | Categoria | Sev. | Esf. | Conf. |
|---|---|---|---|---|---|
| [CMP-08](#cmp-08-a-cobrança-está-fechada-pelo-adr-0021-só-por-disciplina-falta-o-documento-fiscal-da-subscrição) | A cobrança está «fechada» pelo ADR-0021 só por disciplina; falta o documento fiscal da subscrição | Compliance | Alta | S | Média |
| [PERF-03](#perf-03-kpis-de-páginas-calculados-com-findmany-take-1000--em-vez-de-aggregatecount-e-errados-acima-de-1-000-registos) | KPIs de páginas calculados com `findMany({ take: 1000 })` em vez de `aggregate`/`count`, e errados acima de 1 000 registos | Performance | Alta | S | Alta |
| [SEC-01](#sec-01-gestor-pode-tomar-a-conta-de-um-admin-a-reposição-de-palavra-passe-e-a-gestão-de-papéis-não-verificam-o-privilégio-do-alvo) | GESTOR pode tomar a conta de um ADMIN: a reposição de palavra-passe e a gestão de papéis não verificam o privilégio do alvo | Segurança | Alta | S | Alta |
| [ARQ-01](#arq-01-a-fronteira-entre-domínios-e-o-trilho-de-auditoria-não-têm-gate-o-adr-0024-ficou-por-executar) | A fronteira entre domínios e o trilho de auditoria não têm gate: o ADR-0024 ficou por executar | Arquitetura | Alta | M | Alta |
| [CMP-01](#cmp-01-o-trilho-de-auditoria-não-cobre-facturas-caixa-payroll-nem-colaboradores-e-o-gate-do-adr-0015-não-existe) | O trilho de auditoria não cobre facturas, caixa, payroll nem colaboradores, e o gate do ADR-0015 não existe | Compliance | Alta | M | Alta |
| [CMP-04](#cmp-04-os-termos-prometem-exportação-total-e-pelo-menos-60-dias-de-acesso-o-produto-dá-3-datasets-e-30-dias) | Os Termos prometem exportação total e pelo menos 60 dias de acesso; o produto dá 3 datasets e 30 dias | Compliance | Alta | M | Alta |
| [FUN-02](#fun-02-irps-retido-sem-considerar-dependentes-o-handoff-promete-suporte-que-o-código-não-tem) | IRPS retido sem considerar dependentes; o handoff promete suporte que o código não tem | Funcional | Alta | M | Média |
| [PERF-01](#perf-01-faltam-os-índices-de-fk-que-as-cargas-de-relação-do-prisma-usam-i2i4-nunca-aplicados-116-relações-no-mesmo-padrão) | Faltam os índices de FK que as cargas de relação do Prisma usam (I2–I4 nunca aplicados; 116 relações no mesmo padrão) | Performance | Alta | M | Alta |
| [PERF-02](#perf-02-a-paginação-por-cursor-com-orderby-não-único-devolve-a-tabela-inteira-d4-e-falta-o-índice-i1-do-movimentostock) | A paginação por cursor com `orderBy` não-único devolve a tabela inteira (D4), e falta o índice I1 do MovimentoStock | Performance | Alta | M | Alta |
| [PERF-06](#perf-06-cpu-síncrona-no-pedido-pdf-do-balancete-até-3-000-linhas-11-s-de-event-loop-e-xlsx-em-memória-sem-limite-global) | CPU síncrona no pedido: PDF do balancete até 3 000 linhas (~11 s de event loop) e XLSX em memória, sem limite global | Performance | Alta | M | Média |
| [RES-01](#res-01-a-imagem-standalone-não-corre-o-hook-de-instrumentação-além-do-otel-692-perdem-se-a-guarda-de-arranque-do-552-e-as-sondas) | A imagem standalone não corre o hook de instrumentação: além do OTel (#692), perdem-se a guarda de arranque do #552 e as sondas | Resiliência | Alta | M | Média |
| [RES-02](#res-02-em-produção-não-há-alertas-nem-slos-métricas-não-recolhidas-regras-só-locais-monitor-externo-por-montar) | Em produção não há alertas nem SLOs: métricas não recolhidas, regras só locais, monitor externo por montar | Resiliência | Alta | M | Alta |
| [RES-03](#res-03-recuperação-de-dados-não-garantida-pitr-manual-restauro-nunca-ensaiado-nenhuma-cópia-fora-do-railway-e-um-apply-pode-apagar-bases) | Recuperação de dados não garantida: PITR manual, restauro nunca ensaiado, nenhuma cópia fora do Railway, e um `apply` pode apagar bases | Resiliência | Alta | M | Média |
| [SEC-02](#sec-02-a-autorização-das-páginas-vive-só-nos-layouttsx-e-pode-ser-contornada-pelo-partial-rendering-do-app-router) | A autorização das páginas vive só nos `layout.tsx` e pode ser contornada pelo partial rendering do App Router | Segurança | Alta | M | Média |
| [TST-01](#tst-01-as-golden-fixtures-de-dfc-projecção-e-balancete-nunca-correm-no-ci) | As golden fixtures de DFC, projecção e balancete nunca correm no CI | Testes | Alta | M | Alta |
| [TST-02](#tst-02-o-teste-de-isolamento-multi-tenant-não-exercita-a-extensão-de-tenant) | O «teste de isolamento multi-tenant» não exercita a extensão de tenant | Testes | Alta | M | Alta |
| [TST-03](#tst-03-a-permissão-declarada-em-cada-action-não-tem-oráculo-acções-fiscais-críticas-não-têm-teste-negativo) | A permissão declarada em cada action não tem oráculo; acções fiscais críticas não têm teste negativo | Testes | Alta | M | Média |
| [CMP-07](#cmp-07-spec-25-a-comunicação-mensal-de-facturas-está-em-vigor-desde-maio-de-2025-e-o-gestpro-não-a-produz-não-há-assinatura-nem-imutabilidade-na-base) | Spec 25: a comunicação mensal de facturas está «em vigor desde Maio de 2025» e o GestPro não a produz; não há assinatura nem imutabilidade na base | Compliance | Alta | L | Alta |
| [TST-04](#tst-04-as-trancas-de-concorrência-estão-provadas-de-forma-desigual-há-testes-por-sorte-e-transições-sem-teste) | As trancas de concorrência estão provadas de forma desigual: há testes por sorte e transições sem teste | Testes | Alta | L | Alta |
| [ARQ-07](#arq-07-totais-de-documento-o-mesmo-cálculo-está-copiado-5-vezes-o-dinheiro-passa-por-number-no-zod-e-o-núcleo-confia-no-chamador) | Totais de documento: o mesmo cálculo está copiado 5 vezes, o dinheiro passa por `number` no Zod, e o núcleo confia no chamador | Arquitetura | Média | S | Média |
| [ARQ-09](#arq-09-cerca-de-79-mil-linhas-de-código-morto-de-protótipo-incluindo-um-authprovider-com-tenant-falso-montado-em-toda-a-app) | Cerca de 7,9 mil linhas de código morto de protótipo, incluindo um AuthProvider com tenant falso montado em toda a app | Arquitetura | Média | S | Alta |
| [ARQ-10](#arq-10-configuracaofiscalstatusativo-não-está-morto-é-uma-segunda-fonte-de-verdade-do-estado-do-tenant) | `ConfiguracaoFiscal.statusAtivo` não está morto: é uma segunda fonte de verdade do estado do tenant | Arquitetura | Média | S | Alta |
| [CMP-05](#cmp-05-a-política-de-privacidade-publicada-diverge-do-sistema-em-conservação-isolamento-e-auditoria) | A Política de Privacidade publicada diverge do sistema em conservação, isolamento e auditoria | Compliance | Média | S | Alta |
| [CMP-09](#cmp-09-o-registo-público-não-prova-a-aceitação-dos-termos-e-não-há-acordo-de-subcontratação-dpa) | O registo público não prova a aceitação dos Termos e não há acordo de subcontratação (DPA) | Compliance | Média | S | Alta |
| [CMP-10](#cmp-10-subprocessadores-transferências-internacionais-e-registo-de-tratamentos-não-documentados) | Subprocessadores, transferências internacionais e registo de tratamentos não documentados | Compliance | Média | S | Média |
| [CMP-11](#cmp-11-o-apuramento-e-a-declaração-de-iva-estão-disponíveis-com-a-base-legal-por-confirmar-adr-0034-proposto-64) | O apuramento e a declaração de IVA estão disponíveis com a base legal por confirmar (ADR-0034 Proposto, #64) | Compliance | Média | S | Média |
| [FUN-01](#fun-01-venda-pos-não-volta-a-verificar-a-sessão-pos-nem-a-sessão-de-caixa-no-momento-da-venda) | Venda POS não volta a verificar a sessão POS nem a sessão de caixa no momento da venda | Funcional | Média | S | Alta |
| [FUN-06](#fun-06-documentos-fiscais-podem-ter-data-anterior-à-do-documento-anterior-da-mesma-série-e-o-pos-aceita-datavenda-do-cliente) | Documentos fiscais podem ter data anterior à do documento anterior da mesma série, e o POS aceita `dataVenda` do cliente | Funcional | Média | S | Baixa |
| [FUN-07](#fun-07-já-usado-do-módulo-é-marcado-em-fire-and-forget-e-pode-perder-se) | «Já usado» do módulo é marcado em fire-and-forget e pode perder-se | Funcional | Média | S | Média |
| [RES-04](#res-04-chamadas-a-keycloak-smtp-e-s3-sem-timeout-uma-dependência-lenta-pendura-pedidos) | Chamadas a Keycloak, SMTP e S3 sem timeout: uma dependência lenta pendura pedidos | Resiliência | Média | S | Alta |
| [RES-05](#res-05-postgres-sem-tectos-de-tempo-pool-sem-connectiontimeoutmillis-sem-statement_timeout-migrações-sem-lock_timeout) | Postgres sem tectos de tempo: pool sem `connectionTimeoutMillis`, sem `statement_timeout`, migrações sem `lock_timeout` | Resiliência | Média | S | Média |
| [RES-06](#res-06-omissões-silenciosas-em-produção-email_provider-cai-em-noop-e-storage_driver-em-local-sem-validação-de-ambiente-no-arranque) | Omissões silenciosas em produção: `EMAIL_PROVIDER` cai em `noop` e `STORAGE_DRIVER` em `local`, sem validação de ambiente no arranque | Resiliência | Média | S | Alta |
| [RES-08](#res-08-crons-sem-tranca-com-o-curl-a-repetir-em-timeout-e-a-paridade-crontabrailway-fora-do-ci) | Crons sem tranca, com o `curl` a repetir em timeout, e a paridade crontab↔Railway fora do CI | Resiliência | Média | S | Alta |
| [SEC-03](#sec-03-a-gestão-de-utilizadores-papéis-e-palavras-passe-não-fica-no-trilho-de-auditoria) | A gestão de utilizadores, papéis e palavras-passe não fica no trilho de auditoria | Segurança | Média | S | Alta |
| [SEC-04](#sec-04-força-bruta-o-ecrã-de-mudança-de-palavra-passe-é-um-oráculo-de-credenciais-sem-limite-por-ip-e-o-limite-por-conta-permite-bloquear-contas-alheias) | Força bruta: o ecrã de mudança de palavra-passe é um oráculo de credenciais sem limite por IP, e o limite por conta permite bloquear contas alheias | Segurança | Média | S | Alta |
| [SEC-05](#sec-05-a-csp-está-em-report-only-em-produção-e-sem-destino-de-relatórios-por-isso-não-tem-efeito-nenhum) | A CSP está em report-only em produção e sem destino de relatórios, por isso não tem efeito nenhum | Segurança | Média | S | Alta |
| [SEC-06](#sec-06-cadeia-de-fornecimento-do-ci-github_token-sem-permissions-e-actions-fixadas-por-tag-não-por-sha) | Cadeia de fornecimento do CI: `GITHUB_TOKEN` sem `permissions` e actions fixadas por tag, não por SHA | Segurança | Média | S | Alta |
| [TST-05](#tst-05-o-webhook-stripe-nunca-é-testado-com-uma-assinatura-nem-com-um-payload-reais) | O webhook Stripe nunca é testado com uma assinatura nem com um payload reais | Testes | Média | S | Alta |
| [TST-07](#tst-07-dois-testes-testam-uma-cópia-local-da-lógica-não-o-código-de-produção) | Dois testes testam uma cópia local da lógica, não o código de produção | Testes | Média | S | Alta |
| [TST-08](#tst-08-limiares-de-cobertura-parados-desde-julho-e-sem-a-suite-de-integração) | Limiares de cobertura parados desde Julho e sem a suite de integração | Testes | Média | S | Alta |
| [ARQ-02](#arq-02-comercial-e-finanças-dependem-um-do-outro-e-plataforma-depende-dos-domínios) | Comercial e finanças dependem um do outro, e plataforma depende dos domínios | Arquitetura | Média | M | Alta |
| [ARQ-03](#arq-03-relation-entre-domínios-contabancaria-finanças-e-os-modelos-da-reconciliação) | `@relation` entre domínios: ContaBancaria (finanças) e os modelos da reconciliação | Arquitetura | Média | M | Alta |
| [ARQ-05](#arq-05-37-páginas-e-componentes-lêem-o-prisma-directamente-saltando-a-camada-de-serviços) | 37 páginas e componentes lêem o Prisma directamente, saltando a camada de serviços | Arquitetura | Média | M | Alta |
| [ARQ-08](#arq-08-dois-formulários-e-duas-rotas-para-emitir-a-mesma-factura-e-zod-local-em-68-ficheiros-de-ui) | Dois formulários e duas rotas para emitir a mesma factura, e Zod local em 68 ficheiros de UI | Arquitetura | Média | M | Alta |
| [ARQ-11](#arq-11-fugas-ao-sistema-de-tipos-223-as-unknown-as-e-137-as-never-em-produção) | Fugas ao sistema de tipos: 223 `as unknown as` e 137 `as never` em produção | Arquitetura | Média | M | Alta |
| [CMP-03](#cmp-03-o-auditlog-não-tem-correlação-nem-redacção-e-a-base-não-o-protege-contra-alterações) | O AuditLog não tem correlação nem redacção, e a base não o protege contra alterações | Compliance | Média | M | Alta |
| [CMP-06](#cmp-06-direitos-dos-titulares-sem-ferramenta-para-o-cliente-documentos-de-colaborador-sem-remoção-candidatos-sem-eliminação-object-lock-de-10-anos-sobre-documentos-pessoais) | Direitos dos titulares sem ferramenta para o cliente: documentos de colaborador sem remoção, candidatos sem eliminação, Object Lock de 10 anos sobre documentos pessoais | Compliance | Média | M | Média |
| [FUN-03](#fun-03-o-ciclo-de-vida-da-comissão-não-acompanha-a-venda-perde-se-em-silêncio-sobrevive-à-anulação-e-ignora-devoluções) | O ciclo de vida da comissão não acompanha a venda: perde-se em silêncio, sobrevive à anulação e ignora devoluções | Funcional | Média | M | Alta |
| [FUN-04](#fun-04-o-fecho-de-período-não-grava-a-fotografia-do-balancete-nem-a-correlação-adr-0033-8284) | O fecho de período não grava a fotografia do balancete nem a correlação (ADR-0033 §8.2/§8.4) | Funcional | Média | M | Alta |
| [FUN-11](#fun-11-vendas-sem-documento-fiscal-herdadas-continuam-por-regularizar) | Vendas sem documento fiscal herdadas continuam por regularizar | Funcional | Média | M | Média |
| [PERF-05](#perf-05-a-venda-pos-tranca-a-série-no-início-da-tx-e-serializa-todas-as-vendas-do-tenant) | A venda POS tranca a série no início da tx e serializa todas as vendas do tenant | Performance | Média | M | Média |
| [PERF-08](#perf-08-o-cron-transporte-alertas-faz-oalertas--utilizadores--6-consultas-e-envia-e-mails-sem-limite-para-todos-os-tenants-num-só-pedido) | O cron `transporte-alertas` faz O(alertas × utilizadores × ~6 consultas) e envia e-mails sem limite, para todos os tenants num só pedido | Performance | Média | M | Alta |
| [PERF-09](#perf-09-pesquisas-containsinsensitive-71-usos-sem-índice-trigram-incluindo-pesquisa-por-join-sobre-movimentostock) | Pesquisas `contains`/`insensitive` (71 usos) sem índice trigram, incluindo pesquisa por JOIN sobre MovimentoStock | Performance | Média | M | Média |
| [PERF-12](#perf-12-a-linha-de-base-de-desempenho-está-por-fechar-a-fase-b-nunca-correu-e-o-gate-de-ci-é-permissivo) | A linha de base de desempenho está por fechar: a fase B nunca correu e o gate de CI é permissivo | Performance | Média | M | Alta |
| [RES-07](#res-07-envio-de-e-mail-dispara-e-esquece-sem-nova-tentativa-uma-falha-transitória-de-smtp-ou-um-deploy-perdem-a-notificação) | Envio de e-mail «dispara e esquece» sem nova tentativa: uma falha transitória de SMTP ou um deploy perdem a notificação | Resiliência | Média | M | Alta |
| [RES-09](#res-09-migrações-sem-garantia-de-expandcontract-nem-reversão-com-2-réplicas-a-servir) | Migrações sem garantia de expand/contract nem reversão com 2 réplicas a servir | Resiliência | Média | M | Média |
| [RES-10](#res-10-não-há-ambiente-de-pré-produção-o-main-publica-directamente-em-produção-contra-o-adr-0022-1) | Não há ambiente de pré-produção: o `main` publica directamente em produção, contra o ADR-0022 §1 | Resiliência | Média | M | Alta |
| [SEC-07](#sec-07-dependências-com-vulnerabilidades-conhecidas-pnpm-audit) | Dependências com vulnerabilidades conhecidas (pnpm audit) | Segurança | Média | M | Média |
| [TST-06](#tst-06-testes-de-iva-e-de-estorno-fabricam-lançamentos-por-insert-directo-e-com-número-inventado) | Testes de IVA e de estorno fabricam lançamentos por INSERT directo e com número inventado | Testes | Média | M | Alta |
| [TST-09](#tst-09-no-ci-os-e2e-retentam-em-silêncio-e-correm-contra-next-dev-não-contra-o-build-de-produção) | No CI, os E2E retentam em silêncio e correm contra `next dev`, não contra o build de produção | Testes | Média | M | Alta |
| [FUN-05](#fun-05-o-custo-das-vendas-não-é-lançado-d-61--c-32) | O custo das vendas não é lançado (D 61 / C 32) | Funcional | Média | L | Alta |
| [ARQ-13](#arq-13-serviços-acoplados-a-nextcache-com-tags-globais-quatro-delas-nunca-invalidadas) | Serviços acoplados a `next/cache` com tags globais, quatro delas nunca invalidadas | Arquitetura | Baixa | S | Alta |
| [ARQ-14](#arq-14-contrato-de-api-envelope-de-erro-próprio-não-rfc-9457-e-apipublico-sem-versão-nem-esquema-partilhado-entre-apps) | Contrato de API: envelope de erro próprio (não RFC 9457) e `/api/publico` sem versão nem esquema partilhado entre apps | Arquitetura | Baixa | S | Alta |
| [CMP-12](#cmp-12-licenças-uma-dependência-transitiva-sem-licença-não-há-copyleft-forte) | Licenças: uma dependência transitiva sem licença; não há copyleft forte | Compliance | Baixa | S | Alta |
| [FUN-08](#fun-08-os-limites-do-plano-verificam-se-fora-da-transacção-pedidos-concorrentes-ultrapassam-nos) | Os limites do plano verificam-se fora da transacção: pedidos concorrentes ultrapassam-nos | Funcional | Baixa | S | Alta |
| [FUN-09](#fun-09-o-motivo-de-ligar-ou-desligar-um-módulo-não-é-recolhido-nem-gravado) | O motivo de ligar ou desligar um módulo não é recolhido nem gravado | Funcional | Baixa | S | Alta |
| [FUN-10](#fun-10-filtro-vencida-das-contas-a-pagar-lê-um-estado-sem-escritor-actualizarvencidas-e-expirarcotacoesvencidas-são-código-morto) | Filtro «Vencida» das contas a pagar lê um estado sem escritor; `actualizarVencidas` e `expirarCotacoesVencidas` são código morto | Funcional | Baixa | S | Alta |
| [FUN-12](#fun-12-marcar-como-declarado-à-at-recolhe-dados-num-alertdialog) | «Marcar como declarado à AT» recolhe dados num AlertDialog | Funcional | Baixa | S | Alta |
| [FUN-14](#fun-14-docsstatusmd-declara-dívida-que-já-foi-paga) | `docs/status.md` declara dívida que já foi paga | Funcional | Baixa | S | Alta |
| [PERF-10](#perf-10-contextomodulos-2-round-trips-sequenciais-por-action-e-handler-sem-memoização-fora-de-rsc) | `contextoModulos`: 2 round-trips sequenciais por action e handler, sem memoização fora de RSC | Performance | Baixa | S | Média |
| [PERF-11](#perf-11-analytics-kpi-de-stock-hidrata-todos-os-saldostock-cache-por-instância-e-tags-globais) | Analytics: KPI de stock hidrata todos os `SaldoStock`, cache por instância e tags globais | Performance | Baixa | S | Média |
| [RES-11](#res-11-encerramento-o-sigterm-do-otel-corre-contra-o-processexit-do-next-e-crons-mais-longos-que-o-drenar-são-cortados) | Encerramento: o SIGTERM do OTel corre contra o `process.exit` do Next, e crons mais longos que o drenar são cortados | Resiliência | Baixa | S | Média |
| [RES-12](#res-12-runbooks-e-claudemd-contradizem-o-código-em-pontos-operacionais) | Runbooks e CLAUDE.md contradizem o código em pontos operacionais | Resiliência | Baixa | S | Alta |
| [RES-13](#res-13-entrega-o-sca-só-bloqueia-critical-não-há-scan-da-imagem-nem-de-segredos-e-o-railwayrailwayts-não-é-verificado-no-ci) | Entrega: o SCA só bloqueia «critical», não há scan da imagem nem de segredos, e o `.railway/railway.ts` não é verificado no CI | Resiliência | Baixa | S | Alta |
| [SEC-08](#sec-08-os-tokens-do-keycloak-são-lidos-sem-verificar-assinatura-iss-aud-nem-exp-e-o-canal-interno-é-http) | Os tokens do Keycloak são lidos sem verificar assinatura, `iss`, `aud` nem `exp`, e o canal interno é HTTP | Segurança | Baixa | S | Alta |
| [SEC-10](#sec-10-pii-nos-logs-identificadores-de-login-e-e-mails-sem-redacção) | PII nos logs: identificadores de login e e-mails sem redacção | Segurança | Baixa | S | Alta |
| [SEC-11](#sec-11-o-download-de-documentos-redirecciona-para-qualquer-url-https-guardado-pelo-utilizador) | O download de documentos redirecciona para qualquer URL http(s) guardado pelo utilizador | Segurança | Baixa | S | Alta |
| [SEC-12](#sec-12-ids-estrangeiros-aceites-sem-verificação-de-tenant-na-criação-e-edição-de-encomendas) | IDs estrangeiros aceites sem verificação de tenant na criação e edição de encomendas | Segurança | Baixa | S | Média |
| [SEC-13](#sec-13-o-driver-de-armazenamento-local-por-omissão-serve-o-content-type-que-o-utilizador-declarou-na-origem-da-app) | O driver de armazenamento local por omissão serve o Content-Type que o utilizador declarou, na origem da app | Segurança | Baixa | S | Alta |
| [SEC-14](#sec-14-cron-o-segredo-é-comparado-sem-tempo-constante-e-sem-limite-de-pedidos) | Cron: o segredo é comparado sem tempo constante e sem limite de pedidos | Segurança | Baixa | S | Alta |
| [SEC-15](#sec-15-o-realm-keycloak-não-tem-passwordpolicy-e-o-keycloak-exposto-na-borda-permite-contornar-o-mínimo-do-erp) | O realm Keycloak não tem `passwordPolicy`, e o Keycloak exposto na borda permite contornar o mínimo do ERP | Segurança | Baixa | S | Média |
| [SEC-16](#sec-16-iac-chave-iam-estática-de-longa-duração-guardada-no-estado-e-bucket-sem-política-awssecuretransport) | IaC: chave IAM estática de longa duração, guardada no estado, e bucket sem política `aws:SecureTransport` | Segurança | Baixa | S | Alta |
| [TST-10](#tst-10-e2e-que-saltam-em-silêncio-quando-falta-um-dado-do-seed) | E2E que saltam em silêncio quando falta um dado do seed | Testes | Baixa | S | Alta |
| [TST-11](#tst-11-o-duplo-global-de-módulos-não-é-tipado-e-põe-tudo-activo) | O duplo global de módulos não é tipado e põe tudo ACTIVO | Testes | Baixa | S | Média |
| [TST-12](#tst-12-integração-dependente-do-relógio-real-sem-corrida-nas-fronteiras-de-ano) | Integração dependente do relógio real, sem corrida nas fronteiras de ano | Testes | Baixa | S | Média |
| [SEC-09](#sec-09-a-sessão-sobrevive-até-15-minutos-ao-logout-à-desactivação-e-à-retirada-de-papéis) | A sessão sobrevive até 15 minutos ao logout, à desactivação e à retirada de papéis | Segurança | Baixa | M | Alta |
| [ARQ-04](#arq-04-adr-0025-separar-pessoas-projetos-por-executar-o-domínio-continua-monolítico) | ADR-0025 (separar pessoas-projetos) por executar: o domínio continua monolítico | Arquitetura | Baixa | L | Alta |
| [ARQ-12](#arq-12-serviços-deus-de-1-000-a-3-300-linhas-no-núcleo-fiscal) | Serviços-deus de 1 000 a 3 300 linhas no núcleo fiscal | Arquitetura | Baixa | L | Alta |

## Quick wins (Média ou superior, esforço S)

- **CMP-08** (Alta): A cobrança está «fechada» pelo ADR-0021 só por disciplina; falta o documento fiscal da subscrição
- **PERF-03** (Alta): KPIs de páginas calculados com `findMany({ take: 1000 })` em vez de `aggregate`/`count`, e errados acima de 1 000 registos
- **SEC-01** (Alta): GESTOR pode tomar a conta de um ADMIN: a reposição de palavra-passe e a gestão de papéis não verificam o privilégio do alvo
- **ARQ-07** (Média): Totais de documento: o mesmo cálculo está copiado 5 vezes, o dinheiro passa por `number` no Zod, e o núcleo confia no chamador
- **ARQ-09** (Média): Cerca de 7,9 mil linhas de código morto de protótipo, incluindo um AuthProvider com tenant falso montado em toda a app
- **ARQ-10** (Média): `ConfiguracaoFiscal.statusAtivo` não está morto: é uma segunda fonte de verdade do estado do tenant
- **CMP-05** (Média): A Política de Privacidade publicada diverge do sistema em conservação, isolamento e auditoria
- **CMP-09** (Média): O registo público não prova a aceitação dos Termos e não há acordo de subcontratação (DPA)
- **CMP-10** (Média): Subprocessadores, transferências internacionais e registo de tratamentos não documentados
- **CMP-11** (Média): O apuramento e a declaração de IVA estão disponíveis com a base legal por confirmar (ADR-0034 Proposto, #64)
- **FUN-01** (Média): Venda POS não volta a verificar a sessão POS nem a sessão de caixa no momento da venda
- **FUN-06** (Média): Documentos fiscais podem ter data anterior à do documento anterior da mesma série, e o POS aceita `dataVenda` do cliente
- **FUN-07** (Média): «Já usado» do módulo é marcado em fire-and-forget e pode perder-se
- **RES-04** (Média): Chamadas a Keycloak, SMTP e S3 sem timeout: uma dependência lenta pendura pedidos
- **RES-05** (Média): Postgres sem tectos de tempo: pool sem `connectionTimeoutMillis`, sem `statement_timeout`, migrações sem `lock_timeout`
- **RES-06** (Média): Omissões silenciosas em produção: `EMAIL_PROVIDER` cai em `noop` e `STORAGE_DRIVER` em `local`, sem validação de ambiente no arranque
- **RES-08** (Média): Crons sem tranca, com o `curl` a repetir em timeout, e a paridade crontab↔Railway fora do CI
- **SEC-03** (Média): A gestão de utilizadores, papéis e palavras-passe não fica no trilho de auditoria
- **SEC-04** (Média): Força bruta: o ecrã de mudança de palavra-passe é um oráculo de credenciais sem limite por IP, e o limite por conta permite bloquear contas alheias
- **SEC-05** (Média): A CSP está em report-only em produção e sem destino de relatórios, por isso não tem efeito nenhum
- **SEC-06** (Média): Cadeia de fornecimento do CI: `GITHUB_TOKEN` sem `permissions` e actions fixadas por tag, não por SHA
- **TST-05** (Média): O webhook Stripe nunca é testado com uma assinatura nem com um payload reais
- **TST-07** (Média): Dois testes testam uma cópia local da lógica, não o código de produção
- **TST-08** (Média): Limiares de cobertura parados desde Julho e sem a suite de integração

## Issues por categoria

### Funcional

#### [FUN-02] IRPS retido sem considerar dependentes; o handoff promete suporte que o código não tem
- **Categoria:** Funcional
- **Severidade:** Alta
- **Confiança:** Média (o código está confirmado; a forma legal da tabela de retenção não foi conferida)
- **Esforço estimado:** M
- **Evidência:**
  - `src/server/services/pessoas-projetos/payroll.service.ts:261-266`: `escalaoIRPS.findMany({ where: { …, numeroDependentes: 0 } })` está fixo.
  - O `Colaborador` não tem campo de dependentes (só `estadoCivil`, `prisma/schema/pessoas-projetos.prisma:395`).
  - `payroll-calculo.ts:128-142`: `calcularIRPS` não recebe dependentes.
  - O seed usa o art. 54 anual a dividir por 12 (`prisma/seed/payroll.ts:12-19`, `:43-49`).
  - `docs/handoff/feat-06-payroll.md:102-105` afirma que `EscalaoIRPS.numeroDependentes` já suporta tabelas por dependentes «zero código». É falso: o serviço ignora qualquer linha com `numeroDependentes > 0`.
- **Problema:**
  - A spec 06 R3.2 e a skill `fiscalidade-mz` (`SKILL.md:30-31`) pedem que a situação familiar e os dependentes sejam considerados.
  - A retenção na fonte de trabalho dependente em Moçambique usa tabelas por número de dependentes.
  - O sistema não as consegue aplicar, nem carregando-as como dados.
- **Impacto:** retenção errada (a mais) para trabalhadores com dependentes. Mapa de IRPS entregue à AT e recibos errados, ou seja, incumprimento fiscal. Hoje está escondido porque o seed só carrega a coluna 0.
- **Recomendação:**
  - Acrescentar `Colaborador.numeroDependentes`.
  - Escolher a tabela pelo `min(n, máximo carregado)`.
  - Validar a tabela de retenção vigente no Boletim da República (acto `[HUMANO]`, como a #64).
  - Corrigir o handoff.
- **Critérios de aceitação:**
  - [ ] Teste de propriedade em `payroll-calculo.test.ts`: para a mesma base, a retenção não cresce com o número de dependentes.
  - [ ] Teste de integração: folha com colaborador de 2 dependentes usa a tabela `numeroDependentes=2`.
  - [ ] Recibo e mapa IRPS reflectem o valor.
  - [ ] Fonte legal registada na `descricao` do escalão.
- **Referências:** spec 06 R3.2; skill `fiscalidade-mz`; `docs/handoff/feat-06-payroll.md`.
- **Labels:** `area:payroll`, `fiscal`, `needs-info`

#### [FUN-01] Venda POS não volta a verificar a sessão POS nem a sessão de caixa no momento da venda
- **Categoria:** Funcional
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `src/lib/validations/vendas.ts:126-136`: só exige que `sessaoPOSId` e `sessaoCaixaId` existam no pedido.
  - `src/server/services/comercial/venda.service.ts:485-597` (`_criarEmTx`): nunca lê `SessaoPOS` nem `SessaoCaixa`.
  - `venda.service.ts:587`: a única verificação indirecta é `registarMovimentoCaixa`, e só corre `if (input.sessaoCaixaId && dinheiro.greaterThan(0))`.
  - `caixa.service.ts:335` (`exigirSessaoCaixaAbertaDoUtilizador`) só é chamado na abertura.
  - O ADR-0041 §6 (`docs/decisions/ADR-0041…:90-94`) põe o travão do e-mail e o da sessão na abertura e assume que a sessão continua válida.
  - Nenhum teste em `test/integration/venda-pos*.ts` ou `pos-*.ts` cobre uma venda numa sessão FECHADA ou SUSPENSA.
- **Problema:** uma venda paga só por cartão, M-Pesa ou crédito é aceite sobre uma `SessaoPOS` já FECHADA ou SUSPENSA. Isto inclui as sessões que o fecho de caixa fecha (`sessao-pos-caixa.ts:39-42`). Também é aceite sobre a sessão de outro utilizador, ou com um `sessaoCaixaId` que não é o da `SessaoPOS`.
- **Impacto:**
  - Um terminal deixado aberto noutro separador emite Factura-Recibo depois do fecho do caixa. A venda fica pendurada numa sessão fechada e foge ao resumo do fecho.
  - Um utilizador com o e-mail por confirmar pode emitir com o id da sessão de um colega, contornando o travão da spec 21 R4.
- **Recomendação:** dentro da tx de `_criarEmTx`, antes do número de série:
  - `SELECT … FROM "SessaoPOS" WHERE id=… AND "tenantId"=… FOR SHARE`;
  - exigir `status='ABERTA'`, `sessaoCaixaId` igual ao do pedido e caixa ABERTA do `ctx.userId`;
  - respeitar a ordem de trancas `SessaoPOS → SessaoCaixa`.
- **Critérios de aceitação:**
  - [ ] Teste de integração: venda só a cartão numa SessaoPOS FECHADA → `SESSAO_POS_FECHADA` e nenhum documento, stock ou número consumido.
  - [ ] O mesmo com uma SessaoPOS de outro utilizador e com um `sessaoCaixaId` diferente.
  - [ ] Corrida determinista entre o fecho de caixa e uma venda a cartão (molde `caixa-fecho-tranca-558.test.ts`).
- **Referências:** ADR-0041 §6; spec 21 R4; `sessao-pos-caixa.ts:20`.
- **Labels:** `area:vendas-pos`, `fiscal`, `ready-for-agent`

#### [FUN-06] Documentos fiscais podem ter data anterior à do documento anterior da mesma série, e o POS aceita `dataVenda` do cliente
- **Categoria:** Funcional
- **Severidade:** Média
- **Confiança:** Baixa (não encontrei requisito escrito; falta confirmação legal)
- **Esforço estimado:** S
- **Evidência:**
  - `src/lib/validations/common.ts:205-214`: `dataDocumento` só limita o ano.
  - `faturacao.service.ts` `numerarDocumento` (~`:425-431`): usa a data só para o ano da série.
  - `src/lib/validations/vendas.ts:118`: `dataVenda: z.coerce.date().optional()` no `criarVenda`, chamado pelo terminal.
  - `venda.service.ts:327`.
- **Problema:** o número n+1 pode ter data anterior ao número n, porque o hash encadeado (#336) não verifica a ordem.
- **Impacto:** risco de não conformidade com as regras de faturação e com o SAF-T (spec 25).
- **O que falta verificar:** se o regulamento moçambicano exige ordem cronológica dentro da série.
- **Recomendação:** recusar `DATA_ANTERIOR_AO_ULTIMO_DOCUMENTO_DA_SERIE` com a série trancada, e não aceitar `dataVenda` em origem POS.
- **Critérios de aceitação:**
  - [ ] Integração: emitir com data anterior à do último documento da série → recusa, sem número consumido.
  - [ ] POS ignora `dataVenda`.
- **Referências:** spec 25; #336.
- **Labels:** `fiscal`, `needs-info`

#### [FUN-07] «Já usado» do módulo é marcado em fire-and-forget e pode perder-se
- **Categoria:** Funcional
- **Severidade:** Média
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - `src/server/safe-action.ts:215-221`: `void marcarModuloUsado(...).catch(log.warn)`.
  - `src/server/modulos/estado.ts:63-67`: o estado lê `primeiraActivacaoEm`.
  - `src/lib/modulos.ts:509-513`: sem esse campo, a perda de direito dá `INDISPONIVEL` em vez de `LEITURA`.
- **Problema:** se a escrita falhar, ou o processo terminar antes dela, um módulo com dados passa a INDISPONIVEL na descida de plano. O cliente deixa de ver os seus dados.
- **Impacto:** viola a spec 26 R6.1 e R2.5 («a primeira escrita bem-sucedida… SHALL preenchê-la»).
- **Recomendação:** marcar dentro da tx do handler, ou com `after()` mais reconciliação periódica: módulo com linhas de dados e sem `primeiraActivacaoEm` passa a usado.
- **Critérios de aceitação:**
  - [ ] Teste com `marcarModuloUsado` a falhar → reconciliação marca o módulo.
  - [ ] Descida de plano dá LEITURA.
- **Referências:** ADR-0051 §3. **Já documentado** (`docs/status.md:16`).
- **Labels:** `area:modulos`

#### [FUN-03] O ciclo de vida da comissão não acompanha a venda: perde-se em silêncio, sobrevive à anulação e ignora devoluções
- **Categoria:** Funcional
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `venda.service.ts:393-410`: a comissão é registada depois do commit, «best-effort». Uma falha fica só no log e não há reprocessamento.
  - `venda.service.ts:746-749` e `:972-975`: a anulação e a transição só cancelam comissões `PENDENTE`.
  - `comissao.interface.ts:52-54`: `APROVADA → PAGA`.
  - `payroll.service.ts:501-506`: a folha soma todas as comissões `APROVADA` do mês, sem olhar ao estado da venda.
  - `devolucao.service.ts` e `troca.service.ts` não têm nenhuma referência a comissão.
- **Problema:**
  - Uma venda anulada depois de a comissão ser aprovada continua a pagar comissão na folha.
  - Uma devolução parcial não reduz a comissão.
  - Uma venda pode ficar sem comissão sem ninguém saber.
- **Impacto:** salários pagos a mais ou a menos, com lançamento contabilístico de gasto com pessoal errado.
- **Recomendação:**
  - Registar a comissão na tx da venda, ou numa tabela de pendentes com reprocessamento.
  - Na anulação, cancelar também as `APROVADA` ainda não pagas e gerar um acerto negativo nas `PAGA`.
  - A devolução gera um acerto proporcional.
- **Critérios de aceitação:**
  - [ ] Integração: venda → aprovar comissão → anular venda → a folha do mês não inclui a comissão.
  - [ ] Devolução de 50% → comissão efectiva reduzida a metade.
  - [ ] Falha injectada no `registarComissao` → a venda falha ou a comissão fica pendente e visível.
- **Referências:** spec 10 R4.2; spec 06 R2.3; `docs/handoff/feat-06-payroll.md:114-117`.
- **Labels:** `area:vendas`, `area:payroll`, `ready-for-agent`

#### [FUN-04] O fecho de período não grava a fotografia do balancete nem a correlação (ADR-0033 §8.2/§8.4)
- **Categoria:** Funcional
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `prisma/schema/financas.prisma:384-406`: `PeriodoContabil` não tem fotografia, `requestId` nem `keycloakSub`.
  - `contabilidade.service.ts:2276-2283`: o fecho grava só `estado`, `fechadoEm` e `fechadoPorId`.
  - `ADR-0033…:211-217` diz que o fecho grava o balancete tal como estava.
  - O `EncerramentoExercicio` já tem fotografia (`financas.prisma:444-448`).
- **Problema:** com `ContaPGC` mutável, um balancete recalculado mais tarde mostra outras etiquetas. O fecho não é reproduzível como evidência.
- **Impacto:** auditabilidade fiscal. O próprio `status.md` diz «impeditivo do primeiro fecho real».
- **Recomendação:** coluna `fotografia Json` + `keycloakSub` + `requestId` em `PeriodoContabil`, preenchidas no `fecharPeriodo`. Reutilizar o formato do encerramento.
- **Critérios de aceitação:**
  - [ ] Fechar um período grava a fotografia com código e nome à data.
  - [ ] Renomear a conta depois mantém a fotografia.
  - [ ] Teste em `periodo-trancamento.test.ts`.
- **Referências:** ADR-0033 §8. **Já documentado** em `docs/status.md` («Ciclo contabilístico», dívida 1).
- **Labels:** `area:contabilidade`, `auditoria`

#### [FUN-11] Vendas sem documento fiscal herdadas continuam por regularizar
- **Categoria:** Funcional
- **Severidade:** Média
- **Confiança:** Média (o estado da base não foi verificado)
- **Esforço estimado:** M
- **Evidência:**
  - `docs/status.md:24-29`: o `scripts/regularizar-vendas-encomenda.ts --aplicar` está «por fazer»; o dry-run no `demo` lista 12 vendas.
  - `docs/status.md:63`: #335, as vendas POS anteriores ao ADR-0041 não têm documento.
- **Impacto:** receitas sem factura nem lançamento. A DRE e o IVA ficam incompletos nos períodos afectados.
- **Recomendação:** correr o dry-run por tenant, aplicar e decidir a #335.
- **Critérios de aceitação:**
  - [ ] Consulta «vendas CONCLUIDA/FATURADA sem `faturaId`» devolve 0 por tenant, ou as excepções ficam registadas.
- **Referências:** ADR-0041 §9 (adenda); #612; #335. **Já documentado.**
- **Labels:** `fiscal`, `ready-for-human`

#### [FUN-05] O custo das vendas não é lançado (D 61 / C 32)
- **Categoria:** Funcional
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** L
- **Evidência:**
  - `docs/decisions/ADR-0041…:121-125` põe-no fora de âmbito.
  - `venda.service.ts:551-563`: `baixarStock` sem lançamento.
  - O `CLAUDE.md` confirma o mesmo.
- **Problema e impacto:** a DRE mostra a margem igual à receita, e o inventário contabilístico não desce com as vendas. Isto distorce o balanço, a DFC (variação de inventários) e a estimativa de imposto no encerramento (ADR-0035).
- **Recomendação:** custo médio ponderado em `MovimentoStock` e lançamento na mesma tx, com período resolvido.
- **Critérios de aceitação:**
  - [ ] Golden de uma venda: D 61x / C 32x ao custo médio.
  - [ ] A DRE passa a mostrar a margem.
  - [ ] Teste da DFC continua a articular.
- **Referências:** ADR-0041 §9. **Já documentado** (`docs/status.md`, «Dívida declarada» do ADR-0041).
- **Labels:** `area:contabilidade`, `area:inventario`, `needs-triage`

#### [FUN-08] Os limites do plano verificam-se fora da transacção: pedidos concorrentes ultrapassam-nos
- **Categoria:** Funcional
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `src/server/billing/limites-plano.ts:73-81`: conta e depois decide.
  - `user-admin.service.ts:122-126` (com `prismaBase`, fora de tx; chamado em `:335`, antes da tx de `:426`).
  - `stock.service.ts:105-114`.
- **Problema e impacto:** dois convites em paralelo no limite criam N+1 utilizadores ou armazéns. É fuga de receita de baixa gravidade.
- **Recomendação:** `pg_advisory_xact_lock(hashtext('limite:'||tenantId||recurso))` na tx de criação, com a contagem lá dentro.
- **Critérios de aceitação:**
  - [ ] Teste determinista de corrida (molde `caixa-fecho-tranca-558`) em `limites-plano-98.test.ts`: só um passa.
- **Referências:** ADR-0027 §3; #98.
- **Labels:** `area:billing`, `ready-for-agent`

#### [FUN-09] O motivo de ligar ou desligar um módulo não é recolhido nem gravado
- **Categoria:** Funcional
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `src/server/actions/modulos.actions.ts:14-17`: o schema não tem `motivo`.
  - `modulos.service.ts:119` e `:195`: `_motivo` não é usado.
  - O AuditLog vem só da extensão (`audit-extension.ts:47`), sem motivo.
- **Problema:** a spec 26 R4.5 pede autor, módulo, antes e depois, e **motivo opcional**.
- **Recomendação:** campo opcional na rota de confirmação, persistido num `AuditLog` explícito.
- **Critérios de aceitação:**
  - [ ] Desligar com motivo → o `AuditLog` contém o motivo.
  - [ ] Teste em `modulos-servico-26.test.ts`.
- **Referências:** spec 26 R4.5.
- **Labels:** `area:modulos`

#### [FUN-10] Filtro «Vencida» das contas a pagar lê um estado sem escritor; `actualizarVencidas` e `expirarCotacoesVencidas` são código morto
- **Categoria:** Funcional
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `src/app/(dashboard)/fornecedores/contas-pagar/page.tsx:135`: opção `{ value: 'VENCIDA' }`.
  - `conta-pagar.service.ts:338`: filtra `status` literal.
  - `conta-pagar.service.ts:405-415` (`actualizarVencidas`) e `compras.service.ts:937-947` não são chamados em produção. Por decisão da #79 não há cron (`test/integration/conta-pagar-vencidas-79.test.ts:11`).
- **Problema:** o filtro devolve sempre uma lista vazia. Uma conta vencida aparece em «Aberta». O KPI está certo porque usa `vencidas: true`.
- **Recomendação:** o filtro «Vencida» deve usar `vencidas: true`. Apagar os dois escritores mortos ou ligá-los a um cron.
- **Critérios de aceitação:**
  - [ ] Integração: conta vencida aparece no filtro «Vencida».
- **Referências:** #79; regra «estado com escritor» do `CLAUDE.md`.
- **Labels:** `area:compras`, `ready-for-agent`

#### [FUN-12] «Marcar como declarado à AT» recolhe dados num AlertDialog
- **Categoria:** Funcional
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `src/app/(dashboard)/contabilidade/iva/[periodoId]/_components/marcar-declarado-alert-dialog.tsx:116-160`: `FormField` de data e de referência dentro do `AlertDialog`.
  - A rota dedicada `declarar/page.tsx:20-21` só faz `redirect`.
- **Problema:** viola a regra «um campo de texto é formulário, logo é rota» do `CLAUDE.md`. A acção é irreversível e tranca a reabertura do período.
- **Recomendação:** formulário em `/contabilidade/iva/[periodoId]/declarar`. O AlertDialog fica só para confirmar.
- **Critérios de aceitação:**
  - [ ] Rota com formulário e E2E a declarar.
  - [ ] Nenhum `Input` dentro de `AlertDialog` (gate opcional).
- **Referências:** `CLAUDE.md`, UI; skill `ui-conventions`.
- **Labels:** `area:ui`, `area:iva`

#### [FUN-14] `docs/status.md` declara dívida que já foi paga
- **Categoria:** Funcional
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `docs/status.md:63`: «`processarDevolucao` e `criarTroca` sem ecrã, número de troca inventado». Desmentido por `src/app/(dashboard)/vendas/trocas/nova/page.tsx` e `troca.service.ts:326-329` mais `tenant-bootstrap.ts:183` (série TRC).
  - `docs/status.md`, ciclo contabilístico: «sétima pré-condição ausente». Desmentido por `contabilidade.service.ts:2259-2272`.
  - `docs/status.md`, DFC: «`CommandPalette` sem filtro por permissão». Desmentido por `src/components/layout/CommandPalette.tsx:148-151`.
- **Impacto:** a triagem trabalha sobre dívida fantasma e a dívida real perde peso.
- **Recomendação:** rever as secções «Dívida declarada».
- **Critérios de aceitação:**
  - [ ] Cada item tem uma issue aberta ou um commit que o fecha.
- **Labels:** `docs`

### Segurança

#### [SEC-01] GESTOR pode tomar a conta de um ADMIN: a reposição de palavra-passe e a gestão de papéis não verificam o privilégio do alvo
- **Categoria:** Segurança
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/prisma/seed/rbac.ts:517-541`: o GESTOR fica com `admin:gerir_utilizadores` e `admin:gerir_roles`, porque nenhuma das duas está na lista `restricted`.
  - `apps/erp/src/server/actions/plataforma.actions.ts:115-127`: `reporPalavraPasse` só pede `admin:gerir_utilizadores` e devolve a palavra-passe temporária ao chamador.
  - `apps/erp/src/server/services/plataforma/user-admin.service.ts:477-491`: `reporPalavraPasse` faz só `findUser`. Não chama `exigirPermissoesDelegaveis` nem compara as permissões do alvo com as do actor.
  - `user-admin.service.ts:563-596`: `atribuirRoles` só valida os papéis **concedidos**. Retirar o ADMIN a outro administrador passa, desde que não seja o último.
  - `user-admin.service.ts:643-671`: `actualizarRole` não recusa `isSystem`. Um GESTOR pode reescrever as permissões do papel `ADMIN` para um subconjunto das suas.
  - `user-admin.service.ts:522-551`: `desactivarUtilizador` também actua sobre um ADMIN.
- **Problema:** a regra #181 («só delega o que tem») cobre apenas a concessão. Não cobre as acções sobre utilizadores ou papéis com mais privilégio do que o actor.
- **Impacto:** escalada vertical dentro do tenant.
  1. O GESTOR repõe a palavra-passe de um ADMIN e recebe a temporária.
  2. Usa-a em `/auth/mudar-palavra-passe` (o estado «conta por activar» é aceite).
  3. Entra como ADMIN, com todas as permissões, incluindo encerrar o exercício e configurar módulos.
  4. Em alternativa, rebaixa todos os ADMIN editando o papel de sistema.
- **Recomendação:**
  - Criar `exigirAlvoDominado(alvo, actor)`: as permissões efectivas do alvo têm de estar contidas nas do actor. Aplicá-la em `reporPalavraPasse`, `actualizarUtilizador`, `desactivarUtilizador`, `reactivarUtilizador` e `atribuirRoles`, nas versões antes e depois.
  - Em `actualizarRole`/`removerRole`, recusar papéis `isSystem` (ou pelo menos o `ADMIN`) a quem não seja ADMIN.
- **Critérios de aceitação:**
  - [ ] Teste de integração: um GESTOR a chamar `reporPalavraPasse` sobre um ADMIN recebe `PERMISSAO_NAO_DELEGAVEL` (ou 404), e o Keycloak não é chamado.
  - [ ] Teste: um GESTOR a chamar `actualizarRole` sobre o papel ADMIN é recusado.
  - [ ] Teste: um GESTOR a chamar `atribuirRoles` para retirar o ADMIN a outro administrador é recusado.
  - [ ] Teste: um ADMIN continua a conseguir todas as operações acima.
- **Referências:** ASVS 4.0 V4.1.3, V4.2.1; OWASP A01:2021; issue #181.
- **Labels:** security, authz, privilege-escalation, ready-for-agent

#### [SEC-02] A autorização das páginas vive só nos `layout.tsx` e pode ser contornada pelo partial rendering do App Router
- **Categoria:** Segurança
- **Severidade:** Alta
- **Confiança:** Média
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/src/lib/auth.ts:489-536`: `exigirPermissaoPagina` está documentada para ser chamada «no `layout.tsx` de cada módulo».
  - Há 32 layouts com essa guarda. Só 49 das 434 `page.tsx` verificam permissão (`exigirPermissaoPagina`, `permissoesDoPedido` ou `exigirPlataformaAdmin`).
  - Exemplos:
    - `src/app/(dashboard)/core-tenancy/auditoria/layout.tsx` guarda com `admin:ver_auditoria`; a `page.tsx:115-116` só chama `exigirSessaoDeTenant()` e depois `auditService.listar` (linha 52).
    - `core-tenancy/utilizadores/page.tsx:94` e `:51` seguem o mesmo padrão.
    - `rh/payroll/[id]/page.tsx:31-40` chama `PayrollService.obterRecibo` sem verificar permissão.
  - Os serviços recebem só `{tenantId,userId}` e não verificam permissões.
  - O próprio código reconhece o risco em `plataforma/planos/page.tsx:15-16`: «a guarda repete-se aqui: o layout e a página renderizam em paralelo».
- **Problema:** o Next renderiza layouts e páginas em paralelo, e numa navegação RSC só renderiza os segmentos que o `Next-Router-State-Tree` do cliente diz faltarem. Um pedido RSC forjado que declare o layout já presente faz o servidor renderizar só a página, e a guarda não corre. Quando a guarda devolve `<SemPermissao/>` em vez de lançar, o segmento da página pode ir na mesma no payload.
- **Impacto:**
  - Qualquer utilizador autenticado do tenant lê dados de ecrãs a que o papel ou o módulo não lhe dão acesso. Exemplo: o OPERADOR, que não tem `admin:ver_auditoria` nem `admin:ver_utilizadores`, vê o trilho de auditoria e a lista de utilizadores com e-mails.
  - Também se lêem dados de módulos DESLIGADOS (ADR-0051).
  - O isolamento entre tenants mantém-se.
- **Recomendação:**
  - Mover a verificação para a página, ou para o serviço de leitura, com `exigirPermissaoPagina(rota)` (ou `permissoesDoPedido()`) no topo de cada `page.tsx` antes de qualquer leitura.
  - Acrescentar um gate em `scripts/gate-*.mjs` que recuse uma `page.tsx` sob uma rota de `permissoes-rotas.ts` que não chame a guarda.
- **Critérios de aceitação:**
  - [ ] Gate novo verde, com zero páginas protegidas só pelo layout.
  - [ ] E2E (ou teste com `fetch` RSC): uma sessão OPERADOR pede `/core-tenancy/auditoria` com `RSC: 1` e um `Next-Router-State-Tree` que inclui o layout. O payload não contém linhas de `AuditLog`.
  - [ ] O mesmo teste para uma página de um módulo DESLIGADO.
- **Referências:** ASVS V4.1.1, V4.1.5; OWASP A01:2021; documentação do Next.js («Authentication → Layouts and auth checks»).
- **Labels:** security, authz, nextjs, ready-for-agent

#### [SEC-03] A gestão de utilizadores, papéis e palavras-passe não fica no trilho de auditoria
- **Categoria:** Segurança
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/server/db/audit-extension.ts:11-12`: `User`, `Role`, `UserRole` e `RolePermission` estão em `AUDIT_MODELS`, e `User`/`Role` em `CRITICAL_ENTITIES`. Mas a extensão só vê o cliente estendido.
  - `user-admin.service.ts` escreve tudo por `prismaBase`, nas linhas 435, 517, 548, 589-590, 626-630, 654-665 e 698.
  - `reporPalavraPasse` (477-491) só escreve no Keycloak.
  - Não há nenhuma chamada a `auditLog` no ficheiro.
- **Problema:** concessão e retirada de papéis, alteração de permissões de papéis, reposições de palavra-passe e (des)activações não deixam `AuditLog`.
- **Impacto:** uma escalada como a do SEC-01, ou um abuso interno, não deixa rasto forense. Contraria o ADR-0015 e a promessa do próprio `AUDIT_MODELS`.
- **Recomendação:** escrever `AuditLog` explicitamente, na mesma tx, em cada operação, como faz `encerramento-exercicio.service.ts`. A reposição de palavra-passe regista a acção e o alvo, nunca o valor.
- **Critérios de aceitação:**
  - [ ] Teste de integração: `atribuirRoles`, `actualizarRole`, `removerRole`, `reporPalavraPasse` e `desactivarUtilizador` criam cada um uma linha `AuditLog` com actor, alvo e antes/depois.
  - [ ] Teste: a palavra-passe temporária não aparece em `AuditLog.data`.
- **Referências:** ASVS V7.1.3, V7.2.2; OWASP A09:2021; ADR-0015.
- **Labels:** security, audit, ready-for-agent
- **Deduplicação:** Absorve o CMP-02 (alterações de papéis e permissões sem trilho, vistas pela dimensão Compliance).

#### [SEC-04] Força bruta: o ecrã de mudança de palavra-passe é um oráculo de credenciais sem limite por IP, e o limite por conta permite bloquear contas alheias
- **Categoria:** Segurança
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/app/(auth)/auth/mudar-palavra-passe/actions.ts:38-46` e `:57-59`:
    - a chave é só `${email}::mudanca`, sem chave por IP;
    - a chamada é `autenticarPorPalavraPasse(email, actual)`;
    - a resposta distingue «actual incorrecta», «conta desactivada» e «convite por concluir».
  - `apps/erp/src/lib/auth.ts:255-262` e `src/server/security/rate-limiter.ts:233-237`: 10 falhas em 15 minutos por identificador. Qualquer pessoa pode bloquear o login de uma vítima conhecida.
  - `infra/railway/keycloak-borda/Caddyfile`, bloco `@realm`, publica `/realms/gespro/*`, incluindo o formulário de login e a consola de conta do Keycloak. Ali o limitador do ERP não actua: só fica a `bruteForceProtected` do realm (`infra/keycloak/realm-gespro.json`, sem `failureFactor`, logo o valor por omissão).
- **Problema:** password spraying (uma palavra-passe contra muitos e-mails) passa pelo `/auth/mudar-palavra-passe` sem limite por IP. As chaves `::mudanca` e `::login` são independentes, o que duplica as tentativas por conta. O bloqueio por conta é um vector de negação de serviço.
- **Impacto:** compromisso de contas com palavras-passe fracas, e bloqueio dirigido de utilizadores (por exemplo, o ADMIN no fecho do mês).
- **Recomendação:**
  - Aplicar a chave por IP (`${ip}::login`) e contar falhas no mesmo balde que o login.
  - Responder de forma uniforme às recusas.
  - Considerar backoff progressivo em vez de bloqueio duro por conta, ou CAPTCHA depois de N falhas.
  - Na borda, restringir `/realms/gespro/` ao estritamente necessário (por exemplo, excluir `/account` e `/protocol/openid-connect/auth` se não forem usados), ou definir `failureFactor` e `permanentLockout: false` explicitamente.
- **Critérios de aceitação:**
  - [ ] Teste unitário: 11 pedidos ao `mudarPalavraPasse` a partir do mesmo IP, com e-mails diferentes, dão recusa por limite.
  - [ ] Teste: falhas em `::mudanca` contam para o mesmo balde de `::login`.
  - [ ] Caddyfile revisto com teste de que `/realms/gespro/account` responde 404, se essa for a decisão.
- **Referências:** ASVS V2.2.1, V2.2.2; OWASP A07:2021; ADR-0029 §4.
- **Labels:** security, authn, rate-limit, ready-for-agent

#### [SEC-05] A CSP está em report-only em produção e sem destino de relatórios, por isso não tem efeito nenhum
- **Categoria:** Segurança
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/proxy.ts:125` e `src/lib/security/headers.ts:63-66`: o enforcement só acontece com `CSP_ENFORCE=true`.
  - `.railway/railway.ts:89-131` (env do ERP) não define `CSP_ENFORCE`.
  - `buildCspPolicy` (`headers.ts:38-54`) não tem `report-uri` nem `report-to`.
- **Problema:** em produção o browser não aplica a política e ninguém recebe as violações.
- **Impacto:** perde-se a defesa em profundidade contra XSS. Qualquer XSS futuro (por exemplo, o vector do SEC-13 com o driver local) não encontra barreira.
- **Recomendação:** acrescentar `report-to` (ou um endpoint interno) já, correr o smoke previsto e pôr `CSP_ENFORCE=true` no Railway. A excepção `/registo` mantém-se.
- **Critérios de aceitação:**
  - [ ] `railway.ts` define `CSP_ENFORCE: "true"`.
  - [ ] Teste de `headers.ts`: em produção o cabeçalho é `Content-Security-Policy` e inclui directiva de relatório.
  - [ ] E2E/a11y verde com a CSP aplicada.
- **Referências:** ASVS V14.4.3; OWASP A05:2021.
- **Labels:** security, headers, config

#### [SEC-06] Cadeia de fornecimento do CI: `GITHUB_TOKEN` sem `permissions` e actions fixadas por tag, não por SHA
- **Categoria:** Segurança
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `.github/workflows/ci.yml` e `.github/workflows/perf.yml` não têm nenhum bloco `permissions:`.
  - Todas as `uses:` estão por tag móvel: `actions/checkout@v7`, `pnpm/action-setup@v6`, `actions/setup-node@v7`, `actions/cache@v6`, `actions/upload-artifact@v7`, `grafana/setup-k6-action@v1`, `hashicorp/setup-terraform@v4`.
  - Os jobs usam `secrets.AUTH_SECRET` (`ci.yml:170,269,364`).
  - Contraste: o `Dockerfile:28` fixa a imagem Node por digest, o que está bem.
- **Problema:** uma tag reescrita numa action de terceiros (o precedente do tj-actions) corre com o token por omissão do repositório, eventualmente de escrita, e com os segredos do CI.
- **Impacto:** compromisso do repositório e fuga de segredos do CI.
- **Recomendação:** `permissions: contents: read` no topo, alargando por job se for preciso. Fixar cada action por SHA completo, com comentário da versão, e ligar o Dependabot para `github-actions`.
- **Critérios de aceitação:**
  - [ ] As duas workflows declaram `permissions` mínimas.
  - [ ] `grep -E 'uses: [^@]+@v[0-9]' .github/workflows/*.yml` não devolve nada.
  - [ ] `.github/dependabot.yml` inclui o ecossistema `github-actions`.
- **Referências:** ASVS V14.2.4; OWASP A08:2021; guia de hardening do GitHub Actions.
- **Labels:** security, supply-chain, ci

#### [SEC-07] Dependências com vulnerabilidades conhecidas (pnpm audit)
- **Categoria:** Segurança
- **Severidade:** Média
- **Confiança:** Média
- **Esforço estimado:** M
- **Evidência:**
  - `docs/review/.sinais/audit-prod.txt`: 86 vulnerabilidades em produção (36 high, 44 moderate).
  - `audit-all.txt`: 161 no total (76 high, 1 critical). O sumário não identifica a crítica.
  - Highs de produção mais relevantes:
    - `fast-uri <3.1.7` (SSRF/host confusion), via `@hookform/resolvers>ajv`;
    - `lodash <=4.17.23` (`_.template`), via `recharts`;
    - `brace-expansion` e `minimatch` (ReDoS/DoS), via `exceljs>archiver`;
    - `effect <=3.22.0` (ReDoS), via `@hookform/resolvers`;
    - `mysql2 <3.22.0` e `deepmerge-ts`, via `prisma`;
    - `browserslist` e `source-map-js`, via o `next` do site.
- **Problema:** dependências transitivas desactualizadas. Nenhuma prova de caminho explorável foi encontrada: os globs não são controlados pelo utilizador, e `mysql2` não é usado em runtime.
- **Impacto:** risco latente de DoS ou SSRF se um caminho ficar alcançável. Ruído que esconde avisos reais.
- **Recomendação:** `pnpm update` dirigido e `pnpm.overrides` para `fast-uri>=3.1.7`, `lodash>=4.17.24`, `brace-expansion`, `minimatch` e `effect`. Ligar `pnpm audit --prod --audit-level high` como gate no CI e identificar a vulnerabilidade crítica de `audit-all`.
- **Critérios de aceitação:**
  - [ ] `pnpm audit --prod --audit-level high` sai com 0.
  - [ ] Gate no `ci.yml`.
  - [ ] `pnpm check` e `pnpm build` verdes.
- **Referências:** ASVS V14.2.1; OWASP A06:2021.
- **Labels:** security, dependencies
- **Deduplicação:** Absorve a parte de SCA do RES-13 (o gate só bloqueia «critical»).

#### [SEC-08] Os tokens do Keycloak são lidos sem verificar assinatura, `iss`, `aud` nem `exp`, e o canal interno é HTTP
- **Categoria:** Segurança
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/server/auth/direct-grant.ts:64-80`: `payloadDoToken` decodifica base64 «sem verificar assinatura».
  - `sub`, `email_verified` e `realm_access.roles` (`plataforma-admin`) saem daí (linhas 82-114). A renovação faz o mesmo em `auth.ts:399-402`.
  - `infra/railway/servicos.ts:167`: `KEYCLOAK_ISSUER_INTERNO = http://…:8080`.
- **Problema:** a confiança assenta só no canal de rede. O papel de administrador de plataforma, o mais poderoso, é decidido por um claim não verificado.
- **Impacto:** quem conseguir interpor-se na rede privada, ou um `KEYCLOAK_ISSUER_INTERNO` mal configurado, injecta identidade e o papel `plataforma-admin`.
- **Recomendação:** verificar o access token com `jose` e o JWKS do realm (`iss` = issuer público, `azp`/`aud` = `gespro-erp`, `exp`) antes de ler os claims. A cache do JWKS mantém o custo baixo.
- **Critérios de aceitação:**
  - [ ] Teste unitário: um token com assinatura inválida, outro `iss` ou `exp` passado dá `indisponivel`/recusa, e `plataformaAdmin` fica `false`.
- **Referências:** ASVS V3.5.3, V51.4 (OIDC); RFC 7519 §7.2.
- **Labels:** security, authn, oidc

#### [SEC-10] PII nos logs: identificadores de login e e-mails sem redacção
- **Categoria:** Segurança
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `direct-grant.ts:137` e `:190`: `logger.info({ identificador, … })` em cada recusa.
  - `lib/auth.ts:264-267`: `{ ip, identificador }`.
  - `mudar-palavra-passe/actions.ts:80`: `{ email }`.
  - `observability/logger.ts:25-42`: as listas de redacção não incluem `email` nem `identificador`.
- **Problema:** e-mails ficam nos logs (e no OTLP) sem pseudonimização. Uma palavra-passe escrita por engano no campo do e-mail também vai parar ao log.
- **Impacto:** exposição de dados pessoais e eventualmente de credenciais nos logs.
- **Recomendação:** registar um hash HMAC do identificador (suficiente para correlacionar campanhas) e acrescentar `email` e `identificador` à redacção, ou mascarar o domínio.
- **Critérios de aceitação:**
  - [ ] Teste do logger: `{identificador:'a@b.mz'}` não sai em claro.
  - [ ] Os logs de recusa de login mantêm uma chave estável para correlação.
- **Referências:** ASVS V7.1.1, V8.3.4.
- **Labels:** security, privacy, logging

#### [SEC-11] O download de documentos redirecciona para qualquer URL http(s) guardado pelo utilizador
- **Categoria:** Segurança
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/app/api/documentos/[id]/download/route.ts:120-125`: `if (/^https?:\/\//i.test(doc.url)) return NextResponse.redirect(doc.url, 302)`.
  - O `url` aceita qualquer URL: `lib/validations/fornecedores.ts:58`, `inventario-ativos.ts:174`, `transporte.ts:165,289` (`z.string().url()`).
- **Problema:** open redirect a partir do domínio do ERP.
- **Impacto:** um utilizador com escrita cria um «documento» que, ao ser descarregado por um colega, o leva a um site de phishing com a origem legítima no histórico.
- **Recomendação:** aceitar no esquema só `gestpro-storage:` (e as URLs legadas existentes por migração). No download, mostrar uma página intermédia de aviso, ou recusar URLs externas.
- **Critérios de aceitação:**
  - [ ] Teste do esquema: `https://evil` é recusado nos campos `url`/`anexo` novos.
  - [ ] Teste da rota: um documento com URL externa não devolve 302 directo.
- **Referências:** ASVS V5.1.5; CWE-601.
- **Labels:** security, open-redirect

#### [SEC-12] IDs estrangeiros aceites sem verificação de tenant na criação e edição de encomendas
- **Categoria:** Segurança
- **Severidade:** Baixa
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/server/services/comercial/encomenda.service.ts:336-349` (`criar`) e `:429-431` (`atualizar`) gravam `clienteId`, `vendedorId` e `enderecoEntregaId` do input sem os ler com `tenantId`.
  - O padrão correcto existe noutros serviços: `venda.service.ts:286-292` e `faturacao.service.ts:996, 1971, 2212`.
- **Problema:** as FKs são escalares sem `@relation`. Nada impede referenciar o id de um cliente ou endereço de outro tenant. As leituras de nomes estão scoped (`cliente.service.ts:290`), por isso não se encontrou fuga de dados, mas a integridade é violada. A conversão em venda (linha 604) falha mais tarde com 404.
- **Impacto:** dados cruzados entre tenants e erros tardios. Pode tornar-se uma fuga se um leitor futuro fizer `findUnique` por id.
- **Recomendação:** validar, dentro da tx, a pertença ao tenant de cada FK vinda do cliente. Fazer varrimento nos outros serviços que gravam FKs escalares do input.
- **Critérios de aceitação:**
  - [ ] Teste de integração: criar uma encomenda com o `clienteId` de outro tenant dá `NotFoundError`.
- **Referências:** ASVS V4.2.1; OWASP A01:2021 (IDOR).
- **Labels:** security, multi-tenant, integrity

#### [SEC-13] O driver de armazenamento local por omissão serve o Content-Type que o utilizador declarou, na origem da app
- **Categoria:** Segurança
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/lib/storage/objeto/index.ts:19`: `STORAGE_DRIVER ?? 'local'`, ou seja, falha aberta.
  - `src/app/api/documentos/local/[...key]/route.ts:81`: o `contentType` vem do cabeçalho do PUT sem passar por `CONTENT_TYPES_PERMITIDOS`.
  - `:86-97`: o GET devolve esse `Content-Type`, sem `Content-Disposition: attachment` e sem verificar a permissão de leitura do recurso. Só verifica o prefixo do tenant.
  - Em produção vale `STORAGE_DRIVER: "s3"` (`.railway/railway.ts:123`).
- **Problema:** com o driver local, um utilizador com permissão de upload grava `text/html` e consegue XSS guardado em `/api/documentos/local/...`. A CSP é report-only (SEC-05).
- **Impacto:** em dev, CI e qualquer deploy sem a variável, XSS guardado e leitura de documentos sem a permissão do recurso.
- **Recomendação:**
  - Em `NODE_ENV=production`, sem `STORAGE_DRIVER` explícito, lançar erro.
  - Validar o `content-type` do PUT contra a allowlist.
  - No GET, servir com `Content-Disposition: attachment` e `X-Content-Type-Options: nosniff`, e verificar `PERMISSAO_LEITURA_POR_RECURSO`.
- **Critérios de aceitação:**
  - [ ] Teste: um PUT `text/html` dá 422.
  - [ ] Teste: o GET tem `Content-Disposition: attachment`.
  - [ ] Teste: produção sem `STORAGE_DRIVER` lança.
- **Referências:** ASVS V12.5.2, V14.4.2.
- **Labels:** security, storage, xss
- **Deduplicação:** Ver também RES-06 (o `STORAGE_DRIVER` cai em `local` sem aviso).

#### [SEC-14] Cron: o segredo é comparado sem tempo constante e sem limite de pedidos
- **Categoria:** Segurança
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/lib/api/with-cron.ts` (ficheiro com `export function withCron`): `token !== esperado`, com `.replace('Bearer ', '')`.
  - As rotas `/api/cron/` estão em `PUBLIC_PATHS` (`src/proxy.ts:45`).
  - Contraste: `/api/metrics` já usa `timingSafeEqual` (`metrics/route.ts:50-56`).
- **Problema:** a comparação não é constante e não há rate limit numa superfície pública.
- **Impacto:** baixo, porque o segredo tem 32 bytes aleatórios, mas é inconsistente com o resto.
- **Recomendação:** reutilizar o padrão hash + `timingSafeEqual` de `metrics` e aplicar o `webhookLimiter` por IP.
- **Critérios de aceitação:**
  - [ ] Teste unitário de `withCron`: token errado dá 401.
  - [ ] A implementação usa `timingSafeEqual`.
- **Referências:** ASVS V2.9.x, V11.1.4.
- **Labels:** security, hygiene

#### [SEC-15] O realm Keycloak não tem `passwordPolicy`, e o Keycloak exposto na borda permite contornar o mínimo do ERP
- **Categoria:** Segurança
- **Severidade:** Baixa
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - `infra/keycloak/realm-gespro.json`: `passwordPolicy` ausente. `realm-producao.jq` não o acrescenta.
  - O mínimo de 10 caracteres só existe no ERP (`src/server/auth/palavra-passe.ts:26`).
  - `infra/railway/keycloak-borda/Caddyfile` publica `/realms/gespro/*`: consola de conta e o fluxo de reposição por e-mail (`resetPasswordAllowed: true`).
- **Problema:** palavras-passe definidas pelas páginas do Keycloak (link de `UPDATE_PASSWORD` da recuperação, consola de conta) não têm política nenhuma.
- **Impacto:** palavras-passe fracas aceites.
- **Recomendação:** definir `passwordPolicy` no realm (`length(10) and notUsername and notEmail and passwordHistory(3)`, eventualmente `hashIterations`) e aplicá-la pela Admin API ao realm de produção já importado.
- **Critérios de aceitação:**
  - [ ] O `jq` de produção falha o build se `passwordPolicy` estiver vazio.
  - [ ] Ensaio: a reposição pelo e-mail recusa uma palavra-passe de 5 caracteres.
- **Referências:** ASVS V2.1.1, V2.1.7.
- **Labels:** security, keycloak, ready-for-human

#### [SEC-16] IaC: chave IAM estática de longa duração, guardada no estado, e bucket sem política `aws:SecureTransport`
- **Categoria:** Segurança
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `infra/storage-prod/main.tf:144-165`: `aws_iam_user.app` + `aws_iam_access_key.app`. Rotação manual (comentário na linha 162). O segredo fica no estado (`backend.tf:4-12`, cifrado e com lockfile, o que é correcto).
  - `infra/modules/storage/main.tf`: não há `aws_s3_bucket_policy` com `Deny` para `aws:SecureTransport=false`.
  - Bloqueio público, SSE, versioning e Object Lock estão bem.
- **Problema:** credencial estática sem expiração. Pedidos HTTP ao bucket não são recusados por política.
- **Impacto:** uma fuga da chave dá acesso aos documentos fiscais até rotação manual.
- **Recomendação:** política de bucket que negue transporte sem TLS. Rotação agendada da chave (runbook com data). Avaliar OIDC/STS quando o Railway o suportar.
- **Critérios de aceitação:**
  - [ ] `tftest` novo afirma a existência do `Deny` `aws:SecureTransport`.
  - [ ] Runbook com cadência de rotação.
- **Referências:** ASVS V6.4.1, V9.1.1; CIS AWS 2.1.
- **Labels:** security, iac, aws

#### [SEC-09] A sessão sobrevive até 15 minutos ao logout, à desactivação e à retirada de papéis
- **Categoria:** Segurança
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/src/lib/auth.ts:373-375`: dentro de `resolverEm` não há consulta nenhuma.
  - `auth.ts:471-475`: o `signOut` só revoga o refresh token.
  - `safe-action.ts:139-146` e `with-api.ts:157-158` usam as permissões do JWT.
- **Problema:** um cookie roubado, ou o de um utilizador desactivado ou rebaixado, continua válido até à re-resolução. É risco aceite no ADR-0011, mas combina com o SEC-01 e com o despedimento de um funcionário.
- **Impacto:** janela de 15 minutos de acesso indevido.
- **Recomendação:** guardar uma versão de sessão por utilizador (`User.sessaoVersao`, ou um conjunto no Valkey), incrementada na desactivação, na mudança de papéis e no logout, e comparada nos dois pipelines. Ou forçar re-resolução quando a escrita é sensível.
- **Critérios de aceitação:**
  - [ ] Teste de integração: depois de `desactivarUtilizador`, a action seguinte do alvo devolve `NAO_AUTENTICADO` sem esperar 15 minutos.
- **Referências:** ASVS V3.3.1, V3.3.4; ADR-0011.
- **Labels:** security, session, ready-for-human

### Performance

#### [PERF-03] KPIs de páginas calculados com `findMany({ take: 1000 })` em vez de `aggregate`/`count`, e errados acima de 1 000 registos
- **Categoria:** Performance
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/app/(dashboard)/faturacao/page.tsx:32-46`: 3× `listarFaturas({take:1000})`, cada uma com `linhas` (`faturacao.service.ts:1137-1140`), só para somar `total`.
  - `faturacao/dashboard/page.tsx:32-45`: 4×.
  - `fornecedores/lista/page.tsx:68-76`: dois em sequência, com o comentário «pode ser implementado com countQuery».
  - Há 10 ficheiros no total (`git grep "take: 1000" -- 'src/app/**/page.tsx'`).
- **Problema:** cada visita transfere até 4 × 1 001 documentos mais as suas linhas, e ocupa 4–8 ligações do pool. Os KPIs ficam **errados** acima de 1 000 documentos, porque somam só a primeira página.
- **Impacto:** a página de entrada das finanças fica lenta e mostra números errados. Algumas visitas concorrentes esgotam o pool e arrastam o POS.
- **Recomendação:** serviços `kpis*` com `groupBy`/`_sum`/`_count`, e as cascatas sequenciais passam a `Promise.all`.
- **Critérios de aceitação:**
  - [ ] Nenhum `take: 1000` em `page.tsx`, com gate ou lint.
  - [ ] Teste com mais de 1 000 facturas: os KPIs batem com `SUM`/`COUNT` em SQL.
- **Referências:** CLAUDE.md «Acima de uma página de registos…»; handoff D6
- **Labels:** `performance`, `bug`, `p1`

#### [PERF-01] Faltam os índices de FK que as cargas de relação do Prisma usam (I2–I4 nunca aplicados; 116 relações no mesmo padrão)
- **Categoria:** Performance
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `perf/sql/proposed-indexes.sql:23-47` propõe `ItemVenda(vendaId)`, `PagamentoVenda(vendaId)` e `LinhaFatura(faturaId, ordemLinha)`. Nenhuma migração os contém.
  - Os modelos só têm índices que começam por `tenantId`: `apps/erp/prisma/schema/comercial.prisma:416,433`; `financas.prisma:861`; `financas.prisma:647` (`PartidaLancamento @@index([tenantId, lancamentoId])`).
  - Medição: `perf/explain/q08-itemvenda-por-venda-antes.txt:3` mostra um Seq Scan de 614 ms. No `q10`, `LinhaFatura` dá 556 ms a frio; com o índice, 0,11–0,17 ms.
  - Caminhos quentes:
    - `src/server/services/comercial/venda.service.ts:549` (`include: { itens, pagamentos }` dentro da tx do POS);
    - `faturacao.service.ts:1138` (listagem de facturas);
    - `contabilidade.service.ts:1026,1414` (partidas).
  - Varrimento do schema: 116 `@relation(fields:[fk])` sem nenhum índice que comece pela FK.
- **Problema:** o `include` faz `WHERE fk IN (...)` sem `tenantId`, e o índice `(tenantId, fk)` não serve (o PG17 não tem skip scan). O resultado é um Seq Scan sobre a tabela de todos os tenants.
- **Impacto:** acontece em cada venda POS (dentro da tx que tranca a série), em cada página de facturas e no diário. O custo cresce com o volume **global**, não com o do tenant.
- **Recomendação:**
  - Acrescentar `@@index([vendaId])`, `@@index([faturaId, ordemLinha])`, `@@index([lancamentoId])`, etc., começando pelas linhas de documento e pelas partidas.
  - Migrações com `CREATE INDEX CONCURRENTLY` escritas à mão.
  - Um gate que recuse `@relation(fields:[x])` sem índice que comece por `x`.
- **Critérios de aceitação:**
  - [ ] Migração com I2, I3, I4 e `PartidaLancamento(lancamentoId)`; `migrate diff` vazio.
  - [ ] `EXPLAIN (ANALYZE, BUFFERS)` de Q08–Q10 abaixo de 1 ms, guardado em `perf/explain/*-depois.txt`.
  - [ ] Gate com as excepções a zero ou justificadas.
- **Referências:** ADR-0018 §5; `docs/handoff/w8-desempenho.md` §4–§5
- **Labels:** `performance`, `database`, `p1`

#### [PERF-02] A paginação por cursor com `orderBy` não-único devolve a tabela inteira (D4), e falta o índice I1 do MovimentoStock
- **Categoria:** Performance
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/src/server/db/paginate.ts:18-29` usa `cursor:{id}` + `skip:1` sem desempate.
  - Cerca de 45 chamadores ordenam por uma coluna não-única, por exemplo `stock.service.ts:395`, `contabilidade.service.ts:1422`, `faturacao.service.ts:2368` e `compras/fornecedor.service.ts:208`.
  - `perf/explain/q06-stock-pagina-funda-capturada-antes.txt:3` mostra `rows=204088` numa página de 51.
  - `prisma/schema/inventario.prisma:263-268` não tem `(tenantId, createdAt)`.
  - Na fase A, a listagem deu 6 919 ms p95 e a página funda 13 252 ms, contra um SLO de 800 ms.
- **Problema:** o Prisma emite SQL sem `LIMIT` efectivo e aplica o `take` em memória.
- **Impacto:** a listagem de movimentos de stock falha hoje o SLO em 8× a 16×. O export genérico herda o mesmo custo. Cresce linearmente com o histórico do tenant.
- **Recomendação:** o `paginate` passa a acrescentar sempre `{ id }` ao `orderBy` (ou keyset explícito), e cria-se o I1 `MovimentoStock(tenantId, createdAt, id)`.
- **Critérios de aceitação:**
  - [ ] Teste: a página N devolve no máximo `take+1` linhas, medido pelo log de queries.
  - [ ] `EXPLAIN` de Q05/Q07 abaixo de 1 ms.
  - [ ] k6 `movimentos-stock.js` com p95 abaixo de 800 ms.
- **Referências:** handoff w8-desempenho D4, Q05–Q07
- **Labels:** `performance`, `database`, `p1`

#### [PERF-06] CPU síncrona no pedido: PDF do balancete até 3 000 linhas (~11 s de event loop) e XLSX em memória, sem limite global
- **Categoria:** Performance
- **Severidade:** Alta
- **Confiança:** Média
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/src/lib/documents/balancete-paginas.ts:15-17`: `MAX_LINHAS_PDF_BALANCETE = 3000` a ~3,7 ms/linha.
  - `pdf/balancete-pdf.tsx:302` usa `renderToBuffer`.
  - `src/lib/reporting/xlsx.ts:66` usa `XLSX.write` síncrono.
  - `src/lib/api/with-api.ts:214-216`: o limite de exportação é por utilizador e rota, não global.
- **Problema:** um PDF grande congela o processo durante segundos. POS, webhooks e `/api/health` ficam parados.
- **Impacto:** dois contabilistas a exportar no fecho do mês param o ERP inteiro com 2 réplicas, e a sonda pode reciclar a instância a meio.
- **Recomendação:**
  - Baixar o tecto interactivo para ~150 linhas, ou gerar o PDF num `worker_thread` com semáforo.
  - XLSX em streaming (`exceljs` `WorkbookWriter`).
  - Métrica de event-loop lag.
- **Critérios de aceitação:**
  - [ ] A métrica de event-loop lag existe.
  - [ ] Um PDF de 3 000 linhas em paralelo com k6 POS degrada o p95 do POS no máximo 20 %.
- **Referências:** CLAUDE.md (`@react-pdf` síncrono); `perf/README.md`
- **Labels:** `performance`, `resiliencia`, `p1`

#### [PERF-05] A venda POS tranca a série no início da tx e serializa todas as vendas do tenant
- **Categoria:** Performance
- **Severidade:** Média
- **Confiança:** Média
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/src/server/services/comercial/venda.service.ts:485-496`: `proximoNumeroSerie('VENDA')` é o primeiro passo da tx, seguido de `include` (`:549`), baixas de stock (`:563`), emissão (`:675`) e lançamento.
  - `contabilidade.service.ts:488-490` tranca o `Diario`.
  - Na fase A, Q15 mediu 20,4 ms de espera média de lock.
- **Problema:** a série fica trancada durante toda a tx, incluindo os seq scans do PERF-01. O débito por tenant fica limitado a 1/(duração da tx).
- **Impacto:** aceitável com 1–3 caixas. Com 10× terminais na mesma série, as tx entram em fila e esbarram no `timeout` de 5 s.
- **Recomendação:**
  - Medir primeiro (k6 com N terminais no mesmo tenant).
  - Mover a numeração para o fim da tx.
  - Ordenar as baixas por `(produtoId, localizacao)`.
  - Avaliar séries por terminal.
- **Critérios de aceitação:**
  - [ ] k6 com 10 VUs no mesmo tenant: p95 abaixo de 1 500 ms e 0 deadlocks.
  - [ ] A numeração continua sem lacunas.
- **Referências:** CLAUDE.md (ordem de trancas); ADR-0041
- **Labels:** `performance`, `concorrencia`, `p2`

#### [PERF-08] O cron `transporte-alertas` faz O(alertas × utilizadores × ~6 consultas) e envia e-mails sem limite, para todos os tenants num só pedido
- **Categoria:** Performance
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/src/app/api/cron/transporte-alertas/route.ts:79-100`: dois `for` encaixados com `await notificacaoService.emitir`.
  - `notificacao.service.ts:63-147`: cada `emitir` faz `estadoDoTenant` (3 consultas), 3 `findFirst`, `create` e um `void` de e-mail.
  - `route.ts:121`: um `for` sequencial sobre todos os tenants.
- **Problema/Impacto:** com 100 tenants × 20 alertas × 5 utilizadores são ~70 000 consultas sequenciais, acima dos 30 min do `--max-time`. Isso dispara o retry do `curl` (RES-08) e milhares de envios SMTP concorrentes.
- **Recomendação:**
  - Ler o estado dos módulos e as preferências uma vez por tenant.
  - Gravar com `createManyAndReturn` e despachar com concorrência limitada.
  - Processar os tenants em lotes.
- **Critérios de aceitação:**
  - [ ] Teste com 3 tenants × 10 alertas × 5 utilizadores: o número de consultas é O(tenants).
  - [ ] No máximo N envios SMTP concorrentes.
- **Referências:** `docs/runbooks/agendador.md`; CLAUDE.md «Notificações»
- **Labels:** `performance`, `cron`, `p2`

#### [PERF-09] Pesquisas `contains`/`insensitive` (71 usos) sem índice trigram, incluindo pesquisa por JOIN sobre MovimentoStock
- **Categoria:** Performance
- **Severidade:** Média
- **Confiança:** Média
- **Esforço estimado:** M
- **Evidência:**
  - 71 `mode: 'insensitive'` em `apps/erp/src/server/services`; 0 `pg_trgm` em `prisma/`.
  - `stock.service.ts:367-386` pesquisa `produto.nome/sku` e `motivo` sobre MovimentoStock.
- **Problema/Impacto:** `ILIKE '%x%'` percorre todas as linhas do tenant. Nas tabelas de histórico cresce linearmente.
- **Recomendação:** `pg_trgm` com índices GIN nas colunas pesquisadas das tabelas grandes. No histórico, filtrar por `produtoId`.
- **Critérios de aceitação:**
  - [ ] `EXPLAIN` da pesquisa de movimentos abaixo de 100 ms na BD de volume.
- **Referências:** ADR-0018
- **Labels:** `performance`, `database`, `p2`

#### [PERF-12] A linha de base de desempenho está por fechar: a fase B nunca correu e o gate de CI é permissivo
- **Categoria:** Performance
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `perf/baseline.json` não existe, e o `perf/README.md` diz que o comparador está em «modo permissivo».
  - `docs/handoff/w8-desempenho.md` §1: as tasks 3.4, 3.5 e 3.9 (tenants por instância) estão por fechar.
- **Problema/Impacto:** as regressões entram sem sinal e a capacidade de produção é desconhecida.
- **Recomendação:** aplicar PERF-01/02, correr a fase B e versionar a baseline. O job `perf` passa a bloqueante.
- **Critérios de aceitação:**
  - [ ] `perf/baseline.json` versionado; o job falha com mais de 20 % de degradação.
  - [ ] O número de tenants por instância fica registado.
- **Referências:** ADR-0018; `.github/workflows/perf.yml`
- **Labels:** `performance`, `humano`, `p2`

#### [PERF-10] `contextoModulos`: 2 round-trips sequenciais por action e handler, sem memoização fora de RSC
- **Categoria:** Performance
- **Severidade:** Baixa
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:** `apps/erp/src/server/modulos/estado.ts:36-50` faz `Promise.all` seguido de `planoModulo.findMany`. O `React.cache` em `:76-79` só memoiza em RSC. Já é dívida declarada em `docs/status.md:18-19`.
- **Problema/Impacto:** 3 consultas fixas em 100 % das mutações. A cache entre pedidos está proibida pelo ADR-0051.
- **Recomendação:** uma única consulta com JOIN.
- **Critérios de aceitação:**
  - [ ] `lerEntradasEstado` faz 1 ida à base.
  - [ ] `modulos-pipeline-26` continua verde.
- **Referências:** ADR-0051
- **Labels:** `performance`, `tech-debt`, `p3`

#### [PERF-11] Analytics: KPI de stock hidrata todos os `SaldoStock`, cache por instância e tags globais
- **Categoria:** Performance
- **Severidade:** Baixa
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/server/services/plataforma/analytics.service.ts:121-124`: `findMany` sem `take`, com a soma feita em JS.
  - `:449-497`: `unstable_cache` com tags iguais para todos os tenants.
- **Problema/Impacto:** a agregação em JS escala com N tenants × réplicas por minuto (limitada pelo `revalidate: 60`).
- **Recomendação:** `SUM`/`COUNT(DISTINCT)` em SQL, e tags com `tenantId` (ver ARQ-13).
- **Critérios de aceitação:**
  - [ ] Uma consulta agregada por métrica.
- **Referências:** ADR-0014
- **Labels:** `performance`, `p3`

### Arquitetura

#### [ARQ-01] A fronteira entre domínios e o trilho de auditoria não têm gate: o ADR-0024 ficou por executar
- **Categoria:** Arquitetura
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `scripts/gates.mjs:26-33` corre só 6 gates: dialog, use-client, data-imports, leitura, periodo e modulos. Não há `gate-dominios.mjs` nem `gate-auditoria.mjs` em `scripts/`.
  - `docs/decisions/ADR-0024-gates-arquitectura.md:37-45` define a regra. Só se pode importar `index.ts` ou `*.interface.ts` de outro domínio. A lista branca fecha-se em `stock.service`, `caixa.service`, `faturacao.service` e `contabilidade.service`. O ADR-0024 continua `Proposto` (`docs/decisions/README.md:101`).
  - Violações hoje, medidas com `git grep` dos imports cruzados em `src/server/services/*` (sem `__tests__`):
    - `financas/meio-pagamento.service` é importado por comercial, compras e pessoas-projetos.
    - `comercial/cliente.service` é importado por `plataforma/documentos.service.ts:11` e `plataforma/export.service.ts:12`.
    - `pessoas-projetos/producao.service` é importado por `plataforma/export.service.ts:13`.
    - `../financas/fora-de-fecho-e-abertura` é importado por `reconciliacao/importacao.service.ts:7` e `reconciliacao/reconciliacao.service.ts:7`.
    - `comercial/sessao-pos-caixa` é importado por `financas/caixa.service.ts:28`.
    - `comercial/historico-transacao` é importado por `financas/faturacao.service.ts:26`.
  - Os pontos 4 e 5 do mesmo ADR também não estão feitos. `typescript: "^5"` continua sem fixar em `apps/erp/package.json:135` e `apps/site/package.json:43`. O tecto de avisos de lint (`docs/handoff/w8-lint.md`) não existe, e o `lint` é `eslint .` sem `--max-warnings`.
  - Auditoria (ADR-0015/0024 §2): `src/server/db/audit-extension.ts:11-47` não inclui `Fatura`, `NotaDebito`, `MovimentoCaixa`, `SessaoCaixa`, `PeriodoContabil` nem `ApuramentoIva` (estão em `prisma/schema/financas.prisma:299,328,384,659,801,925`). Em `:55` há um comentário que ainda diz «Serão adicionados na Wave 2: 'LancamentoContabil', 'Fatura', 'MovimentoCaixa'». Existem 84 `prismaBase.$transaction` em `src/server`, e a extensão não vê essas escritas.
- **Problema:** a invariante central do monólito modular só se mantém por disciplina. Já há pelo menos 7 imports fora da lista branca que o próprio ADR aprovou. Os documentos fiscais emitidos (factura, nota de débito) não deixam linha nenhuma no `AuditLog`.
- **Impacto:** o acoplamento vai crescendo sem que se veja, e a separação de domínios fica cada vez mais cara (ver ARQ-04). O trilho de auditoria fiscal tem lacunas nos documentos que mais importam.
- **Recomendação:** implementar `gate-dominios.mjs` com a lista branca do ADR e uma lista de excepções declaradas para as 7 violações actuais (ou publicá-las no `index.ts` do domínio). Implementar `gate-auditoria.mjs`. Fixar a versão do TypeScript. Introduzir o tecto de avisos. Decidir o estado do ADR-0024 (acto humano).
- **Critérios de aceitação:**
  - [ ] `pnpm gates` corre `dominios` e `auditoria`.
  - [ ] Um import de `*/x.service.ts` de outro domínio fora da lista branca faz o gate falhar (teste do próprio gate).
  - [ ] `Fatura`, `NotaDebito`, `MovimentoCaixa` e `SessaoCaixa` estão em `AUDIT_MODELS`, ou o serviço escreve o trilho explicitamente.
  - [ ] `typescript` com versão exacta nas duas apps.
- **Referências:** ADR-0024 §1-5, ADR-0015, CLAUDE.md («Arquitectura — monólito modular»)
- **Labels:** architecture, tech-debt, ci-gates, audit
- **Deduplicação:** A parte do trilho de auditoria (gate-auditoria em falta) está tratada no CMP-01; aqui fica só a fronteira entre domínios.

#### [ARQ-07] Totais de documento: o mesmo cálculo está copiado 5 vezes, o dinheiro passa por `number` no Zod, e o núcleo confia no chamador
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - `src/server/services/financas/faturacao.service.ts` tem o mesmo laço `subtotal/ivaTotal` em `:146-153` (`calcularTotaisLinhas`), `:1386-1391` (NC), `:1981-1986` (ND), `:2217-2222` (proforma) e `:2386-2391` (cotação). Só a primeira cópia está numa função.
  - `src/lib/validations/faturacao.ts:100-102` calcula a linha em `Decimal` e devolve `subtotal.toNumber()`, `ivaItem.toNumber()` e `total.toNumber()`. O serviço reconverte com `new Prisma.Decimal(l.ivaItem.toFixed(2))`.
  - `comercial/encomenda.service.ts:247-255,263-280` passa a `emitirDocumentoEmTx` um `subtotal/ivaItem/total` calculado pelo chamador. O núcleo soma-os sem recalcular.
- **Problema:**
  - Uma regra fiscal (arredondamento por linha e soma) vive em 5 cópias.
  - O cálculo monetário fica na camada de validação e atravessa `number`, contra a regra «dinheiro sempre Decimal».
  - O núcleo partilhado por POS, encomendas e trocas aceita totais que não verifica.
- **Impacto:** uma correcção de arredondamento (como a #570) tem de acertar em 5 sítios. Um chamador novo do núcleo pode emitir uma factura cujo total não bate com as linhas, e o documento é append-only.
- **Recomendação:** extrair `somarLinhas(linhas): {subtotal, ivaTotal, total}` em `Decimal` e usá-la nos 5 pontos. Fazer o transform do Zod devolver strings ou Decimal. Em `emitirDocumentoEmTx`, recalcular as linhas com `arredondarLinha` (`lib/vendas-totais.ts:45`) e recusar a divergência (`TOTAIS_NAO_BATEM`).
- **Critérios de aceitação:**
  - [ ] `git grep -n "ivaTotal = ivaTotal.plus" -- src/server` devolve 1 ocorrência.
  - [ ] Property test: para linhas aleatórias, o total gravado é igual à Σ de `arredondarLinha`.
  - [ ] Teste: `emitirDocumentoEmTx` com `subtotal` adulterado lança erro.
- **Referências:** ADR-0041, #570, CLAUDE.md «Dinheiro e documentos»
- **Labels:** domain-logic, money, duplication

#### [ARQ-09] Cerca de 7,9 mil linhas de código morto de protótipo, incluindo um AuthProvider com tenant falso montado em toda a app
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `src/lib/storage/*-storage.ts` (7 ficheiros, todos com `localStorage`) não tem nenhum importador. A única referência é um comentário em `comercial/cliente.service.ts:4`.
  - `src/data/*.ts` tem 8 ficheiros de mocks. O único importador é `system-modules`, usado pelo `Dashboard.tsx` morto.
  - `src/components/auth/{AuthPage,LoginForm,RegisterForm}.tsx`, `src/components/configuracoes/*Tab.tsx` (4) e `src/components/dashboard/Dashboard.tsx` não têm importadores (`git grep -w`).
  - Total com `wc -l`: 7 930 linhas.
  - `src/lib/auth-context.tsx:72-91` constrói um `Tenant` fictício (`planoAssinatura: 'profissional'`, `statusAtivo: true`, `taxaIvaDefault: 16`) e está montado globalmente em `src/components/providers.tsx:5,20`. Os únicos consumidores de `useAuth()` são os componentes mortos acima.
  - `src/types/tenant.ts:14` (`'basico' | 'profissional' | 'empresarial'`) e `RegisterForm.tsx:26-31` reintroduzem um catálogo de planos constante, que o ADR-0049 proíbe.
  - O CLAUDE.md está desactualizado: aponta `projetos/lista/{novo,[id]/editar}` como protótipos com `localStorage`, mas hoje usam o serviço real (`novo/page.tsx:7` é só um comentário). Os `localStorage` reais são os ficheiros mortos acima.
- **Problema:** há código morto que parece real, e dados falsos de tenant e plano estão disponíveis em contexto global.
- **Impacto:** o próximo programador ou agente pode consumir `useAuth().tenant` e mostrar um plano ou IVA inventados. Inflaciona a superfície de revisão e a busca. A doutrina do CLAUDE.md fica errada.
- **Recomendação:** apagar os ficheiros listados, o `AuthProvider` e `src/types/tenant.ts`, ou reduzir o tipo ao que for usado. Acrescentar `knip` (ou equivalente) ao CI. Corrigir o parágrafo «Páginas-protótipo» do CLAUDE.md.
- **Critérios de aceitação:**
  - [ ] `git grep -l "localStorage\." -- src` devolve 0 resultados fora de testes e preferências de UI.
  - [ ] `knip` sem ficheiros não usados em `src/components` e `src/lib`.
  - [ ] `pnpm check`, `pnpm build` e `pnpm e2e` verdes.
- **Referências:** ADR-0049, CLAUDE.md «Páginas-protótipo que parecem reais»
- **Labels:** dead-code, tech-debt, docs

#### [ARQ-10] `ConfiguracaoFiscal.statusAtivo` não está morto: é uma segunda fonte de verdade do estado do tenant
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - O CLAUDE.md diz «`ConfiguracaoFiscal.statusAtivo` está morto: não é lido nem escrito por ninguém».
  - Na realidade é escrito em `src/server/services/plataforma/tenant-admin.service.ts:352-355` (desactivar → `false`), `:367-370` (reactivar → `true`), `tenant-provisioning.service.ts:213` e `prisma/seed/plataforma.ts:28`.
  - É lido em `tenant-admin.service.ts:123-127`, como filtro da listagem de plataforma, e em `:35` (`mapCfg`). Também está em `src/lib/validations/plataforma.ts:80`.
  - A coluna está em `prisma/schema/plataforma.prisma:34`.
- **Problema:** o filtro «activo/inactivo» da plataforma lê uma cópia de `Tenant.deletedAt`, mantida em paralelo, em vez do dono declarado (`estadoDeAcesso()`, `Tenant.deletedAt`). A documentação afirma o contrário.
- **Impacto:** se alguém passar a escrever `deletedAt` por outro caminho (uma compensação de provisionamento, um script), a listagem de plataforma diverge do acesso real. O próximo agente confia no CLAUDE.md e remove a coluna, partindo o filtro.
- **Recomendação:** fazer o filtro `statusAtivo` derivar de `Tenant.deletedAt` (ou de `estadoDeAcesso`). Deixar de escrever a coluna e removê-la com uma migração (o ticket #38 já prevê). Corrigir o CLAUDE.md.
- **Critérios de aceitação:**
  - [ ] `git grep -n statusAtivo -- src prisma/seed` devolve 0 resultados fora de testes de regressão.
  - [ ] Teste de integração: tenant desactivado aparece como inactivo na listagem.
  - [ ] `migrate diff` vazio.
- **Referências:** ADR-0027 §6, ADR-0032, CLAUDE.md «Modo de leitura»
- **Labels:** data-model, dead-code, docs

#### [ARQ-02] Comercial e finanças dependem um do outro, e plataforma depende dos domínios
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - Comercial depende de finanças: `src/server/services/comercial/index.ts:18-19` importa `caixaService` e `faturacaoService`. `comercial/encomenda.service.ts:27` e `regularizacao-encomenda.service.ts:39-40` fazem o mesmo.
  - Finanças depende de comercial: `financas/caixa.service.ts:28` importa `fecharSessoesPOSDoCaixaEmTx` e `financas/faturacao.service.ts:26` importa `registarHistoricoTransacaoEmTx`.
  - Plataforma, que é uma camada de fundação, importa de domínios em `plataforma/export.service.ts:12-13`, `documentos.service.ts:10-12`, `analytics.service.ts:6` e `relatorios.service.ts:13`.
- **Problema:** há um ciclo de módulos entre comercial e finanças. Os dois ficheiros de comercial que finanças importa são contratos publicados, mas o sentido ficou invertido: finanças passou a conhecer o POS. A plataforma (exportação e documentos) agrega domínios por import directo em vez de usar uma porta.
- **Impacto:** não é possível extrair nem testar finanças sem comercial. Também é a fonte de ordens de import frágeis e de grafos de dependência difíceis de raciocinar.
- **Recomendação:** inverter as duas dependências de finanças para comercial com um hook injectado ou um callback de «ao fechar caixa» registado pela composição em `comercial/index.ts`, que já faz DI. Para a plataforma, criar um registo de exportadores/documentos por domínio.
- **Critérios de aceitação:**
  - [ ] `git grep "services/comercial" -- src/server/services/financas` devolve 0 resultados.
  - [ ] O `gate-dominios` (ARQ-01) proíbe `financas → comercial`.
  - [ ] Os testes de integração `caixa-fecho-tranca-558` e venda POS continuam verdes.
- **Referências:** ADR-0024, ADR-0041 (fluxo POS)
- **Labels:** architecture, coupling

#### [ARQ-03] `@relation` entre domínios: ContaBancaria (finanças) e os modelos da reconciliação
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - Em `prisma/schema/financas.prisma:756-761`, `ContaBancaria` declara `MovimentoBancario[]`, `MovimentoContabilistico[]`, `ImportacaoExtracto[]`, `CorrespondenciaBancaria[]` e `PeriodoReconciliacao[]`.
  - Em `prisma/schema/reconciliacao.prisma:88,134,171,215,299` há `contaBancaria ContaBancaria @relation(...)`.
  - Foi a única relação cross-domínio encontrada fora da fundação `tenant`/`auth`, com um script sobre os 11 ficheiros do schema.
- **Problema:** a casa proíbe `@relation` a modelos de outro workstream (CLAUDE.md: «FKs cross-domínio são escalares… nunca `@relation`»). Aqui a relação é bidireccional, por isso `financas.prisma` deixa de ser auto-contido.
- **Impacto:** a regra fica com uma excepção que ninguém declarou, e o próximo domínio vai copiá-la. Qualquer alteração à reconciliação obriga a mexer no schema de finanças, que tem 49 KB.
- **Recomendação:** passar a `contaBancariaId String` com índice e retirar os campos inversos de `ContaBancaria`. Em alternativa, registar a excepção num ADR (adenda ao ADR-0038) e no gate.
- **Critérios de aceitação:**
  - [ ] Um script ou gate que liste `@relation` entre ficheiros de domínio diferentes devolve 0 resultados, ou só excepções declaradas.
  - [ ] `migrate diff` vazio depois da mudança.
- **Referências:** CLAUDE.md «Integração entre domínios», ADR-0038
- **Labels:** architecture, prisma

#### [ARQ-05] 37 páginas e componentes lêem o Prisma directamente, saltando a camada de serviços
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `git grep -l "from '@/server/db/client'"` em `src/app/(dashboard)` e `src/components` dá 37 ficheiros: rh 13, produção 11, projectos 6, transporte 5, inventário 1, mais `components/onboarding/checklist-onboarding.tsx`.
  - Exemplos: `src/app/(dashboard)/rh/page.tsx:18,36-45,76` (`prisma.colaborador.count/findMany`), `rh/ferias/page.tsx:12,46`, `producao/custos/page.tsx:10,35-36,71` (`prisma.ordemProducao.aggregate`).
  - As actions abrem a transacção com o cliente cru: `src/server/actions/producao.actions.ts:164,179,190,200,210,261` (`prismaBase.$transaction(...)`). Em `inventario.actions.ts:146,154` acontece o mesmo, com `_tx as never`.
- **Problema:** contradiz o fluxo normativo do CLAUDE.md («Server Component chama o serviço directamente»). As regras de leitura (estados que contam como «activo», exclusões, `deletedAt`) ficam espalhadas pelas páginas, e a fronteira de transacção sobe até à camada de actions.
- **Impacto:** regras de agregação duplicadas e divergentes (KPIs da página ≠ serviço ≠ exportação). Nenhum teste de serviço cobre estas leituras. O filtro de tenant depende da extensão estar aplicada (`prisma`) e não de um contrato.
- **Recomendação:** mover as leituras para funções `listar*`/`kpi*` nos serviços dos domínios, e mover a abertura da `$transaction` para o serviço. Acrescentar um gate que recuse `@/server/db/client` em `src/app/(dashboard)` e em `src/components`.
- **Critérios de aceitação:**
  - [ ] `git grep -l "@/server/db/client" -- 'src/app/(dashboard)' src/components` devolve 0 resultados.
  - [ ] Nenhuma action chama `prismaBase.$transaction`.
  - [ ] O gate novo está em `pnpm gates`.
- **Referências:** CLAUDE.md «Fluxo de dados», skill `api-conventions`
- **Labels:** architecture, layering

#### [ARQ-08] Dois formulários e duas rotas para emitir a mesma factura, e Zod local em 68 ficheiros de UI
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - Há duas rotas para a mesma emissão: `src/app/(dashboard)/faturacao/nova/_components/nova-fatura-form.tsx` (362 linhas) e `src/app/(dashboard)/vendas/faturas/nova/_components/nova-fatura-form.tsx` (382 linhas). As duas chamam `emitirFatura`, mas o primeiro declara um `FormSchema` local (`:36-53`) e o segundo usa `EmitirFaturaSchema` (`:72`).
  - Os pontos de entrada também estão duplicados: `faturacao/page.tsx:136`, `faturacao/dashboard/page.tsx:185` vs `vendas/faturas/page.tsx:165` e `src/app/dashboard/page.tsx:147`. O padrão repete-se para notas de crédito (`faturacao/nota-credito/nova` vs `vendas/notas-credito/nova`).
  - `git grep -l 'z\.object(' -- src/app` dá 68 ficheiros e 77 schemas locais.
  - A taxa `0.16` está escrita à mão em cerca de 10 formulários, por exemplo `vendas/faturas/nova/_components/nova-fatura-form.tsx:63,343,351`, `vendas/notas-debito/nova/...:96,358,435,440` e `vendas/pedidos/_components/nova-encomenda-form.tsx:71`. Existe `src/lib/iva.ts:3` (`TAXAS_IVA`, `TAXA_IVA_NORMAL`), que um dos formulários já usa.
  - Há 399 `z.string().cuid()` em produção (por exemplo `src/lib/validations/contabilidade.ts:187,201,276`), contra a regra `idEntidade()` (`src/lib/validations/common.ts:164`). Hoje não encontrei nenhum aplicado a ids uuid (contas e rubricas já usam `idEntidade`), mas o bootstrap gera uuid (`src/server/provisioning/tenant-bootstrap.ts:43,382`).
- **Problema:** contradiz a regra «mesmo schema de `lib/validations`» e a de não duplicar UI. As validações do cliente divergem por rota, e a taxa legal está espalhada por literais.
- **Impacto:** uma mudança na taxa de IVA ou no formulário de emissão tem de ser feita em N sítios, e o utilizador vê comportamentos diferentes conforme o menu por onde entrou. Basta uma geração de id passar a uuid (como aconteceu ao PGC) para os `.cuid()` recusarem registos reais.
- **Recomendação:** escolher uma rota canónica para emissão e notas e redireccionar a outra. Usar `TAXA_IVA_NORMAL` em todos os formulários. Substituir `.cuid()` por `idEntidade()` com um codemod. Acrescentar um lint `no-restricted-syntax` para `.cuid()` e para o literal `0.16` em `src/app`.
- **Critérios de aceitação:**
  - [ ] Há uma única `nova-fatura-form.tsx`.
  - [ ] `git grep -n "0\.16" -- 'src/app/**/*.tsx'` devolve 0 resultados.
  - [ ] `git grep -c "\.cuid()" -- src` devolve 0 resultados fora de testes.
  - [ ] Os E2E de emissão estão verdes.
- **Referências:** CLAUDE.md «Formulários», «Identificadores em Zod», skill `ui-conventions`, ADR-0024 (unificação de formulários)
- **Labels:** duplication, forms, validation

#### [ARQ-11] Fugas ao sistema de tipos: 223 `as unknown as` e 137 `as never` em produção
- **Categoria:** Arquitetura
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - Contagem com `git grep`, sem `__tests__` nem `*.test.*`.
  - `as unknown as`: `financas/faturacao.service.ts` 42 (por exemplo `:601,621,646,662` `as unknown as SerieDocumento`, `:1111,1121,1145` `as unknown as FaturaCompleta`), `contabilidade.service.ts` 38, `compras/compras.service.ts` 16 (`:506,795,1016,1119,1395` `tx as unknown as Prisma.TransactionClient`).
  - `as never`: `inventario/ativos.service.ts` 13 (`:177,187,225,250`, enums), `manutencao.service.ts` 12, `tenant-bootstrap.ts` 11, `server/safe-action.ts:201,275` (`input as never`).
  - Em contraste, há 0 `@ts-ignore`/`@ts-expect-error` e 1 `any`.
- **Problema:** as interfaces de domínio (`*.interface.ts`) declaram tipos à mão que não derivam do Prisma, e as diferenças entre o cliente estendido e o `TransactionClient` resolvem-se por cast. O compilador deixa de detectar quando um enum ou um modelo muda.
- **Impacto:** o `pnpm check` dá uma falsa segurança. Uma mudança de schema (renomear um enum, retirar um campo) compila e só rebenta em runtime ou na serialização para o cliente.
- **Recomendação:** derivar os tipos de retorno com `Prisma.XGetPayload<typeof include>`. Usar um tipo `TxClient` único compatível com os dois clientes (`services/types.ts`). Usar os enums do `@prisma/client` em vez de string mais cast. Fixar um tecto de contagem no CI que só pode descer.
- **Critérios de aceitação:**
  - [ ] O gate de contagem (`as unknown as` + `as never`) está no CI com o tecto actual.
  - [ ] `faturacao.service.ts` e `contabilidade.service.ts` têm menos de 5 casts cada.
  - [ ] `tsc` verde.
- **Referências:** ADR-0024 §4 (tecto)
- **Labels:** type-safety, tech-debt

#### [ARQ-13] Serviços acoplados a `next/cache` com tags globais, quatro delas nunca invalidadas
- **Categoria:** Arquitetura
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `src/server/services/plataforma/analytics.service.ts:2,451-475` e `relatorios.service.ts:10,136,142` usam `unstable_cache`. As tags são globais, não incluem o tenant (`analytics.interface.ts:23-37`).
  - `safe-action.ts:210` chama `updateTag(t)`. Contagem de `revalidate.tags` nas actions: `vendas` 7, `stock` 3, `compras`/`financas`/`rh`/`operacoes` 0.
  - O contrato escrito em `analytics.interface.ts:18-20` («as actions … DEVEM incluir a tag relevante») não é cumprido.
- **Problema:** a lógica de domínio depende do framework, e a invalidação está metade por ligar. Uma escrita de um tenant invalida a cache de todos.
- **Impacto:** os KPIs de compras, finanças, RH e operações ficam até 60 s desactualizados depois de uma escrita, e a invalidação global multiplica o trabalho com mais tenants. Os serviços não correm fora do Next (seed, scripts, workers).
- **Recomendação:** mover a cache para a camada de página ou action, ou para uma porta de cache injectável. Usar tags por tenant (`vendas:${tenantId}`). Ligar as tags em falta, ou retirar a promessa da interface.
- **Critérios de aceitação:**
  - [ ] `git grep "next/cache" -- src/server/services` devolve 0 resultados.
  - [ ] Cada `ANALYTICS_TAGS` é invalidada por pelo menos uma action (teste estático).
- **Referências:** CLAUDE.md «Camadas backend» (serviços puros)
- **Labels:** caching, coupling

#### [ARQ-14] Contrato de API: envelope de erro próprio (não RFC 9457) e `/api/publico` sem versão nem esquema partilhado entre apps
- **Categoria:** Arquitetura
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `src/lib/api/with-api.ts:249-259` responde `{ error: { code, message } }` com `err.status`. O mesmo formato aparece à mão em `src/app/api/webhooks/stripe/route.ts:41,49,70,88,135`. Não há `application/problem+json` em `src`.
  - `src/app/api/publico/planos/route.ts:22-30` não tem versão no caminho nem em cabeçalho.
  - O consumidor `apps/site/src/lib/planos.ts:25-68` redefine o esquema em Zod, sem pacote partilhado (`packages/` só tem brand, eslint-config e tsconfig).
- **Problema:** o formato é consistente dentro do ERP (27 das 29 rotas passam por `withApi`), mas é proprietário. O contrato entre o ERP e o site está duplicado e sem versão.
- **Impacto:** uma alteração ao payload de planos parte o site sem que o tipo acuse. O ADR-0052 vai mexer nesse payload. Clientes externos futuros não têm um formato normalizado.
- **Recomendação:** extrair o esquema de `/api/publico/planos` para um `packages/contratos` consumido pelas duas apps. Prefixar a API pública com `/api/publico/v1` ou um cabeçalho de versão. Decidir num ADR se o envelope adopta RFC 9457 (`type`, `title`, `status`, `detail`, `code`).
- **Critérios de aceitação:**
  - [ ] Um único schema Zod importado pelo ERP (resposta) e pelo site (parse).
  - [ ] Teste de contrato no CI.
  - [ ] ADR com a decisão sobre o formato de erro.
- **Referências:** spec 19, ADR-0009, ADR-0052
- **Labels:** api, contracts
- **Deduplicação:** Absorve o TST-13 (contrato ERP↔site sem schema partilhado nem teste de contrato).

#### [ARQ-04] ADR-0025 (separar pessoas-projetos) por executar: o domínio continua monolítico
- **Categoria:** Arquitetura
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** L
- **Evidência:**
  - `prisma/schema/pessoas-projetos.prisma` tem 55,6 KB, o maior ficheiro do schema. `src/server/services/pessoas-projetos/` junta RH, payroll, recrutamento, benefícios, projectos e produção (17 ficheiros).
  - O ADR-0025 está `Proposto` (`docs/decisions/README.md:102`) e depende do ADR-0024, também por fazer.
  - Ligação real entre áreas: `producao.service.ts` usa `proximoNumeroSerie` e `stock.interface`. `payroll.service.ts:25` usa `registarMovimentoCaixa`.
- **Problema:** o ponto de conflito de merges que o ADR identificou continua lá. A produção, que conversa sobretudo com o inventário, vive no mesmo módulo que o RH.
- **Impacto:** serializa trabalho paralelo e complica a fronteira de módulos comerciais do ADR-0051 (RH e produção são módulos distintos sobre o mesmo domínio técnico).
- **Recomendação:** executar primeiro o ARQ-01, porque o gate protege a separação. Depois separar em `pessoas`, `projetos` e `producao`, como o ADR propõe, ou declarar o ADR rejeitado.
- **Critérios de aceitação:**
  - [ ] Existem três ficheiros de schema e três pastas de serviços.
  - [ ] O `gate-dominios` está verde.
  - [ ] O ADR-0025 tem um estado decidido.
- **Referências:** ADR-0025, ADR-0024
- **Labels:** architecture, tech-debt

#### [ARQ-12] Serviços-deus de 1 000 a 3 300 linhas no núcleo fiscal
- **Categoria:** Arquitetura
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** L
- **Evidência:**
  - `wc -l`: `financas/contabilidade.service.ts` 3 279, `financas/faturacao.service.ts` 2 616, `compras/compras.service.ts` 1 512, `pessoas-projetos/payroll.service.ts` 1 398, `comercial/venda.service.ts` 1 227, `plataforma/assinatura.service.ts` 1 180, `financas/projecao.service.ts` 1 142, `pessoas-projetos/producao.service.ts` 1 015.
  - `faturacao.service.ts` junta séries, factura, NC, ND, proforma, cotação e pagamentos, e é ao mesmo tempo o ponto de entrada de contratos (`proximoNumeroSerie`) para 6 domínios.
- **Problema:** o ponto de entrada dos contratos (D) é também o maior ficheiro de implementação. Qualquer alteração a proformas toca no ficheiro que todos os domínios importam.
- **Impacto:** conflitos de merge, revisão difícil, e é aqui que se concentram os casts (ARQ-11) e as duplicações (ARQ-07).
- **Recomendação:** partir por agregado (`series.service`, `fatura.service`, `nota-credito.service`, `nota-debito.service`, `proforma-cotacao.service`), mantendo `financas/index.ts` como fachada estável. Fazer o mesmo à contabilidade (lançamentos, períodos, mapas).
- **Critérios de aceitação:**
  - [ ] Nenhum `*.service.ts` acima de 1 200 linhas.
  - [ ] Os imports cruzados passam a ir para `financas/index.ts`.
  - [ ] Suites unitária e de integração verdes.
- **Referências:** ADR-0024
- **Labels:** maintainability, refactor

### Resiliência

#### [RES-01] A imagem standalone não corre o hook de instrumentação: além do OTel (#692), perdem-se a guarda de arranque do #552 e as sondas
- **Categoria:** Resiliência
- **Severidade:** Alta
- **Confiança:** Média. O build local inspeccionado é de 23/09; o defeito coincide com o diagnóstico da #692.
- **Esforço estimado:** M
- **Evidência:**
  - Num build local, `apps/erp/.next/server/instrumentation.js` existe. Em `apps/erp/.next/standalone/apps/erp/.next/server/` não existe, e falta também `.next/standalone/node_modules/@opentelemetry`. É o mesmo build: `BUILD_ID` coincide.
  - `apps/erp/instrumentation-node.ts:17-18` corre `verificarDriverRateLimit()`, a guarda do #552. `:22-24` arranca `startProbes()`.
  - O smoke da imagem passa `-e RATE_LIMIT_MEMORIA_EM_PRODUCAO=1` (`.github/workflows/ci.yml:628`), por isso nunca prova que a guarda corre na imagem.
- **Problema:** sem `instrumentation.js` no standalone, o `register()` não corre de todo. A guarda que devia recusar produção sem Valkey não actua, e os gauges `keycloak_available`/`valkey_available` nunca são actualizados.
- **Impacto:** se `RATE_LIMIT_DRIVER` desaparecer da configuração, cada réplica passa a contar sozinha e o limite efectivo multiplica-se pelo número de réplicas. Os gauges de dependências em `/api/metrics` ficam vazios.
- **Recomendação:** corrigir na raiz da #692 (rastreio do standalone e inclusão do hook). No job `image` do CI: arrancar sem `RATE_LIMIT_*` e afirmar 500 em `/api/health`; e afirmar a linha `[instrumentation]` no log.
- **Critérios de aceitação:**
  - [ ] `docker run` da imagem sem `RATE_LIMIT_DRIVER` responde 500 em `/api/health`.
  - [ ] Com o Valkey configurado, `/api/metrics` expõe `valkey_available 1` ao fim de 30 s.
  - [ ] O job `image` do CI cobre os dois casos.
- **Referências:** #692, #552, ADR-0014, ADR-0019
- **Labels:** `resiliencia`, `observabilidade`, `ci`, `bug`, `p1`

#### [RES-02] Em produção não há alertas nem SLOs: métricas não recolhidas, regras só locais, monitor externo por montar
- **Categoria:** Resiliência
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - As regras e o alertmanager existem só em `infra/local/observabilidade/alerts/{rules,alertmanager}.yaml`.
  - `.railway/railway.ts:128-132`: o OTLP está em `preserve()` «até haver destino».
  - `docs/runbooks/deploy-railway.md:318-320`: BD, login e cron sem cobertura no Railway. `:330-342`: os monitores são todos [HUMANO]. `:359`: o alerta sintético está «(pendente)».
  - `.railway/railway.ts:68-71`: a sonda só actua no deploy.
- **Problema:** em produção não se detectam taxa de 5xx, latência p95 nem `/api/ready` a 503. Um processo vivo mas pendurado nunca é reiniciado.
- **Impacto:** uma falha da BD, do Keycloak ou de um cron só é notada quando um cliente reclama. O SLO de 99,5 % (ADR-0019) não é medido.
- **Recomendação:** antes de abrir a clientes, montar um monitor externo (`/api/ready`, `.well-known` e heartbeats dos 5 crons) e o webhook `Failed`/`Crashed`. Escolher um destino OTLP gerido e portar as regras de 5xx e p95.
- **Critérios de aceitação:**
  - [ ] O ensaio sintético de `deploy-railway.md:359` está registado, com T1−T0 ≤ 10 min.
  - [ ] Existe um alerta de 5xx > 1 % em 5 min, provado por disparo.
  - [ ] Os 5 heartbeats têm `CRON_HEARTBEAT_URL`.
- **Referências:** ADR-0019, ADR-0050 §D4/D5, #576, #693
- **Labels:** `resiliencia`, `observabilidade`, `humano`, `p1`

#### [RES-03] Recuperação de dados não garantida: PITR manual, restauro nunca ensaiado, nenhuma cópia fora do Railway, e um `apply` pode apagar bases
- **Categoria:** Resiliência
- **Severidade:** Alta. Passa a Crítica no dia em que houver dados de clientes.
- **Confiança:** Média. A semântica de apagamento do `apply` vem da documentação interna e não foi verificada no Railway.
- **Esforço estimado:** M
- **Evidência:**
  - `.railway/railway.ts:8-9`: «o que ele omitir é APAGADO no `apply`». `:39-41`: o PITR «liga-se à mão».
  - `docs/runbooks/deploy-railway.md:106` (o passo 6 é [HUMANO]); `:282` (a troca para a base restaurada faz-se por `apply`); `:298` (ensaio PITR «(pendente)»).
  - `docs/runbooks/ensaio-restauro.md:69` diz «pendente, sem produção».
  - ADR-0050 §D3: a janela de PITR, o RPO de 5 min e os 35 dias estão por confirmar.
  - ADR-0020 deixou a exportação lógica para S3 «como evolução».
  - `infra/README.md:12`: o bucket de documentos nunca foi aplicado.
- **Problema:** a única cópia da BD está no mesmo fornecedor e no mesmo projecto, depende de um clique manual e nunca foi restaurada. A troca para a base restaurada é feita por um `apply` que apaga o que não estiver declarado.
- **Impacto:** perda de dados fiscais possível por erro de operação ou incidente do fornecedor. O RPO e o RTO não estão medidos.
- **Recomendação:**
  - Confirmar D3 e activar o PITR nas duas bases.
  - Acrescentar um `pg_dump` lógico diário, cifrado, para o bucket S3 com Object Lock, com um restauro provado.
  - Exigir que o `railway config plan` seja revisto em PR, com recusa automática se o plano apagar um `postgres()`.
  - Fazer o ensaio PITR antes do primeiro cliente.
- **Critérios de aceitação:**
  - [ ] O ensaio PITR tem RPO e RTO medidos.
  - [ ] Existe um dump diário fora do Railway, com restauro provado.
  - [ ] Um script bloqueia um plano que apague `erp-db` ou `keycloak-db`.
- **Referências:** ADR-0020, ADR-0050 §5/§6, `docs/runbooks/restauro-bd.md`
- **Labels:** `resiliencia`, `dados`, `backup`, `humano`, `p1`

#### [RES-04] Chamadas a Keycloak, SMTP e S3 sem timeout: uma dependência lenta pendura pedidos
- **Categoria:** Resiliência
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - Os `fetch` sem `signal` estão em:
    - `apps/erp/src/server/auth/keycloak.ts:119`, `:144` (refresh), `:191`, `:219`;
    - `apps/erp/src/server/auth/direct-grant.ts:155` (login);
    - `apps/erp/src/server/auth/reconciliacao.ts:73,87`.
  - O refresh corre no callback JWT (`apps/erp/src/lib/auth.ts:383`).
  - `apps/erp/src/server/email/smtp.ts:44-49`: o nodemailer não tem `connectionTimeout`/`socketTimeout`.
  - `apps/erp/src/lib/storage/objeto/s3.ts:37-41`: o `S3Client` não tem timeouts no `requestHandler`.
  - Contraste: `captcha.ts:57`, `plausible.ts:232` e `probes.ts` já usam `AbortSignal.timeout`.
- **Problema:** o desenho «Keycloak indisponível → mantém a sessão» só funciona se o erro for rápido. Com um Keycloak lento, cada pedido que precisa de renovar a sessão fica preso até ao timeout do undici (300 s). O mesmo acontece ao login.
- **Impacto:** pedidos acumulam e as réplicas saturam. Uma dependência periférica provoca 500 em cascata.
- **Recomendação:** um helper `fetchComTecto(url, init, ms)` (3 s para OIDC, 5 s para a Admin API), em que um abort conta como `indisponivel`. No nodemailer: `connectionTimeout`/`greetingTimeout` 10 s e `socketTimeout` 30 s. No S3: `NodeHttpHandler({ connectionTimeout, requestTimeout })`.
- **Critérios de aceitação:**
  - [ ] Teste: com um `fetch` que nunca resolve, `renovarTokens` devolve `indisponivel` em ≤ 3 s.
  - [ ] `git grep "fetch(" -- src/server/auth` só encontra chamadas com `signal`.
  - [ ] As opções de SMTP e S3 têm timeouts explícitos.
- **Referências:** ADR-0010, ADR-0014 §4
- **Labels:** `resiliencia`, `integracoes`, `p2`
- **Deduplicação:** Absorve o PERF-07 (chamadas externas sem timeout vistas pelo lado da latência).

#### [RES-05] Postgres sem tectos de tempo: pool sem `connectionTimeoutMillis`, sem `statement_timeout`, migrações sem `lock_timeout`
- **Categoria:** Resiliência
- **Severidade:** Média
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/server/db/client.ts:7`: `new PrismaPg({ connectionString })`, sem `max` nem `connectionTimeoutMillis`.
  - `git grep -i "lock_timeout\|statement_timeout"` em `apps/erp/prisma`, `apps/erp/src` e `infra` não encontra nada.
  - `.railway/railway.ts:76`: `preDeployTimeoutSeconds: 900`.
  - `apps/erp/src/app/api/ready/route.ts:19`: `SELECT 1` sem tecto.
- **Problema:** com o pool esgotado ou a BD lenta, os pedidos (incluindo `/api/ready`) esperam indefinidamente. Um `ALTER TABLE` à espera de lock bloqueia a tabela durante até 15 min, enquanto a versão anterior continua a servir.
- **Impacto:** indisponibilidade durante deploys com DDL; falhas difíceis de diagnosticar.
- **Recomendação:**
  - `PrismaPg({ connectionString, max, connectionTimeoutMillis: 5000 })`, dimensionado por réplica.
  - `statement_timeout` de 30 s no URL da app.
  - `SET lock_timeout = '5s'` nas migrações com DDL, imposto por gate.
  - `/api/ready` com tecto de 2 s.
- **Critérios de aceitação:**
  - [ ] Com a BD parada, `/api/ready` devolve 503 em ≤ 3 s.
  - [ ] Um gate recusa uma migração com `ALTER TABLE` sem `lock_timeout`.
  - [ ] O dimensionamento do pool está documentado.
- **Referências:** ADR-0050 §5, #574
- **Labels:** `resiliencia`, `base-de-dados`, `p2`
- **Deduplicação:** Absorve o PERF-04 (auditoria fora da tx a pedir uma segunda ligação ao pool).

#### [RES-06] Omissões silenciosas em produção: `EMAIL_PROVIDER` cai em `noop` e `STORAGE_DRIVER` em `local`, sem validação de ambiente no arranque
- **Categoria:** Resiliência
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/server/email/index.ts:12`: `EMAIL_PROVIDER ?? 'noop'`, e `notificacao.service.ts:174-177` marca a notificação `ENVIADO` mesmo no `noop`.
  - `apps/erp/src/lib/storage/objeto/index.ts:19`: `STORAGE_DRIVER ?? 'local'`, isto é, o disco efémero e não partilhado do contentor.
  - Não há schema de ambiente. O padrão certo já existe em `captcha.ts:33-36`, que recusa `none` em produção.
- **Problema:** hoje o `.railway/railway.ts:115,123` está correcto, mas se uma variável desaparecer não há erro nenhum.
- **Impacto:** documentos carregados perdem-se no redeploy ou ficam numa só réplica. E-mails de verificação e de subscrição ficam marcados como enviados sem nunca terem saído.
- **Recomendação:** um schema Zod de ambiente, validado no arranque e no `migrar` quando `NODE_ENV=production`. Deve exigir `EMAIL_PROVIDER=smtp`, `STORAGE_DRIVER=s3`, `S3_*`, `AUTH_SECRET`, `KEYCLOAK_*`, `CRON_SECRET`, `STRIPE_*` e `RATE_LIMIT_DRIVER`. Depende do RES-01.
- **Critérios de aceitação:**
  - [ ] A imagem com `NODE_ENV=production` e sem `STORAGE_DRIVER` falha e nomeia a variável.
  - [ ] Há um teste unitário por variável em falta.
- **Referências:** ADR-0022 §4, #552
- **Labels:** `resiliencia`, `configuracao`, `p2`
- **Deduplicação:** Ver também SEC-13 (o driver local de armazenamento é o destino da omissão silenciosa).

#### [RES-08] Crons sem tranca, com o `curl` a repetir em timeout, e a paridade crontab↔Railway fora do CI
- **Categoria:** Resiliência
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `infra/railway/cron/chamar.sh:28-29`: `--max-time 1800 --retry 2 --retry-delay 30`. O `curl` repete depois de um timeout, enquanto o servidor ainda processa a primeira chamada.
  - `apps/erp/src/lib/api/with-cron.ts:14` não tem `pg_try_advisory_lock`, e `docs/runbooks/agendador.md:87` confirma que a tranca ainda não existe.
  - `infra/railway/cron/verificar-horarios.sh` não é chamado no `.github/workflows/ci.yml`.
- **Problema:** `abrir-exercicio` e `reconciliar-identidades` podem correr em duplicado. Uma rota nova pode entrar no crontab local e nunca correr em produção.
- **Impacto:** trabalho duplicado, colisões únicas e corridas «Failed» espúrias; deriva do agendador.
- **Recomendação:** `pg_try_advisory_lock(hashtext('cron:'||rota))` no `withCron`, que devolve 409 se a rota já estiver a correr. Tirar a nova tentativa em timeout. Correr `verificar-horarios.sh` no CI.
- **Critérios de aceitação:**
  - [ ] Duas chamadas concorrentes dão 200 + 409.
  - [ ] O CI falha se o `ROTAS_CRON` divergir do crontab.
- **Referências:** #572, ADR-0032
- **Labels:** `resiliencia`, `cron`, `p2`

#### [RES-07] Envio de e-mail «dispara e esquece» sem nova tentativa: uma falha transitória de SMTP ou um deploy perdem a notificação
- **Categoria:** Resiliência
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/src/server/services/plataforma/notificacao.service.ts:147`: `void enviarEmailNotificacao(...)`.
  - `:180-185`: qualquer erro passa a `FALHA`, que é terminal.
  - Não há varredor de `PENDENTE`, e o `ROTAS_CRON` (`infra/railway/servicos.ts:35-41`) não tem nenhuma rota de notificações.
- **Problema:** falta o lado consumidor do «persistir-depois-enviar». Um SIGTERM a meio deixa a notificação `PENDENTE` para sempre, e um erro temporário do SMTP vira `FALHA` definitiva.
- **Impacto:** avisos de fim de trial e de pré-fecho de Leitura (ADR-0032) podem nunca chegar ao cliente.
- **Recomendação:** um cron `/api/cron/despachar-notificacoes` que reprocessa `PENDENTE` antigas e `FALHA` com `tentativas < N`, com backoff e `FOR UPDATE SKIP LOCKED`. Entra nos dois sítios do agendador.
- **Critérios de aceitação:**
  - [ ] Teste de integração: o SMTP falha uma vez e o e-mail sai na corrida seguinte.
  - [ ] Uma notificação `PENDENTE` com mais de 10 min é reprocessada.
  - [ ] A rota consta do crontab, do `ROTAS_CRON` e do runbook.
- **Referências:** ADR-0032, CLAUDE.md §Notificações
- **Labels:** `resiliencia`, `notificacoes`, `p2`
- **Deduplicação:** Absorve o ARQ-06 (o mesmo «void» do despacho de e-mail, visto pela dimensão Arquitetura).

#### [RES-09] Migrações sem garantia de expand/contract nem reversão com 2 réplicas a servir
- **Categoria:** Resiliência
- **Severidade:** Média
- **Confiança:** Média
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/docker-entrypoint.sh:24-26`: o expand/contract é só uma regra escrita, sem gate.
  - Exemplos de contract no mesmo release que o expand:
    - `apps/erp/prisma/migrations/20261013150000_catalogo_planos/migration.sql:60` (`DROP COLUMN`);
    - `20260914094238_renomear_conta_pai_para_conta_mae` (RENAME);
    - `20260919014129_exercicio_e_periodo_contabilistico/migration.sql:159` (`SET NOT NULL`).
  - `.railway/railway.ts:67`: o `preDeploy` migra enquanto a versão anterior serve.
  - Não há migrações *down*.
- **Problema:** durante a troca, as réplicas antigas servem sobre o schema novo. Uma coluna removida ou renomeada dá 500 até a troca acabar. A única reversão é o restauro.
- **Impacto:** erros visíveis em cada deploy com DDL destrutivo; uma reversão custa o RTO (4 h).
- **Recomendação:** um `gate-migracoes.mjs` que recuse `DROP COLUMN`/`RENAME`/`SET NOT NULL` sem um marcador `-- contract: <PR de expand>`. No runbook, um passo para anotar o timestamp de PITR antes do `migrar`, e roll-forward como opção por omissão.
- **Critérios de aceitação:**
  - [ ] O gate falha uma migração com `DROP COLUMN` sem marcador.
  - [ ] O runbook tem um procedimento de reversão.
- **Referências:** #574, ADR-0050 §5, ADR-0022 §6
- **Labels:** `resiliencia`, `migracoes`, `gates`, `p2`

#### [RES-10] Não há ambiente de pré-produção: o `main` publica directamente em produção, contra o ADR-0022 §1
- **Categoria:** Resiliência
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `.railway/railway.ts:32,47`: `RAMO = "main"`, com um único ambiente.
  - ADR-0022:49-65: «`dev` primeiro, sempre».
  - `docs/runbooks/deploy-railway.md:347` manda ensaiar «num ambiente de ensaio», que não existe.
- **Problema:** cada merge verde no `main` migra e publica em produção sem ensaio contra Keycloak, Valkey e S3 reais.
- **Impacto:** defeitos de integração e de migração chegam directamente aos clientes.
- **Recomendação:** um ambiente `staging` no mesmo `railway.ts`, parametrizado por `ctx.environment`, com deploy automático a partir do `main` e promoção manual para produção.
- **Critérios de aceitação:**
  - [ ] Existe `staging` no IaC.
  - [ ] Produção só faz deploy depois de verde em staging.
- **Referências:** ADR-0022, ADR-0050
- **Labels:** `resiliencia`, `entrega`, `humano`, `p2`

#### [RES-11] Encerramento: o SIGTERM do OTel corre contra o `process.exit` do Next, e crons mais longos que o drenar são cortados
- **Categoria:** Resiliência
- **Severidade:** Baixa
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/instrumentation-node.ts:90-92`: `sdk.shutdown()` é lançado sem que ninguém espere por ele.
  - O Next faz `process.exit(143)` depois do `server.close()`.
  - `.railway/railway.ts:80` tem `drainingSeconds: 30`, contra `chamar.sh:29` com `--max-time 1800`.
- **Problema/Impacto:** os últimos spans perdem-se em cada deploy, e as corridas de cron em curso são cortadas e ficam «Failed».
- **Recomendação:** `NEXT_MANUAL_SIG_HANDLE=1` com um handler único: `close`, depois `sdk.shutdown()` com espera, depois `$disconnect()`, e só então `exit`. Alinhar o drenar com a janela dos crons.
- **Critérios de aceitação:**
  - [ ] Um SIGTERM durante um pedido de 10 s deixa o pedido terminar com 200 e exporta um span.
- **Referências:** #692, ADR-0050
- **Labels:** `resiliencia`, `p3`

#### [RES-12] Runbooks e CLAUDE.md contradizem o código em pontos operacionais
- **Categoria:** Resiliência
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `docs/runbooks/deploy-railway.md:307` fala de um «circuit breaker» que não existe: `rate-limiter-valkey.ts:109-119` faz fail-open por pedido, com `commandTimeout` de 500 ms.
  - `deploy-railway.md:416` diz `0.0.0.0`, mas o `Dockerfile:109` tem `HOSTNAME="::"`.
  - O CLAUDE.md promete 500 sem Valkey, o que não se verifica (RES-01).
- **Problema/Impacto:** em incidente decide-se com base em comportamento que não existe.
- **Recomendação:** corrigir os três textos. Ponderar um breaker simples para evitar os 500 ms extra por pedido com o Valkey pendurado.
- **Critérios de aceitação:**
  - [ ] Os textos batem com o código.
- **Referências:** ADR-0014 §4
- **Labels:** `documentacao`, `resiliencia`, `p3`

#### [RES-13] Entrega: o SCA só bloqueia «critical», não há scan da imagem nem de segredos, e o `.railway/railway.ts` não é verificado no CI
- **Categoria:** Resiliência
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `.github/workflows/ci.yml:142`: `pnpm audit --prod --audit-level=critical`.
  - Não há trivy, grype, gitleaks nem CodeQL nos workflows.
  - `deploy-railway.md:66-68`: o pacote `railway` não é dependência, por isso o `.railway/railway.ts` nunca é compilado no CI.
  - `perf.yml:8`: «MODO PERMISSIVO».
- **Problema/Impacto:** vulnerabilidades *high* e CVEs da imagem passam; um erro de tipos no IaC só aparece no `plan` manual.
- **Recomendação:**
  - Subir o audit para `--audit-level=high`, com allowlist.
  - Trivy no job `image` e gitleaks no CI.
  - `tsc` do `.railway/`.
  - Perf bloqueante depois de fixada a linha de base.
- **Critérios de aceitação:**
  - [ ] Os jobs novos são *required checks*.
  - [ ] O CI compila o `.railway/railway.ts`.
- **Referências:** spec 15, spec 17, ADR-0024
- **Labels:** `ci`, `seguranca`, `entrega`, `p3`

### Testes

#### [TST-01] As golden fixtures de DFC, projecção e balancete nunca correm no CI
- **Categoria:** Testes
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/src/server/services/financas/__tests__/projecao.golden.test.ts:28-33` define `const noCI = Boolean(process.env.CI)`, com o comentário «No CI … a fixture nunca bate». `:68` usa `describe.skipIf(!hasDB || noCI)`.
  - O mesmo padrão repete-se em `dfc.golden.test.ts:50,60`, `balancete-verificacao.golden.test.ts:34,129`, `dfc-golden-sentinela.autoteste.test.ts:28,114` e `dfc.impedimentos-isolamento.test.ts:89,118`.
  - O job `test` (`.github/workflows/ci.yml:150-205`) corre com `CI=true`.
- **Problema:** os oráculos externos da spec 22 e do ADR-0040 dependem do dia em que o seed correu e de a base local não ter resíduos. Por isso só correm localmente, onde falham por resíduos e acabam ignorados.
- **Impacto:** uma regressão na DFC, na projecção ou no balancete de verificação passa todos os gates de merge. O verificador que a doutrina agentic declara «externo» não trava nada.
- **Recomendação:** tornar as fixtures independentes da data, com relógio congelado ou data-âncora num tenant próprio dentro do Testcontainers (molde: `test/integration/tesouraria-tenant-sintetico.test.ts`). Depois movê-las para `test/integration/` e retirar o `noCI`.
- **Critérios de aceitação:**
  - [ ] `rg "noCI" apps/erp/src` não devolve nada.
  - [ ] O job `integration` executa os cinco oráculos, sem os saltar.
  - [ ] Uma alteração deliberada numa rubrica da DFC deixa o job vermelho.
- **Referências:** #237, spec 22, ADR-0036/0037/0040
- **Labels:** `testes`, `ci`, `financas`, `p1`

#### [TST-02] O «teste de isolamento multi-tenant» não exercita a extensão de tenant
- **Categoria:** Testes
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/test/integration/tenant-isolation.test.ts:37-41` cria um `PrismaClient` cru. Em `:96-99` diz «a extensão multi-tenant … não está aqui» e testa um `WHERE` escrito à mão. Em `:53-58` afirma `count >= 0`, que é sempre verdade.
  - Nenhum teste referencia `tenantExtension`, `TENANT_MODELS` ou `INJECT_WHERE` (`src/server/db/tenant-extension.ts:45-102`).
- **Problema:** o mecanismo central de isolamento não tem testes directos:
  - injecção em `create*`, `find*`, `*Many`, `count`, `aggregate` e `groupBy`;
  - o filtro `deletedAt`;
  - as excepções a essa injecção;
  - as operações que deliberadamente não injectam.

  A cobertura que existe é indirecta: há 404 cross-tenant em cerca de 50 testes de serviços.
- **Impacto:** uma alteração à extensão passa despercebida em qualquer modelo sem caso 404 próprio, por exemplo remover `groupBy` de `INJECT_WHERE`. O nome do ficheiro dá uma falsa garantia.
- **Recomendação:** reescrever o teste contra o `prisma` estendido, com dois tenants e uma tabela de operação × modelo. Cobrir também `SEM_CONTEXTO_TENANT` e as quatro operações que não injectam, documentadas como contrato. Juntar um teste que derive `TENANT_MODELS` do dmmf e o compare com uma lista aprovada.
- **Critérios de aceitação:**
  - [ ] Os testes usam `prisma` de `@/server/db/client` dentro de `runWithTenantContext`.
  - [ ] Cobrem `findMany`, `findFirst`, `count`, `aggregate`, `groupBy`, `updateMany`, `deleteMany`, `create`, `createMany` e o filtro `deletedAt`.
  - [ ] Remover `groupBy` de `INJECT_WHERE` deixa o teste vermelho.
- **Referências:** CLAUDE.md «Multi-tenancy»; spec 17
- **Labels:** `testes`, `security`, `multi-tenant`, `p1`

#### [TST-03] A permissão declarada em cada action não tem oráculo; acções fiscais críticas não têm teste negativo
- **Categoria:** Testes
- **Severidade:** Alta
- **Confiança:** Média
- **Esforço estimado:** M
- **Evidência:**
  - Por ficheiro de actions, contando os testes que importam o módulo:
    - com 0 testes: `financas-iva.actions` (4 actions), `fluxo-caixa.actions` (9), `reconciliacao.actions` (16), `tesouraria.actions` (6), `transporte.actions` (30), `modulos.actions` e `verificacao-email.actions`;
    - `faturacao.actions` (38 actions) só é importado por 2 testes.
  - Nenhum teste nega a um papel sem permissão `emitirFatura` (`apps/erp/src/server/actions/faturacao.actions.ts:80`), `emitirNotaCredito` (`:119`), `emitirNotaDebito` (`:168`) ou `fecharPeriodo` (`contabilidade.actions.ts:296`).
  - O pipeline genérico está testado (`safe-action-leitura.test.ts:99-117`, `modulos-pipeline-26`).
- **Problema:** o par action → código de permissão nunca é verificado. Uma `permission: 'faturacao:ver'` copiada para uma action de emissão compila e passa nos gates e em toda a suite.
- **Impacto:** escalada de privilégio dentro do tenant: OPERADOR ou LEITURA a emitir documentos fiscais, fechar períodos ou apurar IVA. O #41 é um precedente.
- **Recomendação:**
  - Expor a `permission` como metadado do `createSafeAction`.
  - Criar um teste tabular que compare todas as actions exportadas com um snapshot action→permissão aprovado; o diff do snapshot revê-se como RBAC.
  - Juntar testes de integração negativos para as acções fiscais críticas.
- **Critérios de aceitação:**
  - [ ] O snapshot cobre 100 % das actions exportadas.
  - [ ] Trocar a permissão de `emitirFatura` faz o teste falhar.
  - [ ] Há FORBIDDEN de integração para `emitirFatura`, `emitirNotaCredito`, `fecharPeriodo`, `apurarIva` e a venda POS.
- **Referências:** `prisma/seed/rbac.ts`; #41; ADR-0051
- **Labels:** `testes`, `security`, `rbac`, `p1`

#### [TST-04] As trancas de concorrência estão provadas de forma desigual: há testes por sorte e transições sem teste
- **Categoria:** Testes
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** L
- **Evidência:**
  - Seguem o molde determinista com `pg_stat_activity` 11 ficheiros, entre eles `caixa-fecho-tranca-558`, `venda-transitar-tranca-559`, `ordem-producao-tranca-557`, `periodo-trancamento` e `nc-accoes`.
  - Usam `Promise.allSettled` sem forçar a sobreposição, ou seja, por sorte:
    - `apps/erp/test/integration/conta-pagar-pagamento-concorrente-554.test.ts:110`;
    - `folha-pagamento-concorrente-555.test.ts:122,140,158`;
    - `lancamento-estorno-concorrente.test.ts:165`;
    - `series-documento.test.ts:132`.
  - Têm tranca no código mas nenhum teste de corrida contra PG:
    - `registarPagamento` da factura (`faturacao.service.ts:1173`);
    - abertura de sessão POS (`sessao-pos-caixa.ts:25`);
    - devolução (`devolucao.service.ts:289`);
    - aplicação de resultado (`aplicacao-resultado.service.ts:119`);
    - abertura de reconciliação (`reconciliacao.service.ts:123`).
  - A numeração sem lacunas sob concorrência só é afirmada de forma indirecta (`hash-documento-336.test.ts:312-316`).
- **Problema:** já houve cinco defeitos de corrida reais (#554, #555, #557, #558, #559). Um teste por sorte passa mesmo que a tranca seja removida.
- **Impacto:** pagamentos duplicados, folha paga duas vezes, `totalPago` perdido, buracos ou duplicados na numeração fiscal.
- **Recomendação:**
  - Converter #554, #555 e o estorno para o molde `caixa-fecho-tranca-558`.
  - Acrescentar testes deterministas para as cinco transições sem teste.
  - Acrescentar um teste de N emissões concorrentes que afirme a sequência `{1..N}`.
- **Critérios de aceitação:**
  - [ ] Remover o `FOR UPDATE` de cada serviço listado deixa o teste vermelho em 10 de 10 corridas.
  - [ ] Existe um teste de N≥8 emissões que afirma uma sequência contígua.
- **Referências:** CLAUDE.md «Trancas nas transições»; #253; #554–#559
- **Labels:** `testes`, `concorrencia`, `financas`, `p1`

#### [TST-05] O webhook Stripe nunca é testado com uma assinatura nem com um payload reais
- **Categoria:** Testes
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/app/api/webhooks/__tests__/stripe-handler.test.ts:21-24` dobra `verificarAssinaturaWebhook`.
  - `assinatura.service.test.ts:34,81,609-620` dobra `constructEvent`.
  - `test/integration/stripe-ordem-eventos-561.test.ts:69-80` monta eventos mínimos à mão.
  - Não há `generateTestHeaderString` nem fixtures de eventos Stripe.
- **Problema:** a integração é verificada contra objectos inventados. Ficam por provar o HMAC real, a tolerância de timestamp e os campos lidos nas formas reais dos eventos.
- **Impacto:** uma actualização do SDK (`^22.3.2`) ou da versão da API pode mudar a forma dos eventos sem aviso, com assinaturas que não activam, Leitura indevida ou acesso grátis. A Fase 2 do ADR-0052 vai mexer neste webhook.
- **Recomendação:** acrescentar fixtures JSON capturadas pelo Stripe CLI e um teste do Route Handler assinado com `generateTestHeaderString`.
- **Critérios de aceitação:**
  - [ ] Há 5 ou mais fixtures reais versionadas.
  - [ ] `POST /api/webhooks/stripe` com assinatura real afirma a transição na base.
  - [ ] Um timestamp fora da tolerância dá 400.
- **Referências:** ADR-0009; ADR-0021; ADR-0052; #561
- **Labels:** `testes`, `billing`, `contrato`, `p2`

#### [TST-07] Dois testes testam uma cópia local da lógica, não o código de produção
- **Categoria:** Testes
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/hooks/usePermissions.test.ts:21-28` define `buildCanFns` localmente e nunca importa o hook. Já está declarado como dívida em `docs/status.md:19`.
  - `src/server/services/comercial/__tests__/comissao-calculo.test.ts:39-60` reimplementa `calcularComissaoPura`. A lógica real está inline em `comissao.service.ts:289-296`; são 331 linhas de property tests sobre uma cópia.
- **Problema:** os testes passam qualquer que seja o comportamento do produto.
- **Impacto:** o cálculo de comissões, que alimenta o payroll, não tem oráculo real.
- **Recomendação:** extrair do serviço uma função pura exportada e apontar os testes para ela. Testar `usePermissions` com `renderHook`.
- **Critérios de aceitação:**
  - [ ] Os dois testes importam o código de produção.
  - [ ] Mudar o bónus de 10 % para 11 % no serviço deixa o teste vermelho.
- **Referências:** `docs/status.md:19`
- **Labels:** `testes`, `comercial`, `p2`

#### [TST-08] Limiares de cobertura parados desde Julho e sem a suite de integração
- **Categoria:** Testes
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/vitest.config.ts:40-49` fixa `lines: 18, functions: 14, branches: 13, statements: 18`, com o comentário «DEVE subir ~5pp por trimestre». Não muda desde `c36dfedd` (2026-07-20).
  - O job `integration` (`ci.yml:253`) corre sem `--coverage`.
- **Problema/Impacto:** os serviços críticos são exercitados sobretudo pela integração, que fica fora da medição. Um serviço novo sem teste nenhum não mexe o limiar.
- **Recomendação:**
  - Medir também a integração e fundir os relatórios.
  - Subir os limiares para a baseline − 1pp.
  - Acrescentar limiares por directório (`services/financas`, `comercial`, `server/db`).
- **Critérios de aceitação:**
  - [ ] O relatório do CI inclui a integração.
  - [ ] Os limiares ficam ≥ baseline − 1pp.
  - [ ] Há limiares por pasta.
- **Referências:** spec 15
- **Labels:** `testes`, `ci`, `p2`

#### [TST-06] Testes de IVA e de estorno fabricam lançamentos por INSERT directo e com número inventado
- **Categoria:** Testes
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/test/integration/apuramento-iva-estorno-concorrente.test.ts:73-96`: `db.lancamento.create({ numero: '000001', … })` seguido de `partidaLancamento.createMany`.
  - O mesmo acontece em `apuramento-iva-estorno-periodo-fechado.test.ts:57,73`, `apuramento-iva-prorata-isentas.test.ts:82,98,137`, `apuramento-iva-reproducibilidade.test.ts:157,195,385,400`, `lancamento-estorno-concorrente.test.ts:47,63` e `abertura-leitores-por-datas.test.ts:154,174,555,572`.
  - Ao todo são 13 escritas de lançamento e 8 de partidas em 8 ficheiros.
  - `scripts/gate-periodo.mjs:52,69,92` exclui os testes.
- **Problema:** o estado de partida não passa por `criarLancamento`/`registarLancamentoContabilistico`, contra a regra «o número nunca se inventa».
- **Impacto:** se o escritor real mudar a forma do lançamento, os testes do apurador ficam verdes enquanto o produto falha.
- **Recomendação:** um helper de teste que semeie pelos escritores reais. Estender o `gate-periodo` a `test/`, com excepções justificadas.
- **Critérios de aceitação:**
  - [ ] `rg "\.lancamento\.create\(" test/integration` devolve 0 resultados ou só excepções comentadas.
  - [ ] Nenhum teste escreve `numero:` literal em `Lancamento`.
- **Referências:** CLAUDE.md «Exercício e período contabilístico», «Séries de documento»
- **Labels:** `testes`, `contabilidade`, `p2`

#### [TST-09] No CI, os E2E retentam em silêncio e correm contra `next dev`, não contra o build de produção
- **Categoria:** Testes
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `apps/erp/playwright.config.ts:28-29`: o comentário «Não retentar em CI» é seguido de `retries: process.env.CI ? 1 : 0`.
  - `:87-91`: `webServer.command: 'pnpm dev'`.
  - O job `build` (`ci.yml:528-572`) não corre E2E contra `next start`.
- **Problema:** um teste instável passa à segunda tentativa. Defeitos que só aparecem em produção, que o CLAUDE.md documenta (interceptor `novo`, proxy fora de `src/`, Suspense no prerender), nunca são exercitados.
- **Impacto:** instabilidade e regressões de routing chegam ao `main`.
- **Recomendação:** `retries: 0`, ou falhar o job se houver testes `flaky`. Correr um subconjunto smoke (login, `novo` dos painéis, POS, emissão) contra `next build && next start`.
- **Critérios de aceitação:**
  - [ ] O comentário e a configuração dizem o mesmo.
  - [ ] Um teste flaky faz o job falhar.
  - [ ] Há um job E2E contra `next start` que cobre `/<lista>/novo`.
- **Referências:** CLAUDE.md «Golden standard», «Build de produção»; #530/#540
- **Labels:** `testes`, `e2e`, `ci`, `p2`

#### [TST-10] E2E que saltam em silêncio quando falta um dado do seed
- **Categoria:** Testes
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:** `apps/erp/e2e/42-payroll-pagar-96.spec.ts:39`, `e2e/43-stock-saldos-80.spec.ts:113,146`, `e2e/47-utilizador-papeis-176.spec.ts:210` e `e2e/41-fatura-vencida.spec.ts:65` fazem `test.skip` condicionado a dados do tenant `demo`.
- **Problema/Impacto:** um resíduo ou uma mudança no seed transforma o teste em «skipped» e o job continua verde.
- **Recomendação:** cada spec cria o seu próprio pré-requisito. O CI falha se a contagem de testes skipped subir.
- **Critérios de aceitação:**
  - [ ] Nenhum `test.skip` condicionado a dados do `demo`.
  - [ ] O CI verifica a contagem de skipped.
- **Referências:** `e2e/helpers/db.ts`
- **Labels:** `testes`, `e2e`, `p3`

#### [TST-11] O duplo global de módulos não é tipado e põe tudo ACTIVO
- **Categoria:** Testes
- **Severidade:** Baixa
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/test/setup-unit-modulos.ts:21-40` faz `vi.mock` de `@/server/modulos/estado` e de `modulos.service` (só `marcarModuloUsado`), sem `satisfies typeof import(...)`.
  - O módulo real exporta mais: `modulos.service.ts:56,101,119,195`.
- **Problema/Impacto:** a assinatura do duplo pode divergir do real sem erro. Nenhum teste unitário vê `DESLIGADO` ou `LEITURA`.
- **Recomendação:** tipar as fábricas e oferecer um helper `comModulos({ VENDAS: 'DESLIGADO' })`.
- **Critérios de aceitação:**
  - [ ] Mudar a assinatura de `contextoModulos` parte o `tsc` do setup.
  - [ ] Pelo menos um teste de menu ou KPI usa `DESLIGADO`.
- **Referências:** ADR-0051; spec 26
- **Labels:** `testes`, `modulos`, `p3`

#### [TST-12] Integração dependente do relógio real, sem corrida nas fronteiras de ano
- **Categoria:** Testes
- **Severidade:** Baixa
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - Sete testes de integração derivam o ano do relógio real, por exemplo `apps/erp/test/integration/series-documento.test.ts:27-29` e `troca-serie-nc-tranca-331.test.ts:34`.
  - `tenant-bootstrap.ts:187-195` muda de comportamento em Dezembro.
  - Precedente: #699 (`6a9377ec`).
- **Problema/Impacto:** bombas-relógio que rebentam em todos os branches ao mesmo tempo, sem alteração de código.
- **Recomendação:** um workflow agendado com o relógio deslocado para 31/12 23:30, 01/01 00:30 (Maputo) e 28/29 de Fevereiro.
- **Critérios de aceitação:**
  - [ ] Workflow agendado com 3 datas-fronteira.
  - [ ] As falhas abrem issue automaticamente.
- **Referências:** #699; CLAUDE.md «Datas»
- **Labels:** `testes`, `ci`, `p3`

### Compliance

#### [CMP-08] A cobrança está «fechada» pelo ADR-0021 só por disciplina; falta o documento fiscal da subscrição
- **Categoria:** Compliance
- **Severidade:** Alta
- **Confiança:** Média (estado das chaves em produção não verificado)
- **Esforço estimado:** S (guarda) / M (documento)
- **Evidência:**
  - ADR-0021: «Não se cobra o primeiro cliente antes de as cinco questões terem resposta escrita» (`:72-76`).
  - `DocumentoSubscricao` e `src/lib/fiscalidade-saas.ts` não existem.
  - `apps/erp/src/server/billing/stripe-client.ts:23-25`: a única condição é `Boolean(process.env.STRIPE_SECRET_KEY)`.
- **Problema:** basta configurar uma chave live para cobrar sem documento fiscal e sem decisão sobre IVA.
- **Impacto:** risco fiscal da GestPro; o cliente fica sem documento dedutível.
- **Recomendação:** uma flag `COBRANCA_AUTORIZADA` (por omissão `false`) exigida pelo checkout, e recusa de `sk_live_` enquanto estiver desligada. Implementar `DocumentoSubscricao` quando houver parecer.
- **Critérios de aceitação:**
  - [ ] Checkout com chave live e flag desligada devolve um erro explícito (teste).
  - [ ] O ADR-0021 passa a `Aceite` antes de a flag mudar (acto humano).
- **Referências:** ADR-0009; ADR-0021 §1-§3; ADR-0052 §2
- **Labels:** `compliance`, `fiscal`, `billing`, `humano`, `p1`

#### [CMP-01] O trilho de auditoria não cobre facturas, caixa, payroll nem colaboradores, e o gate do ADR-0015 não existe
- **Categoria:** Compliance
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - `docs/decisions/ADR-0015-auditoria-documentos-financeiros.md:49-58` exige auditoria síncrona de `Fatura`, `LinhaFatura`, `NotaDebito`, `SessaoCaixa`, `MovimentoCaixa`, `TabelaINSS`, `EscalaoIRPS`, `FolhaPagamento`, `LinhaPayroll` e `Payroll`.
  - `apps/erp/src/server/db/audit-extension.ts:11-48` (`AUDIT_MODELS`) não inclui nenhum destes modelos, nem `Colaborador` (salário, NIB, BI). Em `:55` ainda se lê «Serão adicionados na Wave 2: 'LancamentoContabil', 'Fatura', 'MovimentoCaixa'».
  - Os serviços escrevem nesses modelos sem trilho: `faturacao.service.ts` (9 escritas, ex.: `:1254`), `caixa.service.ts` (8), `payroll.service.ts` (17), `rh.service.ts` (4).
  - O `gate-auditoria.mjs` do ADR-0015 §2 (`:68-77`) não existe; `apps/erp/scripts/gates.mjs:27-32` tem seis gates.
  - Dois documentos afirmam o contrário: `.kiro/specs/25-saf-t-mz/requirements.md:87` («Auditoria de documentos — Síncrona e transaccional») e a Política de Privacidade publicada (`apps/site/content/legal/privacidade.mdx:74`).
- **Problema:** emitir, anular ou pagar uma factura, abrir ou fechar caixa, processar a folha e alterar o salário ou o NIB de um colaborador não deixam registo de quem o fez.
- **Impacto:**
  - Numa inspecção ou num litígio não há prova de autoria.
  - A spec 25 parte de uma premissa falsa.
  - A Política de Privacidade publicada faz uma afirmação inexacta.
- **Recomendação:**
  - Acrescentar ao `AUDIT_MODELS`/`CRITICAL_ENTITIES` os modelos do ADR-0015 §1 e `Colaborador`.
  - Nas escritas por `prismaBase` ou em lote, gravar o `AuditLog` explicitamente na mesma tx.
  - Criar o `gate-auditoria`.
  - Corrigir a spec 25.
- **Critérios de aceitação:**
  - [ ] Emitir, anular e pagar uma factura geram `AuditLog` na mesma tx (teste de integração).
  - [ ] Caixa, folha e edição de salário geram `AuditLog`.
  - [ ] `pnpm gates` falha com um modelo monetário novo fora do `AUDIT_MODELS`.
- **Referências:** ADR-0015 §1-§2; spec 25; Política de Privacidade §8
- **Labels:** `compliance`, `auditoria`, `fiscal`, `p1`
- **Deduplicação:** Inclui a falta do gate-auditoria apontada pelo ARQ-01.

#### [CMP-04] Os Termos prometem exportação total e pelo menos 60 dias de acesso; o produto dá 3 datasets e 30 dias
- **Categoria:** Compliance
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** M (produto) / S (texto)
- **Evidência:**
  - `apps/site/content/legal/termos.mdx:48-49`: «exportar a totalidade dos seus dados, em formatos abertos, a qualquer momento». `:31-32`: «pelo menos, 60 (sessenta) dias».
  - `apps/erp/src/server/services/plataforma/export.service.ts:120-124`: o `EXPORT_REGISTRY` tem só `clientes`, `producao-ordens` e `cliente-historico`. As restantes exportações são mapas e PDFs avulsos.
  - `apps/erp/src/lib/state-machines.ts:340`: `LEITURA_DIAS = 30`; `:323`: `FECHADA → 'pagamento'`. O ADR-0027 §6 fixa 30 dias.
- **Problema:** o contrato público promete uma portabilidade e um prazo que o produto não cumpre.
- **Impacto:** incumprimento contratual. Um cliente em `FECHADA` perde o acesso aos seus registos fiscais, que tem obrigação de conservar.
- **Recomendação:**
  - Alinhar o prazo, nos Termos ou no código (decisão humana).
  - Criar uma exportação integral do tenant (ZIP por domínio + documentos), acessível também em `FECHADA`.
- **Critérios de aceitação:**
  - [ ] Os Termos e `LEITURA_DIAS` dizem o mesmo prazo.
  - [ ] Existe uma exportação integral, com um teste que cobre cada modelo com `tenantId`.
  - [ ] A exportação é acessível em `LEITURA` e `FECHADA`.
- **Referências:** ADR-0027 §6-§7; ADR-0032; Termos §3 e §5
- **Labels:** `compliance`, `legal`, `portabilidade`, `humano`, `p1`

#### [CMP-07] Spec 25: a comunicação mensal de facturas está «em vigor desde Maio de 2025» e o GestPro não a produz; não há assinatura nem imutabilidade na base
- **Categoria:** Compliance
- **Severidade:** Alta. Sobe a Crítica se houver clientes sujeitos passivos de IVA em produção.
- **Confiança:** Alta (quanto à divergência da spec)
- **Esforço estimado:** L
- **Evidência:**
  - `.kiro/specs/25-saf-t-mz/requirements.md:30-46`: comunicação mensal (CIVA art. 27.º n.º 10), em vigor desde Maio de 2025. `:89`: «Exportação para a AT — Nenhuma». A spec só tem `requirements.md`.
  - `faturacao.service.ts:922`: o hash é SHA-256 sem chave, e o encadeamento ordena por `numero` em texto (`:935`).
  - `qrCode: null` (`:1047`).
  - Não há trigger de imutabilidade (R5.1).
- **Problema:** os clientes sujeitos passivos não conseguem cumprir uma obrigação que o próprio repositório dá como em vigor. Cada documento emitido sem assinatura aumenta o passivo de migração (R4.6).
- **Impacto:** penalidades para os clientes; risco de o produto não ser certificável.
- **Recomendação:** primeiro o WS-0 (diligência junto da AT, humano), depois o WS-1 (ficheiro mensal) e o WS-2 (assinatura + trigger). Até lá, declarar a limitação aos clientes.
- **Critérios de aceitação:**
  - [ ] Ficheiro mensal gerável e reconciliado.
  - [ ] Fatura, NC e ND assinadas.
  - [ ] Um trigger recusa `UPDATE` de campos assinados.
  - [ ] `verificarCadeia` corre diariamente.
- **Referências:** spec 25 R1-R5, RNF4
- **Labels:** `compliance`, `fiscal`, `saf-t`, `humano`, `p1`

#### [CMP-05] A Política de Privacidade publicada diverge do sistema em conservação, isolamento e auditoria
- **Categoria:** Compliance
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/site/content/legal/privacidade.mdx:67-68` diz «60 dias após a cessação». O ADR-0027 §7 diz «nada se apaga por temporizador», e não há serviço de eliminação a pedido (o único `tenant.delete` é o expurgo de registos nunca activados, `expurgo.service.ts:98`).
  - `privacidade.mdx:73` fala de «isolamento ao nível da base de dados», mas o isolamento é aplicacional, sem RLS.
  - `privacidade.mdx:74` promete auditoria (ver CMP-01).
- **Problema:** o aviso aos titulares descreve um sistema que não existe.
- **Impacto:** declarações inexactas num documento legal.
- **Recomendação:** reescrever §7 e §8. Documentar e implementar a eliminação a pedido do cliente.
- **Critérios de aceitação:**
  - [ ] Cada afirmação de §7-§8 tem correspondência num ADR ou no código, revista por um humano.
  - [ ] Existe um runbook de eliminação de tenant.
- **Referências:** ADR-0027 §7; ADR-0017
- **Labels:** `compliance`, `legal`, `protecao-dados`, `humano`, `p2`

#### [CMP-09] O registo público não prova a aceitação dos Termos e não há acordo de subcontratação (DPA)
- **Categoria:** Compliance
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/app/registo/registo-form.tsx:377-380` mostra «Ao criar a conta aceita os termos do serviço», sem link, sem checkbox e sem gravar a versão nem a data.
  - A Política (`privacidade.mdx:19-21`) apresenta a GestPro como subcontratante, mas não há DPA.
- **Problema:** não há prova de qual versão foi aceite, nem instrumento das instruções do responsável pelo tratamento.
- **Impacto:** prova contratual fraca em litígio.
- **Recomendação:** links visíveis no formulário; gravar `termosVersao`/`termosAceitesEm`; DPA como anexo dos Termos (humano).
- **Critérios de aceitação:**
  - [ ] Cada registo concluído grava a aceitação, com versão e data.
  - [ ] O formulário liga a `/termos` e `/privacidade`.
  - [ ] DPA publicado.
- **Referências:** Termos; Política §1; ADR-0031
- **Labels:** `compliance`, `legal`, `registo`, `p2`

#### [CMP-10] Subprocessadores, transferências internacionais e registo de tratamentos não documentados
- **Categoria:** Compliance
- **Severidade:** Média
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - `privacidade.mdx:55-63` descreve os subcontratantes de forma genérica.
  - Os subprocessadores reais são Railway (UE), AWS S3 (UE), Stripe e Cloudflare Turnstile (EUA), Plausible, SMTP e um destino OTLP por decidir.
  - ADR-0050 D1 (`:271-279`): «risco declarado, não conformidade verificada»; parecer #55 pendente.
  - Não existe registo de actividades de tratamento.
- **Problema/Impacto:** clientes e titulares não sabem onde ficam os dados; há transferência para os EUA sem salvaguarda declarada.
- **Recomendação:** publicar a lista de subprocessadores (país e finalidade), criar um registo de tratamentos em `docs/` e incluir a localização no parecer #55.
- **Critérios de aceitação:**
  - [ ] Página de subprocessadores ligada a partir da Política.
  - [ ] Registo de tratamentos versionado.
  - [ ] D1 resolvido com parecer.
- **Referências:** ADR-0050 D1/D4; ADR-0008
- **Labels:** `compliance`, `protecao-dados`, `humano`, `p2`

#### [CMP-11] O apuramento e a declaração de IVA estão disponíveis com a base legal por confirmar (ADR-0034 Proposto, #64)
- **Categoria:** Compliance
- **Severidade:** Média
- **Confiança:** Média
- **Esforço estimado:** S
- **Evidência:**
  - `docs/decisions/ADR-0034-apuramento-iva.md:3`: «Proposto — a parte legal requer confirmação contra o Boletim da República»; `:57-66` apoia-se em análises de consultoras.
  - `docs/status.md:118-120`: #64 em `needs-info`.
  - As páginas `/contabilidade/iva/[periodoId]/{apurar,declarar}` estão activas e não mostram aviso.
- **Problema/Impacto:** o cliente pode declarar IVA com regras não conferidas, sem saber.
- **Recomendação:** mostrar um aviso nas páginas de IVA, ou travar a declaração, até o ADR-0034 passar a `Aceite`.
- **Critérios de aceitação:**
  - [ ] Aviso visível ou funcionalidade travada.
- **Referências:** ADR-0034; #64
- **Labels:** `compliance`, `fiscal`, `iva`, `p2`
- **Deduplicação:** Absorve o FUN-13 (ADR-0033/0034/0035/0041 ainda «Proposto»: aceitar é acto humano).

#### [CMP-03] O AuditLog não tem correlação nem redacção, e a base não o protege contra alterações
- **Categoria:** Compliance
- **Severidade:** Média
- **Confiança:** Alta
- **Esforço estimado:** M
- **Evidência:**
  - O ADR-0015 §3 exige `requestId`, `keycloakSub` e redacção.
  - As colunas existem (`apps/erp/prisma/schema/auth.prisma:89-92`), mas a extensão não as preenche (`audit-extension.ts:89-98`, `:128-136`). Grava `before`/`after` em bruto, sem `redactObject`.
  - Nenhuma migração tem trigger ou `REVOKE` sobre `AuditLog`.
  - A escrita «crítica» usa `base.auditLog.create` fora da tx (`:89`, `:100-101`): se a tx fizer rollback, o log fica.
- **Problema:** o trilho não se correlaciona com o Keycloak nem com os logs, copia PII sem filtro e pode ser alterado.
- **Impacto:** a prova vale pouco numa investigação, e há PII duplicada com retenção longa.
- **Recomendação:**
  - Preencher `requestId`/`keycloakSub`.
  - Aplicar `redactObject`, com chaves alargadas.
  - Gravar o log pelo `tx`.
  - Trigger `BEFORE UPDATE OR DELETE`, ou `REVOKE` ao role da app.
- **Critérios de aceitação:**
  - [ ] Um log com sessão tem `requestId` e `keycloakSub`.
  - [ ] O `before`/`after` de `Colaborador` não contém NIB nem BI em claro.
  - [ ] `UPDATE "AuditLog"` falha na base.
  - [ ] Depois de um rollback da tx há 0 linhas de log.
- **Referências:** ADR-0015 §3-§4
- **Labels:** `compliance`, `auditoria`, `protecao-dados`, `p2`

#### [CMP-06] Direitos dos titulares sem ferramenta para o cliente: documentos de colaborador sem remoção, candidatos sem eliminação, Object Lock de 10 anos sobre documentos pessoais
- **Categoria:** Compliance
- **Severidade:** Média
- **Confiança:** Média
- **Esforço estimado:** M
- **Evidência:**
  - `DocumentoColaborador` (`apps/erp/prisma/schema/pessoas-projetos.prisma:517-528`) continua com `url`, sem `storageKey`/`deletedAt`; o ADR-0017 §3 está por fazer.
  - `rh.service.ts:291-316` só cria e lista documentos; não há remoção.
  - `Colaborador` é só soft-delete (`rh.service.ts:208`).
  - `Candidato` (`pessoas-projetos.prisma:1467-1484`: BI, NUIT, CV) não tem `deletedAt` nem eliminação.
  - Não há anonimização em lado nenhum (`git grep -i anonimiz` vazio).
  - `infra/modules/storage/main.tf:139-153`: Object Lock GOVERNANCE de 10 anos sobre todo o bucket.
  - Não existe a reconciliação de órfãos do ADR-0017 §2.
- **Problema:** o cliente não consegue apagar ou anonimizar um candidato rejeitado, um ex-colaborador ou um documento de identificação.
- **Impacto:** retenção indefinida de dados pessoais de terceiros (BI, CV, NIB).
- **Recomendação:**
  - Concluir o ADR-0017 §3.
  - Criar a eliminação de candidatos e de documentos de colaborador.
  - Anonimizar ex-colaboradores depois do prazo legal (decisão humana).
  - Escrever um runbook de purga sob Object Lock, ou usar um bucket separado para documentos pessoais.
- **Critérios de aceitação:**
  - [ ] `DocumentoColaborador` tem `storageKey`/`deletedAt` e uma acção de remoção que apaga o objecto.
  - [ ] O candidato é eliminável ou anonimizável, com teste.
  - [ ] Existe o runbook de purga.
- **Referências:** ADR-0017 §2-§3; ADR-0050 §2
- **Labels:** `compliance`, `protecao-dados`, `rh`, `p2`

#### [CMP-12] Licenças: uma dependência transitiva sem licença; não há copyleft forte
- **Categoria:** Compliance
- **Severidade:** Baixa
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `pnpm licenses list --prod` em `apps/erp` e `apps/site`: os «Unknown» do pnpm 12 foram verificados à mão e são MIT/Apache/BSD/ISC.
  - `buffers@0.1.1` não tem licença; chega por `exceljs@4.4.0 → unzipper@0.10.14 → binary@0.3.0`.
  - `jszip` tem licença dupla (escolhe-se MIT).
  - Não há GPL, AGPL nem SSPL exclusivas.
- **Problema/Impacto:** baixo (o SaaS não distribui o código), mas é ruído em due diligence.
- **Recomendação:** registar a excepção ou substituir a cadeia do `exceljs`; acrescentar ao CI um gate de licenças com allowlist.
- **Critérios de aceitação:**
  - [ ] Gate de licenças no CI.
- **Referências:** `apps/erp/package.json`
- **Labels:** `compliance`, `licencas`, `p3`

## Perguntas em aberto

### Regulamentares (precisam de jurista; condicionam CMP-06, CMP-07, CMP-08, CMP-10)
1. **Protecção de dados em MZ.** A Proposta de Lei de 2026 ainda está na AR e não há autoridade nacional (`docs/research/mocambique-quadro-legal.md:85-104`). Que obrigações concretas resultam da Lei 3/2017 (arts. 63-65) e da Convenção de Malabo, sobretudo quanto a transferências para a UE e para os EUA (Stripe, Cloudflare)?
2. **RGPD.** Há titulares residentes na UE, como visitantes do site ou expatriados nos clientes? Com a infraestrutura na UE, a GestPro fica sujeita ao RGPD como subcontratante (art. 3 n.º 1)?
3. **Territorialidade da escrita.** O Regulamento do CIRPC (arts. 42/46) e o CIVA (art. 55 n.º 3) permitem alojar a contabilidade fora de Moçambique (ADR-0050 D1, #55)?
4. **Prazo de conservação.** São 10 anos? Desde quando contam? Aplicam-se também ao trilho de auditoria e aos documentos pessoais de RH?
5. **Comunicação mensal de facturas.** Os clientes do GestPro já estão obrigados a ela? O GestPro precisa de autorização da AT antes de a gerar? Em que ponto está o contacto com a AT?
6. **Decreto 59/2023 e 44/2025.** O GestPro tem de se registar como provedor intermediário?
7. **Leis 13/2026 e 14/2026** (cibersegurança, em vigor desde 29-09-2026). Têm de existir CSIRT, política de segurança e procedimento de notificação de incidentes?
8. **Fiscalidade da subscrição (ADR-0021 §2).** As cinco questões continuam sem resposta.
9. **Retenção** de logs, telemetria, notificações e e-mails enviados: que prazos?

### Decisões humanas pendentes
- Passar a `Aceite` (ou rever) os ADR-0033, 0034 (à espera da #64), 0035, 0041, 0021, 0024 e 0025: CMP-11, ARQ-01, ARQ-04.
- O prazo de Leitura: alterar os Termos (60 dias) ou o produto (30 dias)? Ver CMP-04.
- Confirmar o ADR-0050 D3 (janela de PITR, RPO) e activar o PITR à mão: RES-03.
- Ter ou não pré-produção (ADR-0022 §1): RES-10.
- O SEC-01 pode subir a Crítica se o modelo de papéis disser que um GESTOR nunca deve ver nada que seja do ADMIN. Fica Alta porque o atacante já tem de ser um utilizador interno com privilégios.

## Limitações

- **Só leitura.** Não corri a app, os E2E, o k6, `EXPLAIN`, o build de produção nem a imagem Docker. Os achados que dependem de comportamento em runtime dizem-no na Confiança: SEC-02, RES-01, PERF-01/02.
- **Ambiente local desactualizado.** O cliente Prisma gerado está atrás do schema, por isso o `tsc` e 13 testes falham localmente (ver `00-contexto.md` §8). Não corri `prisma generate`, porque escreve em `node_modules`. A CI do `main` está verde.
- **Sem acesso a produção:**
  - não vi o painel do Railway, as variáveis reais, o estado do PITR, a branch protection nem as chaves Stripe;
  - a severidade de RES-02/03 e de CMP-07/08 depende desse estado.
- **Amostragem:**
  - a rastreabilidade cobre 55 requisitos de dinheiro, fiscalidade, acesso e módulos;
  - ficaram fora RH, projectos, reconciliações e SAF-T;
  - das 434 `page.tsx`, não revi página a página as 385 sem guarda própria;
  - as 116 FKs sem índice e as 71 pesquisas `insensitive` não foram auditadas uma a uma.
- **Ferramentas ausentes:** `trivy`, `semgrep` e `osv-scanner` não estão instalados e não os instalei (regra 5). Por isso não houve SAST, scan da imagem nem SCA além do `pnpm audit`.
- **Enquadramento legal moçambicano:** as conclusões vêm da documentação interna (`docs/research/`) e precisam de validação jurídica (perguntas acima).
- O `apps/site` só foi revisto nas dependências, na compliance (Termos e Privacidade) e no contrato com o ERP.

## Verificação (Fase 2) e falsos positivos descartados

**Verificação directa (releitura do `ficheiro:linha` pelo revisor principal):**
- SEC-01: confirmado. A lista do GESTOR tem as duas permissões; `actualizarRole` não recusa `isSystem`; `reporPalavraPasse` só procura o utilizador.
- SEC-02: confirmado que a guarda está só no layout (`core-tenancy/auditoria/page.tsx` vs `layout.tsx:5`). O contorno por RSC não está provado, por isso fica com Confiança Média.
- FUN-01, TST-01 (`noCI`), CMP-01 (`AUDIT_MODELS`) e PERF-03 (10 ficheiros): confirmados.

Nenhum achado caiu na verificação.

**Duplicados fundidos (6):** os IDs fundidos não aparecem acima; o destino de cada um tem uma linha «Deduplicação».

| Fundido | Destino |
|---|---|
| CMP-02 | SEC-03 |
| ARQ-06 | RES-07 |
| PERF-04 | RES-05 |
| PERF-07 | RES-04 |
| TST-13 | ARQ-14 |
| FUN-13 | CMP-11 |

Há ainda duas fusões parciais: a parte de SCA do RES-13 passou para o SEC-07, e a parte de auditoria do ARQ-01 passou para o CMP-01.

**Falsos positivos descartados pelos revisores de cada dimensão (66 entradas):**

- **Segurança (16):**
  - gitleaks histórico: 10 achados, contados como uma entrada. São valores de teste e CI, um `PLACEHOLDER`, o SHA no cabeçalho de um patch e um JWT de sessão expirada.
  - Utilizadores demo no realm: a imagem de produção remove-os e o build falha se sobreviverem.
  - IDOR por `findUnique`/`update`: todas as ocorrências são precedidas de uma leitura scoped.
  - SQL injection: o único `$executeRawUnsafe` está nos seeds; os `Prisma.raw` recebem constantes.
  - Cache entre tenants: o `tenantId` entra na chave.
  - Webhook Stripe: correcto.
  - Path traversal: a key é derivada no servidor e o prefixo do tenant é verificado.
  - Injecção de fórmulas em CSV: neutralizada em todos os emissores.
  - XXE: não há parser XML.
  - SSRF: os destinos vêm da configuração.
  - Open redirect no login: `destinoSeguro` está robusto.
  - CORS: allowlist.
  - Plataforma vs tenant (#549): aplicado.
  - CAPTCHA: recusa em produção quando não configurado.
  - Rate limit: Valkey obrigatório em produção.
  - Ligação de e-mail: HMAC com `timingSafeEqual`.
- **Arquitetura (8):**
  - idempotência do webhook;
  - totais do POS partilhados;
  - `FILTRO_LANCAMENTO_MAPA` com definição única;
  - Route Handlers sem `withApi` legítimos;
  - serviços sem acoplamento à sessão;
  - 0 TODO e 0 `@ts-ignore`;
  - o `cache()` do React vale só por pedido;
  - `.cuid()` em ids uuid: sem casos hoje.
- **Funcional (10):**
  - o limite de crédito só avisa (#318);
  - DFC sem CSV (errata E4);
  - IVA exigido a regimes revogados;
  - `EMITIDA→CANCELADA` sem escritor;
  - `ModuloTenant` auditado;
  - `withApi` sem «já usado»;
  - webhook;
  - payroll, ND e NC estornam com tranca;
  - termos pt-BR em código morto (absorvido no ARQ-09);
  - captcha.
- **Performance (9):**
  - D3 do balancete já corrigido;
  - sem I/O externo dentro de tx;
  - loops limitados pelo tamanho do documento;
  - payroll a 800 colaboradores cerca de 4,6 s;
  - `MovimentoCaixa` indexado;
  - Recharts carregado com `dynamic()`;
  - grelha do POS com `take: 60`;
  - re-resolução de sessão por intervalo;
  - cron `abrir-exercicio` com limite.
- **Testes (8):**
  - a integração não salta em silêncio no CI;
  - o `t.skip` do L5 corre;
  - payroll coberto;
  - `fecharPeriodo` coberto;
  - Leitura e plataforma cobertos;
  - 404 cross-tenant coberto em 50 ficheiros;
  - sem `.only` esquecidos;
  - `toBeCloseTo(x, 2)` aceitável.
- **Resiliência (8):**
  - migrações no arranque resolvidas;
  - crons sem duplicação por réplica;
  - Valkey com fail-open;
  - retries da Stripe;
  - a sonda usa `/api/ready`;
  - o Next drena antes de sair;
  - `requestId` devolvido nos 500;
  - logs fora do Loki (já é a #693).
- **Compliance (7):**
  - Plausible server-side sem PII;
  - remoção de documentos apaga o objecto;
  - sem impersonação;
  - facturas emitidas sem UPDATE de valores;
  - `AuditoriaPlataforma` sem update/delete;
  - sem copyleft;
  - o expurgo só toca tenants sem uso.
