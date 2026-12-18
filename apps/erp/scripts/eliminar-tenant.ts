/**
 * Eliminação de um tenant a pedido do cliente (#726, ADR-0027 §7). IRREVERSÍVEL.
 *
 * Só se corre seguindo `docs/runbooks/eliminacao-tenant.md` (pedido escrito, segunda pessoa a
 * autorizar, subscrição cancelada). A lógica vive em
 * `src/server/services/plataforma/eliminacao-tenant.service.ts` (testada em
 * `test/integration/eliminacao-tenant-726.test.ts`); este ficheiro só lê argumentos e relata.
 *
 * Corre com `tsx -C react-server` (como o `db:seed`), para que `server-only` resolva para vazio:
 *
 *   npx tsx -C react-server scripts/eliminar-tenant.ts --tenant <slug> --confirmar <slug> \
 *     --autor <quem executa> --pedido <referência>                  # simulação (omissão)
 *   ... --aplicar                                                    # elimina
 *
 * Sai com 0 se correu, 1 se os argumentos faltam, 2 se o serviço recusou, 3 se ficaram identidades
 * do Keycloak por eliminar (a base já foi eliminada: apagá-las à mão).
 */
import 'dotenv/config';
import { prismaBase } from '../src/server/db/client';
import { eliminarTenantAPedido } from '../src/server/services/plataforma/eliminacao-tenant.service';

const USO =
  'uso: eliminar-tenant.ts --tenant <slug> --confirmar <slug> --autor <quem> --pedido <referência> [--aplicar]';

function valor(args: string[], nome: string): string | undefined {
  const i = args.indexOf(nome);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main() {
  const args = process.argv.slice(2);
  const slug = valor(args, '--tenant');
  const confirmacao = valor(args, '--confirmar');
  const autor = valor(args, '--autor');
  const pedido = valor(args, '--pedido');
  const aplicar = args.includes('--aplicar');
  if (!slug || !confirmacao || !autor || !pedido) {
    console.error(USO);
    process.exit(1);
  }

  try {
    const r = await eliminarTenantAPedido({ slug, confirmacao, autor, pedido, simular: !aplicar });
    console.log(r.simulado ? `SIMULAÇÃO — nada foi apagado (${slug}, ${r.tenantId})` : `ELIMINADO ${slug} (${r.tenantId})`);
    for (const [tabela, n] of Object.entries(r.linhas).sort()) console.log(`  ${tabela.padEnd(40)} ${n}`);
    if (r.identidadesPorEliminar.length > 0) {
      console.error('Identidades do Keycloak por eliminar à mão:');
      for (const sub of r.identidadesPorEliminar) console.error(`  ${sub}`);
      process.exitCode = 3;
    }
  } catch (e) {
    const err = e as { code?: string; message?: string };
    console.error(`RECUSADO ${err.code ?? ''}: ${err.message}`);
    process.exitCode = 2;
  } finally {
    await prismaBase.$disconnect();
  }
}

void main();
