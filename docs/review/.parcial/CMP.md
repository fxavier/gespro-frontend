## Compliance

### [CMP-01] O trilho de auditoria não cobre facturas, caixa, payroll nem colaboradores, e o gate do ADR-0015 não existe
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

### [CMP-02] Mudanças de papéis e de permissões não ficam no trilho
- **Categoria:** Compliance
- **Severidade:** Alta
- **Confiança:** Alta
- **Esforço estimado:** S
- **Evidência:**
  - `apps/erp/src/server/services/plataforma/user-admin.service.ts:588-592` atribui papéis por `prismaBase.$transaction` + `tx.userRole.deleteMany` + `createMany`; `:663-670` altera as permissões de um papel por `tx.rolePermission.deleteMany` + `createMany`; `:435` faz o mesmo na criação do utilizador.
  - A extensão só vê escritas singulares, e o `prismaBase` não tem extensão. `UserRole`/`RolePermission` estão em `AUDIT_MODELS` (`audit-extension.ts:12`), mas por esta via nunca são auditados.
- **Problema:** dar ADMIN a alguém não deixa rasto.
- **Impacto:** a acção mais sensível de controlo de acesso não é rastreável, contra o ADR-0015 («Acesso — Síncrono»).
- **Recomendação:** na mesma tx, gravar um `AuditLog` `ROLES_ALTERADOS` com o antes e o depois.
- **Critérios de aceitação:**
  - [ ] Teste de integração: atribuir papéis ou editar as permissões de um papel cria exactamente 1 `AuditLog` com o antes e o depois.
  - [ ] Uma escrita recusada não deixa linha de auditoria.
- **Referências:** ADR-0015 §1; CLAUDE.md «Auditoria só vê escritas singulares»
- **Labels:** `compliance`, `auditoria`, `security`, `p1`

### [CMP-03] O AuditLog não tem correlação nem redacção, e a base não o protege contra alterações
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

### [CMP-04] Os Termos prometem exportação total e pelo menos 60 dias de acesso; o produto dá 3 datasets e 30 dias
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

### [CMP-05] A Política de Privacidade publicada diverge do sistema em conservação, isolamento e auditoria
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

### [CMP-06] Direitos dos titulares sem ferramenta para o cliente: documentos de colaborador sem remoção, candidatos sem eliminação, Object Lock de 10 anos sobre documentos pessoais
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

### [CMP-07] Spec 25: a comunicação mensal de facturas está «em vigor desde Maio de 2025» e o GestPro não a produz; não há assinatura nem imutabilidade na base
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

### [CMP-08] A cobrança está «fechada» pelo ADR-0021 só por disciplina; falta o documento fiscal da subscrição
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

### [CMP-09] O registo público não prova a aceitação dos Termos e não há acordo de subcontratação (DPA)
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

### [CMP-10] Subprocessadores, transferências internacionais e registo de tratamentos não documentados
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

### [CMP-11] O apuramento e a declaração de IVA estão disponíveis com a base legal por confirmar (ADR-0034 Proposto, #64)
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

### [CMP-12] Licenças: uma dependência transitiva sem licença; não há copyleft forte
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
