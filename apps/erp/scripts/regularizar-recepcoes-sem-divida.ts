/**
 * Regularização das recepções parciais anteriores ao #567 — stock recebido sem dívida (issue #618).
 *
 * Recepções com aceite > 0 sem `ContaPagar`: por recepção, numa só transacção, cria a CP da recepção
 * (série CONTA_PAGAR, data da recepção) e o lançamento D 211 / D 44311 / C 421 na data da recepção,
 * pelo mesmo núcleo do `registarRecebimento`. Período fechado ou com IVA apurado → nada escrito para
 * essa recepção, motivo no relatório. A lógica vive em
 * `src/server/services/compras/regularizacao-recepcao.service.ts` (testada em
 * `test/integration/regularizar-recepcoes-618.test.ts`); este ficheiro só escolhe tenants e relata.
 *
 * Escreve PELOS SERVIÇOS, nunca por SQL. Corre com `tsx -C react-server` (como o `db:seed`), para
 * que `server-only` resolva para vazio:
 *
 *   npx tsx -C react-server scripts/regularizar-recepcoes-sem-divida.ts                 # dry-run (omissão)
 *   npx tsx -C react-server scripts/regularizar-recepcoes-sem-divida.ts --aplicar       # escreve
 *   npx tsx -C react-server scripts/regularizar-recepcoes-sem-divida.ts --tenant demo   # só um tenant
 *
 * O dry-run corre cada transacção até ao fim e reverte-a: cada simulação mostra o próximo número
 * livre da série (todas o mesmo); o `--aplicar` numera-as em sequência.
 * Idempotente: uma recepção já com `ContaPagar` não volta a ser seleccionada.
 */
import 'dotenv/config';
import { prismaBase } from '../src/server/db/client';
import {
  regularizarRecepcoesSemDivida,
  type ResultadoRegularizacaoRecepcao,
} from '../src/server/services/compras/regularizacao-recepcao.service';

function argumentos() {
  const args = process.argv.slice(2);
  const aplicar = args.includes('--aplicar');
  const i = args.indexOf('--tenant');
  const slug = i >= 0 ? args[i + 1] : undefined;
  if (i >= 0 && !slug) {
    console.error('uso: regularizar-recepcoes-sem-divida.ts [--aplicar] [--tenant <slug>]');
    process.exit(1);
  }
  return { aplicar, slug };
}

const diaMaputo = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Maputo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

function linha(r: ResultadoRegularizacaoRecepcao): string {
  const base = `${r.pedidoNumero.padEnd(16)} recepção ${r.recebimentoId}  ${diaMaputo(r.data)}  ${r.valorOriginal.padStart(12)} MT`;
  switch (r.estado) {
    case 'REGULARIZADA':
      return `  ✓ ${base} → ${r.contaPagarNumero}`;
    case 'SIMULADA':
      return `  · ${base} → criaria a próxima CP da série (hoje ${r.contaPagarNumero})`;
    case 'SALTADA':
      return `  - ${base} → já regularizada entretanto`;
    case 'BLOQUEADA':
      return `  ✗ ${base} → BLOQUEADA ${r.motivo?.codigo}: ${r.motivo?.mensagem}`;
  }
}

async function main() {
  const { aplicar, slug } = argumentos();
  // Tenants com `deletedAt` entram de propósito (ADR-0027 §6: nada se apaga; os livros continuam).
  const tenants = await prismaBase.tenant.findMany({
    where: slug ? { slug } : {},
    select: { id: true, slug: true },
    orderBy: { slug: 'asc' },
  });
  if (slug && tenants.length === 0) throw new Error(`Tenant "${slug}" não encontrado`);

  console.log(aplicar ? 'Modo: APLICAR (escreve)' : 'Modo: dry-run (nada é escrito; use --aplicar para escrever)');
  const totais = { REGULARIZADA: 0, SIMULADA: 0, BLOQUEADA: 0, SALTADA: 0 };

  for (const t of tenants) {
    const resultados = await regularizarRecepcoesSemDivida(t.id, { aplicar });
    if (resultados.length === 0) continue;
    console.log(`\nTenant ${t.slug} — ${resultados.length} recepção(ões)`);
    for (const r of resultados) {
      console.log(linha(r));
      totais[r.estado] += 1;
    }
  }

  console.log(
    `\nResumo: ${totais.REGULARIZADA} regularizada(s), ${totais.SIMULADA} simulada(s), ` +
      `${totais.BLOQUEADA} bloqueada(s), ${totais.SALTADA} saltada(s).`,
  );
  if (totais.BLOQUEADA > 0) process.exitCode = 2;
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prismaBase.$disconnect());
