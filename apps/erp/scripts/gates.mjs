#!/usr/bin/env node
/**
 * Gates CI — GestPro
 *
 * Executa os 17 gates de qualidade em sequência:
 *   1. Dialog fora de AlertDialog (gate-dialog)
 *   2. 'use client' em page.tsx de listagem/detalhe (gate-use-client)
 *   3. imports de @/data/ em src/app/ (gate-data-imports)
 *   4. Server Actions que não decidem o que fazem em Leitura (gate-leitura)
 *   5. Escrita directa em Lancamento/PartidaLancamento fora de contabilidade.service (gate-periodo)
 *   6. Integridade do catálogo de módulos por tenant (gate-modulos)
 *   7. Página do dashboard sem permissão de rota — a guarda do proxy não a cobre (gate-rotas, #717)
 *   8. Migração com DDL sem `SET lock_timeout` (gate-lock-timeout, #734)
 *   9. `take: 1000` (ou mais) em page.tsx — KPIs por agregação no serviço (gate-take-1000, #705)
 *   10. Import de serviço interno de outro domínio, fora dos contratos publicados (gate-dominios, ADR-0024 §1, #707)
 *   11. Modelo com dinheiro fora de AUDIT_MODELS sem excepção declarada (gate-auditoria, ADR-0015 §2, #708)
 *   12. Relação @relation(fields: [fk]) sem índice que comece pela FK (gate-indices-fk, #711)
 *   13. @relation entre ficheiros de schema de domínios diferentes, fora da fundação e das excepções (gate-relation-dominios, #745)
 *   14. Página/componente do dashboard a importar o cliente Prisma, ou action a abrir $transaction (gate-camadas, #746)
 *   15. `as unknown as` + `as never` em src/ fora de testes diferente do tecto, que só desce (gate-casts, #748)
 *   16. Migração com DDL de contract (DROP/RENAME/SET NOT NULL/TYPE…) sem `-- contract: #<n>` (gate-migracoes, #759)
 *   17. Dispatch do useActionState chamado fora de startTransition — ex.: no handleSubmit (gate-transicao, #895)
 *
 * Exit code 0 = todos passam; 1 = pelo menos um falhou.
 *
 * Uso:
 *   pnpm gates              # Corre todos os gates
 *   node scripts/gates.mjs  # Alternativa directa
 */

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

const GATES = [
  { name: 'dialog', script: join(__dirname, 'gate-dialog.mjs') },
  { name: 'use-client', script: join(__dirname, 'gate-use-client.mjs') },
  { name: 'data-imports', script: join(__dirname, 'gate-data-imports.mjs') },
  { name: 'leitura', script: join(__dirname, 'gate-leitura.mjs') },
  { name: 'periodo', script: join(__dirname, 'gate-periodo.mjs') },
  { name: 'modulos', script: join(__dirname, 'gate-modulos.mjs') },
  { name: 'rotas', script: join(__dirname, 'gate-rotas.mjs') },
  { name: 'lock-timeout', script: join(__dirname, 'gate-lock-timeout.mjs') },
  { name: 'take-1000', script: join(__dirname, 'gate-take-1000.mjs') },
  { name: 'dominios', script: join(__dirname, 'gate-dominios.mjs') },
  { name: 'auditoria', script: join(__dirname, 'gate-auditoria.mjs') },
  { name: 'indices-fk', script: join(__dirname, 'gate-indices-fk.mjs') },
  { name: 'relation-dominios', script: join(__dirname, 'gate-relation-dominios.mjs') },
  { name: 'camadas', script: join(__dirname, 'gate-camadas.mjs') },
  { name: 'casts', script: join(__dirname, 'gate-casts.mjs') },
  { name: 'migracoes', script: join(__dirname, 'gate-migracoes.mjs') },
  { name: 'transicao', script: join(__dirname, 'gate-transicao.mjs') },
];

let allPassed = true;
const results = [];

console.log('=== GestPro - Gates de Qualidade CI ===\n');

for (const gate of GATES) {
  console.log(`--- Gate: ${gate.name} ---`);
  try {
    execFileSync('node', [gate.script], { stdio: 'inherit' });
    results.push({ name: gate.name, passed: true });
    console.log(`--- PASSED: ${gate.name}\n`);
  } catch {
    results.push({ name: gate.name, passed: false });
    console.error(`--- FAILED: ${gate.name}\n`);
    allPassed = false;
  }
}

console.log('\n=== Resumo dos Gates ===');
for (const r of results) {
  const icon = r.passed ? 'OK' : 'FAIL';
  console.log(`  [${icon}] ${r.name}`);
}
console.log('');

if (allPassed) {
  console.log('Todos os gates passaram!\n');
  process.exit(0);
} else {
  const failedCount = results.filter((r) => !r.passed).length;
  console.error(`${failedCount} gate(s) falharam. Corrija as violacoes antes do merge.\n`);
  process.exit(1);
}
