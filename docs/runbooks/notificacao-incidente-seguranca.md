# Runbook — Notificação de incidentes de segurança (Lei n.º 13/2026)

**Governa:** [ADR-0055](../decisions/ADR-0055-obrigacoes-regulatorias-fornecedor.md) §5–§6 · issue #56.
**Detecção:** [`deploy-railway.md`](./deploy-railway.md) §Alertas e os runbooks `alerta-*.md`.

> **Prazos e destinatário são provisórios.** A Lei 13/2026 está em vigor desde 29/09/2026, mas a
> regulamentação (forma, prazo, canal) não foi lida. Os prazos abaixo são **internos e prudenciais**.
> Quando a regulamentação for publicada, este ficheiro e o ADR-0055 §6 mudam no mesmo PR.

## Responsável

| Papel | Quem |
|---|---|
| Responsável pela notificação (decide e envia) | **[HUMANO] a nomear** — até lá, a gerência da GestPro, Lda. |
| Substituto | **[HUMANO] a nomear** |
| CSIRT institucional (registo na Autoridade Reguladora) | **[HUMANO] por designar e registar** |
| Contacto da Autoridade Reguladora | **[HUMANO] por confirmar** — presumivelmente o INTIC; canal e endereço vêm da regulamentação |

O responsável não é quem investiga: quem está de serviço investiga e contém; o responsável decide se
há notificação e assina-a.

## O que conta como incidente a notificar

Notifica-se quando se **confirma** qualquer um destes (na dúvida, trata-se como confirmado):

1. **Acesso não autorizado a dados de um Tenant** — por outro Tenant (falha de isolamento), por terceiro,
   ou por pessoal da GestPro fora do procedimento de suporte.
2. **Perda ou corrupção de dados** de Tenants que as cópias (ADR-0020) não reponham por inteiro.
3. **Indisponibilidade causada por acção maliciosa** (intrusão, ransomware, DDoS que derrube o serviço).
4. **Comprometimento de credenciais** com privilégio: segredos de produção, conta de administrador de
   plataforma, conta do Railway, do Stripe ou do armazenamento.

**Não** se notifica: indisponibilidade por falha técnica sem acção maliciosa e sem perda de dados
(tratada nos `alerta-*.md`), tentativas bloqueadas (rate-limit, Turnstile, login falhado).

## Passos e prazos

`T0` = momento em que o incidente é **confirmado** (não o da primeira suspeita).

| Quando | O quê | Quem |
|---|---|---|
| Imediato | Conter: revogar credenciais, isolar o serviço, pôr o tenant em Leitura se preciso. **Preservar** evidência antes de corrigir — logs (o `requestId`/`traceId`), `AuditLog`, `AuditoriaPlataforma`, eventos do Keycloak (retidos 90 dias, ADR-0011) | De serviço |
| Até T0 + 4 h | Abrir o registo do incidente (abaixo) e avisar o responsável | De serviço |
| **Até T0 + 24 h** | **Notificação inicial à Autoridade Reguladora**: o que se sabe, o que se fez, contacto. Incompleta é melhor do que tardia — a coima é pela falta de notificação | Responsável |
| **Até T0 + 72 h** | **Notificação aos Tenants afectados** (e-mail ao administrador de cada tenant): o que aconteceu, que dados, o que fizeram ou devem fazer | Responsável |
| Até T0 + 30 dias | Relatório final à Autoridade Reguladora e post-mortem no repositório (`docs/review/`) | Responsável |

O prazo legal, quando a regulamentação o fixar, substitui o prazo interno se for **mais curto**.

## Registo do incidente

Uma issue **privada** (não no repositório público de issues — os detalhes ajudam um atacante) ou documento
interno com: data/hora de detecção e de confirmação (`T0`), classificação (1–4 acima), tenants afectados,
dados afectados, contenção, evidência preservada (onde), notificações enviadas (a quem, quando, por que
canal, cópia do texto) e o post-mortem.

Uma linha por incidente notificado, mesmo depois de fechado:

| Data T0 | Classe | Tenants | Autoridade (data) | Tenants (data) | Relatório final | Registo |
|---|---|---|---|---|---|---|
| — | — | — | — | — | — | — |

## Ensaio — [HUMANO]

Uma vez por ano, e quando o responsável mudar: simular um incidente de classe 1 com um tenant de teste,
cronometrar `T0 → notificação inicial redigida`, e confirmar que o contacto da Autoridade Reguladora
continua válido.
