# ADR-0031 — Entrada imediata: o registo público volta a ter palavra-passe

**Estado:** Aceite (2026-12-19), com as adendas #581 e #914
**Data:** 2026-09-15
**Substitui:** ADR-0013 §4 e §5 (o registo público deixa de criar identidades sem credencial e
de depender do e-mail de acções para dar entrada no produto)
**Depende de:** ADR-0010, ADR-0011, ADR-0013 (§2), ADR-0016, ADR-0027, ADR-0029, ADR-0030

## Contexto

Hoje, quem se regista em `gestpro.co.mz/comecar` não entra no produto. O ADR-0013 §5 tirou o
campo de palavra-passe do formulário público e pôs a entrada inteiramente dependente de um
e-mail: identidade criada com `VERIFY_EMAIL` + `UPDATE_PASSWORD` pendentes, `execute-actions-email`
disparado, e o produto só se abre a quem clicar nesse link.

É a mesma premissa que o ADR-0030 já derrubou para o convite de utilizadores — «o convite por
e-mail pressupõe e-mail a funcionar e a chegar» — aplicada ao pior sítio possível para ela ser
falsa: **o primeiro minuto de quem ainda não é cliente**. Quem experimenta um ERP não vai
abrir o webmail da empresa para procurar na pasta de spam; fecha o separador. O tempo-até-valor
de um funil self-service não sobrevive a um salto para o correio.

O ADR-0030 resolveu metade do problema por acidente: já existe `definirPalavraPasse(sub, valor,
{ temporaria: false })`, já existe um ecrã de login nosso por *Direct Access Grant* (ADR-0029),
e já está verificado que uma palavra-passe escrita com `temporary: false` **remove**
`UPDATE_PASSWORD` e faz o *direct grant* funcionar de imediato. Falta decidir **onde vive o
formulário** — e é aí que está a única decisão difícil deste ADR.

O requisito «a sessão tem de existir no fim da submissão» colide com «o *cookie* pertence a
`app.gestpro.co.mz`». O formulário está hoje em `gestpro.co.mz`, outro domínio.

## Decisão

**O formulário de registo passa a ser servido pelo ERP, em `app.gestpro.co.mz/registo`, com
campo de palavra-passe. O site fica só com o funil.**

### Alternativas consideradas

| Opção | Porquê não |
|---|---|
| **Formulário no site, `fetch` *cross-origin* com `credentials: 'include'`** | Obriga a `SameSite=None` no *cookie* de sessão **de todo o ERP**, não só do registo. É uma regressão de CSRF em toda a aplicação para poupar um salto de domínio num ecrã. Recusada sem hesitação |
| **Ressuscitar o `TokenHandoff` do ADR-0013 §5** | Segredo próprio, TTL de 60 s, `jti`, consumo atómico, limitador, rota e componente de *callback* — modelo, migração e ~145 linhas de serviço, para poupar o mesmo salto de domínio. E a palavra-passe continuaria a atravessar o servidor do site, ou a pessoa entraria sem nunca a ter definido |

O ADR-0013 §5 matou o handoff com o argumento de que «um *token* que não concede nada não
precisa de ser protegido». O simétrico é igualmente verdadeiro e é o que decide isto: **um
*token* que concede uma sessão obriga a todo o aparato**, e a única razão para o querer é
manter o formulário noutro domínio. Servir o formulário na origem que emite o *cookie* elimina
o problema em vez de o proteger.

### O que passa a valer

1. `RegistoTenantSchema` ganha `senha` + `confirmacao`, com o mesmo mínimo de 10 caracteres de
   `/auth/mudar-palavra-passe` (ADR-0030). O campo volta ao formulário público — é a inversão
   explícita do ADR-0013 §5.
2. A identidade nasce com `garantirUtilizador({ accoes: [], emailVerificado: false })` e a
   palavra-passe é escrita com `temporaria: false` **antes** da transacção em Postgres. Com
   `VERIFY_EMAIL` pendente o *direct grant* recusaria a sessão e o registo não daria entrada
   nenhuma — que é exactamente o defeito que este ADR existe para corrigir.
2-bis. **Só se escreve credencial em identidade que o próprio pedido criou.** A ordem do ponto
   anterior, lida à letra, abre duas tomadas de conta: `garantirUtilizador` é idempotente por
   e-mail e as recusas `EMAIL_JA_REGISTADO` e `NUIT_JA_REGISTADO` só chegam **dentro** da
   transacção, depois da credencial já estar escrita. Registar com o e-mail de um cliente
   existente trocar-lhe-ia a palavra-passe; registar o e-mail de uma vítima com um NUIT já
   registado deixaria uma identidade com a credencial do atacante, à espera de ser reaproveitada
   quando a vítima se registasse a sério. Portanto: verificação de existência da identidade
   **antes** da escrita, e remoção da identidade que este pedido criou quando a recusa é
   determinística. Numa falha **inesperada** a identidade fica — regra do ADR-0013 §3, e é
   deliberado: apagar por engano a identidade de um cliente real é pior do que deixar uma órfã.
   - **Adenda (#581, 2026-12-18) — aceite em 2026-12-19.** Com a recusa da #549, essa
     órfã bloqueava o e-mail de quem a deixou para sempre. Passa a haver uma única identidade
     preexistente que o registo aceita: a que uma tentativa anterior da **mesma**
     `Idempotency-Key` com o **mesmo corpo** criou. O `sub` grava-se em
     `ChaveIdempotencia.keycloakSubCriado` logo a seguir ao 201 (cobre o 5xx no passo 8 e o
     processo morto a meio); a retoma `RETOMAVEL` aceita `criado: false` só se o `sub` devolvido
     for esse e nenhum `User` o referir (se referir, o 5xx afinal comprometeu-se e a identidade
     tem dono), e reescreve a mesma credencial. O fingerprint inclui a palavra-passe, portanto só
     quem a deixou a reclama — a #549 continua fechada para qualquer outra chave, corpo ou `sub`.
     Nessa retoma o captcha **não** se re-verifica (o token é de uso único e entra no
     fingerprint); os limites por IP e por e-mail mantêm-se. Se, com o captcha dispensado, o
     Keycloak criar uma identidade nova (a órfã já foi apagada), ela é desfeita e o pedido sai
     `CAPTCHA_INVALIDO`; apagar a identidade gravada limpa a coluna. O 5xx do passo 8 sai com
     `retomavel: true`, e só então o ecrã `/registo` guarda a tentativa: voltar a submeter
     sem mudar nenhum campo (o token do captcha não conta) reenvia o corpo e a chave originais. Não se apaga a órfã no 5xx
     (alternativa rejeitada: contraria o ADR-0013 §3). Órfã sem retoma possível:
     [`runbooks/identidade-orfa-registo.md`](../runbooks/identidade-orfa-registo.md).
   - **Adenda (#914, 2026-12-18) — aceite em 2026-12-19.** A retoma abriu uma corrida
     entre pedidos da **mesma** chave: um pedido lento grava o `sub` e pára (> 10 min, a chave
     passa a abandonada); a retoma reabre-a, reclama a identidade, recebe uma recusa
     determinística e apaga-a — «nenhum `User` a referencia» é verdade enquanto o lento não
     compromete; o lento compromete a seguir um tenant cujo `User` aponta para uma identidade que
     já não existe. Regra: **as duas decisões — comprometer sobre um `sub` e apagá-lo — tomam-se
     sob a mesma tranca, a linha da `ChaveIdempotencia` (`FOR UPDATE`)**. A transacção do
     `provisionarTenant` toma-a como primeira instrução (`verificarNaTx` →
     `exigirSubDaChaveNaTx`) e só segue se a chave ainda guardar o seu `sub`; senão reverte e o
     pedido sai `REGISTO_RETOMADO` (409) sem tocar na chave nem na identidade. A compensação
     (`libertarSubCriado`) toma a mesma tranca, lê `User` depois dela e, se ninguém a referencia,
     **limpa `keycloakSubCriado` antes** de apagar no Keycloak (se o apagamento falhar, repõe-no:
     a órfã continua reclamável). Ou o outro já comprometeu e há `User` (não se apaga), ou a chave
     já não lhe guarda o `sub` (não compromete). `falharChave` deixa de rebaixar uma chave
     `CONCLUIDA`. Ordem de trancas no registo: chave → `Tenant`/`User`/…. Alternativa rejeitada:
     *advisory lock* pela chave à volta do pedido inteiro — teria de atravessar as chamadas ao
     Keycloak (ligação presa ou tranca de sessão num *pool*), e a linha da chave já é o objecto
     disputado. Prova: `test/integration/registo-orfa-corrida-914.test.ts` (os dois
     intercalamentos, deterministas).
2-ter. **O realm tem de ter `verifyEmail: false`**, e não é detalhe de configuração — é
   condição de a decisão funcionar. Com `verifyEmail: true`, o Keycloak recusa o *direct grant*
   a qualquer conta por verificar **mesmo sem acções obrigatórias pendentes**, e o §2 não
   produz entrada nenhuma. Pior: a recusa **não é passiva** — a primeira tentativa de
   autenticação carimba `VERIFY_EMAIL` na conta, que fica trancada mesmo depois de o
   interruptor ser desligado. Só o *smoke* contra um Keycloak real apanha isto; com o
   fornecedor dublado, os testes passam todos.
   Desligá-lo **não** enfraquece o convite por e-mail (ADR-0013 §5-bis), que assenta em
   `requiredActions` e não neste interruptor. O que muda é o sítio da regra: a exigência de
   e-mail confirmado sai do **login** — onde este ADR a recusa — e passa para os travões do §5,
   onde ela morde nos actos que importam.
2-quater. **Identidade preexistente é recusada, nunca reaproveitada** (adenda de 2026-12, #549,
   PR #578 e #579). O §2-bis pedia uma «verificação de existência antes da escrita»; uma leitura
   prévia não chega, porque entre ela e a escrita há corrida (TOCTOU), e «não há `User` local com
   este e-mail» **não** prova posse da identidade — foi assim que o registo público escrevia a
   palavra-passe de um anónimo na conta do administrador de plataforma, que não tem `User` local.
   A regra que vale é esta:
   - `garantirUtilizador` devolve `{ sub, criado }`, e quem diz `criado: true` é o 201 do Keycloak,
     não uma leitura. Uma identidade que já existia — órfã de um registo falhado, administrador de
     plataforma, pedido concorrente — volta com `criado: false`.
   - Com `criado: false`, o chamador recusa com `EMAIL_JA_REGISTADO` (409) **antes** de escrever o
     que quer que seja: nada de `definirPalavraPasse`, nada de e-mail de acções, nenhum `User` a
     apontar para esse `sub`. Vale no registo público (`registarTenant`) **e** no
     `criarUtilizador` da gestão de utilizadores do tenant. O registo deixa no log só o `sub`
     (`registo.identidade_preexistente`), nunca o e-mail.
   - O `provisionarTenant` deixou de procurar ou criar a identidade: recebe o `keycloakSub` de quem
     o chama — a identidade que esse pedido acabou de criar — e grava exactamente esse `sub` no
     `User` do administrador.
   - A compensação que apaga uma identidade criada a meio só a apaga se foi este pedido que a criou
     e se nenhum `User` a referencia.
   Consequência aceite: uma identidade órfã (ADR-0013 §2/§3) passa a **bloquear** esse e-mail — o
   registo recusa-o até alguém a apagar no Keycloak — salvo a retoma idempotente do pedido que a
   criou, que a reclama (#581, adenda ao §2-bis).
3. A lógica pública — captcha, limitação, Zod, idempotência, Keycloak, transacção — vive numa
   **única** função partilhada (`registarTenant`). O Route Handler `POST /api/publico/registo`
   passa a adaptador HTTP, com os códigos de erro publicados inalterados. Isto não é arrumação:
   é o que mantém esta decisão reversível.
4. `/comecar` no site passa a `redirect(307)` preservando `plano` e `utm_*`. O formulário, o
   widget e o cliente HTTP saem do site. **A palavra-passe deixa de poder atravessar o servidor
   do site, porque o servidor do site deixa de ter por onde a receber.**
5. A verificação de e-mail passa a ser nossa: ligação assinada HMAC-SHA256 com
   `EMAIL_VERIFY_SECRET` (distinto do `AUTH_SECRET`), prazo de 24 h, sem tabela e sem consumo
   atómico. O efeito da ligação é pôr um booleano a `true` no Keycloak: é idempotente e **não
   concede sessão nenhuma** — é literalmente o critério do ADR-0013 §5, aplicado a um caso onde
   é verdadeiro.
6. O estado de verificação **não** ganha coluna local. Viaja no *access token* para o JWT e para
   a sessão, na emissão e na re-resolução de 15 minutos do ADR-0011.

### O que a verificação pendente trava

| Acto | Sem verificação | Racional |
|---|---|---|
| Emitir documento fiscal | **Recusado** | É o acto irreversível e com efeito para terceiros. Um registo feito com o e-mail de outra pessoa não emite documentos fiscais em nome dela |
| Criar ou reactivar `User` | **Recusado** | Convidar terceiros a partir de uma conta não confirmada é o vector de abuso que a verificação existe para fechar |
| Configurar, importar, explorar | Passa | É o tempo-até-valor que este ADR existe para reduzir |
| Checkout, Portal, pagar | Passa | Nunca se trava quem quer pagar (ADR-0027 §6) |
| Exportar | Passa | Os dados são do cliente |

Cada travão é verificado **no seu próprio serviço**, com a sua leitura, sem abstracção
partilhada — mesma escolha e mesmo racional do ADR-0027 §3 para os limites de plano.

**A fronteira de «documento fiscal» são a factura, a nota de crédito e a nota de débito** — e
todas as portas que lá dão, incluindo a conversão de proforma em factura, que emite sem passar
pelo emissor de facturas. Proformas, cotações e a **venda POS** ficam **deliberadamente de
fora**: uma proforma não tem efeito para terceiros, e travar o balcão violava «configurar,
importar, explorar passa» e o ADR-0027 §6. Fica escrito porque uma omissão não registada
lê-se como esquecimento, e o próximo leitor «corrige-a».

A leitura designada é a **sessão** (§6 acima), o que obriga os dois serviços a lê-la
directamente — desvio à convenção de o serviço receber todo o contexto de quem o chama. É o
mal menor enquanto alargar o `Ctx` implicar tocar no pipeline de escrita, que pertence ao
ADR-0027. Consequência a assumir: estes dois caminhos deixam de servir chamadores **sem
sessão**. Hoje não existe nenhum; uma facturação recorrente de sistema não pode passar por
aqui sem que se decida antes o que é «e-mail confirmado» para um processo sem pessoa.

## Consequências

**Aceites:**

- **O ERP vê a palavra-passe em claro**, agora também num ecrã não autenticado. Não a agrava: é
  a exposição que o ADR-0029 aceitou e o ADR-0030 documentou. Nunca em log, URL, Postgres nem
  corpo de resposta.
- O `fingerprint` da idempotência é SHA-256 de um corpo que passa a incluir a palavra-passe. É
  um digest de um corpo de alta entropia, não um verificador de credencial, e não é reversível.
  Fica dito no ficheiro, porque quem o ler daqui a um ano vai perguntar.
- **Salto de domínio visível a meio do funil.** Já existe hoje no botão «Entrar» do site. O
  custo real é a medição, que passa a evento servidor→Plausible com o domínio do site.
- A superfície pública volta a aceitar credenciais, portanto a **limitação de tráfego
  distribuída (ADR-0014/Redis) deixa de ser dívida herdada e passa a pré-requisito de abertura
  ao público**. Não é dívida deste ADR; é condição de o activar.

**Explicitamente não mudam:**

- `SameSite=Lax` no *cookie* de sessão. É o ponto inteiro da decisão.
- A excepção de CSP para o Turnstile é da rota `/registo`, não do ERP.
- O ADR-0013 §2 (Keycloak como fonte de verdade da identidade) e o ADR-0029 (*direct grant*)
  mantêm-se intactos. O ERP continua a **nunca guardar nem verificar** palavras-passe.

**Reversível:** se a conversão medida mostrar que o salto de domínio custa caro, o handoff do
ADR-0013 §5 volta a estar em cima da mesa — e volta contido na camada de apresentação, porque
a consequência 3 obriga a lógica pública a viver numa só função.

## Verificação

*Smoke* com servidor, Postgres e Keycloak reais: registo → sessão na mesma submissão →
repetição idempotente sem segundo tenant nem segunda identidade → ligação de verificação na
1.ª e na 2.ª visita → prazo expirado com reenvio → travões nos dois sentidos.
