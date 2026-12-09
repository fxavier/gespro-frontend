import 'dotenv/config';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { coberturaBase, limiaresUnit } from './vitest.cobertura';

/**
 * Configuração vitest — projecto `unit` (GestPro ERP)
 *
 * Cobre todos os testes unitários e de integração legados em src/**‌/*.test.ts.
 * Os testes que precisam de DB partilhada usam describe.skipIf(!hasDB) e saltam
 * automaticamente quando DATABASE_URL não está definido.
 *
 * Para testes de integração com DB efémera (Testcontainers), usar:
 *   pnpm test:integration  →  vitest run --config vitest.integration.config.ts
 *
 * Cobertura:
 *   pnpm test:unit:coverage    →  falha abaixo do limiar unitário (limiaresUnit).
 *   pnpm test:coverage:fundida →  funde com a integração e aplica os limiares globais e
 *                                 por pasta (limiaresFundidos) — job `coverage` do CI.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Spec 26: estado dos módulos = tudo ACTIVO nos unitários (porquê: cabeçalho do ficheiro).
    // #744: a composição regista os ganchos que finanças chama (fecho de caixa, emissão) — como as
    // actions e as rotas fazem em produção.
    setupFiles: ['./test/setup-unit-modulos.ts', './src/server/composicao.ts'],
    // Sem paralelismo entre ficheiros — alguns testes de integração legados
    // partilham a mesma DB e poderiam colidir se corressem em paralelo.
    fileParallelism: false,

    // ponytail: os beforeAll dos testes de integração fazem import dinâmico de
    // módulos de serviço pesados (transform + graph) antes da 1.ª query; os 10s
    // por omissão estouram em cache fria. Se voltar a estourar, o problema é
    // outro — não subir mais este valor sem investigar.
    hookTimeout: 30_000,

    // Cobertura (#743): `include`/`exclude` partilhados com a integração (vitest.cobertura.ts).
    // Aqui só o limiar unitário; o global e os por pasta aplicam-se à fusão (vitest.fundido.config.ts).
    coverage: {
      ...coberturaBase,
      reportsDirectory: 'coverage/unit',
      thresholds: limiaresUnit,
    },
  },
  resolve: {
    alias: {
      '@': path.resolve('./src'),
      // `server-only` rebenta ao ser importado fora do contexto react-server.
      'server-only': path.resolve('./test/server-only-stub.ts'),
    },
  },
});
