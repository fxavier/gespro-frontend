# perf/ — campanha de desempenho e capacidade (ADR-0018)

Primeira medição de comportamento sob carga do GestPro. Vive ao lado de `e2e/`
e é propriedade do fluxo `w8-desempenho`.

> **A medição é local (ADR-0026).** Os números valem como **grandeza
> relativa** — que consulta é 10× mais lenta, se um índice melhorou, se um PR
> causou regressão — e **não** como valores absolutos de produção. O número
> «tenants por instância» sai daqui como **ordem de grandeza** para dimensionar
> e precificar, e é reconfirmado quando houver produção.

## Estrutura

```
perf/
├── k6/
│   ├── lib/               # sessão (login pelo Keycloak), server actions, utilitários
│   ├── scenarios/         # os 6 cenários da fase 1 (ADR-0018 §3)
│   └── ci-smoke.js        # cenário reduzido do gate de CI (10 VUs, 2 min)
├── scripts/
│   ├── discover-actions.mjs   # extrai IDs de Server Actions do build (.next)
│   ├── run-baseline.mjs       # corre a campanha e consolida o JSON de linha de base
│   └── compare-baseline.mjs   # gate de 20 % (permissivo sem baseline.json)
├── sql/
│   ├── reset-stats.sql        # limpa o pg_stat_statements antes da campanha
│   ├── top-queries.sql        # top-20 de consultas capturadas (ADR-0018 §5)
│   └── proposed-indexes.sql   # índices propostos (CREATE INDEX CONCURRENTLY, à mão)
├── explain/               # saídas de EXPLAIN (ANALYZE, BUFFERS) versionadas
├── baseline-pre-keycloak.json # linha de base da fase 1 (6 cenários)
└── baseline.json              # (fase 2, pós-Keycloak) referência do gate de CI
```

## Pré-requisitos

1. **Base de dados com volume** (lento — dezenas de minutos; nunca no arranque
   de dev normal):

   ```bash
   pnpm db:seed:volume                       # perfil pme: 1 tenant, volumes do ADR-0018 §2
   VOLUME_PROFILE=multi pnpm db:seed:volume  # 50 tenants (VOLUME_TENANTS/VOLUME_SCALE ajustam)
   VOLUME_PROFILE=ci pnpm db:seed:volume     # subconjunto para o gate de CI
   ```

   O seed é **idempotente** (IDs determinísticos + `ON CONFLICT DO NOTHING`) e
   escreve `perf/.generated/seed-manifest.json` com credenciais e amostras de
   IDs para os cenários. Os tenants de carga chamam-se `perf-001`…`perf-NNN`
   (`admin@perf-001.mz` / `perf1234`).

   **Manifesto desactualizado (#694):** a senha do manifesto é lida de
   `infra/keycloak/perf-users.json` no momento do seed. Um manifesto mais velho
   que a #240 traz `sem-palavra-passe-local (ADR-0013)` e o login de carga cai
   em `CredentialsSignin`; hoje os cenários recusam-no logo ao carregar, com a
   mensagem do remédio. Com a base já semeada, não é preciso repetir o volume:

   ```bash
   VOLUME_SO_MANIFESTO=1 pnpm db:seed:volume   # só a parte de referência + manifesto (segundos)
   ```

   **Autenticação:** o k6 entra pelo login real (Direct Access Grant contra o
   Keycloak, ADR-0029), uma vez por corrida no `setup()`. Só os admins de
   `infra/keycloak/perf-users.json` existem no realm — o `perf.yml` importa-os;
   localmente, o mesmo `partialImport` pela Admin API (ver o passo no workflow).

   **Nota de honestidade:** os valores financeiros são sintéticos e sem
   consistência cruzada garantida — servem para medir desempenho, nunca para
   validar contabilidade.

2. **Build de produção a correr** (dev server não se mede):

   ```bash
   cd apps/erp && pnpm build
   node perf/scripts/discover-actions.mjs        # IDs das Server Actions → .generated/actions.json
   ```

   Na fase B da Wave 8, o alvo é o **proxy da pilha local** (2 instâncias).

3. **k6** — binário local ou o contentor `grafana/k6` (o `run-baseline.mjs`
   usa o contentor automaticamente se `K6_BIN` não estiver definido).

## Correr

```bash
# Um cenário, em smoke (1 VU, 3 iterações — validação):
PROFILE=smoke BASE_URL=http://localhost:3000 k6 run perf/k6/scenarios/balancete-razao.js

# Campanha completa de linha de base:
PROFILE=baseline BASE_URL=http://localhost:3000 node perf/scripts/run-baseline.mjs

# Top-20 de consultas capturadas (depois da campanha):
psql "$DATABASE_URL" -f perf/sql/reset-stats.sql   # antes
psql "$DATABASE_URL" -f perf/sql/top-queries.sql   # depois
```

Variáveis: `BASE_URL`, `PROFILE` (`smoke`|`baseline`|`ci`), `TENANT_INDEX`
(tenant de carga a usar), `VUS`, `DURATION`, `RUN_OFFSET` (payroll: evita
colisão de meses entre campanhas na mesma BD).

## Os 6 cenários (fase 1)

| Cenário | Ficheiro | SLO provisório (p95) |
|---|---|---|
| Venda POS ponta-a-ponta | `pos-venda.js` | < 1 500 ms |
| Movimentos de stock (cursor, 400k linhas) | `movimentos-stock.js` | < 800 ms |
| Balancete + razão (250k partidas) | `balancete-razao.js` | < 3 000 ms |
| Emissão de factura + PDF | `fatura-pdf.js` | < 1 200 ms / PDF < 3 000 ms |
| Processamento salarial (80 colab.) | `payroll.js` | lote — limiar generoso, a rever |
| Exportação XLSX | `export-xlsx.js` | < 3 000 ms · **tecto real: 5 000 linhas** (achado) · ritmo fixo abaixo do limitador |

**Exportação e limitador (#694).** As exportações passam pelo `exportLimiter`
(10 pedidos/min por utilizador e por rota; as duas exportações do cenário
partilham a chave `/api/export/[modulo]`). Em ciclo fechado com 5 VUs, ~98 %
dos pedidos levavam 429 e o cenário media o limitador. No perfil `baseline` o
cenário corre agora a ritmo fixo (`constant-arrival-rate`):
`EXPORT_ITER_MIN` iterações/min × 2 pedidos — omissão 3 (6 pedidos/min), e o
cenário recusa arrancar acima de 5 (10/min). Mede a **latência** de uma
exportação, não a vazão; o limitador não se afrouxa para a carga. A
verificação `sem 429 do limitador` torna o desvio visível se o tecto mudar.

**Movimentos de stock (#694).** A verificação «página funda rendeu linhas»
(`tipo=SAIDA&cursor=…`) dava 0 % na medição do nó 1.14 da spec 26; em `main`,
depois da #712, rende 50 linhas `SAIDA` com cursores de qualquer tipo e a
qualquer profundidade. Ainda por rever: com 15 VUs contra **um** processo Node
o p95 fica em 3,4–5,3 s (limiar 800 ms) — é saturação da instância única, não
da consulta (a página funda isolada responde em ~0,4 s). Rever perfil ou
limiar na re-medição com o proxy de 2 instâncias (fase B).

### POS com balancete PDF em paralelo (#713, critério b)

`pos-venda-com-pdf.js` corre o mesmo POS do `pos-venda.js` (10 VUs, 120 s) em três modos:
`PDF=0` (só POS), `PDF=um` (um balancete PDF de 3000 linhas pedido aos 30 s — a letra do
critério) e `PDF=1` (esforço: um PDF atrás do outro durante a corrida toda). O tenant
precisa antes das contas de `perf/sql/balancete-3000-linhas.sql` (com `zeradas=1` o
balancete passa a ter exactamente 3000 linhas, o tecto do PDF); o mesmo ficheiro com
`-v retirar=1` apaga-as. Standalone na 3113, k6 no contentor, corridas alternadas:

```bash
docker exec -i gespro-db psql -U "$U" -d "$D" -v slug=perf-001 < perf/sql/balancete-3000-linhas.sql
docker run --rm --add-host=host.docker.internal:host-gateway -v "$PWD/perf:/perf" \
  -e BASE_URL=http://host.docker.internal:3113 -e PDF=um grafana/k6:0.57.0 \
  run /perf/k6/scenarios/pos-venda-com-pdf.js
```

Medição de 2026-12-18 (Mac 16 núcleos partilhado com outros agentes, load 5–23; PDF de
3000 linhas leva ~13 s no worker):

| Par (load ≈ 5) | POS p95 sem PDF | POS p95 com `PDF=um` | Δ |
|---|---|---|---|
| 1 | 286 ms | 270 ms | −6 % |
| 5 | 238 ms | 256 ms | +8 % |

Os pares 2–4 caíram com picos de carga do anfitrião (load 11→23; o próprio PDF levou 100 s
e a linha de base sem PDF chegou a 3,5 s) e não contam. Critério (b) cumprido.

No modo de esforço (`PDF=1`, 3 pares com load ≈ 5) o POS p95 passa de ~190 ms para ~420 ms
(+120 %). **Não é o event loop**: o fio principal bloqueia < 200 ms em todo o PDF (consulta
~220 ms em troços ≤ 23 ms, expansão em troços por página, cópia para o worker ~40 ms). É
contenção do anfitrião: o mesmo layout num **processo à parte** degrada o POS igual ou pior
(p95 628 ms; com `nice 19`, 502 ms), enquanto um núcleo em ciclo vazio quase não mexe (269 ms
contra 290 ms). O layout do react-pdf aloca muito e tem ~60 % de tempo de sistema
(`time`: real 31 s, user 36 s, sys 20 s), e no Mac isso tira tempo à VM do Docker onde estão
o Postgres e o k6. Em produção, com a base noutra máquina, conta-se com ≥ 2 vCPU por réplica:
com 1 vCPU o worker já não tem núcleo próprio. O semáforo (`PDF_RENDER_CONCORRENCIA=1`) é
o que impede dois PDF em simultâneo por processo; o esforço contínuo pede vários
utilizadores a exportar sem parar (o limitador deixa 10/min a cada um).

O 7.º cenário (autenticação) **só existe na fase 2**, contra Keycloak real —
medi-lo contra o `Credentials` actual produziria um número inválido no dia em
que a identidade fundir (ADR-0018, «duas linhas de base»).

## Estado — fase A triada

A campanha local de instância única correu e está triada: as 20 consultas mais
lentas têm `EXPLAIN (ANALYZE, BUFFERS)` versionado em `perf/explain/`
(pares `-antes`/`-depois` para as afectadas pelos índices propostos) e os
índices testados vivem em `perf/sql/proposed-indexes.sql`. A triagem completa,
os defeitos de domínio encontrados (D1–D7) e a resposta preliminar à cache do
ADR-0014 estão em **`docs/handoff/w8-desempenho.md`**. Atenção: o p95 da razão
de conta da fase A é **inválido** (a página devolvia erro com HTTP 200) e o
balancete correu sem filtro de datas — ver o handoff antes de citar números.

## Gate de CI

`.github/workflows/perf.yml` — cenário reduzido (`ci-smoke.js`) contra o
perfil `ci` do seed, build de produção standalone. O
`compare-baseline.mjs` falha o job se o p95 degradar > 20 % face a
`perf/baseline.json` — e corre em **modo permissivo** enquanto esse ficheiro
não existir (só nasce na re-medição pós-Keycloak). Alterar uma linha de base
versionada exige PR com justificação.

**Tecto absoluto, já bloqueante (#757).** O `ci-smoke.js` falha a corrida (e o
job) com p95 de `ci_read` ≥ 1 500 ms. Calibração: 25 corridas verdes do runner
entre 2026-12-18 e 2026-12-19 deram p95 de **246 a 596 ms** (mediana 368 ms; a pior
corrida é 2,4× a melhor, com código de PRs sem relação com desempenho). Daí duas consequências:

- o tecto de 1 500 ms (2,5× o pior observado) apanha regressões grosseiras sem
  oscilar;
- o gate **relativo de 20 %** contra `baseline.json` **oscilaria** neste runner:
  a própria variação entre corridas chega a +140 %. Versionar a `baseline.json` a
  partir do runner partilhado não chega — é precisa uma decisão humana: runner
  dedicado/self-hosted, mediana de N corridas por PR, ou limiar mais largo.

Sem threshold `http_req_duration{operation:…}` no cenário, o k6 não exporta a
submétrica e o `compare-baseline.mjs` não tinha nada para comparar; agora, com
linha de base e zero operações comparadas, falha em vez de passar em silêncio.
