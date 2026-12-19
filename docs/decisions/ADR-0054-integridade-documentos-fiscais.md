# ADR-0054 — Integridade dos documentos fiscais: cadeia de hash em FT, FR, NC e ND, trigger e verificador

- **Estado**: Aceite (2026-12-19) — a assinatura (§5) continua à espera de parecer legal sobre a certificação da AT
- **Data**: 2026-12-18
- **Contexto**: issue #571 (auditoria de lacunas graves, 2026-10-16); continua o #336
- **Depende de**: [ADR-0041](./ADR-0041-pos-documento-fiscal-contabilidade.md) (§9 deixava «QR/hash… transversal» sem decisão), [ADR-0039](./ADR-0039-nota-debito-contabilidade.md) (nota de débito), [ADR-0015](./ADR-0015-auditoria-documentos-financeiros.md) (trilho)
- **Relacionados**: [ADR-0050](./ADR-0050-producao-no-railway.md) (agendador e alertas por batimento), [ADR-0021](./ADR-0021-fiscalidade-subscricao-saas.md) (outro parecer fiscal em aberto)

## Contexto

Desde o #336 a `Fatura` (Factura e Factura-Recibo) grava `hashValidacao = sha256(serialização canónica +
hash do documento anterior da mesma série)`. A auditoria do #571 encontrou quatro buracos:

1. `NotaCredito` e `NotaDebito` — que reduzem e aumentam receita — não tinham hash nenhum.
2. Nada na base impedia `UPDATE` dos campos fiscais depois da emissão: a regra «documentos emitidos são
   append-only» vivia só nos serviços.
3. Não havia verificador da cadeia: um hash que ninguém recalcula não prova nada.
4. O hash não tem chave: quem tem escrita na base altera um documento e recalcula a cadeia inteira dali
   para a frente sem deixar rasto.

## Decisão

### 1. Cadeia de hash em FT, FR, NC e ND

`NotaCredito.hashValidacao` e `NotaDebito.hashValidacao` passam a existir e a ser escritos na própria
transacção da emissão, depois da numeração (que tranca a série até ao commit) e das linhas — sobre o que
ficou gravado, que é o que o verificador relê. A serialização é a do #336
(`serializarDocumentoParaHash`), com dois campos a mais nas notas: o número do documento de referência e o
motivo. A da Factura fica **byte a byte** a do #336, para que os hashes já gravados continuem a verificar.

A ND passa a congelar o NUIT do adquirente (`NotaDebito.nuitCliente`), como a Factura: o NUIT do cliente
pode mudar depois, o do documento não. A NC herda-o da factura original.

As linhas entram no hash pela ordem canónica de `ordemLinha`; quando o pedido não a envia (empates), a
emissão renumera-as pela posição (`ordenarLinhasParaEmissao`), para que a ordem do hash seja a da releitura.

Documentos anteriores (FT antes do #336, NC/ND antes do #571) ficam com `hashValidacao` NULL e **não** são
selados retroactivamente: selar hoje um documento de ontem atestaria um conteúdo que ninguém garantiu na
emissão.

### 2. Trigger que recusa a alteração dos campos fiscais

Um trigger `BEFORE UPDATE` (`gespro_recusar_alteracao_fiscal`) em `Fatura`, `NotaCredito`, `NotaDebito` e
nas três tabelas de linhas recusa, com `DOCUMENTO_FISCAL_IMUTAVEL`, qualquer alteração de número, série,
data de emissão, NUIT, valores (subtotal, descontos, IVA, total) e, nas linhas, de descrição, quantidade,
preço, desconto, taxa, motivo de isenção e ordem. Compara por `jsonb` (reescrever `10.00` como `10.0` não é
alteração). As transições legítimas — estado, `totalPago`, lançamentos, `dataVencimento`,
`motivoCancelamento` — continuam a passar.

Ficam de fora, de propósito: `Fatura.moeda` e `Fatura.clienteId` (o seed reatribui facturas órfãs e um
oráculo simula facturas antigas em USD; a moeda está no hash e o verificador apanha-a); o próprio
`hashValidacao` (alterá-lo é apanhado pelo verificador); e o `DELETE` (o expurgo de tenants, #42, apaga
documentos; uma linha apagada de um documento que fica é apanhada pelo verificador).

Manutenção legítima por SQL desliga o trigger explicitamente na sua transacção
(`ALTER TABLE … DISABLE TRIGGER …`) — fica no histórico da migração que o fizer.

### 3. Verificador periódico com alerta

`verificarIntegridadeFiscal(tenantId)` (`integridade-fiscal.service.ts`) relê FT, FR, NC e ND, série a
série por ordem de número, recalcula cada hash com o anterior e aponta `HASH_DIVERGENTE` (conteúdo ou hash
alterado) ou `HASH_EM_FALTA` (hash apagado depois de a cadeia começar). Só lê; nunca repara.

«Ordem de número» é a do **inteiro** (#721, spec 25 R4.3): `numero` é texto formatado e, acima de 999 999,
`…/1000000` < `…/999999` em texto. A emissão (`length(numero) DESC, numero DESC`), o `selarDocumentoEmTx` e o
verificador (`compararNumeroNaSerie`) usam a mesma regra — o formato é fixo por série (S4) e só o número varia.

Corre todos os dias às 03:45 UTC pela rota `/api/cron/verificar-integridade-fiscal` (módulo `NUCLEO`: a
integridade do que já foi emitido não depende de a facturação estar ligada hoje). Cada divergência sai no
registo a nível `error` (`evento: 'fiscal.integridade.divergencia'`) e a corrida responde 500 — execução
falhada e sem batimento, que é o alerta do ADR-0050 (runbook `agendador.md`).

### 4. Formato de exportação para a AT

Não se decide aqui. O que existe (CSV/XLSX/PDF, `lib/reporting`) cobre a inspecção; um formato normalizado
(do tipo SAF-T) só se escolhe com o parecer do §5.

### 5. Assinatura assimétrica — adiada, à espera do parecer legal `[HUMANO]`

A recomendação é assinar cada documento com uma chave privada do produtor guardada no gestor de segredos
(Railway, ADR-0050), sobre a mesma serialização e a assinatura anterior, com a chave pública publicada para
verificação. **Não é implementada agora**: se a AT de Moçambique exigir certificação do software de
facturação, o algoritmo, o tamanho da chave, os campos assinados, o formato e a impressão no documento são
ditados por esse regime — implementá-los antes seria implementar duas vezes, e uma assinatura com formato
errado não vale como prova. O parecer legal fica por pedir (acto humano, issue de seguimento).

## Consequências

- Alterar o total de uma factura emitida por SQL é recusado pelo trigger; quem tem DDL e desliga o trigger é
  apanhado pelo verificador no dia seguinte.
- **Limite conhecido**: sem chave, quem tem escrita **e** reescreve a cadeia inteira a partir do documento
  adulterado não é detectado. Só o §5 fecha isto. Até lá, o trilho de auditoria (`AuditLog` com o documento
  no momento da emissão, ADR-0015) e as cópias de segurança com PITR (ADR-0050) são a segunda prova.
- Uma migração de dados que precise de corrigir um campo fiscal tem de desligar o trigger por escrito —
  o atrito é o objectivo.
- Um teste unitário que dobre o `tx` à mão e emita NC/ND precisa de `$queryRaw` e de `update` no duplo.
- Oráculo: `test/integration/integridade-fiscal-571.test.ts`.

## Adenda (2026-12-18, #937) — NUIT do emitente congelado no documento

O hash inclui o NUIT do emitente, que se lia de `Tenant.nuit` na emissão **e** na verificação. O NUIT do
tenant pode mudar (o administrador de plataforma edita-o); a partir daí o verificador recalculava todos os
documentos anteriores com o NUIT novo e acusava `HASH_DIVERGENTE` em todos — falso alarme que falha o cron.

**Decisão**: `Fatura`, `NotaCredito` e `NotaDebito` ganham `nuitEmitente`, o NUIT do emitente **no acto da
emissão** — o mesmo que entra no hash. O verificador e o `selarDocumentoEmTx` lêem-no do documento, nunca do
`Tenant`. Recusar a mudança do NUIT com documentos emitidos foi descartado: um NUIT mal escrito no registo
tem de se poder corrigir, e o documento antigo deve continuar a mostrar o NUIT com que foi emitido.

- A migração `20261218201500_nuit_emitente_congelado` preenche os documentos existentes com o NUIT actual do
  tenant (o que os hashes gravados usaram — nenhum NUIT mudou desde o #336; não há produção) antes de a coluna
  entrar na lista protegida, logo sem desligar o trigger.
- Um trigger `BEFORE INSERT` (`gespro_congelar_nuit_emitente`) preenche `nuitEmitente` com o NUIT do tenant
  quando o `INSERT` o omite (seeds, fixtures, NC/ND); a emissão da Factura passa-o explicitamente.
- `nuitEmitente` entra nos campos protegidos dos três triggers `*_integridade_fiscal` (§2); alterá-lo com o
  trigger desligado é apanhado pelo verificador, porque está no hash.
- A futura assinatura assimétrica (§5, #922) assina sobre o NUIT congelado, pela mesma razão.
- Oráculo: `test/integration/nuit-emitente-congelado-937.test.ts`.
