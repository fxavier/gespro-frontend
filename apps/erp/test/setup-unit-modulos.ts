/**
 * setupFile SÓ da config unitária (`vitest.config.ts`) — spec 26, nó 1.5.
 *
 * Porquê: os três pontos de decisão (`createSafeAction`, `withApi`, `exigirPermissaoPagina`) passaram a
 * ler o estado dos módulos por pedido (`contextoModulos`, de `@/server/modulos/estado`) e o pipeline
 * das actions marca o primeiro uso (`marcarModuloUsado`, de `modulos.service`). Os dois carregam o
 * cliente Prisma, e os testes unitários antigos dos pipelines dobram `auth`/`db` só em parte — sem este
 * duplo davam 500 / ERRO_INTERNO / «No tenantExtension export» sem nada terem a ver com módulos.
 *
 * O duplo põe o tenant no estado da Fase 1 (migração): os 15 módulos ACTIVO e todos já usados (logo o
 * pipeline nunca tenta marcar). É o comportamento anterior ao ADR-0051 para quem não testa módulos.
 *
 * O comportamento POR MÓDULO (recusas MODULO_*, Leitura, encerramento, ctx.permissions efectivo,
 * marcação do primeiro uso, efeito imediato) prova-se no oráculo de integração
 * `test/integration/modulos-pipeline-26.test.ts`, contra Postgres real — a config de integração NÃO
 * carrega este ficheiro. Um teste unitário que precise do estado real faz `vi.unmock(...)` destes dois
 * caminhos.
 */
import { vi } from 'vitest';

vi.mock('@/server/modulos/estado', async () => {
  const { MODULOS } = await import('@/lib/modulos');
  type Codigo = import('@/lib/modulos').CodigoModulo;
  type Estado = import('@/lib/modulos').EstadoModulo;
  const codigos = Object.keys(MODULOS) as Codigo[];
  const estados = () => Object.fromEntries(codigos.map((c) => [c, 'ACTIVO'])) as Record<Codigo, Estado>;
  return {
    lerEntradasEstado: async () => ({
      direito: new Set(codigos.filter((c) => !MODULOS[c].nucleo)),
      desligados: new Set<Codigo>(),
      jaUsados: new Set(codigos),
    }),
    contextoModulos: async () => ({ estados: estados(), jaUsados: new Set(codigos) }),
    estadoDoTenant: async () => estados(),
  };
});

vi.mock('@/server/services/plataforma/modulos.service', () => ({
  marcarModuloUsado: vi.fn(async () => {}),
}));
