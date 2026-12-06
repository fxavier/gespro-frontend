## Achados de segurança (dimensão B), commit d7a2b3a7

### [SEC-01] GESTOR pode tomar a conta de um ADMIN: a reposição de palavra-passe e a gestão de papéis não verificam o privilégio do alvo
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

### [SEC-02] A autorização das páginas vive só nos `layout.tsx` e pode ser contornada pelo partial rendering do App Router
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

### [SEC-03] A gestão de utilizadores, papéis e palavras-passe não fica no trilho de auditoria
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

### [SEC-04] Força bruta: o ecrã de mudança de palavra-passe é um oráculo de credenciais sem limite por IP, e o limite por conta permite bloquear contas alheias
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

### [SEC-05] A CSP está em report-only em produção e sem destino de relatórios, por isso não tem efeito nenhum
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

### [SEC-06] Cadeia de fornecimento do CI: `GITHUB_TOKEN` sem `permissions` e actions fixadas por tag, não por SHA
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

### [SEC-07] Dependências com vulnerabilidades conhecidas (pnpm audit)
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

### [SEC-08] Os tokens do Keycloak são lidos sem verificar assinatura, `iss`, `aud` nem `exp`, e o canal interno é HTTP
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

### [SEC-09] A sessão sobrevive até 15 minutos ao logout, à desactivação e à retirada de papéis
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

### [SEC-10] PII nos logs: identificadores de login e e-mails sem redacção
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

### [SEC-11] O download de documentos redirecciona para qualquer URL http(s) guardado pelo utilizador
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

### [SEC-12] IDs estrangeiros aceites sem verificação de tenant na criação e edição de encomendas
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

### [SEC-13] O driver de armazenamento local por omissão serve o Content-Type que o utilizador declarou, na origem da app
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

### [SEC-14] Cron: o segredo é comparado sem tempo constante e sem limite de pedidos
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

### [SEC-15] O realm Keycloak não tem `passwordPolicy`, e o Keycloak exposto na borda permite contornar o mínimo do ERP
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

### [SEC-16] IaC: chave IAM estática de longa duração, guardada no estado, e bucket sem política `aws:SecureTransport`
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

## Falsos positivos descartados
- **gitleaks histórico (10 achados):**
  - os de `s3-checksum…test.ts`, `presign-metodo-430.test.ts`, `e2e/01-login.spec.ts` e os fallbacks `AUTH_SECRET` de `ci.yml`/`perf.yml` são valores de teste ou CI;
  - o `infra/modules/secrets/main.tf:116` no commit 5fe33a9b é `"PLACEHOLDER"`;
  - os dois «sourcegraph-access-token» em `.scratch/manual-11-outubro.patch` são o SHA de commit no cabeçalho do patch;
  - o JWT em `playwright/.auth/admin.json` é uma sessão expirada cifrada com o segredo de dev.
  - O scan da árvore actual está vazio.
- **Utilizadores demo e `plataforma@gespro.mz/demo1234` no realm:** a imagem de produção remove-os, e o build falha se sobreviverem (`infra/railway/keycloak/Dockerfile`, `realm-producao.jq`).
- **IDOR por `findUnique`/`update`/`delete` sem `tenantId`:** varri todas as ocorrências em `src/`. As que restam sem `tenantId` por perto são precedidas de uma leitura scoped (`producao.service.ts:646`, `dfc.service.ts`, `devolucao`, `conta-pagar`, `faturacao`) ou são modelos globais (`Plano`, `ChaveIdempotencia`). O padrão check-then-act com `tenantId` é consistente.
- **SQL injection:** o único `$executeRawUnsafe` está em seeds de volume. Os `Prisma.raw` (`caixa.service.ts:70`, `faturacao.service.ts:106`, `fora-de-fecho-e-abertura.ts:52`) recebem constantes internas. Todos os `$queryRaw` têm `tenantId`.
- **Cache entre tenants:** `unstable_cache` recebe `ctx.tenantId` como argumento, que entra na chave (`analytics.service.ts:449-497`, `relatorios.service.ts:133-145`).
- **Webhook Stripe:** assinatura com `constructEvent` sobre o corpo cru, idempotência por `@unique` na tx, tenant resolvido pelos ids guardados e não pela metadata, ordenação por `created` (#561). Está correcto.
- **Path traversal no armazenamento:** a key é derivada no servidor (`presign/route.ts:72`), há verificação do prefixo do tenant no download e no driver local, e `..` é recusado.
- **Injecção de fórmulas em CSV:** `neutralizarFormula`/`celulaTextoCsv` estão em todos os emissores de CSV, incluindo os mapas INSS, IRPS e IVA.
- **XXE:** não há parser XML. O extracto é CSV/XLSX (ExcelJS).
- **SSRF:** todos os `fetch` do servidor vão para destinos de configuração (Keycloak, Turnstile, Plausible).
- **Open redirect no login:** `destinoSeguro` está robusto.
- **CORS:** allowlist sem wildcard.
- **Plataforma-admin vs tenant (#549):** aplicado na emissão, na renovação, no callback de sessão e no pipeline.
- **CAPTCHA:** recusa em produção quando não configurado.
- **Rate limit:** Valkey em produção. Sem ele, o arranque falha (#552).
- **Ligação de verificação de e-mail:** HMAC com `timingSafeEqual` e prazo de 24 h.

## Limitações
- Não corri a aplicação. O SEC-02 (contornar o layout por RSC forjado) está deduzido do código e do modelo de renderização do Next; precisa de prova com um pedido RSC real, daí a confiança Média.
- Não revi página a página as 385 `page.tsx` sem guarda própria. Os exemplos citados bastam para a causa raiz.
- Não confirmei o comportamento do Keycloak 26.7 sobre «Account disabled» antes de validar a palavra-passe, que permitiria enumerar contas desactivadas. Ficou fora dos achados.
- O `pnpm audit` não identifica a vulnerabilidade crítica de `audit-all`. Não revi `apps/site` além das dependências.
- Não revi em detalhe o PDF (react-pdf, sem HTML) nem os 68 ficheiros de migração.