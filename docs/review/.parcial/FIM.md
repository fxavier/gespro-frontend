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
